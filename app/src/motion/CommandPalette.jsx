import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useMotionValue, useSpring } from 'framer-motion'
import { ArrowUp, CornerDownLeft, Search } from 'lucide-react'
import { SPRINGS } from './springs.js'
import './motion.css'

// 全局命令面板（⌘K / Ctrl+K）。
// 参考 designbookmark `command-palette`：小面板弹开、结果实时筛选、
// 命中的行向上滑动归位、高亮条以弹簧滑到当前行。
// 数据由外层注入，面板本身不猜业务。

const ROW_H = 38

function score(item, q) {
  if (!q) return 1
  const text = `${item.label || ''} ${item.hint || ''} ${item.keywords || ''}`.toLowerCase()
  const query = q.toLowerCase()
  if (!text.includes(query)) return 0
  // 前缀命中优先，其次包含位置靠前
  const idx = text.indexOf(query)
  return idx === 0 ? 100 : idx < 8 ? 60 : 20
}

export default function CommandPalette({ open, onClose, sources = [], placeholder = '搜索对话、笔记、闪卡、专家，或输入命令…', onEmpty }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  const flat = useMemo(() => {
    const out = []
    for (const src of sources) {
      const items = (src.items || [])
        .map((item) => ({ ...item, group: src.title, s: score(item, query) }))
        .filter((item) => item.s > 0)
        .sort((a, b) => b.s - a.s)
      if (!items.length) continue
      out.push({ title: src.title, items: items.slice(0, src.limit || 6) })
    }
    return out
  }, [sources, query])

  const order = useMemo(() => flat.flatMap((g) => g.items), [flat])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    const t = setTimeout(() => inputRef.current?.focus(), 40)
    return () => clearTimeout(t)
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose?.(); return }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActive((i) => (order.length ? (i + 1) % order.length : 0))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActive((i) => (order.length ? (i - 1 + order.length) % order.length : 0))
      } else if (e.key === 'Enter') {
        e.preventDefault()
        const item = order[Math.min(active, Math.max(0, order.length - 1))]
        if (item) { onClose?.(); item.run?.() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, order, active, onClose])

  useEffect(() => {
    if (active >= order.length) setActive(0)
  }, [order.length, active])

  // 高亮条按真实行的 offsetTop 定位：分组标题也占高度，用序号乘行高会偏。
  const rowRefs = useRef(new Map())
  const [hl, setHl] = useState({ y: 0, h: ROW_H })
  useEffect(() => {
    const el = rowRefs.current.get(active)
    if (!el) return
    setHl({ y: el.offsetTop, h: el.offsetHeight })
  }, [active, flat])
  const highlightY = useMotionValue(0)
  const hs = useSpring(highlightY, SPRINGS.pop)
  useEffect(() => { highlightY.set(hl.y) }, [hl.y, highlightY])

  let rowIndex = -1

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="coisle-cmd-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}
        >
          <motion.div
            className="coisle-cmd"
            initial={{ opacity: 0, scale: 0.94, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ type: 'spring', ...SPRINGS.soft }}
            role="dialog"
            aria-label="命令面板"
          >
            <div className="coisle-cmd-head">
              <Search size={16} />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => { setQuery(e.target.value); setActive(0) }}
                placeholder={placeholder}
                aria-label="搜索或输入命令"
                spellCheck={false}
              />
              <kbd>esc</kbd>
            </div>

            <div className="coisle-cmd-body" ref={listRef}>
              <motion.div className="coisle-cmd-hl" style={{ y: hs, height: hl.h }} aria-hidden="true" />
              {flat.map((group) => (
                <div className="coisle-cmd-group" key={group.title}>
                  <div className="coisle-cmd-group-title">{group.title}</div>
                  {group.items.map((item) => {
                    rowIndex += 1
                    // 用 const 把当前序号固定下来：ref 回调是渲染后异步执行的，
                    // 直接引用外层的 rowIndex 会读到循环结束后的最终值。
                    const rowIdx = rowIndex
                    const isActive = rowIdx === active
                    const Icon = item.icon
                    return (
                      <button
                        type="button"
                        ref={(node) => {
                          if (node) rowRefs.current.set(rowIdx, node)
                          else rowRefs.current.delete(rowIdx)
                        }}
                        key={`${group.title}:${item.id}`}
                        className={`coisle-cmd-row${isActive ? ' is-active' : ''}`}
                        onMouseEnter={() => setActive(order.indexOf(item))}
                        onClick={() => { onClose?.(); item.run?.() }}
                      >
                        <span className="coisle-cmd-icon">{Icon ? <Icon size={15} strokeWidth={1.6} /> : null}</span>
                        <span className="coisle-cmd-label">{item.label}</span>
                        {item.hint ? <span className="coisle-cmd-hint">{item.hint}</span> : null}
                        {isActive ? <CornerDownLeft size={13} className="coisle-cmd-enter" /> : null}
                      </button>
                    )
                  })}
                </div>
              ))}
              {!order.length && (
                <div className="coisle-cmd-empty">
                  <span>没有匹配项</span>
                  {onEmpty ? <button type="button" onClick={() => { onClose?.(); onEmpty(query) }}>
                    把「{query}」当作问题去问 <ArrowUp size={12} />
                  </button> : null}
                </div>
              )}
            </div>

            <div className="coisle-cmd-foot">
              <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
              <span><kbd>↵</kbd> 执行</span>
              <span><kbd>esc</kbd> 关闭</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}