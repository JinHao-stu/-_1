import test from 'node:test'
import assert from 'node:assert/strict'
import { computeSignals, buildImprovementProposals } from '../functions/signals.mjs'
import { createExperience } from '../functions/experiences.mjs'
import { normalizeSignals } from '../app/src/lib/runtime-data.js'

globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' } }
const { buildSystem, searchExperiences } = await import('../app/src/lib/ai.js')

const at = '2026-11-24T08:00:00.000Z'
const baseState = () => ({
  notes: [], cards: [], plan: { courses: [], assignments: [], todos: [] },
  mastery: { concepts: [] }, conversations: [], chats: [], memory: [], runs: [],
})

test('repeated provider failures become one evidence-backed runtime improvement proposal', () => {
  const failed = (id) => ({
    id,
    status: 'failed',
    at,
    question: 'PRIVATE-QUESTION-CONTENT',
    steps: [{ type: 'error', message: 'HTTP 429 rate limit; Authorization: Bearer PRIVATE-TOKEN' }],
  })
  const result = computeSignals({
    ...baseState(),
    runs: [failed('run-3'), failed('run-2'), failed('run-1'), { id: 'run-ok', status: 'completed', at }],
  }, new Date(at))

  assert.equal(result.improvements.length, 1)
  const proposal = result.improvements[0]
  assert.equal(proposal.id, 'improvement-runtime-rate-limit')
  assert.equal(proposal.kind, 'runtime')
  assert.match(proposal.title, /429/)
  assert.equal(proposal.evidence.length, 3)
  assert.deepEqual(proposal.evidence.map((item) => item.runId).sort(), ['run-1', 'run-2', 'run-3'])
  assert.ok(proposal.evidence.every((item) => item.type === 'failed-run' && item.category === 'rate-limit'))
  assert.equal(proposal.experience.domain, '运行可靠性')
  assert.match(proposal.experience.trigger, /429/)
  assert.match(proposal.experience.solution, /退避/)
  assert.match(proposal.experience.solution, /不.*自动.*重试/)
  assert.doesNotMatch(JSON.stringify(proposal), /PRIVATE-QUESTION-CONTENT|PRIVATE-TOKEN/)
})

test('weak concepts with enough attempts become targeted review proposals with prerequisite evidence', () => {
  const result = computeSignals({
    ...baseState(),
    mastery: {
      concepts: [{
        id: 'limits',
        name: '极限',
        prerequisites: ['functions'],
        attempts: 3,
        correctCount: 1,
        examGoal: 0.8,
        history: [
          { at, correct: true },
          { at, correct: false },
          { at, correct: false },
        ],
      }],
    },
  }, new Date(at))

  assert.equal(result.improvements.length, 1)
  const proposal = result.improvements[0]
  assert.equal(proposal.id, 'improvement-mastery-limits')
  assert.equal(proposal.kind, 'mastery')
  assert.equal(proposal.evidence[0].type, 'concept-mastery')
  assert.equal(proposal.evidence[0].conceptId, 'limits')
  assert.equal(proposal.evidence[0].attempts, 3)
  assert.equal(proposal.evidence[0].correctCount, 1)
  assert.ok(proposal.evidence[0].mastery < 0.6)
  assert.deepEqual(proposal.evidence[0].prerequisites, ['functions'])
  assert.match(proposal.experience.solution, /前置/)
  assert.match(proposal.experience.solution, /最小例子/)
  assert.match(proposal.experience.solution, /迁移题/)
  assert.equal(proposal.experience.status, 'candidate')
})

test('insufficient or healthy observations do not generate improvement proposals', () => {
  const weakConcept = {
    id: 'limits', name: '极限', attempts: 2, correctCount: 0,
    history: [{ at, correct: false }, { at, correct: false }],
  }
  assert.deepEqual(computeSignals(baseState(), new Date(at)).improvements, [])
  assert.deepEqual(computeSignals({
    ...baseState(),
    mastery: { concepts: [weakConcept] },
    runs: [
      { id: 'r1', status: 'failed', at, steps: [{ type: 'error', message: 'timeout' }] },
      { id: 'r2', status: 'failed', at, steps: [{ type: 'error', message: 'timeout' }] },
    ],
  }, new Date(at)).improvements, [])
})

test('proposal output is stable, capped, bounded, and accepted by the experience store', () => {
  const concepts = ['f', 'e', 'd', 'c', 'b', 'a'].map((id) => ({
    id, name: `概念 ${id}`, attempts: 3, correctCount: 0,
    history: [{ at, correct: false }, { at, correct: false }, { at, correct: false }],
  }))
  const state = { ...baseState(), mastery: { concepts } }
  const first = buildImprovementProposals(state, new Date(at))
  const second = buildImprovementProposals({ ...state, mastery: { concepts: [...concepts].reverse() } }, new Date(at))
  assert.equal(first.length, 3)
  assert.deepEqual(first.map((item) => item.id), second.map((item) => item.id))
  assert.equal(new Set(first.map((item) => item.id)).size, 3)
  assert.ok(JSON.stringify(first).length < 20000)
  for (const proposal of first) {
    assert.equal(proposal.humanApprovalRequired, true)
    const card = createExperience({ cards: [] }, proposal.experience)
    assert.ok(card.id)
    assert.equal(card.status, 'candidate')
    assert.equal(card.title, proposal.experience.title)
    assert.equal(card.solution, proposal.experience.solution)
  }
})

test('durable dismissals suppress only their matching proposal across refreshes', () => {
  const runs = ['r1', 'r2', 'r3'].map((id) => ({
    id, status: 'failed', at, steps: [{ type: 'error', message: '429 rate limit' }],
  }))
  const state = { ...baseState(), runs }
  const before = computeSignals(state, new Date(at))
  assert.deepEqual(before.improvements.map((item) => item.id), ['improvement-runtime-rate-limit'])

  const after = computeSignals({
    ...state,
    runs: [
      {
        id: 'dismissal-1', kind: 'rsi-improvement', status: 'dismissed', at,
        improvementId: 'improvement-runtime-rate-limit',
      },
      ...runs,
    ],
  }, new Date(at))
  assert.deepEqual(after.improvements, [])
  assert.deepEqual(computeSignals({
    ...state,
    runs: [{
      id: 'dismissal-2', kind: 'rsi-improvement', status: 'dismissed', at,
      improvementId: 'improvement-mastery-other',
    }, ...runs],
  }, new Date(at)).improvements.map((item) => item.id), ['improvement-runtime-rate-limit'])
})

test('signal normalization keeps usable improvement payloads while enforcing UI-safe types and bounds', () => {
  const [proposal] = buildImprovementProposals({
    ...baseState(),
    runs: ['r1', 'r2', 'r3'].map((id) => ({
      id, status: 'failed', at, steps: [{ type: 'error', message: '429 rate limit' }],
    })),
  }, new Date(at))
  const valid = normalizeSignals({ improvements: [proposal] })
  assert.equal(valid.improvements[0].experience.solution, proposal.experience.solution)
  assert.deepEqual(
    valid.improvements[0].evidence.map(({ type, runId, category, at }) => ({ type, runId, category, at })),
    proposal.evidence.map(({ type, runId, category, at }) => ({ type, runId, category, at })),
  )

  const normalized = normalizeSignals({
    improvements: [{
      ...proposal,
      title: { unsafe: true },
      reason: 'x'.repeat(5000),
      unexpected: 'must not cross the UI boundary',
      evidence: [{ ...proposal.evidence[0], at: {}, prerequisites: ['ok', 7] }],
      experience: { ...proposal.experience, solution: 42, unexpected: 'discard' },
    }],
  })
  const item = normalized.improvements[0]
  assert.equal(item.title, '')
  assert.ok(item.reason.length <= 1000)
  assert.equal(item.unexpected, undefined)
  assert.equal(item.evidence[0].at, '')
  assert.deepEqual(item.evidence[0].prerequisites, ['ok'])
  assert.equal(item.experience.solution, '')
  assert.equal(item.experience.unexpected, undefined)
})

test('an approved runtime proposal is retrieved and inserted into later AI instructions', () => {
  const [proposal] = buildImprovementProposals({
    ...baseState(),
    runs: ['r1', 'r2', 'r3'].map((id) => ({
      id, status: 'failed', at, steps: [{ type: 'error', message: '429 rate limit' }],
    })),
  }, new Date(at))
  const card = createExperience({ cards: [] }, proposal.experience)
  const query = '模型调用返回 429 限流，应该怎么办？'
  const selected = searchExperiences([card], query)
  assert.equal(selected.length, 1)
  const system = buildSystem({ experiences: selected, query })
  assert.match(system, /模型调用反复触发 429 限流/)
  assert.match(system, /先检查额度与并发，再指数退避/)
  assert.match(system, /已经产生外部副作用的操作必须先核对执行结果/)
})
