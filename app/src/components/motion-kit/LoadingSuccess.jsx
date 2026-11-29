import React from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Check } from 'lucide-react'
import './kit.css'

/**
 * LoadingSuccess · 移植自 designbookmark loading-success
 * 点击后标签下落、胶囊收成圆（300/22），spinner 转起来；完成后胶囊展成绿色
 * （220/20）并画勾（stroke-dashoffset 0.45s）。
 */
export default function LoadingSuccess({
  state = 'idle',
  idleLabel = '复制链接',
  loadingLabel = '',
  doneLabel = '已复制',
  onAction,
  disabled = false,
  className = '',
}) {
  const reduce = useReducedMotion()
  const loading = state === 'loading'
  const done = state === 'done'
  return (
    <motion.button
      type="button"
      className={`mk-root mk-submit mk-btn ${className}`.trim()}
      onClick={() => { if (!loading && state !== 'done') onAction?.() }}
      disabled={disabled || loading || done}
      aria-live="polite"
      initial={false}
      animate={{
        width: loading ? 46 : done ? 132 : 168,
        backgroundColor: done ? 'var(--mk-green)' : 'var(--mk-inverse)',
        color: done ? 'var(--mk-on-green)' : 'var(--mk-on-inverse)',
      }}
      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 22 }}
    >
      <motion.span
        className="txt"
        animate={{ opacity: loading || done ? 0 : 1, y: loading || done ? 12 : 0 }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 400, damping: 30 }}
      >
        {idleLabel}
      </motion.span>
      <motion.span
        className="spin"
        animate={{ opacity: loading ? 1 : 0, rotate: loading ? 360 : 0 }}
        transition={loading ? { rotate: { repeat: Infinity, duration: 0.85, ease: 'linear' }, opacity: { duration: 0.15 } } : { duration: 0.15 }}
        aria-hidden="true"
      />
      <motion.span
        className="done"
        animate={{ opacity: done ? 1 : 0, y: done ? 0 : 10 }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 220, damping: 20 }}
      >
        <motion.span
          initial={false}
          animate={{ scale: done ? 1 : 0.6 }}
          transition={{ type: 'spring', stiffness: 520, damping: 16 }}
        >
          <Check size={18} strokeWidth={2.6} />
        </motion.span>
        {doneLabel}
      </motion.span>
      {loading && loadingLabel ? <span className="sr-only">{loadingLabel}</span> : null}
    </motion.button>
  )
}