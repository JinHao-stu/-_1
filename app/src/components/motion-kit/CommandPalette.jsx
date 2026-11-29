import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { CornerDownLeft, Search } from 'lucide-react'
import './kit.css'

/**
 * CommandPalette · 移植自 designbookmark command-palette
 * 面板开合、行内 highlight 都使用弹簧；filter 时匹配行滑入、其余淡出。
 * 与源码不同的是：这里是受控组件，并支持 group / icon / kind。
 */
export default function CommandPalette({
  open = false,
  onClose,
  items = [],
  placeholder = '搜索对话、笔记、闪卡、指令…',
  footer = '↑↓ 选择 · Enter 执行 · Esc 关闭',
  emptyLabel = '没有匹配项',
  width = 620,
  className = '',
}) {
  const reduce = useReducedMotion()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    const timer = setTimeout(() => inputRef.current?.focus(), 60)
    return () => clearTimeout(timer)
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) => `${item.label || ''} ${item.hint || ''} ${item.kind || ''}`.toLowerCase().includes(q))
  }, [items, query])

  useEffect(() => {
    setActive((value) => Math.max(0, Math.min(value, filtered.length - 1)))
  }, [filtered.length])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose?.() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    if (!open || !listRef.current) return
    listRef.current.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active, filtered.length])

  const run = (item) => {
    if (!item) return
    onClose?.()
    setTimeout(() => item.run?.(item), 0)
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((value) => (filtered.length ? (value + 1) % filtered.length : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((value) => (filtered.length ? (value - 1 + filtered.length) % filtered.length : 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      run(filtered[active])
    }
  }

  if (!open || typeof document === 'undefined') return null

  let lastGroup = ''
  return createPortal(
    <AnimatePresence>
      <motion.div
        className="mk-cmd-backdrop"
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}
      >
        <motion.div
          className={`mk-root mk-cmd ${className}`.trim()}
          style={{ width: Math.min(width, typeof window !== 'undefined' ? window.innerWidth - 32 : width) }}
          role="dialog"
          aria-modal="true"
          aria-label="全局搜索"
          initial={reduce ? false : { opacity: 0, y: -14, scale: 0.97, x: '-50%' }}
          animate={{ opacity: 1, y: 0, scale: 1, x: '-50%' }}
          exit={{ opacity: 0, y: -10, scale: 0.98, x: '-50%' }}
          transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        >
          <div className="mk-cmd-search">
            <Search size={16} aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActive(0) }}
              onKeyDown={onKeyDown}
              placeholder={placeholder}
              aria-label="搜索"
            />
            <span className="mk-cmd-esc">Esc</span>
          </div>
          <div className="mk-cmd-list" ref={listRef} role="listbox" aria-label="搜索结果">
            {filtered.length ? filtered.map((item, index) => {
              const Icon = item.icon
              const showGroup = item.group && item.group !== lastGroup
              lastGroup = item.group || lastGroup
              return (
                <React.Fragment key={item.id || `${item.label}-${index}`}>
                  {showGroup ? <div className="mk-cmd-group">{item.group}</div> : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    data-active={index === active ? 'true' : 'false'}
                    className={`mk-cmd-item mk-btn${index === active ? ' is-active' : ''}`}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => run(item)}
                  >
                    {index === active ? (
                      <motion.span layoutId="mk-cmd-hl" className="mk-cmd-hl" transition={{ type: 'spring', stiffness: 420, damping: 32 }} />
                    ) : null}
                    <span className="mk-cmd-icon" aria-hidden="true">{Icon ? <Icon size={14} /> : <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)' }}>{(item.kind || '#').slice(0, 2)}</span>}</span>
                    <span className="mk-cmd-copy">
                      <span className="mk-cmd-label">{item.label}</span>
                      {item.hint ? <span className="mk-cmd-hint">{item.hint}</span> : null}
                    </span>
                    {item.kind ? <span className="mk-cmd-kind">{item.kind}</span> : null}
                    {index === active ? <CornerDownLeft size={12} className="mk-cmd-enter" aria-hidden="true" /> : null}
                  </button>
                </React.Fragment>
              )
            }) : <div className="mk-cmd-empty">{emptyLabel}</div>}
          </div>
          <div className="mk-cmd-foot">{footer}</div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body,
  )
}