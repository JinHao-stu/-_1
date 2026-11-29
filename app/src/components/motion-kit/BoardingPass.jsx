import React from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import './kit.css'

/**
 * Boarding Pass · R14 对话登机牌
 * 用于首页「继续上次」与历史抽屉：把一段对话压成一张带撕口的票根，
 * 点击即登入那段对话；撕口的两侧由 ::before/::after 切出。
 */
export default function BoardingPass({
  kicker = 'CONTINUE',
  title = '未命名对话',
  meta = '',
  code = '',
  status = '',
  onClick,
  className = '',
}) {
  const reduce = useReducedMotion()
  return (
    <motion.button
      type="button"
      className={`mk-root mk-board mk-btn ${className}`.trim()}
      onClick={onClick}
      whileHover={reduce ? undefined : { y: -1.5 }}
      whileTap={reduce ? undefined : { scale: 0.985 }}
      transition={{ type: 'spring', stiffness: 320, damping: 24 }}
    >
      <span className="mk-board-main">
        <span className="mk-board-kicker">{kicker}</span>
        <span className="mk-board-title">{title}</span>
        <span className="mk-board-meta">{meta}</span>
        {status ? <span className="mk-board-meta" style={{ color: 'var(--accent)' }}>{status}</span> : null}
      </span>
      <span className="mk-board-stub">
        <span className="mk-board-code">{code || 'CHAT'}</span>
      </span>
    </motion.button>
  )
}