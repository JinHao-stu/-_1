import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeFocus, recordFocusSession } from '../functions/focus.mjs'

test('focus sessions are bounded, normalized, and deduplicated by id', () => {
  const first = recordFocusSession(null, { id: 's1', task: '读论文', minutes: 25, completed: true, startedAt: '2026-11-24T10:00:00Z' }, { now: () => Date.parse('2026-11-24T10:25:00Z') })
  assert.equal(first.doc.sessions.length, 1)
  assert.equal(first.session.task, '读论文')
  assert.equal(first.session.completed, true)
  const second = recordFocusSession(first.doc, { id: 's1', task: '读论文（改）', minutes: 45, completed: false }, { now: () => Date.parse('2026-11-25T10:00:00Z') })
  assert.equal(second.doc.sessions.length, 1)
  assert.equal(second.session.minutes, 45)
  assert.equal(second.session.completed, false)
  assert.equal(second.session.endedAt, '2026-11-25T10:00:00.000Z')
})

test('focus normalization clamps minutes and drops empty ids', () => {
  const doc = normalizeFocus({ sessions: [{ id: '', minutes: 25 }, { id: 'ok', minutes: 9999 }, { id: 'low', minutes: 0 }] })
  assert.deepEqual(doc.sessions.map((session) => [session.id, session.minutes]), [['ok', 240], ['low', 25]])
})
