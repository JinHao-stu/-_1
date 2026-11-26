import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BKT_DEFAULTS, bktDecay, bktObserve, calibrationOf, deriveTwinFromLegacy, emptyTwin,
  normalizeTwin, patchTwin, publicTwin, reduceTwin,
} from '../functions/twin.mjs'

const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString()
const answer = (seq, conceptId, correct, extra = {}) => ({ seq, at: at(seq), type: 'answer.graded', actor: 'user', conceptId, payload: { correct, ...extra } })

test('BKT update matches the closed form', () => {
  assert.equal(bktObserve(0.5, true), 0.8857)
  assert.equal(bktObserve(0.5, false), 0.2842)
  assert.equal(bktObserve(BKT_DEFAULTS.pL0, true), 0.6114)
})

test('decay pulls mastery back toward the baseline with a 120-day half-life', () => {
  const start = '2026-01-01T00:00:00.000Z'
  const later = new Date(Date.parse(start) + 120 * 24 * 60 * 60 * 1000)
  assert.equal(bktDecay(1, start, later), 0.575)
  assert.equal(bktDecay(0.8, start, new Date(start)), 0.8)
})

test('reduceTwin updates mastery, misconceptions and calibration', () => {
  const events = [
    answer(1, 'concept_bayes', true, { confidence: 0.75 }),
    answer(2, 'concept_bayes', false, { kTag: 'K3', confidence: 0.5 }),
  ]
  const { twin, applied } = reduceTwin(emptyTwin(), events)
  assert.equal(applied, 2)
  const concept = twin.concepts.concept_bayes
  assert.equal(concept.evidence, 2)
  assert.equal(concept.misconceptions.K3, 1)
  assert.equal(twin.misconceptions.K3.count, 1)
  assert.deepEqual(twin.misconceptions.K3.conceptIds, ['concept_bayes'])
  assert.equal(twin.calibration.samples.length, 2)
  assert.equal(twin.reducedThroughSeq, 2)
})

test('reduceTwin is idempotent for already-reduced events', () => {
  const first = reduceTwin(emptyTwin(), [answer(1, 'c1', true)]).twin
  const second = reduceTwin(first, [answer(1, 'c1', true), answer(2, 'c1', true)])
  assert.equal(second.applied, 1)
  assert.equal(second.twin.concepts.c1.evidence, 2)
})

test('card self-review updates practice time but not BKT', () => {
  const { twin } = reduceTwin(emptyTwin(), [{ seq: 1, at: at(1), type: 'card.reviewed', actor: 'user', conceptId: 'c1', payload: { grade: 3 } }])
  assert.equal(twin.concepts.c1.selfReviews, 1)
  assert.equal(twin.concepts.c1.evidence, 0)
  assert.equal(twin.concepts.c1.pKnown, BKT_DEFAULTS.pL0)
})

test('calibration stays insufficient until 20 samples', () => {
  const events = Array.from({ length: 5 }, (_, i) => answer(i + 1, 'c1', true, { confidence: 0.9 }))
  const { twin } = reduceTwin(emptyTwin(), events)
  assert.equal(calibrationOf(twin).status, 'insufficient')
  const many = Array.from({ length: 20 }, (_, i) => answer(i + 1, 'c1', i % 2 === 0, { confidence: 0.8 }))
  const full = reduceTwin(emptyTwin(), many).twin
  const summary = calibrationOf(full)
  assert.equal(summary.status, 'ok')
  assert.equal(summary.n, 20)
  assert.equal(summary.accuracy, 0.5)
  assert.ok(summary.brier > 0)
})

test('publicTwin decays read values without changing storage', () => {
  const stored = normalizeTwin({ concepts: { c1: { pKnown: 0.9, lastAt: '2026-01-01T00:00:00.000Z', evidence: 3 } } })
  const later = new Date('2026-05-01T00:00:00.000Z')
  const shown = publicTwin(stored, { now: later })
  assert.ok(shown.concepts.c1.pKnown < 0.9)
  assert.equal(stored.concepts.c1.pKnown, 0.9)
})

test('legacy mastery backfills concepts and preferences', () => {
  const twin = deriveTwinFromLegacy({
    mastery: { concepts: [{ id: 'limits', attempts: 4, correctCount: 3, lastAttemptAt: at(1) }] },
    config: { prefs: { pace: 'fast', explainStyle: 'visual' } },
  })
  assert.equal(twin.concepts.limits.evidence, 4)
  assert.ok(twin.concepts.limits.pKnown > 0.5)
  assert.equal(twin.preferences.pace, 'fast')
  assert.equal(twin.preferences.depth, 'visual')
})

test('legacy backfill does not double count events already included in mastery', () => {
  const twin = deriveTwinFromLegacy({
    mastery: { concepts: [{ id: 'limits', attempts: 2, correctCount: 1 }] },
    reducedThroughSeq: 5,
  })
  assert.equal(twin.reducedThroughSeq, 5)
  const { applied } = reduceTwin(twin, [answer(5, 'limits', true)])
  assert.equal(applied, 0)
  assert.equal(twin.concepts.limits.evidence, 2)
})

test('patchTwin only touches goals, preferences and misconception dismissal', () => {
  const base = reduceTwin(emptyTwin(), [answer(1, 'c1', false, { kTag: 'K2' })]).twin
  const patched = patchTwin(base, { goals: { examGoal: 0.9 }, preferences: { pace: 'slow' }, dismissMisconception: 'K2' })
  assert.equal(patched.goals.examGoal, 0.9)
  assert.equal(patched.preferences.pace, 'slow')
  assert.equal(patched.misconceptions.K2.count, 0)
  assert.deepEqual(patched.concepts.c1.dismissed, ['K2'])
  assert.equal(patched.concepts.c1.evidence, 1)
})