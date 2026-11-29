import React, { useEffect, useRef, useState } from 'react'
import './motion.css'

// Hold button（Kokonut hold-button 的手感）：危险操作必须按住。
// 按下进度条从左往右长满，满了才触发；提前松手就回弹归零。
// 好处是"误点"根本不可能——点一下不会有任何后果。
export default function HoldButton({
  onConfirm,
  children = '按住确认',
  holdMs = 650,
  className = '',
  disabled = false,
}) {
  const [progress, setProgress] = useState(0)
  const rafRef = useRef(null)
  const startRef = useRef(0)

  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current) }, [])

  const stop = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    setProgress(0)
  }

  const tick = () => {
    const elapsed = performance.now() - startRef.current
    const next = Math.min(1, elapsed / holdMs)
    setProgress(next)
    if (next >= 1) {
      rafRef.current = null
      onConfirm?.()
      window.setTimeout(() => setProgress(0), 260)
      return
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  const start = (event) => {
    if (disabled) return
    event?.preventDefault?.()
    startRef.current = performance.now()
    if (!rafRef.current) rafRef.current = requestAnimationFrame(tick)
  }

  return (
    <button
      type="button"
      className={`hold-button ${progress > 0 ? 'is-holding' : ''} ${className}`.trim()}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') start(e) }}
      onKeyUp={stop}
      disabled={disabled}
      aria-label={typeof children === 'string' ? children : '按住确认'}
    >
      <span className="hold-button-fill" style={{ transform: `scaleX(${progress})` }} aria-hidden="true" />
      <span className="hold-button-label">{children}</span>
    </button>
  )
}