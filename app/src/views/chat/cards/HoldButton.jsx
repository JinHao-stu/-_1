import React, { useRef, useState } from 'react'
import RuntimeBoundary from '../../../components/RuntimeBoundary.js'

// ============================================================
// HoldButton · 长按确认授权（design-system §6.5 hold-button）
// 800ms 环形进度填充；中途松手回弹取消；完成即锁定
// 物理延迟 = 心理确认：不可逆操作（授权共享）专属
// ============================================================
function HoldButtonContent({ label: rawLabel = '长按确认授权', duration: rawDuration = 800, onDone }) {
  const label = typeof rawLabel === 'string' ? rawLabel : '长按确认授权'
  const duration = typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
    ? Math.max(50, Math.min(10000, rawDuration)) : 800
  const [progress, setProgress] = useState(0) // 0..1
  const [done, setDone] = useState(false)
  const rafRef = useRef(null)
  const startRef = useRef(0)

  const tick = (t) => {
    const q = Math.min(1, (t - startRef.current) / duration)
    setProgress(q)
    if (q >= 1) {
      setDone(true)
      if (typeof onDone === 'function') onDone()
      return
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  const down = () => {
    if (done) return
    startRef.current = performance.now()
    rafRef.current = requestAnimationFrame(tick)
  }

  const cancel = () => {
    if (done || !rafRef.current) return
    cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    setProgress(0) // 回弹取消
  }

  const R = 15 // 环半径
  const C = 2 * Math.PI * R

  return (
    <button
      onPointerDown={down}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      disabled={done}
      aria-label={label}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 10,
        padding: '8px 18px 8px 10px', borderRadius: 'var(--r-pill)',
        border: done ? '1px solid var(--sem-mastered)' : '1px solid var(--line-strong)',
        background: done ? 'var(--sem-mastered-soft)' : 'var(--bg-1)',
        cursor: done ? 'default' : 'pointer',
        color: 'var(--ink-1)', fontSize: 14,
        transition: 'border-color var(--t-base), background var(--t-base)',
        userSelect: 'none', WebkitUserSelect: 'none', touchAction: 'none',
      }}
    >
      {/* 环形进度 */}
      <svg width={36} height={36} viewBox="0 0 36 36" style={{ transform: 'rotate(-90deg)', flex: 'none' }}>
        <circle cx={18} cy={18} r={R} fill="none" stroke="var(--line-strong)" strokeWidth={2.4} />
        <circle
          cx={18} cy={18} r={R} fill="none"
          stroke={done ? 'var(--sem-mastered)' : 'var(--accent)'}
          strokeWidth={2.4} strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - progress)}
          style={{ transition: 'stroke-dashoffset 60ms linear, stroke var(--t-base)' }}
        />
      </svg>
      <span style={{ color: done ? 'var(--sem-mastered)' : 'var(--ink-0)' }}>
        {done ? '已授权 · 可随时撤回' : label}
      </span>
    </button>
  )
}

export default function HoldButton(props) {
  const label = typeof props.label === 'string' ? props.label : ''
  return (
    <RuntimeBoundary label="长按授权按钮" resetKey={label}>
      <HoldButtonContent {...props} />
    </RuntimeBoundary>
  )
}
