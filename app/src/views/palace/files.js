/**
 * 知栖的本地文件：EPUB / PDF 只保存在这台机器的 IndexedDB 里，不上传。
 * 笔记里只写一个隐藏标记，指向本机的文件 id；换设备时标记会变成"文件不在这台机器"，
 * 不会悄悄丢失或改写成别的内容。
 */
import { getOwnerScope } from '../../lib/owner-scope.js'
import { api } from '../../lib/api.js'

const DB_NAME = 'coisle-palace-files'
const DB_VERSION = 1
const STORE = 'files'
const EPUB_SCRIPT = '/vendor/epub.min.js'
const JSZIP_SCRIPT = '/vendor/jszip.min.js'

export const FILE_MARKER_RE = /<!--\s*coisle-palace-file:([A-Za-z0-9_-]+)\s+(epub|pdf)\s*-->/i

export function palaceFileMarker({ id, type }) {
  return `<!-- coisle-palace-file:${id} ${type === 'pdf' ? 'pdf' : 'epub'} -->`
}

export function parsePalaceFileRef(text) {
  const match = String(text || '').match(FILE_MARKER_RE)
  if (!match) return null
  return { id: match[1], type: match[2].toLowerCase() }
}

function fileKey(id) {
  return `${getOwnerScope()}::${id}`
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('这个浏览器不支持本地文件存储'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('无法打开本地文件库'))
  })
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('本地文件库写入失败'))
    tx.onabort = () => reject(tx.error || new Error('本地文件库操作中止'))
  })
}

export async function putPalaceFile(file, { name, type } = {}) {
  const blob = file instanceof Blob ? file : new Blob([file])
  const id = `pf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).put({
    key: fileKey(id),
    id,
    owner: getOwnerScope(),
    name: String(name || file?.name || '未命名文件').slice(0, 240),
    type: type === 'pdf' ? 'pdf' : type === 'image' ? 'image' : 'epub',
    mime: String(file?.type || '').slice(0, 120),
    size: Number(blob.size) || 0,
    blob,
    at: Date.now(),
  })
  await txDone(tx)
  db.close()
  return { id, name: String(name || file?.name || '未命名文件'), size: Number(blob.size) || 0 }
}

export async function getPalaceFile(id) {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readonly')
  const request = tx.objectStore(STORE).get(fileKey(id))
  const record = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result || null)
    request.onerror = () => reject(request.error || new Error('读取本地文件失败'))
  })
  db.close()
  if (!record) return null
  return record
}

export async function deletePalaceFile(id) {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).delete(fileKey(id))
  await txDone(tx)
  db.close()
}

let libPromise = null
let pdfWorkerUrl = ''

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`)
    if (existing) {
      if (existing.dataset.loaded === '1') resolve()
      else {
        existing.addEventListener('load', () => resolve(), { once: true })
        existing.addEventListener('error', () => reject(new Error('阅读器脚本加载失败')), { once: true })
      }
      return
    }
    const script = document.createElement('script')
    script.src = src
    script.async = true
    script.onload = () => { script.dataset.loaded = '1'; resolve() }
    script.onerror = () => reject(new Error(`阅读器脚本加载失败：${src}`))
    document.head.appendChild(script)
  })
}

/** 按需加载 epub.js（约 220KB），只在第一次打开 EPUB 时下载。 */
export function loadEpubLib() {
  if (window.ePub) return Promise.resolve(window.ePub)
  if (!libPromise) {
    libPromise = (async () => {
      if (!window.JSZip) await loadScript(JSZIP_SCRIPT)
      await loadScript(EPUB_SCRIPT)
      if (!window.ePub) throw new Error('EPUB 阅读器没有加载成功')
      return window.ePub
    })().catch((err) => {
      libPromise = null
      throw err
    })
  }
  return libPromise
}

function flattenToc(items, depth = 0, out = []) {
  for (const item of Array.isArray(items) ? items : []) {
    const label = String(item?.label || '').trim()
    if (label) out.push({ label: label.slice(0, 160), depth, href: String(item?.href || '') })
    if (Array.isArray(item?.subitems) && depth < 3) flattenToc(item.subitems, depth + 1, out)
  }
  return out
}

/** 只读元数据与目录；不把 EPUB 内容写进笔记。 */
export async function readEpubMeta(file) {
  const ePub = await loadEpubLib()
  const buffer = await file.arrayBuffer()
  const book = ePub(buffer)
  try {
    await book.ready
    const metadata = await book.loaded.metadata
    const navigation = await book.loaded.navigation
    return {
      title: String(metadata?.title || '').trim() || file.name.replace(/\.epub$/i, ''),
      author: String(metadata?.creator || '').trim(),
      toc: flattenToc(navigation?.toc),
    }
  } finally {
    try { book.destroy() } catch { /* already closed */ }
  }
}

/** 本地服务读取 B 站 / YouTube 的标题与分集；云端没有这个路由时由调用方降级为手填。 */
export async function fetchVideoMeta(url) {
  try {
    return await api('/api/palace/video-meta', { method: 'POST', body: { url } })
  } catch (err) {
    const error = new Error(err?.message || '没有读到分集，可以手动填目录')
    error.status = err?.status
    throw error
  }
}
function flattenPdfOutline(items, depth = 0, out = []) {
  for (const item of Array.isArray(items) ? items : []) {
    const title = String(item?.title || '').replace(/\s+/g, ' ').trim()
    if (title) out.push({ label: title.slice(0, 160), depth })
    if (Array.isArray(item?.items) && depth < 2) flattenPdfOutline(item.items, depth + 1, out)
    if (out.length >= 120) break
  }
  return out
}

const PDF_HEADING_RE = /^(第\s*[一二三四五六七八九十百零〇\d]+\s*[章节篇讲部]|chapter\s+\d+|part\s+[ivxlcdm\d]+|\d+(?:\.\d+){0,3}\s+\S)/i

/** 读 PDF 的书签目录；扫描版没有书签时，从正文前几页里找像标题的行。 */
export async function readPdfMeta(file) {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?raw')
  // 本地静态服务把 .mjs 当 octet-stream 时会拒绝 module worker；用 Blob + text/javascript 启动。
  if (!pdfWorkerUrl) pdfWorkerUrl = URL.createObjectURL(new Blob([worker.default], { type: 'text/javascript' }))
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
  const data = new Uint8Array(await file.arrayBuffer())
  const task = pdfjs.getDocument({ data, disableFontFace: true })
  const pdf = await task.promise
  try {
    const info = await pdf.getMetadata().catch(() => null)
    const metadata = info?.info || {}
    const title = String(metadata.Title || '').trim() || file.name.replace(/\.pdf$/i, '')
    const outline = await pdf.getOutline().catch(() => null)
    let toc = flattenPdfOutline(outline)
    let source = 'outline'
    if (!toc.length) {
      source = 'text'
      const lines = []
      const pages = Math.min(4, pdf.numPages)
      for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber)
        const content = await page.getTextContent()
        const rows = new Map()
        for (const item of content.items) {
          const value = String(item?.str || '').trim()
          if (!value || !Array.isArray(item?.transform)) continue
          const y = Math.round(Number(item.transform[5]) || 0)
          rows.set(y, `${rows.get(y) || ''}${rows.has(y) ? ' ' : ''}${value}`)
        }
        for (const value of rows.values()) {
          const line = value.replace(/\s+/g, ' ').trim()
          if (line.length >= 3 && line.length <= 80 && PDF_HEADING_RE.test(line)) lines.push(line)
        }
      }
      toc = [...new Set(lines)].slice(0, 80).map((label) => ({ label, depth: 0 }))
    }
    return { title, pages: pdf.numPages, toc, source }
  } finally {
    try { await pdf.destroy() } catch { /* already closed */ }
  }
}

/** 扫描版 PDF：用本地 tesseract 识别前若干页，再从文字里找像标题的行。只在用户点「OCR 找目录」时触发。 */
export async function readPdfTocByOcr(file, options = {}) {
  const { parseDocumentFile } = await import('../../lib/parse-file.js')
  const parsed = await parseDocumentFile(file, options)
  const text = String(parsed?.text || '')
  const lines = text.split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 3 && line.length <= 80 && PDF_HEADING_RE.test(line))
  const toc = [...new Set(lines)].slice(0, 80).map((label) => ({ label, depth: 0 }))
  return {
    title: file.name.replace(/\.pdf$/i, ''),
    pages: Number(parsed?.pages) || 0,
    toc,
    ocr: parsed?.ocr === true,
    chars: text.length,
  }
}
