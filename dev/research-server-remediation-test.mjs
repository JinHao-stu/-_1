import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { application } from '../functions/routes.mjs'

class Query {
  constructor(rows) { this.rows = rows; this.table = ''; this.op = 'select'; this.filters = []; this.payload = null; this.limitN = Infinity }
  from(table) { this.table = table; return this }
  select() { if (!['insert', 'insertIfAbsent', 'update'].includes(this.op)) this.op = 'select'; return this }
  eq(key, value) { this.filters.push([key, value]); return this }
  limit(value) { this.limitN = value; return this }
  insert(row) { this.op = 'insert'; this.payload = row; return this }
  insertIfAbsent(row) { this.op = 'insertIfAbsent'; this.payload = row; return this }
  update(patch) { this.op = 'update'; this.payload = patch; return this }
  run() {
    const matches = (row) => this.filters.every(([key, value]) => row[key] === value)
    const keys = { coisle_docs: ['owner_id', 'doc_key'], coisle_api_usage: ['owner_id', 'period'] }[this.table]
    if (!keys) return { data: null, error: { code: 'unknown_table' } }
    if (this.op === 'select') return { data: this.rows.filter(matches).slice(0, this.limitN).map((row) => ({ ...row })), error: null }
    if (this.op === 'insert' || this.op === 'insertIfAbsent') {
      const exists = this.rows.some((row) => keys.every((key) => row[key] === this.payload[key]))
      if (exists) return { data: this.op === 'insertIfAbsent' ? [] : null, error: this.op === 'insertIfAbsent' ? null : { code: 'duplicate' } }
      this.rows.push({ ...this.payload })
      return { data: [this.payload], error: null }
    }
    if (this.op === 'update') {
      const updated = this.rows.filter(matches).map((row) => Object.assign(row, this.payload))
      return { data: updated, error: null }
    }
    return { data: null, error: { code: 'unsupported' } }
  }
  then(resolve, reject) {
    try { resolve(this.run()) } catch (error) { reject(error) }
  }
}

const synthesisText = `## 综合结论

The canonical abstract supports only a bounded association.

## 一致与分歧

Model A reports an association; Model B failed and has no position.

## 证据覆盖与限制

Only a public abstract was available, not full text or causal evidence.

## 待核验问题

Read the full text and check the study design.`

async function cloudFixture(callProvider) {
  const rows = []
  const db = { from: (table) => new Query(rows).from(table) }
  const handle = application({
    db,
    requireUser: (ctx) => ctx.user,
    BackendError: class BackendError extends Error {},
    getEnv: () => '',
    callProvider,
  })
  const user = { id: 'research-remediation-owner', name: 'Research Test' }
  const request = async (path, { method = 'GET', body, signal } = {}) => {
    const response = await handle({
      user,
      request: new Request(`https://example.test/functions/v1/app${path}`, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      }),
    })
    return { status: response.status, data: await response.json() }
  }
  const saved = await request('/api/config', {
    method: 'PUT',
    body: { profiles: [{ id: 'research-profile', name: 'Research', type: 'ollama', baseUrl: 'http://127.0.0.1:9/v1', model: 'research-model' }] },
  })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  return { request, user }
}

async function cloudEvidence(fixture, { abstract = '<p>Canonical server abstract</p>' } = {}) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => String(url).startsWith('https://api.crossref.org/works?')
    ? new Response(JSON.stringify({ message: { items: [{
      DOI: '10.1234/remediation-bound',
      title: ['Canonical remediation study'],
      abstract,
      URL: 'https://doi.org/10.1234/remediation-bound',
      issued: { 'date-parts': [[2025]] },
    }] } }), { status: 200 })
    : new Response('unavailable', { status: 503 })
  try {
    const searched = await fixture.request('/api/research/search?q=canonical%20remediation&limit=1')
    assert.equal(searched.status, 200, JSON.stringify(searched.data))
    assert.ok(searched.data.snapshotId)
    assert.equal(searched.data.results.length, 1)
    return searched.data.results[0]
  } finally {
    globalThis.fetch = originalFetch
  }
}

function synthesisBody(item) {
  return {
    q: 'canonical remediation',
    snapshotId: item.snapshotId,
    results: [{ ...item, abstract: 'Client forged abstract' }],
    profileId: 'research-profile',
    synthesis: true,
    outputs: [
      { profile: { id: 'a', name: 'Model A', model: 'model-a' }, status: 'complete', text: 'Independent bounded finding.' },
      { profile: { id: 'b', name: 'Model B', model: 'model-b' }, status: 'error', text: '', error: 'Provider unavailable.' },
    ],
  }
}

async function within(promise, label, timeoutMs = 1000) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

test('cloud synthesis builds its prompt only from canonical bound evidence and independent outputs', async () => {
  const calls = []
  const fixture = await cloudFixture(async (_profile, options) => {
    calls.push(options)
    return synthesisText
  })
  const item = await cloudEvidence(fixture)
  const response = await fixture.request('/api/research/summarize', { method: 'POST', body: synthesisBody(item) })
  assert.equal(response.status, 200, JSON.stringify(response.data))
  assert.equal(response.data.evidenceStatus, 'sufficient')
  assert.equal(response.data.grounding, 'server_bound_snapshot')
  assert.equal(calls.length, 1)
  const prompt = [calls[0].system, ...calls[0].messages.map((message) => message.content)].join('\n')
  assert.match(prompt, /Canonical server abstract/)
  assert.doesNotMatch(prompt, /Client forged abstract/)
  assert.match(prompt, /Independent bounded finding/)
  assert.match(prompt, /Provider unavailable/)
  assert.match(prompt, /一致与分歧/)
  assert.match(prompt, /证据覆盖与限制/)
})

test('cloud synthesis rejects forged snapshot identity without calling a model', async () => {
  let calls = 0
  const fixture = await cloudFixture(async () => { calls += 1; return synthesisText })
  const item = await cloudEvidence(fixture)
  const body = synthesisBody({ ...item, snapshotId: 'A'.repeat(24) })
  const response = await fixture.request('/api/research/summarize', { method: 'POST', body })
  assert.equal(response.status, 200)
  assert.equal(response.data.evidenceStatus, 'insufficient_evidence')
  assert.equal(response.data.grounding, 'unverified')
  assert.equal(calls, 0)
})

test('cloud synthesis marks metadata-only evidence insufficient instead of generating a hollow report', async () => {
  let calls = 0
  const fixture = await cloudFixture(async () => { calls += 1; return synthesisText })
  const item = await cloudEvidence(fixture, { abstract: '' })
  const response = await fixture.request('/api/research/summarize', { method: 'POST', body: synthesisBody(item) })
  assert.equal(response.status, 200)
  assert.equal(response.data.evidenceStatus, 'insufficient_evidence')
  assert.equal(response.data.grounding, 'server_bound_snapshot')
  assert.match(response.data.evidenceNote, /L1|元数据/)
  assert.equal(calls, 0)
})

test('cloud AI JSON propagates browser abort to the provider signal', async () => {
  let providerSignal
  let notifyStarted
  const started = new Promise((resolve) => { notifyStarted = resolve })
  const fixture = await cloudFixture((_profile, _options, signal) => {
    providerSignal = signal
    notifyStarted()
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))
  })
  const controller = new AbortController()
  const pending = fixture.request('/api/ai/json', {
    method: 'POST', signal: controller.signal,
    body: { profileId: 'research-profile', messages: [{ role: 'user', content: 'Research cancellation' }] },
  })
  await within(started, 'cloud AI provider start')
  assert.equal(providerSignal.aborted, false)
  controller.abort()
  const response = await within(pending, 'cloud AI abort response')
  assert.equal(providerSignal.aborted, true)
  assert.equal(response.status, 502)
})

test('cloud research summarize propagates browser abort after evidence binding', async () => {
  let providerSignal
  let notifyStarted
  const started = new Promise((resolve) => { notifyStarted = resolve })
  const fixture = await cloudFixture((_profile, _options, signal) => {
    providerSignal = signal
    notifyStarted()
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))
  })
  const item = await cloudEvidence(fixture)
  const controller = new AbortController()
  const pending = fixture.request('/api/research/summarize', {
    method: 'POST', signal: controller.signal, body: synthesisBody(item),
  })
  await within(started, 'cloud research provider start')
  assert.equal(providerSignal.aborted, false)
  controller.abort()
  const response = await within(pending, 'cloud research abort response')
  assert.equal(providerSignal.aborted, true)
  assert.equal(response.status, 502)
})

test('local AI JSON and research summarize both abort their upstream provider request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'coisle-research-cancel-'))
  const requests = []
  const sockets = new Set()
  let notifyStarted
  let started = new Promise((resolve) => { notifyStarted = resolve })
  const providerServer = createHttpServer((req, res) => {
    let closedResolve
    const entry = { closed: false, closedPromise: new Promise((resolve) => { closedResolve = resolve }) }
    requests.push(entry)
    req.on('close', () => { entry.closed = true; closedResolve() })
    notifyStarted(entry)
  })
  providerServer.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  providerServer.listen(0, '127.0.0.1')
  await once(providerServer, 'listening')
  const providerPort = providerServer.address().port
  const portProbe = createHttpServer()
  portProbe.listen(0, '127.0.0.1')
  await once(portProbe, 'listening')
  const localPort = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const preload = join(directory, 'research-preload.cjs')
  writeFileSync(preload, `const research = require(${JSON.stringify(fileURLToPath(new URL('../server/research.js', import.meta.url)))})
research.bindEvidenceRecords = async () => ({
  status: 'sufficient',
  note: 'Canonical local test snapshot.',
  items: [{
    index: 1, snapshotId: 'local-snapshot', resultId: 'local-result', title: 'Canonical local study',
    abstract: 'Canonical local abstract', year: 2025, authors: [], venue: 'Test venue',
    url: 'https://example.invalid/study', doi: '', citationCount: null, citationCountKnown: false,
    sources: ['crossref'], evidenceLevel: 'L2'
  }]
})
`)
  const child = spawn(process.execPath, ['--require', preload, fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: String(localPort), COISLE_DATA: directory },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
  const localBase = `http://127.0.0.1:${localPort}`
  const localRequest = async (path, body, signal) => {
    const response = await fetch(`${localBase}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    return { status: response.status, data: await response.json() }
  }
  try {
    await within(new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`local server start timed out: ${stderr}`)), 15000)
      child.stdout.on('data', (chunk) => {
        if (!chunk.toString().includes('COISLE local server')) return
        clearTimeout(timer)
        resolve()
      })
      child.once('error', (error) => { clearTimeout(timer); reject(error) })
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`local server exited ${code}: ${stderr}`)) })
    }), 'local server startup')
    const saved = await localRequest('/api/config', {
      profiles: [{ id: 'local-profile', name: 'Local', type: 'ollama', baseUrl: `http://127.0.0.1:${providerPort}/v1`, model: 'local-model' }],
    })
    assert.equal(saved.status, 200, JSON.stringify(saved.data))
    const cases = [
      ['/api/ai/json', { profileId: 'local-profile', messages: [{ role: 'user', content: 'Local cancellation' }] }],
      ['/api/research/summarize', {
        q: 'local cancellation', profileId: 'local-profile', snapshotId: 'local-snapshot', synthesis: true,
        results: [{ snapshotId: 'local-snapshot', resultId: 'local-result', title: 'Canonical local study' }],
        outputs: [{ profile: { id: 'a', name: 'Model A', model: 'model-a' }, status: 'complete', text: 'Bounded local finding.' }],
      }],
    ]
    for (const [path, body] of cases) {
      started = new Promise((resolve) => { notifyStarted = resolve })
      const controller = new AbortController()
      const pending = localRequest(path, body, controller.signal)
      const entry = await within(started, `${path} provider start`)
      controller.abort()
      await assert.rejects(pending, (error) => error?.name === 'AbortError')
      await within(entry.closedPromise, `${path} upstream abort`)
      assert.equal(entry.closed, true)
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      await exited
    }
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => providerServer.close(resolve))
    rmSync(directory, { recursive: true, force: true })
  }
})
