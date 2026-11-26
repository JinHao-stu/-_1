import React, { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Download, FolderTree, Maximize2, Plus, Search, Sparkles, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import { getJson } from '../../lib/api.js'
import { ownerScopedKey } from '../../lib/owner-scope.js'
import { createSaveQueue } from '../../lib/save-queue.js'
import { mindmapToXmind, parseXmindFile } from '../../lib/xmind.js'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import Modal from '../../components/ui/Modal.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import PillNav from '../../components/bits/comp/PillNav.jsx'
import '../../styles/mindmap.css'
import { useToast } from '../shared.js'
import {
  buildMindTree, collapseMindTree, estimateMindNodeBox, importMindmapFromFreemind,
  importMindmapFromMarkdown, importMindmapFromMermaid, layoutMindMap, mindmapCrossLabelPoint,
  mindmapCrossPath, mindmapEdgePath, mindmapToFreemind, mindmapToMarkdown, mindmapToMermaid,
  mindmapToOpml, mindmapToSvg, uniqueId, wrapMindTitle,
} from '../../lib/mindmap.js'

const STORAGE_BASE = 'coisle.mindmap.v1'
const MODES = [
  { id: 'balanced', label: '思维导图' },
  { id: 'tree', label: '逻辑图' },
  { id: 'org', label: '组织架构' },
  { id: 'radial', label: '放射图' },
]
const ACCENTS = ['#bc5a7e', '#4a7ba7', '#6d8a5b', '#8b6aa7', '#b07a3f']
const MAX_CANVAS_NODES = 600
const MAX_CANVAS_EDGES = 1200
const BRANCH_COUNT = 6
const branchClass = (branch) => `branch-${((Number(branch) || 0) % BRANCH_COUNT + BRANCH_COUNT) % BRANCH_COUNT}`
const nodeBox = (node) => node?.box || estimateMindNodeBox(node)

function emptyCanvasDoc() {
  return { nodes: [], edges: [], rooms: [], activeRoomId: null, view: { x: 0, y: 0, zoom: 1 } }
}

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

function currentTheme() {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export default function MindMapView({ onNavigate }) {
  const { canvas, notes, saveCanvas, status } = useApp()
  const [toast, showToast] = useToast()
  const stored = useMemo(readStored, [])
  const [mode, setMode] = useState(() => {
    const requested = stored.mode === 'radial' ? 'radial' : stored.mode
    return MODES.some((item) => item.id === requested) ? requested : 'balanced'
  })
  const [rootId, setRootId] = useState(String(stored.rootId || ''))
  const [collapsed, setCollapsed] = useState(() => new Set(Array.isArray(stored.collapsed) ? stored.collapsed : []))
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [mermaidOpen, setMermaidOpen] = useState(false)
  const [mermaidText, setMermaidText] = useState('mindmap\n  中心主题\n    分支一\n    分支二')
  const [mermaidBusy, setMermaidBusy] = useState(false)
  const [doc, setDoc] = useState(() => (canvas?.nodes?.length ? canvas : null))
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const [focusId, setFocusId] = useState('')
  const [dragTarget, setDragTarget] = useState(null)
  const [draggingNode, setDraggingNode] = useState('')
  const [accent, setAccent] = useState(() => stored.accent || '#bc5a7e')
  const [menu, setMenu] = useState('')
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [childTitle, setChildTitle] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')
  const [inlineEdit, setInlineEdit] = useState(null)
  const [size, setSize] = useState({ width: 1200, height: 760 })

  const docRef = useRef(doc)
  const lastDocJsonRef = useRef(doc ? JSON.stringify(doc) : '')
  const mountedRef = useRef(true)
  const saveQueueRef = useRef(null)
  if (!saveQueueRef.current) {
    saveQueueRef.current = createSaveQueue(saveCanvas, {
      onBusyChange: (value) => { if (mountedRef.current) setSaving(value) },
      onError: (error) => showToast(error.message || '导图保存失败，请重试', 'warn'),
    })
  }
  const saveQueue = saveQueueRef.current

  const viewportRef = useRef(null)
  const svgRef = useRef(null)
  const titleInputRef = useRef(null)
  const inlineInputRef = useRef(null)
  const inlineCommitRef = useRef(false)
  const viewRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } })
  const panDragRef = useRef(null)
  const nodeDragRef = useRef(null)
  const dragTargetRef = useRef(null)
  const lastSelectedRef = useRef(null)

  useEffect(() => { viewRef.current = { zoom, pan } }, [zoom, pan])
  useEffect(() => { dragTargetRef.current = dragTarget }, [dragTarget])

  // 服务端/其它视图更新画布时同步；本地有未落盘队列时让本地状态优先。
  useEffect(() => {
    if (!canvas || !Array.isArray(canvas.nodes)) return
    const json = JSON.stringify(canvas)
    if (json === lastDocJsonRef.current) return
    if (saveQueue.hasPending()) return
    lastDocJsonRef.current = json
    if (!canvas.nodes.length) {
      docRef.current = null
      setDoc(null)
      return
    }
    docRef.current = canvas
    setDoc(canvas)
  }, [canvas, saveQueue])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      document.body.classList.remove('is-mind-dragging')
      saveQueue.flush().catch(() => {})
    }
  }, [saveQueue])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return undefined
    const onWheel = (event) => {
      if (event.target.closest?.('.mindmap-node') || event.target.closest?.('.mindmap-toggle') || event.target.closest?.('.mindmap-inline')) return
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

  useEffect(() => {
    if (!inlineEdit) return undefined
    const frame = requestAnimationFrame(() => {
      inlineInputRef.current?.focus()
      inlineInputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [inlineEdit?.id])

  const graph = useMemo(() => {
    const source = doc || buildVaultDoc(notes)
    const tree = buildMindTree(source.nodes, source.edges, rootId)
    return { doc: source, tree, readOnly: !doc }
  }, [doc, notes, rootId])

  const filteredTree = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return graph.tree
    const matches = (node) => `${node.title} ${node.body}`.toLowerCase().includes(needle)
      || node.children.some(matches)
    const prune = (node) => ({ ...node, children: node.children.filter(matches).map(prune) })
    return graph.tree?.root && matches(graph.tree.root) ? { ...graph.tree, root: prune(graph.tree.root) } : { ...graph.tree, root: null }
  }, [graph.tree, query])

  const collapsedTree = useMemo(() => collapseMindTree(filteredTree, collapsed), [filteredTree, collapsed])
  const layout = useMemo(() => layoutMindMap(collapsedTree, { mode, ...size }), [collapsedTree, mode, size])
  const visible = useMemo(() => layout.nodes.filter((node) => node.visible), [layout.nodes])
  const selected = focusId ? layout.nodes.find((node) => node.id === focusId) : null
  const readOnly = graph.readOnly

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

  const fitView = (options = {}) => {
    const { resetTree = false } = options
    if (resetTree) {
      setRootId(graph.tree.root?.id || '')
      setCollapsed(new Set())
      setQuery('')
    }
    const nodes = layout.nodes.filter((node) => node.visible)
    if (!nodes.length) return
    const pad = 56
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const node of nodes) {
      const box = nodeBox(node)
      minX = Math.min(minX, node.x - box.w / 2)
      maxX = Math.max(maxX, node.x + box.w / 2)
      minY = Math.min(minY, node.y - box.h / 2)
      maxY = Math.max(maxY, node.y + box.h / 2)
    }
    const bw = Math.max(1, maxX - minX)
    const bh = Math.max(1, maxY - minY)
    const nextZoom = Math.max(0.35, Math.min(1.35, Math.min((size.width - pad * 2) / bw, (size.height - pad * 2) / bh)))
    setZoom(nextZoom)
    setPan({ x: size.width / 2 - ((minX + maxX) / 2) * nextZoom, y: size.height / 2 - ((minY + maxY) / 2) * nextZoom })
  }

  const autoFitRef = useRef('')
  useEffect(() => {
    if (!layout.nodes.length) return
    const key = `${mode}:${size.width}:${size.height}:${graph.doc.nodes.length}:${collapsed.size}:${rootId}`
    if (autoFitRef.current === key) return
    autoFitRef.current = key
    fitView()
  })

  const remember = (snapshot) => {
    if (!snapshot) return
    setHistory((current) => [...current, snapshot].slice(-30))
    setFuture([])
  }

  const applyDoc = (next, { record = false, message = '' } = {}) => {
    if (!next) return false
    const nodeCount = Array.isArray(next.nodes) ? next.nodes.length : 0
    const edgeCount = Array.isArray(next.edges) ? next.edges.length : 0
    if (nodeCount > MAX_CANVAS_NODES) {
      showToast(`节点上限 ${MAX_CANVAS_NODES}：本次操作会得到 ${nodeCount} 个节点，已取消保存。请先删除部分节点。`, 'warn')
      return false
    }
    if (edgeCount > MAX_CANVAS_EDGES) {
      showToast(`连线上限 ${MAX_CANVAS_EDGES}：本次操作会得到 ${edgeCount} 条连线，已取消保存。请先清理连线。`, 'warn')
      return false
    }
    if (record && docRef.current) remember(docRef.current)
    docRef.current = next
    lastDocJsonRef.current = JSON.stringify(next)
    setDoc(next)
    saveQueue.push(next)
    saveQueue.flush().then(() => {
      if (message && !saveQueue.hasPending()) showToast(message, 'success')
    })
    return true
  }

  const ensureEditable = () => {
    if (docRef.current) return true
    showToast('当前显示的是笔记库预览（只读）。点击「转为可编辑导图」后再修改。', 'info')
    return false
  }

  const makeEditable = () => {
    if (docRef.current) return false
    const base = graph.doc
    const next = {
      ...emptyCanvasDoc(),
      rooms: Array.isArray(canvas?.rooms) ? canvas.rooms : [],
      activeRoomId: canvas?.activeRoomId || null,
      view: canvas?.view || { x: 0, y: 0, zoom: 1 },
      nodes: base.nodes,
      edges: base.edges,
    }
    return applyDoc(next, { record: false, message: '已转为可编辑导图' })
  }

  const commitNode = (id, patch, { record = true } = {}) => {
    const current = docRef.current
    if (!current) return false
    const node = current.nodes.find((item) => item.id === id)
    if (!node) return false
    const title = patch.title !== undefined ? (String(patch.title).trim().slice(0, 160) || node.title) : node.title
    const body = patch.body !== undefined ? String(patch.body).slice(0, 3000) : node.body
    if (title === node.title && body === node.body) return false
    const next = { ...current, nodes: current.nodes.map((item) => item.id === id ? { ...item, title, body } : item) }
    return applyDoc(next, { record })
  }

  const undo = () => {
    if (!history.length) return
    const current = docRef.current
    if (!current) return
    const previous = history[history.length - 1]
    saveQueue.takePending()
    setHistory((items) => items.slice(0, -1))
    setFuture((items) => [current, ...items].slice(0, 30))
    docRef.current = previous
    lastDocJsonRef.current = JSON.stringify(previous)
    setDoc(previous)
    saveQueue.push(previous)
    saveQueue.flush().then(() => {
      if (!saveQueue.hasPending()) showToast('已撤销上一步导图操作', 'info')
    })
  }

  const redo = () => {
    if (!future.length) return
    const current = docRef.current
    if (!current) return
    const next = future[0]
    saveQueue.takePending()
    setFuture((items) => items.slice(1))
    setHistory((items) => [...items, current].slice(-30))
    docRef.current = next
    lastDocJsonRef.current = JSON.stringify(next)
    setDoc(next)
    saveQueue.push(next)
    saveQueue.flush().then(() => {
      if (!saveQueue.hasPending()) showToast('已重做导图操作', 'info')
    })
  }

  const isDescendant = (candidate, ancestor, edges) => {
    let cursor = candidate
    const seen = new Set()
    while (cursor && !seen.has(cursor)) {
      if (cursor === ancestor) return true
      seen.add(cursor)
      const parentEdge = edges.find((edge) => edge.to === cursor)
      cursor = parentEdge?.from || ''
    }
    return false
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
  const makeEdge = (from, to) => ({ id: uniqueId('edge'), from, to, type: 'contains', bidirectional: false, manual: true, auto: false })
  const makeNode = (title) => ({
    id: uniqueId('text'),
    kind: 'text',
    title: String(title).trim().slice(0, 160) || '新主题',
    body: '',
    x: 0,
    y: 0,
    w: 200,
    tone: 'neutral',
    roomId: null,
  })
  const insertEdgeAfter = (edges, targetId, edge) => {
    const index = edges.findIndex((item) => item.to === targetId)
    if (index < 0) return [...edges, edge]
    return [...edges.slice(0, index + 1), edge, ...edges.slice(index + 1)]
  }

  const addChildTo = (parentId, title = '新主题', { startEdit = true } = {}) => {
    if (!ensureEditable()) return ''
    const current = docRef.current
    if (!current.nodes.some((node) => node.id === parentId)) {
      showToast('父节点已不存在，请重新选择', 'warn')
      return ''
    }
    const node = makeNode(title)
    const next = { ...current, nodes: [...current.nodes, node], edges: [...current.edges, makeEdge(parentId, node.id)] }
    if (!applyDoc(next, { record: true })) return ''
    setFocusId(node.id)
    if (startEdit) setInlineEdit({ id: node.id, value: node.title })
    return node.id
  }

  const addSiblingTo = (targetId, title = '新主题', { startEdit = true } = {}) => {
    if (!ensureEditable()) return ''
    const current = docRef.current
    const parent = parentOf(targetId, current.edges)
    if (!parent) return addChildTo(targetId, title, { startEdit })
    const node = makeNode(title)
    const edges = insertEdgeAfter(current.edges, targetId, makeEdge(parent, node.id))
    const next = { ...current, nodes: [...current.nodes, node], edges }
    if (!applyDoc(next, { record: true })) return ''
    setFocusId(node.id)
    if (startEdit) setInlineEdit({ id: node.id, value: node.title })
    return node.id
  }

  const deleteNode = (id) => {
    if (!ensureEditable() || !id) return
    const current = docRef.current
    if (id === graph.tree.root?.id) {
      showToast('中心主题不能删除', 'warn')
      return
    }
    const ids = descendantsOf(id, current.edges)
    const next = {
      ...current,
      nodes: current.nodes.filter((node) => !ids.has(node.id)),
      edges: current.edges.filter((edge) => !ids.has(edge.id) && !ids.has(edge.from) && !ids.has(edge.to)),
    }
    if (applyDoc(next, { record: true, message: `已删除 ${ids.size} 个节点` })) {
      if (inlineEdit && ids.has(inlineEdit.id)) setInlineEdit(null)
      setFocusId('')
    }
  }

  const indentNode = (id) => {
    if (!ensureEditable() || !id) return
    const current = docRef.current
    const parent = parentOf(id, current.edges)
    if (!parent) { showToast('中心主题不能缩进', 'info'); return }
    const siblings = current.edges.filter((edge) => edge.from === parent)
    const index = siblings.findIndex((edge) => edge.to === id)
    if (index <= 0) { showToast('已经是第一个同级节点，无法缩进', 'info'); return }
    const newParent = siblings[index - 1].to
    if (isDescendant(newParent, id, current.edges)) { showToast('不能移动到自己的子树里', 'warn'); return }
    const edges = current.edges.filter((edge) => !(edge.from === parent && edge.to === id))
    let insertAt = -1
    edges.forEach((edge, edgeIndex) => { if (edge.from === newParent) insertAt = edgeIndex })
    const edge = makeEdge(newParent, id)
    if (insertAt >= 0) edges.splice(insertAt + 1, 0, edge)
    else edges.push(edge)
    applyDoc({ ...current, edges }, { record: true, message: '已缩进节点' })
  }

  const outdentNode = (id) => {
    if (!ensureEditable() || !id) return
    const current = docRef.current
    const parent = parentOf(id, current.edges)
    if (!parent) { showToast('中心主题不能升级', 'info'); return }
    const grand = parentOf(parent, current.edges)
    if (!grand) { showToast('父节点已是中心主题，无法再升级', 'info'); return }
    const edges = current.edges.filter((edge) => edge.to !== id)
    const edge = makeEdge(grand, id)
    const parentIndex = edges.findIndex((item) => item.to === parent)
    if (parentIndex >= 0) edges.splice(parentIndex + 1, 0, edge)
    else edges.push(edge)
    applyDoc({ ...current, edges }, { record: true, message: '已升级节点' })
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

  const startInlineEdit = (id) => {
    if (!id || !ensureEditable()) return
    const node = layout.nodes.find((item) => item.id === id)
    if (!node) return
    // 若右侧详情里还有未保存的标题，先落盘再进入内联编辑，避免两套草稿互相覆盖。
    if (focusId === id) saveDraftNow({ silent: true })
    const latest = docRef.current?.nodes.find((item) => item.id === id) || node
    inlineCommitRef.current = false
    setFocusId(id)
    setInlineEdit({ id, value: latest.title })
  }

  const commitInlineEdit = (action = 'none') => {
    if (!inlineEdit || inlineCommitRef.current) return
    inlineCommitRef.current = true
    setTimeout(() => { inlineCommitRef.current = false }, 0)
    const { id, value } = inlineEdit
    setInlineEdit(null)
    const current = docRef.current
    const node = current?.nodes.find((item) => item.id === id)
    const title = String(value || '').trim().slice(0, 160)
    if (node && title && title !== node.title && commitNode(id, { title }, { record: true })) {
      if (focusId === id) {
        setEditTitle(title)
        if (lastSelectedRef.current?.id === id) lastSelectedRef.current = { ...lastSelectedRef.current, title }
      }
    }
    if (action === 'sibling') addSiblingTo(id, '新主题')
    if (action === 'child') addChildTo(id, '新主题')
  }

  const saveDraftNow = ({ silent = false } = {}) => {
    if (!focusId) return false
    if (!docRef.current) {
      if (!silent) ensureEditable()
      return false
    }
    const current = docRef.current
    const node = current.nodes.find((item) => item.id === focusId)
    if (!node) return false
    const title = editTitle.trim().slice(0, 160)
    if (!title) {
      if (!silent) showToast('节点标题不能为空', 'warn')
      return false
    }
    const changed = commitNode(focusId, { title, body: editBody.slice(0, 3000) }, { record: true })
    if (changed) setEditTitle(title)
    if (changed && !silent) showToast('节点已更新', 'success')
    return changed
  }

  // 切换选中节点时，先把上一个节点的未保存编辑落盘，避免悄悄丢失。
  useEffect(() => {
    const previous = lastSelectedRef.current
    const nextId = selected?.id || ''
    if (previous && previous.id !== nextId && docRef.current) {
      const title = editTitle.trim()
      if ((title && title !== previous.title) || editBody !== previous.body) {
        commitNode(previous.id, { title: title || previous.title, body: editBody }, { record: true })
      }
    }
    lastSelectedRef.current = selected ? { id: selected.id, title: selected.title, body: selected.body } : null
    setEditTitle(selected?.title || '')
    setEditBody(selected?.body || '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id])

  useEffect(() => {
    const onKey = (event) => {
      if (!focusId) return
      const target = event.target
      if (target instanceof HTMLElement && (target.closest('input, textarea, select') || target.isContentEditable)) return
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (mod && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return }
      if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); saveDraftNow(); return }
      if (event.key === 'Tab') {
        event.preventDefault()
        if (event.shiftKey) outdentNode(focusId)
        else addChildTo(focusId)
        return
      }
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addSiblingTo(focusId); return }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteNode(focusId); return }
      if (event.key === ' ') { event.preventDefault(); toggle(focusId); return }
      if (event.key === 'F2') { event.preventDefault(); startInlineEdit(focusId); return }
      if (event.key === 'Escape') { event.preventDefault(); setInlineEdit(null); setFocusId(''); return }
      if (event.key === 'ArrowLeft') { event.preventDefault(); selectInDirection('left') }
      if (event.key === 'ArrowRight') { event.preventDefault(); selectInDirection('right') }
      if (event.key === 'ArrowUp') { event.preventDefault(); selectInDirection('up') }
      if (event.key === 'ArrowDown') { event.preventDefault(); selectInDirection('down') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const toggle = (id) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const expandAll = () => setCollapsed(new Set())
  const collapseAll = () => setCollapsed(new Set(layout.nodes.filter((node) => node.children.length && node.depth > 0).map((node) => node.id)))

  const panStart = (event) => {
    if (event.button !== 0) return
    if (event.target.closest?.('.mindmap-node') || event.target.closest?.('.mindmap-inline')) return
    setFocusId('')
    panDragRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y }
    setPanning(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const panMove = (event) => {
    const drag = panDragRef.current
    if (!drag) return
    setPan({ x: drag.panX + event.clientX - drag.x, y: drag.panY + event.clientY - drag.y })
  }
  const panEnd = () => { panDragRef.current = null; setPanning(false) }

  const zoomAt = (factor, anchorX, anchorY) => {
    const { zoom: currentZoom, pan: currentPan } = viewRef.current
    const next = Math.min(2.4, Math.max(0.35, currentZoom * factor))
    if (next === currentZoom) return
    const ratio = next / currentZoom
    setZoom(next)
    setPan({ x: anchorX - (anchorX - currentPan.x) * ratio, y: anchorY - (anchorY - currentPan.y) * ratio })
  }
  const zoomBy = (factor) => zoomAt(factor, size.width / 2, size.height / 2)
  const resetView = () => { setZoom(1); setPan({ x: 0, y: 0 }) }

  const findDropTarget = (event) => {
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return null
    const px = event.clientX - rect.left
    const py = event.clientY - rect.top
    const { zoom: currentZoom, pan: currentPan } = viewRef.current
    const draggedId = nodeDragRef.current?.id
    let best = null
    for (const node of visible) {
      if (node.id === draggedId) continue
      const box = nodeBox(node)
      const cx = currentPan.x + node.x * currentZoom
      const cy = currentPan.y + node.y * currentZoom
      const halfW = (box.w * currentZoom) / 2 + 10
      const halfH = (box.h * currentZoom) / 2 + 10
      if (Math.abs(px - cx) > halfW || Math.abs(py - cy) > halfH) continue
      const offset = (py - cy) / halfH
      let zone = 'child'
      if (node.depth > 0 && offset < -0.38) zone = 'before'
      else if (node.depth > 0 && offset > 0.38) zone = 'after'
      const distance = Math.hypot(px - cx, py - cy)
      if (!best || distance < best.distance) best = { id: node.id, zone, distance }
    }
    return best ? { id: best.id, zone: best.zone } : null
  }

  const applyDrop = (draggedId, target) => {
    if (!ensureEditable()) return
    const current = docRef.current
    const targetNode = current.nodes.find((node) => node.id === target.id)
    if (!targetNode || !current.nodes.some((node) => node.id === draggedId)) return
    if (isDescendant(target.id, draggedId, current.edges)) {
      showToast('不能把节点拖到自己的子节点里', 'warn')
      return
    }
    let zone = target.zone
    let parentId
    if (zone === 'child' || target.id === graph.tree.root?.id) {
      zone = 'child'
      parentId = target.id
    } else {
      parentId = parentOf(target.id, current.edges)
      if (!parentId) { zone = 'child'; parentId = target.id }
    }
    if (!parentId || parentId === draggedId || isDescendant(parentId, draggedId, current.edges)) {
      showToast('这个落点会造成循环层级，已取消', 'warn')
      return
    }
    const edges = current.edges.filter((edge) => edge.to !== draggedId)
    const edge = makeEdge(parentId, draggedId)
    if (zone === 'before' || zone === 'after') {
      const index = edges.findIndex((item) => item.to === target.id)
      if (index < 0) edges.push(edge)
      else edges.splice(zone === 'before' ? index : index + 1, 0, edge)
    } else {
      edges.push(edge)
    }
    applyDoc({ ...current, edges }, { record: true, message: zone === 'child' ? '已改为子节点' : '已调整同级顺序' })
  }

  const onNodeDown = (event, node) => {
    if (event.button !== 0 || node.depth === 0 || inlineEdit) return
    event.stopPropagation()
    nodeDragRef.current = { id: node.id, startX: event.clientX, startY: event.clientY, moved: false }
    const move = (moveEvent) => {
      const drag = nodeDragRef.current
      if (!drag || drag.id !== node.id) return
      if (!drag.moved && Math.hypot(moveEvent.clientX - drag.startX, moveEvent.clientY - drag.startY) < 5) return
      if (!drag.moved) {
        drag.moved = true
        setDraggingNode(node.id)
        document.body.classList.add('is-mind-dragging')
      }
      const target = findDropTarget(moveEvent)
      dragTargetRef.current = target
      setDragTarget(target)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      const drag = nodeDragRef.current
      const target = dragTargetRef.current
      nodeDragRef.current = null
      setDraggingNode('')
      setDragTarget(null)
      dragTargetRef.current = null
      document.body.classList.remove('is-mind-dragging')
      if (!drag?.moved) return
      if (!target) {
        showToast('没有落到节点上：拖到节点中央成为子节点，拖到上下边缘调整同级顺序', 'info')
        return
      }
      applyDrop(node.id, target)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
  }

  const importGraph = (imported, { message = '' } = {}) => {
    if (!imported?.nodes?.length) return false
    const base = docRef.current || (canvas && Array.isArray(canvas.nodes) ? { ...canvas } : emptyCanvasDoc())
    const nodes = [...base.nodes, ...imported.nodes]
    const edges = [...base.edges, ...imported.edges]
    let nextRootId = imported.nodes[0]?.id || ''
    // 已有导图时把导入内容接到当前中心主题下，连续导入同一文件会得到两个可见分支而不是互相覆盖。
    if (base.nodes.length) {
      const existingRoot = base.nodes.find((node) => node.id === rootId)
        || base.nodes.find((node) => node.id === graph.tree.root?.id)
        || base.nodes[0]
      if (existingRoot && existingRoot.id !== imported.nodes[0].id) {
        edges.push(makeEdge(existingRoot.id, imported.nodes[0].id))
      }
      if (existingRoot) nextRootId = existingRoot.id
    }
    if (nodes.length > MAX_CANVAS_NODES) {
      showToast(`画布最多 ${MAX_CANVAS_NODES} 个节点；本次导入 ${imported.nodes.length} 个会超出上限，已取消。请先清理导图。`, 'warn')
      return false
    }
    if (edges.length > MAX_CANVAS_EDGES) {
      showToast(`画布最多 ${MAX_CANVAS_EDGES} 条连线；本次导入会超出上限，已取消。请先清理导图。`, 'warn')
      return false
    }
    const ok = applyDoc({ ...base, nodes, edges }, { record: true, message: message || `已导入 ${imported.nodes.length} 个节点` })
    if (ok) {
      setRootId(nextRootId)
      setCollapsed(new Set())
    }
    return ok
  }

  const importNote = async () => {
    const note = notes.find((item) => item.path === selected?.id || item.title === selected?.title || item.name === selected?.title)
    if (!note) { showToast('当前节点没有可导入的 Markdown 笔记', 'info'); return }
    setBusy(true)
    try {
      const imported = importMindmapFromMarkdown(note.content || note.body || '', { maxNodes: MAX_CANVAS_NODES })
      if (!imported.nodes.length) throw new Error('笔记里没有找到 Markdown 标题')
      const ok = importGraph(imported, { message: `已从「${note.title || note.name}」导入 ${imported.nodes.length} 个层级节点` })
      if (ok && imported.truncated) showToast(`笔记标题超过 ${MAX_CANVAS_NODES} 个，只导入了前 ${MAX_CANVAS_NODES} 个节点`, 'warn')
    } catch (error) {
      showToast(error.message || '导入笔记层级失败')
    } finally {
      setBusy(false)
    }
  }

  const addChild = () => {
    const title = childTitle.trim()
    if (!selected || !title) return
    const id = addChildTo(selected.id, title, { startEdit: false })
    if (id) {
      setChildTitle('')
      showToast('已添加子节点', 'success')
    }
  }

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
      const idMap = new Map()
      const nodes = raw.nodes.slice(0, 60).map((node, index) => {
        const rawId = String(node.id || `n${index + 1}`)
        const id = uniqueId('ai')
        idMap.set(rawId, id)
        return {
          id,
          kind: 'text',
          title: String(node.title || '节点').slice(0, 160),
          body: String(node.body || '').slice(0, 3000),
          x: 0, y: 0, w: 224, tone: 'neutral', roomId: null,
        }
      })
      const ids = new Set(nodes.map((node) => node.id))
      const edges = (Array.isArray(raw.edges) ? raw.edges : []).slice(0, 120).map((edge) => {
        const from = idMap.get(String(edge.from || '')) || String(edge.from || '')
        const to = idMap.get(String(edge.to || '')) || String(edge.to || '')
        return {
          id: uniqueId('ai_edge'),
          from,
          to,
          label: String(edge.label || '包含').slice(0, 80),
          type: 'related',
          manual: true,
          auto: false,
          bidirectional: false,
        }
      }).filter((edge) => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to)
      const ok = importGraph({ nodes, edges }, { message: `已生成 ${nodes.length} 个节点，可继续拖拽与折叠` })
      if (ok && raw.nodes.length > 60) showToast('AI 返回超过 60 个节点，只保留了前 60 个', 'warn')
    } catch (error) {
      showToast(error.message || 'AI 生成思维导图失败')
    } finally {
      setAiBusy(false)
    }
  }

  const importMermaid = async () => {
    setMermaidBusy(true)
    try {
      const imported = importMindmapFromMermaid(mermaidText, { maxNodes: MAX_CANVAS_NODES })
      if (!imported.nodes.length) throw new Error('没有从 Mermaid 文本中识别到节点')
      const ok = importGraph(imported, { message: `已导入 ${imported.nodes.length} 个节点` })
      if (ok) {
        setMermaidOpen(false)
        if (imported.truncated) showToast(`Mermaid 节点超过 ${MAX_CANVAS_NODES} 个，只导入了前 ${MAX_CANVAS_NODES} 个`, 'warn')
      }
    } catch (error) {
      showToast(error.message || 'Mermaid 导入失败')
    } finally {
      setMermaidBusy(false)
    }
  }

  const importXmind = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setMermaidBusy(true)
    try {
      const imported = await parseXmindFile(file)
      if (!imported.nodes.length) throw new Error('没有从 XMind 中识别到主题')
      const ok = importGraph(imported, { message: `已导入 XMind「${imported.sheetTitle || file.name}」${imported.nodes.length} 个主题` })
      if (ok) {
        setMermaidOpen(false)
        if (imported.truncated) showToast(`XMind 主题超过 ${MAX_CANVAS_NODES} 个，只导入了前 ${MAX_CANVAS_NODES} 个`, 'warn')
      }
    } catch (error) {
      showToast(error.message || 'XMind 导入失败')
    } finally {
      setMermaidBusy(false)
    }
  }

  const importFreemind = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    setMermaidBusy(true)
    try {
      const imported = importMindmapFromFreemind(await file.text(), { maxNodes: MAX_CANVAS_NODES })
      if (!imported.nodes.length) throw new Error('没有从 FreeMind 文件中识别到节点')
      const ok = importGraph(imported, { message: `已导入 FreeMind「${file.name}」${imported.nodes.length} 个节点` })
      if (ok) {
        setMermaidOpen(false)
        if (imported.truncated) showToast(`FreeMind 节点超过 ${MAX_CANVAS_NODES} 个，只导入了前 ${MAX_CANVAS_NODES} 个`, 'warn')
      }
    } catch (error) {
      showToast(error.message || 'FreeMind 导入失败')
    } finally {
      setMermaidBusy(false)
    }
  }

  const exportPng = async () => {
    if (!graph.tree.root) return
    try {
      const svgText = mindmapToSvg(layout, { theme: currentTheme(), accent })
      const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }))
      const image = new Image()
      await new Promise((resolve, reject) => {
        image.onload = resolve
        image.onerror = () => reject(new Error('无法渲染导图'))
        image.src = url
      })
      const canvas = document.createElement('canvas')
      const scale = 2
      canvas.width = Math.min(6000, Math.max(1, image.naturalWidth || layout.width) * scale)
      canvas.height = Math.min(6000, Math.max(1, image.naturalHeight || layout.height) * scale)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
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
    const svg = mindmapToSvg(layout, { theme: currentTheme(), accent })
    const win = window.open('', '_blank')
    if (!win) { showToast('浏览器拦截了打印窗口', 'warn'); return }
    win.document.write(`<!doctype html><title>思维导图</title><body style="margin:0">${svg}<script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body>`)
    win.document.close()
  }

  const exportPayload = (kind) => {
    if (!graph.tree.root) return
    const tree = collapseMindTree(graph.tree, collapsed)
    const title = graph.tree.root.title || 'COISLE 思维导图'
    const safeTitle = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'mindmap'
    if (kind === 'md') download(`${safeTitle}.md`, mindmapToMarkdown(tree), 'text/markdown;charset=utf-8')
    if (kind === 'opml') download(`${safeTitle}.opml`, mindmapToOpml(tree), 'application/opml+xml;charset=utf-8')
    if (kind === 'mmd') download(`${safeTitle}.mmd`, mindmapToMermaid(tree), 'text/plain;charset=utf-8')
    if (kind === 'mm') download(`${safeTitle}.mm`, mindmapToFreemind(tree), 'application/xml;charset=utf-8')
    if (kind === 'xmind') download(`${safeTitle}.xmind`, mindmapToXmind(graph.tree, { title }), 'application/vnd.xmind.zen+zip')
    if (kind === 'svg') download(`${safeTitle}.svg`, mindmapToSvg(layout, { theme: currentTheme(), accent }), 'image/svg+xml;charset=utf-8')
    showToast('思维导图已导出', 'success')
  }

  if (status === 'loading') return <div className="mindmap-loading"><Spinner size={18} /> 正在准备思维导图…</div>

  const inlineNode = inlineEdit ? layout.nodes.find((node) => node.id === inlineEdit.id) : null
  const dropHint = draggingNode
    ? dragTarget
      ? (dragTarget.zone === 'before'
        ? '松开：插入到目标节点之前'
        : dragTarget.zone === 'after'
          ? '松开：插入到目标节点之后'
          : '松开：成为目标节点的子节点')
      : '拖到节点中央成为子节点，拖到上下边缘调整同级顺序'
    : ''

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
            onChange={(value) => setMode(MODES.some((item) => item.id === value) ? value : 'balanced')}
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
          <IconBtn label="适配视图" onClick={() => fitView({ resetTree: true })}><Maximize2 size={14} /></IconBtn>
          <Btn size="sm" variant="ghost" onClick={() => setOutlineOpen((value) => !value)} icon={<FolderTree size={12} />}>{outlineOpen ? '收起大纲' : '大纲'}</Btn>
          <Btn size="sm" variant="ghost" onClick={undo} disabled={!history.length}>撤销</Btn>
          <Btn size="sm" variant="ghost" onClick={redo} disabled={!future.length}>重做</Btn>
          <Btn size="sm" variant="primary" onClick={generateMindmap} disabled={aiBusy} icon={aiBusy ? <Spinner size={12} /> : <Sparkles size={12} />}>{aiBusy ? '生成中…' : 'AI 生成'}</Btn>
          <div className="mindmap-menu-wrap">
            <Btn size="sm" variant="ghost" onClick={() => setMenu(menu === 'import' ? '' : 'import')} icon={<FolderTree size={12} />}>导入</Btn>
            {menu === 'import' ? (
              <div className="mindmap-menu">
                <button type="button" onClick={() => { setMenu(''); importNote() }} disabled={busy}>笔记层级</button>
                <button type="button" onClick={() => { setMenu(''); setMermaidOpen(true) }}>Mermaid / XMind / FreeMind</button>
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
                <button type="button" onClick={() => { setMenu(''); exportPayload('mm') }}>FreeMind</button>
                <button type="button" onClick={() => { setMenu(''); exportPayload('xmind') }}>XMind</button>
                <button type="button" onClick={() => { setMenu(''); exportPayload('svg') }}>SVG</button>
                <button type="button" onClick={() => { setMenu(''); exportPng() }}>PNG</button>
                <button type="button" onClick={() => { setMenu(''); exportPrintPdf() }}>PDF</button>
              </div>
            ) : null}
          </div>
          {saving ? <span className="mindmap-saving">保存中…</span> : null}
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
                    onBlur={() => saveDraftNow({ silent: true })}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        saveDraftNow({ silent: true })
                        addSiblingTo(row.id)
                      } else if (event.key === 'Tab') {
                        event.preventDefault()
                        saveDraftNow({ silent: true })
                        if (event.shiftKey) outdentNode(row.id)
                        else indentNode(row.id)
                      } else if ((event.key === 'Backspace' || event.key === 'Delete') && !editTitle) {
                        event.preventDefault()
                        deleteNode(row.id)
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        event.target.blur()
                      }
                    }}
                    aria-label="编辑节点标题"
                  />
                ) : (
                  <button
                    type="button"
                    className="mindmap-outline-title"
                    onClick={() => setFocusId(row.id)}
                    onDoubleClick={() => startInlineEdit(row.id)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return
                      if (event.key === 'Enter') { event.preventDefault(); addSiblingTo(row.id) }
                      else if (event.key === 'Tab') { event.preventDefault(); if (event.shiftKey) outdentNode(row.id); else indentNode(row.id) }
                      else if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); deleteNode(row.id) }
                      else if (event.key === 'F2') { event.preventDefault(); startInlineEdit(row.id) }
                    }}
                  >{row.title}</button>
                )}
              </div>
            ))}
            {selected ? (
              <div className="mindmap-outline-actions">
                <button type="button" onClick={() => addChildTo(selected.id)} disabled={readOnly}>+ 子节点</button>
                <button type="button" onClick={() => addSiblingTo(selected.id)} disabled={readOnly}>+ 同级</button>
                <button type="button" onClick={() => deleteNode(selected.id)} disabled={readOnly}>删除分支</button>
              </div>
            ) : null}
          </aside>
        ) : null}
        <div className={`mindmap-viewport${panning ? ' is-panning' : ''}`} ref={viewportRef} onPointerDown={panStart} onPointerMove={panMove} onPointerUp={panEnd} onPointerLeave={panEnd}>
          {!graph.tree.root ? (
            <EmptyState icon={<Plus size={22} />} title="还没有可展开的知识节点" desc="先在画布或笔记库创建内容，再回到这里生成中心主题。" actions={<Btn variant="primary" onClick={() => onNavigate?.('canvas')}>打开画布</Btn>} />
          ) : (
            <svg className="mindmap-svg" ref={svgRef} style={{ '--mindmap-accent': accent }} width={size.width} height={size.height} role="img" aria-label={`${graph.tree.root.title}思维导图`}>
              <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
                {layout.edges.map((edge) => (
                  <path
                    key={`${edge.from}-${edge.to}`}
                    className={`mindmap-edge depth-${Math.min(5, edge.depth)} ${branchClass(edge.branch)}${selected && (edge.from === selected.id || edge.to === selected.id) ? ' is-active' : ''}`}
                    d={mindmapEdgePath(edge, mode)}
                  />
                ))}
                {(layout.crossLinks || []).map((edge) => {
                  const labelPoint = mindmapCrossLabelPoint(edge)
                  return (
                    <g key={edge.id}>
                      <path className="mindmap-cross" d={mindmapCrossPath(edge)} />
                      {edge.label ? <text className="mindmap-edge-label" x={labelPoint.x} y={labelPoint.y - 8} textAnchor="middle">{edge.label}</text> : null}
                    </g>
                  )
                })}
                {visible.map((node) => {
                  const box = nodeBox(node)
                  const isRoot = node.depth === 0
                  const isBranch = node.depth === 1
                  const lines = wrapMindTitle(node.title, box, isRoot || isBranch ? 2 : 1)
                  const lineHeight = isRoot ? 20 : isBranch ? 17 : 14
                  const hasCount = node.children.length > 0 || Boolean(node.body)
                  const shiftUp = hasCount ? 6 : 0
                  const lineStart = -((lines.length - 1) * lineHeight) / 2 + 4 - shiftUp
                  const inlineHidden = inlineEdit?.id === node.id
                  const zone = dragTarget?.id === node.id ? dragTarget.zone : ''
                  return (
                    <g
                      key={node.id}
                      className={`mindmap-node depth-${Math.min(4, node.depth)} ${branchClass(node.branch)}${node.id === selected?.id ? ' is-selected' : ''}${draggingNode === node.id ? ' is-dragging' : ''}${zone === 'child' ? ' is-drop-child' : ''}`}
                      style={{ transform: `translate(${node.x}px, ${node.y}px)` }}
                      tabIndex={0}
                      role="button"
                      aria-label={`${node.title}，${node.children.length} 个子节点`}
                      onPointerDown={(event) => onNodeDown(event, node)}
                      onClick={() => setFocusId(node.id)}
                      onDoubleClick={(event) => { event.stopPropagation(); startInlineEdit(node.id) }}
                      onFocus={() => setFocusId(node.id)}
                    >
                      <motion.rect
                        initial={{ scale: 0.94, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ duration: 0.2 }}
                        x={-box.w / 2}
                        y={-box.h / 2}
                        width={box.w}
                        height={box.h}
                        rx={box.r}
                        className="mindmap-card"
                      />
                      {!inlineHidden ? (
                        <text className={`mindmap-title${isRoot ? ' is-root' : ''}`} textAnchor="middle">
                          {lines.map((line, index) => <tspan key={index} x={0} y={lineStart + index * lineHeight}>{line}</tspan>)}
                        </text>
                      ) : null}
                      {hasCount && !inlineHidden ? (
                        <text className="mindmap-count" x={0} y={box.h / 2 - 7} textAnchor="middle">
                          {node.body ? `${node.body.length} 字` : `${node.children.length} 支`}
                        </text>
                      ) : null}
                      {node.children.length > 0 && (
                        <g className="mindmap-toggle" transform={`translate(${box.w / 2 - 8} 0)`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); toggle(node.id) }}>
                          <circle r="8" />
                          <text y="3" textAnchor="middle">{node.collapsed ? '+' : '−'}</text>
                        </g>
                      )}
                      {zone === 'before' || zone === 'after' ? (
                        <rect className="mindmap-drop-line" x={-box.w / 2 - 8} y={zone === 'before' ? -box.h / 2 - 9 : box.h / 2 + 6} width={box.w + 16} height={3} rx={1.5} />
                      ) : null}
                    </g>
                  )
                })}
              </g>
            </svg>
          )}
          {inlineEdit && inlineNode ? (
            <div
              className="mindmap-inline"
              style={{
                left: pan.x + inlineNode.x * zoom,
                top: pan.y + inlineNode.y * zoom,
                width: Math.max(88, nodeBox(inlineNode).w * zoom),
                height: Math.max(30, nodeBox(inlineNode).h * zoom),
              }}
            >
              <input
                ref={inlineInputRef}
                value={inlineEdit.value}
                onChange={(event) => setInlineEdit({ ...inlineEdit, value: event.target.value })}
                onBlur={() => commitInlineEdit('none')}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter') { event.preventDefault(); commitInlineEdit('sibling') }
                  else if (event.key === 'Tab') { event.preventDefault(); commitInlineEdit('child') }
                  else if (event.key === 'Escape') { event.preventDefault(); setInlineEdit(null) }
                  event.stopPropagation()
                }}
                aria-label="编辑节点标题"
              />
            </div>
          ) : null}
          {dropHint ? <div className="mindmap-drag-hint">{dropHint}</div> : null}
        </div>

        {selected ? (
          <aside className="mindmap-inspector" aria-label="节点详情">
            <div className="ui-between"><Tag tone="accent">{selected.depth === 0 ? '中心主题' : `第 ${selected.depth} 层`}</Tag><IconBtn label="关闭详情" onClick={() => setFocusId('')}><X size={13} /></IconBtn></div>
            <h2 className="serif-display">{selected.title}</h2>
            {selected.body ? <p>{selected.body.slice(0, 1200)}</p> : <div className="ui-muted">这个节点还没有正文。添加子节点或回到画布补充。</div>}
            {readOnly ? (
              <div className="mindmap-readonly">
                <strong>笔记库预览 · 只读</strong>
                <span>这些节点来自笔记库，编辑和删除不会保存。转为可编辑导图后即可继续修改。</span>
                <Btn size="sm" variant="primary" onClick={makeEditable}>转为可编辑导图</Btn>
              </div>
            ) : null}
            <div className="mindmap-edit">
              <label className="ui-field"><span className="ui-field-label">节点标题</span><input ref={titleInputRef} className="ui-input" value={editTitle} maxLength={160} disabled={readOnly} onChange={(event) => setEditTitle(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) saveDraftNow() }} /></label>
              <label className="ui-field"><span className="ui-field-label">正文 / 备注</span><textarea className="ui-textarea" rows={3} value={editBody} maxLength={3000} disabled={readOnly} onChange={(event) => setEditBody(event.target.value)} /></label>
              <div className="ui-row">
                <Btn size="sm" variant="primary" onClick={() => saveDraftNow()} disabled={readOnly}>保存修改</Btn>
                <Btn size="sm" variant="ghost" onClick={() => addChildTo(selected.id)} disabled={readOnly} icon={<Plus size={11} />}>子节点</Btn>
                <Btn size="sm" variant="ghost" onClick={() => addSiblingTo(selected.id)} disabled={readOnly}>同级节点</Btn>
                <Btn size="sm" variant="ghost" onClick={() => deleteNode(selected.id)} disabled={readOnly}>删除分支</Btn>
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
                disabled={readOnly}
              />
              <Btn size="sm" variant="primary" onClick={addChild} disabled={readOnly || !childTitle.trim()} icon={<Plus size={12} />}>添加</Btn>
            </div>
            <div className="mindmap-accent" role="group" aria-label="分支颜色">
              {ACCENTS.map((color) => (
                <button key={color} type="button" className={accent === color ? 'is-on' : ''} style={{ background: color }} onClick={() => setAccent(color)} aria-label={`分支颜色 ${color}`} />
              ))}
            </div>
            <div className="ui-row" style={{ marginTop: 12 }}>
              <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('canvas', { nodeId: selected.id })}>在画布中定位</Btn>
              <Btn size="sm" variant="ghost" onClick={() => { setRootId(selected.id); setCollapsed(new Set()) }}>设为中心</Btn>
            </div>
            <div className="ui-muted" style={{ marginTop: 10 }}>双击/F2 内联编辑 · Enter 同级 · Tab 子节点 · Shift+Tab 升级 · 空格折叠 · Delete 删除 · ⌘Z 撤销 / ⌘⇧Z 重做。</div>
          </aside>
        ) : null}
      </div>
      <Modal open={mermaidOpen} onClose={() => setMermaidOpen(false)} title="导入 Mermaid / XMind / FreeMind" subtitle="支持 mindmap 缩进语法、flowchart/graph 的 A --> B 连线；文件只在本机解析。" width={620} footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setMermaidOpen(false)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={importMermaid} disabled={mermaidBusy} icon={mermaidBusy ? <Spinner size={12} /> : <Sparkles size={12} />}>{mermaidBusy ? '导入中…' : '导入为新分支'}</Btn>
        </>
      )}>
        <div className="ui-row mindmap-file-row">
          <label className="ui-btn ui-btn-ghost ui-btn-sm" style={{ cursor: 'pointer' }}>
            {mermaidBusy ? <Spinner size={12} /> : <FolderTree size={12} />} 选择 .xmind
            <input type="file" accept=".xmind,application/zip" hidden onChange={importXmind} disabled={mermaidBusy} />
          </label>
          <label className="ui-btn ui-btn-ghost ui-btn-sm" style={{ cursor: 'pointer' }}>
            {mermaidBusy ? <Spinner size={12} /> : <FolderTree size={12} />} 选择 .mm
            <input type="file" accept=".mm,.xml" hidden onChange={importFreemind} disabled={mermaidBusy} />
          </label>
          <span className="ui-muted">也可粘贴 Mermaid 源码。</span>
        </div>
        <textarea className="ui-textarea" rows={12} value={mermaidText} onChange={(event) => setMermaidText(event.target.value)} aria-label="Mermaid 源码" />
      </Modal>
      <SwipeToast toast={toast} />
    </div>
  )
}