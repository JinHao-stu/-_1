import React from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { X } from 'lucide-react'
import './kit.css'

/**
 * Notification Stack · R14 通知堆栈
 * 右上角堆叠，最新在上；每条 260/24 弹入，旧的随堆叠略缩。用于右侧独立 AI
 * 的完成 / 失败 / 引用回流通知，不打断主对话。
 */
export default function NotificationStack({
  items = [],
  onDismiss,
  className = '',
}) {
  const reduce = useReducedMotion()
  return (
    <div className={`mk-root mk-stack ${className}`.trim()} aria-live="polite" aria-label="通知">
      <AnimatePresence initial={false}>
        {items.slice(0, 4).map((item, index) => (
          <motion.div
            key={item.id}
            className="mk-stack-item"
            layout
            initial={reduce ? false : { opacity: 0, x: 24, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 - index * 0.015, y: index * 2 }}
            exit={{ opacity: 0, x: 20, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            style={{ position: 'relative' }}
          >
            <b>{item.title || '通知'}</b>
            {item.body ? <span>{item.body}</span> : null}
            <button type="button" onClick={() => onDismiss?.(item.id)} aria-label="关闭通知"><X size={11} /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}