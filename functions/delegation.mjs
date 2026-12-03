// ============================================================
// 委派编排 · 与运行时无关的 plan / dispatch 流程
// ------------------------------------------------------------
// routes.mjs（云端）与 server/index.js（本地）各自只负责提供两个 runner：
// runPlanner(goal) → Lead 生成的 spec 草稿；runWorker(task) → worker 的契约回传。
// 提示词、校验、分层、验收、分歧判定全部在这里，保证两条运行时行为一致。
// ============================================================

import { detectDivergence, enforceFanout, inferAcceptanceRefs, judgeReturn, planLayers, resolveTurnBudget, validateSpec } from './supervisor.mjs'

export const DELEGATION_PLAN_SYSTEM = [
  '你是 COISLE 的委派规划者（Lead）。用户给一个有边界的目标，你决定要不要拆、拆成几份、每份怎么验收。',
  '规则：',
  '- 一件事能一次做完就不要拆：拆单会放大成本与错误，串行依赖强的任务尤其别并行。',
  '- 但"讲清楚一个概念"这类教学目标，天然有三件可以**同时**做的独立事：',
  '  ① 查这个概念的定义边界与常见误解（要给出可核对来源）；',
  '  ② 找一个能动手验证的最小实验或数据（要能算、能复现）；',
  '  ③ 想清楚一个反例或适用条件（说明什么时候不成立）。',
  '  这三件互不依赖，应当拆成 2–3 个子任务并行取证；只有 trivial 的事实题才给 1 个任务。',
  '- 每个子任务必须有 title（≤20 字，给用户看的进度标题）与 acceptance（1–4 条可验收标准，写清交付物），',
  '  否则收回时无法判断完成，用户在进度里只会看到空标题。',
  '- dependsOn 只写真实依赖（前一份产出是后一份的输入），不要造依赖。',
  '- teamId 与 tools 只能使用名册里真实存在的值；不确定就留空。写了名册外的工具会被判未知能力。',
  '只输出 JSON，不要代码块：',
  '{"tasks":[{"id":"t1","title":"≤20字的子任务标题","role":"researcher","goal":"…","acceptance":["…"],"tools":["search_literature"],"teamId":"","dependsOn":[],"boundaries":["不做的事"],"members":[]}]}',
].join('\n')

export function workerSystemPrompt(task) {
  const acceptance = task.acceptance.map((item) => `- ${item}`).join('\n')
  return [
    `你是共屿委派链里的「${task.role}」。只做被指派的事，不扩范围，不替别人下结论。`,
    `目标：${task.goal}`,
    `验收项（完成后逐条原样抄回 acceptance_ref）：\n${acceptance}`,
    task.boundaries.length ? `边界：${task.boundaries.join('；')}` : '边界：无额外边界',
    task.tools.length ? `允许工具：${task.tools.join('、')}` : '允许工具：无，只能基于给你的材料作答。',
    '只输出 JSON，不要解释：',
    '{"findings":["结论句"],"evidence_ids":["证据ID或URL"],"acceptance_ref":["原样抄回的验收项"],"gaps":["没做到的事"],"self_check":true}',
    '没做到的必须写进 gaps 并把 self_check 设为 false；不得用记忆补造外部事实。',
  ].join('\n')
}

export function teamTaskText(task) {
  const acceptance = task.acceptance.map((item) => `- ${item}`).join('\n')
  return `${task.goal}\n\n验收项：\n${acceptance}\n\n边界：${task.boundaries.join('；') || '无'}`
}

const clean = (value) => (Array.isArray(value) ? value.map((item) => String(item ?? '').slice(0, 600)).filter(Boolean) : [])

/** 把 worker 的原始产出整理成回传契约；没按 JSON 回时按覆盖度兜底判定。 */
export function toContract(task, raw, { json = null, sources = [] } = {}) {
  const body = raw || (json ? JSON.stringify(json) : '')
  if (!body) return null
  if (!json) return { findings: [body.slice(0, 1200)], evidence_ids: [], acceptance_ref: inferAcceptanceRefs(task, body), gaps: ['未按契约返回 JSON'], self_check: false }
  return {
    findings: clean(json.findings),
    evidence_ids: clean(json.evidence_ids).concat(clean(sources)).slice(0, 40),
    acceptance_ref: [...new Set([...clean(json.acceptance_ref), ...inferAcceptanceRefs(task, body)])],
    gaps: clean(json.gaps),
    self_check: json.self_check === true,
  }
}

/** 规划阶段：模型出草稿 → 确定性校验 → 预演告警 → 拓扑分层。模型失败一律如实降级。 */
export async function planDelegation({ goal, runPlanner, knownTools = [], knownTeams = [], budgetTier = 'standard', siteMax = 'max' }) {
  const budget = resolveTurnBudget(budgetTier, { siteMax })
  if (!goal) return { ok: false, degraded: true, errors: [{ code: 'NO_GOAL', message: '先说要办的事' }], tasks: [], layers: [], budget }
  let draft = null
  try {
    draft = await runPlanner(DELEGATION_PLAN_SYSTEM, goal)
  } catch (error) {
    return { ...degradedPlanShape(`规划模型调用失败：${String(error?.message || error).slice(0, 160)}`), budget, tasks: [], layers: [], errors: [], warnings: [] }
  }
  const spec = validateSpec(draft || {}, { knownTools, knownTeams })
  const topo = spec.ok ? planLayers(spec.tasks) : { ok: false, layers: [], cycle: null, reason: '规格不完整，未进入分层' }
  return {
    ok: spec.ok && topo.ok,
    goal: String(goal).slice(0, 600),
    budget,
    tasks: spec.tasks,
    layers: topo.layers,
    errors: spec.errors,
    warnings: spec.warnings,
    cycle: topo.cycle || null,
    reason: topo.reason || '',
  }
}

function degradedPlanShape(reason) {
  return {
    ok: false,
    degraded: true,
    reason,
    note: '未生成委派计划：不假装已经派单，也不返回编造的产出。',
  }
}

/**
 * 执行阶段：扇出上限 → 逐层并行 → 逐项验收 → 分歧检测。
 * runWorker(task) 必须返回 { raw, json?, sources? }；抛错按 worker_unavailable 记。
 */
export async function dispatchDelegation({ tasks, budgetTier = 'standard', siteMax = 'max', knownTools = [], knownTeams = [], runWorker }) {
  const budget = resolveTurnBudget(budgetTier, { siteMax })
  const spec = validateSpec({ tasks }, { knownTools, knownTeams })
  if (!spec.ok) {
    const first = spec.errors[0] || {}
    return { ok: false, rejected: true, code: first.code || 'BAD_SPEC', message: first.message || '规格不完整', budget, errors: spec.errors }
  }
  const topo = planLayers(spec.tasks)
  if (!topo.ok) return { ok: false, rejected: true, code: 'DELEGATION_CYCLE', message: topo.reason || '依赖无法分层', budget, errors: [] }
  const fanout = enforceFanout(spec.tasks, budget)
  const byId = new Map(spec.tasks.map((task) => [task.id, task]))
  const results = []
  for (const layer of topo.layers) {
    const settled = await Promise.all(layer.map(async (id) => {
      const task = byId.get(id)
      try {
        const produced = await runWorker(task)
        return { task, via: produced?.via || 'agent', returned: toContract(task, produced?.raw, { json: produced?.json, sources: produced?.sources }) }
      } catch (error) {
        return { task, via: 'agent', returned: null, error: String(error?.message || error).slice(0, 200) }
      }
    }))
    results.push(...settled)
  }
  // 验收结果除了"过没过"还要带上 worker 的实际结论：
  // 以前只回 findings 计数，组装端（主聊天、专家团）拿不到内容，
  // "委派 → 并行 → 组装"就退化成"委派 → 并行 → 只拿到几个布尔"。
  const verdicts = results.map((item) => ({
    taskTitle: String(item.task?.title || item.task?.id || '').slice(0, 120),
    summary: (Array.isArray(item.returned?.findings) ? item.returned.findings : [])
      .map((line) => String(line || '').trim())
      .filter(Boolean)
      .slice(0, 4)
      .join('；')
      .slice(0, 1200),
    gaps: (Array.isArray(item.returned?.gaps) ? item.returned.gaps : []).map((line) => String(line || '').slice(0, 160)).slice(0, 4),
    ...(item.returned
      ? judgeReturn(item.task, item.returned)
      : { taskId: item.task.id, complete: false, issues: ['worker_unavailable'], missingAcceptance: item.task.acceptance, gaps: [], findings: 0, evidenceIds: [] }),
    via: item.via,
    degraded: !item.returned,
    error: item.error || '',
  }))
  const divergence = detectDivergence(results)
  const incomplete = verdicts.filter((item) => !item.complete)
  return {
    ok: incomplete.length === 0 && !divergence.mustResolveBeforeMerge,
    budget,
    roundsUsed: topo.layers.length,
    deferred: fanout.deferred,
    fanoutReason: fanout.ok ? '' : fanout.reason,
    results: verdicts,
    divergence,
    nextAction: divergence.mustResolveBeforeMerge
      ? '先消解分歧再综合：同一验收项被给出多个不同结论，不允许投票平均。'
      : incomplete.length
        ? '把缺陷单交回 Lead 决定补派、改写还是标注未证实。'
        : '可以进入组装：按 evidenceId 逐节写作并做引用守恒。',
  }
}
