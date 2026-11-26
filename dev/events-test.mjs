import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_EVENTS,
  appendEvents,
  emptyEventDoc,
  eventsAfter,
  normalizeEventDoc,
  summarizeEvents,
  verifyEvents,
} from '../functions/events.mjs'

const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString()
const evt = (n, extra = {}) => ({ type: 'answer.graded', at: at(n), actor: 'user', requestId: `r${n}`, payload: { correct: true }, ...extra })

test('normalize accepts empty, object and legacy array shapes', () => {
  assert.deepEqual(normalizeEventDoc(null), emptyEventDoc())
  const bare = normalizeEventDoc([evt(1), evt(2)])
  assert.equal(bare.events.length, 2)
  assert.deepEqual(bare.events.map((e) => e.seq), [1, 2])
  const withDup = normalizeEventDoc({ events: [{ ...evt(1), id: 'same' }, { ...evt(1), id: 'same' }] })
  assert.equal(withDup.events.length, 1)
})

test('append assigns monotonic seq and hashes each event', () => {
  const first = appendEvents(emptyEventDoc(), [evt(1)], { now: new Date(at(1)) })
  assert.equal(first.appended, 1)
  assert.equal(first.doc.lastSeq, 1)
  const second = appendEvents(first.doc, [evt(2)], { now: new Date(at(2)) })
  assert.equal(second.doc.lastSeq, 2)
  assert.equal(second.doc.events[1].prevHash, second.doc.events[0].hash)
  assert.match(second.doc.events[0].hash, /^[0-9a-f]{64}$/)
  assert.equal(verifyEvents(second.doc).ok, true)
})

test('events are idempotent by id and by type+requestId', () => {
  const event = evt(1)
  const once = appendEvents(emptyEventDoc(), [event])
  const twice = appendEvents(once.doc, [{ ...event, id: 'different-id' }])
  assert.equal(twice.appended, 0)
  assert.equal(twice.skipped, 1)
  assert.equal(twice.doc.events.length, 1)
  const sameBatch = appendEvents(emptyEventDoc(), [event, { ...event, id: 'x' }])
  assert.equal(sameBatch.appended, 1)
})

test('capacity drops the oldest quarter and records the truncation point', () => {
  let doc = emptyEventDoc()
  for (let batch = 0; batch < MAX_EVENTS / 50 + 10; batch += 1) {
    const events = Array.from({ length: 50 }, (_, i) => evt(batch * 50 + i))
    doc = appendEvents(doc, events).doc
  }
  assert.equal(doc.events.length, MAX_EVENTS)
  assert.ok(doc.truncatedBeforeSeq > 0)
  assert.equal(doc.events[0].seq, doc.truncatedBeforeSeq + 1)
  assert.equal(verifyEvents(doc).ok, true)
})

test('tampering with a payload is detected', () => {
  const { doc } = appendEvents(emptyEventDoc(), [evt(1), evt(2)])
  const tampered = { ...doc, events: doc.events.map((event, index) => index === 1 ? { ...event, payload: { correct: false } } : event) }
  const result = verifyEvents(tampered)
  assert.equal(result.ok, false)
  assert.equal(result.brokenAt, doc.events[1].id)
})

test('payload is sanitized and oversized events are truncated', () => {
  const { doc } = appendEvents(emptyEventDoc(), [{
    type: 'model.completed', at: at(1), actor: 'system',
    payload: { answer: 'x'.repeat(5000), nested: { a: 1 }, ok: true, count: 2 },
  }])
  const payload = doc.events[0].payload
  assert.equal(payload.answer.length, 1200)
  assert.equal(payload.ok, true)
  assert.equal(payload.count, 2)
  assert.equal(typeof payload.nested, 'string')
  assert.ok(JSON.stringify(doc.events[0]).length <= 8000 + 400)
})

test('eventsAfter and summarize expose counts without raw payload', () => {
  const { doc } = appendEvents(emptyEventDoc(), [evt(1), evt(2), evt(3)])
  assert.deepEqual(eventsAfter(doc, 1).map((e) => e.seq), [2, 3])
  const summary = summarizeEvents(doc)
  assert.equal(summary.total, 3)
  assert.equal(summary.byType['answer.graded'], 3)
  assert.equal(summary.recent.at(-1).seq, 3)
  assert.equal(JSON.stringify(summary).includes('correct'), false)
})

test('batch size is capped', () => {
  const many = Array.from({ length: 80 }, (_, i) => evt(i))
  const { appended } = appendEvents(emptyEventDoc(), many)
  assert.equal(appended, 50)
})