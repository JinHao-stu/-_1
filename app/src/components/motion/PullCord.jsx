import React, { useEffect, useRef, useState } from 'react'
import { Lightbulb } from 'lucide-react'
import { clamp, createSpring, tickSpring, tune, usePrefersReducedMotion, useTicker } from './spring.js'
import { writeScoped } from '../../lib/owner-scope.js'
import './PullCord.css'

const BASE_ROPE = 42
const THRESHOLD = 54

function applyTheme(next) {
  document.documentElement.setAttribute('data-theme', next)
  try { writeScoped('coisle.theme', next) } catch { /* storage unavailable */ }
  try { window.dispatchEvent(new CustomEvent('coisle:theme', { detail: { theme: next } })) } catch { /* ignore */ }
}

/**
 * PullCord — 拉绳开关灯，整页明暗切换（clip-path 从灯泡扩散）。
 * 组件自己应用主题并写入 localStorage「coisle.theme」，同时通过 onFlip 通知父级。
 *
 * 用法（设置页「外观」彩蛋）：
 *   <PullCord onFlip={(theme) => console.log(theme)} />
 */
export default function PullCord({ onFlip, disabled = false, className = '' }) {
  const reduce = usePrefersReducedMotion()
  const [isDark, setIsDark] = useState(() => typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark')
  const [ticking, setTicking] = useState(false)
  const figureRef = useRef(null)
  const knobRef = useRef(null)
  const ropeRef = useRef(null)
  const dragRef = useRef({ active: false, startY: 0, moved: 0 })
  const suppressClickRef = useRef(false)
  const lastFlipRef = useRef(0)
  const timersRef = useRef([])
  const overlayRef = useRef(null)
  const springRef = useRef(createSpring(0, tune({ stiffness: 240, damping: 23, restDelta: 0.12, restSpeed: 0.6 })))

  useEffect(() => {
    const read = () => setIsDark(document.documentElement.getAttribute('data-theme') === 'dark')
    read()
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      observer.disconnect()
      timersRef.current.forEach((timer) => clearTimeout(timer))
      overlayRef.current?.remove()
      overlayRef.current = null
    }
  }, [])

  useTicker((dt) => {
    const spring = springRef.current
    const settled = tickSpring(spring, dt)
    const y = Math.max(0, spring.value)
    if (knobRef.current) knobRef.current.style.transform = `translate(-50%, ${y.toFixed(2)}px)`
    if (ropeRef.current) ropeRef.current.style.height = `${BASE_ROPE + y}px`
    if (settled) setTicking(false)
  }, ticking)

  const setTarget = (value) => {
    springRef.current.target = clamp(value, 0, 120)
    setTicking(true)
  }

  const flip = () => {
    if (disabled) return
    const now = Date.now()
    if (now - lastFlipRef.current < 700) return
    lastFlipRef.current = now
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
    const next = current === 'dark' ? 'light' : 'dark'

    if (reduce || typeof document === 'undefined') {
      applyTheme(next)
      onFlip?.(next)
      return
    }

    const figure = figureRef.current
    const rect = figure ? figure.getBoundingClientRect() : { left: window.innerWidth / 2, top: 40, width: 0, height: 0 }
    const x = rect.left + rect.width / 2
    const y = rect.top + 22
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    ) + 40

    const overlay = document.createElement('div')
    overlay.className = 'pullcord-overlay'
    overlay.setAttribute('data-theme', next)
    overlay.style.clipPath = `circle(0px at ${x}px ${y}px)`
    document.body.appendChild(overlay)
    overlayRef.current = overlay
    void overlay.offsetWidth
    overlay.style.transition = 'clip-path 0.62s cubic-bezier(0.22, 1, 0.36, 1)'
    overlay.style.clipPath = `circle(${maxRadius.toFixed(0)}px at ${x.toFixed(0)}px ${y.toFixed(0)}px)`

    const switchTimer = setTimeout(() => {
      applyTheme(next)
      overlay.style.transition = 'opacity 0.24s ease'
      overlay.style.opacity = '0'
    }, 420)
    const doneTimer = setTimeout(() => {
      overlay.remove()
      if (overlayRef.current === overlay) overlayRef.current = null
      onFlip?.(next)
    }, 720)
    timersRef.current.push(switchTimer, doneTimer)
  }

  const onPointerDown = (event) => {
    if (disabled) return
    dragRef.current = { active: true, startY: event.clientY, moved: 0 }
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* ignore */ }
    setTarget(0)
  }

  const onPointerMove = (event) => {
    const drag = dragRef.current
    if (!drag.active) return
    const delta = Math.max(0, event.clientY - drag.startY)
    drag.moved = Math.max(drag.moved, delta)
    setTarget(delta)
  }

  const onPointerUp = () => {
    const drag = dragRef.current
    if (!drag.active) return
    drag.active = false
    if (drag.moved > 4) suppressClickRef.current = true
    const pulled = springRef.current.value >= THRESHOLD
    setTarget(0)
    if (pulled) flip()
  }

  const onClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    flip()
  }

  return (
    <div className={`pull-cord ${className}`.trim()}>
      <div className="pc-figure" ref={figureRef}>
        <div className={`pc-plate${isDark ? ' is-dark' : ''}`} aria-hidden="true">
          <span className="pc-glow" />
          <Lightbulb size={15} strokeWidth={1.6} />
        </div>
        <span className="pc-rope" ref={ropeRef} aria-hidden="true" />
        <button
          type="button"
          ref={knobRef}
          className="pc-knob"
          disabled={disabled}
          aria-label={`拉绳开关灯，当前${isDark ? '深色' : '浅色'}模式`}
          title="拉一下，切换明暗"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={onClick}
        >
          <span className="pc-knob-shine" aria-hidden="true" />
        </button>
      </div>
      <span className="pc-label">拉一下灯绳</span>
    </div>
  )
}