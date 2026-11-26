import test from 'node:test'
import assert from 'node:assert/strict'
import { computeSignals } from '../functions/signals.mjs'
import { normalizePlan } from '../functions/plan.mjs'
import {
  DAILY_LIMIT,
  buildToday,
  candidates,
  normalizeCoach,
  recordIntervention,
  score,
  updateIntervention,
} from '../functions/coach.mjs'

const NOW = new Date(2026, 10, 24, 10, 30, 0) // 本地时间 2026-11-24 10:30
const isoAgo = (hours) => new Date(NOW.getTime() - hours * 60 * 60 * 1000).toISOString()

function richState() {
  const notes = [{
    path: '数学/导数.md',
    title: '导数',
    updatedAt: new Date(2026, 10, 18, 9, 0, 0).toISOString(), // 6 天前：既缺卡又构成停滞
  }]
  const cards = [
    {
      id: 'c1',
      notePath: '数学/极限.md',
      tags: ['极限'],
      srs: { due: new Date(2026, 10, 20, 8, 0, 0).toISOString(), lapses: 2, reps: 4 },
    },
    {
      id: 'c2',
      notePath: '数学/极限.md',
      tags: ['极限'],
      srs: { due: new Date(2026, 10, 21, 8, 0, 0).toISOString(), lapses: 2, reps: 3 },
    },
    {
      id: 'c3',
      notePath: '数学/积分.md',
      tags: ['积分'],
      srs: { due: new Date(2026, 10, 22, 8, 0, 0).toISOString(), lapses: 0, reps: 2 },
    },
  ]
  const plan = normalizePlan({
    assignments: [{ id: 'hw1', title: '线性代数作业', due: '2026-11-20', status: 'todo' }],
    mastery: {
      concepts: [{
        id: 'limits',
        name: '极限',
        attempts: 4,
        correctCount: 1,
        examGoal: 0.8,
        examDueDate: '2026-12-01',
      }],
    },
  })
  const signals = computeSignals({
    notes,
    cards,
    plan,
    mastery: plan.mastery,
    conversations: [],
    runs: [],
    memory: [],
    chats: [],
  })
  return {
    plan,
    cards,
    notes,
    mastery: plan.mastery,
    signals,
    twin: { concepts: { limits: { pKnown: 0.3 } } },
    coach: normalizeCoach(null),
  }
}

function minimalState() {
  const plan = normalizePlan({
    assignments: [{ id: 'hw1', title: '线性代数作业', due: '2026-11-20', status: 'todo' }],
  })
  return {
    plan,
    cards: [],
    notes: [],
    mastery: plan.mastery,
    signals: { flags: { daysSinceActivity: 0 } },
    coach: normalizeCoach(null),
  }
}

test('candidates unify due review, weak concept, note, overdue, idle and weekly review', () => {
  const state = richState()
  const list = candidates(state, NOW)
  const kinds = new Set(list.map((candidate) => candidate.kind))
  for (const kind of ['review', 'reteach', 'consolidate', 'deadline', 'resume', 'weekly-review']) {
    assert.ok(kinds.has(kind), `missing ${kind}: ${[...kinds].join(',')}`)
  }
  for (const candidate of list) {
    assert.equal(typeof candidate.id, 'string')
    assert.ok(candidate.id.length > 0)
    assert.equal(typeof candidate.title, 'string')
    assert.ok(candidate.title.length > 0)
    assert.equal(typeof candidate.why, 'string')
    assert.ok(candidate.why.length > 0)
    assert.equal(typeof candidate.target, 'string')
    assert.ok(candidate.target.length > 0)
    assert.equal(typeof candidate.payload, 'object')
    assert.ok(candidate.payload !== null)
    assert.ok(candidate.expectedGain >= 0 && candidate.expectedGain <= 1)
    assert.ok(candidate.urgency >= 0 && candidate.urgency <= 1)
  }
  const due = list.find((candidate) => candidate.kind === 'review')
  assert.equal(due.target, 'cards:due')
  assert.equal(due.payload.review, true)
  const deadline = list.find((candidate) => candidate.kind === 'deadline')
  assert.equal(deadline.target, 'assignment:hw1')
  assert.match(deadline.title, /逾期 4 天/)
})

test('score is explainable and equals gain × urgency × confidence − cost', () => {
  const state = richState()
  const candidate = candidates(state, NOW).find((item) => item.kind === 'review')
  const result = score(candidate, state)
  const raw = Math.round((candidate.expectedGain * candidate.urgency * 0.95 - 0.16) * 10000) / 10000
  const expected = Math.round(raw * 10000) / 10000
  assert.equal(result.score, expected)
  assert.deepEqual(Object.keys(result.parts).sort(), ['confidence', 'cost', 'gain', 'penalty', 'raw', 'urgency'])
  assert.equal(result.parts.gain, candidate.expectedGain)
  assert.equal(result.parts.urgency, candidate.urgency)
  assert.equal(result.parts.confidence, 0.95)
  assert.equal(result.parts.penalty, 1)
  assert.ok(result.reasons.length >= 5)
  assert.match(result.reasons.join('\n'), /得分 =/)
  assert.match(result.reasons.join('\n'), /打扰成本/)

  const weak = candidates(state, NOW).find((item) => item.kind === 'reteach')
  const bare = score(weak, state)
  const evidenced = score(weak, { ...state, twin: { concepts: { limits: { evidence: 6 } } } })
  assert.ok(evidenced.parts.confidence > bare.parts.confidence)
  assert.ok(evidenced.reasons.some((reason) => reason.includes('6 次作答')))
})

test('daily budget limits coach to two proactive suggestions', () => {
  const state = richState()
  const today = buildToday(state, NOW)
  assert.equal(today.quiet, false)
  assert.ok(today.primary)
  assert.ok(today.primary.score >= (today.alternatives[0]?.score ?? -Infinity))
  assert.equal(today.alternatives.length, 1)
  assert.notEqual(today.alternatives[0].id, today.primary.id)
  assert.equal(today.budget.used, 0)
  assert.equal(today.budget.limit, DAILY_LIMIT)

  let doc = normalizeCoach(null)
  const ids = []
  for (const action of [today.primary, ...today.alternatives]) {
    const recorded = recordIntervention(doc, {
      actionId: action.id,
      kind: action.kind,
      title: action.title,
      target: action.target,
      status: 'shown',
      score: action.score,
      expectedGain: action.expectedGain,
      urgency: action.urgency,
      payload: action.payload,
    }, NOW)
    doc = recorded.doc
    ids.push(recorded.intervention.id)
  }
  assert.equal(doc.interventions.length, 2)
  // 展示本身不消耗预算；用户真正回应后才计入。
  assert.equal(buildToday({ ...state, coach: doc }, NOW).budget.used, 0)
  doc = updateIntervention(doc, ids[0], { status: 'accepted' }, NOW).doc
  doc = updateIntervention(doc, ids[1], { status: 'dismissed', reason: 'later' }, NOW).doc

  const next = buildToday({ ...state, coach: doc }, NOW)
  assert.equal(next.budget.used, 2)
  assert.equal(next.primary, null)
  assert.equal(next.alternatives.length, 0)
})

test('same target is cooled down for 24 hours', () => {
  const state = minimalState()
  const first = buildToday(state, NOW)
  assert.equal(first.primary.kind, 'deadline')
  assert.equal(first.primary.target, 'assignment:hw1')

  const cooled = {
    ...state,
    coach: normalizeCoach({ lastShownAt: { 'assignment:hw1': isoAgo(1) } }),
  }
  assert.equal(buildToday(cooled, NOW).primary, null)

  const expired = {
    ...state,
    coach: normalizeCoach({ lastShownAt: { 'assignment:hw1': isoAgo(25) } }),
  }
  assert.equal(buildToday(expired, NOW).primary.kind, 'deadline')
})

test('two dismissals downweight a target without hiding the formula', () => {
  const state = richState()
  const candidate = candidates(state, NOW).find((item) => item.kind === 'review')
  const fresh = score(candidate, state)
  const coach = normalizeCoach({ dismissCounts: { [candidate.target]: 2 } })
  const ignored = score(candidate, { ...state, coach })
  assert.ok(ignored.score < fresh.score)
  assert.ok(Math.abs(ignored.parts.penalty - 0.36) < 1e-9) // 0.6²
  assert.ok(ignored.reasons.some((reason) => reason.includes('忽略 2 次')))
  assert.match(ignored.reasons.at(-1), /0\.36/)
})

test('quiet hours 23:00–07:00 suppress proactive suggestions', () => {
  const state = minimalState()
  const late = buildToday(state, new Date(2026, 10, 24, 23, 30))
  assert.equal(late.quiet, true)
  assert.equal(late.primary, null)
  assert.equal(late.alternatives.length, 0)
  assert.equal(late.budget.used, 0)

  const early = buildToday(state, new Date(2026, 10, 24, 6, 45))
  assert.equal(early.quiet, true)
  assert.equal(early.primary, null)

  const morning = buildToday(state, new Date(2026, 10, 24, 7, 0))
  assert.equal(morning.quiet, false)
  assert.equal(morning.primary.kind, 'deadline')
})

test('coach ledger normalizes old data, caps at 500 and updates dismissals once', () => {
  assert.deepEqual(normalizeCoach(null), {
    version: 1,
    interventions: [],
    lastShownAt: {},
    dismissCounts: {},
    updatedAt: '',
  })
  assert.deepEqual(normalizeCoach([]), normalizeCoach(null))

  const capped = normalizeCoach({
    interventions: Array.from({ length: 505 }, (_, index) => ({
      actionId: `a${index}`,
      target: `t${index}`,
      status: 'shown',
      at: new Date(NOW.getTime() + index * 1000).toISOString(),
    })),
  })
  assert.equal(capped.interventions.length, 500)
  assert.equal(capped.interventions[0].actionId, 'a5')

  const shown = recordIntervention(normalizeCoach(null), {
    actionId: 'coach-review-due',
    kind: 'review',
    target: 'cards:due',
    status: 'shown',
  }, NOW)
  assert.equal(shown.event.type, 'signal.raised')
  const dismissed = updateIntervention(shown.doc, shown.intervention.id, {
    status: 'dismissed',
    reason: '今天先不了',
  }, new Date(NOW.getTime() + 60 * 1000))
  assert.equal(dismissed.updated, true)
  assert.equal(dismissed.intervention.status, 'dismissed')
  assert.equal(dismissed.intervention.reason, '今天先不了')
  assert.equal(dismissed.doc.dismissCounts['cards:due'], 1)
  assert.equal(dismissed.event.type, 'intervention.dismissed')
  assert.equal(dismissed.doc.interventions.length, 1)

  const repeated = updateIntervention(dismissed.doc, shown.intervention.id, { status: 'dismissed' }, NOW)
  assert.equal(repeated.doc.dismissCounts['cards:due'], 1)

  const accepted = recordIntervention(normalizeCoach(null), {
    actionId: 'coach-review-weekly',
    kind: 'weekly-review',
    target: 'review:weekly',
    status: 'accepted',
  }, NOW)
  assert.equal(accepted.event.type, 'signal.acted')
})