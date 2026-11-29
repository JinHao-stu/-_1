import React from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import './kit.css'

/**
 * Morph Island · 移植自 designbookmark morph-island
 * 一个胶囊在多个实时状态间变形：宽度 300/24、高度 300/22，宽度先落地；
 * 内容以 blur + scale 交叉淡入（0.35s / 0.6s）。用于对话顶栏的实时状态。
 */
export default function MorphIsland({
  states = [],
  active,
  onSelect,
  className = '',
}) {
  const reduce = useReducedMotion()
  const current = states.find((state) => state.id === active) || states[0]
  const width = current?.width || 132
  const height = current?.height || 30
  return (
    <motion.div
      className={`mk-root mk-island ${className}`.trim()}
      style={{ cursor: onSelect ? 'pointer' : 'default' }}
      animate={{ width, height, borderRadius: Math.min(height / 2, 16) }}
      transition={reduce ? { duration: 0 } : { width: { type: 'spring', stiffness: 300, damping: 24 }, height: { type: 'spring', stiffness: 300, damping: 22 }, borderRadius: { type: 'spring', stiffness: 300, damping: 22 } }}
      onClick={() => onSelect?.(current)}
      role={onSelect ? 'button' : 'status'}
      aria-live="polite"
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={(event) => { if (onSelect && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onSelect(current) } }}
    >
      <div className="mk-island-inner">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={current?.id || 'idle'}
            className="mk-island-ic"
            initial={reduce ? false : { opacity: 0, scale: 0.9, filter: 'blur(6px)' }}
            animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, scale: 0.94, filter: 'blur(6px)' }}
            transition={{ duration: reduce ? 0 : 0.28, delay: reduce ? 0 : 0.05 }}
          >
            {current?.dot !== false ? <span className="mk-island-dot" style={{ background: current?.color || 'var(--accent)' }} aria-hidden="true" /> : null}
            {current?.icon ? <current.icon size={12} /> : null}
            <span>{current?.label || '空闲'}</span>
            {current?.value ? <span style={{ color: 'var(--mk-muted)' }}>{current.value}</span> : null}
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.div>
  )
}