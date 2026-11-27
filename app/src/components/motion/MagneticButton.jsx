import React, { useEffect, useRef, useState } from 'react'
import { SPRINGS, createSpring, tickSpring, usePrefersReducedMotion, useTicker } from './spring.js'
import './MagneticButton.css'

/**
 * MagneticButton — 指针靠近时按钮与文字分层偏移；空闲时一只幽灵光标绕按钮巡游。
 *
 * 用法：
 *   <MagneticButton onClick={handle}>开始复习</MagneticButton>
 *   <MagneticButton tone="ghost" size="sm">次要操作</MagneticButton>
 */
export default function MagneticButton({
  children,
  onClick,
  className = '',
  tone = 'accent',
  size = 'md',
  radius = 96,
  strength = 0.3,
  ghost = true,
  disabled = false,
  type = 'button',
  ...rest
}) {
  const reduce = usePrefersReducedMotion()
  const wrapRef = useRef(null)
  const btnRef = useRef(null)
  const labelRef = useRef(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [idleGhost, setIdleGhost] = useState(false)
  const [ticking, setTicking] = useState(false)

  const springsRef = useRef({
    bx: createSpring(0, SPRINGS.pixel),
    by: createSpring(0, SPRINGS.pixel),
    lx: createSpring(0, SPRINGS.pixel),
    ly: createSpring(0, SPRINGS.pixel),
  })
  const targetsRef = useRef({ bx: 0, by: 0, lx: 0, ly: 0 })

  const apply = () => {
    const springs = springsRef.current
    if (btnRef.current) {
      btnRef.current.style.transform = `translate3d(${springs.bx.value.toFixed(2)}px, ${springs.by.value.toFixed(2)}px, 0)`
    }
    if (labelRef.current) {
      labelRef.current.style.transform = `translate3d(${springs.lx.value.toFixed(2)}px, ${springs.ly.value.toFixed(2)}px, 0)`
    }
  }

  useTicker((dt) => {
    const springs = springsRef.current
    const results = [
      tickSpring(springs.bx, dt),
      tickSpring(springs.by, dt),
      tickSpring(springs.lx, dt),
      tickSpring(springs.ly, dt),
    ]
    apply()
    const targets = targetsRef.current
    if (results.every(Boolean) && targets.bx === 0 && targets.by === 0 && targets.lx === 0 && targets.ly === 0) {
      setTicking(false)
    }
  }, ticking)

  useEffect(() => {
    if (reduce || disabled || typeof window === 'undefined') return undefined
    const onMove = (event) => {
      if (event.pointerType === 'touch') return
      const el = btnRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const dx = event.clientX - cx
      const dy = event.clientY - cy
      const distance = Math.hypot(dx, dy)
      const reach = Math.max(radius, Math.max(rect.width, rect.height) / 2 + 24)
      const pull = distance < reach ? (1 - distance / reach) * strength : 0
      const bx = dx * pull
      const by = dy * pull
      const lx = dx * pull * 1.75
      const ly = dy * pull * 1.75
      targetsRef.current = { bx, by, lx, ly }
      const springs = springsRef.current
      springs.bx.target = bx
      springs.by.target = by
      springs.lx.target = lx
      springs.ly.target = ly
      const moving =
        Math.abs(springs.bx.value) > 0.1 || Math.abs(springs.by.value) > 0.1 ||
        Math.abs(springs.lx.value) > 0.1 || Math.abs(springs.ly.value) > 0.1
      if (pull > 0 || moving) setTicking(true)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => window.removeEventListener('pointermove', onMove)
  }, [radius, strength, reduce, disabled])

  // 空闲 1.8s 后幽灵光标出现；键盘聚焦或悬停时隐藏。
  useEffect(() => {
    if (!ghost || reduce || hovered || focused) {
      setIdleGhost(false)
      return undefined
    }
    const timer = setTimeout(() => setIdleGhost(true), 1800)
    return () => clearTimeout(timer)
  }, [ghost, reduce, hovered, focused])

  return (
    <span className={`magnetic-wrap ${className}`.trim()} ref={wrapRef}>
      {ghost && !reduce ? (
        <svg
          className={`mb-ghost${idleGhost ? ' is-on' : ''}`}
          width="20"
          height="22"
          viewBox="0 0 20 22"
          aria-hidden="true"
        >
          <path
            d="M3 2.5 L16 13.2 L9.9 14.2 L13.3 19.6 L10.6 21.1 L7.2 15.7 L3 19.3 Z"
            fill="var(--bg-1)"
            stroke="var(--accent)"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
      <button
        ref={btnRef}
        type={type}
        className={`magnetic-btn mb-tone-${tone} mb-size-${size}${disabled ? ' is-disabled' : ''}`}
        onClick={onClick}
        disabled={disabled}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...rest}
      >
        <span className="mb-label" ref={labelRef}>{children}</span>
        <span className="mb-shine" aria-hidden="true" />
      </button>
    </span>
  )
}