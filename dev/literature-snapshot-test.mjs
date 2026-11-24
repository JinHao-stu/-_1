import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const cloud = await import('../functions/research.mjs')
const local = require('../server/research.js')

const NOW = Date.parse('2026-11-24T10:00:00.000Z')
const OWNER = 'owner-a'
const serverResult = {
  title: 'A verified study',
  abstract: 'Server abstract',
  year: 2025,
  doi: '10.1234/verified',
  url: 'https://doi.org/10.1234/verified',
  authors: ['Author'],
  sources: ['crossref'],
  meta: { evidenceLevel: 'L2' },
}

function makeStore(api, options = {}) {
  const { idPrefix = 'snapshot-random', ...storeOptions } = options
  let byte = 1
  return api.createLiteratureSnapshotStore({
    now: () => NOW,
    randomBytes: (size) => createHash('sha256').update(`${idPrefix}-${byte++}`).digest().subarray(0, size),
    signingKey: 'test-only-signing-key',
    ...storeOptions,
  })
}

await test('cloud snapshots bind opaque result IDs to immutable server records', async () => {
  const store = makeStore(cloud)
  const input = [{ ...serverResult, meta: { ...serverResult.meta } }]
  const snapshot = await store.create({ ownerId: OWNER, query: 'verified study', results: input })

  assert.match(snapshot.snapshotId, /^[A-Za-z0-9_-]{24}$/)
  assert.equal(snapshot.ownerId, OWNER)
  assert.equal(snapshot.results.length, 1)
  assert.match(snapshot.results[0].resultId, /^[A-Za-z0-9_-]{22}$/)
  assert.equal(snapshot.results[0].meta.evidenceLevel, 'L2')
  assert.ok(Object.isFrozen(snapshot))
  assert.ok(Object.isFrozen(snapshot.results[0]))

  input[0].title = 'mutated after creation'
  input[0].meta.evidenceLevel = 'L1'
  const found = await store.find({ ownerId: OWNER, snapshotId: snapshot.snapshotId, resultId: snapshot.results[0].resultId })
  assert.equal(found.status, 'sufficient')
  assert.equal(found.item.title, 'A verified study')
  assert.equal(found.item.meta.evidenceLevel, 'L2')
})

function mockCrossref(t) {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://api.crossref.org/works?')) {
      return new Response(JSON.stringify({ message: { items: [{
        DOI: '10.1234/verified',
        title: ['A verified study'],
        abstract: '<p>Server abstract</p>',
        URL: 'https://doi.org/10.1234/verified',
        issued: { 'date-parts': [[2025]] },
      }] } }), { status: 200 })
    }
    return new Response('unavailable', { status: 503 })
  }
}

await test('cloud search returns only snapshot-bound server results', async (t) => {
  mockCrossref(t)

  const ownerId = 'search-owner'
  const response = await cloud.search({ ownerId, query: 'verified study', limit: 1 })
  assert.match(response.snapshotId, /^[A-Za-z0-9_-]{24}$/)
  assert.equal(response.results.length, 1)
  assert.match(response.results[0].resultId, /^[A-Za-z0-9_-]{22}$/)
  assert.equal(response.results[0].meta.evidenceLevel, 'L2')
  const snapshots = await cloud.searchLiteratureSnapshots({ ownerId, query: 'verified study' })
  assert.deepEqual(snapshots.items.map((entry) => entry.snapshotId), [response.snapshotId])

  const found = await cloud.findLiteratureSnapshot({
    ownerId, snapshotId: response.snapshotId, resultId: response.results[0].resultId,
  })
  assert.equal(found.status, 'sufficient')
  assert.equal(found.item.title, 'A verified study')
  assert.equal(found.item.abstract, 'Server abstract')
  const otherOwner = await cloud.findLiteratureSnapshot({
    ownerId: 'other-owner', snapshotId: response.snapshotId, resultId: response.results[0].resultId,
  })
  assert.equal(otherOwner.status, 'insufficient_evidence')
})

await test('empty public literature search reports insufficient evidence explicitly', async (t) => {
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => new Response('unavailable', { status: 503 })
  const response = await cloud.search({ ownerId: 'empty-owner', query: 'no public records', limit: 3 })
  assert.equal(response.evidenceStatus, 'insufficient_evidence')
  assert.equal(response.snapshotStatus, 'empty')
  assert.equal(response.snapshotId, '')
  assert.deepEqual(response.results, [])
})

await test('cloud public search survives snapshot creation failure without inventing bindings', async (t) => {
  mockCrossref(t)

  const response = await cloud.search({
    ownerId: 'fallback-owner',
    query: 'verified study',
    limit: 1,
    snapshotStore: { create: async () => { throw new Error('snapshot unavailable') } },
  })
  assert.equal(response.results.length, 1)
  assert.equal(response.results[0].title, 'A verified study')
  assert.equal(response.snapshotStatus, 'unavailable')
  assert.equal(response.snapshotId, '')
  assert.equal(response.results[0].resultId, undefined)
})

await test('claim validation requires content support instead of accepting identity alone', async () => {
  const store = makeStore(cloud)
  const snapshot = await store.create({ ownerId: OWNER, query: 'verified study', results: [serverResult] })
  const lookup = { snapshotId: snapshot.snapshotId, resultId: snapshot.results[0].resultId }
  const unsupported = await store.validateClaims({ ownerId: OWNER, claims: [{
    claimId: 'claim-unrelated', text: 'The treatment reverses climate change.', ...lookup,
    abstract: 'Client-forged abstract',
  }] })
  assert.equal(unsupported.status, 'insufficient_evidence')
  assert.deepEqual(unsupported.items, [])
  assert.equal(unsupported.results[0].validation, 'content_unverified')

  const supported = await store.validateClaims({ ownerId: OWNER, claims: [{
    claimId: 'claim-supported', text: 'Server abstract', ...lookup,
    abstract: 'Client-forged abstract',
  }] })
  assert.equal(supported.status, 'sufficient')
  assert.equal(supported.items[0].evidence.abstract, 'Server abstract')
  assert.equal(supported.items[0].validation, 'public_abstract_text')
})

await test('claim validation can use an exact owner-provided local note without external corroboration', async () => {
  const store = makeStore(cloud)
  const result = await store.validateClaims({
    ownerId: OWNER,
    notes: [{ path: '统计/结论.md', title: '结论', content: '本次分析采用双侧检验，显著性水平为 0.05。' }],
    claims: [{ claimId: 'local-1', text: '本次分析采用双侧检验', notePath: '统计/结论.md' }],
  })
  assert.equal(result.status, 'sufficient')
  assert.equal(result.items[0].validation, 'local_note_text')
  assert.equal(result.items[0].evidenceLevel, 'local_note')
  assert.match(result.items[0].note, /本地笔记/)
})

await test('cloud claim validation rejects forged DOI, title, URL, and missing bindings', async () => {
  const store = makeStore(cloud)
  const snapshot = await store.create({ ownerId: OWNER, query: 'verified study', results: [serverResult] })
  const base = {
    text: 'A claim requiring evidence',
    snapshotId: snapshot.snapshotId,
    resultId: snapshot.results[0].resultId,
  }
  const result = await store.validateClaims({ ownerId: OWNER, claims: [
    { ...base, claimId: 'forged-doi', doi: '10.9999/forged' },
    { ...base, claimId: 'forged-title', title: 'A fabricated study' },
    { ...base, claimId: 'forged-url', url: 'https://evil.example/paper' },
    { ...base, claimId: 'missing-snapshot', snapshotId: 'A'.repeat(24) },
    { ...base, claimId: 'missing-result', resultId: 'B'.repeat(22) },
    { ...base, claimId: 'absent-snapshot', snapshotId: '' },
    { ...base, claimId: 'absent-result', resultId: '' },
  ] })
  assert.equal(result.status, 'insufficient_evidence')
  assert.deepEqual(result.items, [])
  assert.equal(result.results.length, 7)
  assert.ok(result.results.every((entry) => entry.status === 'insufficient_evidence' && entry.evidence === null))
})

await test('cloud snapshot search is owner-scoped and preserves L1 records', async () => {
  const store = makeStore(cloud)
  const metadataOnly = { ...serverResult, abstract: '', meta: { evidenceLevel: 'L1' } }
  const first = await store.create({ ownerId: OWNER, query: 'One', results: [metadataOnly] })
  await store.create({ ownerId: OWNER, query: 'Two', results: [serverResult] })
  const other = await store.create({ ownerId: 'owner-b', query: 'One', results: [serverResult] })

  const found = await store.search({ ownerId: OWNER, query: ' one ' })
  assert.equal(found.status, 'sufficient')
  assert.deepEqual(found.items.map((entry) => entry.snapshotId), [first.snapshotId])
  assert.equal(found.items[0].results[0].evidenceLevel, 'L1')
  assert.equal(found.items[0].results[0].meta.evidenceLevel, 'L1')
  const otherFound = await store.search({ ownerId: 'owner-b', query: 'One' })
  assert.deepEqual(otherFound.items.map((entry) => entry.snapshotId), [other.snapshotId])
  assert.equal((await store.search({ ownerId: 'owner-c', query: 'One' })).status, 'insufficient_evidence')
})

await test('cloud expired and tampered persisted snapshots return insufficient_evidence', async () => {
  let at = NOW
  const store = makeStore(cloud, { now: () => at, ttlMs: 1000 })
  const snapshot = await store.create({ ownerId: OWNER, query: 'verified study', results: [serverResult] })
  const lookup = { ownerId: OWNER, snapshotId: snapshot.snapshotId, resultId: snapshot.results[0].resultId }
  at += 1000
  assert.equal((await store.find(lookup)).status, 'insufficient_evidence')

  const tampered = structuredClone(snapshot)
  tampered.results[0].doi = '10.9999/forged'
  const restored = makeStore(cloud, { snapshots: [tampered] })
  assert.equal((await restored.find(lookup)).status, 'insufficient_evidence')
  assert.equal((await restored.search({ ownerId: OWNER, query: 'verified study' })).status, 'insufficient_evidence')

  const malformed = structuredClone(snapshot)
  malformed.signature = '!'.repeat(43)
  const malformedStore = makeStore(cloud, { snapshots: [malformed] })
  assert.equal((await malformedStore.find(lookup)).status, 'insufficient_evidence')
})

await test('local search uses the same owner-scoped snapshot and claim contract', async (t) => {
  mockCrossref(t)
  const ownerId = 'local-search-owner'
  const response = await local.search({ ownerId, query: 'verified study', limit: 1 })
  const lookup = { ownerId, snapshotId: response.snapshotId, resultId: response.results[0].resultId }
  const found = await local.findLiteratureSnapshot(lookup)
  assert.equal(found.status, 'sufficient')
  assert.equal(found.item.title, 'A verified study')
  assert.equal(found.item.evidenceLevel, 'L2')

  const valid = await local.validateLiteratureClaims({ ownerId, claims: [{
    text: 'Server abstract', ...lookup, doi: '10.1234/verified',
  }] })
  assert.equal(valid.status, 'sufficient')
  assert.equal(valid.items[0].evidence.abstract, 'Server abstract')
  const forged = await local.validateLiteratureClaims({ ownerId, claims: [{
    text: 'A forged local claim', ...lookup, url: 'https://evil.example/paper',
  }] })
  assert.equal(forged.status, 'insufficient_evidence')
  assert.deepEqual(forged.items, [])
})

await test('local public search survives snapshot creation failure without inventing bindings', async (t) => {
  mockCrossref(t)

  const response = await local.search({
    ownerId: 'local-fallback-owner',
    query: 'verified study',
    limit: 1,
    snapshotStore: { create: async () => { throw new Error('snapshot unavailable') } },
  })
  assert.equal(response.results.length, 1)
  assert.equal(response.snapshotStatus, 'unavailable')
  assert.equal(response.snapshotId, '')
  assert.equal(response.results[0].resultId, undefined)
})

for (const [name, api] of [['cloud', cloud], ['local', local]]) {
  await test(`${name} snapshot API bounds results, capacity, and malformed identifiers`, async () => {
    const store = makeStore(api, { maxRecords: 1 })
    const snapshot = await store.create({
      ownerId: OWNER,
      query: 'bounded',
      results: Array.from({ length: 30 }, (_, index) => ({ ...serverResult, title: `Study ${index + 1}` })),
    })
    assert.equal(snapshot.results.length, 30)
    assert.equal(new Set(snapshot.results.map((entry) => entry.resultId)).size, 30)
    await store.create({ ownerId: OWNER, query: 'newest', results: [serverResult] })
    assert.equal((await store.find({ ownerId: OWNER, snapshotId: snapshot.snapshotId })).status, 'insufficient_evidence')
    assert.equal((await store.search({ ownerId: OWNER })).total, 1)
    const newer = await makeStore(api, { idPrefix: 'newer' }).create({ ownerId: OWNER, query: 'persisted', results: [serverResult] })
    const restored = makeStore(api, { maxRecords: 1, snapshots: [snapshot, newer] })
    const restoredSearch = await restored.search({ ownerId: OWNER })
    assert.equal(restoredSearch.total, 1)
    assert.equal(restoredSearch.items[0].snapshotId, newer.snapshotId)
    assert.ok(Object.isFrozen(restoredSearch.items[0]))
    await assert.rejects(store.create({ ownerId: OWNER, query: 'too many', results: Array(31).fill(serverResult) }), /30/)
    for (const snapshotId of ['', '../escape', 'A'.repeat(23), 'A'.repeat(25), {}, null]) {
      assert.equal((await store.find({ ownerId: OWNER, snapshotId, resultId: snapshot.results[0].resultId })).status, 'insufficient_evidence')
    }
  })
}
