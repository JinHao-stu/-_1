import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, createServer } from '../app/node_modules/vite/dist/node/index.js'

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)))
const appRoot = join(repo, 'app')
const fixtureModule = join(repo, 'dev/import-ocr-fixtures.js')
const chromeCandidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean)

let vite
let staticServer
let productionRoot
let chrome
let chromeStderr = ''
let profile
let socket
let cdpId = 0
let origin
const productionMode = process.env.IMPORT_OCR_PRODUCTION === '1'
const pending = new Map()
const networkRequests = []
const browserErrors = []

function send(method, params = {}) {
  const id = ++cdpId
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`Chrome DevTools timeout: ${method}`))
    }, 180000)
    pending.set(id, { resolve, reject, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate(expression) {
  const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'Browser evaluation failed')
  }
  return response.result.value
}

async function parse(fixture, options = '{}') {
  return evaluate(`(async () => {
    const progress = []
    const controller = new AbortController()
    const opts = { signal: controller.signal, onProgress: (value) => progress.push(value), ...${options} }
    try {
      const result = await window.__ocrTest.parseDocumentFile(window.__ocrTest.fixtures.${fixture}, opts)
      return { ok: true, result, progress }
    } catch (error) {
      return { ok: false, error: { name: error?.name, message: error?.message }, progress }
    }
  })()`)
}

before(async () => {
  if (productionMode) {
    productionRoot = await mkdtemp(join(appRoot, '.import-ocr-production-'))
    const outputRoot = join(productionRoot, 'dist')
    await writeFile(join(productionRoot, 'index.html'), '<!doctype html><html><body><script type="module" src="/entry.js"></script></body></html>')
    await writeFile(join(productionRoot, 'entry.js'), `
      import * as parser from ${JSON.stringify(join(appRoot, 'src/lib/parse-file.js'))}
      import { makeImportOcrFixtures } from ${JSON.stringify(fixtureModule)}
      const { parseDocumentFile, planDocumentImports, buildDocumentImportPayloadFiles } = parser
      ;(async () => {
        try {
          window.__ocrTest = { parseDocumentFile, planDocumentImports, buildDocumentImportPayloadFiles, fixtures: await makeImportOcrFixtures() }
          window.__ocrReady = true
        } catch (error) {
          window.__ocrFixtureError = error?.stack || String(error)
        }
      })()
    `)
    await build({
      root: productionRoot,
      configFile: join(appRoot, 'vite.config.js'),
      publicDir: join(appRoot, 'public'),
      logLevel: 'error',
      build: { outDir: outputRoot, emptyOutDir: true },
    })
    const contentTypes = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.mjs': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.wasm': 'application/wasm',
      '.gz': 'application/gzip',
    }
    staticServer = createHttpServer(async (req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
        const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
        const filePath = join(outputRoot, relativePath)
        if (!filePath.startsWith(`${outputRoot}/`) || !(await stat(filePath)).isFile()) {
          res.writeHead(404).end('Not found')
          return
        }
        res.setHeader('Content-Type', contentTypes[extname(filePath)] || 'application/octet-stream')
        res.end(await readFile(filePath))
      } catch {
        res.writeHead(404).end('Not found')
      }
    })
    await new Promise((resolveListen) => staticServer.listen(0, '127.0.0.1', resolveListen))
    origin = `http://127.0.0.1:${staticServer.address().port}`
  } else {
    vite = await createServer({
      root: appRoot,
      configFile: join(appRoot, 'vite.config.js'),
      appType: 'custom',
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, fs: { allow: [repo] } },
    })
    vite.middlewares.use('/__import-ocr-test', (_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(`<!doctype html><html><body><script type="module">
        import * as parser from '/src/lib/parse-file.js'
        import { makeImportOcrFixtures } from '/@fs${fixtureModule}'
        const { parseDocumentFile, planDocumentImports, buildDocumentImportPayloadFiles } = parser
        try {
          window.__ocrTest = { parseDocumentFile, planDocumentImports, buildDocumentImportPayloadFiles, fixtures: await makeImportOcrFixtures() }
          window.__ocrReady = true
        } catch (error) {
          window.__ocrFixtureError = error?.stack || String(error)
        }
      </script></body></html>`)
    })
    await vite.listen()
    const address = vite.httpServer.address()
    origin = `http://127.0.0.1:${address.port}`
  }
  const testPath = productionMode ? '/' : '/__import-ocr-test'

  const { access } = await import('node:fs/promises')
  let chromePath
  for (const candidate of chromeCandidates) {
    try { await access(candidate); chromePath = candidate; break } catch { /* try next candidate */ }
  }
  if (!chromePath) throw new Error('Set CHROME_PATH to a Chromium/Chrome executable to run real browser OCR tests')

  profile = await mkdtemp(join(tmpdir(), 'coisle-import-ocr-'))
  chrome = spawn(chromePath, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
    `--remote-debugging-port=0`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  chrome.stderr.on('data', (chunk) => { chromeStderr += chunk.toString() })
  const debuggerUrl = await new Promise((resolveUrl, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Chrome startup timed out: ${chromeStderr}`)), 20000)
    chrome.on('error', (error) => { clearTimeout(timeout); reject(error) })
    chrome.on('exit', (code) => { clearTimeout(timeout); reject(new Error(`Chrome exited ${code}: ${chromeStderr}`)) })
    chrome.stderr.on('data', () => {
      const match = chromeStderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) { clearTimeout(timeout); resolveUrl(match[1]) }
    })
  })
  const port = new URL(debuggerUrl).port
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const page = targets.find((target) => target.type === 'page')
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolveOpen, reject) => {
    socket.addEventListener('open', resolveOpen, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.id) {
      const item = pending.get(message.id)
      if (!item) return
      pending.delete(message.id)
      clearTimeout(item.timer)
      if (message.error) item.reject(new Error(message.error.message))
      else item.resolve(message.result)
      return
    }
    if (message.method === 'Network.requestWillBeSent') networkRequests.push(message.params.request)
    if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails)
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Page.navigate', { url: `${origin}${testPath}` })
  await evaluate(`new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      if (window.__ocrReady) return resolve(true)
      if (window.__ocrFixtureError) return reject(new Error(window.__ocrFixtureError))
      if (Date.now() - started > 30000) return reject(new Error('OCR fixture page did not initialize'))
      setTimeout(check, 20)
    }
    check()
  })`)
})

after(async () => {
  socket?.close()
  if (chrome && chrome.exitCode == null) {
    chrome.kill('SIGTERM')
    await new Promise((resolveExit) => chrome.once('exit', resolveExit))
  }
  await vite?.close()
  await new Promise((resolveClose) => staticServer?.close(resolveClose))
  if (productionRoot) await rm(productionRoot, { recursive: true, force: true })
  if (profile) await rm(profile, { recursive: true, force: true })
})

test('PNG image import performs real local OCR with page provenance', async () => {
  const outcome = await parse('png')
  assert.equal(outcome.ok, true, outcome.error?.message)
  assert.equal(outcome.result.kind, 'image')
  assert.equal(outcome.result.pages, 1)
  assert.match(outcome.result.text, /LOCAL OCR/)
  assert.match(outcome.result.text, /SECOND LINE/)
  assert.match(outcome.result.text, /\d{5}/)
  assert.match(outcome.result.text, /<!-- page 1\/1 source=ocr -->/)
  assert.deepEqual(outcome.result.pageSources, [{ page: 1, source: 'ocr' }])
  assert.equal(outcome.progress.at(-1)?.progress, 1)
})

test('JPEG image import performs real local OCR', async () => {
  const outcome = await parse('jpg')
  assert.equal(outcome.ok, true, outcome.error?.message)
  assert.equal(outcome.result.kind, 'image')
  assert.match(outcome.result.text, /LOCAL OCR/)
  assert.match(outcome.result.text, /SECOND LINE/)
  assert.match(outcome.result.text, /\d{5}/)
  assert.deepEqual(outcome.result.pageSources, [{ page: 1, source: 'ocr' }])
})

test('WebP image import performs real local OCR', async () => {
  const outcome = await parse('webp')
  assert.equal(outcome.ok, true, outcome.error?.message)
  assert.equal(outcome.result.kind, 'image')
  assert.match(outcome.result.text, /LOCAL OCR/)
  assert.match(outcome.result.text, /SECOND LINE/)
  assert.match(outcome.result.text, /\d{5}/)
  assert.deepEqual(outcome.result.pageSources, [{ page: 1, source: 'ocr' }])
})

test('image-only PDF OCR processes every page and reports page progress', async () => {
  const outcome = await parse('scannedPdf')
  assert.equal(outcome.ok, true, outcome.error?.message)
  assert.equal(outcome.result.kind, 'pdf')
  assert.equal(outcome.result.pages, 2)
  assert.match(outcome.result.text, /LOCAL OCR 12345/)
  assert.match(outcome.result.text, /PDF PAGE TWO/)
  assert.match(outcome.result.text, /SCANNED DOCUMENT/)
  assert.match(outcome.result.text, /\d{5}/)
  assert.match(outcome.result.text, /<!-- page 1\/2 source=ocr -->/)
  assert.match(outcome.result.text, /<!-- page 2\/2 source=ocr -->/)
  assert.deepEqual(outcome.result.pageSources, [{ page: 1, source: 'ocr' }, { page: 2, source: 'ocr' }])
  assert.ok(outcome.progress.some((item) => item.page === 1))
  assert.ok(outcome.progress.some((item) => item.page === 2))
  assert.equal(outcome.progress.at(-1)?.progress, 1)
})

test('mixed PDF preserves embedded text and only OCRs its image-only page', async () => {
  const outcome = await parse('mixedPdf')
  assert.equal(outcome.ok, true, outcome.error?.message)
  assert.match(outcome.result.text, /Embedded PDF text 24680/)
  assert.match(outcome.result.text, /PDF PAGE TWO/)
  assert.match(outcome.result.text, /SCANNED DOCUMENT/)
  assert.match(outcome.result.text, /\d{5}/)
  assert.match(outcome.result.text, /<!-- page 1\/2 -->\nEmbedded PDF text 24680/)
  assert.match(outcome.result.text, /<!-- page 2\/2 source=ocr -->/)
  assert.deepEqual(outcome.result.pageSources, [{ page: 1, source: 'text' }, { page: 2, source: 'ocr' }])
})

test('ordinary text PDF extraction and page markers remain unchanged', async () => {
  const outcome = await parse('textPdf')
  assert.equal(outcome.ok, true, outcome.error?.message)
  assert.equal(outcome.result.text, '<!-- page 1/1 -->\nEmbedded PDF text 24680')
  assert.equal(outcome.result.pages, 1)
  assert.deepEqual(outcome.result.pageSources, [{ page: 1, source: 'text' }])
})

test('DOCX import still extracts real document text', async () => {
  const outcome = await parse('docx')
  assert.equal(outcome.ok, true, outcome.error?.message)
  assert.equal(outcome.result.kind, 'docx')
  assert.match(outcome.result.text, /DOCX local text 11223/)
})

test('Markdown and plain text imports keep their existing behavior', async () => {
  const markdown = await parse('markdown')
  assert.equal(markdown.ok, true, markdown.error?.message)
  assert.equal(markdown.result.kind, 'text')
  assert.equal(markdown.result.text, '# Markdown fixture\n\nLOCAL markdown 31415')
  const text = await parse('text')
  assert.equal(text.ok, true, text.error?.message)
  assert.equal(text.result.kind, 'text')
  assert.equal(text.result.text, 'Plain text fixture 27182')
})

test('blank images fail clearly instead of returning OCR markers as fake text', async () => {
  const outcome = await parse('blankPng')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.error.name, 'Error')
  assert.match(outcome.error.message, /没有识别到文字|未识别到文字/)
})

test('an image-only PDF with no recognized text fails clearly', async () => {
  const outcome = await parse('blankPdf')
  assert.equal(outcome.ok, false)
  assert.match(outcome.error.message, /没有识别到文字|未识别到文字/)
})

test('corrupt images surface a parsing failure', async () => {
  const outcome = await parse('corruptPng')
  assert.equal(outcome.ok, false)
  assert.match(outcome.error.message, /图片|OCR|解析|识别/)
})

test('an already-aborted import stops before OCR starts', async () => {
  const outcome = await evaluate(`(async () => {
    const controller = new AbortController()
    controller.abort()
    try {
      await window.__ocrTest.parseDocumentFile(window.__ocrTest.fixtures.png, { signal: controller.signal })
      return { ok: true }
    } catch (error) {
      return { ok: false, name: error?.name }
    }
  })()`)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.name, 'AbortError')
})

test('cancellation during recognition terminates the OCR job promptly', async () => {
  const outcome = await evaluate(`(async () => {
    const controller = new AbortController()
    const started = Date.now()
    try {
      await window.__ocrTest.parseDocumentFile(window.__ocrTest.fixtures.png, {
        signal: controller.signal,
        onProgress: (value) => {
          if (value.status === 'recognizing text') controller.abort()
        },
      })
      return { ok: true, elapsed: Date.now() - started }
    } catch (error) {
      return { ok: false, name: error?.name, elapsed: Date.now() - started }
    }
  })()`)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.name, 'AbortError')
  assert.ok(outcome.elapsed < 15000, `cancellation took ${outcome.elapsed}ms`)
})

test('the shared parser enforces the existing 12MB file bound', async () => {
  const outcome = await evaluate(`(async () => {
    const file = new File([new Uint8Array(12 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })
    try {
      await window.__ocrTest.parseDocumentFile(file)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error?.message }
    }
  })()`)
  assert.equal(outcome.ok, false)
  assert.match(outcome.message, /12MB/)
})

test('a compressed image over the decoded-pixel budget fails before OCR', async () => {
  const compressedBytes = await evaluate('window.__ocrTest.fixtures.pixelBomb.size')
  assert.ok(compressedBytes < 100000, `expected a tiny bomb, got ${compressedBytes} compressed bytes`)
  const outcome = await parse('pixelBomb')
  assert.equal(outcome.ok, false)
  assert.match(outcome.error.message, /2400 万像素/)
  assert.ok(outcome.progress.length === 0, 'an oversized image must not start rendering or OCR')
})

test('an extended WebP cannot hide a larger decoded bitmap behind a small canvas', async () => {
  const outcome = await parse('webpBomb')
  assert.equal(outcome.ok, false)
  assert.match(outcome.error.message, /2400 万像素/)
  assert.ok(outcome.progress.length === 0, 'the hidden WebP bitmap must not reach rendering or OCR')
})

test('a PDF over the page budget fails before reading any page', async () => {
  const outcome = await parse('hugePageCountPdf')
  assert.equal(outcome.ok, false)
  assert.match(outcome.error.message, /300 页/)
  assert.ok(outcome.progress.length === 0, 'an oversized PDF must not start page work')
})

test('PDF text extraction stops at the explicit text-item work budget', async () => {
  const outcome = await parse('textWorkPdf')
  assert.equal(outcome.ok, false)
  assert.match(outcome.error.message, /2 万项/)
})

test('a bitmap that resolves after cancellation is closed', async () => {
  const outcome = await evaluate(`(async () => {
    const original = window.createImageBitmap
    const controller = new AbortController()
    let decoded
    window.createImageBitmap = (...args) => new Promise((resolve, reject) => {
      original(...args).then((bitmap) => { decoded = bitmap; controller.abort(); resolve(bitmap) }, reject)
    })
    try {
      const parsing = window.__ocrTest.parseDocumentFile(window.__ocrTest.fixtures.png, { signal: controller.signal })
        .then(() => ({ ok: true }), (error) => ({ ok: false, name: error?.name }))
      const deadline = Date.now() + 5000
      while (!decoded && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
      if (!decoded) return { stage: 'decode', ok: true }
      controller.abort()
      const result = await parsing
      await new Promise((resolve) => setTimeout(resolve, 20))
      let closed = false
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      try { context.drawImage(decoded, 0, 0) } catch { closed = true }
      decoded.close()
      return { ...result, closed }
    } finally {
      window.createImageBitmap = original
      decoded?.close()
    }
  })()`)
  assert.equal(outcome.stage, undefined, 'fixture bitmap did not decode')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.name, 'AbortError')
  assert.equal(outcome.closed, true, 'the late decoded bitmap remained usable after cancellation')
})

test('DOCX cancellation interrupts a pending file read', async () => {
  const outcome = await evaluate(`(async () => {
    const source = window.__ocrTest.fixtures.docx
    const file = new File([source], 'cancelled.docx', { type: source.type })
    const read = file.arrayBuffer.bind(file)
    let release
    file.arrayBuffer = () => new Promise((resolve) => { release = () => resolve(read()) })
    const controller = new AbortController()
    const parsing = window.__ocrTest.parseDocumentFile(file, { signal: controller.signal })
      .then(() => ({ ok: true }), (error) => ({ ok: false, name: error?.name }))
    const deadline = Date.now() + 1000
    while (!release && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
    controller.abort()
    release?.()
    return parsing
  })()`)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.name, 'AbortError')
})

test('Vault direct imports use the same 300k planned content as parsed imports', async () => {
  assert.equal(await evaluate('typeof window.__ocrTest.buildDocumentImportPayloadFiles'), 'function')
  const payload = await evaluate(`window.__ocrTest.buildDocumentImportPayloadFiles([
      { name: 'notes.md', directText: true, parsed: { kind: 'text', text: '# Keep\\n' + 'x'.repeat(300010) } },
      { name: 'scan.pdf', parsed: { kind: 'pdf', text: 'PDF planned text', pages: 2, ocr: true, truncated: true } },
      { name: 'mime-only.bin', parsed: { kind: 'text', text: 'MIME direct text' } },
    ], new Date('2026-01-02T00:00:00Z'))`)
  assert.equal(payload[0].path, 'notes.md')
  assert.equal(payload[0].folder, '导入')
  assert.equal(payload[0].content.length, 300000)
  assert.ok(payload[0].content.startsWith('# Keep\n'))
  assert.equal(payload[0].content.at(-1), 'x')
  assert.equal(payload[1].path, 'scan.md')
  assert.match(payload[1].content, /pages: 2\nocr: local\ntruncated: true/)
  assert.ok(payload[1].content.endsWith('PDF planned text'))
  assert.deepEqual(payload[2], { path: 'mime-only.md', folder: '导入', content: 'MIME direct text' })
})

test('unsupported files remain explicit skips in the import planner', async () => {
  const outcome = await evaluate(`window.__ocrTest.planDocumentImports([
    { name: 'unknown.bin', parsed: null },
    { name: 'empty.png', parsed: { kind: 'image', text: '' } },
    { name: 'good.txt', parsed: { kind: 'text', text: 'real text' } },
  ])`)
  assert.equal(outcome.imports.length, 1)
  assert.equal(outcome.imports[0].name, 'good.txt')
  assert.equal(outcome.skipped.length, 2)
  assert.match(outcome.skipped[1].reason, /没有可提取文本/)
})

test('OCR never uploads user files and loads recognition assets from the app origin', () => {
  assert.ok(networkRequests.length > 0)
  for (const request of networkRequests) {
    assert.ok(['GET', 'HEAD'].includes(request.method), `Unexpected ${request.method} request during file import`)
    assert.equal(new URL(request.url).origin, origin, `Remote OCR/file request: ${request.url}`)
  }
  assert.deepEqual(browserErrors, [])
})
