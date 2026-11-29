import React, { useEffect } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Undo2 } from 'lucide-react'
import './kit.css'

/**
 * Undo Button · R14 撤销（Notification/Toast 的底部条）
 * 归档或移除历史后提供一次撤销；倒计时条走完自动消失。
 */
export default function UndoButton({
  visible = false,
  label = '已归档',
  actionLabel = '撤销',
  seconds = 6,
  onUndo,
  className = '',
}) {
  const reduce = useReducedMotion()
  useEffect(() => {
    if (!visible) return undefined
    const timer = setTimeout(() => onUndo?.('expire'), seconds * 1000)
    return () => clearTimeout(timer)
  }, [visible, seconds, onUndo])

  return (
    <AnimatePresence>
      {visible ? (
        <motion.div
          className={`mk-root mk-undo ${className}`.trim()}
          initial={reduce ? false : { opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 280, damping: 24 }}
          role="status"
        >
          <span>{label}</span>
          <button type="button" onClick={() => onUndo?.('undo')}>{actionLabel}</button>
          <motion.i
            className="mk-undo-bar"
            initial={{ scaleX: 1 }}
            animate={{ scaleX: 0 }}
            transition={{ duration: reduce ? 0 : seconds, ease: 'linear' }}
          />
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}