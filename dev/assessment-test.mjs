import assert from 'node:assert/strict'
import test from 'node:test'
import {
  answerAssessment, createAssessmentProbe, evaluateAssessmentDue, normalizeAssessment, pendingAssessment, publicProbe,
} from '../functions/assessment.mjs'

const quiz = {
  question: '条件收敛是否保证绝对收敛？',
  options: [
    { text: '一定保证', correct: false, feedback: '反例：交错调和级数。' },
    { text: '不一定', correct: true, feedback: '正确，条件收敛本身不保证绝对收敛。' },
  ],
  explain: '∑(-1)^n/n 条件收敛但绝对值发散。',
  topic: '级数',
}

test('public probe never exposes correctness, feedback, or explanation before submission', () => {
  const created = createAssessmentProbe(null, quiz, { now: () => 1_000, ttlMs: 60_000 })
  const view = publicProbe(created.doc.probes[0])
  assert.equal(view.quizId.startsWith('aq_'), true)
  assert.equal(JSON.stringify(view).includes('correct'), false)
  assert.equal(JSON.stringify(view).includes('反例'), false)
  assert.equal('explain' in view, false)
  assert.equal(created.doc.probes[0].options.some((option) => option.correct), true)
})

test('answer grading is server-side, idempotent, and returns feedback only after submission', () => {
  const created = createAssessmentProbe(null, quiz, { now: () => 1_000, ttlMs: 60_000 })
  const answered = answerAssessment(created.doc, { quizId: created.probe.quizId, optionId: 'o2', requestId: 'r1' }, { now: () => 1_001 })
  assert.equal(answered.result.correct, true)
  assert.equal(answered.result.feedback.includes('正确'), true)
  assert.equal(answered.result.explain.includes('条件收敛'), true)
  assert.equal(answered.result.correctOptionId, 'o2')
  const replay = answerAssessment(answered.doc, { quizId: created.probe.quizId, optionId: 'o1', requestId: 'r1' }, { now: () => 1_002 })
  assert.equal(replay.duplicate, true)
  assert.equal(replay.result.correct, true)
})

test('cross-owner, expired, reused, and malformed options are rejected', () => {
  const created = createAssessmentProbe(null, quiz, { now: () => 1_000, ttlMs: 60_000 })
  assert.throws(() => answerAssessment(created.doc, { quizId: 'missing', optionId: 'o1', requestId: 'r' }, { now: () => 1_001 }), /不存在/)
  assert.throws(() => answerAssessment(created.doc, { quizId: created.probe.quizId, optionId: 'o1', requestId: 'r' }, { now: () => 61_001 }), /过期/)
  assert.throws(() => answerAssessment(created.doc, { quizId: created.probe.quizId, optionId: 'o9', requestId: 'r' }, { now: () => 1_001 }), /选项无效/)
  assert.throws(() => createAssessmentProbe(null, { question: 'x', options: [] }), /题目/)
})

test('pending only returns an unused unexpired probe', () => {
  const created = createAssessmentProbe(null, quiz, { now: () => 1_000, ttlMs: 60_000 })
  assert.equal(pendingAssessment(created.doc, { now: () => 1_001 }).quizId, created.probe.quizId)
  assert.equal(pendingAssessment(created.doc, { now: () => 61_001 }), null)
  const answered = answerAssessment(created.doc, { quizId: created.probe.quizId, optionId: 'o2', requestId: 'r' }, { now: () => 1_001 })
  assert.equal(pendingAssessment(answered.doc, { now: () => 1_002 }), null)
  assert.equal(normalizeAssessment({ probes: 'bad' }).probes.length, 0)
})
test('proactive cadence picks evidence in priority order and respects cooldown', () => {
  const now = Date.parse('2026-11-24T12:00:00+08:00')
  const base = normalizeAssessment(null)
  const due = evaluateAssessmentDue(base, {
    cards: [{ id: 'c1', front: '梯度定义', tags: ['微积分'], srs: { due: new Date(now - 60_000).toISOString() } }],
    notes: [{ path: 'a.md', title: '笔记' }],
  }, { now: () => now })
  assert.equal(due.due, true)
  assert.equal(due.reason, 'due_card')
  assert.match(due.evidenceRefs[0], /^card:/)
  const created = createAssessmentProbe(base, quiz, { now: () => now })
  const cooling = evaluateAssessmentDue(created.doc, {}, { now: () => now + 60_000 })
  assert.equal(cooling.due, false)
  assert.equal(cooling.reason, 'pending')
})

test('proactive cadence pauses, caps daily probes, and requires evidence', () => {
  const now = Date.parse('2026-11-24T12:00:00+08:00')
  const paused = evaluateAssessmentDue({ cadence: { paused: true } }, {}, { now: () => now })
  assert.equal(paused.due, false)
  assert.equal(paused.reason, 'paused')
  const empty = evaluateAssessmentDue(null, {}, { now: () => now })
  assert.equal(empty.due, false)
  assert.equal(empty.reason, 'no_evidence')
  const capped = evaluateAssessmentDue({ cadence: { dailyPeriod: '2026-11-24', dailyCount: 6 } }, {
    notes: [{ path: 'a.md', title: '笔记' }],
  }, { now: () => now })
  assert.equal(capped.due, false)
  assert.equal(capped.reason, 'daily_cap')
  assert.ok(capped.retryAt > now)
  const literature = evaluateAssessmentDue({ cadence: { lastCreatedAt: now - 60 * 60_000 } }, {
    literature: [{ title: '论文结论', snapshotId: 'abc', resultId: 'def' }],
  }, { now: () => now })
  assert.equal(literature.due, true)
  assert.equal(literature.reason, 'literature')
  assert.equal(literature.evidenceRefs[0], 'literature:abc:def')
})

test('signals surface a due proactive assessment without leaking answers', async () => {
  const { computeSignals } = await import('../functions/signals.mjs')
  const state = {
    notes: [{ path: 'a.md', title: '笔记' }],
    cards: [], plan: {}, conversations: [], runs: [], chats: [], memory: [],
    assessmentDue: { due: true, topic: '级数', reason: 'recent_note' },
  }
  const result = computeSignals(state, new Date('2026-11-24T12:00:00+08:00'))
  const signal = result.signals.find((item) => item.id === 'assessment-due')
  assert.ok(signal)
  assert.match(signal.title, /级数/)
  assert.equal(JSON.stringify(signal).includes('correct'), false)
  const quiet = computeSignals({ ...state, assessmentDue: { due: false, reason: 'cooldown' } }, new Date())
  assert.equal(quiet.signals.some((item) => item.id === 'assessment-due'), false)
})
