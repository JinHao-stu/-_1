import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Frame, Layers, Link2, Maximize2, MousePointer2, Plus, Search, StickyNote,
  Trash2, Wand2, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import StaggeredMenu from '../../components/bits/comp/StaggeredMenu.jsx'
import Dock from '../../components/bits/comp/Dock.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import './canvas.css'

const EMPTY = { version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } }
const NODE_W = 224
const TONES = ['neutral', 'accent', 'warm', 'cool']

const clone = (doc) => ({
  version: 1,
  nodes: (doc?.nodes || []).map((n) => ({ ...n })),
  edges: (doc?.edges || []).map((e) => ({ ...e })),
  view: { ...EMPTY.view, ...(doc?.view || {}) },
})

const folderOf = (node) => {
  if (node.kind === 'card') return '闪卡'
  const path = String(node.path || '')
  return path.includes('/') ? path.split('/')[0] : '未分组'
}

const toneOf = (key) => TONES[[...String(key)].reduce((n, ch) => n + ch.charCodeAt(0), 0) % TONES.length]

const noteTitle = (note) => String(note?.name || note?.path || '未命名').replace(/\.md$/, '')

const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

function extractLinks(body) {
  const out = []
  const re = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g
  let m
  while ((m = re.exec(String(body || '')))) out.push(m[1].trim())
  return out
}

export default function CanvasView({ onNavigate }) {
  const { canvas, saveCanvas, notes = [], cards, offline } = useApp()
  const [toast, showToast] = useToast()
  const [doc, setDoc] = useState(() => clone(canvas || EMPTY))
  const [addOpen, setAddOpen] = useState(false)
  const [addTab, setAddTab] = useState('notes')
  const [query, setQuery] = useState('')
  const [hidden, setHidden] = useState(() => new Set())
  const [activeId, setActiveId] = useState(null)
  const [layersOpen, setLayersOpen] = useState(true)
  const [saving, setSaving] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const boardRef = useRef(null)
  const dragRef = useRef(null)
  const panRef = useRef(null)
  const saveTimer = useRef(null)
  const lastJson = useRef(JSON.stringify(clone(canvas || EMPTY)))
  const viewRef = useRef(doc.view)
  const docRef = useRef(doc)
  viewRef.current = doc.view
  docRef.current = doc

  const apply = useCallback((next, { save = true } = {}) => {
    setDoc(next)
    lastJson.current = JSON.stringify(next)
    if (!save) return
    setSaving(true)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      try {
        await saveCanvas(next)
      } catch (err) {
        showToast(err.message || '画布保存失败', 'warn')
      } finally {
        setSaving(false)
      }
    }, 600)
  }, [saveCanvas, showToast])

  useEffect(() => {
    const incoming = JSON.stringify(clone(canvas || EMPTY))
    if (incoming === lastJson.current) return
    lastJson.current = incoming
    setDoc(clone(canvas || EMPTY))
  }, [canvas])

  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current) }, [])

  const visibleNodes = useMemo(
    () => doc.nodes.filter((n) => !hidden.has(folderOf(n))),
    [doc.nodes, hidden]
  )
  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes])
  const visibleEdges = useMemo(
    () => doc.edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to)),
    [doc.edges, visibleIds]
  )
  const folders = useMemo(() => {
    const map = new Map()
    for (const node of doc.nodes) {
      const key = folderOf(node)
      map.set(key, (map.get(key) || 0) + 1)
    }
    return [...map.entries()]
  }, [doc.nodes])

  const cardItems = cards?.items || []

  const centerWorld = () => {
    const rect = boardRef.current?.getBoundingClientRect()
    const v = viewRef.current
    const w = rect?.width || 900
    const h = rect?.height || 620
    return { x: (w / 2 - v.x) / v.zoom - NODE_W / 2, y: (h / 2 - v.y) / v.zoom - 70 }
  }

  const buildEdges = (nodes) => {
    const byTitle = new Map()
    for (const n of nodes) if (n.kind === 'note') byTitle.set(n.title, n)
    const seen = new Set()
    const edges = []
    for (const n of nodes) {
      if (n.kind !== 'note') continue
      for (const link of extractLinks(n.body)) {
        const target = byTitle.get(link)
        if (!target || target.id === n.id) continue
        const key = `${n.id}->${target.id}`
        if (seen.has(key)) continue
        seen.add(key)
        edges.push({ id: uid('edge'), from: n.id, to: target.id })
      }
    }
    return edges
  }

  const importAllNotes = () => {
    const existing = new Set(doc.nodes.filter((n) => n.kind === 'note').map((n) => n.path))
    const fresh = notes.filter((n) => !existing.has(n.path))
    if (!fresh.length) {
      showToast('所有笔记都已在画布上', 'info')
      return
    }
    const byFolder = new Map()
    for (const note of fresh) {
      const key = String(note.folder || '未分组')
      if (!byFolder.has(key)) byFolder.set(key, [])
      byFolder.get(key).push(note)
    }
    const startCol = doc.nodes.length ? Math.max(...doc.nodes.map((n) => n.x)) / 300 + 1 : 0
    const added = []
    let col = startCol
    for (const [folder, group] of byFolder) {
      group.forEach((note, row) => {
        added.push({
          id: uid('node'),
          kind: 'note',
          title: noteTitle(note),
          body: String(note.body || note.content || '').slice(0, 1200),
          path: note.path,
          cardId: '',
          x: col * 300,
          y: row * 190,
          w: NODE_W,
          tone: toneOf(folder),
          createdAt: new Date().toISOString(),
        })
      })
      col += 1
    }
    const nodes = [...doc.nodes, ...added]
    apply({ ...doc, nodes, edges: buildEdges(nodes) })
    showToast(`已加入 ${added.length} 篇笔记`, 'success')
  }

  const addNote = (note) => {
    if (doc.nodes.some((n) => n.kind === 'note' && n.path === note.path)) {
      showToast('这篇笔记已经在画布上', 'info')
      return
    }
    const pos = centerWorld()
    const node = {
      id: uid('node'),
      kind: 'note',
      title: noteTitle(note),
      body: String(note.body || note.content || '').slice(0, 1200),
      path: note.path,
      cardId: '',
      x: Math.round(pos.x + (Math.random() * 60 - 30)),
      y: Math.round(pos.y + (Math.random() * 60 - 30)),
      w: NODE_W,
      tone: toneOf(note.folder || '未分组'),
      createdAt: new Date().toISOString(),
    }
    const nodes = [...doc.nodes, node]
    apply({ ...doc, nodes, edges: buildEdges(nodes) })
    showToast('已放到画布中央', 'success')
  }

  const addCard = (card) => {
    if (doc.nodes.some((n) => n.cardId === card.id)) {
      showToast('这张闪卡已经在画布上', 'info')
      return
    }
    const pos = centerWorld()
    const node = {
      id: uid('node'),
      kind: 'card',
      title: card.front,
      body: String(card.back || '').slice(0, 600),
      path: card.notePath || '',
      cardId: card.id,
      x: Math.round(pos.x),
      y: Math.round(pos.y + 90),
      w: NODE_W,
      tone: 'warm',
      createdAt: new Date().toISOString(),
    }
    const nodes = [...doc.nodes, node]
    apply({ ...doc, nodes, edges: buildEdges(nodes) })
    showToast('已加入闪卡节点', 'success')
  }

  const arrange = () => {
    const groups = new Map()
    for (const node of doc.nodes) {
      const key = folderOf(node)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(node)
    }
    const positioned = []
    let col = 0
    for (const [, group] of groups) {
      group.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'))
      group.forEach((node, row) => {
        positioned.push({ ...node, x: col * 300, y: row * 190 })
      })
      col += 1
    }
    apply({ ...doc, nodes: positioned, edges: buildEdges(positioned) })
    requestAnimationFrame(fit)
    showToast('按文件夹重新排布', 'success')
  }

  const fit = () => {
    const rect = boardRef.current?.getBoundingClientRect()
    const list = doc.nodes.filter((n) => !hidden.has(folderOf(n)))
    if (!rect || !list.length) {
      apply({ ...doc, view: { x: 0, y: 0, zoom: 1 } })
      return
    }
    const minX = Math.min(...list.map((n) => n.x))
    const minY = Math.min(...list.map((n) => n.y))
    const maxX = Math.max(...list.map((n) => n.x + (n.w || NODE_W)))
    const maxY = Math.max(...list.map((n) => n.y + 150))
    const pad = 60
    const zoom = Math.max(0.25, Math.min(1.4, Math.min((rect.width - pad * 2) / (maxX - minX), (rect.height - pad * 2) / (maxY - minY))))
    apply({
      ...doc,
      view: {
        zoom,
        x: (rect.width - (maxX - minX) * zoom) / 2 - minX * zoom,
        y: (rect.height - (maxY - minY) * zoom) / 2 - minY * zoom,
      },
    }, { save: false })
  }

  const zoomBy = (factor) => {
    const rect = boardRef.current?.getBoundingClientRect()
    const v = viewRef.current
    const cx = (rect?.width || 900) / 2
    const cy = (rect?.height || 620) / 2
    const zoom = Math.max(0.25, Math.min(2.5, v.zoom * factor))
    const world = { x: (cx - v.x) / v.zoom, y: (cy - v.y) / v.zoom }
    apply({ ...doc, view: { zoom, x: cx - world.x * zoom, y: cy - world.y * zoom } }, { save: false })
  }

  const removeNode = (id) => {
    const nodes = doc.nodes.filter((n) => n.id !== id)
    apply({ ...doc, nodes, edges: doc.edges.filter((e) => e.from !== id && e.to !== id) })
    setActiveId(null)
  }

  const clearAll = () => {
    apply({ ...EMPTY })
    setClearOpen(false)
    setActiveId(null)
    showToast('画布已清空', 'info')
  }

  // 拖拽节点
  const startNodeDrag = (e, node) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const v = viewRef.current
    dragRef.current = {
      id: node.id,
      sx: e.clientX,
      sy: e.clientY,
      ox: node.x,
      oy: node.y,
      zoom: v.zoom,
      moved: false,
    }
    setActiveId(node.id)
  }

  const onNodeMove = (e) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = (e.clientX - drag.sx) / drag.zoom
    const dy = (e.clientY - drag.sy) / drag.zoom
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
    drag.nx = Math.round(drag.ox + dx)
    drag.ny = Math.round(drag.oy + dy)
    setDoc((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === drag.id ? { ...n, x: drag.nx, y: drag.ny } : n)),
    }))
  }

  const persist = (next, delay = 600) => {
    lastJson.current = JSON.stringify(next)
    setSaving(true)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      try { await saveCanvas(next) } catch (err) { showToast(err.message || '画布保存失败', 'warn') } finally { setSaving(false) }
    }, delay)
  }

  const endNodeDrag = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag || !drag.moved) return
    const base = docRef.current
    const next = {
      ...base,
      nodes: base.nodes.map((n) => (
        n.id === drag.id ? { ...n, x: drag.nx ?? n.x, y: drag.ny ?? n.y } : n
      )),
    }
    setDoc(next)
    persist(next)
  }

  // 平移画布
  const startPan = (e) => {
    if (e.button !== 0) return
    if (e.target.closest('.canvas-node')) return
    const v = viewRef.current
    panRef.current = { sx: e.clientX, sy: e.clientY, ox: v.x, oy: v.y, nx: v.x, ny: v.y }
    setActiveId(null)
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const onPanMove = (e) => {
    const pan = panRef.current
    if (!pan) return
    pan.nx = pan.ox + (e.clientX - pan.sx)
    pan.ny = pan.oy + (e.clientY - pan.sy)
    setDoc((prev) => ({ ...prev, view: { ...prev.view, x: pan.nx, y: pan.ny } }))
  }

  const endPan = () => {
    const pan = panRef.current
    if (!pan) return
    panRef.current = null
    if (pan.nx === pan.ox && pan.ny === pan.oy) return
    const next = { ...docRef.current, view: { ...docRef.current.view, x: pan.nx, y: pan.ny } }
    setDoc(next)
    persist(next, 800)
  }

  // 滚轮：Ctrl/⌘ 缩放，否则平移
  useEffect(() => {
    const el = boardRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect()
        const v = viewRef.current
        const factor = Math.exp(-e.deltaY * 0.0016)
        const zoom = Math.max(0.25, Math.min(2.5, v.zoom * factor))
        const px = e.clientX - rect.left
        const py = e.clientY - rect.top
        const world = { x: (px - v.x) / v.zoom, y: (py - v.y) / v.zoom }
        setDoc((prev) => ({ ...prev, view: { zoom, x: px - world.x * zoom, y: py - world.y * zoom } }))
      } else {
        setDoc((prev) => ({ ...prev, view: { ...prev.view, x: prev.view.x - e.deltaX, y: prev.view.y - e.deltaY } }))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const openNode = (node) => {
    if (node.kind === 'note' && node.path) { onNavigate?.('vault', { path: node.path }); return }
    if (node.kind === 'card') { onNavigate?.('cards', { review: true }); return }
    setActiveId(node.id)
  }

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase()
    return notes.filter((n) => !q || `${n.path} ${n.body || ''}`.toLowerCase().includes(q)).slice(0, 60)
  }, [notes, query])

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase()
    return cardItems.filter((c) => !q || `${c.front} ${c.back}`.toLowerCase().includes(q)).slice(0, 60)
  }, [cardItems, query])

  const toggleFolder = (key) => {
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const activeNode = doc.nodes.find((n) => n.id === activeId) || null
  const view = doc.view

  return (
    <div className="canvas-view">
      <header className="canvas-head">
        <div className="canvas-title">
          <span className="canvas-kicker ui-mono">SPATIAL BOARD</span>
          <span className="canvas-name serif-display">画布</span>
          <span className="canvas-meta">{doc.nodes.length} 节点 · {doc.edges.length} 连线{offline ? ' · 本地' : ''}</span>
          {saving && <span className="canvas-saving ui-mono">保存中…</span>}
        </div>
        <div className="canvas-head-actions">
          <Btn size="sm" variant="ghost" onClick={importAllNotes} icon={<StickyNote size={12} />}>导入全部笔记</Btn>
          <Btn size="sm" variant="ghost" onClick={() => { setQuery(''); setAddOpen(true) }} icon={<Plus size={12} />}>添加节点</Btn>
          <Btn size="sm" variant="primary" onClick={arrange} icon={<Wand2 size={12} />}>自动排列</Btn>
        </div>
      </header>

      <div
        ref={boardRef}
        className={`canvas-board${panRef.current ? ' is-panning' : ''}`}
        onPointerDown={startPan}
        onPointerMove={(e) => { onPanMove(e); onNodeMove(e) }}
        onPointerUp={() => { endPan(); endNodeDrag() }}
        onPointerCancel={() => { endPan(); endNodeDrag() }}
        onPointerLeave={() => { endPan(); endNodeDrag() }}
      >
        <div className="canvas-grid" aria-hidden="true" />
        <div
          className="canvas-world"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
        >
          <svg className="canvas-edges" width="1" height="1" aria-hidden="true">
            {visibleEdges.map((edge) => {
              const a = doc.nodes.find((n) => n.id === edge.from)
              const b = doc.nodes.find((n) => n.id === edge.to)
              if (!a || !b) return null
              const x1 = a.x + (a.w || NODE_W) / 2
              const y1 = a.y + 52
              const x2 = b.x + (b.w || NODE_W) / 2
              const y2 = b.y + 52
              const mx = (x1 + x2) / 2
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                  className="canvas-edge"
                />
              )
            })}
          </svg>
          {visibleNodes.map((node) => (
            <article
              key={node.id}
              className={`canvas-node tone-${node.tone || 'neutral'}${activeId === node.id ? ' is-active' : ''}`}
              style={{ left: node.x, top: node.y, width: node.w || NODE_W }}
              onPointerDown={(e) => startNodeDrag(e, node)}
              onDoubleClick={() => openNode(node)}
              onMouseDown={() => setActiveId(node.id)}
            >
              <div className="canvas-node-head">
                <span className="canvas-node-kind ui-mono">{node.kind === 'card' ? 'CARD' : node.kind === 'note' ? 'NOTE' : 'TEXT'}</span>
                <div className="canvas-node-tools">
                  <button
                    type="button"
                    className="canvas-node-btn"
                    aria-label="打开"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); openNode(node) }}
                  ><MousePointer2 size={11} /></button>
                  <button
                    type="button"
                    className="canvas-node-btn"
                    aria-label="移除"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); removeNode(node.id) }}
                  ><X size={11} /></button>
                </div>
              </div>
              <div className="canvas-node-title">{node.title}</div>
              {node.body ? <div className="canvas-node-body">{node.body.slice(0, 140)}</div> : null}
              <div className="canvas-node-foot ui-mono">{folderOf(node)}</div>
            </article>
          ))}
        </div>

        <aside className={`canvas-layers${layersOpen ? ' is-open' : ''}`} onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className="canvas-layers-toggle" onClick={() => setLayersOpen((v) => !v)} aria-label="图层">
            <Layers size={14} />
            <span className="ui-mono">图层</span>
          </button>
          <div className="canvas-layers-list">
            {folders.length === 0 && <div className="canvas-layers-empty">添加节点后，这里会按文件夹分组。</div>}
            {folders.map(([key, count], i) => (
              <button
                key={key}
                type="button"
                className={`canvas-layer${hidden.has(key) ? ' is-off' : ''}`}
                style={{ animationDelay: `${i * 45}ms` }}
                onClick={() => toggleFolder(key)}
              >
                <span className={`canvas-layer-dot tone-${toneOf(key)}`} />
                <span className="canvas-layer-name">{key}</span>
                <span className="canvas-layer-count ui-mono">{count}</span>
              </button>
            ))}
          </div>
        </aside>

        <div className="canvas-stagger" onPointerDown={(e) => e.stopPropagation()}>
          <StaggeredMenu
            label="画布操作"
            items={[
              { id: 'add', label: '添加节点', icon: <Plus size={14} />, onClick: () => { setQuery(''); setAddOpen(true) } },
              { id: 'import', label: '导入全部笔记', icon: <StickyNote size={14} />, onClick: importAllNotes },
              { id: 'arrange', label: '自动排列', icon: <Wand2 size={14} />, onClick: arrange },
              { id: 'fit', label: '适应画布', icon: <Maximize2 size={14} />, onClick: fit, hint: `${Math.round(view.zoom * 100)}%` },
              { id: 'zoom-in', label: '放大', icon: <ZoomIn size={14} />, onClick: () => zoomBy(1.2) },
              { id: 'zoom-out', label: '缩小', icon: <ZoomOut size={14} />, onClick: () => zoomBy(1 / 1.2) },
              { id: 'layers', label: layersOpen ? '收起图层' : '展开图层', icon: <Layers size={14} />, onClick: () => setLayersOpen((v) => !v) },
              { id: 'clear', label: '清空画布', icon: <Trash2 size={14} />, danger: true, disabled: !doc.nodes.length, onClick: () => setClearOpen(true) },
            ]}
          />
        </div>

        <div className="canvas-dock-wrap" onPointerDown={(e) => e.stopPropagation()}>
          <Dock
            items={[
              { id: 'add', label: '添加节点', icon: <Plus size={18} />, onClick: () => { setQuery(''); setAddOpen(true) } },
              { id: 'import', label: '导入全部笔记', icon: <StickyNote size={18} />, onClick: importAllNotes },
              { separator: true },
              { id: 'zoom-in', label: '放大', icon: <ZoomIn size={18} />, onClick: () => zoomBy(1.2) },
              { id: 'zoom-out', label: '缩小', icon: <ZoomOut size={18} />, onClick: () => zoomBy(1 / 1.2) },
              { id: 'fit', label: '适应画布', icon: <Maximize2 size={18} />, onClick: fit },
              { separator: true },
              { id: 'arrange', label: '自动排列', icon: <Wand2 size={18} />, onClick: arrange },
              { id: 'clear', label: '清空画布', icon: <Trash2 size={18} />, danger: true, disabled: !doc.nodes.length, onClick: () => setClearOpen(true) },
            ]}
          />
        </div>

        <div className="canvas-zoom ui-mono">{Math.round(view.zoom * 100)}%</div>

        {activeNode && (
          <div className="canvas-inspector" onPointerDown={(e) => e.stopPropagation()}>
            <div className="canvas-inspector-head">
              <span className="ui-mono">{activeNode.kind === 'card' ? '闪卡' : '笔记'}</span>
              <button type="button" className="canvas-node-btn" onClick={() => setActiveId(null)} aria-label="关闭"><X size={12} /></button>
            </div>
            <div className="canvas-inspector-title">{activeNode.title}</div>
            {activeNode.body && <p className="canvas-inspector-body">{activeNode.body.slice(0, 260)}</p>}
            <div className="canvas-inspector-actions">
              <Btn size="sm" variant="primary" onClick={() => openNode(activeNode)}>打开</Btn>
              <Btn size="sm" variant="ghost" onClick={() => removeNode(activeNode.id)} icon={<Trash2 size={11} />}>移除</Btn>
            </div>
          </div>
        )}

        {!doc.nodes.length && (
          <div className="canvas-empty" onPointerDown={(e) => e.stopPropagation()}>
            <EmptyState
              icon={<Frame size={22} />}
              title="把笔记铺成一张空间地图"
              desc="导入笔记后自动按 [[双链]] 连线，拖动整理、按文件夹分层，双击打开原文。"
              actions={(
                <>
                  <Btn variant="primary" onClick={importAllNotes} icon={<StickyNote size={13} />}>导入全部笔记</Btn>
                  <Btn variant="ghost" onClick={() => setAddOpen(true)} icon={<Plus size={13} />}>添加单个</Btn>
                </>
              )}
            />
            <div className="canvas-empty-tip ui-mono">拖动空白处平移 · Ctrl/⌘ + 滚轮缩放 · 双击节点打开</div>
          </div>
        )}
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="往画布添加节点"
        subtitle="笔记会带上正文预览；闪卡作为提醒卡单独摆放。"
        width={620}
      >
        <div className="canvas-add">
          <div className="canvas-add-bar">
            <div className="canvas-add-tabs">
              <button type="button" className={`canvas-add-tab${addTab === 'notes' ? ' is-on' : ''}`} onClick={() => setAddTab('notes')}><StickyNote size={12} /> 笔记</button>
              <button type="button" className={`canvas-add-tab${addTab === 'cards' ? ' is-on' : ''}`} onClick={() => setAddTab('cards')}><Layers size={12} /> 闪卡</button>
            </div>
            <div className="canvas-add-search">
              <Search size={13} />
              <input className="ui-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索…" autoFocus />
            </div>
          </div>
          <div className="canvas-add-list">
            {addTab === 'notes' && filteredNotes.map((note) => (
              <button key={note.path} type="button" className="canvas-add-row" onClick={() => addNote(note)}>
                <span className="canvas-add-title">{noteTitle(note)}</span>
                <span className="canvas-add-sub ui-mono">{note.folder || '根目录'}</span>
                <Plus size={13} />
              </button>
            ))}
            {addTab === 'cards' && filteredCards.map((card) => (
              <button key={card.id} type="button" className="canvas-add-row" onClick={() => addCard(card)}>
                <span className="canvas-add-title">{card.front}</span>
                <span className="canvas-add-sub ui-mono">{(card.tags || []).slice(0, 2).join(' · ') || '闪卡'}</span>
                <Plus size={13} />
              </button>
            ))}
            {((addTab === 'notes' && !filteredNotes.length) || (addTab === 'cards' && !filteredCards.length)) && (
              <div className="canvas-add-empty">没有匹配的内容。</div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空画布？"
        footer={(
          <>
            <Btn variant="ghost" onClick={() => setClearOpen(false)}>取消</Btn>
            <Btn variant="danger" onClick={clearAll}>清空</Btn>
          </>
        )}
      >
        <div className="ui-muted">笔记和闪卡本身不会被删除，只会移除画布上的 {doc.nodes.length} 个节点。</div>
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}