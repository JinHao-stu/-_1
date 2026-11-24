import assert from 'node:assert/strict'
import test from 'node:test'
import { appendSiteLog, normalizeSiteLogs, querySiteLogs } from '../functions/site-logs.mjs'

test('site logs bound entries and sanitize rendered fields', () => {
  const events = Array.from({ length: 505 }, (_, index) => ({
    id: `log-${index}`, at: '2026-01-01T00:00:00.000Z', level: 'error', kind: 'api_error',
    actorId: 'user-1', path: '/api/chat', status: 502, durationMs: 12, message: 'x'.repeat(900),
  }))
  const doc = normalizeSiteLogs({ events })
  assert.equal(doc.events.length, 500)
  assert.equal(doc.events[0].message.length, 500)
  assert.equal(doc.events[0].status, 502)
})

test('site log queries filter by level and kind without leaking malformed entries', () => {
  let doc = normalizeSiteLogs(null)
  doc = appendSiteLog(doc, { at: '2026-01-01T00:00:01.000Z', level: 'info', kind: 'admin_login', actorId: 'owner-1', message: 'success' })
  doc = appendSiteLog(doc, { at: '2026-01-01T00:00:02.000Z', level: 'warn', kind: 'cache_clear', actorId: 'owner-1', message: 'runtime cache invalidated' })
  assert.deepEqual(querySiteLogs(doc, { level: 'warn' }).map((event) => event.kind), ['cache_clear'])
  assert.deepEqual(querySiteLogs(doc, { kind: 'admin_login' }).map((event) => event.id), [querySiteLogs(doc, { kind: 'admin_login' })[0].id])
  assert.deepEqual(querySiteLogs({ events: [{ id: 'bad' }] }, { limit: 10 }), [])
})

test('site logs form a verifiable hash chain and surface tampering', async () => {
  let doc = normalizeSiteLogs(null)
  doc = appendSiteLog(doc, { at: '2026-01-01T00:00:01.000Z', level: 'info', kind: 'admin_login', message: 'one' })
  doc = appendSiteLog(doc, { at: '2026-01-01T00:00:02.000Z', level: 'warn', kind: 'admin_login', message: 'two' })
  assert.equal(doc.chain.ok, true)
  assert.match(doc.events[0].hash, /^[0-9a-f]{64}$/)
  assert.equal(doc.events[0].prevHash, doc.events[1].hash)
  const tampered = { ...doc, events: doc.events.map((event, index) => index === 1 ? { ...event, message: 'changed' } : event) }
  assert.equal(normalizeSiteLogs(tampered).chain.ok, false)
})
