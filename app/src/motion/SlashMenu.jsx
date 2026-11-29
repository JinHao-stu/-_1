import React, { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { SPRINGS } from './springs.js'
import { anchoredStyle, useAnchoredAbove } from './anchored.js'
import './motion.css'

// 输入 `/` 时浮在输入框上方的命令菜单。
// 参考 Claude Code / Cloud 的斜杠命令：键盘可选、回车执行、Esc 收起。
// 通过 portal 挂到 body，避免被输入框所在卡片的 overflow 裁切。
export default function SlashMenu({ open, query, commands, active, onActiveChange, onRun, onClose, anchorRef }) {
  const listRef = useRef(null)
  const pos = useAnchoredAbove(anchorRef, open)

  const matches = useMemo(() => {
    const q = String(query || '').toLowerCase()
    return commands
      .filter((c) => {
        const hay = `${c.label} ${c.id || ''} ${c.keywords || ''}`.toLowerCase()
        return !q || hay.includes(q)
      })
      .slice(0, 8)
  }, [commands, query])

  useEffect(() => {
    if (!open || !matches.length) return
    const node = listRef.current?.querySelector(`[data-idx="${active}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [open, active, matches.length])

  if (typeof document === 'undefined') return null

  return createPortal(
    <AnimatePresence>
      {open && matches.length > 0 && (
        <motion.div
          className="coisle-slash"
          style={anchoredStyle(pos)}
          initial={{ opacity: 0, y: 8, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6, scale: 0.99 }}
          transition={{ type: 'spring', ...SPRINGS.settle }}
          ref={listRef}
          role="listbox"
          aria-label="命令"
        >
          <div className="coisle-slash-head">
            <span>命令</span>
            <span className="coisle-slash-keys">↑↓ 选择 · ↵ 执行 · esc 收起</span>
          </div>
          {matches.map((cmd, i) => {
            const Icon = cmd.icon
            return (
              <button
                type="button"
                key={cmd.id}
                data-idx={i}
                role="option"
                aria-selected={i === active}
                className={`coisle-slash-row${i === active ? ' is-active' : ''}`}
                onMouseEnter={() => onActiveChange?.(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onRun?.(cmd)}
              >
                <span className="coisle-slash-icon">{Icon ? <Icon size={14} strokeWidth={1.6} /> : null}</span>
                <span className="coisle-slash-label">{cmd.label}</span>
                {cmd.hint ? <span className="coisle-slash-hint">{cmd.hint}</span> : null}
              </button>
            )
          })}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}