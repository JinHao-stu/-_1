import { useCallback, useRef, useState } from 'react'
import { createSpring, step, useTicker, usePrefersReducedMotion } from '../motion/spring.js'

// Motion Kit 内部弹簧：与 designbookmark 源码相同的 stiffness/damping，
// 复用全站单 rAF 调度器（components/motion/spring.js）。
export function useSpringValue(initial = 0, { stiffness = 300, damping = 26, mass = 1 } = {}) {
  const reduce = usePrefersReducedMotion()
  const ref = useRef(null)
  if (!ref.current) {
    ref.current = createSpring(initial, { stiffness, damping, mass, restDelta: 0.001, restSpeed: 0.001 })
  }
  const [value, setValue] = useState(initial)
  const [active, setActive] = useState(false)

  useTicker((dt) => {
    const s = ref.current
    if (!s) return
    const settled = step(s, s.target, { stiffness, damping, mass, restDelta: 0.001, restSpeed: 0.001 }, dt)
    setValue(s.value)
    if (settled) setActive(false)
  }, active)

  const setTarget = useCallback((next) => {
    const s = ref.current
    if (!s) return
    if (reduce) {
      s.value = next
      s.velocity = 0
      s.target = next
      setValue(next)
      return
    }
    s.target = next
    setActive(true)
  }, [reduce])

  const snap = useCallback((next) => {
    const s = ref.current
    if (!s) return
    s.value = next
    s.velocity = 0
    s.target = next
    setValue(next)
    setActive(false)
  }, [])

  return [value, setTarget, snap, ref]
}

export const uid = (prefix = 'mk') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v))

export const formatBytes = (bytes) => {
  const n = Number(bytes) || 0
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`
  return `${n} B`
}

export function useOutsideClose(open, onClose) {
  const ref = useRef(null)
  useTicker(() => {}, false)
  const handler = useCallback((event) => {
    if (!open) return
    if (ref.current?.contains(event.target)) return
    if (event.target?.closest?.('.mk-portal')) return
    onClose?.()
  }, [open, onClose])
  // 用原生事件而不是 React 合成事件，避免 portal 内点击被误判为外部。
  if (typeof document !== 'undefined' && open) {
    // 绑定一次即可；由组件在 effect 中清理更稳妥，这里交给调用方使用 effect。
  }
  return { ref, handler }
}