/**
 * 嵌入面的客户端额度管理（S19 延伸）
 * ------------------------------------------------------------
 * 服务端 /api/embed/policy 决定"能不能开、走真流还是轮询、超了怎么降级"。
 * 这一层负责服务端做不到的三件事：
 *  1. 去重：同一面的重复进入只申请一次，否则来回切换会把自己限流掉；
 *  2. 只在真的离开页面时归还额度。引用归零不等于面被关掉——React 严格模式、
 *     路由切换与懒加载都会造成 卸载→再挂载 的中间态，按归零上报会出现
 *     "界面明明开着、服务端额度已还掉"的假账（节流与巡检都读错）；
 *     没还上的那份由服务端 TTL（3 分钟）兜底回收。
 *  3. 问不到调度层时按放行处理并说明原因：可用性判断不能变成新的故障源。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'

const text = (value, max = 200) => String(value ?? '').slice(0, max)
const keyOf = (surface) => text(surface, 20) || 'unknown'

const entries = new Map()
const goodbyes = new Set()

function entryFor(surface) {
  const key = keyOf(surface)
  if (!entries.has(key)) entries.set(key, { decision: null, pending: null })
  return entries.get(key)
}

function shape(data) {
  return {
    allowed: data?.allowed === true,
    reused: data?.reused === true,
    mode: text(data?.mode, 12),
    reason: text(data?.reason || data?.note, 200),
    note: text(data?.note, 200),
    pollIntervalMs: Number(data?.pollIntervalMs || data?.throttle?.retryAfterMs || 0),
    retryAfterMs: Number(data?.throttle?.retryAfterMs || 0),
    budget: data?.budget || null,
    throttle: data?.throttle || null,
    fallback: data?.fallback || null,
    checkedAt: Date.now(),
  }
}

/**
 * 取得这个面的额度决策：已有缓存就复用（不打网络、不重复计入分钟额度）。
 * @param {{ tier?: string, health?: object, force?: boolean }} options
 */
export function ensureEmbedSlot(surface, { tier = '', health = null, force = false } = {}) {
  const entry = entryFor(surface)
  if (!force && entry.decision) return Promise.resolve(entry.decision)
  if (entry.pending) return entry.pending
  const request = api('/api/embed/policy', {
    method: 'POST',
    body: { action: 'acquire', surface: keyOf(surface), ...(tier ? { tier } : {}), ...(health ? { health } : {}) },
  })
    .then((data) => {
      const decision = shape(data)
      entry.decision = decision
      entry.pending = null
      return decision
    })
    .catch((error) => {
      const decision = {
        allowed: true,
        mode: 'unknown',
        reason: `调度层未应答（${text(error?.message || error, 80)}），按本地默认加载`,
        note: '',
        pollIntervalMs: 0,
        retryAfterMs: 0,
        unknown: true,
        checkedAt: Date.now(),
      }
      entry.decision = decision
      entry.pending = null
      return decision
    })
  entry.pending = request
  return request
}

/** 真的离开页面时才还额度。 */
export function releaseEmbedSlot(surface) {
  const key = keyOf(surface)
  const entry = entryFor(key)
  const had = Boolean(entry.decision)
  entry.decision = null
  entry.pending = null
  if (!had) return Promise.resolve({ ok: true, skipped: true })
  return api('/api/embed/policy', { method: 'POST', body: { action: 'release', surface: key } }).catch(() => null)
}

/** 组件外也能用：确保额度并注册"离开页面才归还"。同一个面重复调用不会重复申请。 */
export function holdEmbedSlot(surface, options = {}) {
  watchPageExit(surface)
  return ensureEmbedSlot(surface, options)
}

export function lastEmbedDecision(surface) {
  return entryFor(surface).decision || null
}

/** 非组件代码（事件回调里）用：现在能不能加载这个面。未探测过时按可以处理，别把首次操作卡住。 */
export function embedSlotAllows(surface) {
  const decision = lastEmbedDecision(surface)
  return !decision || decision.allowed === true
}

function watchPageExit(surface) {
  const key = keyOf(surface)
  if (goodbyes.has(key)) return () => {}
  const goodbye = () => { releaseEmbedSlot(key) }
  goodbyes.add(key)
  window.addEventListener('pagehide', goodbye, { once: true })
  return () => {
    goodbyes.delete(key)
    window.removeEventListener('pagehide', goodbye)
  }
}

/**
 * React 侧用法：挂载即申请（有缓存就复用），离开页面才归还。
 * denied 时界面必须自己给出可读出口（新窗口 / 稍后重试），不要渲染空白。
 */
export function useEmbedSlot(surface, { tier = '', health = null, disabled = false } = {}) {
  const [decision, setDecision] = useState(() => lastEmbedDecision(surface))
  const [checking, setChecking] = useState(() => !lastEmbedDecision(surface))
  const [nonce, setNonce] = useState(0)
  const nameRef = useRef(surface)
  nameRef.current = surface
  const optionsRef = useRef({ tier, health })
  optionsRef.current = { tier, health }

  useEffect(() => {
    // 宿主已经把这一面关掉（例如站长封禁自治区）：不发额度请求、不挂退出监听，
    // 否则会看到一个假的"已限流"面板，还会持续占用全站并发额度。
    if (disabled) {
      setDecision({ allowed: false, surface: nameRef.current, blocked: true, mode: 'blocked', reason: '宿主已关闭这一面，未申请额度' })
      setChecking(false)
      return undefined
    }
    let cancelled = false
    const unwatch = watchPageExit(nameRef.current)
    setChecking(!lastEmbedDecision(nameRef.current))
    ensureEmbedSlot(nameRef.current, optionsRef.current).then((result) => {
      if (cancelled) return
      setDecision(result)
      setChecking(false)
    })
    return () => { cancelled = true; unwatch() }
  }, [nonce, disabled])

  const retry = useCallback(() => {
    const entry = entryFor(nameRef.current)
    entry.decision = null
    entry.pending = null
    setDecision(null)
    setNonce((value) => value + 1)
  }, [])

  return {
    checking,
    decision,
    allowed: decision ? decision.allowed === true : true,
    mode: decision?.mode || '',
    reason: decision?.reason || '',
    note: decision?.note || '',
    retryAfterMs: Number(decision?.retryAfterMs || 0),
    pollIntervalMs: Number(decision?.pollIntervalMs || 0),
    retry,
  }
}
