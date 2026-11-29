import React from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowDownToLine, Paperclip } from 'lucide-react'
import './kit.css'

/**
 * File Drop · 移植自 designbookmark file-drop
 * 拖入时区域抬起填充、箭头轻微上下浮动（同源 bob 计算）；松手后交给
 * onFiles。这里做成输入框上的覆盖层，文件仍走 Composer 原有解析链路。
 */
export default function FileDrop({
  open = false,
  onFiles,
  label = '松手添加到对话',
  hint = 'PDF / DOCX / 图片 / Markdown · 单文件 ≤ 12MB',
  className = '',
}) {
  const reduce = useReducedMotion()
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className={`mk-root mk-drop-overlay ${className}`.trim()}
          initial={reduce ? false : { opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.99 }}
          transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }}
          onDrop={(event) => {
            event.preventDefault()
            event.stopPropagation()
            const files = [...(event.dataTransfer?.files || [])]
            if (files.length) onFiles?.(files)
          }}
          role="presentation"
        >
          <div className="mk-drop-box">
            <motion.div
              className="mk-drop-core"
              animate={reduce ? undefined : { y: [0, -3.5, 0] }}
              transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
            >
              <ArrowDownToLine size={22} />
            </motion.div>
            <b>{label}</b>
            <span><Paperclip size={10} style={{ verticalAlign: '-1px' }} /> {hint}</span>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}