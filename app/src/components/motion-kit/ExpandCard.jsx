import React, { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ChevronDown } from 'lucide-react'
import './kit.css'

/**
 * ExpandCard · 移植自 designbookmark expand-card
 * 展开用 240/21 的高度弹簧、260/28 的内容淡入；缩略图从 44px 拉到整行宽，
 * 标题滑到缩略图下方，细节延迟 160ms 升起。用于侧栏上下文 / 检索结果。
 */
export default function ExpandCard({
  items = [],
  onAction,
  empty = '暂无内容',
  className = '',
}) {
  const reduce = useReducedMotion()
  const [open, setOpen] = useState(null)
  if (!items.length) return <div className="mk-root ui-muted" style={{ padding: '10px 2px', fontSize: 11 }}>{empty}</div>
  return (
    <div className={`mk-root mk-expand-list ${className}`.trim()}>
      <div style={{ display: 'grid', gap: 6 }}>
        {items.map((item, index) => {
          const isOpen = open === item.id
          return (
            <motion.div
              key={item.id || index}
              layout
              className="mk-expand-row"
              style={{ position: 'relative', top: 'auto', height: 'auto' }}
              animate={{ height: isOpen ? 160 : 64, opacity: 1 }}
              transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 240, damping: 21 }}
              onClick={() => setOpen(isOpen ? null : item.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen(isOpen ? null : item.id) } }}
              aria-expanded={isOpen}
            >
              <motion.div
                className="mk-expand-thumb"
                animate={{ width: isOpen ? 'calc(100% - 20px)' : 44, height: isOpen ? 64 : 44 }}
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 240, damping: 21 }}
              />
              <motion.div
                className="mk-expand-head"
                initial={false}
                animate={{ x: isOpen ? 11 : 62, y: isOpen ? 76 : 12 }}
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 26 }}
              >
                <div className="mk-expand-t">{item.title}</div>
                {item.sub ? <div className="mk-expand-s">{item.sub}</div> : null}
              </motion.div>
              {!isOpen && item.meta ? <span className="mk-expand-price" style={{ top: 14 }}>{item.meta}</span> : null}
              <motion.span
                className="mk-expand-price"
                animate={{ opacity: isOpen ? 1 : 0.6, top: isOpen ? 16 : 14 }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                {item.meta || ''}
                <motion.span animate={{ rotate: isOpen ? 180 : 0 }} transition={{ type: 'spring', stiffness: 300, damping: 22 }}>
                  <ChevronDown size={11} />
                </motion.span>
              </motion.span>
              <AnimatePresence initial={false}>
                {isOpen ? (
                  <motion.div
                    className="mk-expand-more"
                    style={{ top: 108 }}
                    initial={reduce ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ type: 'spring', stiffness: 260, damping: 28, delay: reduce ? 0 : 0.16 }}
                  >
                    <p>{item.body || '没有更多细节'}</p>
                    <div className="mk-expand-chips">
                      {(item.tags || []).slice(0, 4).map((tag) => <span key={tag} className="mk-expand-chip">{tag}</span>)}
                      {item.actionLabel ? (
                        <button
                          type="button"
                          className="mk-expand-go"
                          onClick={(event) => { event.stopPropagation(); onAction?.(item) }}
                        >
                          {item.actionLabel}
                        </button>
                      ) : null}
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </motion.div>
          )
        })}
      </div>
    </div>
  )
}