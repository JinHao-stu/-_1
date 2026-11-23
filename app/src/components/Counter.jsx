import React, { useEffect, useMemo, useRef } from 'react'
import {
  animate, motion, useInView, useMotionValue, useReducedMotion, useTransform,
} from 'framer-motion'

/**
 * Counter — ReactBits 风格的滚动数字。
 *
 * props:
 *  - value       目标数值（真实数据；null/undefined 视为 0）
 *  - duration    动画时长（秒），默认 1.4
 *  - prefix      前缀文本
 *  - suffix      后缀文本（如「 篇」「%」）
 *  - decimals    小数位，默认 0
 *  - separator   千分位分隔符，默认 ','；传 '' 关闭分组
 *  - startOnView 是否进入视口后开始，默认 true
 *  - className / style
 *  - ariaLabel   无障碍标签（缺省时用终值生成）
 *
 * 细节：spring-less 的缓动 rAF（framer-motion animate），tabular-nums 防抖动；
 * prefers-reduced-motion 时直接落到终值，不做数字滚动。
 */
export default function Counter({
  value = 0,
  duration = 1.4,
  prefix = '',
  suffix = '',
  decimals = 0,
  separator = ',',
  startOnView = true,
  className = '',
  style,
  ariaLabel,
}) {
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, margin: '-32px' })
  const reduceMotion = useReducedMotion()
  const target = Number.isFinite(Number(value)) ? Number(value) : 0
  const safeDecimals = Math.max(0, Math.min(4, Math.round(decimals)))
  const motionValue = useMotionValue(reduceMotion ? target : 0)

  const formatter = useMemo(() => {
    const base = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: safeDecimals,
      maximumFractionDigits: safeDecimals,
      useGrouping: separator !== '',
    })
    return (n) => {
      const text = base.format(Number.isFinite(n) ? n : 0)
      return separator && separator !== ',' ? text.replace(/,/g, separator) : text
    }
  }, [safeDecimals, separator])

  const text = useTransform(motionValue, (n) => `${prefix}${formatter(n)}${suffix}`)
  const finalLabel = ariaLabel || `${prefix}${formatter(target)}${suffix}`
  const shouldRun = !startOnView || inView || Boolean(reduceMotion)

  useEffect(() => {
    if (!shouldRun) return undefined
    if (reduceMotion) {
      motionValue.set(target)
      return undefined
    }
    const controls = animate(motionValue, target, {
      duration: Math.max(0.12, duration),
      ease: [0.16, 1, 0.3, 1],
    })
    return () => controls.stop()
  }, [shouldRun, target, duration, motionValue, reduceMotion])

  return (
    <span
      ref={ref}
      className={className}
      style={{ fontVariantNumeric: 'tabular-nums', display: 'inline-block', ...style }}
    >
      <motion.span aria-hidden="true" style={{ fontVariantNumeric: 'inherit' }}>{text}</motion.span>
      <span
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
          whiteSpace: 'nowrap',
          border: 0,
        }}
      >
        {finalLabel}
      </span>
    </span>
  )
}