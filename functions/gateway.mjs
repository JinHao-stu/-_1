// ============================================================
// 网关闸门 · 委派扇出的全局护栏
// ------------------------------------------------------------
// 为什么必须存在：多代理的协调开销随拓扑超线性增长，扇出数一放大，
// 成本与失败率一起炸；而边缘函数没有常驻队列，只能把「限流」做成
// 每次请求时的确定性算术：读一个滚动窗口，超了就降档，不排队、不拒绝用户。
// 这里只做算术与判定，不发消息、不起线程；窗口状态由调用方存进文档。
// ============================================================

import { resolveTurnBudget, BUDGET_TIERS } from './supervisor.mjs'

export const GATEWAY_LIMITS = Object.freeze({
  windowMs: 60_000,
  records: 400,
  siteConcurrent: 12,
  siteFanoutPerMinute: 24,
  userFanoutPerMinute: 8,
  runTtlMs: 180_000,
})

const text = (value, max = 100) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const int = (value, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : fallback
}
const atMs = (value, fallback = 0) => {
  const t = Date.parse(value ?? '')
  return Number.isFinite(t) ? t : fallback
}

/** 缺字段一律给空窗口：老数据没有这一栏也要能读。 */
export function normalizeGateway(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const dispatches = (Array.isArray(source.dispatches) ? source.dispatches : [])
    .slice(-GATEWAY_LIMITS.records)
    .map((item) => ({
      id: text(item?.id, 80),
      ownerId: text(item?.ownerId, 80),
      at: text(item?.at, 40),
      tier: BUDGET_TIERS.includes(text(item?.tier)) ? text(item?.tier) : 'standard',
      fanout: int(item?.fanout),
      running: item?.running === true,
    }))
    .filter((item) => item.id)
  const activeRuns = (Array.isArray(source.activeRuns) ? source.activeRuns : [])
    .slice(-GATEWAY_LIMITS.records)
    .map((item) => ({
      runId: text(item?.runId, 80),
      ownerId: text(item?.ownerId, 80),
      startedAt: text(item?.startedAt, 40),
      expiresAt: text(item?.expiresAt, 40),
      fanout: int(item?.fanout),
    }))
    .filter((item) => item.runId)
  return { version: 1, dispatches, activeRuns, updatedAt: text(source.updatedAt, 40) }
}

function withinWindow(items, now, windowMs) {
  const from = now - windowMs
  return items.filter((item) => {
    const t = atMs(item.at || item.startedAt, NaN)
    return Number.isFinite(t) && t >= from && t <= now
  })
}

/** 过期 Run 直接算结束：没有常驻 worker，超时回收只能靠读时判定。 */
export function pruneGateway(input, { now = Date.now() } = {}) {
  const state = normalizeGateway(input)
  const activeRuns = state.activeRuns.filter((run) => atMs(run.expiresAt, now) > now)
  const dispatches = state.dispatches.slice(-GATEWAY_LIMITS.records)
  return { ...state, activeRuns, dispatches, updatedAt: new Date(now).toISOString() }
}

export function gatewayLoad(input, { now = Date.now(), windowMs = GATEWAY_LIMITS.windowMs } = {}) {
  const state = pruneGateway(input, { now })
  const recent = withinWindow(state.dispatches, now, windowMs)
  const siteFanout = recent.reduce((sum, item) => sum + item.fanout, 0)
  const userFanouts = recent.reduce((acc, item) => {
    acc[item.ownerId] = (acc[item.ownerId] || 0) + item.fanout
    return acc
  }, {})
  return {
    siteConcurrent: state.activeRuns.length,
    siteFanoutPerMinute: siteFanout,
    userFanouts,
    windowMs,
    at: new Date(now).toISOString(),
  }
}

/**
 * 授权判定：超预算就**降档**，不是拒绝。
 * 用户选极深但站点已经拥挤时，给他标准档并说明原因，比报错或卡死都好。
 */
export function authorizeDispatch(input, { ownerId = '', tier = 'standard', tasks = 0, now = Date.now(), limits = {} } = {}) {
  const caps = { ...GATEWAY_LIMITS, ...limits }
  const state = pruneGateway(input, { now })
  const load = gatewayLoad(state, { now, windowMs: caps.windowMs })
  const requested = resolveTurnBudget(tier, { siteMax: 'max' })
  const userRecent = (load.userFanouts[ownerId] || 0) + int(tasks)
  const siteRecent = load.siteFanoutPerMinute + int(tasks)
  const reasons = []

  let chosen = requested
  const downgrade = (nextTier, reason) => {
    if (BUDGET_TIERS.indexOf(nextTier) < BUDGET_TIERS.indexOf(chosen.tier)) chosen = resolveTurnBudget(nextTier, { siteMax: 'max' })
    if (!reasons.includes(reason)) reasons.push(reason)
  }

  if (load.siteConcurrent >= caps.siteConcurrent) downgrade('standard', `站点并发 worker 已达 ${load.siteConcurrent}/${caps.siteConcurrent}`)
  if (siteRecent > caps.siteFanoutPerMinute) downgrade('fast', `站点本分钟扇出 ${siteRecent}/${caps.siteFanoutPerMinute}`)
  if (userRecent > caps.userFanoutPerMinute) downgrade('fast', `你的账号本分钟扇出 ${userRecent}/${caps.userFanoutPerMinute}`)

  const allowedFanout = Math.max(0, Math.min(chosen.fanout, caps.userFanoutPerMinute - (load.userFanouts[ownerId] || 0)))
  return {
    ok: reasons.length === 0,
    requestedTier: requested.tier,
    tier: chosen.tier,
    fanout: allowedFanout,
    rounds: chosen.rounds,
    throttled: reasons.length > 0,
    reasons,
    load: { siteConcurrent: load.siteConcurrent, siteFanoutPerMinute: load.siteFanoutPerMinute, userFanoutPerMinute: userRecent },
    retryAfterMs: reasons.length ? Math.max(1000, caps.windowMs - (now % caps.windowMs)) : 0,
  }
}

/** 记账：一次派单写一条窗口记录，并登记一个带 TTL 的活跃 Run。 */
export function recordDispatch(input, { ownerId = '', runId = '', tier = 'standard', fanout = 0, now = Date.now(), ttlMs = GATEWAY_LIMITS.runTtlMs } = {}) {
  const state = pruneGateway(input, { now })
  const id = text(runId || `gw_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`, 80)
  const at = new Date(now).toISOString()
  state.dispatches = [...state.dispatches, { id, ownerId: text(ownerId, 80), at, tier: BUDGET_TIERS.includes(tier) ? tier : 'standard', fanout: int(fanout), running: true }]
    .slice(-GATEWAY_LIMITS.records)
  state.activeRuns = [...state.activeRuns, { runId: id, ownerId: text(ownerId, 80), startedAt: at, expiresAt: new Date(now + Math.max(1000, int(ttlMs))).toISOString(), fanout: int(fanout) }]
    .slice(-GATEWAY_LIMITS.records)
  state.updatedAt = at
  return state
}

/** Run 收束时释放并发额度；没释放也会被 TTL 兜住。 */
export function closeRun(input, runId, { now = Date.now() } = {}) {
  const state = pruneGateway(input, { now })
  const id = text(runId, 80)
  state.activeRuns = state.activeRuns.filter((run) => run.runId !== id)
  state.dispatches = state.dispatches.map((item) => (item.id === id ? { ...item, running: false } : item))
  state.updatedAt = new Date(now).toISOString()
  return state
}

export function gatewaySummary(input, { now = Date.now() } = {}) {
  const load = gatewayLoad(input, { now })
  return {
    siteConcurrent: load.siteConcurrent,
    siteFanoutPerMinute: load.siteFanoutPerMinute,
    activeRuns: pruneGateway(input, { now }).activeRuns.length,
    windowMs: load.windowMs,
  }
}
