/**
 * COISLE v6 · 输出预算
 * ------------------------------------------------------------
 * 解决线上空正文的一个主因：推理模型把输出预算吃在 reasoning 上。
 * 规则：
 *  - 每个任务有最低 token 地板，请求值低于地板时抬到地板。
 *  - 推理模型地板 ×2（reasoning 单独占预算），上限 16384。
 *  - 推理模型优先用 max_completion_tokens；普通模型用 max_tokens。
 *  - 所有入口共用一份，避免各写各的。
 */

export const TOKEN_MAX = 16384
export const TOKEN_MIN = 64

export const TASK_TOKEN_FLOORS = Object.freeze({
  chat: 1024,
  json: 1600,
  'lesson.diagnose': 1400,
  'lesson.teach': 3200,
  'lesson.practice': 2600,
  'lesson.grade': 1200,
  'committee.critic': 700,
  'committee.revise': 2200,
  synthesis: 2600,
})

const REASONING_PATTERNS = [
  /(^|[/:_-])r1($|[/:._-])/i,
  /reasoner/i,
  /reasoning/i,
  /(^|[/:_-])o[1-4]($|[/:._-])/i,
  /qwq/i,
  /thinking/i,
  /deepseek-r/i,
]

export function sanitizeMaxTokens(value, { min = TOKEN_MIN, max = TOKEN_MAX } = {}) {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(min, Math.min(max, Math.round(n)))
}

export function isReasoningModel(profile) {
  const model = String(profile?.model || '').toLowerCase()
  if (!model) return false
  if (profile?.reasoning === true) return true
  return REASONING_PATTERNS.some((pattern) => pattern.test(model))
}

/**
 * @returns {{maxTokens:number, tokenParam:'max_tokens'|'max_completion_tokens', reasoning:boolean, floorApplied:boolean, reason:string}}
 */
export function resolveTokenBudget({ task = 'chat', requestedMaxTokens, profile } = {}) {
  const reasoning = isReasoningModel(profile)
  const floor = TASK_TOKEN_FLOORS[task] || TASK_TOKEN_FLOORS.chat
  const effectiveFloor = reasoning ? Math.min(TOKEN_MAX, floor * 2) : floor
  const requested = sanitizeMaxTokens(requestedMaxTokens)
  const maxTokens = requested === null ? effectiveFloor : Math.max(effectiveFloor, requested)
  let reason = 'requested'
  if (requested === null) reason = 'default_floor'
  else if (requested < effectiveFloor) reason = reasoning ? 'reasoning_floor' : 'task_floor'
  return {
    maxTokens,
    tokenParam: reasoning ? 'max_completion_tokens' : 'max_tokens',
    reasoning,
    floorApplied: maxTokens !== requested,
    reason,
  }
}

export function escalateBudget(budget) {
  const current = Number(budget?.maxTokens) || TASK_TOKEN_FLOORS.chat
  return {
    ...budget,
    maxTokens: Math.min(TOKEN_MAX, current * 2),
    escalated: true,
  }
}