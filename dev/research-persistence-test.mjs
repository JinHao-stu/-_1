import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createLiteratureSnapshotStore } from '../functions/research.mjs'

const require = createRequire(import.meta.url)
const { createLiteratureSnapshotStore: createLocalLiteratureSnapshotStore } = require('../server/research.js')

function memoryRepository() {
  const rows = new Map()
  return {
    rows,
    async load(ownerId) {
      const row = rows.get(ownerId)
      return row ? { value: structuredClone(row.value), updatedAt: row.updatedAt } : { value: null, updatedAt: null }
    },
    async save(ownerId, value, expectedUpdatedAt) {
      const current = rows.get(ownerId)
      if ((current?.updatedAt || null) !== (expectedUpdatedAt || null)) return false
      rows.set(ownerId, { value: structuredClone(value), updatedAt: String(rows.size + 1) + ':' + String(value.snapshots?.length || 0) })
      return true
    },
  }
}

const result = {
  title: 'Durable evidence records',
  abstract: 'A server-owned snapshot remains verifiable after a process restart.',
  doi: '10.1000/durable',
  url: 'https://example.org/paper',
  evidenceLevel: 'L2',
}

test('a persisted literature snapshot remains verifiable in a fresh store after restart', async () => {
  const repository = memoryRepository()
  const first = createLiteratureSnapshotStore({ repository, ttlMs: 60000 })
  const snapshot = await first.create({ ownerId: 'user-a', query: 'durable evidence', results: [result] })
  const restarted = createLiteratureSnapshotStore({ repository, ttlMs: 60000 })
  const found = await restarted.find({ ownerId: 'user-a', snapshotId: snapshot.snapshotId, resultId: snapshot.results[0].resultId })
  assert.equal(found.status, 'sufficient')
  assert.equal(found.item.title, result.title)
  const claims = await restarted.validateClaims({
    ownerId: 'user-a',
    claims: [{ text: 'A server-owned snapshot remains verifiable after a process restart.', snapshotId: snapshot.snapshotId, resultId: snapshot.results[0].resultId }],
  })
  assert.equal(claims.status, 'sufficient')
})

test('persistent snapshots stay isolated by owner and reject tampered records', async () => {
  const repository = memoryRepository()
  const first = createLiteratureSnapshotStore({ repository })
  const snapshot = await first.create({ ownerId: 'user-a', query: 'isolation', results: [result] })
  const other = createLiteratureSnapshotStore({ repository })
  assert.equal((await other.find({ ownerId: 'user-b', snapshotId: snapshot.snapshotId })).status, 'insufficient_evidence')
  const row = repository.rows.get('user-a')
  assert.ok(row, 'the snapshot must be persisted under its owner')
  row.value.snapshots[0].results[0].title = 'Tampered title'
  const tampered = createLiteratureSnapshotStore({ repository })
  assert.equal((await tampered.find({ ownerId: 'user-a', snapshotId: snapshot.snapshotId })).status, 'insufficient_evidence')
})

test('concurrent persistent creates retry compare-and-swap without losing either snapshot', async () => {
  const repository = memoryRepository()
  const store = createLiteratureSnapshotStore({ repository })
  const snapshots = await Promise.all([
    store.create({ ownerId: 'user-a', query: 'one', results: [result] }),
    store.create({ ownerId: 'user-a', query: 'two', results: [{ ...result, title: 'Second durable record' }] }),
  ])
  const restarted = createLiteratureSnapshotStore({ repository })
  for (const snapshot of snapshots) {
    assert.equal((await restarted.find({ ownerId: 'user-a', snapshotId: snapshot.snapshotId })).status, 'sufficient')
  }
  const search = await restarted.search({ ownerId: 'user-a' })
  assert.equal(search.total, 2)
})

test('the local fallback snapshot store also survives restart and concurrent creates', async () => {
  const repository = memoryRepository()
  const first = createLocalLiteratureSnapshotStore({ repository })
  const snapshot = await first.create({ ownerId: 'local-user', query: 'local durable', results: [result] })
  await first.create({ ownerId: 'local-user', query: 'local second', results: [{ ...result, title: 'Local second record' }] })
  const restarted = createLocalLiteratureSnapshotStore({ repository })
  const found = await restarted.find({ ownerId: 'local-user', snapshotId: snapshot.snapshotId, resultId: snapshot.results[0].resultId })
  assert.equal(found.status, 'sufficient')
  assert.equal(found.item.title, result.title)
  assert.equal((await restarted.search({ ownerId: 'local-user' })).total, 2)
})

test('the local disk repository preserves signing keys across instances with private file permissions', async () => {
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const { createLocalResearchRepository } = require('../server/research-store.js')
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coisle-research-'))
  try {
    const first = createLiteratureSnapshotStore({ repository: createLocalResearchRepository({ dataDir: directory }) })
    const snapshot = await first.create({ ownerId: 'disk-user', query: 'disk durable', results: [result] })
    const restarted = createLiteratureSnapshotStore({ repository: createLocalResearchRepository({ dataDir: directory }) })
    const found = await restarted.find({ ownerId: 'disk-user', snapshotId: snapshot.snapshotId, resultId: snapshot.results[0].resultId })
    assert.equal(found.status, 'sufficient')
    const files = await fs.readdir(directory)
    assert.equal(files.length, 1)
    assert.equal((await fs.stat(path.join(directory, files[0]))).mode & 0o077, 0)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

test('the existing in-memory store still honors its explicit expiry contract', async () => {
  let now = 1000
  const store = createLiteratureSnapshotStore({ now: () => now, ttlMs: 100 })
  const snapshot = await store.create({ ownerId: 'user-a', query: 'expiry', results: [result] })
  now = 1101
  assert.equal((await store.find({ ownerId: 'user-a', snapshotId: snapshot.snapshotId })).status, 'insufficient_evidence')
})
