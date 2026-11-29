import React from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Check } from 'lucide-react'
import './kit.css'

/**
 * Checkbox List · 移植自 designbookmark checkbox-list
 * 方框填充（300/24）、按压 pop（520/13）、勾自绘（160/20）、删除线从左跑出
 * （140/22），完成数滚动。用于侧栏「今日待办」。
 */
export default function CheckboxList({
  title = '今日待办',
  items = [],
  onChange,
  className = '',
}) {
  const reduce = useReducedMotion()
  const done = items.filter((item) => item.done).length
  return (
    <div className={`mk-root mk-check ${className}`.trim()}>
      <div className="mk-check-hd">
        <b>{title}</b>
        <span className="mk-check-cnt"><motion.span key={done} initial={reduce ? false : { y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 22 }} style={{ display: 'inline-block' }}>{done}</motion.span> / {items.length}</span>
      </div>
      <ul className="mk-check-list">
        {items.map((item) => (
          <li
            key={item.id}
            className={`mk-check-row${item.done ? ' is-done' : ''}`}
            onClick={() => onChange?.(item.id, !item.done)}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onChange?.(item.id, !item.done) } }}
          >
            <motion.button
              type="button"
              className="mk-check-box mk-btn"
              aria-checked={Boolean(item.done)}
              role="checkbox"
              onClick={(event) => { event.stopPropagation(); onChange?.(item.id, !item.done) }}
              animate={{
                backgroundColor: item.done ? 'var(--mk-green)' : 'var(--mk-fill-3)',
                scale: item.done ? [0.86, 1.08, 1] : 1,
              }}
              transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: item.done ? 520 : 300, damping: item.done ? 16 : 24 }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <motion.path d="M6 12.5l4 4 8-9" initial={false} animate={{ pathLength: item.done ? 1 : 0 }} transition={{ duration: reduce ? 0 : 0.22, delay: item.done && !reduce ? 0.08 : 0 }} />
              </svg>
            </motion.button>
            <span className="mk-check-label">
              {item.label}
              <motion.span className="mk-check-strike" initial={false} animate={{ width: item.done ? '100%' : '0%' }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 140, damping: 22 }} />
            </span>
            {item.meta ? <span className="mk-storage-size">{item.meta}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}