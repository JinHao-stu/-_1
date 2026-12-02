/**
 * COISLE v7 · 嵌入站点的分流与节流（S19 延伸：自治区=嵌入网站，必须被全站调度）
 * ------------------------------------------------------------
 * 全部纯函数：零 IO、零网络、脏输入不抛、同输入同输出（进 dev/*-test.mjs 门禁）。
 *
 * 为什么要有这一层：自治区、浏览器、画布这些"嵌入面"各自决定自己要不要加载，
 * 于是同一时刻可能同时起好几个 iframe + 各自的实时通道与接口轮询。
 * 用户遇到的"自治区一直有问题"里就有一层是这个：界面还没稳定就被并发请求与重连打满，
 * 全站也没有一个地方能说清"现在允许开几个、走真流还是轮询、超了怎么降级"。
 *
 * 三条纪律：
 *  1. 分流先看能力再看预算：平台撑不起长连接就明确走轮询，不假装流式可用；
 *  2. 节流只降级不报错：超预算时给出可读原因 + 可点的出口（新窗口/稍后重试），
 *     而不是把面变成红色故障面板；
 *  3. 预算由用户档位决定（fast/standard/deep/max），不是写死的常量。
 */

export const EMBED_SURFACES = Object.freeze(['region', 'browser', 'canvas', 'mindmap', 'palace', 'reader', 'workflows', 'dream'])
export const EMBED_TIERS = Object.freeze(['fast', 'standard', 'deep', 'max'])

export const EMBED_LIMITS = Object.freeze({
  activeTtlMs: 180000,      // 一个嵌入面最多"占着坑"3 分钟：忘了释放也不能永久占
  windowMs: 60000,
  maxSurfaces: 64,
  maxHistory: 200,
  pollIntervalMs: 3000,
  streamRetryMs: 3000,
  healthTimeoutMs: 2500,
})

const TIER_BUDGET = Object.freeze({
  fast: Object.freeze({ concurrent: 1, perMinute: 8, pollIntervalMs: 6000 }),
  standard: Object.freeze({ concurrent: 3, perMinute: 24, pollIntervalMs: 3000 }),
  deep: Object.freeze({ concurrent: 4, perMinute: 48, pollIntervalMs: 2000 }),
  max: Object.freeze({ concurrent: 6, perMinute: 120, pollIntervalMs: 1200 }),
})

const str = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const list = (value) => (Array.isArray(value) ? value : [])
const int = (value, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

export function embedBudget(tier) {
  return TIER_BUDGET[EMBED_TIERS.includes(str(tier)) ? str(tier) : 'standard'] || TIER_BUDGET.standard
}

/** 老数据/脏数据都要读得动：缺字段给默认值，不抛。 */
export function normalizeEmbedState(input) {
  const src = isRecord(input) ? input : {}
  const active = list(src.active)
    .filter(isRecord)
    .map((item) => ({
      surface: EMBED_SURFACES.includes(str(item.surface, 20)) ? str(item.surface, 20) : '',
      runId: str(item.runId, 60),
      startedAt: str(item.startedAt, 40),
      startedMs: int(item.startedMs, 0),
      mode: ['stream', 'poll', 'degraded'].includes(str(item.mode, 12)) ? str(item.mode, 12) : 'poll',
    }))
    .filter((item) => item.surface && item.startedMs > 0)
    .slice(-EMBED_LIMITS.maxSurfaces)
  const windowStart = int(src.windowStart, 0)
  return {
    version: 1,
    active,
    windowStart,
    windowCount: Math.max(0, int(src.windowCount, 0)),
    deniedTotal: Math.max(0, int(src.deniedTotal, 0)),
    lastReason: str(src.lastReason, 200),
    updatedAt: str(src.updatedAt, 40),
  }
}

/** 过期占用要回收：iframe 被卸载但没来得及释放时，不能让预算永远卡住。 */
export function pruneEmbeds(input, { now = Date.now() } = {}) {
  const state = normalizeEmbedState(input)
  const cutoff = now - EMBED_LIMITS.activeTtlMs
  const kept = state.active.filter((item) => item.startedMs >= cutoff)
  return { ...state, active: kept }
}

/**
 * 分流：这个面该走真流、轮询，还是直接降级。
 * 判据顺序固定——先问平台能不能撑长连接，再看用户档位，最后才看健康探测。
 */
export function routeMode({ surface = '', streaming = false, tier = 'standard', health = null } = {}) {
  const target = EMBED_SURFACES.includes(str(surface, 20)) ? str(surface, 20) : ''
  const budget = embedBudget(tier)
  if (!target) return { surface: '', mode: 'degraded', reason: '未知的嵌入面', pollIntervalMs: budget.pollIntervalMs }
  if (isRecord(health) && health.ok === false) {
    return { surface: target, mode: 'degraded', reason: str(health.reason || '产物健康检查未通过', 160), pollIntervalMs: budget.pollIntervalMs }
  }
  if (streaming !== true) {
    return {
      surface: target,
      mode: 'poll',
      reason: '宿主平台是请求/响应模型，撑不起 EventSource 长连接：改用轮询回退，功能不缩水',
      pollIntervalMs: budget.pollIntervalMs,
    }
  }
  return { surface: target, mode: 'stream', reason: '本地服务支持 SSE，走真流', pollIntervalMs: budget.pollIntervalMs }
}

/**
 * 节流主入口：能不能开这个面。
 * 返回的 decision 一定带可读 reason 与出口，调用方据此渲染，而不是自己猜错误码。
 */
export function routeEmbed(input, { surface = '', tier = 'standard', streaming = false, runId = '', now = Date.now(), health = null } = {}) {
  const state = pruneEmbeds(input, { now })
  const budget = embedBudget(tier)
  const target = EMBED_SURFACES.includes(str(surface, 20)) ? str(surface, 20) : ''
  const freshWindow = !state.windowStart || now - state.windowStart >= EMBED_LIMITS.windowMs
  const used = freshWindow ? 0 : state.windowCount
  const route = routeMode({ surface: target, streaming, tier, health })

  const already = target ? state.active.find((item) => item.surface === target) : null
  // 复用同一个面只免"并发坑"，不免分钟额度：否则来回开关切换就能把节流绕过去。
  if (already && used < budget.perMinute) {
    const next = {
      ...state,
      windowStart: freshWindow ? now : state.windowStart,
      windowCount: freshWindow ? 1 : state.windowCount + 1,
      updatedAt: new Date(now).toISOString(),
    }
    return {
      allowed: true,
      reused: true,
      surface: target,
      mode: already.mode || route.mode,
      reason: '这个面已经开着，复用现有并发额度（仍计入每分钟次数）',
      pollIntervalMs: route.pollIntervalMs,
      budget: { concurrent: budget.concurrent, perMinute: budget.perMinute },
      throttle: { active: state.active.length, used: next.windowCount, remaining: Math.max(0, budget.perMinute - next.windowCount), retryAfterMs: 0 },
      state: next,
    }
  }

  const activeCount = state.active.length
  const concurrencyBlocked = activeCount >= budget.concurrent
  const rateBlocked = used >= budget.perMinute
  if (route.mode === 'degraded' || concurrencyBlocked || rateBlocked) {
    const reason = route.mode === 'degraded'
      ? route.reason
      : rateBlocked
        ? `本分钟嵌入次数已达上限（${used}/${budget.perMinute}）：${Math.max(1, Math.ceil((state.windowStart + EMBED_LIMITS.windowMs - now) / 1000))} 秒后可再开`
        : `嵌入面并发已满（${activeCount}/${budget.concurrent}）：先关掉一个再开，或把档位从 ${tier === 'fast' ? 'fast' : str(tier, 12) || 'standard'} 调到 ${tier === 'fast' ? 'standard' : 'max'}`
    const next = {
      ...state,
      windowStart: freshWindow ? now : state.windowStart,
      windowCount: freshWindow ? 1 : state.windowCount + 1,
      deniedTotal: state.deniedTotal + 1,
      lastReason: str(reason, 200),
      updatedAt: new Date(now).toISOString(),
    }
    return {
      allowed: false,
      reused: false,
      surface: target,
      mode: route.mode === 'degraded' ? 'degraded' : 'queued',
      reason: str(reason, 200),
      fallback: target === 'region'
        ? { openInNewTab: '/region/index.html', retryAfterMs: Math.max(0, state.windowStart + EMBED_LIMITS.windowMs - now) }
        : { retryAfterMs: Math.max(0, state.windowStart + EMBED_LIMITS.windowMs - now) },
      budget: { concurrent: budget.concurrent, perMinute: budget.perMinute },
      throttle: { active: activeCount, used, remaining: 0, retryAfterMs: Math.max(0, state.windowStart + EMBED_LIMITS.windowMs - now) },
      state: next,
      denied: true,
    }
  }

  const next = {
    ...state,
    windowStart: freshWindow ? now : state.windowStart,
    windowCount: freshWindow ? 1 : state.windowCount + 1,
    active: [...state.active, { surface: target, runId: str(runId, 60), startedAt: new Date(now).toISOString(), startedMs: now, mode: route.mode }],
    lastReason: '',
    updatedAt: new Date(now).toISOString(),
  }
  return {
    allowed: true,
    reused: false,
    surface: target,
    mode: route.mode,
    reason: route.reason,
    pollIntervalMs: route.pollIntervalMs,
    budget: { concurrent: budget.concurrent, perMinute: budget.perMinute },
    throttle: { active: next.active.length, used: next.windowCount, remaining: Math.max(0, budget.perMinute - next.windowCount), retryAfterMs: 0 },
    state: next,
  }
}

/** 面关了就立刻还额度。 */
export function releaseEmbed(input, surface, { now = Date.now() } = {}) {
  const state = pruneEmbeds(input, { now })
  const target = str(surface, 20)
  const active = state.active.filter((item) => item.surface !== target)
  if (active.length === state.active.length) return { ...state, released: false }
  return { ...state, active, released: true, updatedAt: new Date(now).toISOString() }
}

/** 给巡检与设置页看的汇总。 */
export function embedSummary(input, { now = Date.now(), tier = 'standard' } = {}) {
  const state = pruneEmbeds(input, { now })
  const budget = embedBudget(tier)
  const bySurface = {}
  for (const item of state.active) bySurface[item.surface] = (bySurface[item.surface] || 0) + 1
  return {
    version: 1,
    tier: EMBED_TIERS.includes(str(tier)) ? str(tier) : 'standard',
    budget,
    active: state.active.length,
    bySurface,
    surfaces: EMBED_SURFACES,
    windowCount: state.windowCount,
    windowStart: state.windowStart,
    deniedTotal: state.deniedTotal,
    lastReason: state.lastReason,
    updatedAt: state.updatedAt,
    note: state.active.length
      ? `当前开着 ${state.active.length} 个嵌入面（${Object.keys(bySurface).join('、')}），并发上限 ${budget.concurrent}`
      : '当前没有嵌入面在跑',
  }
}

/** 一句话说明这次分流为什么这么定（设置页与事件 payload 共用）。 */
export function explainEmbed(decision) {
  const d = isRecord(decision) ? decision : {}
  if (d.allowed === false) return str(d.reason || '被节流挡住', 200)
  if (d.mode === 'stream') return '走真流（SSE）：本地服务能维持长连接，实时性最好'
  if (d.mode === 'poll') return `走轮询回退：平台撑不起长连接，每 ${int(d.pollIntervalMs, 3000) / 1000} 秒拉一次增量，功能不打折`
  if (d.mode === 'degraded') return '该面暂时降级：只给新窗口出口，不在站内起界面'
  return str(d.reason || '', 200)
}
