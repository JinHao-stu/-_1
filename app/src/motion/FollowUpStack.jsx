import React from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUp, X } from 'lucide-react'
import { SPRINGS, STAGGER_MS } from './springs.js'
import { anchoredStyle, useAnchoredAbove } from './anchored.js'
import './motion.css'

// 追问气泡栈：生成回答时你继续打字并回车，消息先挂在这里，
// 这一轮结束后点一下才真正发出。像聊天软件里的"待发送消息"。
export default function FollowUpStack({ items = [], onSend, onRemove, disabled = false, anchorRef }) {
  const pos = useAnchoredAbove(anchorRef, items.length > 0)
  if (typeof document === 'undefined') return null

  return createPortal(
    <AnimatePresence initial={false}>
      {items.length > 0 && (
        <motion.div
          className="coisle-followup"
          style={anchoredStyle(pos)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          {items.map((item, i) => (
            <motion.div
              key={item.id}
              className="coisle-followup-bubble"
              layout
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 28, scale: 0.94 }}
              transition={{ type: 'spring', ...SPRINGS.settle, delay: i * (STAGGER_MS / 1000) }}
              style={{ zIndex: items.length - i }}
            >
              <button
                type="button"
                className="coisle-followup-text"
                onClick={() => onSend?.(item.id)}
                disabled={disabled}
                title={disabled ? '等这一轮回答结束后再发送' : '发送这条追问'}
              >
                <span>{item.text}</span>
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="coisle-followup-x"
                onClick={() => onRemove?.(item.id)}
                aria-label="移除这条追问"
              >
                <X size={12} />
              </button>
            </motion.div>
          ))}
          <motion.div className="coisle-followup-note" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {disabled ? '回答生成中 · 结束后点击气泡发送' : `${items.length} 条待发送`}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}