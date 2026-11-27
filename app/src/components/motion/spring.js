// 微动效共用底座：单 rAF 调度器 + 阻尼弹簧 + 降级检测。
// 设计约束：
//  1) 全站微动效共享一个 requestAnimationFrame 循环（S），不在每个组件各起一个；
//  2) 页面隐藏时暂停，避免后台耗电；
//  3) prefers-reduced-motion 由各组件调用 usePrefersReducedMotion / prefersReduced 降级为瞬时状态；
//  4) 数值积分用固定子步长，保证高刚度弹簧稳定，不依赖帧率。
import { useEffect, useRef, useState } from 'react'

export const clamp = (value, min = 0, max = 1) => (value < min ? min : value > max ? max : value)
export const lerp = (a, b, t) => a + (b - a) * t

/** 弹簧参数：stiffness 刚度、damping 阻尼、mass 质量、restDelta/restSpeed 静止阈值。 */
export function tune(overrides = {}) {
  return {
    stiffness: 260,
    damping: 26,
    mass: 1,
    restDelta: 0.01,
    restSpeed: 0.05,
    ...overrides,
  }
}

export const SPRINGS = Object.freeze({
  gentle: tune({ stiffness: 120, damping: 20 }),
  snappy: tune({ stiffness: 260, damping: 26 }),
  bouncy: tune({ stiffness: 320, damping: 18 }),
  soft: tune({ stiffness: 88, damping: 16 }),
  stiff: tune({ stiffness: 420, damping: 32 }),
  // 像素级目标需要更宽的静止阈值，否则会永远差 0.01px
  pixel: tune({ stiffness: 220, damping: 24, restDelta: 0.15, restSpeed: 0.4 }),
})

/** 创建弹簧状态对象；用 tickSpring 推进。 */
export function createSpring(value = 0, config = SPRINGS.snappy) {
  return { value, target: value, velocity: 0, config: tune(config) }
}

const MAX_SUBSTEP = 1 / 120

/** 半隐式欧拉积分；返回是否已静止（静止时直接吸附到目标）。 */
export function step(state, target, config, dt) {
  const cfg = config || state.config || tune()
  let remaining = clamp(dt, 0, 0.064)
  while (remaining > 0) {
    const h = Math.min(remaining, MAX_SUBSTEP)
    const force = -cfg.stiffness * (state.value - target) - cfg.damping * state.velocity
    state.velocity += (force / (cfg.mass || 1)) * h
    state.value += state.velocity * h
    remaining -= h
  }
  const settled =
    Math.abs(state.value - target) < (cfg.restDelta ?? 0.01) &&
    Math.abs(state.velocity) < (cfg.restSpeed ?? 0.05)
  if (settled) {
    state.value = target
    state.velocity = 0
  }
  return settled
}

/** 推进一个弹簧对象到自己的 target。 */
export function tickSpring(spring, dt) {
  return step(spring, spring.target, spring.config, dt)
}

/* ------------------------------------------------------------------ */
/* 单 rAF 调度器                                                       */
/* ------------------------------------------------------------------ */

const listeners = new Set()
let rafId = 0
let lastTime = 0

function frame(time) {
  rafId = 0
  const dt = lastTime ? clamp((time - lastTime) / 1000, 0, 0.05) : 1 / 60
  lastTime = time
  for (const listener of [...listeners]) {
    try { listener(dt, time) } catch { /* 单个订阅异常不影响其它动效 */ }
  }
  if (listeners.size) schedule()
}

function schedule() {
  if (rafId || typeof requestAnimationFrame === 'undefined') return
  if (typeof document !== 'undefined' && document.hidden) return
  rafId = requestAnimationFrame(frame)
}

function resume() {
  lastTime = 0
  schedule()
}

export const S = {
  /** 订阅逐帧回调，返回取消函数。 */
  add(listener) {
    listeners.add(listener)
    lastTime = 0
    schedule()
    return () => {
      listeners.delete(listener)
      if (!listeners.size && rafId && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }
  },
  get size() { return listeners.size },
  /** 目标变化时调用，重置时间基准立即排帧。 */
  poke: resume,
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(rafId)
      rafId = 0
    } else {
      resume()
    }
  })
}

/* ------------------------------------------------------------------ */
/* React 工具                                                          */
/* ------------------------------------------------------------------ */

/** 逐帧回调；active=false 时退订，保证不参与共享循环的空转。 */
export function useTicker(callback, active = true) {
  const ref = useRef(callback)
  ref.current = callback
  useEffect(() => {
    if (!active) return undefined
    return S.add((dt, time) => ref.current(dt, time))
  }, [active])
}

const REDUCE_QUERY = '(prefers-reduced-motion: reduce)'

export function prefersReduced() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try { return window.matchMedia(REDUCE_QUERY).matches } catch { return false }
}

export function usePrefersReducedMotion() {
  const [reduce, setReduce] = useState(prefersReduced)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia(REDUCE_QUERY)
    const onChange = () => setReduce(mq.matches)
    if (mq.addEventListener) mq.addEventListener('change', onChange)
    else if (mq.addListener) mq.addListener(onChange)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange)
      else if (mq.removeListener) mq.removeListener(onChange)
    }
  }, [])
  return reduce
}

/** 读取设计 token（canvas 绘制等无法直接用 CSS 变量的场景）。 */
export function cssToken(name, fallback = '') {
  if (typeof window === 'undefined') return fallback
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return value || fallback
  } catch { return fallback }
}