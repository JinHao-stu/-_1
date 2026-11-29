import React from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Moon } from 'lucide-react'
import './kit.css'

/**
 * Focus Mode · 移植自 designbookmark focus-mode
 * 专注开启时通知收进条内、计数滚动，列表安静下来；关闭后最近的几条约依次浮出。
 * 这里用作对话侧栏的「专注对话」：开启后自动收起右侧摘要并暂缓顶部提示。
 */
export default function FocusMode({
  enabled = false,
  onChange,
  items = [],
  label = '专注对话',
  description = '收起侧栏摘要，只保留当前线程',
  className = '',
}) {
  const reduce = useReducedMotion()
  const held = items.slice(0, 3)
  return (
    <div className={`mk-root mk-focus${enabled ? ' is-on' : ''} ${className}`.trim()}>
      <div className="mk-focus-head">
        <span className="mk-focus-moon" aria-hidden="true"><Moon size={15} /></span>
        <span className="mk-focus-copy">
          <b>{label}</b>
          <span>{enabled ? `已收起 ${items.length} 条提醒` : description}</span>
        </span>
        <button
          type="button"
          className="mk-focus-switch mk-btn"
          role="switch"
          aria-checked={enabled}
          aria-label={label}
          onClick={() => onChange?.(!enabled)}
        >
          <motion.span
            className="mk-focus-knob"
            animate={{ x: enabled ? 18 : 0 }}
            transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 280, damping: 22 }}
          />
        </button>
      </div>
      {enabled && held.length ? (
        <div className="mk-focus-list">
          {held.map((item, index) => (
            <motion.div
              key={item.id || index}
              className="mk-focus-note"
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 24, delay: index * 0.05 }}
            >
              <i />
              {item.title || item}
            </motion.div>
          ))}
        </div>
      ) : null}
      {enabled ? <div className="mk-focus-calm">通知会暂存在这里，退出专注后恢复。</div> : null}
    </div>
  )
}