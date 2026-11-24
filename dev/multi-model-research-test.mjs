import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' } }
const ai = await import('../app/src/lib/ai.js')
const { exportMarkdown, exportPdf, exportDoc } = await import('../app/src/lib/exporters.js')

const profiles = [
  { id: 'remote-a', name: 'Remote A', model: 'model-a', type: 'openai', baseUrl: 'https://example.invalid/v1', hasKey: true },
  { id: 'remote-b', name: 'Remote B', model: 'model-b', type: 'openai', baseUrl: 'https://example.invalid/v1', hasKey: true },
  { id: 'local', name: 'Local', model: 'model-local', type: 'ollama', baseUrl: '' },
  { id: 'missing-key', name: 'Unconfigured', model: 'model-c', type: 'openai', baseUrl: 'https://example.invalid/v1', hasKey: false },
  { id: 'duplicate', name: 'Duplicate A', model: 'model-a', type: 'openai', baseUrl: 'https://example.invalid/v1/', hasKey: true },
]
const evidence = [{
  title: 'A bounded study',
  abstract: 'The public abstract reports a limited association.',
  year: 2025,
  doi: '10.1234/bounded',
  url: 'https://doi.org/10.1234/bounded',
  authors: ['Example Author'],
  sources: ['crossref'],
  snapshotId: 'snapshot-test',
  resultId: 'result-test',
  meta: { evidenceLevel: 'L2' },
}]
const validSynthesis = `## 综合结论

Only a bounded abstract-level association is supported.

## 一致与分歧

Model A reports an association; the failed model has no position.

## 证据覆盖与限制

Only L2 public abstracts were checked; no full text or causal claim is available.

## 待核验问题

Read the full text and verify the study design.`

function captureDownloads() {
  const originalDocument = globalThis.document
  const originalURL = globalThis.URL
  const originalTimeout = globalThis.setTimeout
  const downloads = []
  globalThis.document = {
    createElement: () => ({
      click() { downloads.push({ blob: globalThis.__researchExportBlob, filename: this.download }) },
      remove() {},
    }),
    body: { appendChild() {} },
  }
  globalThis.URL = {
    createObjectURL: (blob) => { globalThis.__researchExportBlob = blob; return 'blob:research-test' },
    revokeObjectURL() {},
  }
  globalThis.setTimeout = (callback) => { callback(); return 1 }
  return {
    downloads,
    restore() {
      delete globalThis.__researchExportBlob
      globalThis.document = originalDocument
      globalThis.URL = originalURL
      globalThis.setTimeout = originalTimeout
    },
  }
}

test('research selection uses only usable, distinct configured profiles and prefers the active profile', () => {
  assert.equal(typeof ai.selectResearchProfiles, 'function')
  const config = { activeProfileId: 'remote-b', profiles }
  assert.deepEqual(ai.selectResearchProfiles(config).map((profile) => profile.id), ['remote-b', 'remote-a', 'local'])
  assert.deepEqual(ai.selectResearchProfiles({ profiles }, 'local').map((profile) => profile.id), ['local', 'remote-a', 'remote-b'])
  assert.deepEqual(ai.selectResearchProfiles({ profiles: [profiles[0], profiles[4]] }).map((profile) => profile.id), ['remote-a'])
  assert.deepEqual(ai.selectResearchProfiles({ profiles: [profiles[3]] }), [])
})

test('research identity collapses canonical model aliases instead of counting provider type and base URL variants', () => {
  const aliases = [
    { ...profiles[0], model: '  MODEL-A  ' },
    { ...profiles[0], id: 'custom-alias', name: 'Custom alias', type: 'custom', baseUrl: 'https://proxy.example.invalid/v1' },
    { ...profiles[0], id: 'prefixed-alias', model: 'openai/model-a' },
    { ...profiles[1], id: 'other-provider', name: 'Other provider', type: 'ollama', model: 'model-a', baseUrl: '' },
  ]
  assert.deepEqual(ai.selectResearchProfiles({ profiles: aliases }).map((profile) => profile.id), ['remote-a', 'other-provider'])
})

test('any usable profile is reported even when the active profile cannot call a model', () => {
  assert.equal(typeof ai.hasAnyUsableProfile, 'function')
  const config = {
    activeProfileId: 'missing-key',
    profiles: [profiles[3], profiles[1]],
  }
  assert.equal(ai.hasAnyUsableProfile(config), true)
  assert.equal(ai.activeProfileOf(config).id, 'missing-key')
  assert.equal(ai.hasAnyUsableProfile({ profiles: [profiles[3]] }), false)
  assert.equal(ai.hasAnyUsableProfile({ profiles: [] }), false)
})

test('research profile selection enforces two distinct models and a bounded maximum', () => {
  assert.equal(typeof ai.toggleResearchProfileSelection, 'function')
  const ids = ['remote-a', 'remote-b', 'local']
  assert.deepEqual(ai.toggleResearchProfileSelection(ids, 'local', ids), ['remote-a', 'remote-b'])
  assert.deepEqual(ai.toggleResearchProfileSelection(ids, 'missing-key', ids), ids)
  assert.deepEqual(ai.toggleResearchProfileSelection(['remote-a', 'remote-b'], 'remote-b', ids), ['remote-a', 'remote-b'])
  const many = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual(ai.toggleResearchProfileSelection(['a', 'b', 'c'], 'd', many), ['a', 'b', 'c', 'd'])
  assert.deepEqual(ai.toggleResearchProfileSelection(['a', 'b', 'c', 'd'], 'e', many), ['a', 'b', 'c', 'd'])
})

test('independent research starts concurrently, bounds each call, and preserves partial failures', async () => {
  assert.equal(typeof ai.runMultiModelResearch, 'function')
  const pending = new Map()
  const started = []
  const notifications = []
  const running = ai.runMultiModelResearch({
    profiles: profiles.slice(0, 2),
    payload: { query: 'bounded study', snapshotId: 'snapshot-test', results: evidence, limit: 999 },
    timeoutMs: 1000,
    runProfile: ({ profileId, signal, limit }) => {
      started.push({ profileId, signal, limit })
      return new Promise((resolve, reject) => pending.set(profileId, { resolve, reject }))
    },
    onResult: (record) => notifications.push(record),
  })
  assert.deepEqual(started.map((entry) => entry.profileId), ['remote-a', 'remote-b'])
  assert.equal(started[0].limit, 30)
  assert.equal(started[0].signal.aborted, false)
  assert.equal(notifications.length, 2)
  assert.ok(notifications.every((record) => record.status === 'pending'))

  pending.get('remote-a').resolve({ text: 'Independent A output', count: 1, evidenceStatus: 'sufficient' })
  pending.get('remote-b').reject(new Error('Remote B unavailable'))
  const records = await running
  assert.equal(records[0].status, 'complete')
  assert.equal(records[0].text, 'Independent A output')
  assert.equal(records[1].status, 'error')
  assert.equal(records[1].error, 'Remote B unavailable')
  assert.equal(records[1].text, '')
  assert.equal(records[0].profile.model, 'model-a')
})

test('independent research times out without replacing a missing response with fabricated text', async () => {
  const records = await ai.runMultiModelResearch({
    profiles: profiles.slice(0, 2),
    payload: { query: 'bounded study', snapshotId: 'snapshot-test', results: evidence, limit: 8 },
    timeoutMs: 15,
    runProfile: ({ profileId }) => profileId === 'remote-a'
      ? Promise.resolve({ text: 'Real A output', evidenceStatus: 'sufficient' })
      : new Promise(() => {}),
  })
  assert.equal(records[0].text, 'Real A output')
  assert.equal(records[1].status, 'error')
  assert.match(records[1].error, /超时/)
  assert.equal(records[1].text, '')
})

test('multi-model research refuses fewer than two profiles or more than four calls', async () => {
  let calls = 0
  await assert.rejects(ai.runMultiModelResearch({
    profiles: [profiles[0]],
    payload: {},
    runProfile: async () => { calls += 1 },
  }), /2/)
  await assert.rejects(ai.runMultiModelResearch({
    profiles: Array.from({ length: 5 }, (_, index) => ({ ...profiles[0], id: `p${index}`, model: `m${index}` })),
    payload: {},
    runProfile: async () => { calls += 1 },
  }), /4/)
  assert.equal(calls, 0)
})

test('synthesis uses the server-bound summarize route and reports its actual grounding', async () => {
  assert.equal(typeof ai.synthesizeResearchReport, 'function')
  const originalFetch = globalThis.fetch
  let requestUrl
  let requestBody
  let requestOptions
  globalThis.fetch = async (url, options) => {
    requestUrl = String(url)
    requestOptions = options
    requestBody = JSON.parse(options.body)
    return new Response(JSON.stringify({
      text: validSynthesis,
      evidenceStatus: 'sufficient',
      evidenceNote: 'Canonical server snapshot only.',
      grounding: 'server_bound_snapshot',
      items: [{ title: 'A bounded study', snapshotId: 'snapshot-test', resultId: 'result-test' }],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  const records = [
    { profile: profiles[0], status: 'complete', text: 'Model A supports only the abstract-level association.' },
    { profile: profiles[1], status: 'error', text: '', error: 'Remote B unavailable' },
  ]
  try {
    const result = await ai.synthesizeResearchReport({
      query: 'bounded study',
      snapshotId: 'snapshot-test',
      results: evidence,
      outputs: records,
      profileId: 'remote-a',
      timeoutMs: 1000,
    })
    assert.match(result.text, /bounded abstract-level association/)
    assert.equal(requestUrl, '/api/research/summarize')
    assert.equal(requestBody.profileId, 'remote-a')
    assert.equal(requestBody.synthesis, true)
    assert.equal(requestBody.snapshotId, 'snapshot-test')
    assert.equal(requestBody.results[0].resultId, 'result-test')
    assert.equal(requestBody.messages, undefined)
    assert.equal(requestBody.system, undefined)
    assert.equal(requestBody.outputs.length, 2)
    assert.match(requestBody.outputs[0].text, /Model A supports only the abstract-level association/)
    assert.match(requestBody.outputs[1].error, /Remote B unavailable/)
    assert.ok(requestOptions.signal)
    assert.equal(result.evidenceStatus, 'sufficient')
    assert.equal(result.grounding, 'server_bound_snapshot')
    assert.match(result.evidenceNote, /Canonical server snapshot/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('synthesis rejects an empty model response instead of inventing a report', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ text: '   ', evidenceStatus: 'sufficient', grounding: 'server_bound_snapshot' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
  try {
    await assert.rejects(ai.synthesizeResearchReport({
      query: 'bounded study', snapshotId: 'snapshot-test', results: evidence,
      outputs: [{ profile: profiles[0], status: 'complete', text: 'Real output' }],
      profileId: 'remote-a', timeoutMs: 1000,
    }), /空内容/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('synthesis must explicitly cover disagreements and evidence limits', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ text: '## 综合结论\n\nA conclusion without the required comparison sections.', evidenceStatus: 'sufficient', grounding: 'server_bound_snapshot' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
  try {
    await assert.rejects(ai.synthesizeResearchReport({
      query: 'bounded study', snapshotId: 'snapshot-test', results: evidence,
      outputs: [{ profile: profiles[0], status: 'complete', text: 'Real output' }],
      profileId: 'remote-a', timeoutMs: 1000,
    }), /分歧.*证据.*限制|证据.*限制.*分歧/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('synthesis refuses a server insufficient-evidence response instead of treating it as a report', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response(JSON.stringify({
      text: '## insufficient_evidence\n\nThe submitted records were not bound to this owner.',
      evidenceStatus: 'insufficient_evidence',
      evidenceNote: 'Canonical snapshot binding failed.',
      items: [],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    await assert.rejects(ai.synthesizeResearchReport({
      query: 'bounded study', snapshotId: 'snapshot-test', results: evidence,
      outputs: [{ profile: profiles[0], status: 'complete', text: 'Real output' }],
      profileId: 'remote-a', timeoutMs: 1000,
    }), /服务端证据校验未通过.*Canonical snapshot binding failed/)
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('synthesis rejects heading-only and punctuation-only disagreement and evidence-limit sections', async () => {
  const hollow = `## 综合结论

A real conclusion.

## 一致与分歧

## 证据覆盖与限制

<!-- empty -->

---

……

## 待核验问题

Read the full text.`
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ text: hollow, evidenceStatus: 'sufficient', grounding: 'server_bound_snapshot' }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
  try {
    await assert.rejects(ai.synthesizeResearchReport({
      query: 'bounded study', snapshotId: 'snapshot-test', results: evidence,
      outputs: [{ profile: profiles[0], status: 'complete', text: 'Real output' }],
      profileId: 'remote-a', timeoutMs: 1000,
    }), /一致与分歧.*证据覆盖与限制|证据覆盖与限制.*一致与分歧/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('synthesis never starts a provider request when its browser signal is already aborted', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls += 1 }
  const controller = new AbortController()
  controller.abort()
  try {
    await assert.rejects(ai.synthesizeResearchReport({
      query: 'bounded study', snapshotId: 'snapshot-test', results: evidence,
      outputs: [{ profile: profiles[0], status: 'complete', text: 'Real output' }],
      profileId: 'remote-a', signal: controller.signal, timeoutMs: 1000,
    }), (error) => error?.name === 'AbortError')
    assert.equal(calls, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('research export payload contains the actual synthesis, every model output/error, and bound evidence', () => {
  assert.equal(typeof ai.buildResearchReportPayload, 'function')
  const payload = ai.buildResearchReportPayload({
    query: 'bounded study',
    snapshotId: 'snapshot-test',
    results: evidence,
    outputs: [
      { profile: profiles[0], status: 'complete', text: 'Exact independent output A.' },
      { profile: profiles[1], status: 'error', text: '', error: 'Exact failure B.' },
    ],
    synthesis: { profile: profiles[0], status: 'complete', text: 'Exact synthesis text.' },
  })
  assert.match(payload.title, /bounded study/)
  assert.match(payload.markdown, /Exact independent output A/)
  assert.match(payload.markdown, /Exact failure B/)
  assert.match(payload.markdown, /Exact synthesis text/)
  assert.match(payload.markdown, /A bounded study/)
  assert.match(payload.markdown, /10\.1234\/bounded/)
  assert.match(payload.markdown, /L2/)
  assert.match(payload.markdown, /result-test/)
  assert.doesNotMatch(payload.markdown, /共识/)
})

test('all three exporters receive the research report payload without dropping synthesis or failures', async () => {
  const payload = ai.buildResearchReportPayload({
    query: 'bounded study', snapshotId: 'snapshot-test', results: evidence,
    outputs: [
      { profile: profiles[0], status: 'complete', text: 'Markdown export independent output.' },
      { profile: profiles[1], status: 'error', text: '', error: 'Markdown export failure.' },
    ],
    synthesis: { profile: profiles[0], status: 'complete', text: 'Markdown export synthesis.' },
  })
  const capture = captureDownloads()
  const originalWindow = globalThis.window
  const writes = []
  let printed = 0
  const printWindow = {
    opener: globalThis,
    document: { write: (html) => writes.push(html), close() {} },
    focus() {},
    print() { printed += 1 },
  }
  globalThis.window = { ...originalWindow, open: () => printWindow }
  try {
    exportMarkdown(payload)
    const markdown = await capture.downloads[0].blob.text()
    assert.equal(capture.downloads[0].filename, `${payload.title}.md`)
    assert.match(markdown, /Markdown export synthesis/)
    assert.match(markdown, /Markdown export failure/)

    exportPdf(payload)
    assert.equal(printed, 1)
    assert.match(writes[0], /Markdown export synthesis/)
    assert.match(writes[0], /Markdown export independent output/)

    await exportDoc(payload)
    const bytes = new Uint8Array(await capture.downloads[1].blob.arrayBuffer())
    assert.equal(capture.downloads[1].filename, `${payload.title}.docx`)
    const temporary = path.join(os.tmpdir(), `coisle-research-${process.pid}.docx`)
    fs.writeFileSync(temporary, bytes)
    try {
      const documentXml = execFileSync('unzip', ['-p', temporary, 'word/document.xml'], { encoding: 'utf8' })
      assert.match(documentXml, /Markdown export synthesis/)
      assert.match(documentXml, /Markdown export failure/)
      assert.match(documentXml, /A bounded study/)
    } finally {
      fs.rmSync(temporary, { force: true })
    }
  } finally {
    globalThis.window = originalWindow
    capture.restore()
  }
})

test('ResearchPanel wires configured profiles, bounded multi-model research, synthesis, and direct exporters', () => {
  const panel = fs.readFileSync(new URL('../app/src/views/chat/ResearchPanel.jsx', import.meta.url), 'utf8')
  const context = fs.readFileSync(new URL('../app/src/lib/app-context.jsx', import.meta.url), 'utf8')
  assert.match(panel, /selectResearchProfiles\(config, profileId\)/)
  assert.match(panel, /runMultiModelResearch\(/)
  assert.match(panel, /synthesizeResearchReport\(/)
  assert.match(panel, /buildResearchReportPayload\(/)
  assert.match(panel, /exportMarkdown\(payload\)/)
  assert.match(panel, /exportPdf\(payload\)/)
  assert.match(panel, /exportDoc\(payload\)/)
  assert.match(panel, /至少.*2|2.*个.*模型/)
  assert.match(context, /normalizeAppConfig\(cfg\)/)
  assert.match(context, /hasKey: keyState\.get\(profile\.id\) === true/)
})
