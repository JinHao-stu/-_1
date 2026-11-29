import React, { useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Check } from 'lucide-react'
import './kit.css'

const COLORS = ['var(--sem-info)', 'var(--accent)', 'var(--ink-2)', 'var(--sem-learning)']

/**
 * StorageMeter · 移植自 designbookmark storage-meter
 * 每段宽度是软弹簧（260/24），被选中的段 swell（520/16）其余变暗；行展开、
 * 「释放」先转圈再变绿显示回收量。这里用于对话上下文预算（笔记/闪卡/记忆）。
 */
export default function StorageMeter({
  title = '上下文预算',
  items = [],
  cap = 100,
  totalLabel = 'tokens',
  onRelease,
  className = '',
}) {
  const reduce = useReducedMotion()
  const [open, setOpen] = useState(items[0]?.id || null)
  const [states, setStates] = useState({})
  const total = useMemo(() => items.reduce((sum, item) => sum + (Number(item.value) || 0), 0), [items])
  const max = Math.max(1, Number(cap) || total || 1)

  const release = async (item) => {
    if (states[item.id] === 'busy') return
    setStates((prev) => ({ ...prev, [item.id]: 'busy' }))
    try {
      await onRelease?.(item)
    } catch { /* 视觉上仍给出完成态，错误由调用方提示 */ }
    setStates((prev) => ({ ...prev, [item.id]: 'done' }))
    setTimeout(() => setStates((prev) => ({ ...prev, [item.id]: 'idle' })), 1700)
  }

  return (
    <div className={`mk-root mk-storage ${className}`.trim()}>
      <div className="mk-storage-head">{title}</div>
      <div className="mk-storage-total">{total.toFixed ? total.toFixed(1) : total}<small>{totalLabel} / {max.toFixed ? max.toFixed(0) : max}</small></div>
      <div className="mk-storage-bar" aria-hidden="true">
        {items.map((item, index) => {
          const width = (Number(item.value) || 0) / max * 100
          const on = open === item.id
          return (
            <motion.span
              key={item.id}
              className="mk-storage-seg"
              style={{ background: item.color || COLORS[index % COLORS.length] }}
              animate={{ width: `${Math.max(0, width)}%`, opacity: open == null || on ? 1 : 0.3 }}
              transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24 }}
            />
          )
        })}
      </div>
      <div className="mk-storage-rows">
        {items.map((item, index) => {
          const isOpen = open === item.id
          const state = states[item.id] || 'idle'
          return (
            <div key={item.id}>
              <button
                type="button"
                className={`mk-storage-row mk-btn${isOpen ? ' is-on' : ''}`}
                onClick={() => setOpen(isOpen ? null : item.id)}
                aria-expanded={isOpen}
              >
                <span className="mk-storage-dot" style={{ background: item.color || COLORS[index % COLORS.length] }} />
                <span className="mk-storage-name">{item.name}</span>
                <span className="mk-storage-size">{Number(item.value || 0).toFixed(1)} {item.unit || ''}</span>
              </button>
              <AnimatePresence initial={false}>
                {isOpen ? (
                  <motion.div
                    className="mk-storage-panel"
                    initial={reduce ? false : { height: 0, opacity: 0 }}
                    animate={{ height: 44, opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                  >
                    <div className="mk-storage-panel-in">
                      <div className="mk-storage-file">
                        <b>{item.file?.name || item.hint || '最大占用项'}</b>
                        <em>{item.file?.detail || '本机统计，不上传'}</em>
                      </div>
                      {onRelease ? (
                        <motion.button
                          type="button"
                          className={`mk-storage-free mk-btn${state === 'done' ? ' is-done' : ''}`}
                          onClick={() => release(item)}
                          whileTap={reduce ? undefined : { scale: 0.95 }}
                        >
                          {state === 'busy' ? '释放中…' : state === 'done' ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}><Check size={10} /> 已释放</span> : (item.actionLabel || '清理')}
                        </motion.button>
                      ) : null}
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          )
        })}
      </div>
    </div>
  )
}