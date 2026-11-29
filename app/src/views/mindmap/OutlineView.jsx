import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, GripVertical, ImageIcon, MoreHorizontal, Paperclip, Plus, Trash2, X } from 'lucide-react'
import { PortalMenu } from './portal.jsx'

// 幕布式主大纲。结构参数照搬 Transno / 幕布：
// - 正文 16px / 行高 1.6 / 单行最小高度 24px；每条行距 3px；
// - 节点内容左内边距 31px，圆点 6×6 放在 18×18 的圆形容器里；
// - 每级缩进 28px，祖级竖线穿过父级圆点中心；
// - 悬停时左侧出现拖拽柄与加号，右侧出现更多菜单；折叠/展开点圆点。
// 所有增删改都通过 props 走 MindMapView 的同一份 doc，脑图实时同步。

function flatten(tree, collapsed) {
  const rows = []
  if (!tree?.root || collapsed.has(tree.root.id)) return rows
  const walk = (node, depth) => {
    if (!node) return
    for (const child of node.children) {
      const hasChildren = child.children.length > 0
      const isCollapsed = collapsed.has(child.id)
      rows.push({
        id: child.id,
        title: child.title,
        body: child.body,
        depth,
        children: child.children.length,
        collapsed: isCollapsed,
        free: Boolean(child.free),
        color: child.color || '',
        hasImage: Boolean(child.image),
        hasAttachment: Boolean(child.attachment),
      })
      if (hasChildren && !isCollapsed) walk(child, depth + 1)
    }
  }
  if (tree?.root) walk(tree.root, 0)
  return rows
}

function topLevelIds(ids, rows) {
  const index = new Map(rows.map((row, position) => [row.id, position]))
  const selected = new Set(ids)
  return ids.filter((id) => {
    let position = index.get(id)
    if (position === undefined) return false
    let cursor = position - 1
    while (cursor >= 0) {
      const row = rows[cursor]
      if (row.depth === 0) { if (selected.has(row.id)) return false; break }
      if (selected.has(row.id)) return false
      cursor -= 1
    }
    return true
  })
}

export default function OutlineView({
  tree,
  collapsed,
  focusId,
  readOnly,
  onSelect,
  onToggle,
  onToggleMany,
  onRename,
  onAddChild,
  onAddSibling,
  onDelete,
  onDeleteMany,
  onIndent,
  onOutdent,
  onMoveMany,
  onPaste,
  onRequestEditable,
  onEmbedImage,
  onEmbedDoc,
  onRemoveEmbed,
  onSetColor,
  onCopyText,
  onExportBranch,
  onSetCenter,
  onInsertNote,
  notes = [],
  colors = [],
  emptyState,
}) {
  const rows = useMemo(() => flatten(tree, collapsed), [tree, collapsed])
  const root = tree?.root || null
  const [editing, setEditing] = useState(null)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [drop, setDrop] = useState(null)
  const [dragIds, setDragIds] = useState([])
  const [rowMenu, setRowMenu] = useState(null)
  const [menuAnchor, setMenuAnchor] = useState(null)
  const [contextMenu, setContextMenu] = useState(null)
  const [noteMenu, setNoteMenu] = useState(null)
  const inputRef = useRef(null)
  const rootInputRef = useRef(null)
  const sectionRef = useRef(null)
  const rowEls = useRef(new Map())
  const lastFocusedNonce = useRef(0)
  const keepSelectionRef = useRef(false)
  const closingRef = useRef(false)
  const dragIdsRef = useRef([])
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const editingRef = useRef(editing)
  editingRef.current = editing
  const editValueRef = useRef('')
  const handlersRef = useRef({})
  handlersRef.current = { onRename, onDelete }

  // 切到脑图 / 其它视图时 OutlineView 会卸载：把正在编辑的内容落盘，空的新行删掉，
  // 避免留下「新主题」占位节点。
  useEffect(() => () => {
    const current = editingRef.current
    if (!current) return
    const value = String(editValueRef.current || '').trim()
    if (current.isRoot) {
      if (value) handlersRef.current.onRename?.(current.id, value)
      return
    }
    if (!value && current.fresh) handlersRef.current.onDelete?.(current.id)
    else if (value) handlersRef.current.onRename?.(current.id, value)
  }, [])

  const selectedCount = selectedIds.size
  const rowIndex = useMemo(() => new Map(rows.map((row, index) => [row.id, index])), [rows])

  // 外部跳转（搜索 / 脑图选中）时滚动到对应行。
  useEffect(() => {
    if (!focusId) return
    rowEls.current.get(focusId)?.scrollIntoView({ block: 'nearest' })
  }, [focusId])

  useEffect(() => {
    if (keepSelectionRef.current) { keepSelectionRef.current = false; return }
    if (focusId) setSelectedIds(new Set([focusId]))
    else if (!editing) setSelectedIds(new Set())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId])

  // 新行要等父级 rows 更新后再聚焦。
  useEffect(() => {
    if (!editing) return
    const el = editing.isRoot ? rootInputRef.current : inputRef.current
    if (!el || lastFocusedNonce.current === editing.nonce) return
    lastFocusedNonce.current = editing.nonce
    closingRef.current = false
    const frame = requestAnimationFrame(() => {
      el.focus({ preventScroll: false })
      if (editing.caret === 'end') el.setSelectionRange(el.value.length, el.value.length)
      else if (editing.caret === 'all') el.select()
      else el.setSelectionRange(0, 0)
      autoSize(el)
    })
    return () => cancelAnimationFrame(frame)
  }, [editing, rows])

  useEffect(() => {
    if (editing && !editing.isRoot && !rows.some((row) => row.id === editing.id)) setEditing(null)
  }, [rows, editing])

  const autoSize = (el) => {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(26, el.scrollHeight)}px`
  }

  const beginEdit = (row, options = {}) => {
    if (readOnly || !row) return
    closingRef.current = false
    const value = options.value !== undefined ? options.value : row.title
    editValueRef.current = value
    setEditing({
      id: row.id,
      initialValue: value,
      caret: options.caret || 'all',
      fresh: Boolean(options.fresh),
      nonce: Date.now(),
    })
    if (!keepSelectionRef.current) setSelectedIds(new Set([row.id]))
    onSelect(row.id)
  }

  const beginRootEdit = (options = {}) => {
    if (readOnly || !root) return
    closingRef.current = false
    const value = options.value !== undefined ? options.value : root.title
    editValueRef.current = value
    setEditing({
      id: root.id,
      isRoot: true,
      initialValue: value,
      caret: options.caret || 'all',
      nonce: Date.now(),
    })
  }

  const startEditing = (id, initialValue, options = {}) => {
    const value = initialValue === undefined ? '' : initialValue
    const fresh = Boolean(options.fresh)
    editValueRef.current = value
    setEditing({
      id,
      initialValue: value,
      caret: options.caret || 'end',
      fresh,
      nonce: Date.now(),
    })
  }

  const applyEditValue = () => {
    if (!editing) return false
    const value = String(editValueRef.current || '').trim()
    if (editing.isRoot) {
      if (value && value !== root?.title) onRename(root.id, value)
      return Boolean(value)
    }
    const row = rowsRef.current.find((item) => item.id === editing.id)
    if (!row) return false
    if (!value) {
      // 只有「刚创建、还没写内容」的空行才删除；已有节点被清空标题时保留原节点，
      // 避免误删整棵子树。显式删除请按 Backspace（行首）或 Delete。
      if (editing.fresh) onDelete(row.id)
      return false
    }
    if (value !== row.title) onRename(row.id, value)
    return true
  }

  const finishEdit = () => {
    closingRef.current = true
    setEditing(null)
  }

  const commit = () => {
    const ok = applyEditValue()
    finishEdit()
    return ok
  }

  const commitAndAdd = (row, mode) => {
    const blank = Boolean(editing?.fresh) && !String(editValueRef.current || '').trim()
    if (blank) {
      // 空的新行按 Enter：直接在当前行后生成新的空行，避免留下「新主题」占位节点。
      const id = mode === 'child' ? onAddChild(row.id) : onAddSibling(row.id)
      finishEdit()
      onDelete(row.id)
      if (id) startEditing(id, '', { fresh: true })
      return
    }
    applyEditValue()
    finishEdit()
    const id = mode === 'child' ? onAddChild(row.id) : onAddSibling(row.id)
    if (!id) return
    // 新节点在父级 doc 里已经同步创建，这里先占位，等 rows 更新后聚焦。
    startEditing(id, '', { fresh: true })
  }

  const moveEditToRow = (row, direction, caret = 'end') => {
    const index = rowIndex.get(row.id)
    const target = rows[index + direction]
    if (!target) { setEditing(null); return }
    startEditing(target.id, target.title, { caret })
    onSelect(target.id)
  }

  const onInputKeyDown = (event, row) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    event.stopPropagation()
    const value = editValueRef.current || ''
    const el = event.currentTarget
    const start = el.selectionStart ?? 0
    const end = el.selectionEnd ?? 0

    if (event.key === 'Enter') {
      event.preventDefault()
      if (editing?.isRoot) {
        commit()
        const id = onAddChild(row.id)
        if (id) startEditing(id, '', { fresh: true })
        return
      }
      if (event.shiftKey) { commit(); return }
      commitAndAdd(row, 'sibling')
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      if (!editing?.isRoot) {
        const blank = Boolean(editing?.fresh) && !String(editValueRef.current || '').trim()
        if (!blank) applyEditValue()
        if (event.shiftKey) onOutdent(row.id)
        else onIndent(row.id)
        setEditing((current) => (current ? { ...current, caret: 'end', nonce: Date.now() } : current))
      }
      return
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && start === 0 && end === 0 && !editing?.isRoot) {
      event.preventDefault()
      const index = rowIndex.get(row.id)
      const previous = rows[index - 1]
      if (!value) {
        finishEdit()
        onDelete(row.id)
        if (previous) startEditing(previous.id, previous.title)
        return
      }
      if (previous) {
        finishEdit()
        onRename(previous.id, `${previous.title}${value}`)
        onDelete(row.id)
        startEditing(previous.id, `${previous.title}${value}`)
        return
      }
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const before = value.lastIndexOf('\n', Math.max(0, start - 1))
      const after = value.indexOf('\n', end)
      const atEdge = event.key === 'ArrowUp' ? before === -1 : after === -1
      if (atEdge) {
        event.preventDefault()
        applyEditValue()
        moveEditToRow(row, event.key === 'ArrowUp' ? -1 : 1, 'end')
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      applyEditValue()
      finishEdit()
      sectionRef.current?.focus({ preventScroll: true })
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      applyEditValue()
      finishEdit()
      onToggle(row.id)
    }
  }

  const onInputBlur = (id, nonce) => {
    const current = editingRef.current
    if (!current || current.id !== id || current.nonce !== nonce) return
    if (closingRef.current) return
    applyEditValue()
    setEditing(null)
  }

  const onPasteInput = (event, row) => {
    const text = event.clipboardData?.getData('text/plain') || ''
    if (!text.includes('\n')) return
    event.preventDefault()
    applyEditValue()
    finishEdit()
    const id = onPaste(row.id, text)
    if (id) {
      keepSelectionRef.current = true
      onSelect(id)
    }
  }

  const selectRow = (row, event) => {
    sectionRef.current?.focus({ preventScroll: true })
    const meta = event?.metaKey || event?.ctrlKey
    const shift = event?.shiftKey
    if (meta) {
      const next = new Set(selectedIds)
      if (next.has(row.id)) next.delete(row.id)
      else next.add(row.id)
      keepSelectionRef.current = true
      setSelectedIds(next)
      onSelect(next.has(row.id) ? row.id : Array.from(next).at(-1) || '')
      return
    }
    if (shift) {
      const anchor = focusId && rowIndex.has(focusId) ? focusId : row.id
      const from = rowIndex.get(anchor)
      const to = rowIndex.get(row.id)
      if (from !== undefined && to !== undefined) {
        const range = rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.id)
        keepSelectionRef.current = true
        setSelectedIds(new Set(range))
        onSelect(row.id)
        return
      }
    }
    setSelectedIds(new Set([row.id]))
    if (row.id === focusId && !editing) beginEdit(row)
    else onSelect(row.id)
  }

  const targetIds = () => (selectedIds.size ? Array.from(selectedIds) : (focusId ? [focusId] : []))

  const deleteSelected = () => {
    const ids = targetIds()
    if (!ids.length) return
    setSelectedIds(new Set())
    if (ids.length === 1) onDelete(ids[0])
    else onDeleteMany(ids)
  }

  const indentSelected = () => {
    for (const id of topLevelIds(targetIds(), rows)) onIndent(id)
  }

  const outdentSelected = () => {
    for (const id of topLevelIds(targetIds(), rows)) onOutdent(id)
  }

  const onSectionKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const target = event.target
    if (target instanceof HTMLElement && (target.closest('textarea, input, [contenteditable="true"]'))) return
    const mod = event.metaKey || event.ctrlKey
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      setSelectedIds(new Set(rows.map((row) => row.id)))
      return
    }
    if (mod && event.key === 'Enter') {
      event.preventDefault()
      const ids = selectedIds.size ? Array.from(selectedIds) : (focusId ? [focusId] : [])
      if (ids.length) onToggleMany(ids)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setSelectedIds(new Set())
      setRowMenu(null)
      return
    }
    if (!selectedIds.size && focusId) setSelectedIds(new Set([focusId]))
    const activeId = focusId || Array.from(selectedIds).at(-1)
    const row = rows.find((item) => item.id === activeId)
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      if (!rows.length) return
      const index = row ? rowIndex.get(row.id) : -1
      const next = rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)))]
      if (!next) return
      setSelectedIds(new Set([next.id]))
      onSelect(next.id)
      return
    }
    if (!row) return
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault()
      beginEdit(row)
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      if (event.shiftKey) outdentSelected()
      else indentSelected()
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      deleteSelected()
      return
    }
    if (event.key === ' ') {
      event.preventDefault()
      onToggle(row.id)
      return
    }
    if (event.key.length === 1 && !mod && !event.altKey) {
      event.preventDefault()
      beginEdit(row, { value: event.key, caret: 'end' })
    }
  }

  const startDrag = (event, row) => {
    const base = selectedIds.has(row.id) ? Array.from(selectedIds) : [row.id]
    const ids = topLevelIds(base, rows)
    dragIdsRef.current = ids
    setDragIds(ids)
    event.dataTransfer?.setData('text/plain', ids.join(','))
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  }

  const onRowDragOver = (event, row) => {
    const ids = dragIdsRef.current
    if (!ids.length) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    if (ids.includes(row.id)) { setDrop(null); return }
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientY - rect.top) / Math.max(1, rect.height)
    const zone = ratio < 0.28 ? 'before' : ratio > 0.72 ? 'after' : 'child'
    setDrop({ id: row.id, zone })
  }

  const finishDrop = (event) => {
    event.preventDefault()
    const ids = dragIdsRef.current
    if (ids.length && drop) onMoveMany(ids, drop)
    dragIdsRef.current = []
    setDragIds([])
    setDrop(null)
  }

  const openRowMenu = (event, row) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setMenuAnchor({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })
    setRowMenu(row.id)
  }

  const menuRow = rowMenu ? rows.find((row) => row.id === rowMenu) : null
  const contextRow = contextMenu ? rows.find((row) => row.id === contextMenu.id) : null

  // 行菜单与右键菜单共用同一套动作；区别只有弹出位置。
  const renderNodeMenu = (row, close) => {
    const openNotePicker = () => {
      const point = contextMenu
        ? { x: contextMenu.x, y: contextMenu.y }
        : { x: menuAnchor?.left || 220, y: menuAnchor?.bottom || 220 }
      close()
      setNoteMenu({ ...point, nodeId: row.id })
    }
    return (
      <>
        <div className="mmo2-menu-title">{row.title}</div>
        <button type="button" onClick={() => { close(); beginEdit(row) }}>编辑标题</button>
        <button type="button" onClick={() => { close(); const id = onAddChild(row.id); if (id) startEditing(id, '', { fresh: true }) }} disabled={readOnly}>添加子节点</button>
        <button type="button" onClick={() => { close(); const id = onAddSibling(row.id); if (id) startEditing(id, '', { fresh: true }) }} disabled={readOnly}>添加同级</button>
        {row.children ? <button type="button" onClick={() => { close(); onToggle(row.id) }}>{row.collapsed ? '展开分支' : '折叠分支'}</button> : null}
        <div className="mmo2-menu-sep" />
        <div className="mmo2-menu-label">嵌入</div>
        <button type="button" onClick={() => { close(); onEmbedImage?.(row.id) }} disabled={readOnly}><ImageIcon size={12} /> 嵌入图片…</button>
        <button type="button" onClick={() => { close(); onEmbedDoc?.(row.id) }} disabled={readOnly}><Paperclip size={12} /> 嵌入文稿…</button>
        <button type="button" onClick={openNotePicker} disabled={readOnly || !notes.length}>插入笔记片段…</button>
        {(row.hasImage || row.hasAttachment) ? <button type="button" onClick={() => { close(); onRemoveEmbed?.(row.id) }} disabled={readOnly}>移除嵌入内容</button> : null}
        <div className="mmo2-menu-sep" />
        <div className="mmo2-menu-label">节点颜色</div>
        <div className="mmo2-colors" role="group" aria-label="节点颜色">
          <button type="button" className={!row.color ? 'is-on' : ''} onClick={() => { close(); onSetColor?.(row.id, '') }}>默认</button>
          {colors.map((color) => (
            <button key={color} type="button" className={row.color === color ? 'is-on' : ''} style={{ background: color }} aria-label={`节点颜色 ${color}`} onClick={() => { close(); onSetColor?.(row.id, color) }} />
          ))}
        </div>
        <button type="button" onClick={() => { close(); onCopyText?.(row.id) }}>复制文字</button>
        <div className="mmo2-menu-sep" />
        <button type="button" onClick={() => { close(); onExportBranch?.(row.id) }}>导出分支 Markdown</button>
        <button type="button" onClick={() => { close(); onSetCenter?.(row.id) }}>设为中心</button>
        <button type="button" className="is-danger" onClick={() => { close(); onDelete(row.id) }} disabled={readOnly}>删除节点及子级</button>
      </>
    )
  }

  const allSelected = rows.length > 0 && selectedIds.size === rows.length

  if (!root) {
    return (
      <section className="mmo2" aria-label="大纲视图">
        <div className="mmo2-scroll">
          <div className="mmo2-doc mmo2-doc-empty">{emptyState}</div>
        </div>
      </section>
    )
  }

  return (
    <section
      className="mmo2"
      aria-label="大纲视图"
      ref={sectionRef}
      tabIndex={0}
      onKeyDown={onSectionKeyDown}
      onClick={() => { setRowMenu(null); setContextMenu(null) }}
    >
      {readOnly ? (
        <div className="mmo2-readonly" role="status">
          <span>当前是笔记库只读预览。转为可编辑导图后即可直接在大纲里编辑。</span>
          <button type="button" onClick={onRequestEditable}>转为可编辑导图</button>
        </div>
      ) : null}
      <div className="mmo2-scroll">
        <div className="mmo2-doc">
          <div className="mmo2-root">
            {editing?.isRoot ? (
              <textarea
                ref={rootInputRef}
                className="mmo2-root-input"
                defaultValue={editing.initialValue}
                rows={1}
                onInput={(event) => { editValueRef.current = event.target.value; autoSize(event.target) }}
                onKeyDown={(event) => onInputKeyDown(event, { id: root.id, isRoot: true })}
                onBlur={() => onInputBlur(root.id, editing.nonce)}
                aria-label="中心主题"
              />
            ) : (
              <h1
                className="mmo2-root-title"
                onClick={() => { if (!readOnly) beginRootEdit() }}
                onDoubleClick={() => beginRootEdit()}
                title={readOnly ? undefined : '点击编辑中心主题'}
              >{root.title}</h1>
            )}
            {root.body ? <p className="mmo2-root-note">{root.body}</p> : null}
          </div>
          <div className="mmo2-rule" aria-hidden="true" />

          {root.children.length && collapsed.has(root.id) ? (
            <button type="button" className="mmo2-collapsed" onClick={() => onToggle(root.id)}>
              <ChevronRight size={13} />
              中心主题已折叠，展开 {root.children.length} 个分支
            </button>
          ) : null}

          <div className="mmo2-list" role="tree" aria-label="大纲节点" aria-multiselectable="true">
            {rows.map((row) => {
              const isEditing = editing?.id === row.id && !editing?.isRoot
              const isSelected = selectedIds.has(row.id)
              const isFocus = focusId === row.id
              const guides = Array.from({ length: row.depth }).map((_, index) => (
                <span key={index} className="mmo2-guide" style={{ left: `${53 + index * 28}px` }} aria-hidden="true" />
              ))
              return (
                <div
                  key={row.id}
                  ref={(el) => { if (el) rowEls.current.set(row.id, el); else rowEls.current.delete(row.id) }}
                  role="treeitem"
                  aria-level={row.depth + 1}
                  aria-expanded={row.children ? !row.collapsed : undefined}
                  aria-selected={isSelected}
                  data-outline-id={row.id}
                  className={`mmo2-row${isSelected ? ' is-selected' : ''}${isFocus ? ' is-focus' : ''}${isEditing ? ' is-editing' : ''}${dragIds.includes(row.id) ? ' is-dragging' : ''}${drop?.id === row.id ? ` is-drop-${drop.zone}` : ''}${row.free ? ' is-free' : ''}`}
                  style={{ '--depth': row.depth, paddingLeft: `${44 + row.depth * 28}px` }}
                  onClick={(event) => {
                    if (isEditing) return
                    selectRow(row, event)
                  }}
                  onDoubleClick={() => { if (!readOnly) beginEdit(row) }}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    setRowMenu(null)
                    setContextMenu({ x: event.clientX, y: event.clientY, id: row.id })
                    onSelect(row.id)
                  }}
                  onDragOver={(event) => onRowDragOver(event, row)}
                  onDrop={finishDrop}
                >
                  {guides}
                  <div className="mmo2-tools" style={{ left: `${2 + row.depth * 28}px` }}>
                    <span
                      className="mmo2-tool mmo2-grip"
                      role="button"
                      tabIndex={-1}
                      draggable={!readOnly && !isEditing}
                      onDragStart={(event) => startDrag(event, row)}
                      onDragEnd={() => { dragIdsRef.current = []; setDragIds([]); setDrop(null) }}
                      title="拖拽排序 / 成为子级"
                    ><GripVertical size={13} /></span>
                    <button
                      type="button"
                      className="mmo2-tool"
                      title="添加子节点"
                      disabled={readOnly}
                      onClick={(event) => { event.stopPropagation(); const id = onAddChild(row.id); if (id) startEditing(id, '', { fresh: true }) }}
                    ><Plus size={14} /></button>
                  </div>
                  <button
                    type="button"
                    className={`mmo2-bullet${row.children ? ' has-kids' : ''}${row.collapsed ? ' is-collapsed' : ''}`}
                    aria-label={row.children ? (row.collapsed ? '展开' : '折叠') : '节点'}
                    onClick={(event) => { event.stopPropagation(); if (row.children) onToggle(row.id) }}
                  >
                    <span className="mmo2-dot" aria-hidden="true" />
                    {row.children ? <span className="mmo2-chevron" aria-hidden="true"><ChevronRight size={11} /></span> : null}
                  </button>
                  <div className="mmo2-content">
                    {isEditing ? (
                      <textarea
                        ref={inputRef}
                        className="mmo2-input"
                        defaultValue={editing.initialValue}
                        rows={1}
                        spellCheck={false}
                        placeholder="输入内容，按 Enter 新建同级"
                        onInput={(event) => { editValueRef.current = event.target.value; autoSize(event.target) }}
                        onKeyDown={(event) => onInputKeyDown(event, row)}
                        onBlur={() => onInputBlur(row.id, editing.nonce)}
                        onPaste={(event) => onPasteInput(event, row)}
                        aria-label="编辑节点"
                      />
                    ) : (
                      <div className="mmo2-title" title={readOnly ? undefined : '单击选中，再次单击 / 双击编辑'}>
                        {row.title || '未命名节点'}
                        {row.free ? <span className="mmo2-free">浮动</span> : null}
                      </div>
                    )}
                    {row.body && !isEditing ? <div className="mmo2-note">{row.body}</div> : null}
                  </div>
                  <button
                    type="button"
                    className="mmo2-more"
                    title="更多"
                    onClick={(event) => openRowMenu(event, row)}
                  ><MoreHorizontal size={15} /></button>
                  {drop?.id === row.id && drop.zone !== 'child' ? (
                    <span className={`mmo2-drop-line is-${drop.zone}`} aria-hidden="true" />
                  ) : null}
                </div>
              )
            })}
            {!rows.length ? (
              <button
                type="button"
                className="mmo2-first-row"
                disabled={readOnly}
                onClick={() => { const id = onAddChild(root.id); if (id) startEditing(id, '', { fresh: true }) }}
              >
                <span className="mmo2-first-dot" aria-hidden="true" />
                输入第一个节点，或按 Enter 开始
              </button>
            ) : null}
          </div>
          <div className="mmo2-tail" aria-hidden="true" />
        </div>
      </div>

      {selectedCount > 1 ? (
        <div className="mmo2-selbar" role="toolbar" aria-label="多选操作">
          <span className="mmo2-selcount">已选 {selectedCount} 项</span>
          <button type="button" onClick={indentSelected} disabled={readOnly}>降级</button>
          <button type="button" onClick={outdentSelected} disabled={readOnly}>升级</button>
          <button type="button" className="is-danger" onClick={deleteSelected} disabled={readOnly}><Trash2 size={12} />删除</button>
          <button type="button" onClick={() => setSelectedIds(new Set())} aria-label="取消选择"><X size={12} /></button>
        </div>
      ) : null}

      <div className="mmo2-foot" aria-hidden={allSelected ? 'true' : undefined}>
        <span><b>Enter</b> 新建同级</span>
        <span><b>Tab</b> 降级</span>
        <span><b>⇧Tab</b> 升级</span>
        <span><b>⌘Enter</b> 折叠</span>
        <span><b>Backspace</b> 合并上一行</span>
        <span><b>拖拽</b> 排序 / 成子级</span>
        <span><b>粘贴多行</b> 自动成树</span>
      </div>

      <PortalMenu
        open={Boolean(rowMenu)}
        anchorRect={menuAnchor}
        className="mmo2-menu"
        ariaLabel="节点操作"
        align="start"
      >
        {menuRow ? renderNodeMenu(menuRow, () => { setRowMenu(null); setContextMenu(null) }) : null}
      </PortalMenu>

      <PortalMenu
        open={Boolean(contextMenu)}
        point={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        className="mmo2-menu mmo2-context"
        ariaLabel="节点右键菜单"
        align="start"
      >
        {contextRow ? renderNodeMenu(contextRow, () => { setRowMenu(null); setContextMenu(null) }) : null}
      </PortalMenu>

      <PortalMenu
        open={Boolean(noteMenu)}
        point={noteMenu ? { x: noteMenu.x, y: noteMenu.y } : null}
        className="mmo2-menu"
        ariaLabel="插入笔记片段"
        align="start"
      >
        <div className="mmo2-menu-title">插入笔记片段</div>
        {notes.slice(0, 18).map((note) => (
          <button
            key={note.path || note.title}
            type="button"
            title={note.path || ''}
            onClick={() => {
              const nodeId = noteMenu?.nodeId
              setNoteMenu(null)
              if (nodeId) onInsertNote?.(note, nodeId)
            }}
          >
            {note.title || note.name || note.path}
          </button>
        ))}
        {notes.length === 0 ? <div className="mmo2-menu-label">还没有笔记</div> : null}
      </PortalMenu>
    </section>
  )
}