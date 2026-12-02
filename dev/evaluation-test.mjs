import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EVAL_ACTIONS, buildCases, decideAction, evaluationDigest, judgeCalibration,
  runOfflineEvaluation, splitEvalSets, structureBaseline,
} from '../functions/evaluation.mjs'

const NOW = Date.parse('2026-12-02T10:00:00.000Z')

function event(index, { surface = 'quiz', itemKind = 'immediate', concept = 'limits', correct = true, chosen = 'quiz', at = NOW + index * 60000 } = {}) {
  return {
    id: `ev_${index}`,
    type: 'learning.observation',
    at: new Date(at).toISOString(),
    conceptId: `concept_${concept}`,
    payload: { correct, meta: { surface, itemKind, chosenAction: chosen, hintUsed: false, mastery: 0.5 } },
  }
}

/** 造一份「策略确实比平台原来的选择更好」的轨迹：
 *  平台原本选 explain 的案例大多答错，选 quiz 的案例大多答对。 */
function mixedTrace(count) {
  const events = []
  for (let index = 0; index < count; index += 1) {
    const useQuiz = index % 2 === 0
    events.push(event(index, {
      chosen: useQuiz ? 'explain' : 'quiz',
      correct: useQuiz ? false : true,
      concept: 'limits',
    }))
  }
  return events
}

test('事件流只认带概念与结果的观测记录，其它事件不进评测集', () => {
  const cases = buildCases([
    event(1),
    { id: 'x1', type: 'mindmap.saved', payload: {} },
    { id: 'x2', type: 'learning.observation', payload: { correct: true } },
    { id: 'x3', type: 'answer.graded', conceptId: 'c9', payload: { correct: false, meta: { surface: 'lesson', itemKind: 'transfer' } } },
  ])
  assert.equal(cases.length, 2)
  assert.equal(cases[1].itemKind, 'transfer')
  assert.equal(cases[1].surface, 'lesson')
})

test('留出 / OOD / 分布内三份划分互不重叠且确定', () => {
  const cases = buildCases(mixedTrace(20))
  const evidence = cases.slice(0, 6).map((item) => ({ id: item.id, signature: item.signature }))
  const split = splitEvalSets(cases, { proposalEvidence: evidence })
  // 留出按 id 判：提案真用过的那 6 条才算分布内
  assert.equal(split.inDist.length, 6)
  assert.equal(split.heldout.length, 14)
  // 本批案例分布签名一致，所以 OOD 为空是正确结果，不是漏切
  assert.equal(split.ood.length, 0)
  const again = splitEvalSets(cases, { proposalEvidence: evidence })
  assert.deepEqual(again.heldout.map((item) => item.id), split.heldout.map((item) => item.id))
})

test('畸形事件与空输入都不抛异常', () => {
  for (const input of [null, undefined, 'x', [], [null, {}, { type: 'learning.observation' }], { events: 'nope' }]) {
    const cases = buildCases(input)
    assert.ok(Array.isArray(cases))
    const report = runOfflineEvaluation({ cases, policy: {}, now: NOW })
    assert.equal(typeof report.insufficient, 'boolean')
  }
})

test('结构基线用平台原来的选择，覆盖度如实报出', () => {
  const cases = buildCases(mixedTrace(12))
  const baseline = structureBaseline(cases)
  assert.equal(baseline.labelOf(cases[0]), 'explain')
  assert.ok(baseline.coverage > 0.9)
  const noChosen = cases.map((item) => ({ ...item, chosen: '' }))
  assert.equal(structureBaseline(noChosen).coverage, 0)
})

test('策略动作是纯函数：同输入同输出，且高掌握度不再重复讲解', () => {
  const policy = { actionPrior: { quiz: 0.4, explain: 0.3 } }
  const first = decideAction({ ...buildCases(mixedTrace(2))[0], state: { mastery: 0.9, hintUsed: false } }, policy)
  assert.ok(EVAL_ACTIONS.includes(first))
  assert.equal(first, decideAction({ ...buildCases(mixedTrace(2))[0], state: { mastery: 0.9, hintUsed: false } }, policy))
  const weak = decideAction({ surface: 'quiz', itemKind: 'immediate', conceptBucket: 'limits', state: { mastery: 0.1, hintUsed: true }, correct: false }, policy)
  // 受助后仍答错且掌握度低：先补概念，而不是继续刷题
  assert.equal(weak, 'explain')
  const stuck = decideAction({ surface: 'quiz', itemKind: 'immediate', conceptBucket: 'limits', state: { mastery: 0.6, hintUsed: true }, correct: false }, policy)
  assert.equal(stuck, 'quiz')
})

test('离线评测真的算出相对结构基线的增益，而不是只看绝对分数', () => {
  const cases = buildCases(mixedTrace(40))
  // 平台原本：答错的选 explain、答对的选 quiz → 基线正确率约 0.5
  const baselineOnly = runOfflineEvaluation({ cases, policy: { actionPrior: { explain: 1, quiz: 0 } }, now: NOW })
  // 策略：偏向 quiz（在日志里对应答对的那批）
  const better = runOfflineEvaluation({ cases, policy: { actionPrior: { quiz: 1, explain: 0 } }, now: NOW })
  assert.ok(baselineOnly.gainVsStructure !== null)
  assert.ok(better.heldout.policy > better.heldout.baseline, `策略应赢过结构基线：${better.heldout.policy} vs ${better.heldout.baseline}`)
  assert.ok(better.gainVsStructure > 0)
  assert.equal(better.insufficient, false)
})

test('反事实覆盖不足时明确标 insufficient，不给发布依据', () => {
  const cases = buildCases(mixedTrace(6))
  const report = runOfflineEvaluation({ cases, policy: { actionPrior: { simulate: 1 } }, now: NOW })
  assert.equal(report.insufficient, true)
  assert.match(report.note, /覆盖不足|反事实/)
})

test('罕见转移单独统计，不被高频案例平均掉', () => {
  const events = [...mixedTrace(30)]
  for (let index = 0; index < 3; index += 1) {
    events.push(event(900 + index, { concept: `rare_${index}`, surface: 'lab', itemKind: 'delayed', chosen: 'retrieve', correct: true }))
  }
  const cases = buildCases(events)
  const split = splitEvalSets(cases, { proposalEvidence: [] })
  assert.ok(split.rare.size > 0)
  const report = runOfflineEvaluation({ cases, policy: { actionPrior: { retrieve: 1 } }, proposalEvidence: [], now: NOW })
  assert.ok(report.counts.cases > 30)
  assert.equal(typeof report.rareWeightedGain, 'number')
})

test('Judge 校准：一致率与 Brier 都过关才允许自动门槛', () => {
  const labels = Array.from({ length: 20 }, (_, index) => ({ verdict: index % 2 ? 'supported' : 'conflicted', score: index % 2 ? 0.9 : 0.2 }))
  const aligned = Array.from({ length: 20 }, (_, index) => ({ verdict: index % 2 ? 'supported' : 'conflicted', score: index % 2 ? 0.88 : 0.24 }))
  const good = judgeCalibration({ labels, judge: aligned })
  assert.equal(good.ok, true)
  assert.ok(good.agreement >= 0.8)
  assert.ok(good.brier <= 0.08)
  const noisy = Array.from({ length: 20 }, (_, index) => ({ verdict: index % 3 ? 'supported' : 'conflicted', score: 0.5 }))
  const bad = judgeCalibration({ labels, judge: noisy })
  assert.equal(bad.ok, false)
  assert.match(bad.reason, /只能人工判/)
  assert.equal(judgeCalibration({ labels: [], judge: [] }).ok, false)
  assert.equal(judgeCalibration({ labels, judge: [] }).ok, false)
})

test('裁判假阳性单独计数：把不利案例说成 supported 要能看见', () => {
  const labels = Array.from({ length: 10 }, () => ({ verdict: 'conflicted', score: 0.1 }))
  const judge = Array.from({ length: 10 }, () => ({ verdict: 'supported', score: 0.9 }))
  const result = judgeCalibration({ labels, judge })
  assert.equal(result.falsePositive, 10)
  assert.equal(result.ok, false)
})

test('巡检摘要只读关键字段', () => {
  const cases = buildCases(mixedTrace(40))
  const report = runOfflineEvaluation({ cases, policy: { actionPrior: { quiz: 1 } }, now: NOW })
  const digest = evaluationDigest(report)
  assert.equal(typeof digest.gainVsStructure, 'number')
  assert.equal(digest.cases, 40)
  assert.equal(typeof digest.insufficient, 'boolean')
  assert.equal(evaluationDigest(null).ok, false)
})

test('同一输入两次评测结果完全一致（可复现）', () => {
  const cases = buildCases(mixedTrace(24))
  const policy = { actionPrior: { quiz: 0.5, explain: 0.2, retrieve: 0.1 } }
  const a = runOfflineEvaluation({ cases, policy, now: NOW })
  const b = runOfflineEvaluation({ cases, policy, now: NOW })
  assert.deepEqual(a, b)
})
