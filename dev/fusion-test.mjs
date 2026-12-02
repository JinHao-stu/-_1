// fusion.mjs 契约测试：零依赖、零网络、确定性。node dev/fusion-test.mjs 全绿为准。
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ARGUMENT_VERDICTS,
  FUSION_LIMITS,
  TEACHBACK_LEVELS,
  evidenceTierForLearners,
  gapToQuestion,
  judgeArgument,
  normalizeFusionState,
  researchSidequest,
  teachBackFromResearch,
} from '../functions/fusion.mjs'
import { validateSpec } from '../functions/supervisor.mjs'

const SIDEQUEST_ARGS = {
  concept: '中心极限定理',
  claim: '样本量只要超过30，均值就服从正态分布',
  learnerLevel: 'beginner',
  budget: 'standard',
}

const fullSubmission = (task) => ({
  argument: '该结论把经验法则当成了定理：n>30 在重尾分布或强偏态下均值收敛很慢，教材里的适用前提还包括独立同分布与有限方差。我查了 Crossref 书目与 OpenAlex 摘要，一处摘要提到偏态指数分布下 n=30 的均值分布仍明显右偏，因此这条结论的论证链缺了分布形态这个前提。没查到的：原始模拟的具体参数；结论仍不确定的：偏度多大时 30 不够。',
  acceptance_ref: task.acceptance.slice(),
  evidence_ids: ['https://doi.org/10.1000/clt-faq', 'https://openalex.org/W123'],
  gaps: ['没读到全文模拟细节'],
  self_check: true,
})

// ---------------------------------------------------------------------------
// researchSidequest
// ---------------------------------------------------------------------------

test('sidequest 生成的 spec 必须带验收项，并能通过 supervisor 的规格校验', () => {
  const result = researchSidequest(SIDEQUEST_ARGS)
  assert.equal(result.ok, true)
  assert.ok(result.task.acceptance.length >= 2, '至少两条验收项')
  assert.equal(result.deliverable, 'argument', '学生交的是论证不是答案')
  const recheck = validateSpec({ tasks: [result.task] })
  assert.equal(recheck.ok, true)
  assert.equal(result.judgeContract.maxAutoVerdict, 'argument_complete', '自动判定上限永远是论证完整')
  assert.match(result.studentPrompt, /不会替你宣布/)
})

test('低年资学生的证据分级上限：L1/L2，禁止裸读全文', () => {
  const beginner = researchSidequest({ ...SIDEQUEST_ARGS, learnerLevel: 'beginner' })
  assert.equal(beginner.evidence.ceiling, 'L2')
  assert.ok(beginner.task.boundaries.some((b) => /不要直接通读原始文献全文/.test(b)))
  const advanced = researchSidequest({ ...SIDEQUEST_ARGS, learnerLevel: 'advanced' })
  assert.equal(advanced.evidence.ceiling, 'L3')
})

test('sidequest 缺概念或缺结论时返回 ok:false 而不是抛异常', () => {
  assert.equal(researchSidequest({ concept: '', claim: 'x' }).ok, false)
  assert.equal(researchSidequest({ concept: 'x', claim: '' }).ok, false)
  assert.equal(researchSidequest(undefined).ok, false)
})

// ---------------------------------------------------------------------------
// judgeArgument
// ---------------------------------------------------------------------------

test('judgeArgument 全验收项覆盖时判论证完整，且绝不出现「科学正确」结论', () => {
  const task = researchSidequest(SIDEQUEST_ARGS).task
  const judged = judgeArgument({ task, submission: fullSubmission(task) })
  assert.equal(judged.verdict, 'argument_complete')
  assert.equal(judged.requiresHumanReview, false)
  assert.ok(!ARGUMENT_VERDICTS.includes('scientifically_correct'))
  assert.ok(judged.items.every((item) => item.covered))
  assert.match(judged.note, /不说明结论科学正确/)
})

test('judgeArgument 缺验收项覆盖即判未完成', () => {
  const task = researchSidequest(SIDEQUEST_ARGS).task
  const partial = judgeArgument({
    task,
    submission: { argument: '只写了复述前提这一段。', acceptance_ref: [task.acceptance[0]], evidence_ids: ['https://doi.org/10.1/x'], self_check: true },
  })
  assert.equal(partial.verdict, 'incomplete')
  assert.ok(partial.missingAcceptance.length > 0)
  assert.ok(partial.issues.includes('acceptance_unmet'))
})

test('judgeArgument 在高风险主题（医药/法律）要求人工复核', () => {
  const med = researchSidequest({ concept: '退烧药剂量', claim: '儿童按体重加倍剂量退烧药见效更快更安全' })
  const task = { ...med.task, risk: med.risk }
  const judged = judgeArgument({ task, submission: fullSubmission(med.task) })
  assert.equal(judged.requiresHumanReview, true)
  assert.equal(judged.verdict, 'needs_human_review')
  assert.ok(judged.reviewReasons.some((r) => /高风险/.test(r)))

  const legal = judgeArgument({
    task: { id: 't9', goal: '违约金条款是否一律有效', acceptance: ['列出适用前提', '给出可回溯来源', '指出论证漏洞', '写明不确定处'], risk: { domains: ['legal'] } },
    submission: { argument: '违约金过高可请求调整，来源两条，另有一则判决持相反口径，争议仍在。', acceptance_ref: ['列出适用前提', '给出可回溯来源', '指出论证漏洞', '写明不确定处'], evidence_ids: ['a', 'b'], self_check: true },
  })
  assert.equal(legal.verdict, 'needs_human_review')
})

test('judgeArgument 对「证明了」式越界措辞且来源不足时转人工复核', () => {
  const task = researchSidequest(SIDEQUEST_ARGS).task
  const judged = judgeArgument({
    task,
    submission: { argument: '这证明该结论确定无疑，其余边界我也都核对过了。', acceptance_ref: task.acceptance.slice(), evidence_ids: ['https://doi.org/10.1/only-one'], self_check: true },
  })
  assert.equal(judged.verdict, 'needs_human_review')
  assert.ok(judged.reviewReasons.some((r) => /超出证据强度/.test(r)))
})

test('judgeArgument 畸形输入不崩：无验收项判 invalid_task，空提交判 incomplete', () => {
  assert.equal(judgeArgument({ task: {}, submission: {} }).verdict, 'invalid_task')
  assert.equal(judgeArgument({}).ok, false)
  const task = researchSidequest(SIDEQUEST_ARGS).task
  const empty = judgeArgument({ task, submission: null })
  assert.equal(empty.verdict, 'incomplete')
  assert.ok(empty.issues.includes('no_argument'))
})

// ---------------------------------------------------------------------------
// teachBackFromResearch
// ---------------------------------------------------------------------------

test('teachBack 不得把 conflicted 写成 supported，settled 恒为 false', () => {
  const result = teachBackFromResearch({
    artifact: { title: '小样本正态性经验法则的争议', verdict: 'conflicted', settled: true, statement: '学界已有定论', sources: [{ title: 'A 综述', url: 'https://doi.org/10.1/a', evidenceLevel: 'L2' }, { title: 'B 反驳', url: 'https://doi.org/10.1/b' }] },
    level: 'advanced',
  })
  assert.equal(result.ok, true)
  assert.equal(result.verdict, 'conflicted')
  assert.equal(result.verdictLabel, '有争议')
  assert.notEqual(result.verdict, 'supported')
  assert.doesNotMatch(result.headline, /supported|已定论|定论/)
  assert.equal(result.settled, false, '产物自称定论也不能带出来')
  assert.ok(result.forcedCorrections.length >= 1)
  assert.equal(result.sources.length, 2, '来源必须保留')
  assert.match(result.uncertaintyStatement, /尚无定论/)
})

test('teachBack 三档（入门/进阶/专业）各有取舍且默认最保守档', () => {
  const result = teachBackFromResearch({ artifact: { title: '元分析结论复核', verdict: 'supported' } })
  assert.equal(result.level, 'entry', '未知档位落到最保守的入门档')
  assert.deepEqual(Object.keys(result.tiers), TEACHBACK_LEVELS.slice())
  for (const tier of TEACHBACK_LEVELS) {
    assert.ok(result.tiers[tier].keeps.length && result.tiers[tier].drops.length, `${tier} 有保留也有舍弃`)
    assert.ok(result.tiers[tier].tradeoff)
  }
  assert.ok(result.mustKeep.some((m) => /来源/.test(m)) && result.mustKeep.some((m) => /修订|不确定/.test(m) || m.length > 8), '来源与不确定性都要保留')
  assert.match(result.prompt, /禁止把/)
})

test('teachBack 缺产物时返回 ok:false 不抛', () => {
  assert.equal(teachBackFromResearch({}).ok, false)
  assert.equal(teachBackFromResearch({ artifact: { sources: [] } }).ok, false)
  assert.equal(teachBackFromResearch(null).ok, false)
})

// ---------------------------------------------------------------------------
// gapToQuestion
// ---------------------------------------------------------------------------

const GAP_INPUT = {
  weakConcepts: [
    { id: 'c1', name: '假设检验', mastery: 0.2, attempts: 6, subject: '统计推断' },
    { id: 'c2', name: '贝叶斯先验', mastery: 0.55, attempts: 2, subject: '统计推断' },
    { id: 'c3', name: '回归因果', mastery: 0.58, attempts: 1 },
  ],
  misconceptions: [
    { concept: 'c1', description: 'p>0.05 说明原假设为真' },
    { concept: 'c3', description: '回归系数显著就是因果关系' },
  ],
  dueItems: [{ title: '期中统计推断', conceptId: 'c1' }],
}

test('gapToQuestion 生成可查证、范围有界的问题并按确定性分数排序', () => {
  const result = gapToQuestion({ ...GAP_INPUT, budget: 'deep' })
  assert.equal(result.ok, true)
  assert.ok(result.questions.length === 3)
  assert.equal(result.questions[0].conceptId, 'c1', '缺口最大且有误解+到期的排最前')
  for (const q of result.questions) {
    assert.equal(q.testable, true)
    assert.ok(q.bound.length > 0, '范围有界')
    assert.ok(q.checkable.length >= 1)
    assert.ok(q.score >= 0 && q.score <= 1)
  }
  assert.equal(result.questions[0].priority, 'high')
})

test('gapToQuestion 预算超限时整体降优先级', () => {
  const deep = gapToQuestion({ ...GAP_INPUT, budget: 'deep' })
  const fast = gapToQuestion({ ...GAP_INPUT, budget: 'fast' })
  const used = gapToQuestion({ ...GAP_INPUT, budget: 'deep', budgetUsed: 0.95 })
  assert.equal(deep.questions[0].priority, 'high')
  assert.equal(fast.questions[0].priority, 'medium', 'fast 档整体降一级')
  assert.equal(used.questions[0].priority, 'medium', '预算已用超 80% 同样降级')
  assert.ok(fast.questions.some((q) => q.priority === 'deferred'))
  assert.equal(fast.budget.overBudget, true)
})

test('gapToQuestion 空输入与畸形输入返回空列表不崩', () => {
  assert.deepEqual(gapToQuestion({}).questions, [])
  assert.deepEqual(gapToQuestion({ weakConcepts: 'not-a-list' }).questions, [])
  assert.deepEqual(gapToQuestion(null).questions, [])
  const weird = gapToQuestion({ weakConcepts: [{}, { name: 'x'.repeat(500) }, null], misconceptions: [null, 42], dueItems: [{}, null] })
  assert.equal(weird.ok, true)
})

// ---------------------------------------------------------------------------
// evidenceTierForLearners
// ---------------------------------------------------------------------------

test('evidenceTier 缺证必须显式 unverified', () => {
  const none = evidenceTierForLearners({ claim: 'n>30 就正态' })
  assert.equal(none.tier, 'unverified')
  assert.equal(none.unverified, true)
  const memoryOnly = evidenceTierForLearners({ claim: 'x', evidence: ['老师课上这么说的'] })
  assert.equal(memoryOnly.tier, 'unverified', '只有无外链口述也算缺证')
  assert.equal(memoryOnly.unverified, true)
})

test('evidenceTier 映射 L0–L3 并取最强层级', () => {
  const l1 = evidenceTierForLearners({ claim: 'x', evidence: [{ url: 'https://doi.org/10.1/a' }] })
  assert.equal(l1.tier, 'L1')
  const l2 = evidenceTierForLearners({ claim: 'x', evidence: [{ url: 'https://doi.org/10.1/a', abstract: '一份公开摘要……', evidenceLevel: 'L2' }] })
  assert.equal(l2.tier, 'L2')
  const l3 = evidenceTierForLearners({
    claim: 'x',
    evidence: [
      { url: 'https://doi.org/10.1/a', abstract: '摘要' },
      { snapshotId: 'snap1', resultId: 'r1', matchedText: '原句在这里', status: 'sufficient', validation: 'public_abstract_text' },
    ],
  })
  assert.equal(l3.tier, 'L3')
  assert.equal(l3.unverified, false)
  assert.equal(l3.openable, true)
  assert.match(l3.note, /不等于全文/)
})

// ---------------------------------------------------------------------------
// normalizeFusionState 与确定性
// ---------------------------------------------------------------------------

test('normalizeFusionState 能读缺字段旧数据且不崩', () => {
  const legacy = {
    fusion: { sidequests: [{ concept: 'A', claim: 'B' }], questions: [{ question: '旧问题', priority: 'high' }] },
    teachBacks: [{ title: '旧讲解', settled: true, verdict: 'conflicted' }],
    questions: [{ question: '缺优先级的问题', score: 0.9 }],
  }
  const state = normalizeFusionState(legacy)
  assert.equal(state.version, 1)
  assert.equal(state.sidequests[0].level, 'beginner', '缺 level 走最保守档')
  assert.equal(state.sidequests[0].status, 'offered')
  assert.equal(state.sidequests[0].evidenceCeiling, 'L2')
  assert.equal(state.teachBacks[0].settled, false, '旧数据自称定论也要拦下')
  assert.equal(state.questions.length, 1)
  assert.equal(state.questions[0].score, 0.9)
  assert.equal(state.questions[0].priority, 'high', '缺 priority 时按 score 反推')
  const onlyLegacy = normalizeFusionState({ fusion: { questions: [{ question: '旧问题', priority: 'high' }] } })
  assert.equal(onlyLegacy.questions[0].priority, 'high', 'fusion 包裹的旧字段也能读')
  assert.equal(onlyLegacy.questions[0].score, 0.65, '旧数据缺 score 时按 priority 反推一个保守分数')
  const garbage = normalizeFusionState([{ concept: 'x' }, null, 7, 'str'])
  assert.equal(garbage.sidequests.length, 4, '数组旧数据直接当 sidequests 读')
  assert.deepEqual(normalizeFusionState(undefined), { version: 1, sidequests: [], teachBacks: [], questions: [], updatedAt: '' })
})

test('所有动作对同一输入输出完全一致（确定性，无时钟无随机）', () => {
  assert.deepEqual(researchSidequest(SIDEQUEST_ARGS), researchSidequest(SIDEQUEST_ARGS))
  assert.deepEqual(gapToQuestion(GAP_INPUT), gapToQuestion(GAP_INPUT))
  assert.deepEqual(evidenceTierForLearners({ claim: 'x', evidence: [{ url: 'https://a' }] }), evidenceTierForLearners({ claim: 'x', evidence: [{ url: 'https://a' }] }))
  const task = researchSidequest(SIDEQUEST_ARGS).task
  assert.deepEqual(judgeArgument({ task, submission: fullSubmission(task) }), judgeArgument({ task, submission: fullSubmission(task) }))
  assert.deepEqual(normalizeFusionState({ questions: [{ question: 'q' }] }), normalizeFusionState({ questions: [{ question: 'q' }] }))
})

test('超长输入被常量上限截断而不是原样穿透', () => {
  const huge = researchSidequest({ concept: '概'.repeat(500), claim: '断'.repeat(5000) })
  assert.ok(huge.concept.length <= FUSION_LIMITS.concept)
  assert.ok(huge.claim.length <= FUSION_LIMITS.claim)
  const judged = judgeArgument({ task: huge.task, submission: { argument: '论'.repeat(20000), acceptance_ref: huge.task.acceptance, evidence_ids: ['e'], self_check: true } })
  assert.equal(judged.verdict, 'argument_complete', '超长正文被截断后仍走逐项覆盖判定，不失控也不崩')
})
