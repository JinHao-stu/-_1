import React, { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import './kit.css'

/**
 * DynamicMenu · 移植自 designbookmark dynamic-menu
 * 宽高各有弹簧（320/26 与 240/22，高度略软），两段横线在中间相遇并转成叉；
 * 链接按 50ms 间隔依次升起，关闭时反向落下。
 */
export default function DynamicMenu({
  label = '更多',
  items = [],
  width = 150,
  openWidth = 260,
  height = 46,
  rowHeight = 40,
  className = '',
}) {
  const [open, setOpen] = useState(false)
  const reduce = useReducedMotion()
  const rowH = rowHeight
  const closedH = height
  const openH = closedH + items.length * rowH + 12

  return (
    <motion.div
      className={`mk-root mk-dynamic ${className}`.trim()}
      style={{ '--mk-dyn-w': `${width}px` }}
      animate={{ width: open ? openWidth : width }}
      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 26 }}
    >
      <motion.div
        className="mk-dynamic-panel"
        animate={{ height: open ? openH : closedH, borderRadius: open ? 18 : Math.min(23, height / 2) }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 240, damping: 22 }}
      >
        <button
          type="button"
          className="mk-dynamic-head mk-btn"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label={open ? '收起菜单' : label}
        >
          <span>{label}</span>
          <span className="mk-dynamic-toggle" aria-hidden="true">
            <motion.i animate={{ y: open ? 0 : -4, rotate: open ? 45 : 0 }} transition={{ type: 'spring', stiffness: 380, damping: 24 }} />
            <motion.i animate={{ y: open ? 0 : 4, rotate: open ? -45 : 0 }} transition={{ type: 'spring', stiffness: 380, damping: 24 }} />
          </span>
        </button>
        <ul className="mk-dynamic-links">
          <AnimatePresence initial={false}>
            {open ? items.map((item, index) => {
              const Icon = item.icon
              return (
                <motion.li
                  key={item.id || item.label}
                  initial={reduce ? false : { opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 22, delay: reduce ? 0 : index * 0.05 }}
                >
                  <button type="button" onClick={() => { setOpen(false); item.run?.(item) }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      {Icon ? <Icon size={12} /> : null}
                      {item.label}
                    </span>
                    {item.hint ? <span>{item.hint}</span> : null}
                  </button>
                </motion.li>
              )
            }) : null}
          </AnimatePresence>
        </ul>
      </motion.div>
    </motion.div>
  )
}