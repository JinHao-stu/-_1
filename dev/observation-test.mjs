// 统一学习观测的纯函数门禁：零依赖、零网络、可重复。
// 覆盖三条纪律：surface 白名单、无 conceptId 不进掌握度、同输入同输出。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MASTERY_OBSERVATION_KINDS, OBSERVATION_LIMITS, OBSERVATION_SURFACES,
  attemptPayloadFrom, ledgerConceptId, normalizeObservation, normalizeObservations,
  observationDigest, recentObservations, recordObservation,
} from '../functions/observation.mjs'

const AT = '2026-12-02T09:00:00.000Z'
const LATER = '2026-12-03T09:00:00.000Z'

const canvas = (extra = {}) => ({ surface: 'canvas', kind: 'link', at: AT, ...extra })

test('empty and malformed inputs normalize to a safe empty document', () => {
  for (const input of [null, undefined, 0, 'x', [], {}, ['nope'], { items: 'nope' }, { items: [null, 1, 'x', []] }]) {
    const doc = normalizeObservations(input)
    assert.equal(doc.version, 1)
    assert.ok(Array.isArray(doc.items))
    assert.equal(doc.items.length, 0)
    assert.equal(typeof doc.updatedAt, 'string')
  }
})

test('surface whitelist accepts exactly the fourteen ledger surfaces', () => {
  assert.deepEqual([...OBSERVATION_SURFACES].sort(), [
    'canvas', 'card', 'chat', 'dream', 'game', 'lesson', 'mindmap', 'palace',
    'probe', 'quiz', 'reader', 'sim', 'video', 'workflow',
  ].sort())
  for (const surface of OBSERVATION_SURFACES) {
    assert.equal(normalizeObservation({ surface, kind: 'engage', at: AT }).surface, surface)
  }
  for (const surface of ['', 'Canvas', 'activity', 'lab', 'teachback', null, 42]) {
    assert.equal(normalizeObservation({ surface, kind: 'engage', at: AT }).surface, '')
  }
})

test('observations without a concept id are engagement only', () => {
  const item = normalizeObservation(canvas({ conceptId: '', correct: true }))
  assert.equal(item.countsForMastery, false)
  assert.equal(item.evidence, 'engagement')
  assert.match(item.reason, /概念/)
})

test('result kinds with a concept and a boolean verdict may count for mastery', () => {
  for (const kind of MASTERY_OBSERVATION_KINDS) {
    const item = normalizeObservation(canvas({ kind, conceptId: 'concept_limits', correct: true }))
    assert.equal(item.countsForMastery, true, kind)
    assert.equal(item.evidence, 'mastery')
  }
})

test('interaction kinds never count for mastery even with a concept and a verdict', () => {
  for (const kind of ['adopt', 'discard', 'reject', 'link', 'run', 'engage']) {
    const item = normalizeObservation(canvas({ kind, conceptId: 'concept_limits', correct: true }))
    assert.equal(item.countsForMastery, false, kind)
    assert.match(item.reason, /交互/)
  }
})

test('a result kind without an explicit verdict stays engagement', () => {
  for (const correct of [undefined, null, 'true', 1, 0]) {
    const item = normalizeObservation(canvas({ kind: 'attempt', conceptId: 'c1', correct }))
    assert.equal(item.correct, null)
    assert.equal(item.countsForMastery, false)
    assert.match(item.reason, /对错判定/)
  }
})

test('identical inputs produce byte-identical output twice in a row', () => {
  const input = { items: [canvas({ requestId: 'a1' }), canvas({ surface: 'dream', kind: 'adopt', at: LATER })] }
  assert.equal(JSON.stringify(normalizeObservations(input)), JSON.stringify(normalizeObservations(input)))
  const first = recordObservation(null, canvas({ requestId: 'same', conceptId: 'c1', kind: 'answer', correct: false }))
  const second = recordObservation(null, canvas({ requestId: 'same', conceptId: 'c1', kind: 'answer', correct: false }))
  assert.equal(JSON.stringify(first.state), JSON.stringify(second.state))
  assert.equal(first.observation.id, second.observation.id)
})

test('record is idempotent by requestId and by content fingerprint', () => {
  const byRequest = recordObservation(null, canvas({ requestId: 'dup-1' }))
  assert.equal(byRequest.recorded, true)
  const again = recordObservation(byRequest.state, canvas({ requestId: 'dup-1' }))
  assert.equal(again.duplicate, true)
  assert.equal(again.recorded, false)
  assert.equal(again.state.items.length, 1)

  const byContent = recordObservation(null, canvas())
  const repeated = recordObservation(byContent.state, canvas())
  assert.equal(repeated.duplicate, true, 'same surface/kind/concept/time without a requestId must not duplicate')
  assert.equal(repeated.state.items.length, 1)
})

test('unknown surfaces are refused by recordObservation without touching the ledger', () => {
  const first = recordObservation(null, canvas())
  const rejected = recordObservation(first.state, { surface: 'activity', kind: 'engage', at: LATER })
  assert.equal(rejected.recorded, false)
  assert.equal(rejected.observation.surface, '')
  assert.match(rejected.reason, /呈现面/)
  assert.equal(rejected.state.items.length, 1)
})

test('dirty legacy fields are truncated and coerced instead of thrown', () => {
  const item = normalizeObservation({
    surface: 'workflow',
    kind: 'run\u0000',
    conceptId: `c${'x'.repeat(300)}`,
    note: `注意\u0000\n${'y'.repeat(500)}`,
    refs: ` a ,,${'z'.repeat(300)} , `,
    at: 'not-a-date',
    id: 12345,
  })
  assert.equal(item.conceptId.length, OBSERVATION_LIMITS.conceptId)
  assert.equal(item.note.length, OBSERVATION_LIMITS.note)
  assert.ok(!/[\u0000\n]/.test(item.note))
  assert.deepEqual(item.refs, ['a', 'z'.repeat(120)])
  assert.equal(item.at, '1970-01-01T00:00:00.000Z', 'an unparseable timestamp falls back to the epoch')
  assert.equal(item.id, '12345', 'a legacy numeric id is kept as a string id')
  assert.equal(item.kind, 'run', 'trailing control characters are stripped before the whitelist check')
})

test('timestamps default to the document stamp and never read the clock', () => {
  const state = normalizeObservations({ items: [canvas({ at: LATER })] })
  assert.equal(state.updatedAt, LATER)
  const stamped = recordObservation(state, { surface: 'dream', kind: 'adopt' })
  assert.equal(stamped.observation.at, LATER)
  assert.equal(normalizeObservation({ surface: 'quiz' }).at, '1970-01-01T00:00:00.000Z')
  assert.equal(normalizeObservation({ surface: 'quiz', at: new Date(Date.parse(AT)) }).at, AT)
})

test('the ledger is capped and reports how many observations were dropped', () => {
  const overflow = { items: Array.from({ length: OBSERVATION_LIMITS.items + 60 }, (_, index) => canvas({ requestId: `r${index}`, at: AT })) }
  const doc = normalizeObservations(overflow)
  assert.equal(doc.items.length, OBSERVATION_LIMITS.items)
  assert.equal(doc.truncated, 60)
  assert.equal(observationDigest(doc).capped, true)
  assert.equal(observationDigest(doc).total, OBSERVATION_LIMITS.items)
})

test('recording does not mutate the incoming document', () => {
  const before = normalizeObservations({ items: [canvas({ requestId: 'keep-1' })] })
  const snapshot = JSON.stringify(before)
  recordObservation(before, canvas({ surface: 'dream', kind: 'adopt', requestId: 'keep-2', at: LATER }))
  assert.equal(JSON.stringify(before), snapshot)
})

test('digest separates mastery evidence from engagement and survives garbage', () => {
  let state = null
  state = recordObservation(state, canvas({ surface: 'chat', kind: 'answer', conceptId: 'c1', correct: true, requestId: 'd1' })).state
  state = recordObservation(state, canvas({ surface: 'dream', kind: 'adopt', conceptId: 'c1', correct: true, requestId: 'd2' })).state
  state = recordObservation(state, canvas({ surface: 'workflow', kind: 'completion', conceptId: '', correct: true, requestId: 'd3' })).state
  const digest = observationDigest(state)
  assert.equal(digest.total, 3)
  assert.equal(digest.masteryEvidence, 1)
  assert.equal(digest.engagementOnly, 2)
  assert.equal(digest.concepts, 1)
  assert.deepEqual(digest.bySurface, { chat: 1, dream: 1, workflow: 1 })
  assert.equal(digest.byKind.answer, 1)
  assert.equal(digest.lastAt, AT)
  assert.ok(digest.bytes > 0)
  for (const junk of [null, undefined, 'x', [], { items: 'nope' }]) {
    const blank = observationDigest(junk)
    assert.equal(blank.total, 0)
    assert.equal(blank.masteryEvidence, 0)
    assert.deepEqual(blank.bySurface, {})
  }
})

test('attempt payloads are only built for mastery-eligible observations and reuse plan rules', () => {
  const skipped = attemptPayloadFrom(normalizeObservation(canvas({ conceptId: 'c1', kind: 'link', correct: true })), {})
  assert.equal(skipped, null)

  const item = normalizeObservation({ surface: 'workflow', kind: 'attempt', conceptId: 'c1', correct: false, requestId: 'flow-7', at: AT })
  const payload = attemptPayloadFrom(item, {
    meta: { itemKind: 'transfer', hintUsed: true, surface: 'quiz' },
    quizId: 'quiz-9',
    optionId: 'b',
    answer: 'x=2',
    episodeId: 'ep-1',
  })
  assert.equal(payload.conceptId, 'c1')
  assert.equal(payload.correct, false)
  assert.equal(payload.requestId, 'obs-flow-7', 'the ledger namespace keeps replay idempotent')
  assert.equal(payload.meta.surface, 'workflow', 'the surface comes from the observation, not the client claim')
  assert.equal(payload.meta.itemKind, 'transfer')
  assert.equal(payload.meta.hintUsed, true)
  assert.equal(payload.itemRef, 'quiz-9')
  assert.equal(payload.optionId, 'b')
  assert.equal(payload.answer, 'x=2')
  assert.equal(payload.episodeId, 'ep-1')

  const fallback = attemptPayloadFrom(normalizeObservation({ surface: 'canvas', kind: 'completion', conceptId: 'c2', correct: true, at: AT }), { meta: { itemKind: 'nonsense' } })
  assert.equal(fallback.meta.itemKind, 'immediate')
  assert.match(fallback.requestId, /^obs-[0-9a-f]{16}$/, 'a missing requestId falls back to the content fingerprint')
  assert.equal(attemptPayloadFrom(null, {}), null)
  assert.equal(attemptPayloadFrom(item, null).conceptId, 'c1')
})

test('only mastery-eligible observations may borrow a concept id in the event ledger', () => {
  const counted = normalizeObservation({ surface: 'quiz', kind: 'answer', conceptId: 'c1', correct: false, at: AT })
  assert.equal(ledgerConceptId(counted), 'c1')
  assert.equal(ledgerConceptId(normalizeObservation(canvas({ conceptId: 'c1', correct: false }))), '', 'a link suggestion is not a wrong answer')
  assert.equal(ledgerConceptId(normalizeObservation({ surface: 'dream', kind: 'adopt', conceptId: 'c1', correct: true, at: AT })), '')
  assert.equal(ledgerConceptId(null), '')
  assert.equal(ledgerConceptId({ countsForMastery: true, conceptId: 'c2' }), 'c2')
  assert.equal(ledgerConceptId('junk'), '')
})

test('recentObservations bounds the read side without dropping order', () => {
  let state = null
  for (let index = 0; index < 70; index += 1) {
    state = recordObservation(state, canvas({ requestId: `r${index}`, at: AT })).state
  }
  assert.equal(state.items.length, 70)
  const recent = recentObservations(state, 12)
  assert.equal(recent.length, 12)
  assert.equal(recent.at(-1).requestId, 'r69')
  assert.equal(recentObservations('junk').length, 0)
  assert.equal(recentObservations(state, 0).length, OBSERVATION_LIMITS.recent)
})
