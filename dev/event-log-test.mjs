import assert from 'node:assert/strict'
import test from 'node:test'
import { createEventQueue } from '../app/src/lib/event-log.js'

function fakeStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  }
}

test('queue adds id/time and reports pending count', () => {
  const queue = createEventQueue({ storage: fakeStorage(), now: () => '2026-11-26T00:00:00.000Z' })
  assert.equal(queue.pendingCount(), 0)
  queue.enqueue({ type: 'artifact.emitted', payload: { kind: 'note' } })
  queue.enqueue({ type: 'diagnosis.hypothesized', payload: { code: 'K3' } })
  assert.equal(queue.pendingCount(), 2)
  const [first] = queue.peek()
  assert.match(first.id, /^evt_/)
  assert.equal(first.at, '2026-11-26T00:00:00.000Z')
  assert.equal(first.actor, 'user')
})

test('flush sends once and clears on success', async () => {
  const queue = createEventQueue({ storage: fakeStorage() })
  queue.enqueue({ type: 'artifact.emitted' })
  let sent = null
  const queue2 = createEventQueue({ storage: fakeStorage(), send: async (events) => { sent = events; return { appended: events.length } } })
  queue2.enqueue({ type: 'artifact.emitted' })
  const result = await queue2.flush()
  assert.equal(sent.length, 1)
  assert.equal(result.appended, 1)
  assert.equal(queue2.pendingCount(), 0)
})

test('offline keeps events for replay', async () => {
  const queue = createEventQueue({ storage: fakeStorage(), send: async () => { throw new Error('offline') } })
  queue.enqueue({ type: 'artifact.emitted' })
  const result = await queue.flush()
  assert.equal(result.offline, true)
  assert.equal(queue.pendingCount(), 1)
})

test('queue caps pending events', () => {
  const queue = createEventQueue({ storage: fakeStorage(), max: 5 })
  for (let i = 0; i < 8; i += 1) queue.enqueue({ type: 'artifact.emitted', payload: { i } })
  assert.equal(queue.pendingCount(), 5)
  assert.equal(queue.peek().at(-1).payload.i, 7)
})