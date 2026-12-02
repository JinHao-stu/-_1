import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMasteryPath, normalizeMastery, recordMasteryAttempt, updateMasteryConcept } from '../app/src/lib/mastery.js'
import * as masteryLib from '../app/src/lib/mastery.js'
import { normalizePlan, applyCardReviewMastery, applyMasteryAttempt } from '../functions/plan.mjs'
import { buildPath, computeSignals } from '../functions/signals.mjs'

const NOW = new Date('2026-11-24T10:00:00Z')

test('concept edits can assign subject and exam context without losing learning evidence', () => {
  const initial = normalizeMastery({ concepts: [{ id: 'limits', name: '极限', attempts: 2, correctCount: 2, lastAttemptAt: NOW.toISOString() }] }, NOW)
  const updated = masteryLib.updateMasteryConcept(initial, 'limits', { subject: '数学', examName: '高数期末' })
  const concept = updated.concepts[0]
  assert.equal(concept.subject, '数学')
  assert.equal(concept.examName, '高数期末')
  assert.equal(concept.attempts, 2)
  assert.equal(concept.correctCount, 2)
})

test('concept prerequisite edits preserve evidence and reject invalid dependency graphs', () => {
  const initial = normalizeMastery({
    concepts: [
      { id: 'limits', name: '极限' },
      { id: 'derivatives', name: '导数', prerequisites: ['limits'], attempts: 2, correctCount: 1, examGoal: 0.9 },
      { id: 'integrals', name: '积分', prerequisites: ['derivatives'] },
    ],
  }, NOW)
  const renamed = updateMasteryConcept(initial, 'derivatives', { name: '微分', prerequisites: ['limits'], examGoal: 0.85 }, NOW)
  const derivative = renamed.concepts.find((concept) => concept.id === 'derivatives')
  assert.equal(derivative.name, '微分')
  assert.equal(derivative.attempts, 2)
  assert.equal(derivative.correctCount, 1)
  assert.equal(derivative.examGoal, 0.85)
  assert.deepEqual(derivative.prerequisites, ['limits'])
  assert.deepEqual(initial.concepts[1].prerequisites, ['limits'], 'updates must not mutate persisted input')

  assert.throws(() => updateMasteryConcept(initial, 'limits', { prerequisites: ['integrals'] }, NOW), /循环/)
  assert.throws(() => updateMasteryConcept(initial, 'limits', { prerequisites: ['limits'] }, NOW), /自己/)
  assert.throws(() => updateMasteryConcept(initial, 'limits', { prerequisites: ['missing'] }, NOW), /不存在/)
  assert.throws(() => updateMasteryConcept(initial, 'limits', { name: '导数' }, NOW), /重名/)
})

test('card review records the routed concept exactly once and ignores unrelated tags', () => {
  const plan = normalizePlan({ mastery: { concepts: [
    { id: 'concept_limits', name: '极限' },
    { id: 'concept_other', name: '其他' },
  ] } })
  const card = { tags: ['其他'], notePath: '数学/极限.md' }
  const routed = applyCardReviewMastery(plan, card, 3, 'concept_limits', NOW)
  assert.equal(routed.recorded, true)
  assert.equal(routed.plan.mastery.concepts[0].attempts, 1)
  assert.equal(routed.plan.mastery.concepts[0].correctCount, 1)
  assert.equal(routed.plan.mastery.concepts[1].attempts, 0)
  assert.equal(plan.mastery.concepts[0].attempts, 0)

  const inferred = applyCardReviewMastery(plan, card, 1, '', NOW)
  assert.equal(inferred.recorded, true)
  assert.equal(inferred.plan.mastery.concepts.find((concept) => concept.id === 'concept_other').correctCount, 0)
  assert.equal(applyCardReviewMastery(plan, card, 2, 'missing', NOW).recorded, false)
})

test('quiz outcomes use bounded request identities and ignore unknown concepts', () => {
  const plan = normalizePlan({ mastery: { concepts: [{ id: 'limits', name: '极限' }] } }, NOW)
  const first = applyMasteryAttempt(plan, { conceptId: 'limits', correct: false, requestId: 'quiz-1' }, NOW)
  assert.equal(first.recorded, true)
  assert.equal(first.plan.mastery.concepts[0].attempts, 1)
  assert.equal(first.plan.mastery.concepts[0].correctCount, 0)
  assert.deepEqual(first.plan.attemptIds, ['quiz-1'])
  const retry = applyMasteryAttempt(first.plan, { conceptId: 'limits', correct: true, requestId: 'quiz-1' }, NOW)
  assert.equal(retry.recorded, false)
  assert.equal(retry.duplicate, true)
  assert.equal(retry.plan.mastery.concepts[0].attempts, 1)
  assert.equal(retry.plan.mastery.concepts[0].correctCount, 0)
  const unknown = applyMasteryAttempt(plan, { conceptId: 'missing', correct: true, requestId: 'quiz-2' }, NOW)
  assert.equal(unknown.recorded, false)
  assert.equal(unknown.plan.mastery.concepts[0].attempts, 0)
  assert.equal(plan.mastery.concepts[0].attempts, 0)
})

test('plan normalization preserves persistent mastery evidence and exam goals', () => {
  const plan = normalizePlan({ mastery: { concepts: [{ id: 'limits', name: '极限', attempts: 3, correctCount: 3, examGoal: 0.9, examDueDate: '2026-12-01' }] } })
  assert.equal(plan.mastery.concepts[0].id, 'limits')
  assert.equal(plan.mastery.concepts[0].examGoal, 0.9)
  assert.equal(plan.mastery.concepts[0].examDueDate, '2026-12-01')
  assert.equal(plan.mastery.concepts[0].attempts, 3)
})

test('a recorded attempt persists through JSON with normalized concept evidence', () => {
  const initial = normalizeMastery({
    concepts: [{ id: 'algebra', name: 'Algebra', prerequisites: [] }],
  }, NOW)
  const next = recordMasteryAttempt(initial, 'algebra', { correct: true, at: NOW.toISOString() }, NOW)
  const restored = normalizeMastery(JSON.parse(JSON.stringify(next)), NOW)

  assert.equal(restored.version, 1)
  assert.equal(restored.concepts.length, 1)
  assert.deepEqual(restored.concepts[0], {
    id: 'algebra',
    name: 'Algebra',
    prerequisites: [],
    attempts: 1,
    correctCount: 1,
    mastery: 0.6667,
    examGoal: 0.8,
    examDueDate: '',
    lastAttemptAt: NOW.toISOString(),
    // 四账本要求每条历史都带证据面与受助/迁移/延迟标记；facets 随写入即时重算。
    history: [{ at: NOW.toISOString(), correct: true, surface: '', hintUsed: false, transfer: false, delayed: false }],
    facets: { immediate: 1, hintDependency: 0, transfer: null, retention: null },
    updatedAt: NOW.toISOString(),
  })
  assert.equal(initial.concepts[0].attempts, 0, 'recording must not mutate prior persisted state')
})

test('absent or invalid exam metadata uses safe defaults instead of epoch dates', () => {
  const state = normalizeMastery({
    concepts: [
      { id: 'null-goal', examGoal: null, examDueDate: null },
      { id: 'blank-goal', examGoal: '', examDueDate: '' },
    ],
  }, NOW)

  assert.equal(state.concepts[0].examGoal, 0.8)
  assert.equal(state.concepts[0].examDueDate, '')
  assert.equal(state.concepts[1].examGoal, 0.8)
  assert.equal(state.concepts[1].examDueDate, '')
})

test('malformed legacy state is bounded, deduplicated and safe to normalize', () => {
  const state = normalizeMastery({
    concepts: {
      limits: {
        name: 'Limits',
        prerequisites: [' basics ', '', null, 'basics', 42, 'missing'],
        attempts: '-4',
        correctCount: '99',
        history: [{ at: 'bad', correct: true }, { at: NOW.toISOString(), correct: 'yes' }, null],
        examGoal: '4',
        examDueDate: 'not-a-date',
      },
      broken: null,
    },
  }, NOW)
  const limits = state.concepts[0]

  assert.deepEqual(limits.prerequisites, ['basics', '42', 'missing'])
  assert.equal(limits.attempts, 1)
  assert.equal(limits.correctCount, 1)
  assert.equal(limits.mastery, 0.6667)
  assert.equal(limits.examGoal, 1)
  assert.equal(limits.examDueDate, '')
  assert.equal(limits.lastAttemptAt, NOW.toISOString())
  assert.equal(state.concepts.length, 1)
  assert.deepEqual(normalizeMastery(null, NOW), { version: 1, concepts: [], updatedAt: '' })
  assert.deepEqual(normalizeMastery({ concepts: 'bad' }, NOW), { version: 1, concepts: [], updatedAt: '' })
})

test('a malformed attempt payload is recorded as incorrect without throwing', () => {
  const state = recordMasteryAttempt({ concepts: [{ id: 'algebra' }] }, 'algebra', null, NOW)
  const algebra = state.concepts[0]

  assert.equal(algebra.attempts, 1)
  assert.equal(algebra.correctCount, 0)
  assert.equal(algebra.history[0].correct, false)
  assert.equal(algebra.lastAttemptAt, NOW.toISOString())
})

test('mastered prerequisites unlock dependents and are fast-forwarded out of practice', () => {
  const path = buildMasteryPath({
    concepts: [
      { id: 'derivative', name: 'Derivative', prerequisites: ['limit'] },
      { id: 'limit', name: 'Limit', attempts: 5, correctCount: 5, lastAttemptAt: NOW.toISOString() },
    ],
  }, NOW)
  const limit = path.concepts.find((concept) => concept.id === 'limit')
  const derivative = path.concepts.find((concept) => concept.id === 'derivative')

  assert.equal(limit.mastery, 0.8571)
  assert.equal(limit.mastered, true)
  assert.equal(derivative.unlocked, true)
  assert.deepEqual(derivative.blockedBy, [])
  assert.deepEqual(path.fastForwarded, ['limit'])
  assert.deepEqual(path.steps.map((step) => step.conceptId), ['derivative'])
  assert.equal(path.steps[0].kind, 'teach')
  assert.deepEqual(path.steps[0].prerequisites, ['limit'])
})

test('a weak prerequisite slows remediation and keeps its dependent locked', () => {
  const path = buildMasteryPath({
    concepts: [
      { id: 'chain-rule', prerequisites: ['product-rule'] },
      { id: 'product-rule', attempts: 4, correctCount: 1, lastAttemptAt: NOW.toISOString() },
    ],
  }, NOW)
  const remediation = path.steps.find((step) => step.conceptId === 'product-rule')
  const dependent = path.concepts.find((concept) => concept.id === 'chain-rule')

  assert.equal(remediation.kind, 'teach')
  assert.equal(remediation.practiceCount, 5)
  assert.equal(remediation.estimatedMinutes, 15)
  assert.equal(path.steps.some((step) => step.conceptId === 'chain-rule'), false)
  assert.equal(dependent.unlocked, false)
  assert.deepEqual(dependent.blockedBy, ['product-rule'])
})

test('new persisted correct attempts can raise a prerequisite to the mastery floor and unlock the next concept', () => {
  let state = normalizeMastery({
    concepts: [
      { id: 'integrals', prerequisites: ['derivatives'] },
      { id: 'derivatives', examGoal: 0.8 },
    ],
  }, NOW)
  assert.equal(buildMasteryPath(state, NOW).concepts.find((concept) => concept.id === 'integrals').unlocked, false)

  // 同一天刷满 3 次不算掌握：跨天证据才算（与 functions/mastery.mjs 同口径，防止一天内刷穿解锁）。
  const sameDay = [0, 1, 2].reduce((state) => recordMasteryAttempt(state, 'derivatives', { correct: true }, NOW), state)
  assert.equal(buildMasteryPath(sameDay, NOW).concepts.find((concept) => concept.id === 'integrals').unlocked, false,
    '同日刷次数不该解锁下一概念')

  // 跨两天作答，才把前置推到掌握线并解锁。
  for (let i = 0; i < 3; i += 1) {
    state = recordMasteryAttempt(state, 'derivatives', { correct: true }, new Date(NOW.getTime() + i * 12 * 3600000))
  }
  const path = buildMasteryPath(state, NOW)
  const prerequisite = path.concepts.find((concept) => concept.id === 'derivatives')

  assert.equal(prerequisite.attempts, 3)
  assert.equal(prerequisite.correctCount, 3)
  assert.equal(prerequisite.mastery, 0.8)
  assert.equal(prerequisite.mastered, true)
  assert.equal(path.concepts.find((concept) => concept.id === 'integrals').unlocked, true)
})

test('signals expose the persistent mastery path without requiring cards or notes', () => {
  const state = {
    mastery: {
      concepts: [
        { id: 'derivative', name: 'Derivative', prerequisites: ['limit'] },
        { id: 'limit', name: 'Limit', attempts: 5, correctCount: 5, lastAttemptAt: NOW.toISOString() },
      ],
    },
    cards: [],
    notes: [],
  }
  const path = buildPath(state, NOW)
  const signals = computeSignals(state, NOW)

  assert.deepEqual(path.steps.map((step) => step.conceptId), ['derivative'])
  assert.equal(path.steps[0].kind, 'teach')
  assert.equal(path.summary.mastered, 1)
  assert.equal(path.summary.fastForwarded, 1)
  assert.equal(path.summary.topics, 2)
  assert.equal(path.topics.find((topic) => topic.name === 'Limit').mastery, 0.8571)
  assert.equal(path.topics.find((topic) => topic.name === 'Derivative').unlocked, true)
  assert.equal(path.steps.some((step) => step.kind === 'bootstrap'), false)
  assert.deepEqual(signals.path, path)
})

test('mastery evidence cannot bypass a broken prerequisite chain', () => {
  const path = buildMasteryPath({
    concepts: [
      { id: 'application', prerequisites: ['derivatives'] },
      { id: 'derivatives', prerequisites: ['limits'], attempts: 5, correctCount: 5, lastAttemptAt: NOW.toISOString() },
      { id: 'limits' },
    ],
  }, NOW)

  assert.equal(path.concepts.find((concept) => concept.id === 'derivatives').unlocked, false)
  assert.equal(path.concepts.find((concept) => concept.id === 'application').unlocked, false)
  assert.deepEqual(path.concepts.find((concept) => concept.id === 'application').blockedBy, ['derivatives'])
  assert.deepEqual(path.steps.map((step) => step.conceptId), ['limits'])
  assert.deepEqual(path.fastForwarded, [])
})

test('prerequisite display names normalize to stable concept ids', () => {
  const state = normalizeMastery({
    concepts: [
      { id: 'limits', name: 'Limits' },
      { id: 'derivatives', name: 'Derivatives', prerequisites: ['Limits'] },
    ],
  }, NOW)
  const path = buildMasteryPath(state, NOW)

  assert.deepEqual(state.concepts[1].prerequisites, ['limits'])
  assert.deepEqual(path.concepts.find((concept) => concept.id === 'derivatives').blockedBy, ['limits'])
})

test('missing prerequisites and cycles stay locked without hanging the planner', () => {
  const path = buildMasteryPath({
    concepts: [
      { id: 'a', prerequisites: ['b'] },
      { id: 'b', prerequisites: ['a'] },
      { id: 'orphan', prerequisites: ['not-recorded'] },
    ],
  }, NOW)

  assert.equal(path.concepts.length, 3)
  assert.equal(path.steps.length, 0)
  assert.equal(path.summary.locked, 3)
  assert.deepEqual(path.concepts.find((concept) => concept.id === 'orphan').blockedBy, ['not-recorded'])
})

test('old success decays instead of fast-forwarding a concept forever', () => {
  const path = buildMasteryPath({
    concepts: [{
      id: 'limits',
      attempts: 5,
      correctCount: 5,
      lastAttemptAt: '2026-07-27T10:00:00Z',
    }],
  }, NOW)
  const limits = path.concepts[0]

  assert.equal(limits.mastery, 0.75)
  assert.equal(limits.mastered, false)
  assert.deepEqual(path.fastForwarded, [])
  assert.equal(path.steps[0].kind, 'review')
})

test('exam deadlines prioritize work and a higher exam goal raises the mastery threshold', () => {
  const path = buildMasteryPath({
    concepts: [
      { id: 'later', examDueDate: '2026-12-10' },
      { id: 'exam-soon', examGoal: 0.9, examDueDate: '2026-11-25', attempts: 5, correctCount: 5, lastAttemptAt: NOW.toISOString() },
    ],
  }, NOW)

  assert.equal(path.steps[0].conceptId, 'exam-soon')
  assert.equal(path.steps[0].examDueDate, '2026-11-25')
  assert.equal(path.steps[0].examGoal, 0.9)
  assert.equal(path.concepts.find((concept) => concept.id === 'exam-soon').mastered, false)
})

test('legacy card and note paths still produce review, teach and consolidate steps', () => {
  const path = buildPath({
    cards: [
      { id: 'a', tags: ['高数'], notePath: '数学/极限.md', srs: { due: '2026-11-20', lapses: 3, reps: 5 } },
      { id: 'b', tags: ['高数'], notePath: '数学/极限.md', srs: { due: '2026-11-30', lapses: 2, reps: 4 } },
    ],
    notes: [{ path: '化学/键.md', title: '化学键', mtime: '2026-11-23T00:00:00Z' }],
  }, NOW)

  assert.deepEqual(path.steps.slice(0, 3).map((step) => step.kind), ['review', 'teach', 'consolidate'])
  assert.equal(path.steps[0].action.payload.topic, '高数')
  assert.equal(path.steps[2].action.payload.generateFor, '化学/键.md')
  assert.equal(path.summary.due, 1)
  assert.ok(path.topics.every((topic) => topic.mastery >= 0 && topic.mastery <= 1))
})

test('mastery path actions launch an automatic session instead of only opening chat or cards', () => {
  const path = buildMasteryPath({ concepts: [
    { id: 'limits', name: '极限', subject: '高等数学', examName: '期末卷', examGoal: 0.9, examDueDate: '2026-12-01' },
  ] }, NOW)
  const action = path.steps[0].action

  assert.equal(action.view, 'mastery')
  assert.equal(action.payload.lessonSession, true)
  assert.equal(action.payload.conceptId, 'limits')
  assert.equal(path.steps[0].subject, '高等数学')
  assert.equal(path.steps[0].examName, '期末卷')
})

test('lesson context preserves subject and exam goals while scoping sources and prerequisite evidence', () => {
  assert.equal(typeof masteryLib.buildMasteryLessonContext, 'function', 'lesson context builder must exist')
  const mastery = normalizeMastery({ concepts: [
    { id: 'math-limits', name: '极限', subject: '数学', examName: '高数期末', examGoal: 0.9, examDueDate: '2026-12-01', prerequisites: ['math-basics'] },
    { id: 'math-basics', name: '函数', subject: '数学', prerequisites: [], examGoal: 0.8, attempts: 3, correctCount: 3, lastAttemptAt: NOW.toISOString() },
    { id: 'physics-limits', name: '极限', subject: '物理', examName: '物理模考' },
  ] }, NOW)
  const context = masteryLib.buildMasteryLessonContext(mastery, 'math-limits', {
    notes: [
      { path: '数学/极限.md', title: '极限', tags: ['数学'], content: '极限定义与例题' },
      { path: '物理/极限.md', title: '物理极限', tags: ['物理'], content: '另一学科的极限' },
    ],
    cards: [
      { id: 'math-card', front: '极限是什么', back: '逼近', tags: ['数学', '极限'], notePath: '数学/极限.md' },
      { id: 'physics-card', front: '临界极限', back: '强度', tags: ['物理'], notePath: '物理/极限.md' },
    ],
  }, NOW)

  assert.equal(context.concept.id, 'math-limits')
  assert.equal(context.concept.subject, '数学')
  assert.equal(context.concept.examGoal, 0.9)
  assert.equal(context.concept.examDueDate, '2026-12-01')
  assert.deepEqual(context.sources.map((source) => source.path), ['数学/极限.md'])
  assert.deepEqual(context.cards.map((card) => card.id), ['math-card'])
  assert.ok(context.prerequisites.every((item) => item.examGoal !== undefined))
  assert.throws(() => masteryLib.buildMasteryLessonContext(mastery, 'missing', {}, NOW), /概念/)
})
