import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, GripVertical, X } from 'lucide-react'
import { IconBtn } from '../../components/ui/ui.jsx'

// 幕布式大纲：
// - Tab / Shift+Tab 升降级；Enter 新建同级；空行 Backspace 删除并把光标交给上一行；
// - ↑ / ↓ 在行间移动；直接输入字符即开始编辑；拖拽重排（上/下=排序，中间=成为子级）；
// - 所有修改走 MindMapView 的同一份 doc，画布实时同步。
export default function OutlinePanel({
  rows,
  focusId,
  readOnly,
  onSelect,
  onToggle,
  onRename,
  onAddChild,
  onAddSibling,
  onDelete,
  onIndent,
  onOutdent,
  onMove,
  onClose,
}) {
  const [editing, setEditing] = useState(null)
  const [dragId, setDragId] = useState('')
  const [drop, setDrop] = useState(null)
  const inputRef = useRef(null)
  const rowEls = useRef(new Map())

  // 新行创建后父级 rows 才会出现，等它出现再聚焦。
  useEffect(() => {
    if (!editing) return undefined
    const frame = requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus({ preventScroll: true })
      if (editing.caret === 'end') {
        const end = el.value.length
        el.setSelectionRange(end, end)
      } else {
        el.select()
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [editing?.id, editing?.caret, editing?.nonce])

  useEffect(() => {
    if (!editing) return
    if (!rows.some((row) => row.id === editing.id)) setEditing(null)
  }, [rows, editing])

  useEffect(() => {
    if (!focusId || (editing && editing.id === focusId)) return
    rowEls.current.get(focusId)?.scrollIntoView({ block: 'nearest' })
  }, [focusId, editing])

  const startEdit = (row, options = {}) => {
    if (readOnly || !row) return
    onSelect(row.id)
    setEditing({
      id: row.id,
      value: options.value !== undefined ? options.value : row.title,
      caret: options.caret || 'all',
      nonce: Date.now(),
    })
  }

  const focusRow = (row, caret = 'all') => {
    if (!row) return
    setEditing({ id: row.id, value: row.title, caret, nonce: Date.now() })
    onSelect(row.id)
  }

  const commitRename = () => {
    if (!editing) return
    const row = rows.find((item) => item.id === editing.id)
    const value = String(editing.value || '').trim()
    if (row && value && value !== row.title) onRename(row.id, value)
    return row
  }

  const commitAndAddSibling = () => {
    const row = commitRename()
    if (!row) return
    const nextId = onAddSibling(row.id)
    if (nextId) setEditing({ id: nextId, value: '', caret: 'end', nonce: Date.now() })
    else setEditing(null)
  }

  const moveEdit = (row, direction) => {
    const index = rows.findIndex((item) => item.id === row.id)
    const target = rows[index + direction]
    if (target) focusRow(target, 'end')
    else setEditing(null)
  }

  const deleteAndMerge = (row) => {
    const index = rows.findIndex((item) => item.id === row.id)
    const previous = rows[index - 1]
    setEditing(null)
    onDelete(row.id)
    if (previous) {
      setEditing({ id: previous.id, value: previous.title, caret: 'end', nonce: Date.now() })
      onSelect(previous.id)
    }
  }

  const onInputKeyDown = (event, row) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    // 大纲自己处理所有编辑键；阻止冒泡到画布的全局快捷键（Enter 会误开画布内联编辑）。
    event.stopPropagation()
    const value = editing?.value ?? ''
    if (event.key === 'Enter') {
      event.preventDefault()
      if (event.shiftKey) {
        commitRename()
        setEditing(null)
        return
      }
      commitAndAddSibling()
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      commitRename()
      if (event.shiftKey) onOutdent(row.id)
      else onIndent(row.id)
      setEditing((current) => (current ? { ...current, caret: 'end', nonce: Date.now() } : current))
      return
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && !value) {
      event.preventDefault()
      deleteAndMerge(row)
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      commitRename()
      moveEdit(row, event.key === 'ArrowUp' ? -1 : 1)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setEditing(null)
      return
    }
    event.stopPropagation()
  }

  const onTitleKeyDown = (event, row) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    event.stopPropagation()
    const key = event.key
    if (key === 'Enter' || key === 'F2') {
      event.preventDefault()
      startEdit(row)
      return
    }
    if (key === 'Tab') {
      event.preventDefault()
      if (event.shiftKey) onOutdent(row.id)
      else onIndent(row.id)
      return
    }
    if (key === 'Backspace' || key === 'Delete') {
      event.preventDefault()
      onDelete(row.id)
      return
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const index = rows.findIndex((item) => item.id === row.id)
      const target = rows[index + (key === 'ArrowUp' ? -1 : 1)]
      if (target) { event.preventDefault(); onSelect(target.id); rowEls.current.get(target.id)?.scrollIntoView({ block: 'nearest' }) }
      return
    }
    if (key === 'ArrowRight' && row.children) {
      event.preventDefault()
      onToggle(row.id)
      return
    }
    if (key === 'ArrowLeft' && row.children && !row.collapsed) {
      event.preventDefault()
      onToggle(row.id)
      return
    }
    if (key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      startEdit(row, { value: key, caret: 'end' })
    }
  }

  const onDragOver = (event, row) => {
    if (!dragId || dragId === row.id) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientY - rect.top) / Math.max(1, rect.height)
    const zone = ratio < 0.3 ? 'before' : ratio > 0.7 ? 'after' : 'child'
    setDrop({ id: row.id, zone })
  }

  const finishDrop = (event) => {
    event.preventDefault()
    if (dragId && drop) onMove(dragId, drop)
    setDragId('')
    setDrop(null)
  }

  return (
    <aside className="mindmap-outline mmo" aria-label="导图大纲">
      <div className="mindmap-outline-head">
        <span className="ui-mono">OUTLINE · 大纲</span>
        <span className="mmo-count">{rows.length}</span>
        {onClose ? <IconBtn label="关闭大纲" onClick={onClose}><X size={12} /></IconBtn> : null}
      </div>
      <div className="mmo-list" role="tree" aria-label="大纲节点">
        {rows.map((row) => {
          const isEditing = editing?.id === row.id
          const isSelected = row.id === focusId
          return (
            <div
              key={row.id}
              ref={(el) => {
                if (el) rowEls.current.set(row.id, el)
                else rowEls.current.delete(row.id)
              }}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={row.children ? !row.collapsed : undefined}
              aria-selected={isSelected}
              className={`mmo-row${isSelected ? ' is-on' : ''}${row.free ? ' is-free' : ''}${drop?.id === row.id ? ` is-drop-${drop.zone}` : ''}${dragId === row.id ? ' is-dragging' : ''}`}
              style={{ paddingLeft: 6 + row.depth * 18 }}
              draggable={!readOnly && !isEditing}
              onDragStart={(event) => {
                event.dataTransfer?.setData('text/plain', row.id)
                if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
                setDragId(row.id)
              }}
              onDragOver={(event) => onDragOver(event, row)}
              onDrop={finishDrop}
              onDragEnd={() => { setDragId(''); setDrop(null) }}
            >
              {Array.from({ length: row.depth }).map((_, index) => (
                <span key={index} className="mmo-guide" style={{ left: 15 + index * 18 }} aria-hidden="true" />
              ))}
              {row.children ? (
                <button
                  type="button"
                  className="mindmap-outline-toggle"
                  onClick={(event) => { event.stopPropagation(); onToggle(row.id) }}
                  aria-label={row.collapsed ? '展开' : '折叠'}
                >
                  {row.collapsed ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
                </button>
              ) : <span className="mindmap-outline-dot" aria-hidden="true" />}
              {isEditing ? (
                <input
                  ref={inputRef}
                  className="mmo-input"
                  value={editing.value}
                  onChange={(event) => setEditing((current) => ({ ...current, value: event.target.value, caret: undefined }))}
                  onBlur={() => {
                    if (!editing) return
                    commitRename()
                    setEditing(null)
                  }}
                  onKeyDown={(event) => onInputKeyDown(event, row)}
                  aria-label="编辑节点标题"
                />
              ) : (
                <button
                  type="button"
                  className="mmo-title"
                  onClick={() => onSelect(row.id)}
                  onDoubleClick={() => startEdit(row)}
                  onKeyDown={(event) => onTitleKeyDown(event, row)}
                >
                  <span className="mmo-text">{row.title || '未命名节点'}</span>
                  {row.free ? <span className="mindmap-outline-free">浮动</span> : null}
                  {row.side ? <span className="mmo-side">L</span> : null}
                </button>
              )}
              <span className="mmo-grip" aria-hidden="true"><GripVertical size={10} /></span>
            </div>
          )
        })}
        {!rows.length ? <div className="mmo-empty">还没有节点。按 Enter 或点「+ 子节点」开始。</div> : null}
      </div>
      <div className="mmo-foot">
        <span><b>Tab</b> 降级</span>
        <span><b>⇧Tab</b> 升级</span>
        <span><b>Enter</b> 同级</span>
        <span><b>↑↓</b> 移动</span>
        <span><b>拖拽</b> 重排</span>
      </div>
    </aside>
  )
}