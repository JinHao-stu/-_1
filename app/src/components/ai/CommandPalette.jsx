import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CornerDownLeft, Search } from 'lucide-react'
import './ai.css'

/**
 * 对话内命令面板（⌘/ 或输入框「+」菜单的「指令」）。
 * 只执行前端已有动作，不新增后端；支持 ↑↓ / Enter / Esc。
 */
export default function CommandPalette({ open, onClose, commands = [] }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return commands
    return commands.filter((command) => `${command.label} ${command.hint || ''}`.toLowerCase().includes(q))
  }, [commands, query])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    const timer = setTimeout(() => inputRef.current?.focus(), 40)
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    setActive((value) => Math.max(0, Math.min(value, filtered.length - 1)))
  }, [filtered.length])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const run = (command) => {
    if (!command) return
    onClose?.()
    setTimeout(() => command.run?.(), 0)
  }

  const onInputKeyDown = (event) => {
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

  useEffect(() => {
    if (!open || !listRef.current) return
    listRef.current.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active, filtered.length])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="ai-cmd-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}
    >
      <div className="ai-cmd" role="dialog" aria-modal="true" aria-label="指令面板">
        <div className="ai-cmd-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0) }}
            onKeyDown={onInputKeyDown}
            placeholder="输入指令，例如：计时 / 导图 / 设置"
            aria-label="搜索指令"
          />
          <span className="ai-cmd-esc">Esc</span>
        </div>
        <div className="ai-cmd-list" ref={listRef} role="listbox" aria-label="指令列表">
          {filtered.length ? filtered.map((command, index) => {
            const Icon = command.icon
            return (
              <button
                key={command.id}
                type="button"
                role="option"
                aria-selected={index === active}
                data-active={index === active ? 'true' : 'false'}
                className={`ai-cmd-item${index === active ? ' is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => run(command)}
              >
                <span className="ai-cmd-icon" aria-hidden="true">{Icon ? <Icon size={14} /> : null}</span>
                <span className="ai-cmd-copy">
                  <span className="ai-cmd-label">{command.label}</span>
                  {command.hint ? <span className="ai-cmd-hint">{command.hint}</span> : null}
                </span>
                {index === active ? <CornerDownLeft size={12} className="ai-cmd-enter" aria-hidden="true" /> : null}
              </button>
            )
          }) : (
            <div className="ai-cmd-empty">没有匹配的指令</div>
          )}
        </div>
        <div className="ai-cmd-foot">↑↓ 选择 · Enter 执行 · Esc 关闭 · 只执行已有功能</div>
      </div>
    </div>,
    document.body,
  )
}