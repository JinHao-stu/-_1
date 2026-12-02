import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
Brush, Download, DoorOpen, FileText, Frame, Layers, Link2, Map as MapIcon, Maximize2, MessageSquare, MousePointer2, Network, Plus, Search, Sparkles, StickyNote,
  Trash2, Type, Upload, Wand2, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import StaggeredMenu from '../../components/bits/comp/StaggeredMenu.jsx'
import Dock from '../../components/bits/comp/Dock.jsx'
import Markdown from '../../lib/markdown.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import {
  approveCanvasProposals, assignCanvasNodeRoom, CANVAS_ROOM_LIMIT, CANVAS_ROOM_NODE_LIMIT, canvasRoomNodes, createCanvasPortal, createCanvasRoom, createOutputNode,
  fitCanvasView, navigateCanvasPortal, normalizeCanvasDocument, openCanvasRoom, proposeCanvasConnections, removeCanvasEdge,
  removeCanvasNode, syncBidirectionalEdges, syncCanvasNotes, updateCanvasEdge,
} from '../../lib/canvas-graph.js'
import { exportDoc, exportMarkdown, exportPdf } from '../../lib/exporters.js'
import { parseDocumentFile } from '../../lib/parse-file.js'
import { extractFileApi, getJson } from '../../lib/api.js'
import { observeCanvasProposals } from '../../lib/observation.js'
import { createSaveQueue } from '../../lib/save-queue.js'
import './canvas.css'

const EMPTY = {
  version: 2, nodes: [], edges: [], rooms: [], activeRoomId: null,
  overviewView: { x: 0, y: 0, zoom: 1 }, view: { x: 0, y: 0, zoom: 1 },
}
const NODE_W = 224
const TONES = ['neutral', 'accent', 'warm', 'cool']
const clone = (doc) => normalizeCanvasDocument(doc || EMPTY)

const folderOf = (node) => {
  if (node.kind === 'card') return '闪卡'
  const path = String(node.path || '')
  return path.includes('/') ? path.split('/')[0] : '未分组'
}

const toneOf = (key) => TONES[[...String(key)].reduce((n, ch) => n + ch.charCodeAt(0), 0) % TONES.length]

const noteTitle = (note) => String(note?.name || note?.path || '未命名').replace(/\.md$/, '')

const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

const NODE_HEIGHT = 96

// 两条卡片之间按最近边出线：从“对方的中心指向自己边界的交点”取锚点。
function canvasBorderPoint(node, target) {
  const cx = node.x + (node.w || NODE_W) / 2
  const cy = node.y + NODE_HEIGHT / 2
  const dx = target.x - cx
  const dy = target.y - cy
  if (!dx && !dy) return { x: cx, y: cy }
  const halfW = (node.w || NODE_W) / 2
  const halfH = NODE_HEIGHT / 2
  const scale = Math.min(dx ? halfW / Math.abs(dx) : Infinity, dy ? halfH / Math.abs(dy) : Infinity)
  return { x: cx + dx * scale, y: cy + dy * scale }
}

// 智能连线：最近边 + 垂直偏移避让，避免两条平行连线的中点全挤在圆心。
function smartCanvasEdgePath(a, b) {
  const ac = { x: a.x + (a.w || NODE_W) / 2, y: a.y + NODE_HEIGHT / 2 }
  const bc = { x: b.x + (b.w || NODE_W) / 2, y: b.y + NODE_HEIGHT / 2 }
  const start = canvasBorderPoint(a, bc)
  const end = canvasBorderPoint(b, ac)
  const dist = Math.hypot(end.x - start.x, end.y - start.y) || 1
  const mx = (start.x + end.x) / 2
  const my = (start.y + end.y) / 2
  const bend = Math.min(42, dist * 0.22)
  const nx = -(end.y - start.y) / dist
  const ny = (end.x - start.x) / dist
  const path = `M ${start.x} ${start.y} C ${mx - nx * bend} ${my - ny * bend}, ${mx + nx * bend} ${my + ny * bend}, ${end.x} ${end.y}`
  return { path, x1: start.x, y1: start.y, x2: end.x, y2: end.y, mx, my }
}

function canvasMarkdown(doc, onlyNode = null) {
  const nodes = onlyNode ? [onlyNode] : doc.nodes
  const roomName = (id) => doc.rooms.find((room) => room.id === id)?.name || '未分组总览'
  return [
    `# ${onlyNode?.title || 'COISLE 画布'}`,
    '',
    ...(onlyNode ? [] : [
      '## 房间',
      '',
      `- 未分组总览：${doc.nodes.filter((node) => node.roomId == null).length} 个节点`,
      ...doc.rooms.map((room) => `- ${room.name}：${doc.nodes.filter((node) => node.roomId === room.id).length} 个节点`),
      '',
      '传送门是显式跨房间导航；房间位置不代表空间记忆或语义距离。',
      '',
    ]),
    ...nodes.flatMap((node) => [
      `## ${node.title}`,
      '',
      String(node.body || ''),
      '',
      node.path ? `来源：${node.path}` : '',
      `房间：${roomName(node.roomId)}`,
      node.kind === 'portal' ? `传送门 → ${roomName(node.targetRoomId)}（显式导航）` : '',
      '',
    ]),
    ...(onlyNode ? [] : ['## 关系', '', ...doc.edges.map((edge) => {
      const from = doc.nodes.find((node) => node.id === edge.from)?.title || edge.from
      const to = doc.nodes.find((node) => node.id === edge.to)?.title || edge.to
      return `- ${from} — **${edge.label || edge.type || '相关'}** → ${to}${edge.note ? `：${edge.note}` : ''}`
    })]),
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '').join('\n')
}

export default function CanvasView({ payload, onConsumePayload, onNavigate }) {
  const { canvas, saveCanvas, notes = [], cards, offline, status } = useApp()
  const [toast, showToast] = useToast()
  const [doc, setDoc] = useState(() => clone(canvas || EMPTY))
  const [addOpen, setAddOpen] = useState(false)
  const [addTab, setAddTab] = useState('notes')
  const [query, setQuery] = useState('')
  const [hidden, setHidden] = useState(() => new Set())
  const [activeId, setActiveId] = useState(null)
  const [activeEdgeId, setActiveEdgeId] = useState(null)
  const [connectFrom, setConnectFrom] = useState(null)
  const [layersOpen, setLayersOpen] = useState(true)
  const [saving, setSaving] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [intelligenceOpen, setIntelligenceOpen] = useState(false)
  const [proposals, setProposals] = useState([])
  const [selectedProposals, setSelectedProposals] = useState(() => new Set())
  const [textDraft, setTextDraft] = useState({ title: '', body: '' })
  const [mdOpen, setMdOpen] = useState(false)
  const [mdDraft, setMdDraft] = useState({ title: '', body: '' })
  const [mdTab, setMdTab] = useState('write')
  const [mdPreview, setMdPreview] = useState(null)
  const [fileBusy, setFileBusy] = useState(false)
  const [fileLabel, setFileLabel] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const pdfInputRef = useRef(null)
  const docInputRef = useRef(null)
  const [roomOpen, setRoomOpen] = useState(false)
  const [roomName, setRoomName] = useState('')
  const [palaceOpen, setPalaceOpen] = useState(false)
  const [portalOpen, setPortalOpen] = useState(false)
  const [ctxMenu, setCtxMenu] = useState(null)
  const [renameTarget, setRenameTarget] = useState(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [portalTarget, setPortalTarget] = useState('')
  const [portalLabel, setPortalLabel] = useState('')
  const boardRef = useRef(null)
  const dragRef = useRef(null)
  const panRef = useRef(null)
  const saveTimer = useRef(null)
  const handledPayloadRef = useRef(null)
  const mountedRef = useRef(true)
  const saveQueueRef = useRef(null)
  if (!saveQueueRef.current) {
    saveQueueRef.current = createSaveQueue(saveCanvas, {
      onBusyChange: (busy) => { if (mountedRef.current) setSaving(busy) },
      onError: (err) => { if (mountedRef.current) showToast(err.message || '画布保存失败，请重试', 'warn') },
    })
  }
  const saveQueue = saveQueueRef.current
  const lastJson = useRef(JSON.stringify(clone(canvas || EMPTY)))
  const viewRef = useRef(doc.view)
  const docRef = useRef(doc)
  viewRef.current = doc.view
  docRef.current = doc

  const flushSave = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    await saveQueue.flush()
  }, [saveQueue])

  const apply = useCallback((next, { save = true, delay = 600 } = {}) => {
    // Persist the live viewport into its room before restoring the room snapshot.
    const prepared = next.activeRoomId && Array.isArray(next.rooms)
      ? {
        ...next,
        rooms: next.rooms.map((room) => room.id === next.activeRoomId ? { ...room, view: { ...next.view } } : room),
      }
      : next
    const normalized = normalizeCanvasDocument(prepared)
    docRef.current = normalized
    viewRef.current = normalized.view
    setDoc(normalized)
    lastJson.current = JSON.stringify(normalized)
    if (!save) return
    saveQueue.push(normalized)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(flushSave, delay)
  }, [flushSave])

  useEffect(() => {
    const incomingDoc = clone(canvas || EMPTY)
    const incoming = JSON.stringify(incomingDoc)
    if (incoming === lastJson.current) return
    if (saveQueue.hasPending()) return
    lastJson.current = incoming
    docRef.current = incomingDoc
    setDoc(incomingDoc)
  }, [canvas])

  useEffect(() => {
    if (status === 'loading' || !docRef.current.nodes.some((node) => node.kind === 'note')) return
    const current = docRef.current
    const synced = syncCanvasNotes(current.nodes, notes, current.edges)
    if (JSON.stringify(synced.nodes) === JSON.stringify(current.nodes) && JSON.stringify(synced.edges) === JSON.stringify(current.edges)) return
    apply({ ...current, ...synced })
  }, [notes, status, apply])

  useEffect(() => {
    const output = payload?.output || payload
    if (!output || typeof output !== 'object' || (!output.title && !output.body && !output.content)) return
    // React StrictMode 会重复执行 effect：同一个 payload 只允许落一个节点。
    if (handledPayloadRef.current === output) return
    handledPayloadRef.current = output
    const current = docRef.current
    if (current.nodes.length >= 600 || (current.activeRoomId && current.nodes.filter((item) => item.roomId === current.activeRoomId).length >= CANVAS_ROOM_NODE_LIMIT)) {
      showToast('当前画布或房间已达到节点上限', 'warn')
      return
    }
    const node = { ...createOutputNode(current.nodes, output), roomId: current.activeRoomId }
    if (!node.id) return
    apply({ ...current, nodes: [...current.nodes, node] })
    setActiveId(node.id)
    showToast('已添加到画布', 'success')
    onConsumePayload?.()
  }, [payload, apply, onConsumePayload, showToast])

  useEffect(() => {
    const nodeId = payload?.nodeId
    if (!nodeId) return
    const node = docRef.current.nodes.find((item) => item.id === String(nodeId))
    if (!node) {
      showToast('要定位的节点已不在画布中', 'info')
      onConsumePayload?.()
      return
    }
    setActiveId(node.id)
    apply({ ...docRef.current, view: { ...docRef.current.view, x: -node.x + 320, y: -node.y + 220 } }, { save: false })
    showToast('已定位到该节点', 'success')
    onConsumePayload?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = null
      saveQueue.flush().catch(() => {})
    }
  }, [saveCanvas])

  useEffect(() => {
    if (!ctxMenu) return undefined
    const onDown = (event) => {
      if (event.target.closest?.('.canvas-context-menu')) return
      setCtxMenu(null)
    }
    const onKey = (event) => { if (event.key === 'Escape') setCtxMenu(null) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [ctxMenu])

  const roomNodes = useMemo(() => canvasRoomNodes(doc), [doc])
  const visibleNodes = useMemo(
    () => roomNodes.filter((n) => !hidden.has(folderOf(n))),
    [roomNodes, hidden]
  )
  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes])
  const visibleEdges = useMemo(
    () => doc.edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to)),
    [doc.edges, visibleIds]
  )
  const folders = useMemo(() => {
    const map = new Map()
    for (const node of roomNodes) {
      const key = folderOf(node)
      map.set(key, (map.get(key) || 0) + 1)
    }
    return [...map.entries()]
  }, [roomNodes])

  const cardItems = cards?.items || []

  const centerWorld = () => {
    const rect = boardRef.current?.getBoundingClientRect()
    const v = viewRef.current
    const w = rect?.width || 900
    const h = rect?.height || 620
    return { x: (w / 2 - v.x) / v.zoom - NODE_W / 2, y: (h / 2 - v.y) / v.zoom - 70 }
  }

  const buildEdges = (nodes, existing = docRef.current.edges) => syncBidirectionalEdges(existing, nodes)

  const clearSelection = () => {
    setActiveId(null)
    setActiveEdgeId(null)
    setConnectFrom(null)
  }

  const addRoom = () => {
    const result = createCanvasRoom(docRef.current, { name: roomName, createId: () => uid('room') })
    if (result.error) { showToast(result.error, 'warn'); return }
    apply(result.doc)
    setRoomName('')
    setRoomOpen(false)
    setPalaceOpen(false)
    clearSelection()
    showToast(`已创建「${result.doc.rooms.find((room) => room.id === result.doc.activeRoomId)?.name}」，可添加节点或传送门`, 'success')
  }

  const switchRoom = (roomId) => {
    const result = openCanvasRoom(docRef.current, roomId)
    if (result.error) { showToast(result.error, 'warn'); return }
    apply(result.doc)
    clearSelection()
  }

  const openPortalDialog = () => {
    const other = docRef.current.rooms.find((room) => room.id !== docRef.current.activeRoomId)
    setPortalTarget(other?.id || '')
    setPortalLabel('')
    setPortalOpen(true)
  }

  const addPortal = () => {
    const pos = centerWorld()
    const result = createCanvasPortal(docRef.current, {
      targetRoomId: portalTarget, label: portalLabel, x: Math.round(pos.x), y: Math.round(pos.y), createId: () => uid('portal'),
    })
    if (result.error) { showToast(result.error, 'warn'); return }
    apply(result.doc)
    setPortalOpen(false)
    setPortalTarget('')
    setPortalLabel('')
    showToast('已创建往返传送门；双击入口切换房间，来源节点保持不变', 'success')
  }

  const moveNodeRoom = (roomId) => {
    const result = assignCanvasNodeRoom(docRef.current, activeId, roomId || null)
    if (result.error) { showToast(result.error, 'warn'); return }
    apply(result.doc)
    clearSelection()
    showToast(roomId ? '节点已移动到目标房间' : '节点已移回未分组总览', 'success')
  }

  const importAllNotes = () => {
    const current = docRef.current
    const existing = new Set(current.nodes.filter((n) => n.kind === 'note').map((n) => n.path))
    const fresh = notes.filter((n) => !existing.has(n.path))
    if (!fresh.length) {
      showToast('所有笔记都已在画布上', 'info')
      return
    }
    const roomCount = current.activeRoomId ? current.nodes.filter((node) => node.roomId === current.activeRoomId).length : 0
    const available = current.activeRoomId ? CANVAS_ROOM_NODE_LIMIT - roomCount : 600 - current.nodes.length
    if (available <= 0) { showToast('当前画布或房间已达到节点上限', 'warn'); return }
    const imported = fresh.slice(0, available)
    const byFolder = new Map()
    for (const note of imported) {
      const key = String(note.folder || '未分组')
      if (!byFolder.has(key)) byFolder.set(key, [])
      byFolder.get(key).push(note)
    }
    const startCol = current.nodes.length ? Math.max(...current.nodes.map((n) => n.x)) / 300 + 1 : 0
    const added = []
    let col = startCol
    for (const [folder, group] of byFolder) {
      group.forEach((note, row) => {
        added.push({
          id: uid('node'),
          kind: 'note',
          title: noteTitle(note),
          body: String(note.body || note.content || ''),
          path: note.path,
          cardId: '',
          x: col * 300,
          y: row * 190,
          w: NODE_W,
          tone: toneOf(folder),
          roomId: current.activeRoomId,
          createdAt: new Date().toISOString(),
        })
      })
      col += 1
    }
    const nodes = [...current.nodes, ...added]
    apply({ ...current, nodes, edges: buildEdges(nodes, current.edges) })
    showToast(`已加入 ${added.length} 篇笔记${fresh.length > added.length ? `，其余 ${fresh.length - added.length} 篇因房间上限未加入` : ''}`, 'success')
  }

  const addNote = (note) => {
    const current = docRef.current
    if (current.nodes.length >= 600 || (current.activeRoomId && current.nodes.filter((node) => node.roomId === current.activeRoomId).length >= CANVAS_ROOM_NODE_LIMIT)) {
      showToast('当前画布或房间已达到节点上限', 'warn'); return
    }
    if (current.nodes.some((n) => n.kind === 'note' && n.path === note.path)) {
      showToast('这篇笔记已经在画布上', 'info')
      return
    }
    const pos = centerWorld()
    const node = {
      id: uid('node'),
      kind: 'note',
      title: noteTitle(note),
      body: String(note.body || note.content || ''),
      path: note.path,
      cardId: '',
      x: Math.round(pos.x + (Math.random() * 60 - 30)),
      y: Math.round(pos.y + (Math.random() * 60 - 30)),
      w: NODE_W,
      tone: toneOf(note.folder || '未分组'),
      roomId: current.activeRoomId,
      createdAt: new Date().toISOString(),
    }
    const nodes = [...current.nodes, node]
    apply({ ...current, nodes, edges: buildEdges(nodes, current.edges) })
    showToast('已放到画布中央', 'success')
  }

  const addCard = (card) => {
    const current = docRef.current
    if (current.nodes.length >= 600 || (current.activeRoomId && current.nodes.filter((node) => node.roomId === current.activeRoomId).length >= CANVAS_ROOM_NODE_LIMIT)) {
      showToast('当前画布或房间已达到节点上限', 'warn'); return
    }
    if (current.nodes.some((n) => n.cardId === card.id)) {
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
      roomId: current.activeRoomId,
      createdAt: new Date().toISOString(),
    }
    const nodes = [...current.nodes, node]
    apply({ ...current, nodes, edges: buildEdges(nodes, current.edges) })
    showToast('已加入闪卡节点', 'success')
  }

  const addText = () => {
    const title = textDraft.title.trim()
    if (!title && !textDraft.body.trim()) return
    const current = docRef.current
    if (current.nodes.length >= 600 || (current.activeRoomId && current.nodes.filter((node) => node.roomId === current.activeRoomId).length >= CANVAS_ROOM_NODE_LIMIT)) {
      showToast('当前画布或房间已达到节点上限', 'warn'); return
    }
    const pos = centerWorld()
    const node = {
      id: uid('node'), kind: 'text', title: title || '文字节点', body: textDraft.body,
      x: Math.round(pos.x), y: Math.round(pos.y), w: NODE_W, tone: 'cool', roomId: current.activeRoomId, createdAt: new Date().toISOString(),
    }
    apply({ ...current, nodes: [...current.nodes, node] })
    setTextDraft({ title: '', body: '' })
    setAddOpen(false)
    setActiveId(node.id)
  }

  const canAddNode = () => {
    const current = docRef.current
    if (current.nodes.length >= 600 || (current.activeRoomId && current.nodes.filter((node) => node.roomId === current.activeRoomId).length >= CANVAS_ROOM_NODE_LIMIT)) {
      showToast('当前画布或房间已达到节点上限', 'warn')
      return false
    }
    return true
  }

  // 往画布中心放一张可渲染 Markdown/表格/图片的卡片。
  const insertMarkdownNode = (title, body, { kind = 'markdown', w = 320 } = {}) => {
    if (!canAddNode()) return null
    const pos = centerWorld()
    const node = {
      id: uid('node'), kind, title: String(title || 'Markdown 卡片').slice(0, 160), body: String(body || ''),
      x: Math.round(pos.x + (Math.random() * 40 - 20)), y: Math.round(pos.y + (Math.random() * 40 - 20)), w, tone: 'cool',
      roomId: docRef.current.activeRoomId, createdAt: new Date().toISOString(),
    }
    const current = docRef.current
    apply({ ...current, nodes: [...current.nodes, node] })
    setActiveId(node.id)
    return node
  }

  const openMdInsert = () => {
    setMdDraft({ title: '', body: '' })
    setMdTab('write')
    setMdOpen(true)
  }

  const commitMdInsert = () => {
    const title = mdDraft.title.trim()
    const body = mdDraft.body
    if (!title && !body.trim()) { showToast('写一点标题或 Markdown 正文再添加', 'warn'); return }
    const node = insertMarkdownNode(title || 'Markdown 卡片', body)
    if (node) {
      setMdOpen(false)
      showToast('已插入 Markdown 卡片，双击打开完整渲染', 'success')
    }
  }

  const pickAndInsertMarkdown = (note) => {
    const node = insertMarkdownNode(noteTitle(note), String(note.body || note.content || ''))
    if (node) {
      setMdOpen(false)
      showToast(`已从「${noteTitle(note)}」插入 Markdown 卡片`, 'success')
    }
  }

  // 读取前把 tab/制表符转换成 Markdown 表格，让剪贴板内容在画布上真正渲染成表格。
  const textToMarkdownTable = (text) => {
    const lines = String(text || '').split('\n').filter((line) => line.trim() !== '')
    if (lines.length < 2 || !lines[0].includes('\t')) return text
    const cells = (line) => line.split('\t').map((cell) => cell.trim()).filter((_, index, all) => index < 40 || all.length <= 40)
    const header = cells(lines[0])
    if (header.length < 2) return text
    const body = lines.slice(1, 60).map(cells).filter((row) => row.length)
    if (!body.length) return text
    const table = [
      `| ${header.join(' | ')} |`,
      `| ${header.map(() => '---').join(' | ')} |`,
      ...body.map((row) => `| ${row.join(' | ')} |`),
    ].join('\n')
    return `${table}\n`
  }

  const insertParsedFile = async (file) => {
    if (!canAddNode()) return
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
    setFileBusy(true)
    setFileLabel(file.name)
    try {
      let parsed = null
      try { parsed = await parseDocumentFile(file, {}) } catch (_) { parsed = null }
      if (!parsed?.text) {
        // 老版 .doc / 无法本地解码的二进制交给云端 /api/extract 兜底。
        const bytes = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        const chunk = 0x8000
        for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
        const res = await extractFileApi({ name: file.name, mime: file.type, data: btoa(binary) })
        if (res?.text) parsed = { text: res.text, kind: res.kind || 'doc' }
      }
      if (!parsed?.text || !String(parsed.text).trim()) throw new Error(`没有从 ${file.name} 提取到正文`)
      const title = String(file.name).replace(/\.[^.]+$/, '')
      const rawBody = String(parsed.text)
      // 表格文件（xlsx/tsv）尽量转成 Markdown 表格；其余保留原文让 Markdown 渲染。
      const body = /xlsx|spreadsheet|\.csv$/i.test(file.name)
        ? textToMarkdownTable(rawBody)
        : rawBody
      const node = insertMarkdownNode(title, body.slice(0, 300000), { kind: 'markdown', w: isPdf ? 320 : 320 })
      if (node) showToast(`已插入「${title}」：${rawBody.length} 字符${parsed.warnings?.length ? '，部分内容受限' : ''}，双击卡片可阅读渲染后的全文`, 'success')
    } catch (error) {
      showToast(error?.message || `读取 ${file.name} 失败，请换一个文件重试`, 'warn')
    } finally {
      setFileBusy(false)
      setFileLabel('')
    }
  }

  const onPdfFile = (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (file) insertParsedFile(file)
  }

  const onDocFile = (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (file) insertParsedFile(file)
  }

  const selectNode = (node) => {
    if (!connectFrom) return
    if (connectFrom === node.id) { setConnectFrom(null); return }
    const current = docRef.current
    if (node.kind === 'portal' || current.nodes.find((item) => item.id === connectFrom)?.kind === 'portal') {
      showToast('传送门使用独立导航，不与普通关系混连', 'warn'); return
    }
    const edge = {
      id: uid('edge'), from: connectFrom, to: node.id, label: '相关', type: 'related',
      note: '', manual: true, auto: false, bidirectional: true,
    }
    apply({ ...current, edges: buildEdges(current.nodes, [...current.edges, edge]) })
    observeCanvasProposals('link', [{ from: connectFrom, to: node.id, reason: '手动建立双向关系' }], '手动连线 1 条')
    setConnectFrom(null)
    setActiveEdgeId(edge.id)
    showToast('已创建双向关系，可编辑标签与注解', 'success')
  }

  const updateEdge = (patch) => {
    const current = docRef.current
    apply({ ...current, edges: updateCanvasEdge(current.edges, activeEdgeId, patch) })
  }

  const removeEdge = () => {
    const current = docRef.current
    apply({ ...current, edges: removeCanvasEdge(current.edges, activeEdgeId) })
    setActiveEdgeId(null)
  }

  const exportCanvas = async (format, node = null) => {
    const title = node?.title || 'COISLE 画布'
    const markdown = canvasMarkdown(docRef.current, node)
    setBusy(format)
    try {
      if (format === 'md') exportMarkdown({ title, markdown })
      if (format === 'doc') await exportDoc({ title, markdown })
      if (format === 'pdf') exportPdf({ title, markdown })
    } catch (error) {
      showToast(error.message || '导出失败', 'warn')
    } finally {
      setBusy('')
    }
  }

  const arrange = () => {
    const current = docRef.current
    const groups = new Map()
    for (const node of canvasRoomNodes(current)) {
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
    const byId = new Map(positioned.map((node) => [node.id, node]))
    const nodes = current.nodes.map((node) => byId.get(node.id) || node)
    const rect = boardRef.current?.getBoundingClientRect()
    const view = fitCanvasView(positioned.filter((node) => !hidden.has(folderOf(node))), rect)
    apply({ ...current, nodes, edges: buildEdges(nodes, current.edges), view })
    showToast('已排列当前房间并保存视图', 'success')
  }

  const openIntelligence = () => {
    const current = docRef.current
    setProposals(proposeCanvasConnections(current.nodes, current.edges))
    setSelectedProposals(new Set())
    setActiveId(null)
    setActiveEdgeId(null)
    setConnectFrom(null)
    setIntelligenceOpen(true)
  }

  const closeIntelligence = () => {
    setIntelligenceOpen(false)
    setProposals([])
    setSelectedProposals(new Set())
  }

  const openMdPreview = (node) => setMdPreview(node)

  // AI 整理：让模型给出连线与分组建议，逐条校验后落地；模型不可用就退回文本规则，绝不假装成功。
  const aiOrganize = async () => {
    const current = docRef.current
    const roomNodes = canvasRoomNodes(current)
    if (roomNodes.length < 3) { showToast('至少需要 3 个节点才能整理，先添加一些节点', 'info'); return }
    setAiBusy(true)
    setAiError('')
    try {
      const summary = roomNodes.slice(0, 40).map((node) => ({
        id: node.id,
        title: node.title,
        body: String(node.body || '').slice(0, 180),
        kind: node.kind,
        room: doc.rooms.find((room) => room.id === node.roomId)?.name || '未分组',
      }))
      const data = await getJson({
        system: [
          '你是画布整理助手，只输出 JSON，不要 Markdown。',
          '任务：为给定节点给出更合理的关系连线与分组建议。',
          '连线：connections 里的 from/to 必须逐字来自给定的 node id；label 用两个字的语义关系词（如 补充/前提/对比/支撑/示例）；reason 一句话说明依据。',
          '分组：groups 是 2-6 个简短分组名；grouping 把每个节点 id 映射到其中一个分组名。',
          '输出格式：{"connections":[{"from":"id","to":"id","label":"关系","reason":"一句话"}],"groups":["分组一","分组二"],"grouping":{"节点id":"分组名"}}',
        ].join('\n'),
        messages: [{ role: 'user', content: `当前画布节点（前 40 个）：\n${JSON.stringify(summary)}` }],
        temperature: 0.3,
        maxTokens: 1600,
      })
      const raw = data?.json
      if (!raw || typeof raw !== 'object') throw new Error('AI 返回的内容不是有效 JSON，请重试')
      const currentNode = docRef.current
      const nodeById = new Map(canvasRoomNodes(currentNode).map((node) => [node.id, node]))
      const occupied = new Set(currentNode.edges.map((edge) => `${edge.from}>${edge.to}`))
      let nextEdges = currentNode.edges
      let newEdges = 0
      for (const item of Array.isArray(raw.connections) ? raw.connections.slice(0, 20) : []) {
        const from = String(item?.from || '')
        const to = String(item?.to || '')
        if (!from || !to || !nodeById.has(from) || !nodeById.has(to) || from === to) continue
        if (occupied.has(`${from}>${to}`) || occupied.has(`${to}>${from}`)) continue
        nextEdges = [...nextEdges, {
          id: uid('edge'), from, to,
          label: String(item?.label || '相关').slice(0, 40),
          type: 'related',
          note: String(item?.reason || '').slice(0, 300),
          manual: true, auto: false, bidirectional: true,
        }]
        occupied.add(`${from}>${to}`)
        newEdges += 1
      }
      // 分组：按建议新建房间并移动节点（保留 activeRoom 不变）。
      let doc2 = { ...currentNode, edges: nextEdges }
      let addedRooms = 0
      for (const rawName of Array.isArray(raw.groups) ? raw.groups.slice(0, 6) : []) {
        const clean = String(rawName || '').trim().slice(0, 24)
        if (!clean || doc2.rooms.some((room) => room.name.toLocaleLowerCase() === clean.toLocaleLowerCase())) continue
        if (doc2.rooms.length >= CANVAS_ROOM_LIMIT) break
        doc2 = normalizeCanvasDocument({
          ...doc2,
          rooms: [...doc2.rooms, { id: uid('room'), name: clean, view: { x: 0, y: 0, zoom: 1 }, createdAt: new Date().toISOString() }],
        })
        addedRooms += 1
      }
      const grouping = raw.grouping && typeof raw.grouping === 'object' ? raw.grouping : {}
      let roomCountMoved = 0
      const movedNodes = doc2.nodes.map((node) => {
        const target = String(grouping[node.id] || '').trim().slice(0, 24)
        if (!target) return node
        const room = doc2.rooms.find((item) => item.name.toLocaleLowerCase() === target.toLocaleLowerCase())
        if (!room || node.roomId === room.id) return node
        roomCountMoved += 1
        return { ...node, roomId: room.id }
      })
      doc2 = { ...doc2, nodes: movedNodes }
      if (!newEdges && !addedRooms && !roomCountMoved) {
        showToast('AI 没有给出可应用的整理建议，画布未改变', 'info')
        return
      }
      apply(doc2)
      showToast(`AI 已整理：新增 ${newEdges} 条连线，划分 ${addedRooms || '已有'} 个分组并移动 ${roomCountMoved} 个节点`, 'success')
    } catch (error) {
      const message = error?.message || 'AI 整理失败'
      const fallback = proposeCanvasConnections(docRef.current.nodes, docRef.current.edges)
      if (fallback.length) {
        setProposals(fallback)
        setSelectedProposals(new Set())
        setIntelligenceOpen(true)
        showToast(`AI 暂时不可用，已退回文本规则给出 ${fallback.length} 条连线建议`, 'warn', 6000)
      } else {
        setAiError(message)
        showToast(message, 'warn', 6000)
      }
    } finally {
      setAiBusy(false)
    }
  }

  const toggleProposal = (id) => {
    setSelectedProposals((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const rejectProposal = (id) => {
    // Rejection only edits the transient suggestion list; it never saves the canvas.
    const target = proposals.find((proposal) => proposal.id === id) || { id }
    observeCanvasProposals('reject', [target], '驳回一条连线建议')
    setProposals((previous) => previous.filter((proposal) => proposal.id !== id))
    setSelectedProposals((previous) => {
      const next = new Set(previous)
      next.delete(id)
      return next
    })
  }

  const confirmProposals = (items) => {
    const current = docRef.current
    const result = approveCanvasProposals(current.nodes, current.edges, items, { createId: () => uid('edge') })
    const handled = new Set([...result.approved, ...result.skipped])
    setProposals((previous) => previous.filter((proposal) => !handled.has(proposal.id)))
    setSelectedProposals((previous) => new Set([...previous].filter((id) => !handled.has(id))))
    if (!result.approved.length) {
      if (result.skipped.length) showToast('建议已失效、证据已变化或关系已存在，画布未改变', 'warn')
      return
    }
    apply({ ...current, edges: result.edges })
    setActiveEdgeId(result.edges[result.edges.length - 2]?.id || null)
    // 观测写回：采纳建议 = 学习者主动确认了一组关系，进事实层当参与度证据；
    // 建议里没有概念 id，所以它不会（也不该）改掌握度。失败只留控制台信息。
    const approvedSet = new Set(result.approved)
    observeCanvasProposals('link', items.filter((item) => approvedSet.has(item?.id)),
      `确认 ${result.approved.length} 条建议${result.skipped.length ? ` · 跳过 ${result.skipped.length} 条` : ''}`)
    showToast(`已确认 ${result.approved.length} 条建议并创建双向手动关系${result.skipped.length ? `，跳过 ${result.skipped.length} 条失效建议` : ''}`, 'success')
  }

  const fit = () => {
    const rect = boardRef.current?.getBoundingClientRect()
    const list = canvasRoomNodes(docRef.current).filter((n) => !hidden.has(folderOf(n)))
    apply({ ...docRef.current, view: fitCanvasView(list, rect) })
  }

  const zoomBy = (factor) => {
    const rect = boardRef.current?.getBoundingClientRect()
    const v = viewRef.current
    const cx = (rect?.width || 900) / 2
    const cy = (rect?.height || 620) / 2
    const zoom = Math.max(0.25, Math.min(2.5, v.zoom * factor))
    const world = { x: (cx - v.x) / v.zoom, y: (cy - v.y) / v.zoom }
    apply({ ...docRef.current, view: { zoom, x: cx - world.x * zoom, y: cy - world.y * zoom } })
  }

  const removeNode = (id) => {
    const result = removeCanvasNode(docRef.current, id)
    if (result.error) { showToast(result.error, 'warn'); return }
    apply(result.doc)
    setActiveId(null)
  }

  const clearAll = () => {
    apply({ ...EMPTY })
    setClearOpen(false)
    setPalaceOpen(false)
    setPortalOpen(false)
    setHidden(new Set())
    clearSelection()
    showToast('画布、房间与传送门已清空', 'info')
  }

  const startNodeDrag = (e, node) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (connectFrom) { selectNode(node); return }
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
    apply(next)
  }

  const focusNode = (node) => {
    setActiveEdgeId(null)
    setActiveId(node.id)
  }

  const onNodeKeyDown = (event, node) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault()
      openNode(node)
      return
    }
    const horizontal = { ArrowRight: 10, ArrowLeft: -10 }[event.key] || 0
    const vertical = { ArrowDown: 10, ArrowUp: -10 }[event.key] || 0
    if (!horizontal && !vertical) return
    event.preventDefault()
    const step = event.shiftKey ? 0.1 : 1
    const current = docRef.current
    apply({
      ...current,
      nodes: current.nodes.map((item) => item.id === node.id
        ? { ...item, x: item.x + horizontal * step, y: item.y + vertical * step }
        : item),
    })
  }

  const onEdgeKeyDown = (event, edge) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault()
      setActiveId(null)
      setActiveEdgeId(edge.id)
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      setActiveEdgeId(edge.id)
      removeEdge()
    }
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
    apply(next, { delay: 800 })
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
        const current = docRef.current
        apply({ ...current, view: { zoom, x: px - world.x * zoom, y: py - world.y * zoom } }, { delay: 800 })
      } else {
        const current = docRef.current
        apply({ ...current, view: { ...current.view, x: current.view.x - e.deltaX, y: current.view.y - e.deltaY } }, { delay: 800 })
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const openNode = (node) => {
    if (node.kind === 'portal') {
      const result = navigateCanvasPortal(docRef.current, node.id)
      if (result.error) { showToast(result.error, 'warn'); return }
      apply(result.doc)
      clearSelection()
      const roomName = result.doc.rooms.find((room) => room.id === result.doc.activeRoomId)?.name
      showToast(roomName ? `已进入「${roomName}」，可用返回传送门回到来源房间` : '已回到未分组总览', 'success')
      return
    }
    if (node.kind === 'markdown') {
      setActiveId(node.id)
      setMdPreview(node)
      return
    }
    if (node.kind === 'note' && node.path) { onNavigate?.('vault', { path: node.path }); return }
    if (node.kind === 'card') { onNavigate?.('cards', { review: true }); return }
    setActiveId(node.id)
  }

  const openCanvasMenu = (event, node = null) => {
    event.preventDefault()
    event.stopPropagation()
    if (node) setActiveId(node.id)
    const width = 240
    const height = node ? 330 : 310
    setCtxMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
      nodeId: node?.id || '',
    })
  }

  const copyCanvasRef = async (node) => {
    setCtxMenu(null)
    try {
      await navigator.clipboard.writeText(node.path ? `[[${node.title}]]` : `canvas://${node.id}`)
      showToast(node.path ? '已复制笔记双链' : '已复制节点引用 canvas://', 'success')
    } catch {
      showToast('浏览器未允许复制，请手动选择文本', 'warn')
    }
  }

  const askAIAboutCanvas = (node) => {
    setCtxMenu(null)
    onNavigate?.('chat', {
      prompt: [
        `请帮我理解画布节点「${node.title}」。`,
        '先给三句话摘要，再列出它可以连接的概念、还缺哪些证据、以及下一步可以做什么。',
        '',
        String(node.body || '').slice(0, 6000),
      ].join('\n'),
    })
  }

  const commitCanvasRename = () => {
    const title = renameDraft.trim().slice(0, 160)
    if (!renameTarget || !title) { setRenameTarget(null); return }
    const current = docRef.current
    apply({ ...current, nodes: current.nodes.map((node) => (node.id === renameTarget.id ? { ...node, title } : node)) })
    setRenameTarget(null)
    showToast('已重命名节点', 'success')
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
  const ctxNode = ctxMenu?.nodeId ? doc.nodes.find((n) => n.id === ctxMenu.nodeId) || null : null
  const activeEdge = doc.edges.find((edge) => edge.id === activeEdgeId) || null
  const selectedProposalList = proposals.filter((proposal) => selectedProposals.has(proposal.id))
  const activeRoom = doc.rooms.find((room) => room.id === doc.activeRoomId) || null
  const portalRoutes = useMemo(() => {
    const pairs = new Map()
    for (const node of doc.nodes) {
      if (node.kind !== 'portal' || !node.portal) continue
      if (!pairs.has(node.portalPairId)) pairs.set(node.portalPairId, [])
      pairs.get(node.portalPairId).push(node)
    }
    const seen = new Set()
    const routes = []
    for (const pair of pairs.values()) {
      const source = pair[0]
      if (!source) continue
      const key = [source.roomId || 'overview', source.targetRoomId || 'overview'].sort().join('|')
      if (seen.has(key)) continue
      seen.add(key)
      routes.push({
        key,
        from: source.roomId,
        to: source.targetRoomId,
        fromName: doc.rooms.find((room) => room.id === source.roomId)?.name || '未分组总览',
        toName: doc.rooms.find((room) => room.id === source.targetRoomId)?.name || '未分组总览',
        label: source.title,
      })
    }
    return routes
  }, [doc.nodes, doc.rooms])
  const view = doc.view
  return (
    <div className="canvas-view">
      <header className="canvas-head">
        <div className="canvas-title">
          <span className="canvas-kicker ui-mono">PERSISTENT ROOMS</span>
          <span className="canvas-name serif-display">共屿画布</span>
          <span className="canvas-meta">{activeRoom?.name || '未分组总览'} · {roomNodes.length} 节点 · {doc.edges.length} 连线{offline ? ' · 本地' : ''}</span>
          {saving && <span className="canvas-saving ui-mono">保存中…</span>}
        </div>
        <div className="canvas-head-actions">
          <Btn size="sm" variant="ghost" onClick={importAllNotes} icon={<StickyNote size={12} />}>导入全部笔记</Btn>
          <Btn size="sm" variant="ghost" onClick={() => setPalaceOpen(true)} icon={<MapIcon size={12} />}>宫殿图</Btn>
          <Btn size="sm" variant="ghost" onClick={() => { setQuery(''); setAddOpen(true) }} icon={<Plus size={12} />}>添加节点</Btn>
          <Btn size="sm" variant="ghost" onClick={openMdInsert} icon={<FileText size={12} />} title="新建 Markdown 卡片">MD</Btn>
          <Btn size="sm" variant="ghost" onClick={() => pdfInputRef.current?.click()} disabled={fileBusy} icon={fileBusy && /\.pdf/i.test(fileLabel) ? <span className="canvas-btn-spin" /> : <Upload size={12} />} title="导入 PDF 文件（本地解析为文本卡片）">PDF</Btn>
          <Btn size="sm" variant="ghost" onClick={() => docInputRef.current?.click()} disabled={fileBusy} icon={fileBusy && !/\.pdf/i.test(fileLabel) ? <span className="canvas-btn-spin" /> : <Upload size={12} />} title="导入 Word/Markdown 文件（本地解析为文本卡片）">DOC</Btn>
          <Btn size="sm" variant="ghost" onClick={aiOrganize} disabled={aiBusy} icon={aiBusy ? <span className="canvas-btn-spin" /> : <Sparkles size={12} />} title="AI 整理连线与分组，失败会退回文本规则建议">AI 整理</Btn>
          <Btn size="sm" variant="ghost" onClick={openIntelligence} icon={<Network size={12} />} title="按正文双链与共享实义词给连线建议">智能连线</Btn>
          <Btn size="sm" variant="primary" onClick={arrange} icon={<Wand2 size={12} />}>自动排列</Btn>
        </div>
      </header>

      <input ref={pdfInputRef} type="file" accept=".pdf,application/pdf" hidden onChange={onPdfFile} disabled={fileBusy} />
      <input ref={docInputRef} type="file" accept=".doc,.docx,.md,.markdown,.txt,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,text/plain" hidden onChange={onDocFile} disabled={fileBusy} />

      <div
        ref={boardRef}
        className={`canvas-board${panRef.current ? ' is-panning' : ''}`}
        onPointerDown={startPan}
        onPointerMove={(e) => { onPanMove(e); onNodeMove(e) }}
        onPointerUp={() => { endPan(); endNodeDrag() }}
        onPointerCancel={() => { endPan(); endNodeDrag() }}
        onPointerLeave={() => { endPan(); endNodeDrag() }}
        onContextMenu={(event) => {
          if (event.target.closest('.canvas-node')) return
          openCanvasMenu(event)
        }}
      >
        <div className="canvas-grid" aria-hidden="true" />
        <div className="canvas-roombar" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className="canvas-room-map-btn" onClick={() => setPalaceOpen((open) => !open)} aria-expanded={palaceOpen}>
            <MapIcon size={13} /><span>宫殿图</span>
          </button>
          <label className="canvas-room-select">
            <span className="ui-mono">当前房间</span>
            <select aria-label="切换房间" value={doc.activeRoomId || ''} onChange={(event) => switchRoom(event.target.value || null)}>
              <option value="">未分组总览</option>
              {doc.rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
            </select>
          </label>
          <button type="button" className="canvas-room-icon-btn" onClick={() => { setRoomName(''); setRoomOpen(true) }} aria-label="新建房间" title="新建房间"><Plus size={14} /></button>
          <button type="button" className="canvas-room-icon-btn" onClick={openPortalDialog} aria-label="创建传送门" title="创建传送门" disabled={!doc.rooms.some((room) => room.id !== doc.activeRoomId)}><DoorOpen size={14} /></button>
        </div>
        {doc.rooms.length > 0 && (
          <div className="canvas-room-definition">房间限定成员与独立视图 · 传送门显式切换房间 · 不推断空间记忆</div>
        )}
        {palaceOpen && (
          <aside className="canvas-palace" aria-label="宫殿图" onPointerDown={(e) => e.stopPropagation()}>
            <div className="canvas-palace-head">
              <div><span className="ui-mono">PALACE MAP</span><h3>房间与显式导航</h3></div>
              <button type="button" className="canvas-node-btn" onClick={() => setPalaceOpen(false)} aria-label="关闭宫殿图"><X size={13} /></button>
            </div>
            <p className="canvas-palace-note">位置只表示你保存的画布坐标，不代表空间记忆或语义距离。房间不会因清空成员而自动删除。</p>
            <div className="canvas-palace-rooms">
              <button type="button" className={`canvas-palace-room${doc.activeRoomId == null ? ' is-active' : ''}`} onClick={() => switchRoom(null)}>
                <span>未分组总览</span><span className="ui-mono">{doc.nodes.filter((node) => node.roomId == null).length} 节点</span>
              </button>
              {doc.rooms.map((room) => (
                <button key={room.id} type="button" className={`canvas-palace-room${doc.activeRoomId === room.id ? ' is-active' : ''}`} onClick={() => switchRoom(room.id)}>
                  <span>{room.name}</span><span className="ui-mono">{doc.nodes.filter((node) => node.roomId === room.id).length}/{CANVAS_ROOM_NODE_LIMIT}</span>
                </button>
              ))}
              <button type="button" className="canvas-palace-add" onClick={() => { setRoomName(''); setRoomOpen(true) }}><Plus size={12} /> 新建房间（最多 {CANVAS_ROOM_LIMIT} 个）</button>
            </div>
            <div className="canvas-palace-routes">
              <span className="ui-mono">传送门 · 往返配对</span>
              {portalRoutes.length === 0 ? <p>还没有传送门。选择另一个房间，创建一对往返入口。</p> : portalRoutes.map((route) => (
                <div key={route.key} className="canvas-palace-route"><DoorOpen size={12} /><span>{route.fromName}</span><span aria-hidden="true">↔</span><span>{route.toName}</span></div>
              ))}
            </div>
          </aside>
        )}
        {connectFrom && (
          <div className="canvas-connect-tip">请选择目标节点创建双向关系 · <button type="button" onClick={() => setConnectFrom(null)}>取消</button></div>
        )}
        <div
          className="canvas-world"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
        >
          <svg className="canvas-edges" width="1" height="1">
            {visibleEdges.map((edge) => {
              const a = doc.nodes.find((n) => n.id === edge.from)
              const b = doc.nodes.find((n) => n.id === edge.to)
              if (!a || !b) return null
              const geo = smartCanvasEdgePath(a, b)
              const edgeLabel = `${a.title} 到 ${b.title}：${edge.label || edge.type || '未命名关系'}`
              const typeClass = edge.portal ? ' is-portal' : edge.type === 'reference' ? ' is-reference' : edge.type === 'prerequisite' ? ' is-prerequisite' : ' is-related'
              return (
                <g key={edge.id} className={activeEdgeId === edge.id ? 'is-active' : ''}>
                  <path
                    d={geo.path}
                    className="canvas-edge-hit"
                    role="button"
                    tabIndex={0}
                    aria-label={`关系：${edgeLabel}`}
                    aria-describedby="canvas-keyboard-help"
                    onPointerDown={(event) => { event.stopPropagation(); setActiveEdgeId(edge.id); setActiveId(null) }}
                    onFocus={() => { setActiveId(null); setActiveEdgeId(edge.id) }}
                    onKeyDown={(event) => onEdgeKeyDown(event, edge)}
                  />
                  <path d={geo.path} className={`canvas-edge${typeClass}${edge.auto ? ' is-auto' : ''}`} aria-hidden="true" />
                  {(edge.label || activeEdgeId === edge.id) && <text x={geo.mx} y={geo.my - 7} textAnchor="middle" className="canvas-edge-label" aria-hidden="true">{edge.label || '未命名关系'}</text>}
                </g>
              )
            })}
          </svg>
          {visibleNodes.map((node) => (
            <article
              key={node.id}
              className={`canvas-node tone-${node.tone || 'neutral'}${node.kind === 'portal' ? ' is-portal' : ''}${activeId === node.id ? ' is-active' : ''}`}
              style={{ left: node.x, top: node.y, width: node.w || NODE_W }}
              role="group"
              tabIndex={0}
              aria-label={`节点：${node.id} · ${node.kind === 'portal' ? '传送门' : node.kind === 'card' ? '闪卡' : node.kind === 'note' ? '笔记' : '文字'}「${node.title}」`}
              aria-describedby="canvas-keyboard-help"
              onPointerDown={(e) => startNodeDrag(e, node)}
              onFocus={() => focusNode(node)}
              onDoubleClick={() => openNode(node)}
              onContextMenu={(event) => openCanvasMenu(event, node)}
              onKeyDown={(event) => onNodeKeyDown(event, node)}
              onMouseDown={() => setActiveId(node.id)}
            >
              <div className="canvas-node-head">
                <span className="canvas-node-kind ui-mono">{node.kind === 'portal' ? 'PORTAL' : node.kind === 'card' ? 'CARD' : node.kind === 'note' ? 'NOTE' : 'TEXT'}</span>
                <div className="canvas-node-tools">
                  <button
                    type="button"
                    className="canvas-node-btn"
                    aria-label={node.kind === 'portal' ? '进入目标房间' : '打开'}
                    onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation?.()}
                    onClick={(e) => { e.stopPropagation(); openNode(node) }}
                  ><MousePointer2 size={11} /></button>
                  <button
                    type="button"
                    className="canvas-node-btn"
                    aria-label="移除"
                    onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation?.()}
                    onClick={(e) => { e.stopPropagation(); removeNode(node.id) }}
                  ><X size={11} /></button>
                </div>
              </div>
              <div className="canvas-node-title">{node.title}</div>
              {node.body ? (
                node.kind === 'markdown'
                  ? <div className="canvas-node-body is-md"><Markdown text={node.body.slice(0, 2400)} /></div>
                  : <div className="canvas-node-body">{node.body.slice(0, 140)}</div>
              ) : null}
              <div className="canvas-node-foot ui-mono">{node.kind === 'portal' ? `→ ${doc.rooms.find((room) => room.id === node.targetRoomId)?.name || '未分组总览'} · 双击进入` : folderOf(node)}</div>
            </article>
          ))}
          <div className="canvas-keyboard-help" id="canvas-keyboard-help" role="note">键盘：Tab 聚焦节点或关系，方向键移动节点，Shift 微调，Enter 或空格打开，Delete 删除选中关系。</div>
        </div>

        {!palaceOpen && (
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
        )}

        <div className="canvas-stagger" onPointerDown={(e) => e.stopPropagation()}>
          <StaggeredMenu
            label="画布操作"
            items={[
              { id: 'add', label: '添加节点', icon: <Plus size={14} />, onClick: () => { setQuery(''); setAddOpen(true) } },
              { id: 'md', label: '插入 Markdown 卡片', icon: <FileText size={14} />, onClick: openMdInsert },
              { id: 'pdf', label: '导入 PDF 文件', icon: <Upload size={14} />, onClick: () => pdfInputRef.current?.click(), disabled: fileBusy },
              { id: 'doc', label: '导入 Word / Markdown', icon: <Upload size={14} />, onClick: () => docInputRef.current?.click(), disabled: fileBusy },
              { id: 'portal', label: '创建传送门', icon: <DoorOpen size={14} />, onClick: openPortalDialog, disabled: !doc.rooms.some((room) => room.id !== doc.activeRoomId) },
              { id: 'palace', label: palaceOpen ? '收起宫殿图' : '打开宫殿图', icon: <MapIcon size={14} />, onClick: () => setPalaceOpen((open) => !open) },
              { id: 'import', label: '导入全部笔记', icon: <StickyNote size={14} />, onClick: importAllNotes },
              { id: 'ai-tidy', label: aiBusy ? 'AI 整理中…' : 'AI 整理', icon: <Sparkles size={14} />, onClick: aiOrganize, disabled: aiBusy },
              { id: 'intelligence', label: '智能连线', icon: <Network size={14} />, onClick: openIntelligence },
              { id: 'arrange', label: '自动排列', icon: <Wand2 size={14} />, onClick: arrange },
              { id: 'fit', label: '适应画布', icon: <Maximize2 size={14} />, onClick: fit, hint: `${Math.round(view.zoom * 100)}%` },
              { id: 'zoom-in', label: '放大', icon: <ZoomIn size={14} />, onClick: () => zoomBy(1.2) },
              { id: 'zoom-out', label: '缩小', icon: <ZoomOut size={14} />, onClick: () => zoomBy(1 / 1.2) },
              { id: 'layers', label: layersOpen ? '收起图层' : '展开图层', icon: <Layers size={14} />, onClick: () => setLayersOpen((v) => !v) },
              { separator: true },
              { id: 'export-md', label: '导出 Markdown', icon: <Download size={14} />, onClick: () => exportCanvas('md') },
              { id: 'export-doc', label: '导出 Word (.docx)', icon: <Download size={14} />, onClick: () => exportCanvas('doc') },
              { id: 'export-pdf', label: '导出 PDF', icon: <Download size={14} />, onClick: () => exportCanvas('pdf') },
              { id: 'clear', label: '清空画布', icon: <Trash2 size={14} />, danger: true, disabled: !doc.nodes.length && !doc.rooms.length, onClick: () => setClearOpen(true) },
            ]}
          />
        </div>

        <div className="canvas-dock-wrap" onPointerDown={(e) => e.stopPropagation()}>
          <Dock
            items={[
              { id: 'add', label: '添加节点', icon: <Plus size={18} />, onClick: () => { setQuery(''); setAddOpen(true) } },
              { id: 'md', label: 'Markdown', icon: <FileText size={18} />, onClick: openMdInsert },
              { id: 'portal', label: '创建传送门', icon: <DoorOpen size={18} />, onClick: openPortalDialog, disabled: !doc.rooms.some((room) => room.id !== doc.activeRoomId) },
              { id: 'import', label: '导入全部笔记', icon: <StickyNote size={18} />, onClick: importAllNotes },
              { separator: true },
              { id: 'zoom-in', label: '放大', icon: <ZoomIn size={18} />, onClick: () => zoomBy(1.2) },
              { id: 'zoom-out', label: '缩小', icon: <ZoomOut size={18} />, onClick: () => zoomBy(1 / 1.2) },
              { id: 'fit', label: '适应画布', icon: <Maximize2 size={18} />, onClick: fit },
              { separator: true },
              { id: 'ai-tidy', label: aiBusy ? '整理中' : 'AI 整理', icon: <Sparkles size={18} />, onClick: aiOrganize, disabled: aiBusy },
              { id: 'arrange', label: '自动排列', icon: <Wand2 size={18} />, onClick: arrange },
              { id: 'clear', label: '清空画布', icon: <Trash2 size={18} />, danger: true, disabled: !doc.nodes.length && !doc.rooms.length, onClick: () => setClearOpen(true) },
            ]}
          />
        </div>

        <div className="canvas-zoom ui-mono">{Math.round(view.zoom * 100)}%</div>

        {activeNode && (
          <div className="canvas-inspector" aria-label="节点检查器" role="region" onPointerDown={(e) => e.stopPropagation()}>
            <div className="canvas-inspector-head">
              <span className="ui-mono">{activeNode.kind === 'portal' ? '传送门' : activeNode.kind === 'card' ? '闪卡' : activeNode.kind === 'text' ? '文字' : '笔记'}</span>
              <button type="button" className="canvas-node-btn" onClick={() => setActiveId(null)} aria-label="关闭"><X size={12} /></button>
            </div>
            <div className="canvas-inspector-title">{activeNode.title}</div>
            {activeNode.body && <p className="canvas-inspector-body">{activeNode.body.slice(0, 260)}</p>}
            {activeNode.kind === 'portal' ? (
              <div className="canvas-portal-inspector">
                <span>来源：{doc.rooms.find((room) => room.id === activeNode.roomId)?.name || '未分组总览'}</span>
                <span>目标：{doc.rooms.find((room) => room.id === activeNode.targetRoomId)?.name || '未分组总览'}</span>
                <p>这是显式导航节点，不是关系推断或空间记忆。</p>
              </div>
            ) : (
              <label className="canvas-room-membership">
                <span>所在房间</span>
                <select className="ui-input" aria-label="节点所在房间" value={activeNode.roomId || ''} onChange={(event) => moveNodeRoom(event.target.value)}>
                  <option value="">未分组总览</option>
                  {doc.rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
                </select>
                <small>移动只改变成员归属，不删除节点或其他房间。</small>
              </label>
            )}
            {activeNode.kind === 'text' && (
              <div className="canvas-inspector-form">
                <input className="ui-input" value={activeNode.title} onChange={(event) => apply({ ...docRef.current, nodes: docRef.current.nodes.map((node) => node.id === activeNode.id ? { ...node, title: event.target.value.slice(0, 160) } : node) }, { delay: 800 })} />
                <textarea className="ui-input" rows={6} value={activeNode.body} onChange={(event) => apply({ ...docRef.current, nodes: docRef.current.nodes.map((node) => node.id === activeNode.id ? { ...node, body: event.target.value } : node) }, { delay: 800 })} />
              </div>
            )}
            <div className="canvas-inspector-actions">
              <Btn size="sm" variant="primary" onClick={() => openNode(activeNode)}>{activeNode.kind === 'portal' ? '进入房间' : activeNode.kind === 'text' ? '聚焦' : '打开'}</Btn>
              {activeNode.kind === 'markdown' && <Btn size="sm" variant="ghost" onClick={() => setMdPreview(activeNode)} icon={<FileText size={11} />}>预览渲染</Btn>}
              {activeNode.kind !== 'portal' && <Btn size="sm" variant="ghost" onClick={() => { setConnectFrom(activeNode.id); setActiveId(null) }} icon={<Link2 size={11} />}>连线</Btn>}
              {activeNode.kind !== 'portal' && <Btn size="sm" variant="ghost" onClick={openPortalDialog} icon={<DoorOpen size={11} />}>传送门</Btn>}
              <Btn size="sm" variant="ghost" onClick={() => exportCanvas('md', activeNode)}>MD</Btn>
              <Btn size="sm" variant="ghost" onClick={() => exportCanvas('doc', activeNode)}>DOCX</Btn>
              <Btn size="sm" variant="ghost" onClick={() => exportCanvas('pdf', activeNode)}>PDF</Btn>
              <Btn size="sm" variant="ghost" onClick={() => removeNode(activeNode.id)} icon={<Trash2 size={11} />}>移除</Btn>
            </div>
          </div>
        )}

        {activeEdge && (
          <div className="canvas-inspector" aria-label="关系检查器" role="region" onPointerDown={(event) => event.stopPropagation()}>
            <div className="canvas-inspector-head">
              <span className="ui-mono">关系</span>
              <button type="button" className="canvas-node-btn" onClick={() => setActiveEdgeId(null)} aria-label="关闭"><X size={12} /></button>
            </div>
            <div className="canvas-inspector-form">
              <input className="ui-input" aria-label="关系标签" value={activeEdge.label} onChange={(event) => updateEdge({ label: event.target.value.slice(0, 120), manual: true })} placeholder="例如：支持、矛盾、前提" />
              <textarea className="ui-input" aria-label="关系注解" rows={4} value={activeEdge.note} onChange={(event) => updateEdge({ note: event.target.value.slice(0, 2000), manual: true })} placeholder="记录证据、页码或判断理由…" />
              {activeEdge.reason && <p className="canvas-edge-reason">{activeEdge.reason}</p>}
              {Array.isArray(activeEdge.provenance) && activeEdge.provenance.length > 0 && (
                <div className="canvas-edge-evidence">
                  <span className="ui-mono">建议证据 · 原文摘录</span>
                  {activeEdge.provenance.map((item, index) => (
                    <figure key={`${item.nodeId}_${item.start}_${index}`}>
                      <blockquote>{item.snippet}</blockquote>
                      <figcaption>《{item.nodeTitle}》 · {item.source}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              <label className="canvas-check"><input type="checkbox" checked={activeEdge.bidirectional} onChange={(event) => updateEdge({ bidirectional: event.target.checked, manual: true })} /> 双向关系</label>
            </div>
            <div className="canvas-inspector-actions"><Btn size="sm" variant="ghost" onClick={removeEdge} icon={<Trash2 size={11} />}>删除关系</Btn></div>
          </div>
        )}

        {!roomNodes.length && (
          <div className="canvas-empty" onPointerDown={(e) => e.stopPropagation()}>
            <EmptyState
              icon={<Frame size={22} />}
              title={activeRoom ? `「${activeRoom.name}」还是空的` : '把笔记铺成房间与宫殿'}
              desc="创建命名房间，加入笔记或文字；用成对传送门显式往返。拖动、缩放和双链整理保持不变。"
              actions={(
                <>
                  <Btn variant="primary" onClick={importAllNotes} icon={<StickyNote size={13} />}>导入全部笔记</Btn>
                  <Btn variant="ghost" onClick={() => { setRoomName(''); setRoomOpen(true) }} icon={<Plus size={13} />}>新建房间</Btn>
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
              <button type="button" className={`canvas-add-tab${addTab === 'text' ? ' is-on' : ''}`} onClick={() => setAddTab('text')}><Type size={12} /> 文字</button>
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
            {addTab === 'text' && (
              <div className="canvas-text-form">
                <input className="ui-input" value={textDraft.title} onChange={(event) => setTextDraft((draft) => ({ ...draft, title: event.target.value }))} placeholder="节点标题" />
                <textarea className="ui-input" rows={8} value={textDraft.body} onChange={(event) => setTextDraft((draft) => ({ ...draft, body: event.target.value }))} placeholder="记录想法、问题或证据…" />
                <Btn variant="primary" onClick={addText} disabled={!textDraft.title.trim() && !textDraft.body.trim()}>添加文字节点</Btn>
              </div>
            )}
            {((addTab === 'notes' && !filteredNotes.length) || (addTab === 'cards' && !filteredCards.length)) && (
              <div className="canvas-add-empty">没有匹配的内容。</div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={roomOpen}
        onClose={() => setRoomOpen(false)}
        title="创建命名房间"
        subtitle="每个房间最多 120 个节点，并保存独立平移与缩放视图。房间不会自动删除。"
        width={480}
        footer={(
          <>
            <Btn variant="ghost" onClick={() => setRoomOpen(false)}>取消</Btn>
            <Btn variant="primary" disabled={!roomName.trim()} onClick={addRoom}>创建并进入</Btn>
          </>
        )}
      >
        <label className="canvas-room-form">
          <span>房间名称</span>
          <input className="ui-input" value={roomName} maxLength={60} onChange={(event) => setRoomName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && roomName.trim()) addRoom() }} placeholder="例如：实验室、田野、待验证" autoFocus />
          <small>创建空房间后，可在节点检查器中设置成员；旧画布仍保留为未分组总览。</small>
        </label>
      </Modal>

      <Modal
        open={portalOpen}
        onClose={() => setPortalOpen(false)}
        title="创建往返传送门"
        subtitle="在来源房间放置入口，并在目标房间放置返回入口；只切换房间，不移动来源节点。"
        width={520}
        footer={(
          <>
            <Btn variant="ghost" onClick={() => setPortalOpen(false)}>取消</Btn>
            <Btn variant="primary" disabled={!portalTarget} onClick={addPortal}>创建传送门配对</Btn>
          </>
        )}
      >
        <div className="canvas-portal-form">
          <label><span>来源房间</span><div className="ui-input">{activeRoom?.name || '未分组总览'}</div></label>
          <label><span>目标房间</span><select className="ui-input" aria-label="传送门目标房间" value={portalTarget} onChange={(event) => setPortalTarget(event.target.value)}>{doc.rooms.filter((room) => room.id !== doc.activeRoomId).map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}</select></label>
          <label><span>入口名称（可选）</span><input className="ui-input" value={portalLabel} maxLength={60} onChange={(event) => setPortalLabel(event.target.value)} placeholder="默认：前往目标房间" /></label>
          <p>传送门是用户创建的显式导航，不是 AI 空间记忆。返回入口会恢复来源房间已保存的视图。</p>
        </div>
      </Modal>

      <Modal
        open={intelligenceOpen}
        onClose={closeIntelligence}
        title="智能连线建议"
        subtitle="逐条核对原文证据，再决定是否创建关系。"
        width={780}
        footer={(
          <>
            <Btn variant="ghost" onClick={closeIntelligence}>关闭</Btn>
            <Btn variant="primary" disabled={!selectedProposalList.length} onClick={() => confirmProposals(selectedProposalList)}>
              确认选中{selectedProposalList.length ? `（${selectedProposalList.length}）` : ''}
            </Btn>
          </>
        )}
      >
        <div className="canvas-intelligence">
          <div className="canvas-intelligence-disclaimer">
            <Network size={15} />
            <p>仅按正文中的显式 <code>[[双链]]</code> 或共享实义词匹配，不调用 AI，也不做语义验证。评分只表示文本匹配强度；已有关系、自环和通用词匹配已排除。建议本身不会改动画布。</p>
          </div>
          {proposals.length > 0 && (
            <div className="canvas-intelligence-toolbar">
              <span>{proposals.length} 条候选 · 已选 {selectedProposalList.length} 条</span>
              <div>
                <Btn size="sm" variant="ghost" onClick={() => setSelectedProposals(new Set(proposals.map((proposal) => proposal.id)))}>全选</Btn>
                <Btn size="sm" variant="ghost" disabled={!selectedProposalList.length} onClick={() => setSelectedProposals(new Set())}>清空选择</Btn>
              </div>
            </div>
          )}
          {proposals.length > 0 ? (
            <div className="canvas-intelligence-list">
              {proposals.map((proposal) => {
                const from = doc.nodes.find((node) => node.id === proposal.from)
                const to = doc.nodes.find((node) => node.id === proposal.to)
                return (
                  <article key={proposal.id} className={`canvas-intelligence-item${selectedProposals.has(proposal.id) ? ' is-selected' : ''}`}>
                    <div className="canvas-intelligence-item-head">
                      <label className="canvas-intelligence-select">
                        <input
                          type="checkbox"
                          checked={selectedProposals.has(proposal.id)}
                          onChange={() => toggleProposal(proposal.id)}
                          aria-label={`选择 ${from?.title || proposal.from} 与 ${to?.title || proposal.to} 的建议`}
                        />
                        选择
                      </label>
                      <div className="canvas-intelligence-route">
                        <strong>{from?.title || proposal.from}</strong>
                        <span aria-hidden="true">↔</span>
                        <strong>{to?.title || proposal.to}</strong>
                      </div>
                      <span className="canvas-intelligence-kind ui-mono">{proposal.kind === 'wikilink' ? '显式双链' : '共享实义词'}</span>
                      <span className="canvas-intelligence-score ui-mono" title={`确定性文本评分 ${proposal.score}/100`}>{Math.round(proposal.confidence * 100)}% 文本匹配</span>
                    </div>
                    <p className="canvas-intelligence-reason">{proposal.reason}</p>
                    {proposal.sharedTerms.length > 0 && (
                      <div className="canvas-intelligence-terms" aria-label="共享实义词">
                        {proposal.sharedTerms.map((term) => <span key={term}>{term}</span>)}
                      </div>
                    )}
                    <div className="canvas-intelligence-provenance" aria-label="原文证据">
                      {proposal.provenance.map((item, index) => (
                        <figure key={`${item.nodeId}_${item.start}_${index}`}>
                          <blockquote>{item.snippet}</blockquote>
                          <figcaption>
                            <strong>《{item.nodeTitle}》</strong>
                            <span>{item.source} · {item.field === 'wikilink' ? '正文双链' : `正文实义词「${item.term}」`}</span>
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                    <div className="canvas-intelligence-item-actions">
                      <Btn size="sm" variant="primary" onClick={() => confirmProposals([proposal])}>确认这条</Btn>
                      <Btn size="sm" variant="ghost" onClick={() => rejectProposal(proposal.id)}>忽略</Btn>
                    </div>
                  </article>
                )
              })}
            </div>
          ) : (
            <EmptyState
              icon={<Network size={22} />}
              title="暂无可确认的连线建议"
              desc="至少需要两个含正文的节点，并有明确双链或共享实义词。无关文本、仅标题相同和通用词不会生成建议。"
            />
          )}
        </div>
      </Modal>

      <Modal
        open={mdOpen}
        onClose={() => setMdOpen(false)}
        title="插入 Markdown 卡片"
        subtitle="正文按 Markdown 渲染：标题 / 列表 / 表格 / 图片都可以直接显示。"
        width={640}
        footer={(
          <>
            <Btn variant="ghost" onClick={() => setMdOpen(false)}>取消</Btn>
            <Btn variant="primary" disabled={!mdDraft.title.trim() && !mdDraft.body.trim()} onClick={commitMdInsert}>插入卡片</Btn>
          </>
        )}
      >
        <div className="canvas-md">
          <div className="canvas-add-tabs">
            <button type="button" className={`canvas-add-tab${mdTab === 'write' ? ' is-on' : ''}`} onClick={() => setMdTab('write')}><FileText size={12} /> 新建</button>
            <button type="button" className={`canvas-add-tab${mdTab === 'notes' ? ' is-on' : ''}`} onClick={() => setMdTab('notes')}><StickyNote size={12} /> 从笔记选择</button>
          </div>
          {mdTab === 'write' ? (
            <div className="canvas-md-write">
              <input className="ui-input" value={mdDraft.title} onChange={(event) => setMdDraft((draft) => ({ ...draft, title: event.target.value }))} placeholder="卡片标题（可选）" autoFocus />
              <textarea className="ui-input" rows={12} value={mdDraft.body} onChange={(event) => setMdDraft((draft) => ({ ...draft, body: event.target.value }))} placeholder={'写 Markdown，例如：\n# 标题\n\n- 列表项\n- 列表项\n\n| 列A | 列B |\n| --- | --- |\n| 1 | 2 |\n\n![图片说明](https://…)'} />
              <p className="canvas-md-hint">标题分级、列表、表格与图片都会在卡片上和预览里渲染；回车前先按 ⌘Z 可撤销。</p>
            </div>
          ) : (
            <div className="canvas-add-list canvas-md-list">
              {filteredNotes.length ? filteredNotes.map((note) => (
                <button key={note.path} type="button" className="canvas-add-row" onClick={() => pickAndInsertMarkdown(note)}>
                  <span className="canvas-add-title">{noteTitle(note)}</span>
                  <span className="canvas-add-sub ui-mono">{note.folder || '根目录'}</span>
                  <FileText size={13} />
                </button>
              )) : <div className="canvas-add-empty">先在上方搜索，或到笔记库里写一篇笔记。</div>}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(mdPreview)}
        onClose={() => setMdPreview(null)}
        title={mdPreview?.title || 'Markdown 预览'}
        subtitle="完整渲染 · 双击卡片 / 「预览渲染」打开"
        width={860}
      >
        <div className="canvas-md-preview" onPointerDown={(event) => event.stopPropagation()}>
          {mdPreview ? <Markdown text={mdPreview.body || ''} /> : null}
        </div>
        <div className="canvas-md-preview-actions">
          <Btn size="sm" variant="ghost" onClick={() => exportCanvas('md', mdPreview)}>导出此卡片 MD</Btn>
          <Btn size="sm" variant="ghost" onClick={() => exportCanvas('doc', mdPreview)}>DOCX</Btn>
          <Btn size="sm" variant="ghost" onClick={() => exportCanvas('pdf', mdPreview)}>PDF</Btn>
          {mdPreview && <Btn size="sm" variant="danger" onClick={() => { removeNode(mdPreview.id); setMdPreview(null) }} icon={<Trash2 size={11} />}>移除卡片</Btn>}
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
        <div className="ui-muted">此操作会明确删除画布上的 {doc.nodes.length} 个节点、{doc.rooms.length} 个房间和全部传送门。笔记和闪卡本身不会被删除；清空后无法在画布内撤销。</div>
      </Modal>

      {ctxMenu ? (
        <div
          className="canvas-context-menu"
          role="menu"
          aria-label={ctxNode ? `${ctxNode.title} 的节点菜单` : '画布菜单'}
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="canvas-context-title">{ctxNode ? ctxNode.title : '画布'}</div>
          {ctxNode ? (
            <>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); openNode(ctxNode) }}><MousePointer2 size={12} /><span>打开</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); setRenameTarget(ctxNode); setRenameDraft(ctxNode.title) }}><Type size={12} /><span>重命名</span></button>
              <button type="button" role="menuitem" onClick={() => copyCanvasRef(ctxNode)}><Link2 size={12} /><span>复制链接</span></button>
              <button type="button" role="menuitem" onClick={() => askAIAboutCanvas(ctxNode)}><MessageSquare size={12} /><span>问 AI</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); exportCanvas('md', ctxNode) }}><Download size={12} /><span>导出 Markdown</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); setConnectFrom(ctxNode.id); setActiveId(null) }}><Network size={12} /><span>从此节点连线</span></button>
              {ctxNode.kind === 'markdown' ? <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); setMdPreview(ctxNode) }}><FileText size={12} /><span>预览渲染</span></button> : null}
              <div className="canvas-context-sep" />
              <button type="button" role="menuitem" className="is-danger" onClick={() => { setCtxMenu(null); removeNode(ctxNode.id) }}><Trash2 size={12} /><span>移除节点</span></button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); setQuery(''); setAddTab('notes'); setAddOpen(true) }}><StickyNote size={12} /><span>添加笔记节点</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); setAddTab('text'); setAddOpen(true) }}><Type size={12} /><span>添加文字节点</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); openMdInsert() }}><FileText size={12} /><span>新建 Markdown 卡片</span></button>
              <div className="canvas-context-sep" />
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); openIntelligence() }}><Network size={12} /><span>智能连线建议</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); aiOrganize() }}><Sparkles size={12} /><span>AI 整理画布</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); arrange() }}><Wand2 size={12} /><span>自动排列</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); fit() }}><Maximize2 size={12} /><span>适配视图</span></button>
              <button type="button" role="menuitem" onClick={() => { setCtxMenu(null); setRoomName(''); setRoomOpen(true) }}><Plus size={12} /><span>新建房间</span></button>
            </>
          )}
        </div>
      ) : null}

      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名画布节点"
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setRenameTarget(null)}>取消</Btn>
            <Btn size="sm" variant="primary" onClick={commitCanvasRename} disabled={!renameDraft.trim()}>保存</Btn>
          </>
        )}
      >
        <div className="ui-field">
          <span className="ui-field-label">节点标题</span>
          <input className="ui-input" value={renameDraft} maxLength={160} onChange={(event) => setRenameDraft(event.target.value)} autoFocus />
        </div>
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}