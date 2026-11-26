// 浏览器端文档解析：PDF（pdfjs-dist）、DOCX（mammoth）与图片/扫描 PDF OCR（Tesseract.js WASM）。
// 文件只在浏览器解码；OCR worker、WASM 与语言模型均由应用自身提供，不上传用户文件。
const MAX_CHARS = 300000
const MAX_FILE_BYTES = 12 * 1024 * 1024
// Compressed bytes do not predict decoder memory or CPU work. Keep independent,
// explicit ceilings for decoded images and PDF extraction/rendering/OCR.
const MAX_IMAGE_PIXELS = 24000000
const MAX_PDF_PAGES = 300
const MAX_PDF_TEXT_ITEMS = 20000
const MAX_PDF_TEXT_CHARS = 2000000
const MAX_PDF_OCR_PAGES = 60
const MAX_PDF_RENDER_PIXELS = 120000000
const MAX_PDF_PAGE_PIXELS = 6000000
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp'])
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
// Unknown extensions are read as plain UTF-8 text only up to this size. Larger
// or clearly binary payloads are handed to the next import step instead of
// being force-decoded in the browser.
const MAX_TEXT_FALLBACK_BYTES = 4 * 1024 * 1024
const BINARY_EXTENSIONS = new Set([
  'zip', 'rar', '7z', 'gz', 'gzip', 'bz2', 'xz', 'tar', 'tgz', 'iso', 'dmg',
  'xls', 'xlsx', 'numbers', 'doc', 'ppt', 'key', 'pages',
  'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif', 'ico', 'psd',
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma',
  'mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'flv',
  'exe', 'dll', 'dmg', 'pkg', 'apk', 'ipa', 'bin', 'dat',
  'ttf', 'otf', 'woff', 'woff2',
])
const BINARY_MIME_PREFIXES = ['image/', 'audio/', 'video/', 'font/']
const BINARY_MIME_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/gzip',
  'application/x-tar',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/msword',
])

export function isLikelyBinaryFile(name = '', type = '') {
  const ext = String(name || '').split('.').pop().toLowerCase()
  if (ext && BINARY_EXTENSIONS.has(ext)) return true
  const mime = String(type || '').toLowerCase()
  if (!mime) return false
  if (BINARY_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) return true
  return BINARY_MIME_TYPES.has(mime)
}

function isReadableText(text) {
  const sample = String(text || '').slice(0, 65536)
  if (!sample) return false
  let control = 0
  let replacement = 0
  for (const char of sample) {
    const code = char.codePointAt(0)
    if (code === 0xfffd) replacement += 1
    else if (code < 32 && code !== 9 && code !== 10 && code !== 13) control += 1
  }
  return replacement / sample.length <= 0.01 && control / sample.length <= 0.02
}

async function parseTextFallback(file, options = {}) {
  // Known binary payloads (images/archives/audio/video/old Office) are not
  // forced through a text decoder; collectImportSources keeps them as a
  // partial file candidate and lets AI infer from the file name instead.
  if (isLikelyBinaryFile(file.name, file.type)) return null
  const limited = file.size > MAX_TEXT_FALLBACK_BYTES
  const source = limited && typeof file.slice === 'function' ? file.slice(0, MAX_TEXT_FALLBACK_BYTES) : file
  const buffer = await withAbort(source.arrayBuffer(), options.signal)
  throwIfAborted(options.signal)
  const bytes = new Uint8Array(buffer)
  if (!bytes.length || bytes.includes(0)) return null
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: !limited }).decode(bytes)
  } catch {
    return null
  }
  const clean = text.replace(/^﻿/, '')
  if (!isReadableText(clean)) return null
  const result = tidy(clean)
  if (!result.text) return null
  return {
    ...result,
    kind: 'text',
    textFallback: true,
    ...(limited ? { truncated: true } : {}),
  }
}

function tidy(text) {
  const clean = String(text || '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
  return { text: clean.slice(0, MAX_CHARS), truncated: clean.length > MAX_CHARS, chars: clean.length }
}

function abortError() {
  if (typeof DOMException === 'function') return new DOMException('文件解析已取消', 'AbortError')
  const error = new Error('文件解析已取消')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError()
}

function reportProgress(onProgress, value) {
  if (typeof onProgress === 'function') onProgress(value)
}

function withAbort(promise, signal, onAbort, onLateResolve) {
  if (!signal) return promise
  if (signal.aborted) {
    // The operation may already have started (e.g. Blob decoding in Tesseract.js).
    // Always consume its eventual rejection so cancellation cannot leak an unhandled promise.
    promise.then(onLateResolve || (() => {}), () => {})
    onAbort?.()
    return Promise.reject(abortError())
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback, value) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      callback(value)
    }
    const abort = () => {
      onAbort?.()
      finish(reject, abortError())
    }
    signal.addEventListener('abort', abort, { once: true })
    promise.then((value) => {
      // A decoder can allocate its result after the caller has already cancelled.
      // Dispose that late value instead of dropping the only reference to it.
      if (settled) onLateResolve?.(value)
      else finish(resolve, value)
    }, (error) => finish(reject, error))
  })
}

function imageDimensions(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
    && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10
    && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue }
      const marker = bytes[offset + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
      if (marker === 0xd9 || marker === 0xda) break
      const length = view.getUint16(offset + 2)
      if (length < 2 || offset + 2 + length > bytes.length) break
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (length < 7) break
        return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) }
      }
      offset += 2 + length
    }
  }
  if (bytes.length >= 12 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70
    && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) {
    let offset = 12
    let largest = null
    const consider = (width, height) => {
      if (width > 0 && height > 0 && (!largest || width * height > largest.width * largest.height)) largest = { width, height }
    }
    while (offset + 8 <= bytes.length) {
      const type = String.fromCharCode(...bytes.subarray(offset, offset + 4))
      const size = view.getUint32(offset + 4, true)
      const payload = offset + 8
      if (payload + size > bytes.length) break
      if (type === 'VP8X' && size >= 10) {
        consider(1 + bytes[payload + 4] + bytes[payload + 5] * 256 + bytes[payload + 6] * 65536,
          1 + bytes[payload + 7] + bytes[payload + 8] * 256 + bytes[payload + 9] * 65536)
      } else if (type === 'VP8L' && size >= 5 && bytes[payload] === 0x2f) {
        const bits = view.getUint32(payload + 1, true)
        consider(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff))
      } else if (type === 'VP8 ' && size >= 10 && bytes[payload + 3] === 0x9d && bytes[payload + 4] === 0x01 && bytes[payload + 5] === 0x2a) {
        consider(view.getUint16(payload + 6, true) & 0x3fff, view.getUint16(payload + 8, true) & 0x3fff)
      }
      offset = payload + size + (size % 2)
    }
    if (largest) return largest
  }
  return null
}

function validateImagePixels(file, width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error(`${file.name} 图片尺寸无效`)
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new Error(`${file.name} 图片解码尺寸 ${width}×${height}，超过 2400 万像素上限；请压缩图片后重试`)
  }
}

function validateFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('无法读取该文件')
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name || '文件'} 超过 12MB`)
}

function canvasBlob(canvas) {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type: 'image/png' })
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法编码识别图片')), 'image/png')
  })
}

function makeCanvas(width, height) {
  const canvas = typeof OffscreenCanvas === 'function'
    ? new OffscreenCanvas(width, height)
    : document.createElement('canvas')
  if (!canvas || typeof canvas.getContext !== 'function') throw new Error('当前浏览器不支持本地 OCR 画布')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法启动本地 OCR')
  return { canvas, context }
}

function supportsSimd() {
  // WebAssembly.validate detects the v128 instruction family without downloading a detector.
  const probe = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 14, 1, 12, 0, 253, 12, 1, 11, 11])
  try { return WebAssembly.validate(probe) } catch { return false }
}

async function createOcrSession(file, options = {}) {
  const { signal, onProgress, page = 1, pageCount = 1, base = 0, span = 1 } = options
  throwIfAborted(signal)
  const [{ createWorker }, workerAsset, coreAsset] = await Promise.all([
    import('tesseract.js'),
    import('tesseract.js/dist/worker.min.js?url'),
    supportsSimd()
      ? import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url')
      : import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
  ])
  throwIfAborted(signal)
  let worker
  let context = { page, pageCount, base, span }
  const workerPromise = createWorker(['eng', 'chi_sim'], 1, {
    workerPath: workerAsset.default,
    corePath: coreAsset.default,
    langPath: `${import.meta.env.BASE_URL}ocr/4.0.0_best_int`,
    workerBlobURL: false,
    logger(message) {
      if (signal?.aborted) return
      const fraction = Math.max(0, Math.min(1, Number(message.progress) || 0))
      reportProgress(onProgress, {
        ...context,
        status: message.status,
        progress: context.base + context.span * 0.9 * fraction,
      })
    },
    // Recognition errors are surfaced by recognize(); do not throw again from the worker event.
    errorHandler() {},
  })
  // createWorker resolves only after initialization. If cancellation happens during loading,
  // terminate as soon as the worker handle becomes available instead of leaking it.
  workerPromise.then((value) => {
    worker = value
    if (signal?.aborted) value.terminate().catch(() => {})
  }).catch(() => {})
  try {
    worker = await withAbort(workerPromise, signal, () => worker?.terminate().catch(() => {}))
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw abortError()
    throw new Error(`${file.name} OCR 初始化失败：${error?.message || error || '浏览器无法加载本地识别引擎'}`)
  }
  return {
    async recognize(image, nextContext = {}) {
      context = { ...context, ...nextContext }
      throwIfAborted(signal)
      reportProgress(onProgress, { ...context, status: 'recognizing text', progress: context.base + context.span * 0.9 })
      // Progress callbacks may cancel synchronously; do not start a job on a terminated worker.
      throwIfAborted(signal)
      let result
      try {
        result = await withAbort(worker.recognize(image), signal, () => worker.terminate().catch(() => {}))
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw abortError()
        throw new Error(`${file.name} OCR 识别失败：${error?.message || error || '无法识别图片文字'}`)
      }
      throwIfAborted(signal)
      return tidy(result?.data?.text)
    },
    async close() {
      await worker?.terminate().catch(() => {})
    },
  }
}

async function parseImage(file, options) {
  throwIfAborted(options.signal)
  const data = new Uint8Array(await withAbort(file.arrayBuffer(), options.signal))
  throwIfAborted(options.signal)
  const dimensions = imageDimensions(data)
  if (dimensions) validateImagePixels(file, dimensions.width, dimensions.height)
  let bitmap
  try {
    bitmap = await withAbort(createImageBitmap(file), options.signal, undefined, (value) => value.close?.())
  } catch (error) {
    if (options.signal?.aborted || error?.name === 'AbortError') throw abortError()
    throw new Error(`${file.name} 图片解析失败：${error?.message || '不是有效的 PNG/JPG/WebP 图片'}`)
  }
  try {
    throwIfAborted(options.signal)
    validateImagePixels(file, bitmap.width, bitmap.height)
    const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height))
    const { canvas, context } = makeCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)))
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await withAbort(canvasBlob(canvas), options.signal)
    const session = await createOcrSession(file, { ...options, page: 1, pageCount: 1, base: 0, span: 1 })
    try {
      const recognized = await session.recognize(blob)
      if (!recognized.text) throw new Error(`${file.name} 没有识别到文字；请确认图片清晰并包含可读文本`)
      reportProgress(options.onProgress, { page: 1, pageCount: 1, status: 'done', progress: 1 })
      return {
        ...tidy(`<!-- page 1/1 source=ocr -->\n${recognized.text}`),
        kind: 'image',
        pages: 1,
        ocr: true,
        pageSources: [{ page: 1, source: 'ocr' }],
      }
    } finally {
      await session.close()
    }
  } finally {
    bitmap.close?.()
  }
}

async function extractPdfText(page, file, signal, budget) {
  // PDF.js exposes 100-item chunks. Consume them directly instead of first
  // materializing an unbounded getTextContent() array for a hostile page.
  const reader = page.streamTextContent().getReader()
  const lines = []
  let line = ''
  let lastY = null
  try {
    while (true) {
      throwIfAborted(signal)
      const { value, done } = await withAbort(reader.read(), signal)
      if (done) break
      budget.textItems += value.items.length
      budget.textChars += value.items.reduce((sum, item) => sum + (typeof item.str === 'string' ? item.str.length : 0), 0)
      if (budget.textItems > MAX_PDF_TEXT_ITEMS) {
        throw new Error(`${file.name} PDF 文本项目超过 2 万项上限；请拆分文档后重试`)
      }
      if (budget.textChars > MAX_PDF_TEXT_CHARS) {
        throw new Error(`${file.name} PDF 文本超过 200 万字符工作量上限；请拆分文档后重试`)
      }
      for (const item of value.items) {
        if (typeof item.str !== 'string') continue
        const y = item.transform?.[5]
        if (lastY != null && y != null && Math.abs(y - lastY) > 2) {
          if (line.trim()) lines.push(line.trim())
          line = ''
        }
        line += item.str
        if (item.hasEOL) {
          if (line.trim()) lines.push(line.trim())
          line = ''
        }
        lastY = y
      }
    }
    if (line.trim()) lines.push(line.trim())
    return lines.join('\n').trim()
  } finally {
    // Do not cancel PDF.js's stream: its worker can subsequently close an already
    // errored controller and raise an uncaught TypeError. The outer doc.destroy()
    // terminates the worker; releasing the reader leaves only a bounded chunk queue.
    reader.releaseLock()
  }
}

async function parsePdf(file, options = {}) {
  const { signal, onProgress } = options
  throwIfAborted(signal)
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const data = new Uint8Array(await withAbort(file.arrayBuffer(), signal))
  throwIfAborted(signal)
  let doc
  try {
    const loadingTask = pdfjs.getDocument({
      data,
      isEvalSupported: false,
      maxImageSize: MAX_IMAGE_PIXELS,
      canvasMaxAreaInBytes: 32 * 1024 * 1024,
    })
    doc = await withAbort(loadingTask.promise, signal, () => loadingTask.destroy().catch(() => {}))
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw abortError()
    throw new Error(`${file.name} PDF 解析失败：${error?.message || error || '文件无效或已加密'}`)
  }
  const pages = []
  const pageSources = []
  const warnings = []
  const budget = { textItems: 0, textChars: 0, renderPixels: 0, ocrPages: 0 }
  let total = 0
  let ocrSession = null
  let ocrLimitReported = false
  let renderLimitReported = false
  try {
    if (!Number.isInteger(doc.numPages) || doc.numPages < 1) throw new Error(`${file.name} PDF 没有可读取页面`)
    if (doc.numPages > MAX_PDF_PAGES) {
      throw new Error(`${file.name} PDF 共 ${doc.numPages} 页，超过 300 页上限；请拆分文档后重试`)
    }
    for (let i = 1; i <= doc.numPages; i += 1) {
      throwIfAborted(signal)
      if (total >= MAX_CHARS) break
      const base = (i - 1) / doc.numPages
      const span = 1 / doc.numPages
      reportProgress(onProgress, { page: i, pageCount: doc.numPages, status: 'reading page', progress: base })
      const page = await withAbort(doc.getPage(i), signal)
      try {
        const pageText = await extractPdfText(page, file, signal, budget)
        if (pageText) {
          pages.push(`<!-- page ${i}/${doc.numPages} -->\n${pageText}`)
          pageSources.push({ page: i, source: 'text' })
          total += pageText.length
          if (total > MAX_CHARS && !warnings.includes('PDF 文本超过 30 万字符，已截断')) {
            warnings.push('PDF 文本超过 30 万字符，已截断')
          }
          reportProgress(onProgress, { page: i, pageCount: doc.numPages, status: 'text extracted', progress: base + span * 0.95 })
          continue
        }

        pageSources.push({ page: i, source: 'empty' })
        reportProgress(onProgress, { page: i, pageCount: doc.numPages, status: 'rendering page for OCR', progress: base + span * 0.05 })
        if (budget.ocrPages >= MAX_PDF_OCR_PAGES) {
          pageSources[pageSources.length - 1] = { page: i, source: 'skipped' }
          if (!ocrLimitReported) {
            warnings.push('PDF 图片页识别超过 60 页上限，其余图片页仅保留页码')
            ocrLimitReported = true
          }
          continue
        }
        try {
          const original = page.getViewport({ scale: 1 })
          const scale = Math.min(3, 2200 / Math.max(original.width, original.height))
          const viewport = page.getViewport({ scale })
          const width = Math.max(1, Math.ceil(viewport.width))
          const height = Math.max(1, Math.ceil(viewport.height))
          const pagePixels = width * height
          if (!Number.isSafeInteger(pagePixels) || !Number.isFinite(width) || !Number.isFinite(height)
            || pagePixels > MAX_PDF_PAGE_PIXELS || budget.renderPixels + pagePixels > MAX_PDF_RENDER_PIXELS) {
            pageSources[pageSources.length - 1] = { page: i, source: 'skipped' }
            if (!renderLimitReported) {
              warnings.push('PDF 渲染超过 600 万像素/页或 1.2 亿像素总上限，超限页面仅保留页码')
              renderLimitReported = true
            }
            continue
          }
          budget.renderPixels += pagePixels
          budget.ocrPages += 1
          const { canvas, context } = makeCanvas(width, height)
          const renderTask = page.render({ canvasContext: context, viewport, canvas })
          await withAbort(renderTask.promise, signal, () => {
            try { renderTask.cancel?.() } catch { /* ignore */ }
          })
          throwIfAborted(signal)
          const blob = await withAbort(canvasBlob(canvas), signal)
          if (!ocrSession) ocrSession = await createOcrSession(file, { signal, onProgress, page: i, pageCount: doc.numPages, base, span })
          const recognized = await ocrSession.recognize(blob, { page: i, pageCount: doc.numPages, base, span })
          if (recognized.text) {
            pages.push(`<!-- page ${i}/${doc.numPages} source=ocr -->\n${recognized.text}`)
            pageSources[pageSources.length - 1] = { page: i, source: 'ocr' }
            total += recognized.text.length
          } else {
            warnings.push(`第 ${i} 页没有识别到文字`)
          }
        } catch (error) {
          if (signal?.aborted || error?.name === 'AbortError') throw abortError()
          warnings.push(`第 ${i} 页 OCR 失败：${error?.message || error || '无法渲染或识别该页'}`)
        }
        reportProgress(onProgress, { page: i, pageCount: doc.numPages, status: 'page complete', progress: base + span * 0.95 })
      } finally {
        try { page.cleanup() } catch { /* ignore */ }
      }
    }
    if (!pages.length) {
      const detail = warnings.length ? `；${warnings.join('；')}` : ''
      throw new Error(`${file.name} 没有识别到文字${detail}`)
    }
    reportProgress(onProgress, { page: pageSources.length, pageCount: doc.numPages, status: 'done', progress: 1 })
    return {
      ...tidy(pages.join('\n\n')),
      pages: doc.numPages,
      kind: 'pdf',
      ocr: pageSources.some((item) => item.source === 'ocr'),
      pageSources,
      ...(warnings.length ? { warnings } : {}),
    }
  } finally {
    await ocrSession?.close()
    try { await doc.destroy() } catch { /* ignore */ }
  }
}

async function parseDocx(file, options = {}) {
  const { signal } = options
  throwIfAborted(signal)
  const mammoth = await withAbort(import('mammoth/mammoth.browser.js'), signal)
  throwIfAborted(signal)
  const arrayBuffer = await withAbort(file.arrayBuffer(), signal)
  throwIfAborted(signal)
  const result = await withAbort(mammoth.extractRawText({ arrayBuffer }), signal)
  throwIfAborted(signal)
  return { ...tidy(result.value), kind: 'docx' }
}

const PPTX_MAX_SLIDES = 200

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

export function slideXmlToText(xml) {
  const text = String(xml || '')
    .replace(/<a:br\s*\/>/g, '\n')
    .replace(/<\/a:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
  return tidy(decodeXmlEntities(text)).text
}

function zipDirectory(buffer) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是有效的 PPTX 文件（缺少 ZIP 目录）')
  const count = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)
  const entries = new Map()
  const decoder = new TextDecoder()
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break
    const method = view.getUint16(offset + 10, true)
    const compressed = view.getUint32(offset + 20, true)
    const nameLen = view.getUint16(offset + 28, true)
    const extraLen = view.getUint16(offset + 30, true)
    const commentLen = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen))
    entries.set(name, { method, compressed, localOffset })
    offset += 46 + nameLen + extraLen + commentLen
  }
  return { bytes, view, entries }
}

async function readZipEntry(zip, name, signal) {
  const entry = zip.entries.get(name)
  if (!entry) return ''
  const local = entry.localOffset
  if (local + 30 > zip.bytes.length || zip.view.getUint32(local, true) !== 0x04034b50) return ''
  const nameLen = zip.view.getUint16(local + 26, true)
  const extraLen = zip.view.getUint16(local + 28, true)
  const start = local + 30 + nameLen + extraLen
  const data = zip.bytes.subarray(start, start + entry.compressed)
  throwIfAborted(signal)
  if (entry.method === 0) return new TextDecoder().decode(data)
  if (entry.method !== 8) throw new Error('PPTX 使用了不支持的压缩方式')
  if (typeof DecompressionStream !== 'function') throw new Error('当前浏览器不支持解压 PPTX，请改用 PDF 或图片导入')
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const out = await withAbort(new Response(stream).arrayBuffer(), signal)
  throwIfAborted(signal)
  return new TextDecoder().decode(new Uint8Array(out))
}

export async function parsePptx(file, options = {}) {
  const { signal } = options
  throwIfAborted(signal)
  const buffer = await withAbort(file.arrayBuffer(), signal)
  throwIfAborted(signal)
  const zip = zipDirectory(buffer)
  const slides = [...zip.entries.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]))
  if (!slides.length) throw new Error(`${file.name} 中没有找到幻灯片文本`)
  const pages = []
  const warnings = []
  for (const name of slides.slice(0, PPTX_MAX_SLIDES)) {
    const number = Number(name.match(/(\d+)\.xml$/)[1])
    try {
      const text = slideXmlToText(await readZipEntry(zip, name, signal))
      if (text) pages.push(`## 第 ${number} 页\n${text}`)
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      warnings.push(`第 ${number} 页读取失败`)
    }
  }
  if (!pages.length) throw new Error(`${file.name} 没有识别到幻灯片文字`)
  if (slides.length > PPTX_MAX_SLIDES) warnings.push(`仅解析前 ${PPTX_MAX_SLIDES} 页`)
  return {
    ...tidy(pages.join('\n\n')),
    pages: slides.length,
    kind: 'pptx',
    ocr: false,
    ...(warnings.length ? { warnings } : {}),
  }
}

export function planDocumentImports(files = []) {
  const imports = []
  const skipped = []
  for (const item of Array.isArray(files) ? files : []) {
    const name = String(item?.name || '未命名文件')
    if (item?.error) {
      skipped.push({ name, reason: String(item.error).slice(0, 300) })
      continue
    }
    const content = String(item?.parsed?.text ?? item?.parsed?.content ?? '').trim()
    if (!content) {
      skipped.push({ name, reason: '没有可提取文本；请确认文件包含可读文字' })
      continue
    }
    imports.push({
      name,
      content: content.slice(0, MAX_CHARS),
      kind: item.parsed.kind || 'text',
      pages: item.parsed.pages,
      ocr: item.parsed.ocr === true,
      pageSources: Array.isArray(item.parsed.pageSources) ? item.parsed.pageSources : undefined,
      warnings: Array.isArray(item.parsed.warnings) ? item.parsed.warnings : undefined,
      truncated: item.parsed.truncated === true || content.length > MAX_CHARS,
    })
  }
  return { imports, skipped }
}

export function buildDocumentImportPayloadFiles(parsedFiles, importedAt = new Date()) {
  const { imports } = planDocumentImports(parsedFiles)
  const date = importedAt instanceof Date ? importedAt : new Date(importedAt)
  const imported = (Number.isFinite(date.getTime()) ? date : new Date()).toISOString().slice(0, 10)
  return imports.map((item) => {
    const base = String(item.name || '导入').replace(/\.[^.]+$/, '')
    if (item.kind === 'text' || /\.(md|markdown|txt|csv|tsv|json|html?)$/i.test(item.name)) {
      return {
        path: /\.(md|markdown)$/i.test(item.name) ? item.name : `${base}.md`,
        folder: '导入',
        // Direct imports must use the same bounded planner output as parsed documents.
        content: item.content,
      }
    }
    const meta = [`source: ${item.name}`, `imported: ${imported}`, item.pages ? `pages: ${item.pages}` : '', item.ocr ? 'ocr: local' : '', item.truncated ? 'truncated: true' : ''].filter(Boolean).join('\n')
    const warningText = item.warnings?.length ? `> 导入注意：${item.warnings.join('；')}\n\n` : ''
    return {
      path: `${base}.md`,
      folder: '导入',
      content: `---\n${meta}\ntags: [资料, 导入]\n---\n\n# ${base}\n\n> 由 ${item.name} 解析得到，保留原文供检索、讲解与出题引用。\n\n${warningText}${item.content}`,
    }
  })
}

export async function parseDocumentFile(file, options = {}) {
  validateFile(file)
  throwIfAborted(options.signal)
  const ext = (file.name.split('.').pop() || '').toLowerCase()
  if (ext === 'pdf' || file.type === 'application/pdf') return parsePdf(file, options)
  if (ext === 'docx' || file.type.includes('wordprocessingml')) return parseDocx(file, options)
  if (ext === 'pptx' || file.type.includes('presentationml')) return parsePptx(file, options)
  if (IMAGE_EXTENSIONS.has(ext) || IMAGE_TYPES.has(file.type)) return parseImage(file, options)
  if (['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'html', 'htm'].includes(ext) || file.type.startsWith('text/')) {
    throwIfAborted(options.signal)
    const text = await withAbort(file.text(), options.signal)
    throwIfAborted(options.signal)
    return { ...tidy(text), kind: 'text' }
  }
  // Unknown extension: try a bounded UTF-8 text read. Clearly binary files
  // return null so the import layer can keep a partial file candidate and,
  // when a model is configured, let AI infer only from name + MIME.
  return parseTextFallback(file, options)
}