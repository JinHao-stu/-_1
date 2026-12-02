import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EDITABLE_SURFACES, PROTECTED_CORE, appendLineage, attributeFailures, canaryPlan, editBudget,
  evaluateCandidate, evolutionDigest, normalizeEvolution, proposeEdits, screenCandidate, sunsetVerdict,
} from '../functions/evolution.mjs'

const traces = [
  { runId: 'r1', reason: 'retrieval_miss', signature: '检索没命中', candidateSurfaces: ['retrieval_params', 'tool_description'] },
  { runId: 'r2', reason: 'retrieval_miss', signature: '检索没命中', candidateSurfaces: ['retrieval_params'] },
  { runId: 'r3', reason: 'retrieval_miss', signature: '检索没命中', candidateSurfaces: ['retrieval_params'] },
  { runId: 'r4', reason: 'tool_failure', signature: '工具超时', candidateSurfaces: ['tool_description'] },
  { runId: 'r5', reason: 'unknown_weird', signature: '说不清', candidateSurfaces: ['verifier'] },
]

test('失败归因分层，置信度不足就转人工而不是硬编提案', () => {
  const { clusters, humanQueue } = attributeFailures(traces)
  assert.ok(clusters.some((cluster) => cluster.layer === 'retrieval'))
  assert.equal(clusters[0].count, 3)
  assert.ok(humanQueue.every((cluster) => cluster.confidence < 0.5))
  assert.ok(clusters.every((cluster) => cluster.needsHumanLabeling === (cluster.confidence < 0.5)))
})

test('编辑预算随轮次退火：越改越保守，不是一次改十处', () => {
  assert.equal(editBudget(1), 4)
  assert.equal(editBudget(2), 2)
  assert.equal(editBudget(4), 1)
  assert.equal(editBudget(99), 1)
  assert.equal(editBudget('nonsense'), 4)
})

test('提案只允许外围面，且需要人批；低置信簇不出提案', () => {
  const { clusters } = attributeFailures(traces)
  const { candidates } = proposeEdits({ clusters, round: 1 })
  assert.ok(candidates.length >= 1)
  for (const candidate of candidates) {
    assert.equal(candidate.humanApprovalRequired, true)
    assert.ok(candidate.edits.length <= candidate.budget)
    assert.ok(candidate.edits.every((edit) => EDITABLE_SURFACES.includes(edit.surface)))
  }
  const withSignals = proposeEdits({ clusters, proposals: [{ id: 'imp-1', kind: 'runtime', title: '重试策略', evidence: [{ runId: 'x' }], experience: { solution: '写操作超时先核对再重试' } }], round: 1 })
  assert.ok(withSignals.candidates.some((candidate) => candidate.id.includes('imp-1')), '既有改进提案要并入同一谱系')
})

test('触碰受保护核心的候选直接拒绝', () => {
  const candidate = { id: 'c1', edits: [{ surface: 'retrieval_params', change: '调 k' }] }
  assert.equal(screenCandidate(candidate, { requestedSurfaces: ['retrieval_params'] }).ok, true)
  const blocked = screenCandidate(candidate, { requestedSurfaces: ['verifier', 'eval_set'] })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'protected_core')
  assert.deepEqual(blocked.protectedTouched, ['verifier', 'eval_set'])
  const illegal = screenCandidate({ id: 'c2', edits: [{ surface: 'model_weights', change: '微调' }] }, {})
  assert.equal(illegal.reason, 'surface_not_editable')
  assert.ok(PROTECTED_CORE.includes('gate_protected_core'), '四道硬门本身也在受保护核心里')
})

test('评测门槛同时看分布内、OOD、成本与相对结构基线', () => {
  const candidate = { id: 'c1', edits: [{ surface: 'retrieval_params', change: '调 k' }] }
  const insufficient = evaluateCandidate({ candidate, heldout: {}, ood: {}, baseline: {} })
  assert.equal(insufficient.verdict, 'insufficient_data')

  const overfit = evaluateCandidate({
    candidate,
    heldout: { score: 0.82 },
    ood: { score: 0.61 },
    baseline: { score: 0.7, heldoutScore: 0.72 },
    cost: { ratio: 1.1 },
  })
  assert.equal(overfit.verdict, 'hold')
  assert.ok(overfit.reasons.some((reason) => /OOD 掉分/.test(reason)))

  const fitsPlatform = evaluateCandidate({
    candidate,
    heldout: { score: 0.8 },
    ood: { score: 0.78 },
    baseline: { score: 0.8, heldoutScore: 0.8 },
    cost: { ratio: 1.0 },
  })
  assert.equal(fitsPlatform.verdict, 'hold')
  assert.ok(fitsPlatform.reasons.some((reason) => /结构基线/.test(reason)))

  const good = evaluateCandidate({
    candidate,
    heldout: { score: 0.85 },
    ood: { score: 0.82 },
    baseline: { score: 0.7, heldoutScore: 0.72 },
    cost: { ratio: 1.2 },
    oodRare: 1,
  })
  assert.equal(good.verdict, 'pass')
  assert.equal(good.metrics.gainVsStructure, 0.13)

  const expensive = evaluateCandidate({
    candidate,
    heldout: { score: 0.9 },
    ood: { score: 0.89 },
    baseline: { score: 0.7, heldoutScore: 0.72 },
    cost: { ratio: 2.4 },
  })
  assert.equal(expensive.verdict, 'hold')
  assert.ok(expensive.reasons.some((reason) => /成本比/.test(reason)))
})

test('金丝雀分档推进，回滚只回文本与参数', () => {
  const plan = canaryPlan({ id: 'c1' })
  assert.deepEqual(plan.stages.map((stage) => stage.name), ['shadow', 'canary-1', 'canary-10', 'full'])
  assert.equal(plan.humanApprovalRequired, true)
  assert.match(plan.note, /事实层与账本不回退/)
})

test('日落测试要两轮独立评测一致才允许拆硬规则', () => {
  const oneRound = sunsetVerdict({ rule: '必选模态 checklist', rounds: [{ withRuleScore: 0.7, withoutRuleScore: 0.7, evalSet: 'A' }] })
  assert.equal(oneRound.removable, false)
  const sameSet = sunsetVerdict({
    rule: '必选模态 checklist',
    rounds: [
      { withRuleScore: 0.7, withoutRuleScore: 0.7, evalSet: 'A' },
      { withRuleScore: 0.7, withoutRuleScore: 0.71, evalSet: 'A' },
    ],
  })
  assert.equal(sameSet.removable, false)
  assert.match(sameSet.reason, /不同的评测集/)
  const agreed = sunsetVerdict({
    rule: '必选模态 checklist',
    rounds: [
      { withRuleScore: 0.7, withoutRuleScore: 0.71, evalSet: 'A' },
      { withRuleScore: 0.68, withoutRuleScore: 0.69, evalSet: 'B' },
    ],
  })
  assert.equal(agreed.removable, true)
  assert.equal(agreed.downgradedTo, 'advisory')
  const hurt = sunsetVerdict({
    rule: '披露账本',
    rounds: [
      { withRuleScore: 0.8, withoutRuleScore: 0.5, evalSet: 'A' },
      { withRuleScore: 0.79, withoutRuleScore: 0.52, evalSet: 'B' },
    ],
  })
  assert.equal(hurt.removable, false)
})

test('谱系与摘要：父版本串起来，畸形输入与旧数据都不炸', () => {
  let state = normalizeEvolution(null)
  assert.equal(state.lineage.length, 0)
  state = appendLineage(state, { id: 'v1', verdict: 'proposed', surfaces: ['retrieval_params', 'model_weights'] })
  state = appendLineage(state, { id: 'v2', verdict: 'released', surfaces: ['skill_markdown'] })
  state = appendLineage(state, { id: 'v3', verdict: 'rolled_back', surfaces: ['action_prior'] })
  const lineage = normalizeEvolution(state).lineage
  assert.equal(lineage.length, 3)
  assert.equal(lineage[1].parent, 'v1')
  assert.deepEqual(lineage[0].surfaces, ['retrieval_params'], '不可编辑面不进谱系')
  const digest = evolutionDigest(state)
  assert.equal(digest.released, 1)
  assert.equal(digest.rolledBack, 1)
  assert.equal(digest.variants, 3)
  assert.equal(digest.budget, 4)
  assert.equal(evolutionDigest({ round: 3 }).budget, 2)
})
