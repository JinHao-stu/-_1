// ============================================================
// 委派主干 · Lead 把目标拆成可验收的 spec，并行派下去，收回来自验
// ------------------------------------------------------------
// 三条来自实测的研究结论决定了这里的形状：
//  1. 多代理失败里 42% 是规格问题、37% 是代理间错位，换更强的模型治不好
//     → spec 必须有验收项，回传必须逐项引用；
//  2. 协调开销随拓扑超线性增长，对等结构会把单点错误放大十几倍
//     → 能直答就别拆，同层并行、跨层串行，有环直接拒；
//  3. 原始结果不要进 Lead 上下文（传话游戏）
//     → worker 只回传 findings + evidenceId + 自验卡，正文留在证据层。
// 本模块只做确定性编排与校验；模型负责写 spec 和干活。
// ============================================================

import { tokenize } from './capability-index.mjs'

export const BUDGET_TIERS = Object.freeze(['fast', 'standard', 'deep', 'max'])
export const SPEC_LIMITS = Object.freeze({
  tasks: 8,
  membersPerTask: 3,
  goal: 600,
  acceptance: 6,
  tools: 8,
})

const text = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const list = (value) => (Array.isArray(value) ? value : [])

/**
 * 预算档：扇出、轮数、查证强度与预估。
 * 这是产品能力，不是拦截器——用户可以自己选，站点只给上界。
 */
export function resolveTurnBudget(tier = 'standard', { siteMax = 'max' } = {}) {
  const table = {
    fast: { fanout: 0, rounds: 1, toolRounds: 2, verification: 'citation', workers: 'cheap', label: '快' },
    standard: { fanout: 2, rounds: 1, toolRounds: 3, verification: 'citation+entailment', workers: 'cheap', label: '标准' },
    deep: { fanout: 4, rounds: 2, toolRounds: 5, verification: 'two-way+pedagogy', workers: 'mixed', label: '深' },
    max: { fanout: 8, rounds: 3, toolRounds: 8, verification: 'full+redteam', workers: 'mixed', label: '极深' },
  }
  const order = BUDGET_TIERS
  const requested = order.includes(tier) ? tier : 'standard'
  const ceiling = order.includes(siteMax) ? siteMax : 'max'
  const chosen = order[Math.min(order.indexOf(requested), order.indexOf(ceiling))]
  return { tier: chosen, ...table[chosen], estimatedCostHint: { fast: 1, standard: 2.5, deep: 6, max: 14 }[chosen] }
}

/** 规范化一条 spec：字段缺失一律拒，不猜用户想要什么。 */
function normalizeTask(raw, index) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const id = text(source.id || `t${index + 1}`, 60)
  const goal = text(source.goal || source.task || source.title, SPEC_LIMITS.goal)
  // title 是给用户看的进度标题，必须单独保留：以前它只被当作 goal 的兜底，
  // 结果派单结果里的 taskTitle 全是空的，主聊天进度只能显示一串空行。
  const title = text(source.title, 80) || goal.slice(0, 40)
  const acceptance = [...new Set(list(source.acceptance).map((item) => text(item, 200)).filter(Boolean))].slice(0, SPEC_LIMITS.acceptance)
  const tools = [...new Set(list(source.tools).map((item) => text(item, 60)).filter(Boolean))].slice(0, SPEC_LIMITS.tools)
  const dependsOn = [...new Set(list(source.dependsOn).map((item) => text(item, 60)).filter(Boolean))].filter((item) => item !== id)
  return {
    id,
    title,
    role: text(source.role || 'researcher', 40) || 'researcher',
    goal,
    outputSchema: text(source.outputSchema || 'findings[], evidence_ids[], acceptance_ref[], gaps[], self_check', 200),
    tools,
    boundaries: [...new Set(list(source.boundaries).map((item) => text(item, 200)).filter(Boolean))].slice(0, 6),
    acceptance,
    dependsOn,
    teamId: text(source.teamId, 80),
    members: [...new Set(list(source.members).map((item) => text(item, 60)).filter(Boolean))].slice(0, SPEC_LIMITS.membersPerTask),
  }
}

/**
 * 硬门 G-证据在委派这一层的形状：字段完整性可以程序判，
 * 语义可疑只能标出来让 Lead 改——不假装能消灭，只是不让它静默通过。
 */
export function validateSpec(draft, { knownTools = [], knownTeams = [] } = {}) {
  const tasks = list(draft?.tasks).slice(0, SPEC_LIMITS.tasks).map(normalizeTask)
  const errors = []
  const warnings = []
  if (!tasks.length) errors.push({ code: 'NO_TASKS', message: '没有可派发的子任务' })
  const ids = new Set(tasks.map((task) => task.id))
  for (const task of tasks) {
    if (!task.goal) errors.push({ code: 'NO_GOAL', taskId: task.id, message: '子任务缺目标' })
    if (!task.acceptance.length) errors.push({ code: 'NO_ACCEPTANCE', taskId: task.id, message: '子任务没有验收项，收回时无法判断是否完成' })
    for (const tool of task.tools) {
      if (knownTools.length && !knownTools.includes(tool)) warnings.push({ code: 'UNKNOWN_TOOL', taskId: task.id, tool })
    }
    if (task.teamId && knownTeams.length && !knownTeams.includes(task.teamId)) warnings.push({ code: 'UNKNOWN_TEAM', taskId: task.id, teamId: task.teamId })
    for (const dep of task.dependsOn) if (!ids.has(dep)) errors.push({ code: 'DANGLING_DEP', taskId: task.id, dependsOn: dep, message: '依赖了不存在的子任务' })
    if (task.goal && task.acceptance.length && ambiguitySignals(task).length) {
      warnings.push({ code: 'SEMANTIC_RISK', taskId: task.id, signals: ambiguitySignals(task), message: '目标与验收项词面不重叠，派下去容易集体跑偏' })
    }
  }
  const duplicate = tasks.map((task) => task.id).filter((id, index, all) => all.indexOf(id) !== index)
  if (duplicate.length) errors.push({ code: 'DUPLICATE_ID', ids: [...new Set(duplicate)] })
  return { ok: errors.length === 0, tasks, errors, warnings }
}

/** 语义预演的确定性部分：验收项如果和本子任务目标毫无词面关系，就是可疑。 */
function ambiguitySignals(task) {
  const goalTokens = new Set(tokenize(task.goal))
  const orphan = task.acceptance.filter((item) => !tokenize(item).some((token) => goalTokens.has(token)))
  return orphan.slice(0, 3)
}

/**
 * 拓扑分层：同层并行、跨层串行；有环直接拒。
 * 不引图引擎——分层结果交给 Promise.all 就够用。
 */
export function planLayers(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const state = new Map()
  const visiting = new Set()
  const hasCycle = (id, trail = []) => {
    if (state.get(id) === 'done') return null
    if (visiting.has(id)) return [...trail, id]
    visiting.add(id)
    for (const dep of byId.get(id)?.dependsOn || []) {
      const found = hasCycle(dep, [...trail, id])
      if (found) { visiting.delete(id); return found }
    }
    visiting.delete(id)
    state.set(id, 'done')
    return null
  }
  for (const task of tasks) {
    const cycle = hasCycle(task.id)
    if (cycle) return { ok: false, cycle, layers: [], reason: `依赖成环：${cycle.join(' → ')}` }
  }
  const layers = []
  const placed = new Set()
  let guard = 0
  while (placed.size < tasks.length && guard <= tasks.length) {
    const ready = tasks.filter((task) => !placed.has(task.id) && (task.dependsOn || []).every((dep) => placed.has(dep)))
    if (!ready.length) break
    for (const task of ready) placed.add(task.id)
    layers.push(ready.map((task) => task.id))
    guard += 1
  }
  return { ok: placed.size === tasks.length, layers, cycle: null, reason: placed.size === tasks.length ? '' : '有依赖无法排入任何层' }
}

/**
 * 回传契约校验：acceptance_ref 必须逐项覆盖 spec 的验收项，
 * 缺一项就判未完成——不给「我大概做完了」这种自由解释空间。
 */
export function judgeReturn(task, returned) {
  const payload = returned && typeof returned === 'object' ? returned : {}
  const refs = [...new Set(list(payload.acceptance_ref).map((item) => text(item, 200)))]
  const missing = task.acceptance.filter((item) => !refs.some((ref) => ref === item || item.startsWith(ref.slice(0, 24)) && ref.length >= 12))
  const issues = []
  if (!Array.isArray(payload.findings) || !payload.findings.length) issues.push('no_findings')
  if (!Array.isArray(payload.evidence_ids)) issues.push('no_evidence_field')
  if (payload.self_check !== true) issues.push('no_self_check')
  if (missing.length) issues.push('acceptance_unmet')
  return {
    taskId: task.id,
    complete: issues.length === 0,
    issues,
    missingAcceptance: missing,
    gaps: list(payload.gaps).map((item) => text(item, 200)).slice(0, 6),
    findings: list(payload.findings).length,
    evidenceIds: list(payload.evidence_ids).slice(0, 40),
  }
}

/**
 * 分歧消解：同一条验收项被两个以上 worker 认领、且首条结论不一致时必须先消解再综合，
 * 不许平均、不许投票通过（多代理伪共识的直接来源）。
 */
export function detectDivergence(results = []) {
  const byAcceptance = new Map()
  for (const item of results) {
    const returned = item?.returned
    if (!returned) continue
    const finding = list(returned.findings).map((entry) => text(entry, 200)).filter(Boolean)[0] || ''
    for (const ref of list(returned.acceptance_ref)) {
      const key = text(ref, 200)
      if (!key) continue
      if (!byAcceptance.has(key)) byAcceptance.set(key, [])
      byAcceptance.get(key).push({ taskId: text(item?.task?.id, 60), finding })
    }
  }
  const conflicts = []
  for (const [acceptance, claims] of byAcceptance) {
    const answers = new Set(claims.map((claim) => claim.finding).filter(Boolean))
    if (claims.length > 1 && answers.size > 1) conflicts.push({ acceptance, claims, answers: [...answers] })
  }
  return { conflicts, mustResolveBeforeMerge: conflicts.length > 0 }
}

/**
 * 从产出正文里推断哪些验收项真的被覆盖了：验收项的关键词必须在正文里出现。
 * 这是「逐项引用」的兜底口径——worker 没按要求回 JSON 时，仍然按覆盖度判，
 * 而不是因为格式不对就把已完成的工作判成未完成。
 */
export function inferAcceptanceRefs(task, output = '') {
  const body = new Set(tokenize(output))
  if (!body.size) return []
  return task.acceptance.filter((item) => {
    const tokens = tokenize(item)
    if (!tokens.length) return false
    const hit = tokens.filter((token) => body.has(token)).length
    return hit / tokens.length >= 0.6
  })
}

/** 预算护栏：扇出上限由档决定，超限直接拒派，而不是拆完再炸。 */
export function enforceFanout(tasks, budget) {
  const limit = Math.max(0, Number(budget?.fanout) || 0)
  if (tasks.length <= limit) return { ok: true, dispatch: tasks, deferred: [] }
  return {
    ok: false,
    dispatch: tasks.slice(0, limit),
    deferred: tasks.slice(limit).map((task) => task.id),
    reason: `当前档「${budget?.label || budget?.tier}」最多并行 ${limit} 个子任务，其余转入下一轮`,
  }
}

/** 降级阶梯：模型不可用时如实说明，不编造 worker 结果。 */
export function degradedPlan(reason, tasks = []) {
  return {
    ok: false,
    degraded: true,
    reason: text(reason, 200) || '模型不可用',
    tasks,
    note: '未生成委派计划：不假装已经派单，也不返回编造的产出。',
  }
}
