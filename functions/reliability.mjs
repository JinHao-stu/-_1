/**
 * COISLE v6 · 可靠性
 * ------------------------------------------------------------
 * 只做三件事：分类失败、决定是否重试一次、给出重试前的预算调整。
 * 不重试的情况（硬规则）：
 *  - 用户中止；4xx（含 401/403/400，除了明确的 token 参数错误）；安全拦截。
 * 重试的情况：
 *  - 空正文（上游返回空/被截断）；超时；429；5xx/网络错误。
 * 重试最多一次，且必须发出 retry 事件让界面能显示「正在重试一次」。
 */
import { escalateBudget } from './budget.mjs'

const EMPTY_HINTS = ['空内容', '没有返回内容', 'empty response', 'empty content', 'no content']
const TIMEOUT_HINTS = ['timeout', 'timed out', 'etimedout', 'aborterror_timeout']
const NETWORK_HINTS = ['fetch failed', 'econnreset', 'enotfound', 'eai_again', 'socket hang up', 'network']

const includesAny = (haystack, needles) => needles.some((needle) => haystack.includes(needle))

export function classifyFailure(error) {
  const message = String(error?.message || error || '').toLowerCase()
  const name = String(error?.name || '')
  const status = Number(error?.status || error?.statusCode || 0)
  if (name === 'AbortError' || /aborted|cancelled|canceled/.test(message)) return { code: 'ABORTED', retryable: false, status }
  if (error?.code === 'TIMEOUT' || includesAny(message, TIMEOUT_HINTS)) return { code: 'TIMEOUT', retryable: true, status }
  if (status === 401 || status === 403) return { code: 'AUTH', retryable: false, status }
  if (status === 429) return { code: 'RATE_LIMIT', retryable: true, status }
  if (status >= 400 && status < 500) return { code: 'BAD_REQUEST', retryable: false, status }
  if (status >= 500) return { code: 'UPSTREAM', retryable: true, status }
  if (includesAny(message, EMPTY_HINTS)) return { code: 'EMPTY', retryable: true, status }
  if (includesAny(message, NETWORK_HINTS)) return { code: 'NETWORK', retryable: true, status }
  return { code: 'UNKNOWN', retryable: false, status }
}

/**
 * 决定这一次是否重试、以及怎么重试。
 * @returns {{retry:boolean, escalate:boolean, reason:string}}
 */
export function planRetry({ attempt = 1, text = '', reasoningChars = 0, finishReason = '', error = null, signal = null, maxAttempts = 2 } = {}) {
  if (signal?.aborted) return { retry: false, escalate: false, reason: 'aborted' }
  if (attempt >= maxAttempts) return { retry: false, escalate: false, reason: 'max_attempts' }
  if (error) {
    const info = classifyFailure(error)
    return { retry: info.retryable, escalate: info.code === 'EMPTY' || info.code === 'TIMEOUT', reason: info.code }
  }
  if (!String(text || '').trim()) {
    return { retry: true, escalate: Number(reasoningChars) > 0 || finishReason === 'length', reason: finishReason === 'length' ? 'length' : 'empty' }
  }
  return { retry: false, escalate: false, reason: 'ok' }
}

export function withOperationTimeout(promise, { ms = 120000, signal = null, code = 'TIMEOUT' } = {}) {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve(promise)
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`操作超时（${Math.round(ms / 1000)}s）`)
      error.code = code
      reject(error)
    }, ms)
  })
  const aborted = new Promise((_, reject) => {
    if (!signal) return
    if (signal.aborted) {
      const error = new Error('操作已中止')
      error.name = 'AbortError'
      reject(error)
      return
    }
    signal.addEventListener('abort', () => {
      const error = new Error('操作已中止')
      error.name = 'AbortError'
      reject(error)
    }, { once: true })
  })
  return Promise.race([Promise.resolve(promise), timeout, aborted]).finally(() => { if (timer) clearTimeout(timer) })
}

/**
 * 用统一的失败分类包一层重试。
 * run(attempt, budgetHint) 负责真正调用；budgetHint 为 {escalate:boolean}。
 */
export async function runWithRetry(run, { signal = null, maxAttempts = 2, onRetry = null, budget = null } = {}) {
  let lastError = null
  let currentBudget = budget
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await run(attempt, { budget: currentBudget, escalate: false })
    } catch (error) {
      lastError = error
      const plan = planRetry({ attempt, error, signal, maxAttempts })
      if (!plan.retry) throw error
      if (plan.escalate && currentBudget) currentBudget = escalateBudget(currentBudget)
      if (typeof onRetry === 'function') onRetry({ attempt, code: plan.reason, escalate: plan.escalate })
    }
  }
  throw lastError || new Error('调用失败')
}

/**
 * 对「已经返回但为空」的结果补一次重试（非异常路径）。
 * call(attempt) 必须返回 { text, finishReason?, reasoningChars? }。
 */
export async function ensureNonEmpty(call, { signal = null, maxAttempts = 2, onRetry = null } = {}) {
  let result = await call(1, { escalate: false })
  for (let attempt = 2; attempt <= maxAttempts; attempt += 1) {
    const plan = planRetry({ attempt: attempt - 1, text: result?.text, reasoningChars: result?.reasoningChars, finishReason: result?.finishReason, signal, maxAttempts })
    if (!plan.retry) return result
    if (typeof onRetry === 'function') onRetry({ attempt: attempt - 1, code: plan.reason, escalate: plan.escalate })
    result = await call(attempt, { escalate: plan.escalate })
  }
  return result
}