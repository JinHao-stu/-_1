import React, { useCallback, useEffect, useId, useRef } from 'react'
import { AlertCircle } from 'lucide-react'
import './shake.css'

/**
 * 表单错误抖动：只动 translateX，每段幅度递减，结束回原位。
 * 参数按「Medium 距离 / Medium 次数 / Normal 速度」取值：
 *   distance 10px · 6 段摆动（3 个来回）· 360ms · 每段幅度 ×0.7
 * 使用 Web Animations API（el.animate），每次调用先 cancel 再重播，
 * 因而「再次失败」会重新触发；prefers-reduced-motion 时直接跳过动画。
 */
const SHAKE_PRESET = Object.freeze({
  distance: 10,
  iterations: 6,
  duration: 360,
  decay: 0.7,
})

const reducedMotion = () => (
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches
)

export function useShake({
  distance = SHAKE_PRESET.distance,
  iterations = SHAKE_PRESET.iterations,
  duration = SHAKE_PRESET.duration,
  decay = SHAKE_PRESET.decay,
} = {}) {
  const ref = useRef(null)
  const animationRef = useRef(null)

  const shake = useCallback(() => {
    const node = ref.current
    if (!node || typeof node.animate !== 'function' || reducedMotion()) return false
    animationRef.current?.cancel()
    const steps = Math.max(2, iterations)
    const frames = [{ transform: 'translateX(0)', offset: 0 }]
    let amplitude = Math.abs(distance)
    for (let i = 0; i < steps; i += 1) {
      const direction = i % 2 === 0 ? 1 : -1
      frames.push({
        transform: `translateX(${(direction * amplitude).toFixed(2)}px)`,
        offset: (i + 1) / (steps + 1),
      })
      amplitude *= decay
    }
    frames.push({ transform: 'translateX(0)', offset: 1 })
    animationRef.current = node.animate(frames, { duration, easing: 'ease-out' })
    return true
  }, [distance, iterations, duration, decay])

  useEffect(() => () => animationRef.current?.cancel(), [])

  return { ref, shake }
}

/**
 * 错误字段容器：红框 + 明确错误文案 + 抖动。
 *
 * <ShakeField label="API Key" hint="…" error={message} trigger={failureCount}>
 *   {(a11y) => <input className="ui-input" {...a11y} />}
 * </ShakeField>
 *
 * trigger 变化且 error 非空时重播抖动；error 只负责红框与文案，
 * 因此 prefers-reduced-motion 下仍保留可读的错误信息。
 */
export default function ShakeField({
  label,
  hint,
  error,
  trigger = 0,
  className = '',
  children,
}) {
  const { ref, shake } = useShake()
  const fieldId = useId()
  const errorId = useId()
  const previous = useRef({ trigger, error })

  useEffect(() => {
    const changed = previous.current.trigger !== trigger || previous.current.error !== error
    previous.current = { trigger, error }
    if (changed && error) {
      shake()
      // 错误出现在可滚动容器底部时，保证红框与文案实际可见
      ref.current?.scrollIntoView?.({
        block: 'nearest',
        behavior: reducedMotion() ? 'auto' : 'smooth',
      })
    }
  }, [trigger, error, shake])

  const a11y = error
    ? { id: fieldId, 'aria-invalid': true, 'aria-describedby': errorId }
    : { id: fieldId }

  return (
    <div ref={ref} className={`ui-field shake-field${error ? ' has-error' : ''}${className ? ` ${className}` : ''}`}>
      {label ? <label className="ui-field-label" htmlFor={fieldId}>{label}</label> : null}
      {typeof children === 'function' ? children(a11y) : children}
      {error ? (
        <span className="ui-field-error" id={errorId} role="alert">
          <AlertCircle size={12} aria-hidden="true" />
          <span>{error}</span>
        </span>
      ) : hint ? <span className="ui-field-hint">{hint}</span> : null}
    </div>
  )
}