import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { application } from '../functions/routes.mjs'

class Query {
  constructor(rows) { this.rows = rows; this.table = ''; this.op = 'select'; this.filters = []; this.payload = null; this.limitN = Infinity }
  from(table) { this.table = table; return this }
  select() { this.op = 'select'; return this }
  eq(key, value) { this.filters.push([key, value]); return this }
  limit(n) { this.limitN = n; return this }
  insert(row) { this.op = 'insert'; this.payload = row; return this }
  insertIfAbsent(row) { this.op = 'insertIfAbsent'; this.payload = row; return this }
  update(patch) { this.op = 'update'; this.payload = patch; return this }
  run() {
    if (this.table !== 'coisle_docs') return { data: null, error: { code: 'unknown_table' } }
    const matches = (row) => this.filters.every(([key, value]) => row[key] === value)
    if (this.op === 'select') return { data: this.rows.filter(matches).slice(0, this.limitN).map((row) => ({ ...row })), error: null }
    const exists = this.rows.some((row) => row.owner_id === this.payload.owner_id && row.doc_key === this.payload.doc_key)
    if (this.op === 'insertIfAbsent') {
      if (exists) return { data: [], error: null }
      this.rows.push({ ...this.payload })
      return { data: [this.payload], error: null }
    }
    if (this.op === 'insert') {
      if (exists) return { data: null, error: { code: 'duplicate' } }
      this.rows.push({ ...this.payload })
      return { data: [this.payload], error: null }
    }
    if (this.op === 'update') {
      const updated = this.rows.filter(matches)
      updated.forEach((row) => Object.assign(row, this.payload))
      return { data: updated.map((row) => ({ ...row })), error: null }
    }
    return { data: null, error: null }
  }
  then(resolve, reject) { try { resolve(this.run()) } catch (error) { reject(error) } }
}

function cloudFixture() {
  const rows = []
  const db = { from: (table) => new Query(rows).from(table) }
  const handle = application({ db, requireUser: (ctx) => { if (!ctx.user) throw new Error('login'); return ctx.user }, BackendError: class extends Error {}, getEnv: () => '' })
  const call = async (path, { method = 'GET', body, user } = {}) => {
    const response = await handle({ user, request: new Request(`https://coisle.test/functions/v1/app${path}`, {
      method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    }) })
    return { status: response.status, data: await response.json() }
  }
  return { rows, call }
}

const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n')
const upload = (bytes = pdf, name = '课本.pdf', type = 'application/pdf') => ({ name, type, data: bytes.toString('base64') })

test('cloud assets require authentication and isolate owners', async () => {
  const { call } = cloudFixture()
  assert.equal((await call('/api/assets')).status, 401)
  const alice = { id: 'asset-alice' }
  const bob = { id: 'asset-bob' }
  const put = await call('/api/assets', { method: 'PUT', user: alice, body: upload() })
  assert.equal(put.status, 200)
  assert.match(put.data.asset.id, /^sha256-[a-f0-9]{64}$/)
  assert.equal(put.data.asset.size, pdf.length)
  assert.equal(put.data.asset.data, undefined)
  const id = encodeURIComponent(put.data.asset.id)
  assert.equal((await call(`/api/assets/${id}`, { user: bob })).status, 404)
  const got = await call(`/api/assets/${id}`, { user: alice })
  assert.equal(got.status, 200)
  assert.deepEqual(Buffer.from(got.data.asset.data, 'base64'), pdf)
  assert.equal((await call('/api/assets', { method: 'PUT', user: alice, body: upload() })).data.asset.id, put.data.asset.id)
  assert.equal((await call(`/api/assets/${id}`, { method: 'PUT', user: alice, body: upload() })).status, 200)
  assert.equal((await call(`/api/assets/${id}`, { method: 'PUT', user: alice, body: upload(Buffer.from('other'), 'other.txt', 'text/plain') })).status, 409)
})

test('asset validation rejects executable, mismatched and oversized bytes', async () => {
  const { call } = cloudFixture()
  const user = { id: 'asset-validation' }
  for (const [body, status] of [
    [upload(Buffer.from('MZ executable'), 'book.exe', 'application/octet-stream'), 415],
    [upload(Buffer.from('not a pdf'), 'book.pdf'), 400],
    [upload(pdf, 'book.pdf', 'text/plain'), 400],
    [upload(Buffer.from('plain text'), 'book.txt', 'text/plain'), 200],
  ]) {
    assert.equal((await call('/api/assets', { method: 'PUT', user, body })).status, status)
  }
  const large = await call('/api/assets', { method: 'PUT', user, body: { name: 'large.txt', type: 'text/plain', data: Buffer.alloc(8 * 1024 * 1024 + 1, 65).toString('base64') } })
  assert.equal(large.status, 413)
})

test('cloud records use asset-prefixed document keys', async () => {
  const { rows, call } = cloudFixture()
  await call('/api/assets', { method: 'PUT', user: { id: 'asset-key' }, body: upload() })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].owner_id, 'asset-key')
  assert.match(rows[0].doc_key, /^asset-sha256-[a-f0-9]{64}$/)
})

test('local assets are durable, owner-bound and corrupt storage is never overwritten', async () => {
  const { createLocalAssetStore, createHash } = await import('../server/assets.js')
  const dir = mkdtempSync(join(tmpdir(), 'coisle-assets-'))
  try {
    const store = createLocalAssetStore({ dataDir: dir })
    const first = store.put('local-user', upload())
    assert.equal(store.put('local-user', upload()).asset.id, first.asset.id)
    assert.deepEqual(Buffer.from(store.get('local-user', first.asset.id).asset.data, 'base64'), pdf)
    assert.throws(() => store.get('another-user', first.asset.id), (error) => error.statusCode === 404)
    const target = join(dir, 'assets', 'assets.json')
    assert.ok(readFileSync(target, 'utf8').includes(first.asset.id))
    writeFileSync(target, '{broken', 'utf8')
    assert.throws(() => store.put('local-user', upload(pdf, 'other.pdf')), (error) => error.statusCode === 503 && error.code === 'ASSET_STORE_CORRUPT')
    assert.equal(readFileSync(target, 'utf8'), '{broken')
    assert.match(createHash(pdf), /^[a-f0-9]{64}$/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('local HTTP assets route persists originals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coisle-asset-http-'))
  const port = 19400 + Math.floor(Math.random() * 1000)
  const child = spawn(process.execPath, ['server/index.js'], { cwd: join(import.meta.dirname, '..'), env: { ...process.env, COISLE_DATA: dir, PORT: String(port) }, stdio: 'ignore' })
  try {
    let ready = false
    for (let i = 0; i < 40; i += 1) {
      try { ready = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok } catch { /* starting */ }
      if (ready) break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.equal(ready, true)
    const response = await fetch(`http://127.0.0.1:${port}/api/assets`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(upload()) })
    assert.equal(response.status, 200)
    const { asset } = await response.json()
    const got = await fetch(`http://127.0.0.1:${port}/api/assets/${asset.id}`)
    assert.equal(got.status, 200)
    assert.deepEqual(Buffer.from((await got.json()).asset.data, 'base64'), pdf)
  } finally {
    child.kill()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('asset helper normalizes files and annotation Markdown cannot inject markup', async () => {
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', search: '' } }
  const helpers = await import('../app/src/lib/assets.js')
  const bytes = new Uint8Array([1, 2, 3, 4])
  const normalized = await helpers.fileToAssetPayload({ name: '课文.pdf', type: 'application/pdf', size: 4, arrayBuffer: async () => bytes.buffer }, bytes)
  assert.equal(normalized.type, 'application/pdf')
  assert.equal(Buffer.from(normalized.data, 'base64').toString('hex'), '01020304')
  assert.equal(helpers.normalizeAssetMetadata({ id: ' x ', name: '../x.pdf', type: 'application/pdf', size: '4', hash: 'abc' }).name, 'x.pdf')
  const markdown = helpers.appendSourceAnnotation('# Note\n', {
    assetId: 'sha256-abc', page: 2, quote: '<img src=x onerror=alert(1)> [click](javascript:bad)', note: '# injected\n---\n<script>bad()</script>', timestamp: '2026-11-24T12:00:00.000Z',
  })
  assert.ok(markdown.includes('第 2 页'))
  assert.ok(markdown.includes('2026-11-24T12:00:00.000Z'))
  assert.ok(!markdown.includes('<script>'))
  assert.ok(!markdown.includes('](javascript:'))
  assert.ok(!/^# injected$/m.test(markdown))
  assert.throws(() => helpers.appendSourceAnnotation('', { page: 0, quote: 'q', note: 'n' }))
  assert.throws(() => helpers.appendSourceAnnotation('', { page: 1, quote: '', note: 'n' }))
  assert.throws(() => helpers.appendSourceAnnotation('', { page: 1, quote: 'q', note: 'x'.repeat(10001) }))
  const content = helpers.withSourceFrontmatter('---\ntitle: 课文\n---\n\n正文', { ...normalized, id: 'sha256-abc', hash: 'abc' })
  assert.ok(content.startsWith('---\n'))
  assert.ok(content.includes('asset_id: sha256-'))
  assert.ok(content.includes('source_name: "课文.pdf"'))
  assert.ok(content.indexOf('asset_id:') < content.indexOf('\n---'))
})
