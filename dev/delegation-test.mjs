import assert from 'node:assert/strict'
import test from 'node:test'
import { detectDivergence, enforceFanout, inferAcceptanceRefs, judgeReturn, planLayers, resolveTurnBudget, validateSpec } from '../functions/supervisor.mjs'
import { dispatchDelegation, planDelegation, teamTaskText, workerSystemPrompt } from '../functions/delegation.mjs'

const TASK = {
  id: 't1',
  role: 'researcher',
  goal: '查清中心极限定理的适用条件并给一个反例',
  acceptance: ['列出适用条件', '给出一个不成立的例子'],
  tools: ['search_literature'],
  boundaries: ['不要引用未登记快照'],
  dependsOn: [],
  members: [],
  teamId: '',
}

test('预算档决定扇出与轮数，站点上界能压低它', () => {
  assert.equal(resolveTurnBudget('fast').fanout, 0)
  assert.equal(resolveTurnBudget('standard').fanout, 2)
  assert.equal(resolveTurnBudget('max').rounds, 3)
  assert.equal(resolveTurnBudget('max', { siteMax: 'standard' }).tier, 'standard', '用户选极深但站点上界是标准')
  assert.equal(resolveTurnBudget('nonsense').tier, 'standard')
})

test('规格校验：没有验收项就不能派', () => {
  const bad = validateSpec({ tasks: [{ id: 't1', goal: '随便看看' }] })
  assert.equal(bad.ok, false)
  assert.ok(bad.errors.some((item) => item.code === 'NO_ACCEPTANCE'))
  const dangling = validateSpec({ tasks: [{ ...TASK, dependsOn: ['ghost'] }] })
  assert.ok(dangling.errors.some((item) => item.code === 'DANGLING_DEP'))
  const unknownTool = validateSpec({ tasks: [{ ...TASK, tools: ['magic_wand'] }] }, { knownTools: ['search_literature'] })
  assert.ok(unknownTool.warnings.some((item) => item.code === 'UNKNOWN_TOOL'))
  const ambiguous = validateSpec({ tasks: [{ ...TASK, acceptance: ['把火星殖民地预算写成表格'] }] })
  assert.ok(ambiguous.warnings.some((item) => item.code === 'SEMANTIC_RISK'), '目标与验收无关要标出来')
})

test('拓扑分层：同层并行、跨层串行、有环直接拒', () => {
  const a = { ...TASK, id: 'a', dependsOn: [] }
  const b = { ...TASK, id: 'b', dependsOn: [] }
  const c = { ...TASK, id: 'c', dependsOn: ['a', 'b'] }
  const layered = planLayers([c, a, b])
  assert.equal(layered.ok, true)
  assert.deepEqual(layered.layers, [['a', 'b'], ['c']])
  const cycle = planLayers([{ ...TASK, id: 'x', dependsOn: ['y'] }, { ...TASK, id: 'y', dependsOn: ['x'] }])
  assert.equal(cycle.ok, false)
  assert.match(cycle.reason, /成环/)
})

test('扇出上限：超出的部分转入下一轮而不是同时炸', () => {
  const tasks = ['a', 'b', 'c', 'd'].map((id) => ({ ...TASK, id, dependsOn: [] }))
  const result = enforceFanout(tasks, resolveTurnBudget('standard'))
  assert.equal(result.ok, false)
  assert.deepEqual(result.dispatch.map((task) => task.id), ['a', 'b'])
  assert.deepEqual(result.deferred, ['c', 'd'])
})

test('回传验收：缺一项就判未完成', () => {
  const spec = validateSpec({ tasks: [TASK] }).tasks[0]
  const partial = judgeReturn(spec, { findings: ['结论'], evidence_ids: ['e1'], acceptance_ref: ['列出适用条件'], gaps: [], self_check: true })
  assert.equal(partial.complete, false)
  assert.ok(partial.issues.includes('acceptance_unmet'))
  assert.deepEqual(partial.missingAcceptance, ['给出一个不成立的例子'])
  const full = judgeReturn(spec, { findings: ['结论'], evidence_ids: ['e1'], acceptance_ref: spec.acceptance, gaps: [], self_check: true })
  assert.equal(full.complete, true)
  const noSelf = judgeReturn(spec, { findings: ['结论'], evidence_ids: [], acceptance_ref: spec.acceptance, gaps: [], self_check: false })
  assert.ok(noSelf.issues.includes('no_self_check'))
})

test('正文覆盖度兜底：没按 JSON 回也能判覆盖', () => {
  const spec = validateSpec({ tasks: [TASK] }).tasks[0]
  const refs = inferAcceptanceRefs(spec, '我们列出了适用条件：样本独立同分布、方差有限。')
  assert.deepEqual(refs, ['列出适用条件'])
})

test('分歧检测：同一验收项被给出不同结论必须先消解', () => {
  const results = [
    { task: { id: 'a' }, returned: { findings: ['方差有限即可'], acceptance_ref: ['列出适用条件'] } },
    { task: { id: 'b' }, returned: { findings: ['还需要独立同分布'], acceptance_ref: ['列出适用条件'] } },
  ]
  const divergence = detectDivergence(results)
  assert.equal(divergence.mustResolveBeforeMerge, true)
  assert.equal(divergence.conflicts[0].answers.length, 2)
  const same = detectDivergence([results[0], { task: { id: 'c' }, returned: { findings: ['方差有限即可'], acceptance_ref: ['列出适用条件'] } }])
  assert.equal(same.mustResolveBeforeMerge, false)
})

test('规划：模型调用失败时如实降级，不冒 500 也不编造计划', async () => {
  const plan = await planDelegation({
    goal: '把中心极限定理做成一节可交互的课',
    runPlanner: async () => { throw new Error('fetch failed') },
  })
  assert.equal(plan.ok, false)
  assert.equal(plan.degraded, true)
  assert.match(plan.reason, /fetch failed/)
  assert.deepEqual(plan.tasks, [])
  assert.equal(plan.budget.tier, 'standard')
})

test('规划：空目标直接拒，不叫模型白跑一次', async () => {
  const plan = await planDelegation({ goal: '', runPlanner: async () => { throw new Error('不该被调用') } })
  assert.equal(plan.degraded, true)
  assert.ok(plan.errors.some((item) => item.code === 'NO_GOAL'))
})

test('规划：模型给出坏规格时返回结构化错误而不是硬编一份', async () => {  const plan = await planDelegation({
    goal: '把中心极限定理做成一节可交互的课',
    runPlanner: async () => ({ tasks: [{ id: 't1', goal: '做课' }] }),
    knownTools: ['search_literature'],
    knownTeams: [],
  })
  assert.equal(plan.ok, false)
  assert.ok(plan.errors.some((item) => item.code === 'NO_ACCEPTANCE'))
  assert.deepEqual(plan.layers, [])
})

test('执行：并行 worker 的产出逐项验收，缺陷单交回 Lead', async () => {
  const tasks = [
    { ...TASK, id: 'a', dependsOn: [] },
    { ...TASK, id: 'b', dependsOn: [] },
  ]
  const outcome = await dispatchDelegation({
    tasks,
    budgetTier: 'deep',
    runWorker: async (task) => (task.id === 'a'
      ? { via: 'agent', json: { findings: ['结论'], evidence_ids: ['e1'], acceptance_ref: task.acceptance, gaps: [], self_check: true } }
      : { via: 'agent', json: { findings: ['还没查完'], evidence_ids: [], acceptance_ref: [], gaps: ['缺一个反例'], self_check: false } }),
  })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.roundsUsed, 1)
  assert.equal(outcome.results.length, 2)
  assert.equal(outcome.results.find((item) => item.taskId === 'a').complete, true)
  assert.equal(outcome.results.find((item) => item.taskId === 'b').complete, false)
  assert.match(outcome.nextAction, /缺陷单/)
})

test('执行：worker 抛错按不可用记录，不静默当成完成', async () => {
  const outcome = await dispatchDelegation({
    tasks: [{ ...TASK, id: 'a' }],
    budgetTier: 'deep',
    runWorker: async () => { throw new Error('上游超时') },
  })
  assert.equal(outcome.results[0].complete, false)
  assert.deepEqual(outcome.results[0].issues, ['worker_unavailable'])
  assert.equal(outcome.results[0].degraded, true)
})

test('执行：团队 worker 用正文覆盖度判定验收', async () => {
  const outcome = await dispatchDelegation({
    tasks: [{ ...TASK, id: 'a', teamId: 'team-x' }],
    budgetTier: 'deep',
    knownTeams: ['team-x'],
    runWorker: async () => ({ via: 'team', raw: '我们列出了适用条件：独立同分布、方差有限。', sources: ['https://example.org/a'] }),
  })
  assert.equal(outcome.results[0].via, 'team')
  assert.deepEqual(outcome.results[0].missingAcceptance, ['给出一个不成立的例子'])
})

test('执行前重新校验规格，客户端塞进来的坏 spec 一律拒', async () => {
  const outcome = await dispatchDelegation({ tasks: [{ id: 'a', goal: '干活' }], runWorker: async () => ({}) })
  assert.equal(outcome.rejected, true)
  assert.equal(outcome.code, 'NO_ACCEPTANCE')
  const cyclic = await dispatchDelegation({
    tasks: [{ ...TASK, id: 'x', dependsOn: ['y'] }, { ...TASK, id: 'y', dependsOn: ['x'] }],
    budgetTier: 'deep',
    runWorker: async () => ({}),
  })
  assert.equal(cyclic.code, 'DELEGATION_CYCLE')
})

test('worker 提示词与团队任务文本带上验收项', () => {
  const spec = validateSpec({ tasks: [TASK] }).tasks[0]
  assert.match(workerSystemPrompt(spec), /acceptance_ref/)
  assert.match(workerSystemPrompt(spec), /不得用记忆补造外部事实/)
  assert.match(teamTaskText(spec), /验收项/)
})
