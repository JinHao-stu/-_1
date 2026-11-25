import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Download, FolderTree, Maximize2, Plus, Search, Sparkles, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import { getJson } from '../../lib/api.js'
import { ownerScopedKey } from '../../lib/owner-scope.js'
import { parseXmindFile } from '../../lib/xmind.js'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import Modal from '../../components/ui/Modal.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import PillNav from '../../components/bits/comp/PillNav.jsx'
import '../../styles/mindmap.css'
import { useToast } from '../shared.js'
import { buildMindTree, collapseMindTree, importMindmapFromMarkdown, importMindmapFromMermaid, layoutMindMap, mindmapToMarkdown, mindmapToMermaid, mindmapToOpml, mindmapToSvg } from '../../lib/mindmap.js'

const STORAGE_BASE = 'coisle.mindmap.v1'
const MODES = [
  { id: 'balanced', label: '思维导图' },
  { id: 'tree', label: '逻辑图' },
  { id: 'org', label: '组织架构' },
]
const BRANCH_COLORS = ['#bc5a7e', '#4a7ba7', '#6d8a5b', '#8b6aa7', '#b07a3f', '#3b8c8a']
const branchColor = (branch) => BRANCH_COLORS[Math.max(0, Number(branch) || 0) % BRANCH_COLORS.length]

// 画布为空时，用真实笔记的文件夹层级生成可展开的树，而不是把所有笔记平铺成孤立节点。
function buildVaultDoc(notes = []) {
  const rootId = 'vault:root'
  const nodes = [{ id: rootId, title: '我的知识库', body: '', kind: 'folder' }]
  const edges = []
  const folderIds = new Map()
  const ensureFolder = (path) => {
    const clean = String(path || '').replace(/^\/+|\/+$/g, '')
    if (!clean) return rootId
    if (folderIds.has(clean)) return folderIds.get(clean)
    const parent = ensureFolder(clean.split('/').slice(0, -1).join('/'))
    const id = `folder:${clean}`
    nodes.push({ id, title: clean.split('/').pop() || clean, body: clean, kind: 'folder' })
    edges.push({ id: `edge:${id}`, from: parent, to: id, type: 'contains', bidirectional: false })
    folderIds.set(clean, id)
    return id
  }
  notes.slice(0, 160).forEach((note, index) => {
    const id = note.path || `note_${index}`
    nodes.push({
      id,
      title: note.title || note.name || String(note.path || '笔记').split('/').pop(),
      body: String(note.body || note.content || '').slice(0, 1200),
      kind: 'note',
    })
    const folder = note.folder || String(note.path || '').split('/').slice(0, -1).join('/')
    edges.push({ id: `edge:${id}`, from: ensureFolder(folder), to: id, type: 'contains', bidirectional: false })
  })
  return { nodes, edges, rootId }
}

function readStored() {
  try { return JSON.parse(localStorage.getItem(ownerScopedKey(STORAGE_BASE)) || '{}') } catch { return {} }
}

function download(name, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

export default function MindMapView({ onNavigate }) {
  const { canvas, notes, saveCanvas, status } = useApp()
  const [toast, showToast] = useToast()
  const stored = useMemo(readStored, [])
  const [mode, setMode] = useState(stored.mode === 'radial' ? 'balanced' : (MODES.some((item) => item.id === stored.mode) ? stored.mode : 'balanced'))
  const [rootId, setRootId] = useState(String(stored.rootId || ''))
  const [collapsed, setCollapsed] = useState(() => new Set(Array.isArray(stored.collapsed) ? stored.collapsed : []))
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [mermaidOpen, setMermaidOpen] = useState(false)
  const [mermaidText, setMermaidText] = useState('mindmap\n  中心主题\n    分支一\n    分支二')
  const [mermaidBusy, setMermaidBusy] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const [focusId, setFocusId] = useState('')
  const [history, setHistory] = useState([])
  const [dragTarget, setDragTarget] = useState('')
  const [accent, setAccent] = useState(() => stored.accent || '#bc5a7e')
  const [menu, setMenu] = useState('')
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [childTitle, setChildTitle] = useState('')
  const [draggingNode, setDraggingNode] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')
  const titleInputRef = useRef(null)
  const nodeDragRef = useRef(null)
  const svgRef = useRef(null)
  const viewportRef = useRef(null)
  const viewRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } })
  const dragRef = useRef(null)
  const [size, setSize] = useState({ width: 1200, height: 760 })

  useEffect(() => { viewRef.current = { zoom, pan } }, [zoom, pan])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return undefined
    const onWheel = (event) => {
      if (event.target.closest?.('.mindmap-node') || event.target.closest?.('.mindmap-toggle')) return
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const cx = event.clientX - rect.left
      const cy = event.clientY - rect.top
      const { zoom: currentZoom, pan: currentPan } = viewRef.current
      const next = Math.min(2.4, Math.max(0.35, currentZoom * (event.deltaY < 0 ? 1.12 : 0.89)))
      const ratio = next / currentZoom
      setZoom(next)
      setPan({ x: cx - (cx - currentPan.x) * ratio, y: cy - (cy - currentPan.y) * ratio })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const panStart = (event) => {
    if (event.button !== 0 || event.target.closest?.('.mindmap-node')) return
    setFocusId('')
    dragRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y }
    setPanning(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const panMove = (event) => {
    const drag = dragRef.current
    if (!drag) return
    setPan({ x: drag.panX + event.clientX - drag.x, y: drag.panY + event.clientY - drag.y })
  }
  const panEnd = () => { dragRef.current = null; setPanning(false) }
  const zoomBy = (factor) => setZoom((current) => Math.min(2.4, Math.max(0.35, current * factor)))
  const resetView = () => { setZoom(1); setPan({ x: 0, y: 0 }) }

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return undefined
    const update = () => setSize({ width: Math.max(320, el.clientWidth), height: Math.max(320, el.clientHeight) })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(ownerScopedKey(STORAGE_BASE), JSON.stringify({ mode, rootId, accent, collapsed: [...collapsed].slice(0, 240) }))
    } catch { /* storage may be private */ }
  }, [mode, rootId, collapsed, accent])

  const graph = useMemo(() => {
    const doc = canvas?.nodes?.length ? canvas : buildVaultDoc(notes)
    const tree = buildMindTree(doc.nodes, doc.edges, rootId)
    return { doc, tree }
  }, [canvas, notes, rootId])

  const filteredTree = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return graph.tree
    const matches = (node) => `${node.title} ${node.body}`.toLowerCase().includes(needle)
      || node.children.some(matches)
    const prune = (node) => ({ ...node, children: node.children.filter(matches).map(prune) })
    return graph.tree?.root && matches(graph.tree.root) ? { ...graph.tree, root: prune(graph.tree.root) } : { ...graph.tree, root: null }
  }, [graph.tree, query])

  const layout = useMemo(() => layoutMindMap(collapseMindTree(filteredTree, collapsed), { mode, ...size }), [filteredTree, collapsed, mode, size])
  const visible = layout.nodes.filter((node) => node.visible)
  const selected = focusId ? layout.nodes.find((node) => node.id === focusId) : null
  const outlineRows = useMemo(() => {
    const rows = []
    const walk = (node, depth) => {
      if (!node) return
      rows.push({ id: node.id, title: node.title, depth, children: node.children.length, collapsed: collapsed.has(node.id) })
      if (!collapsed.has(node.id)) node.children.forEach((child) => walk(child, depth + 1))
    }
    walk(graph.tree.root, 0)
    return rows.slice(0, 400)
  }, [graph.tree, collapsed])

  const fitView = useCallback(({ resetTree = false } = {}) => {
    if (resetTree) {
      setRootId(graph.tree.root?.id || '')
      setCollapsed(new Set())
      setQuery('')
    }
    const nodes = layout.nodes.filter((node) => node.visible)
    if (!nodes.length) return
    const pad = 46
    const boxW = (depth) => depth === 0 ? 118 : depth === 1 ? 102 : 92
    const boxH = (depth) => depth === 0 ? 40 : 30
    const minX = Math.min(...nodes.map((node) => node.x - boxW(node.depth)))
    const maxX = Math.max(...nodes.map((node) => node.x + boxW(node.depth)))
    const minY = Math.min(...nodes.map((node) => node.y - boxH(node.depth)))
    const maxY = Math.max(...nodes.map((node) => node.y + boxH(node.depth)))
    const bw = Math.max(1, maxX - minX)
    const bh = Math.max(1, maxY - minY)
    const nextZoom = Math.max(0.35, Math.min(1.35, Math.min((size.width - pad * 2) / bw, (size.height - pad * 2) / bh)))
    setZoom(nextZoom)
    setPan({ x: size.width / 2 - ((minX + maxX) / 2) * nextZoom, y: size.height / 2 - ((minY + maxY) / 2) * nextZoom })
  }, [layout, graph.tree.root, size.width, size.height])

  useEffect(() => {
    setEditTitle(selected?.title || '')
    setEditBody(selected?.body || '')
  }, [selected?.id])

  const autoFitRef = useRef('')
  useEffect(() => {
    if (!layout.nodes.length) return
    const key = `${mode}:${size.width}:${size.height}:${graph.doc.nodes.length}:${collapsed.size}`
    if (autoFitRef.current === key) return
    autoFitRef.current = key
    fitView()
  }, [layout, mode, size.width, size.height, graph.doc.nodes.length, collapsed.size, fitView])

  const remember = (doc) => setHistory((current) => [...current, doc].slice(-20))
  const undo = async () => {
    if (!history.length) return
    const previous = history[history.length - 1]
    setHistory((current) => current.slice(0, -1))
    try {
      await saveCanvas(previous)
      showToast('已撤销上一步导图操作', 'info')
    } catch (error) {
      showToast(error.message || '撤销失败')
    }
  }

  const isDescendant = (candidate, ancestor, edges) => {
    let cursor = candidate
    const seen = new Set()
    while (cursor && !seen.has(cursor)) {
      if (cursor === ancestor) return true
      seen.add(cursor)
      cursor = edges.find((edge) => edge.to === cursor)?.from || ''
    }
    return false
  }

  const localPoint = (event) => {
    const svg = svgRef.current
    if (!svg?.createSVGPoint) return null
    const point = svg.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    const matrix = svg.getScreenCTM()
    if (!matrix) return null
    const svgPoint = point.matrixTransform(matrix.inverse())
    return { x: (svgPoint.x - pan.x) / zoom, y: (svgPoint.y - pan.y) / zoom }
  }

  const onNodeDown = (event, node) => {
    if (event.button !== 0 || node.depth === 0) return
    event.stopPropagation()
    nodeDragRef.current = { id: node.id, moved: false }
    setDraggingNode(node.id)
    document.body.classList.add('is-mind-dragging')
    const move = (moveEvent) => {
      const point = localPoint(moveEvent)
      if (!point) return
      nodeDragRef.current.moved = true
      let best = ''
      let bestDistance = Infinity
      for (const candidate of visible) {
        if (candidate.id === node.id) continue
        const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
        if (distance < 110 && distance < bestDistance) { best = candidate.id; bestDistance = distance }
      }
      setDragTarget(best)
    }
    const up = async () => {
      window.removeEventListener('pointermove', move)
      const target = dragTargetRef.current
      const moved = nodeDragRef.current?.moved
      nodeDragRef.current = null
      setDragTarget('')
      setDraggingNode('')
      document.body.classList.remove('is-mind-dragging')
      if (!target) {
        if (moved) showToast('没有落到节点上：拖到另一个节点上松开才能改层级', 'info')
        return
      }
      const current = canvas || { nodes: [], edges: [] }
      if (isDescendant(target, node.id, current.edges)) { showToast('不能把节点拖到自己的子节点里', 'warn'); return }
      const edges = current.edges.filter((edge) => edge.to !== node.id)
      edges.push({ id: `edge_${Date.now().toString(36)}`, from: target, to: node.id, type: 'related', bidirectional: false, manual: true, auto: false })
      remember(current)
      try {
        await saveCanvas({ ...current, edges })
        showToast('已调整层级', 'success')
      } catch (error) {
        showToast(error.message || '调整层级失败')
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
  }
  const dragTargetRef = useRef('')
  useEffect(() => { dragTargetRef.current = dragTarget }, [dragTarget])
  useEffect(() => () => { document.body.classList.remove('is-mind-dragging') }, [])

  const toggle = useCallback((id) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const expandAll = () => setCollapsed(new Set())
  const collapseAll = () => setCollapsed(new Set(layout.nodes.filter((node) => node.children.length && node.depth > 0).map((node) => node.id)))
  const fit = () => fitView({ resetTree: true })

  const importNote = async () => {
    const note = notes.find((item) => item.path === selected?.id || item.title === selected?.title || item.name === selected?.title)
    if (!note) { showToast('当前节点没有可导入的 Markdown 笔记', 'info'); return }
    setBusy(true)
    try {
      const imported = importMindmapFromMarkdown(note.content || note.body || '', { maxNodes: 120 })
      const current = canvas || { nodes: [], edges: [] }
      const existingIds = new Set(current.nodes.map((node) => node.id))
      const nodes = [...current.nodes, ...imported.nodes.filter((node) => !existingIds.has(node.id))]
      const edges = [...current.edges, ...imported.edges]
      remember(current)
      await saveCanvas({ ...current, nodes: nodes.slice(0, 600), edges: edges.slice(0, 1200) })
      setRootId(imported.nodes[0]?.id || current.nodes[0]?.id || '')
      showToast(`已从「${note.title || note.name}」导入 ${imported.nodes.length} 个层级节点`, 'success')
    } catch (error) {
      showToast(error.message || '导入笔记层级失败')
    } finally {
      setBusy(false)
    }
  }

  const addChild = async () => {
    const title = childTitle.trim()
    if (!selected || !title) return
    const id = `text_${Date.now().toString(36)}`
    const node = { id, kind: 'text', title: title.slice(0, 160), body: '', x: selected.x + 40, y: selected.y + 40, w: 200, tone: 'neutral', roomId: null }
    const edge = { id: `edge:${id}`, from: selected.id, to: id, type: 'contains', bidirectional: false, manual: true, auto: false }
    remember(graph.doc)
    try {
      await saveCanvas({ nodes: [...graph.doc.nodes, node].slice(0, 600), edges: [...graph.doc.edges, edge].slice(0, 1200) })
      setChildTitle('')
      setFocusId(id)
      showToast('已添加子节点', 'success')
    } catch (error) {
      showToast(error.message || '添加子节点失败')
    }
  }

  const parentOf = (id, edges) => edges.find((edge) => edge.to === id)?.from || ''
  const descendantsOf = (id, edges) => {
    const out = new Set([id])
    let cursor = 0
    const queue = [id]
    while (cursor < queue.length) {
      const current = queue[cursor++]
      for (const edge of edges) {
        if (edge.from !== current || out.has(edge.to)) continue
        out.add(edge.to)
        queue.push(edge.to)
      }
    }
    return out
  }

  const addNode = async (parentId, title = '新主题') => {
    if (!parentId) return
    const id = `text_${Date.now().toString(36)}`
    const node = { id, kind: 'text', title: String(title).slice(0, 160) || '新主题', body: '', x: 0, y: 0, w: 200, tone: 'neutral', roomId: null }
    const edge = { id: `edge:${id}`, from: parentId, to: id, type: 'contains', bidirectional: false, manual: true, auto: false }
    remember(graph.doc)
    try {
      await saveCanvas({ nodes: [...graph.doc.nodes, node].slice(0, 600), edges: [...graph.doc.edges, edge].slice(0, 1200) })
      setFocusId(id)
      showToast('已添加节点 · Tab 子节点 / Enter 同级', 'success')
    } catch (error) {
      showToast(error.message || '添加节点失败')
    }
  }

  const addSibling = async () => {
    if (!selected) return
    const parent = parentOf(selected.id, graph.doc.edges)
    if (!parent) { addNode(selected.id, '新主题'); return }
    await addNode(parent, '新主题')
  }

  const deleteSelected = async () => {
    if (!selected || selected.depth === 0) { showToast('中心主题不能删除', 'warn'); return }
    const ids = descendantsOf(selected.id, graph.doc.edges)
    const current = canvas || { nodes: [], edges: [] }
    remember(current)
    try {
      await saveCanvas({
        ...current,
        nodes: current.nodes.filter((node) => !ids.has(node.id)),
        edges: current.edges.filter((edge) => !ids.has(edge.id) && !ids.has(edge.from) && !ids.has(edge.to)),
      })
      setFocusId('')
      showToast(`已删除 ${ids.size} 个节点`, 'info')
    } catch (error) {
      showToast(error.message || '删除节点失败')
    }
  }

  const saveSelectedNode = async () => {
    if (!selected) return
    const title = editTitle.trim().slice(0, 160)
    if (!title) { showToast('节点标题不能为空', 'warn'); return }
    const current = canvas || { nodes: [], edges: [] }
    remember(current)
    try {
      await saveCanvas({
        ...current,
        nodes: current.nodes.map((node) => node.id === selected.id ? { ...node, title, body: editBody.slice(0, 3000) } : node),
      })
      showToast('节点已更新', 'success')
    } catch (error) {
      showToast(error.message || '更新节点失败')
    }
  }

  const selectInDirection = (direction) => {
    if (!selected) return
    const currentPoint = layout.nodes.find((node) => node.id === selected.id)
    if (!currentPoint) return
    const candidates = visible.filter((node) => node.id !== selected.id)
    let best = null
    let bestScore = Infinity
    for (const node of candidates) {
      const dx = node.x - currentPoint.x
      const dy = node.y - currentPoint.y
      const primary = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy
      if (primary <= 8) continue
      const secondary = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx)
      const score = primary + secondary * 1.8
      if (score < bestScore) { bestScore = score; best = node }
    }
    if (best) setFocusId(best.id)
  }

  useEffect(() => {
    const onKey = (event) => {
      if (!focusId) return
      const target = event.target
      if (target instanceof HTMLElement && (target.closest('input, textarea, select') || target.isContentEditable)) return
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(); return }
      if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); saveSelectedNode(); return }
      if (event.key === 'Tab') { event.preventDefault(); addNode(focusId, '新主题'); return }
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addSibling(); return }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelected(); return }
      if (event.key === ' ') { event.preventDefault(); toggle(focusId); return }
      if (event.key === 'F2') { event.preventDefault(); titleInputRef.current?.focus(); titleInputRef.current?.select(); return }
      if (event.key === 'ArrowLeft') { event.preventDefault(); selectInDirection('left') }
      if (event.key === 'ArrowRight') { event.preventDefault(); selectInDirection('right') }
      if (event.key === 'ArrowUp') { event.preventDefault(); selectInDirection('up') }
      if (event.key === 'ArrowDown') { event.preventDefault(); selectInDirection('down') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusId, layout.nodes, visible, graph.doc, canvas, history, selected, editTitle, editBody])

  const generateMindmap = async () => {
    setAiBusy(true)
    try {
      const seed = [selected?.title, selected?.body].filter(Boolean).join('\n') || notes.slice(0, 3).map((note) => `${note.title}: ${String(note.body || note.content || '').slice(0, 300)}`).join('\n')
      if (!seed.trim()) throw new Error('还没有可用于生成的主题或笔记')
      const data = await getJson({
        system: '你是知识结构设计师。只输出 JSON。把主题拆成 8-18 个层级节点，必须有方向：from 是父节点 id，to 是子节点 id。不要编造无关事实。格式：{"title":"中心主题","nodes":[{"id":"n1","title":"分支","body":"一句解释"}],"edges":[{"from":"n1","to":"n2","label":"包含"}]}',
        messages: [{ role: 'user', content: seed.slice(0, 6000) }],
        temperature: 0.3,
        maxTokens: 1800,
      })
      const raw = data?.json
      if (!raw?.nodes?.length) throw new Error('模型没有返回有效的导图节点')
      const current = canvas || { nodes: [], edges: [] }
      const nodes = raw.nodes.slice(0, 60).map((node, index) => ({
        id: String(node.id || `ai_${index + 1}`), kind: 'text', title: String(node.title || '节点').slice(0, 160), body: String(node.body || '').slice(0, 3000), x: 0, y: 0, w: 224, tone: 'neutral', roomId: null,
      }))
      const ids = new Set(nodes.map((node) => node.id))
      const edges = (Array.isArray(raw.edges) ? raw.edges : []).slice(0, 120).map((edge, index) => ({
        id: `ai_edge_${index + 1}`, from: String(edge.from || ''), to: String(edge.to || ''), label: String(edge.label || '包含').slice(0, 80), type: 'related', manual: true, auto: false, bidirectional: false,
      })).filter((edge) => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to)
      remember(current)
      await saveCanvas({ ...current, nodes: [...current.nodes, ...nodes].slice(-600), edges: [...current.edges, ...edges].slice(-1200) })
      setRootId(nodes[0]?.id || '')
      showToast(`已生成 ${nodes.length} 个节点，可继续拖拽与折叠`, 'success')
    } catch (error) {
      showToast(error.message || 'AI 生成思维导图失败')
    } finally {
      setAiBusy(false)
    }
  }

  const importMermaid = async () => {
    setMermaidBusy(true)
    try {
      const imported = importMindmapFromMermaid(mermaidText, { maxNodes: 240 })
      if (!imported.nodes.length) throw new Error('没有从 Mermaid 文本中识别到节点')
      const current = canvas || { nodes: [], edges: [] }
      const existingIds = new Set(current.nodes.map((node) => node.id))
      const nodes = [...current.nodes, ...imported.nodes.filter((node) => !existingIds.has(node.id))]
      const edges = [...current.edges, ...imported.edges]
      remember(current)
      await saveCanvas({ ...current, nodes: nodes.slice(0, 600), edges: edges.slice(0, 1200) })
      setRootId(imported.nodes[0]?.id || '')
      setCollapsed(new Set())
      setMermaidOpen(false)
      showToast(`已导入 ${imported.nodes.length} 个节点`, 'success')
    } catch (error) {
      showToast(error.message || 'Mermaid 导入失败')
    } finally {
      setMermaidBusy(false)
    }
  }

  const exportPng = async () => {
    if (!graph.tree.root) return
    try {
      const svg = mindmapToSvg(layout)
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
      const image = new Image()
      await new Promise((resolve, reject) => {
        image.onload = resolve
        image.onerror = () => reject(new Error('无法渲染导图'))
        image.src = url
      })
      const canvas = document.createElement('canvas')
      canvas.width = Math.min(6000, layout.width * 2)
      canvas.height = Math.min(6000, layout.height * 2)
      const context = canvas.getContext('2d')
      context.scale(2, 2)
      context.drawImage(image, 0, 0)
      URL.revokeObjectURL(url)
      canvas.toBlob((blob) => {
        if (!blob) { showToast('PNG 导出失败'); return }
        const href = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = href
        anchor.download = 'mindmap.png'
        anchor.click()
        URL.revokeObjectURL(href)
        showToast('PNG 已导出', 'success')
      }, 'image/png')
    } catch (error) {
      showToast(error.message || 'PNG 导出失败')
    }
  }

  const exportPrintPdf = () => {
    if (!graph.tree.root) return
    const svg = mindmapToSvg(layout)
    const win = window.open('', '_blank')
    if (!win) { showToast('浏览器拦截了打印窗口', 'warn'); return }
    win.document.write(`<!doctype html><title>思维导图</title><body style="margin:0">${svg}<script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body>`)
    win.document.close()
  }

  const importXmind = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setMermaidBusy(true)
    try {
      const imported = await parseXmindFile(file)
      if (!imported.nodes.length) throw new Error('没有从 XMind 中识别到主题')
      const current = canvas || { nodes: [], edges: [] }
      const existing = new Set(current.nodes.map((node) => node.id))
      remember(current)
      await saveCanvas({
        ...current,
        nodes: [...current.nodes, ...imported.nodes.filter((node) => !existing.has(node.id))].slice(0, 600),
        edges: [...current.edges, ...imported.edges].slice(0, 1200),
      })
      setRootId(imported.nodes[0]?.id || '')
      setCollapsed(new Set())
      setMermaidOpen(false)
      showToast(`已导入 XMind「${imported.sheetTitle || file.name}」${imported.nodes.length} 个主题`, 'success')
    } catch (error) {
      showToast(error.message || 'XMind 导入失败')
    } finally {
      setMermaidBusy(false)
    }
  }

  const exportPayload = (kind) => {
    if (!graph.tree.root) return
    const title = graph.tree.root.title || 'COISLE 思维导图'
    const safeTitle = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'mindmap'
    if (kind === 'md') download(`${safeTitle}.md`, mindmapToMarkdown(graph.tree), 'text/markdown;charset=utf-8')
    if (kind === 'opml') download(`${safeTitle}.opml`, mindmapToOpml(graph.tree), 'application/opml+xml;charset=utf-8')
    if (kind === 'svg') download(`${safeTitle}.svg`, mindmapToSvg(layout), 'image/svg+xml;charset=utf-8')
    if (kind === 'mmd') download(`${safeTitle}.mmd`, mindmapToMermaid(graph.tree), 'text/plain;charset=utf-8')
    showToast('思维导图已导出', 'success')
  }

  const edgePath = (edge) => {
    const { x1, y1, x2, y2 } = edge
    if (mode === 'radial') {
      const midX = (x1 + x2) / 2
      const midY = (y1 + y2) / 2
      const dx = x2 - x1
      const dy = y2 - y1
      const length = Math.hypot(dx, dy) || 1
      const bend = Math.min(54, length * 0.22)
      return `M ${x1} ${y1} Q ${midX - (dy / length) * bend} ${midY + (dx / length) * bend} ${x2} ${y2}`
    }
    if (mode === 'tree') {
      const midY = (y1 + y2) / 2
      return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`
    }
    const midX = (x1 + x2) / 2
    return `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
  }

  if (status === 'loading') return <div className="mindmap-loading"><Spinner size={18} /> 正在准备思维导图…</div>

  return (
    <div className="mindmap-view">
      <header className="mindmap-head">
        <div>
          <div className="ui-mono">MIND MAP · 结构化思考</div>
          <h1 className="serif-display">从中心主题展开知识</h1>
        </div>
        <div className="mindmap-controls">
          <label className="mindmap-search"><Search size={13} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索节点…" aria-label="搜索思维导图节点" /></label>
          <PillNav
            options={MODES.map((item) => ({ id: item.id, label: item.label }))}
            value={mode}
            onChange={(value) => setMode(MODES.some((item) => item.id === value) ? value : 'radial')}
            size="sm"
            surface="glass"
            layout="joined"
            ariaLabel="布局模式"
          />
          <div className="mindmap-zoom" role="group" aria-label="缩放与平移">
            <IconBtn label="缩小" onClick={() => zoomBy(0.86)}><ZoomOut size={14} /></IconBtn>
            <button type="button" className="mindmap-zoom-value" onClick={resetView} title="恢复 100%">{Math.round(zoom * 100)}%</button>
            <IconBtn label="放大" onClick={() => zoomBy(1.16)}><ZoomIn size={14} /></IconBtn>
          </div>
          <IconBtn label="适配视图" onClick={fit}><Maximize2 size={14} /></IconBtn>
          <Btn size="sm" variant="ghost" onClick={() => setOutlineOpen((value) => !value)} icon={<FolderTree size={12} />}>{outlineOpen ? '收起大纲' : '大纲'}</Btn>
          <Btn size="sm" variant="ghost" onClick={undo} disabled={!history.length}>撤销</Btn>
          <Btn size="sm" variant="primary" onClick={generateMindmap} disabled={aiBusy} icon={aiBusy ? <Spinner size={12} /> : <Sparkles size={12} />}>{aiBusy ? '生成中…' : 'AI 生成'}</Btn>
          <div className="mindmap-menu-wrap">
            <Btn size="sm" variant="ghost" onClick={() => setMenu(menu === 'import' ? '' : 'import')} icon={<FolderTree size={12} />}>导入</Btn>
            {menu === 'import' ? (
              <div className="mindmap-menu">
                <button type="button" onClick={() => { setMenu(''); importNote() }} disabled={busy}>笔记层级</button>
                <button type="button" onClick={() => { setMenu(''); setMermaidOpen(true) }}>Mermaid / XMind</button>
                <button type="button" onClick={() => { setMenu(''); expandAll() }}>展开全部分支</button>
                <button type="button" onClick={() => { setMenu(''); collapseAll() }}>折叠全部分支</button>
              </div>
            ) : null}
          </div>
          <div className="mindmap-menu-wrap">
            <Btn size="sm" variant="ghost" onClick={() => setMenu(menu === 'export' ? '' : 'export')} icon={<Download size={12} />}>导出</Btn>
            {menu === 'export' ? (
              <div className="mindmap-menu">
                <button type="button" onClick={() => { setMenu(''); exportPayload('md') }}>Markdown</button>
                <button type="button" onClick={() => { setMenu(''); exportPayload('opml') }}>OPML</button>
                <button type="button" onClick={() => { setMenu(''); exportPayload('mmd') }}>Mermaid</button>
                <button type="button" onClick={() => { setMenu(''); exportPayload('svg') }}>SVG</button>
                <button type="button" onClick={() => { setMenu(''); exportPng() }}>PNG</button>
                <button type="button" onClick={() => { setMenu(''); exportPrintPdf() }}>PDF</button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className={`mindmap-body${selected ? ' has-inspector' : ''}${outlineOpen ? ' has-outline' : ''}`}>
        {outlineOpen ? (
          <aside className="mindmap-outline" aria-label="导图大纲">
            <div className="mindmap-outline-head"><span className="ui-mono">OUTLINE · 大纲</span><IconBtn label="关闭大纲" onClick={() => setOutlineOpen(false)}><X size={12} /></IconBtn></div>
            {outlineRows.map((row) => (
              <div key={row.id} className={`mindmap-outline-row${row.id === focusId ? ' is-on' : ''}`} style={{ paddingLeft: 6 + row.depth * 12 }}>
                {row.children ? <button type="button" className="mindmap-outline-toggle" onClick={() => toggle(row.id)} aria-label={row.collapsed ? '展开' : '折叠'}>{row.collapsed ? '+' : '−'}</button> : <span className="mindmap-outline-dot" />}
                {row.id === focusId ? (
                  <input
                    className="mindmap-outline-input"
                    value={editTitle}
                    onChange={(event) => setEditTitle(event.target.value)}
                    onBlur={saveSelectedNode}
                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); saveSelectedNode() } }}
                    aria-label="编辑节点标题"
                  />
                ) : (
                  <button type="button" className="mindmap-outline-title" onClick={() => setFocusId(row.id)}>{row.title}</button>
                )}
              </div>
            ))}
            {selected ? (
              <div className="mindmap-outline-actions">
                <button type="button" onClick={() => addNode(selected.id, '新主题')}>+ 子节点</button>
                <button type="button" onClick={addSibling}>+ 同级</button>
                <button type="button" onClick={deleteSelected}>删除分支</button>
              </div>
            ) : null}
          </aside>
        ) : null}
        <div className={`mindmap-viewport${panning ? ' is-panning' : ''}`} ref={viewportRef} onPointerDown={panStart} onPointerMove={panMove} onPointerUp={panEnd} onPointerLeave={panEnd}>
          {!graph.tree.root ? (
            <EmptyState icon={<Plus size={22} />} title="还没有可展开的知识节点" desc="先在画布或笔记库创建内容，再回到这里生成中心主题。" actions={<Btn variant="primary" onClick={() => onNavigate?.('canvas')}>打开画布</Btn>} />
          ) : (
            <svg className="mindmap-svg" ref={svgRef} style={{ '--mindmap-accent': accent }} width={size.width} height={size.height} role="img" aria-label={`${graph.tree.root.title}思维导图`}>
              <defs>
                <radialGradient id="mindmap-center"><stop offset="0%" stopColor="var(--accent-soft)" /><stop offset="100%" stopColor="var(--bg-glass)" /></radialGradient>
              </defs>
              <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
              {layout.edges.map((edge) => <path key={`${edge.from}-${edge.to}`} className={`mindmap-edge depth-${Math.min(5, edge.depth)}`} style={{ stroke: branchColor(edge.branch) }} d={edgePath(edge)} />)}
              {(layout.crossLinks || []).map((edge) => <path key={edge.id} className="mindmap-cross" d={`M ${edge.x1} ${edge.y1} Q ${(edge.x1 + edge.x2) / 2} ${(edge.y1 + edge.y2) / 2 - 50} ${edge.x2} ${edge.y2}`} />)}
              {visible.map((node) => {
                const charWidth = node.depth === 0 ? 15 : node.depth === 1 ? 13 : 12
                const box = node.depth === 0
                  ? { w: Math.min(260, Math.max(150, node.title.length * charWidth + 56)), h: 60, r: 30 }
                  : node.depth === 1
                    ? { w: Math.min(220, Math.max(110, node.title.length * charWidth + 34)), h: 40, r: 20 }
                    : { w: Math.min(190, Math.max(88, node.title.length * charWidth + 26)), h: 32, r: 16 }
                const color = branchColor(node.branch)
                const maxChars = Math.max(4, Math.floor((box.w - 20) / charWidth))
                const title = node.title.length > maxChars ? `${node.title.slice(0, maxChars - 1)}…` : node.title
                return (
                  <g key={node.id} className={`mindmap-node depth-${Math.min(4, node.depth)}${node.id === selected?.id ? ' is-selected' : ''}${dragTarget === node.id ? ' is-drop-target' : ''}${nodeDragRef.current?.id === node.id ? ' is-dragging' : ''}`} style={{ '--branch': color }} tabIndex={0} onPointerDown={(event) => onNodeDown(event, node)} onClick={() => setFocusId(node.id)} role="button" aria-label={`${node.title}，${node.children.length} 个子节点`} onFocus={() => setFocusId(node.id)} onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && node.children.length) { event.preventDefault(); toggle(node.id) } }}>
                    <motion.rect initial={{ scale: .94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: .2 }} x={node.x - box.w / 2} y={node.y - box.h / 2} width={box.w} height={box.h} rx={box.r} className="mindmap-card" fill={node.depth === 0 ? 'url(#mindmap-center)' : undefined} />
                    <text x={node.x} y={node.y + 4} textAnchor="middle" className={`mindmap-title${node.depth === 0 ? ' is-root' : ''}`}>{title}</text>
                    {node.depth <= 1 ? <text x={node.x} y={node.y + (node.depth === 0 ? 24 : 17)} textAnchor="middle" className="mindmap-count">{node.body ? `${node.body.length} 字` : node.children.length ? `${node.children.length} 支` : ''}</text> : null}
                    {node.children.length > 0 && <g className="mindmap-toggle" transform={`translate(${node.x + box.w / 2 - 7}, ${node.y})`} onPointerDown={(event) => event.stopPropagation()} onClick={() => toggle(node.id)}><circle r="8" /><text y="3" textAnchor="middle">{node.collapsed ? '+' : '−'}</text></g>}
                  </g>
                )
              })}
              </g>
            </svg>
          )}
          {draggingNode ? <div className="mindmap-drag-hint">拖到目标节点上松开，改为它的子节点</div> : null}
        </div>

        {selected ? (
          <aside className="mindmap-inspector" aria-label="节点详情">
            <div className="ui-between"><Tag tone="accent">{selected.depth === 0 ? '中心主题' : `第 ${selected.depth} 层`}</Tag><IconBtn label="关闭详情" onClick={() => setFocusId('')}><X size={13} /></IconBtn></div>
            <h2 className="serif-display">{selected.title}</h2>
            {selected.body ? <p>{selected.body.slice(0, 1200)}</p> : <div className="ui-muted">这个节点还没有正文。添加子节点或回到画布补充。</div>}
            <div className="mindmap-edit">
              <label className="ui-field"><span className="ui-field-label">节点标题</span><input ref={titleInputRef} className="ui-input" value={editTitle} maxLength={160} onChange={(event) => setEditTitle(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) saveSelectedNode() }} /></label>
              <label className="ui-field"><span className="ui-field-label">正文 / 备注</span><textarea className="ui-textarea" rows={3} value={editBody} maxLength={3000} onChange={(event) => setEditBody(event.target.value)} /></label>
              <div className="ui-row">
                <Btn size="sm" variant="primary" onClick={saveSelectedNode}>保存修改</Btn>
                <Btn size="sm" variant="ghost" onClick={() => addNode(selected.id, '新主题')} icon={<Plus size={11} />}>子节点</Btn>
                <Btn size="sm" variant="ghost" onClick={addSibling}>同级节点</Btn>
                <Btn size="sm" variant="ghost" onClick={deleteSelected}>删除分支</Btn>
              </div>
            </div>
            <div className="mindmap-child-add">
              <input
                className="ui-input"
                value={childTitle}
                onChange={(event) => setChildTitle(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) addChild() }}
                placeholder="输入一个子主题…"
                aria-label="新子节点标题"
              />
              <Btn size="sm" variant="primary" onClick={addChild} disabled={!childTitle.trim()} icon={<Plus size={12} />}>添加</Btn>
            </div>
            <div className="mindmap-accent" role="group" aria-label="分支颜色">
              {['#bc5a7e', '#4a7ba7', '#6d8a5b', '#8b6aa7', '#b07a3f'].map((color) => (
                <button key={color} type="button" className={accent === color ? 'is-on' : ''} style={{ background: color }} onClick={() => setAccent(color)} aria-label={`分支颜色 ${color}`} />
              ))}
            </div>
            <div className="ui-row" style={{ marginTop: 12 }}>
              <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('canvas', { nodeId: selected.id })}>在画布中定位</Btn>
              <Btn size="sm" variant="ghost" onClick={() => { setRootId(selected.id); setCollapsed(new Set()) }}>设为中心</Btn>
            </div>
            <div className="ui-muted" style={{ marginTop: 10 }}>快捷键：Tab 子节点 · Enter 同级 · Delete 删除分支 · 空格折叠 · F2 编辑 · 方向键移动 · ⌘/Ctrl+Z 撤销。</div>
          </aside>
        ) : null}
      </div>
      <Modal open={mermaidOpen} onClose={() => setMermaidOpen(false)} title="导入 Mermaid" subtitle="支持 mindmap 缩进语法与 flowchart/graph 的 A --> B 连线；文本只在本机解析。" width={620} footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setMermaidOpen(false)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={importMermaid} disabled={mermaidBusy} icon={mermaidBusy ? <Spinner size={12} /> : <Sparkles size={12} />}>{mermaidBusy ? '导入中…' : '导入为新分支'}</Btn>
        </>
      )}>
        <div className="ui-row" style={{ marginBottom: 8 }}>
          <label className="ui-btn ui-btn-ghost ui-btn-sm" style={{ cursor: 'pointer' }}>
            {mermaidBusy ? <Spinner size={12} /> : <FolderTree size={12} />} 选择 .xmind
            <input type="file" accept=".xmind,application/zip" hidden onChange={importXmind} disabled={mermaidBusy} />
          </label>
          <span className="ui-muted">也可粘贴 Mermaid 源码。XMind 文件只在本机解析。</span>
        </div>
        <textarea className="ui-textarea" rows={12} value={mermaidText} onChange={(event) => setMermaidText(event.target.value)} aria-label="Mermaid 源码" />
      </Modal>
      <SwipeToast toast={toast} />
    </div>
  )
}
