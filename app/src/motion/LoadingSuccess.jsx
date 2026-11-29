import React, { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import './motion.css'

// Loading to success：一个按钮走完 idle → loading → success 三段。
// 不用另起一个 toast：状态就长在按钮上，最不容易被忽略。
// 弹簧手感：图标弹出用 pop（520/16），成功圈收拢用 settle（280/22）。
export default function LoadingSuccess({
  onRun,
  idleLabel = '保存',
  loadingLabel = '处理中',
  successLabel = '完成',
  resetAfter = 1600,
  className = '',
  disabled = false,
  icon = null,
}) {
  const [phase, setPhase] = useState('idle') // idle | loading | success | error
  const timerRef = useRef(null)

  useEffect(() => () => { if (timerRef.current) window.clearTimeout(timerRef.current) }, [])

  const run = async (event) => {
    event?.preventDefault?.()
    if (disabled || phase === 'loading') return
    setPhase('loading')
    try {
      await onRun?.()
      setPhase('success')
      timerRef.current = window.setTimeout(() => setPhase('idle'), resetAfter)
    } catch {
      setPhase('error')
      timerRef.current = window.setTimeout(() => setPhase('idle'), resetAfter)
    }
  }

  return (
    <button
      type="button"
      className={`loading-success is-${phase} ${className}`.trim()}
      onClick={run}
      disabled={disabled || phase === 'loading'}
      aria-live="polite"
    >
      <span className="loading-success-icon">
        {phase === 'idle' ? (icon || null) : null}
        {phase === 'loading' ? <span className="loading-success-ring" /> : null}
        {phase === 'success' ? <Check size={13} /> : null}
        {phase === 'error' ? <span className="loading-success-bang">!</span> : null}
      </span>
      <span className="loading-success-label">
        {phase === 'idle' ? idleLabel : phase === 'loading' ? loadingLabel : phase === 'success' ? successLabel : '失败，重试'}
      </span>
    </button>
  )
}