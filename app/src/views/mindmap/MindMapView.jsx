import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  ChevronDown, ChevronLeft, Columns2, Download, Eye, FileCode2, FilePlus2, FolderTree, HelpCircle,
  LayoutTemplate, Link2, ListTree, Maximize2, Menu, MessageSquare, Minimize2, Network, Palette, PenTool, Pencil, Plus,
  Redo2, RefreshCw, Search, Sparkles, Trash2, Undo2, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import { useSession } from '../../lib/session-context.jsx'
import { getJson } from '../../lib/api.js'
import { ownerScopedKey } from '../../lib/owner-scope.js'
import { createSaveQueue } from '../../lib/save-queue.js'
import { mindmapToXmind, parseXmindFile } from '../../lib/xmind.js'
import { Btn, EmptyState, IconBtn, Kbd, Spinner, Tag } from '../../components/ui/ui.jsx'
import Modal from '../../components/ui/Modal.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import '../../styles/mindmap.css'
import './mindmap-ui.css'
import { useToast } from '../shared.js'
import {
  buildMindTree, collapseMindTree, estimateMindNodeBox, importMindmapFromFreemind,
  importMindmapFromMarkdown, importMindmapFromMermaid, layoutMindMap, mindmapCrossLabelPoint,
  mindmapCrossPath, mindmapEdgePath, mindmapToFreemind, mindmapToMarkdown, mindmapToMermaid,
  mindmapToOpml, mindmapToSvg, numberMindTree, parseOutlinePaste, uniqueId, wrapMindTitle,
} from '../../lib/mindmap.js'
import OutlineView from './OutlineView.jsx'
import ExcalidrawCanvas from './ExcalidrawCanvas.jsx'
import MermaidStudio from './MermaidStudio.jsx'
import { Portal, PortalMenu } from './portal.jsx'
import { MINDMAP_TEMPLATES, buildBlankDoc, buildTemplateDoc } from './mindmap-templates.js'
import {
  addDocument, crossLinkDocs, deleteDocument, docDisplayName, flushMindmapQueue, loadDocBody, loadLibrary,
  newDocId, pullFromCloud, renameDocument, rootIdOf, saveDocBody, saveLibrary, setSplit, subscribeMindmapSync, touchDocument,
} from './doc-library.js'
import SplitView from './SplitView.jsx'

const STORAGE_BASE = 'coisle.mindmap.v1'
const MODES = [
  { id: 'logic', label: '逻辑图（向右）' },
  { id: 'balanced', label: '思维导图' },
  { id: 'tree', label: '组织结构（向下）' },
  { id: 'org', label: '组织架构' },
  { id: 'radial', label: '放射图' },
  { id: 'left', label: '左向图' },
  { id: 'timeline', label: '时间线' },
  { id: 'fishbone', label: '鱼骨图' },
]
const WORKSPACES = [
  { id: 'outline', label: '大纲', icon: ListTree },
  { id: 'map', label: '脑图', icon: Network },
  { id: 'free', label: '画布', icon: PenTool },
  { id: 'mermaid', label: 'Mermaid', icon: FileCode2 },
  { id: 'split', label: '分屏', icon: Columns2 },
]
const MAP_THEMES = [
  { id: 'clean', label: '纯净', desc: '白底细边框、克制的分支色' },
  { id: 'academic', label: '学术', desc: '纸墨衬线、层级编号与引用标注' },
  { id: 'warm', label: '暖色', desc: '奶咖底、陶土色分支，长时间阅读不刺眼' },
]
const TEMPLATE_BLANK = { id: 'blank', name: '空白导图', tag: '从中心主题开始', desc: '只有一个中心主题，适合从零开始。', accent: null, blank: true }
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

function buildSampleDoc() {
  const rootId = uniqueId('sample_root')
  const nodes = [{
    id: rootId,
    kind: 'text',
    title: '我的学习地图',
    body: '把目标、方法和节奏放进一张图，随时回来调整。',
    x: 0, y: 0, w: 240, tone: 'neutral', roomId: null, color: '', free: false,
  }]
  const edges = []
  const add = (from, title, body = '') => {
    const id = uniqueId('sample')
    nodes.push({ id, kind: 'text', title, body, x: 0, y: 0, w: 208, tone: 'neutral', roomId: null, color: '', free: false })
    edges.push({ id: uniqueId('sample_edge'), from, to: id, type: 'contains', bidirectional: false })
    return id
  }
  const method = add(rootId, '学习方法', '先输出，再补输入')
  add(method, '费曼输出', '用自己的话讲给别人听')
  add(method, '间隔重复', '第 1、3、7、14 天回看')
  const knowledge = add(rootId, '知识管理', '让笔记能被再次找到')
  add(knowledge, '笔记闭环', '摘要、标签、关联三个动作')
  add(knowledge, '每周回顾', '合并重复，删除过期')
  const rhythm = add(rootId, '复习节奏', '小步快跑，留出复盘')
  add(rhythm, '每日 20 分钟', '一次只推进一个主题')
  add(rhythm, '周末复盘', '把本周导图连成一张网')
  return { ...emptyCanvasDoc(), nodes, edges, rootId }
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

// 图片嵌入：光栅图先压到 1400px / JPEG 0.82，避免把几 MB 的原图塞进导图文档。
// SVG / GIF 保留原文件，避免动图或矢量被画布栅格化。
function readImageFile(file, maxSide = 1400) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => {
      const raw = String(reader.result || '')
      if (!file.type.startsWith('image/') || file.type === 'image/svg+xml' || file.type === 'image/gif') {
        resolve(raw)
        return
      }
      const image = new Image()
      image.onerror = () => resolve(raw)
      image.onload = () => {
        try {
          const scale = Math.min(1, maxSide / Math.max(image.width || 1, image.height || 1))
          const canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round((image.width || 1) * scale))
          canvas.height = Math.max(1, Math.round((image.height || 1) * scale))
          const context = canvas.getContext('2d')
          context.drawImage(image, 0, 0, canvas.width, canvas.height)
          resolve(canvas.toDataURL('image/jpeg', 0.82))
        } catch {
          resolve(raw)
        }
      }
      image.src = raw
    }
    reader.readAsDataURL(file)
  })
}

const readTextFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('读取文稿失败'))
  reader.onload = () => resolve(String(reader.result || ''))
  reader.readAsText(file)
})

// 专注模式：保留根到目标节点的链路，并完整保留目标节点以下的子树。
function restrictTreeToBranch(tree, targetId) {
  if (!tree?.root || !targetId) return tree
  const walk = (node) => {
    if (node.id === targetId) return node
    const children = node.children.map(walk).filter(Boolean)
    return children.length ? { ...node, children } : null
  }
  const root = walk(tree.root)
  return root ? { ...tree, root } : tree
}

function ancestorIds(root, targetId, trail = []) {
  if (!root) return null
  if (root.id === targetId) return trail
  const next = [...trail, root.id]
  for (const child of root.children) {
    const found = ancestorIds(child, targetId, next)
    if (found) return found
  }
  return null
}

function findTreeNode(root, targetId) {
  if (!root) return null
  if (root.id === targetId) return root
  for (const child of root.children) {
    const found = findTreeNode(child, targetId)
    if (found) return found
  }
  return null
}

const HELP_SECTIONS = [
  {
    title: '编辑',
    items: [
      ['Tab', '为选中节点添加子级（大纲中为降级）'],
      ['Shift + Tab', '升级为父级的同级'],
      ['Enter', '编辑选中节点；编辑中再按 Enter 提交并新建同级'],
      ['双击 / F2', '在节点上直接编辑'],
      ['Space', '折叠 / 展开选中节点'],
      ['Delete', '删除选中节点及其分支'],
      ['⌘Z / Ctrl+Z', '撤销'],
      ['⇧⌘Z / Ctrl+Y', '重做'],
    ],
  },
  {
    title: '大纲（幕布式）',
    items: [
      ['Tab / ⇧Tab', '降级 / 升级，画布实时同步'],
      ['Enter', '提交并新建同级'],
      ['空行 Backspace', '删除这一行，光标回到上一行'],
      ['↑ / ↓', '在当前行之间移动并继续编辑'],
      ['直接输入', '选中行后直接打字即可编辑'],
      ['拖拽', '上/下边缘排序，中间成为子级'],
    ],
  },
  {
    title: '键盘导航',
    items: [
      ['↑ / ↓', '在同级间移动，越界时跳到相邻分支'],
      ['← / →', '在父级与子级之间移动'],
      ['Esc', '关闭菜单 / 取消选中'],
      ['/', '聚焦搜索框'],
      ['F', '适配视图'],
      ['?', '打开本帮助'],
    ],
  },
  {
    title: '鼠标与触控',
    items: [
      ['滚轮', '以鼠标位置为中心缩放'],
      ['拖拽空白', '平移画布'],
      ['拖拽节点', '拖到节点中央成为子级，拖到上下边缘调整顺序'],
      ['拖到空白', '创建浮动主题'],
      ['右键节点 / 画布', '打开上下文菜单'],
      ['点击缩放百分比', '恢复 100%'],
    ],
  },
  {
    title: '自由画布',
    items: [
      ['V / R / O / D / A', '选择 / 矩形 / 圆 / 菱形 / 箭头'],
      ['T / 双击', '文本；双击图形或文字直接编辑'],
      ['Shift + 点击', '多选；空白拖拽框选'],
      ['⌘/Ctrl + C / V', '复制粘贴；⌘/Ctrl + Z 撤销'],
      ['Delete', '删除选中的图形或箭头'],
      ['Space + 拖拽 / 滚轮', '平移 / 缩放画布'],
      ['载入导图 / 同步回导图', '与脑图节点双向同步；离开画布时自动同步'],
    ],
  },
  {
    title: 'Mermaid 与模板',
    items: [
      ['Mermaid 工作台', '左侧源码、右侧实时渲染'],
      ['从导图填入', '把当前导图导出为 Mermaid 源码'],
      ['导入为新分支', '把源码解析成树，挂到当前导图'],
      ['模板库', '学术论文 / 读书笔记 / 课程复习 / 项目 / SWOT 等'],
      ['学术风', '衬线字体、低饱和分支色、层级编号与引用标注'],
      ['撤销', '套用模板后可一键退回原导图'],
    ],
  },
]

export default function MindMapView({ onNavigate, payload }) {
  const { canvas, notes, saveCanvas, status } = useApp()
  const { session: activeSession, artifact: addSessionArtifact } = useSession()
  const [toast, showToast] = useToast()
  const stored = useMemo(readStored, [])
  // 文档库在第一次渲染时读一次：优先打开上次的文档；老的单一导图先不抢，等服务端 canvas 到了再登记。
  const bootRef = useRef(null)
  if (!bootRef.current) {
    const library = loadLibrary()
    const active = library.docs.find((item) => item.id === library.activeId) || library.docs[0] || null
    bootRef.current = {
      library: active ? { ...library, activeId: active.id } : library,
      activeId: active?.id || '',
      body: active ? loadDocBody(active.id) : null,
      rootId: active?.rootId || String(stored.rootId || ''),
    }
  }
  const boot = bootRef.current
  // 云同步状态：本地缓存即时可用，云端才是事实源；离线时排队补传，绝不显示「已同步」骗人。
  const [cloudSync, setCloudSync] = useState({ status: 'idle', queued: 0, lastError: '', lastSyncedAt: '' })
  useEffect(() => {
    const unsubscribe = subscribeMindmapSync(setCloudSync)
    let cancelled = false
    pullFromCloud().then((result) => {
      if (cancelled) return
      if (result?.ok) {
        const next = loadLibrary()
        const active = next.docs.find((item) => item.id === next.activeId) || next.docs[0] || null
        setLibrary(active ? { ...next, activeId: active.id } : next)
        if (result.migrated) showToast(`已把本地 ${result.migrated} 份导图迁移到云端`, 'success')
      }
    }).catch(() => { /* 状态已由同步层标记为离线 */ })
    const online = () => { flushMindmapQueue().catch(() => {}) }
    window.addEventListener('online', online)
    return () => { cancelled = true; unsubscribe(); window.removeEventListener('online', online) }
  }, [showToast])
  const [mode, setMode] = useState(() => {
    const requested = stored.mode
    return MODES.some((item) => item.id === requested) ? requested : 'logic'
  })
  const [workspace, setWorkspace] = useState(() => (['outline', 'map', 'free', 'mermaid', 'split'].includes(stored.workspace) ? stored.workspace : 'map'))
  const [mapTheme, setMapTheme] = useState(() => {
    if (MAP_THEMES.some((item) => item.id === stored.mapTheme)) return stored.mapTheme
    return stored.paper ? 'academic' : 'clean'
  })
  const paper = mapTheme === 'academic'
  const svgTheme = mapTheme === 'academic' ? 'paper' : mapTheme === 'warm' ? 'warm' : currentTheme() === 'dark' ? 'dark' : 'clean'
  const [rootId, setRootId] = useState(boot.rootId)
  const [collapsed, setCollapsed] = useState(() => new Set(Array.isArray(stored.collapsed) ? stored.collapsed : []))
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const [saving, setSaving] = useState(false)
  const [mermaidOpen, setMermaidOpen] = useState(false)
  const [mermaidText, setMermaidText] = useState('mindmap\n  中心主题\n    分支一\n    分支二')
  const [mermaidBusy, setMermaidBusy] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  const [doc, setDoc] = useState(() => boot.body || (canvas?.nodes?.length ? canvas : null))
  const [library, setLibrary] = useState(boot.library)
  const [docDialog, setDocDialog] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [linkVersion, setLinkVersion] = useState(0)
  const activeDocIdRef = useRef(boot.activeId)
  // 从本地文档库恢复时，第一次服务端 canvas 回传只当作旧镜像，不覆盖刚读出来的本地正文；
  // 之后的 canvas 更新仍然正常同步（CanvasView 等外部修改能进来）。
  const skipInitialCanvasRef = useRef(Boolean(boot.body?.nodes?.length))
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const [focusId, setFocusId] = useState('')
  const [dragTarget, setDragTarget] = useState(null)
  const [draggingNode, setDraggingNode] = useState('')
  const [accent, setAccent] = useState(() => stored.accent || '')
  const [menu, setMenu] = useState('')
  const [childTitle, setChildTitle] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')
  const [inlineEdit, setInlineEdit] = useState(null)
  const [size, setSize] = useState({ width: 1200, height: 760 })
  const [startDismissed, setStartDismissed] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState(null)
  const [colorPicker, setColorPicker] = useState(false)
  const [notePopup, setNotePopup] = useState(false)
  // 右键「插入笔记片段」：选一篇笔记，作为子节点挂上去，备注里放正文摘录。
  const [snippetMenu, setSnippetMenu] = useState(null)
  // 节点配图：选一张图，等比缩到 720px 以内再存 dataURL，避免把画布撑爆。
  const [imageTarget, setImageTarget] = useState('')
  const imageInputRef = useRef(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [pendingCenterId, setPendingCenterId] = useState('')
  const [fitSignal, setFitSignal] = useState(0)
  // 手动布局：用户自由拖动节点后进入手动排布，自动布局只在关闭它时重新计算。
  const [manualLayout, setManualLayout] = useState(() => stored.manualLayout === true)
  const [embedTargetId, setEmbedTargetId] = useState('')
  const [embedBusy, setEmbedBusy] = useState('')

  const excalidrawRef = useRef(null)
  const embedImageRef = useRef(null)
  const embedDocRef = useRef(null)
  const suppressNodeClickRef = useRef(false)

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
  const searchInputRef = useRef(null)
  const searchWrapRef = useRef(null)
  const structureMenuRef = useRef(null)
  const moreMenuRef = useRef(null)
  const exportMenuRef = useRef(null)
  const docsMenuRef = useRef(null)
  const noteAreaRef = useRef(null)
  const autoPanRef = useRef(null)
  const lastPointerRef = useRef({ x: 0, y: 0 })
  const sizeMeasuredRef = useRef(false)
  const initialFitRef = useRef(false)
  const mapFitPendingRef = useRef(false)
  const libraryRef = useRef(library)
  libraryRef.current = library
  const rootIdRef = useRef(rootId)
  rootIdRef.current = rootId

  useEffect(() => {
    mapFitPendingRef.current = workspace === 'map'
  }, [workspace])

  useEffect(() => { viewRef.current = { zoom, pan } }, [zoom, pan])
  useEffect(() => { dragTargetRef.current = dragTarget }, [dragTarget])

  // 服务端/其它视图更新画布时同步；本地有未落盘队列时让本地状态优先。
  useEffect(() => {
    if (!canvas || !Array.isArray(canvas.nodes)) return
    const json = JSON.stringify(canvas)
    if (json === lastDocJsonRef.current && activeDocIdRef.current) return
    if (skipInitialCanvasRef.current) { skipInitialCanvasRef.current = false; return }
    if (saveQueue.hasPending()) return
    // 已经有文档库：服务端的 canvas 只是「当前文档」的镜像。空 canvas 不覆盖本地文档，
    // 避免服务端偶发返回空时把用户刚写好的导图清掉。
    if (activeDocIdRef.current) {
      if (!canvas.nodes.length) return
      lastDocJsonRef.current = json
      docRef.current = canvas
      setDoc(canvas)
      return
    }
    if (!canvas.nodes.length) {
      docRef.current = null
      setDoc(null)
      return
    }
    // 第一次升级：把老的单一画布登记成「我的导图」，后面的多文档都从它派生。
    const body = { ...emptyCanvasDoc(), ...canvas }
    const id = newDocId()
    saveDocBody(id, body)
    const nextRoot = rootIdRef.current || rootIdOf(body, '')
    activeDocIdRef.current = id
    lastDocJsonRef.current = json
    setLibrary((current) => addDocument(current, {
      id,
      name: docDisplayName(body, '我的导图'),
      rootId: nextRoot,
      body,
    }))
    if (!rootIdRef.current) setRootId(nextRoot)
    docRef.current = body
    setDoc(body)
  }, [canvas, saveQueue])

  // 文档库 / 当前文档 / 根节点各自持久化；三个 effect 互不改对方的依赖，避免来回触发。
  useEffect(() => { saveLibrary(library) }, [library])
  useEffect(() => {
    const id = activeDocIdRef.current
    if (!id || !doc) return
    saveDocBody(id, { ...doc, rootId })
  }, [doc, rootId])
  useEffect(() => {
    const id = activeDocIdRef.current
    if (!id) return
    setLibrary((current) => {
      const entry = current.docs.find((item) => item.id === id)
      if (!entry || entry.rootId === rootId) return current
      return touchDocument(current, id, { rootId })
    })
  }, [rootId])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      document.body.classList.remove('is-mind-dragging')
      if (autoPanRef.current) { clearInterval(autoPanRef.current); autoPanRef.current = null }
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
  }, [workspace])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return undefined
    const update = () => {
      sizeMeasuredRef.current = true
      setSize({ width: Math.max(320, el.clientWidth), height: Math.max(320, el.clientHeight) })
      if (mapFitPendingRef.current && layout.nodes.length) {
        mapFitPendingRef.current = false
        setFitSignal((value) => value + 1)
      }
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [workspace])

  useEffect(() => {
    try {
      localStorage.setItem(ownerScopedKey(STORAGE_BASE), JSON.stringify({
        mode,
        workspace,
        mapTheme,
        paper: mapTheme === 'academic',
        rootId,
        accent,
        manualLayout,
        collapsed: [...collapsed].slice(0, 240),
      }))
    } catch { /* storage may be private */ }
  }, [mode, workspace, mapTheme, rootId, collapsed, accent, manualLayout])

  useEffect(() => {
    if (!inlineEdit) return undefined
    const frame = requestAnimationFrame(() => {
      inlineInputRef.current?.focus()
      inlineInputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [inlineEdit?.id])

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === viewportRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  useEffect(() => {
    if (!menu) return undefined
    const onDown = (event) => {
      if (event.target.closest?.('.mindmap-menu-wrap') || event.target.closest?.('.mm-pop') || event.target.closest?.('.mindmap-menu-portal')) return
      setMenu('')
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [menu])

  useEffect(() => {
    if (!contextMenu && !colorPicker && !notePopup) return undefined
    const onDown = (event) => {
      if (event.target.closest?.('.mindmap-floatbar, .mindmap-context')) return
      setContextMenu(null)
      setColorPicker(false)
      setNotePopup(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [contextMenu, colorPicker, notePopup])

  useEffect(() => {
    if (!notePopup) return undefined
    const frame = requestAnimationFrame(() => noteAreaRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [notePopup])

  useEffect(() => {
    setNotePopup(false)
    setColorPicker(false)
  }, [focusId])

  useEffect(() => {
    if (focusMode && !focusId) setFocusMode(false)
  }, [focusMode, focusId])

  // 节点的配图直接从文档里取：导图树的构建/折叠/过滤会重建节点对象，
  // 图片这类大字段容易在中途被丢掉，绕开它们最稳。
  const docImages = useMemo(() => {
    const map = new Map()
    for (const node of (doc?.nodes || [])) {
      if (node?.id && node.image) map.set(node.id, node.image)
    }
    return map
  }, [doc])

  const graph = useMemo(() => {
    const source = doc || buildVaultDoc(notes)
    const tree = buildMindTree(source.nodes, source.edges, rootId)
    return { doc: source, tree, readOnly: !doc }
  }, [doc, notes, rootId])

  const effectiveTree = useMemo(
    () => (focusMode && focusId ? restrictTreeToBranch(graph.tree, focusId) : graph.tree),
    [graph.tree, focusMode, focusId],
  )

  const filteredTree = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return effectiveTree
    const matches = (node) => `${node.title} ${node.body}`.toLowerCase().includes(needle)
      || node.children.some(matches)
    const prune = (node) => ({ ...node, children: node.children.filter(matches).map(prune) })
    return effectiveTree?.root && matches(effectiveTree.root) ? { ...effectiveTree, root: prune(effectiveTree.root) } : { ...effectiveTree, root: null }
  }, [effectiveTree, query])

  const collapsedTree = useMemo(() => collapseMindTree(filteredTree, collapsed), [filteredTree, collapsed])
  const freeNodes = useMemo(() => (doc?.nodes || []).filter((node) => node.free), [doc])
  const manualPositions = useMemo(() => {
    if (!manualLayout || !doc) return null
    const map = new Map()
    for (const node of doc.nodes) {
      if (Number.isFinite(Number(node.x)) && Number.isFinite(Number(node.y))) {
        map.set(node.id, { x: Number(node.x), y: Number(node.y) })
      }
    }
    return map
  }, [doc, manualLayout])
  const layout = useMemo(() => layoutMindMap(collapsedTree, {
    mode,
    ...size,
    freeNodes,
    ...(manualLayout && manualPositions ? { manual: true, manualPositions } : {}),
  }), [collapsedTree, mode, size, freeNodes, manualLayout, manualPositions])
  const visible = useMemo(() => layout.nodes.filter((node) => node.visible), [layout.nodes])
  const selected = focusId ? layout.nodes.find((node) => node.id === focusId) : null
  const readOnly = graph.readOnly
  const hasSource = Boolean(doc?.nodes?.length) || notes.length > 0

  // 学术风：层级编号（1 / 1.1 / 1.1.1）与「引用式标注」编号，按树顺序稳定生成。
  const nodeNumbers = useMemo(() => numberMindTree(graph.tree), [graph.tree])
  const citationNumbers = useMemo(() => {
    const map = new Map()
    let index = 0
    const walk = (node) => {
      if (!node) return
      if (node.body) { index += 1; map.set(node.id, index) }
      node.children.forEach(walk)
    }
    walk(graph.tree.root)
    return map
  }, [graph.tree])

  const searchMatches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return []
    const out = []
    const seen = new Set()
    const walk = (node) => {
      if (!node || out.length >= 10) return
      seen.add(node.id)
      if (`${node.title} ${node.body}`.toLowerCase().includes(needle)) out.push({ id: node.id, title: node.title, depth: node.depth })
      node.children.forEach(walk)
    }
    walk(effectiveTree?.root)
    for (const node of doc?.nodes || []) {
      if (out.length >= 10) break
      if (!node.free || seen.has(node.id)) continue
      if (`${node.title} ${node.body || ''}`.toLowerCase().includes(needle)) out.push({ id: node.id, title: node.title, depth: 0, free: true })
    }
    return out
  }, [effectiveTree, doc, query])

  const selectedPath = useMemo(() => {
    const ids = new Set()
    if (!selected) return ids
    const parents = new Map(layout.edges.map((edge) => [edge.to, edge.from]))
    let cursor = selected.id
    let guard = 0
    while (cursor && guard < 1000) {
      ids.add(cursor)
      guard += 1
      cursor = parents.get(cursor) || ''
    }
    return ids
  }, [selected, layout.edges])

  const fitView = (options = {}) => {
    const { resetTree = false } = options
    if (resetTree) {
      setRootId(graph.tree.root?.id || '')
      setCollapsed(new Set())
      setQuery('')
      setFocusMode(false)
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
    // 不把容器尺寸放进 key：打开详情/大纲会改变画布宽度，但不应该让整张图突然缩放。
    const key = `${fitSignal}:${mode}:${collapsed.size}:${rootId}:${focusMode ? focusId : ''}`
    if (autoFitRef.current === key) return
    autoFitRef.current = key
    if (!initialFitRef.current) return
    fitView()
  })

  useEffect(() => {
    if (initialFitRef.current || !sizeMeasuredRef.current || !layout.nodes.length) return
    initialFitRef.current = true
    fitView()
  }, [layout.nodes.length, size.width, size.height])

  useEffect(() => {
    if (!pendingCenterId) return
    const node = layout.nodes.find((item) => item.id === pendingCenterId)
    if (!node) { setPendingCenterId(''); return }
    const { zoom: currentZoom } = viewRef.current
    setPan({ x: size.width / 2 - node.x * currentZoom, y: size.height / 2 - node.y * currentZoom })
    setPendingCenterId('')
  }, [pendingCenterId, layout, size.width, size.height])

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
    // 从只读预览 / 示例 / 笔记生成的第一次写入：自动登记成一份文档，
    // 这样「新建导图」和多文档切换从第一张导图开始就成立。
    if (!activeDocIdRef.current) {
      const id = newDocId()
      const nextRoot = rootIdRef.current || rootIdOf(next, '')
      activeDocIdRef.current = id
      saveDocBody(id, next)
      setLibrary((current) => addDocument(current, {
        id,
        name: docDisplayName(next, '我的导图'),
        rootId: nextRoot,
        body: next,
      }))
    }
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
    const ok = applyDoc(next, { record: false, message: '已转为可编辑导图' })
    if (ok) {
      setStartDismissed(true)
      setFocusId(base.nodes[0]?.id || '')
    }
    return ok
  }

  const commitNode = (id, patch, { record = true } = {}) => {
    const current = docRef.current
    if (!current) return false
    const node = current.nodes.find((item) => item.id === id)
    if (!node) return false
    const title = patch.title !== undefined ? (String(patch.title).trim().slice(0, 160) || node.title) : node.title
    const body = patch.body !== undefined ? String(patch.body).slice(0, 6000) : node.body
    const color = patch.color !== undefined ? String(patch.color || '').slice(0, 24) : (node.color || '')
    const free = patch.free !== undefined ? Boolean(patch.free) : Boolean(node.free)
    const x = patch.x !== undefined ? (Number(patch.x) || 0) : node.x
    const y = patch.y !== undefined ? (Number(patch.y) || 0) : node.y
const image = patch.image !== undefined ? String(patch.image || '').slice(0, 2_200_000) : (node.image || '')
    const attachment = patch.attachment !== undefined ? patch.attachment : (node.attachment || null)
    if (title === node.title && body === node.body && color === (node.color || '')
      && free === Boolean(node.free) && x === node.x && y === node.y
      && image === (node.image || '') && JSON.stringify(attachment) === JSON.stringify(node.attachment || null)) return false
    const next = {
      ...current,
      nodes: current.nodes.map((item) => item.id === id
        ? { ...item, title, body, color, free, x, y, image, attachment }
        : item),
    }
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


  // ---------- 多文档：切换 / 新建 / 重命名 / 删除 ----------

  /** 当前文档已经通过 effect 写进本地；切换前再同步写一次，避免 effect 还没跑就切走。 */
  const flushCurrentDoc = useCallback(() => {
    const id = activeDocIdRef.current
    if (id && docRef.current) saveDocBody(id, docRef.current)
    return id
  }, [])

  const getDocBody = useCallback((id) => {
    if (id && id === activeDocIdRef.current && docRef.current) return docRef.current
    return loadDocBody(id)
  }, [])

  const resetDocView = () => {
    setHistory([])
    setFuture([])
    setCollapsed(new Set())
    setQuery('')
    setFocusId('')
    setFocusMode(false)
    setInlineEdit(null)
    setContextMenu(null)
    setColorPicker(false)
    setNotePopup(false)
    setMenu('')
    setStartDismissed(true)
    setFitSignal((value) => value + 1)
  }

  const switchDocument = (id) => {
    if (!id) return
    setMenu('')
    if (id === activeDocIdRef.current) return
    flushCurrentDoc()
    const body = loadDocBody(id)
    if (!body) {
      showToast('这份导图读取失败，请刷新后重试', 'warn')
      return
    }
    const entry = libraryRef.current.docs.find((item) => item.id === id)
    saveQueue.takePending()
    activeDocIdRef.current = id
    setLibrary((current) => ({ ...current, activeId: id }))
    const nextRoot = entry?.rootId && body.nodes.some((node) => node.id === entry.rootId) ? entry.rootId : rootIdOf(body, '')
    setRootId(nextRoot)
    docRef.current = body
    lastDocJsonRef.current = JSON.stringify(body)
    setDoc(body)
    saveQueue.push(body)
    saveQueue.flush().catch(() => {})
    resetDocView()
    showToast(`已切换到「${entry?.name || docDisplayName(body)}」`, 'info')
  }

  useEffect(() => {
    if (!payload?.docId) return
    switchDocument(payload.docId)
    setWorkspace('map')
  }, [payload?.docId]) // eslint-disable-line react-hooks/exhaustive-deps

  const newDocumentFrom = ({ name, templateId = 'blank', silent = false } = {}) => {
    flushCurrentDoc()
    const built = templateId === 'blank' ? buildBlankDoc(String(name || '中心主题').trim().slice(0, 60) || '中心主题') : buildTemplateDoc(templateId)
    if (!built) { showToast('这个模板不存在，请刷新后重试', 'warn'); return '' }
    const body = {
      ...emptyCanvasDoc(),
      rooms: Array.isArray(canvas?.rooms) ? canvas.rooms : [],
      activeRoomId: canvas?.activeRoomId || null,
      view: canvas?.view || { x: 0, y: 0, zoom: 1 },
      nodes: built.nodes,
      edges: built.edges,
    }
    const id = newDocId()
    saveDocBody(id, body)
    saveQueue.takePending()
    activeDocIdRef.current = id
    setLibrary((current) => {
      const withDoc = addDocument(current, {
        id,
        name: String(name || '').trim() || built.title || docDisplayName(body),
        rootId: built.rootId,
        body,
      })
      return {
        ...withDoc,
        split: { leftId: id, rightId: withDoc.split.rightId && withDoc.split.rightId !== id ? withDoc.split.rightId : (withDoc.docs.find((doc) => doc.id !== id)?.id || id) },
      }
    })
    setRootId(built.rootId)
    docRef.current = body
    lastDocJsonRef.current = JSON.stringify(body)
    setDoc(body)
    saveQueue.push(body)
    saveQueue.flush().catch(() => {})
    resetDocView()
    if (!silent) showToast('已新建导图，可在标题旁切换', 'success')
    return id
  }

  const renameDoc = (id, name) => {
    const clean = String(name || '').trim().slice(0, 60)
    if (!id || !clean) return
    setLibrary((current) => renameDocument(current, id, clean))
    showToast('导图已重命名', 'success')
  }

  const removeDocument = (id) => {
    if (!id) return
    const currentId = flushCurrentDoc()
    saveQueue.takePending()
    const next = deleteDocument(libraryRef.current, id)
    setLibrary(next)
    setDeleteTarget(null)
    if (currentId !== id) { showToast('导图已删除', 'success'); return }
    const entry = next.docs[0]
    if (entry) {
      const body = loadDocBody(entry.id)
      if (body) {
        activeDocIdRef.current = entry.id
        setRootId(entry.rootId || rootIdOf(body, ''))
        docRef.current = body
        lastDocJsonRef.current = JSON.stringify(body)
        setDoc(body)
        saveQueue.push(body)
        saveQueue.flush().catch(() => {})
        resetDocView()
        showToast(`已删除，并切换到「${entry.name}」`, 'success')
        return
      }
    }
    activeDocIdRef.current = ''
    docRef.current = null
    lastDocJsonRef.current = ''
    setDoc(null)
    setRootId('')
    resetDocView()
    saveQueue.push(emptyCanvasDoc())
    saveQueue.flush().catch(() => {})
    showToast('导图已删除', 'success')
  }

  /** 分屏：两边各选一个节点，在两份文档里各挂一个互相引用的节点。 */
  const linkDocuments = ({ leftDocId, rightDocId, leftNodeId, rightNodeId }) => {
    if (!leftDocId || !rightDocId || leftDocId === rightDocId) {
      showToast('请选择两份不同的导图', 'info')
      return
    }
    const libraryNow = libraryRef.current
    const leftEntry = libraryNow.docs.find((doc) => doc.id === leftDocId)
    const rightEntry = libraryNow.docs.find((doc) => doc.id === rightDocId)
    const leftBody = getDocBody(leftDocId)
    const rightBody = getDocBody(rightDocId)
    if (!leftBody || !rightBody) { showToast('有一份导图读取失败', 'warn'); return }
    const result = crossLinkDocs(leftBody, rightBody, {
      leftDocId,
      rightDocId,
      leftDocName: leftEntry?.name || '',
      rightDocName: rightEntry?.name || '',
      leftNodeId,
      rightNodeId,
    })
    if (!result) { showToast('请分别在两边选择一个节点', 'info'); return }
    saveDocBody(leftDocId, result.left)
    saveDocBody(rightDocId, result.right)
    if (activeDocIdRef.current === leftDocId) applyDoc(result.left, { record: true, message: '已建立跨导图关联' })
    else if (activeDocIdRef.current === rightDocId) applyDoc(result.right, { record: true, message: '已建立跨导图关联' })
    setLibrary((current) => ({
      ...current,
      links: [
        ...current.links.filter((link) => !(
          (link.from.docId === leftDocId && link.from.nodeId === leftNodeId && link.to.docId === rightDocId && link.to.nodeId === rightNodeId)
          || (link.from.docId === rightDocId && link.from.nodeId === rightNodeId && link.to.docId === leftDocId && link.to.nodeId === leftNodeId)
        )),
        result.link,
      ].slice(-200),
    }))
    setLinkVersion((value) => value + 1)
    showToast('已在两份导图之间建立关联', 'success')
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
    color: '',
    free: false,
  })
  const insertEdgeAfter = (edges, targetId, edge) => {
    const index = edges.findIndex((item) => item.to === targetId)
    if (index < 0) return [...edges, edge]
    return [...edges.slice(0, index + 1), edge, ...edges.slice(index + 1)]
  }

  // 浮动主题第一次参与树结构时，先把它挂到中心主题下，避免新子级变成不可见的孤岛。
  const attachFreeNode = (current, id) => {
    const node = current?.nodes?.find((item) => item.id === id)
    const root = graph.tree.root?.id || current?.nodes?.[0]?.id
    if (!node?.free || !root || root === id) return current
    if (current.edges.some((edge) => edge.to === id)) return current
    return {
      ...current,
      nodes: current.nodes.map((item) => (item.id === id ? { ...item, free: false } : item)),
      edges: [...current.edges, makeEdge(root, id)],
    }
  }

  const addChildTo = (parentId, title = '新主题', { startEdit = true } = {}) => {
    if (!ensureEditable()) return ''
    const base = attachFreeNode(docRef.current, parentId)
    if (!base.nodes.some((node) => node.id === parentId)) {
      showToast('父节点已不存在，请重新选择', 'warn')
      return ''
    }
    const node = makeNode(title)
    const next = { ...base, nodes: [...base.nodes, node], edges: [...base.edges, makeEdge(parentId, node.id)] }
    if (!applyDoc(next, { record: true })) return ''
    setFocusId(node.id)
    if (startEdit) setInlineEdit({ id: node.id, value: node.title })
    return node.id
  }

  const addSiblingTo = (targetId, title = '新主题', { startEdit = true } = {}) => {
    if (!ensureEditable()) return ''
    const base = attachFreeNode(docRef.current, targetId)
    const parent = parentOf(targetId, base.edges)
    if (!parent) return addChildTo(targetId, title, { startEdit })
    const node = makeNode(title)
    const edges = insertEdgeAfter(base.edges, targetId, makeEdge(parent, node.id))
    const next = { ...base, nodes: [...base.nodes, node], edges }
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

  // 大纲多选删除：把每个节点连同子树合并成一个删除集合，避免重复遍历。
  const deleteNodes = (ids = []) => {
    if (!ensureEditable()) return
    const current = docRef.current
    if (!current) return
    const rootNode = graph.tree.root?.id
    const removed = new Set()
    for (const id of ids) {
      if (!id || id === rootNode) continue
      for (const descendant of descendantsOf(id, current.edges)) removed.add(descendant)
    }
    if (!removed.size) return
    const next = {
      ...current,
      nodes: current.nodes.filter((node) => !removed.has(node.id)),
      edges: current.edges.filter((edge) => !removed.has(edge.id) && !removed.has(edge.from) && !removed.has(edge.to)),
    }
    if (applyDoc(next, { record: true, message: `已删除 ${removed.size} 个节点` })) {
      if (inlineEdit && removed.has(inlineEdit.id)) setInlineEdit(null)
      setFocusId('')
    }
  }

  // 大纲拖拽（支持多选）：区域判断交给 OutlineView，这里负责按 edges 顺序落位。
  const moveNodes = (ids = [], target = null) => {
    if (!ensureEditable() || !target?.id) return
    const current = docRef.current
    if (!current) return
    const unique = Array.from(new Set(ids)).filter((id) => id && id !== target.id)
    const valid = unique.filter((id) => current.nodes.some((node) => node.id === id)
      && !isDescendant(target.id, id, current.edges))
    if (!valid.length) {
      showToast('不能把节点移动到自己的子树里', 'warn')
      return
    }
    const targetIsRoot = target.id === graph.tree.root?.id
    let zone = target.zone
    if (targetIsRoot) zone = 'child'
    const targetParent = zone === 'child' ? target.id : parentOf(target.id, current.edges)
    if (!targetParent || valid.some((id) => id === targetParent || isDescendant(targetParent, id, current.edges))) {
      showToast('这个落点会造成循环层级，已取消', 'warn')
      return
    }
    let edges = current.edges.filter((edge) => !valid.includes(edge.to))
    const block = valid.map((id) => makeEdge(targetParent, id))
    if (zone === 'before' || zone === 'after') {
      const index = edges.findIndex((edge) => edge.to === target.id)
      if (index < 0) edges = [...edges, ...block]
      else edges = [...edges.slice(0, zone === 'before' ? index : index + 1), ...block, ...edges.slice(zone === 'before' ? index : index + 1)]
    } else {
      edges = [...edges, ...block]
    }
    const nodes = current.nodes.map((node) => (valid.includes(node.id) ? { ...node, free: false } : node))
    applyDoc({ ...current, nodes, edges }, {
      record: true,
      message: valid.length === 1
        ? (zone === 'child' ? '已改为子节点' : '已调整同级顺序')
        : `已移动 ${valid.length} 个节点`,
    })
  }

  const toggleMany = (ids = []) => {
    if (!ids.length) return
    setCollapsed((current) => {
      const next = new Set(current)
      const allCollapsed = ids.every((id) => next.has(id))
      ids.forEach((id) => { if (allCollapsed) next.delete(id); else next.add(id) })
      return next
    })
  }

  // 粘贴多行：首行成为锚点的同级兄弟，缩进更深的行成为上一行的子级。
  const pasteOutline = (anchorId, text) => {
    if (!ensureEditable()) return ''
    const parsed = parseOutlinePaste(text, { maxNodes: MAX_CANVAS_NODES })
    if (!parsed.items.length) return ''
    const current = docRef.current
    if (!current) return ''
    const anchor = current.nodes.find((node) => node.id === anchorId)
      || current.nodes.find((node) => node.id === graph.tree.root?.id)
    if (!anchor) return ''
    const rootNode = graph.tree.root?.id || current.nodes[0]?.id
    const baseParent = anchor.id === rootNode ? rootNode : (parentOf(anchor.id, current.edges) || rootNode)
    if (!baseParent) return ''
    const nodes = []
    const topEdges = []
    const restEdges = []
    const stack = []
    for (const item of parsed.items) {
      const node = { ...makeNode(item.title), w: 224 }
      nodes.push(node)
      while (stack.length > item.depth) stack.pop()
      const parentId = item.depth === 0 ? baseParent : stack[item.depth - 1] || baseParent
      const edge = makeEdge(parentId, node.id)
      if (item.depth === 0) topEdges.push(edge)
      else restEdges.push(edge)
      stack[item.depth] = node.id
      stack.length = item.depth + 1
    }
    let edges = [...current.edges]
    if (anchor.id !== rootNode) {
      const index = edges.findIndex((edge) => edge.to === anchor.id)
      if (index >= 0) edges = [...edges.slice(0, index + 1), ...topEdges, ...edges.slice(index + 1)]
      else edges = [...edges, ...topEdges]
    } else {
      edges = [...edges, ...topEdges]
    }
    edges = [...edges, ...restEdges]
    if (!applyDoc({ ...current, nodes: [...current.nodes, ...nodes], edges }, {
      record: true,
      message: `已粘贴 ${nodes.length} 个节点${parsed.truncated ? '（已截断）' : ''}`,
    })) return ''
    return nodes[0]?.id || ''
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

  const revealNodeInView = (id) => {
    const node = layout.nodes.find((item) => item.id === id)
    if (!node?.visible) return
    const { zoom: currentZoom, pan: currentPan } = viewRef.current
    const x = currentPan.x + node.x * currentZoom
    const y = currentPan.y + node.y * currentZoom
    const pad = 76
    let dx = 0
    let dy = 0
    if (x < pad) dx = pad - x
    else if (x > size.width - pad) dx = size.width - pad - x
    if (y < pad) dy = pad - y
    else if (y > size.height - pad) dy = size.height - pad - y
    if (dx || dy) setPan({ x: currentPan.x + dx, y: currentPan.y + dy })
  }

  // 方向键优先沿树结构移动：左右走父子层级，上下走同级并在边界跳到相邻分支。
  const moveSelection = (direction) => {
    if (!selected) return
    const parentId = layout.edges.find((edge) => edge.to === selected.id)?.from || ''
    const childIds = layout.edges.filter((edge) => edge.from === selected.id).map((edge) => edge.to)
    const siblingIds = parentId
      ? layout.edges.filter((edge) => edge.from === parentId).map((edge) => edge.to)
      : []
    const firstDescendant = (id) => {
      let cursor = id
      const seen = new Set()
      while (!seen.has(cursor)) {
        seen.add(cursor)
        const children = layout.edges.filter((edge) => edge.from === cursor).map((edge) => edge.to)
        if (!children.length) return cursor
        cursor = children[0]
      }
      return cursor
    }
    const lastDescendant = (id) => {
      let cursor = id
      const seen = new Set()
      while (!seen.has(cursor)) {
        seen.add(cursor)
        const children = layout.edges.filter((edge) => edge.from === cursor).map((edge) => edge.to)
        if (!children.length) return cursor
        cursor = children[children.length - 1]
      }
      return cursor
    }
    const go = (id) => {
      if (!id) return false
      setFocusId(id)
      revealNodeInView(id)
      return true
    }

    if (direction === 'up' || direction === 'down') {
      const index = siblingIds.indexOf(selected.id)
      let next = ''
      if (direction === 'up') {
        if (index > 0) next = siblingIds[index - 1]
        else if (parentId) {
          const grand = layout.edges.find((edge) => edge.to === parentId)?.from
          if (grand) {
            const uncles = layout.edges.filter((edge) => edge.from === grand).map((edge) => edge.to)
            const parentIndex = uncles.indexOf(parentId)
            if (parentIndex > 0) next = lastDescendant(uncles[parentIndex - 1])
          }
        }
      } else if (index >= 0 && index < siblingIds.length - 1) {
        next = siblingIds[index + 1]
      } else if (parentId) {
        const grand = layout.edges.find((edge) => edge.to === parentId)?.from
        if (grand) {
          const uncles = layout.edges.filter((edge) => edge.from === grand).map((edge) => edge.to)
          const parentIndex = uncles.indexOf(parentId)
          if (parentIndex >= 0 && parentIndex < uncles.length - 1) next = firstDescendant(uncles[parentIndex + 1])
        }
      }
      if (go(next)) return
      selectInDirection(direction)
      return
    }

    const rootPoint = graph.tree.root ? layout.nodes.find((node) => node.id === graph.tree.root.id) : null
    const balanceLike = mode === 'balanced' || mode === 'radial'
    const onLeftSide = balanceLike && rootPoint ? selected.x < rootPoint.x : false
    const wantsChild = direction === 'right' ? !onLeftSide : onLeftSide
    if (wantsChild) {
      if (childIds.length) { go(childIds[0]); return }
      if (selected.children?.length) {
        const first = selected.children[0].id
        setCollapsed((current) => {
          const next = new Set(current)
          next.delete(selected.id)
          return next
        })
        setFocusId(first)
        return
      }
      selectInDirection(direction)
      return
    }
    if (parentId) { go(parentId); return }
    selectInDirection(direction)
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
      if (event.isComposing || event.keyCode === 229) return
      const target = event.target
      if (target instanceof HTMLElement) {
        if (target.closest('input, textarea, select') || target.isContentEditable) return
        if (target.closest?.('.mindmap-controls, .mindmap-outline, .mindmap-inspector, .mindmap-floatbar, .mindmap-context, .mindmap-dock, .mindmap-menu, .mindmap-search-results')) return
      }
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (mod && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return }
      if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); saveDraftNow(); return }
      if (mod && event.key === 'Enter') {
        event.preventDefault()
        if (focusId) toggle(focusId)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        if (contextMenu || menu || colorPicker || notePopup || helpOpen) {
          setContextMenu(null)
          setMenu('')
          setColorPicker(false)
          setNotePopup(false)
          setHelpOpen(false)
        } else if (inlineEdit) {
          setInlineEdit(null)
        } else {
          setFocusId('')
        }
        return
      }
      if (!mod && event.key === '/') { event.preventDefault(); searchInputRef.current?.focus(); return }
      if (!mod && event.key === '?') { event.preventDefault(); setHelpOpen(true); return }
      // 大纲有自己的一整套编辑快捷键；这里只保留撤销、搜索、帮助等全局键。
      if (workspace !== 'map') return
      if (!mod && (event.key === 'f' || event.key === 'F')) { event.preventDefault(); fitView(); return }
      if (!focusId) {
        if (event.key.startsWith('Arrow') && graph.tree.root) {
          event.preventDefault()
          setFocusId(graph.tree.root.id)
        }
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        if (event.shiftKey) outdentNode(focusId)
        else addChildTo(focusId)
        return
      }
      if (event.key === 'Enter') { event.preventDefault(); startInlineEdit(focusId); return }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteNode(focusId); return }
      if (event.key === ' ') { event.preventDefault(); toggle(focusId); return }
      if (event.key === 'F2') { event.preventDefault(); startInlineEdit(focusId); return }
      if (event.key === 'ArrowLeft') { event.preventDefault(); moveSelection('left') }
      if (event.key === 'ArrowRight') { event.preventDefault(); moveSelection('right') }
      if (event.key === 'ArrowUp') { event.preventDefault(); moveSelection('up') }
      if (event.key === 'ArrowDown') { event.preventDefault(); moveSelection('down') }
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
    setContextMenu(null)
    setColorPicker(false)
    setNotePopup(false)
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

  const stopAutoPan = () => {
    if (autoPanRef.current) {
      clearInterval(autoPanRef.current)
      autoPanRef.current = null
    }
  }

  const startAutoPan = () => {
    if (autoPanRef.current) return
    autoPanRef.current = setInterval(() => {
      const rect = viewportRef.current?.getBoundingClientRect()
      if (!rect) return
      const point = lastPointerRef.current
      const margin = 54
      // 指针离开画布后不再自动平移，避免把整张图甩出视野。
      if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom) return
      const fromLeft = point.x - rect.left
      const fromRight = rect.right - point.x
      const fromTop = point.y - rect.top
      const fromBottom = rect.bottom - point.y
      let dx = 0
      let dy = 0
      if (fromLeft < margin) dx = Math.max(2, Math.round((margin - fromLeft) / 5))
      else if (fromRight < margin) dx = -Math.max(2, Math.round((margin - fromRight) / 5))
      if (fromTop < margin) dy = Math.max(2, Math.round((margin - fromTop) / 5))
      else if (fromBottom < margin) dy = -Math.max(2, Math.round((margin - fromBottom) / 5))
      if (!dx && !dy) return
      setPan((current) => ({ x: current.x + dx, y: current.y + dy }))
      setDragTarget(findDropTarget({ clientX: point.x, clientY: point.y }))
    }, 28)
  }

  const applyDrop = (draggedId, target) => {
    if (!ensureEditable()) return
    let current = attachFreeNode(docRef.current, target.id)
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
    current = { ...current, nodes: current.nodes.map((node) => (node.id === draggedId ? { ...node, free: false } : node)) }
    applyDoc({ ...current, edges }, { record: true, message: zone === 'child' ? '已改为子节点' : '已调整同级顺序' })
  }

  const repositionFreeNode = (id, x, y) => {
    const current = docRef.current
    const node = current?.nodes.find((item) => item.id === id)
    if (!node?.free) return false
    const next = { ...current, nodes: current.nodes.map((item) => (item.id === id ? { ...item, x: Math.round(x), y: Math.round(y) } : item)) }
    return applyDoc(next, { record: true, message: '已移动浮动主题' })
  }

  const createFreeNode = (x, y) => {
    if (!ensureEditable()) return ''
    const current = docRef.current
    const node = { ...makeNode('新主题'), free: true, x: Math.round(x), y: Math.round(y) }
    if (!applyDoc({ ...current, nodes: [...current.nodes, node] }, { record: true, message: '已在空白处创建浮动主题' })) return ''
    setFocusId(node.id)
    setInlineEdit({ id: node.id, value: node.title })
    return node.id
  }

  const pickEmbed = (kind, id) => {
    if (!ensureEditable()) return
    setEmbedTargetId(id)
    if (kind === 'image') embedImageRef.current?.click()
    else embedDocRef.current?.click()
  }

  const embedImage = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !embedTargetId) return
    setEmbedBusy('image')
    try {
      const image = await readImageFile(file)
      if (!image) throw new Error('这张图片无法读取')
      commitNode(embedTargetId, { image }, { record: true })
      showToast(`已嵌入图片：${file.name}`, 'success')
    } catch (error) {
      showToast(error.message || '嵌入图片失败', 'warn')
    } finally {
      setEmbedBusy('')
      setEmbedTargetId('')
    }
  }

  const embedDoc = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !embedTargetId) return
    setEmbedBusy('doc')
    try {
      const text = await readTextFile(file)
      if (!text.trim()) throw new Error('文稿没有可读取的文字内容')
      commitNode(embedTargetId, {
        attachment: {
          name: file.name.slice(0, 160),
          type: file.type || 'text/plain',
          size: file.size,
          text: text.slice(0, 60000),
        },
      }, { record: true })
      showToast(`已嵌入文稿：${file.name}`, 'success')
    } catch (error) {
      showToast(error.message || '嵌入文稿失败；请使用 .md / .txt / .csv 文本文件', 'warn')
    } finally {
      setEmbedBusy('')
      setEmbedTargetId('')
    }
  }

  const removeEmbed = (id) => {
    commitNode(id, { image: '', attachment: null }, { record: true })
    showToast('已移除嵌入内容', 'success')
  }

  // 把 Excalidraw 画布的变化写回同一份导图文档：
  // 位置/文字更新已有节点，新卡片作为浮动主题挂到当前选中节点或中心主题。
  const syncCanvasToMap = ({ positions, additions = [], edgeAdditions = [] } = {}) => {
    const current = docRef.current
    if (!current) {
      showToast('还没有可写入的导图文档；先添加一个中心主题再同步画布', 'warn')
      return false
    }
    const positionMap = positions instanceof Map ? positions : new Map(Object.entries(positions || {}))
    const existingIds = new Set(current.nodes.map((node) => node.id))
    let nextNodes = current.nodes.map((node) => {
      const placed = positionMap.get(node.id)
      if (!placed) return node
      return {
        ...node,
        x: Math.round(Number(placed.x) || 0),
        y: Math.round(Number(placed.y) || 0),
        ...(placed.title ? { title: String(placed.title).slice(0, 160) } : {}),
      }
    })
    const byId = new Map(nextNodes.map((node) => [node.id, node]))
    const attachTo = (selected && existingIds.has(selected.id))
      ? selected.id
      : (graph.tree.root?.id && existingIds.has(graph.tree.root.id) ? graph.tree.root.id : nextNodes[0]?.id || '')
    const nextEdges = [...current.edges]
    const hasEdge = (from, to) => nextEdges.some((edge) => (
      (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from)
    ))
    let added = 0
    for (const item of additions) {
      if (!item?.id) continue
      if (byId.has(item.id)) {
        const previous = byId.get(item.id)
        const patched = {
          ...previous,
          title: String(item.title || previous.title).slice(0, 160),
          body: String(item.body ?? previous.body).slice(0, 6000),
          ...(item.image ? { image: item.image } : {}),
          x: Number.isFinite(Number(item.x)) ? Number(item.x) : previous.x,
          y: Number.isFinite(Number(item.y)) ? Number(item.y) : previous.y,
        }
        nextNodes = nextNodes.map((node) => (node.id === item.id ? patched : node))
        byId.set(item.id, patched)
        continue
      }
      const node = {
        ...makeNode(String(item.title || '画布卡片').slice(0, 160)),
        id: item.id,
        body: String(item.body || '').slice(0, 6000),
        image: item.image || '',
        attachment: null,
        free: true,
        x: Math.round(Number(item.x) || 0),
        y: Math.round(Number(item.y) || 0),
      }
      nextNodes.push(node)
      byId.set(node.id, node)
      existingIds.add(node.id)
      if (attachTo && attachTo !== node.id) nextEdges.push(makeEdge(attachTo, node.id))
      added += 1
    }
    let addedEdges = 0
    for (const edge of edgeAdditions) {
      const from = byId.has(edge.from) ? edge.from : ''
      const to = byId.has(edge.to) ? edge.to : ''
      if (!from || !to || from === to || hasEdge(from, to)) continue
      const made = makeEdge(from, to)
      made.id = edge.id || made.id
      nextEdges.push(made)
      addedEdges += 1
    }
    if (!positionMap.size && !added && !addedEdges && !additions.length) {
      showToast('画布没有可同步的改动', 'info')
      return false
    }
    const ok = applyDoc({ ...current, nodes: nextNodes, edges: nextEdges }, {
      record: true,
      message: `已同步画布：${positionMap.size} 个节点位置${added ? `，${added} 张新卡片` : ''}`,
    })
    if (ok) {
      setManualLayout(true)
      if (added) setFitSignal((value) => value + 1)
    }
    return ok
  }

  const switchWorkspace = (id) => {
    if (workspace === 'free' && id !== 'free') {
      // 离开画布时把位置与新卡片自动带回导图；没有变化时静默跳过。
      try { excalidrawRef.current?.syncToMap?.({ silent: true }) } catch { /* noop */ }
    }
    if (id === 'split') {
      flushCurrentDoc()
      setLibrary((current) => {
        const active = current.activeId
        const left = current.split.leftId && current.docs.some((doc) => doc.id === current.split.leftId) ? current.split.leftId : active
        const fallbackRight = current.docs.find((doc) => doc.id !== left)?.id || left
        const right = current.split.rightId && current.split.rightId !== left && current.docs.some((doc) => doc.id === current.split.rightId)
          ? current.split.rightId
          : fallbackRight
        return setSplit(current, left, right)
      })
    }
    setWorkspace(id)
    setMenu('')
    setContextMenu(null)
  }

  // 手动布局：把当前自动布局的坐标写进文档里的每个树节点，之后用户拖拽即可自由摆放。
  const enterManualLayout = () => {
    if (!ensureEditable() || manualLayout) return false
    const current = docRef.current
    if (!current || !layout.nodes.length) return false
    const visibleIds = new Set(layout.nodes.filter((node) => node.visible).map((node) => node.id))
    const byId = new Map(layout.nodes.map((node) => [node.id, node]))
    const nextNodes = current.nodes.map((node) => {
      const placed = byId.get(node.id)
      if (!placed || !visibleIds.has(node.id) || node.free) return node
      return { ...node, x: Math.round(placed.x), y: Math.round(placed.y) }
    })
    if (!applyDoc({ ...current, nodes: nextNodes }, {
      record: true,
      message: '已进入手动排布：拖拽节点可自由定位，节点之间不再自动让位',
    })) return false
    setManualLayout(true)
    return true
  }

  // 关掉手动布局：重新交给自动布局计算干净、不重叠的位置。
  const exitManualLayout = () => {
    setManualLayout(false)
    setFitSignal((value) => value + 1)
    showToast('已恢复自动布局并重新排列', 'success')
  }

  const toggleManualLayout = () => {
    if (manualLayout) exitManualLayout()
    else if (enterManualLayout()) setFitSignal((value) => value + 1)
  }

  const onNodeDown = (event, node) => {
    if (event.button !== 0 || node.depth === 0 || inlineEdit) return
    event.stopPropagation()
// 不在 pointerdown 时打开内容/详情框：只有真正点击（没有拖动）才选中，
    // 拖动过程中保持画布干净，避免浮层跟着拖动弹出。
    suppressNodeClickRef.current = false
    setContextMenu(null)
    nodeDragRef.current = { id: node.id, startX: event.clientX, startY: event.clientY, moved: false }
    const move = (moveEvent) => {
      lastPointerRef.current = { x: moveEvent.clientX, y: moveEvent.clientY }
      const drag = nodeDragRef.current
      if (!drag || drag.id !== node.id) return
      if (!drag.moved && Math.hypot(moveEvent.clientX - drag.startX, moveEvent.clientY - drag.startY) < 5) return
      if (!drag.moved) {
        drag.moved = true
        suppressNodeClickRef.current = true
        setDraggingNode(node.id)
        document.body.classList.add('is-mind-dragging')
        startAutoPan()
      }
      // 默认自由拖动；只有按住 ⌥ 时才把落点当成"调整层级"的目标。
      const target = moveEvent.altKey ? findDropTarget(moveEvent) : null
      dragTargetRef.current = target
      setDragTarget(target)
    }
    const up = (upEvent) => {
      stopAutoPan()
      window.removeEventListener('pointermove', move)
      const drag = nodeDragRef.current
      const target = dragTargetRef.current
      nodeDragRef.current = null
      setDraggingNode('')
      setDragTarget(null)
      dragTargetRef.current = null
      document.body.classList.remove('is-mind-dragging')
      if (!drag?.moved) {
        // 没移动 = 单击：这时才选中并打开详情。
        setFocusId(node.id)
        return
      }
      if (drag?.moved) {
        suppressNodeClickRef.current = true
        if (target) {
          applyDrop(node.id, target)
          return
        }
        const rect = viewportRef.current?.getBoundingClientRect()
        if (!rect) return
        const { zoom: currentZoom, pan: currentPan } = viewRef.current
        const worldX = (upEvent.clientX - rect.left - currentPan.x) / currentZoom
        const worldY = (upEvent.clientY - rect.top - currentPan.y) / currentZoom
        const dragged = docRef.current?.nodes.find((item) => item.id === node.id)
        if (dragged?.free) {
          repositionFreeNode(node.id, worldX, worldY)
        } else if (node.depth > 0) {
          // 拖到空白处：手边没有手动布局就先快照坐标，再把这张卡片放到落点。
          const justEntered = !manualLayout ? enterManualLayout() : false
          commitNode(node.id, { x: Math.round(worldX), y: Math.round(worldY) }, { record: true })
// 拖完不选中、不弹详情：用户要的是"放这儿就走"，不是拖一下就开面板。
          if (justEntered) showToast('已切换为手动排布，之后的拖动都会自由摆放', 'info')
        } else {
          createFreeNode(worldX, worldY)
        }
      }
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
      setFitSignal((value) => value + 1)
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

  const aiSeedText = () => {
    const current = docRef.current
    const currentRoot = graph.tree.root
    const lines = []
    if (selected) {
      const chain = []
      let cursor = selected.id
      let guard = 0
      while (cursor && guard < 40) {
        const node = layout.nodes.find((item) => item.id === cursor) || current?.nodes.find((item) => item.id === cursor)
        if (!node) break
        chain.unshift(node.title)
        guard += 1
        cursor = current?.edges?.find((edge) => edge.to === cursor)?.from || ''
      }
      lines.push(`当前选中节点：${selected.title}`)
      if (chain.length > 1) lines.push(`所在路径：${chain.join(' → ')}`)
      if (selected.body) lines.push(`节点说明：${String(selected.body).slice(0, 800)}`)
      if (selected.children?.length) {
        lines.push(`已有子节点（请生成新的、不重复的分支）：${selected.children.map((child) => child.title).slice(0, 12).join('、')}`)
      }
      const note = notes.find((item) => item.path === selected.id || item.title === selected.title || item.name === selected.title)
      if (note?.content || note?.body) lines.push(`关联笔记摘录：${String(note.content || note.body).slice(0, 1800)}`)
    } else {
      if (currentRoot?.title) lines.push(`当前导图中心主题：${currentRoot.title}`)
      if (currentRoot?.body) lines.push(`中心主题说明：${String(currentRoot.body).slice(0, 600)}`)
      const recent = notes.slice(0, 3).map((note) => `《${note.title || note.name || note.path}》${String(note.body || note.content || '').slice(0, 500)}`)
      if (recent.length) lines.push(`最近笔记：\n${recent.join('\n')}`)
    }
    return lines.join('\n').trim()
  }

  // 模型不可用时的确定性兜底：不编造内容，只把已有正文/笔记拆成
  // 「概念—步骤—例子—练习」四类结构。布局仍走 layoutMindMap，自动避免重叠。
  const buildDeterministicSubtree = (topicTitle, text) => {
    const title = String(topicTitle || '知识结构').trim().slice(0, 160) || '知识结构'
    const raw = String(text || '')
    const points = []
    const seen = new Set()
    const push = (value) => {
      const clean = String(value || '').replace(/^[-*+]\s+|^\d+[.)]\s+/u, '').replace(/[#*_`>]/g, '').trim()
      const key = clean.toLowerCase()
      if (clean.length < 2 || clean.length > 80 || seen.has(key)) return
      seen.add(key)
      points.push(clean.slice(0, 80))
    }
    for (const line of raw.split(/\r?\n/u)) {
      if (line.trim()) push(line)
    }
    for (const sentence of raw.replace(/\s+/gu, ' ').split(/[。！？!?；;]/u)) push(sentence)
    const usable = points.slice(0, 14)
    const root = { ...makeNode(title), body: raw.slice(0, 1200) }
    const nodes = [root]
    const edges = []
    const branches = [
      { title: '核心概念', body: '先用自己的话定义它' },
      { title: '关键步骤', body: '按可执行顺序排列' },
      { title: '例子与证据', body: '能验证或反驳概念的例子' },
      { title: '检查与练习', body: '合上资料能否复述' },
    ]
    branches.forEach((branch, index) => {
      const branchNode = makeNode(branch.title)
      branchNode.body = branch.body
      nodes.push(branchNode)
      edges.push(makeEdge(root.id, branchNode.id))
      const bucket = usable.filter((_, itemIndex) => itemIndex % branches.length === index).slice(0, 3)
      const leaves = bucket.length ? bucket : [branch.body, '写下一个具体问题', '找一个反例']
      leaves.forEach((leaf) => {
        const leafNode = makeNode(String(leaf).slice(0, 60))
        nodes.push(leafNode)
        edges.push(makeEdge(branchNode.id, leafNode.id))
      })
    })
    return { nodes, edges, rootId: root.id }
  }

  const deterministicTidy = (parent, children) => {
    const edits = []
    const seen = new Set()
    for (const child of children) {
      const title = String(child.title || '').replace(/\s+/g, ' ').trim().slice(0, 160)
      if (!title || seen.has(title.toLowerCase())) continue
      seen.add(title.toLowerCase())
      if (title !== child.title) edits.push({ id: child.id, title })
    }
    const additions = []
    const existingTitles = new Set(children.map((child) => String(child.title || '').trim()))
    const standard = [
      { title: '关键方法', body: '把这一支落到可执行的动作' },
      { title: '例子', body: '用一个具体例子验证这一支' },
      { title: '易错点', body: '记录最容易混淆的一处' },
      { title: '练习', body: '设计一个能自测的问题' },
    ]
    for (const item of standard) {
      if (additions.length >= 3) break
      if (existingTitles.has(item.title)) continue
      additions.push({ ...makeNode(item.title), body: item.body })
    }
    return { edits, additions, parent }
  }

  const generateMindmap = async () => {
    setAiBusy(true)
    setAiError('')
    try {
      const seed = aiSeedText()
      if (!seed) throw new Error('还没有可用于生成的主题或笔记：先选中一个节点，或在笔记库写一篇笔记。')
      const focusTitle = selected?.title || graph.tree.root?.title || '知识结构'
      const data = await getJson({
        system: [
          '你是严谨的科研知识结构助手，只输出 JSON，不要 Markdown、不要解释。',
          '任务：把给定主题拆成层级清晰、具体可执行、可直接检查的知识子树。',
          '硬性要求：',
          '1. 总节点 12-24 个（含 1 个根），根标题就是主题本身；一级分支 4-6 个，整体至少 3 层。',
          '2. 每个一级分支下 3-5 个二级节点；关键二级节点再展开 1-3 个三级叶子。禁止只生成两层。',
          '3. 层级语义：一级=并列的知识模块；二级=模块内的步骤、要素或判断标准；三级=可执行动作、例子或检查项。',
          '4. 标题必须是具体名词短语或可执行动作，6-18 字；禁止「其他」「等等」「相关内容」「进一步研究」「概述」这类空话；不要重复标题。',
          '5. body 用一句 15-60 字的解释或可执行动作；没有把握就写空字符串，禁止编造数据、文献、作者或结论。',
          '6. 必须是一棵连通的树：除根外每个节点恰好一条入边，edges 的 from/to 必须存在于 nodes，不能出现孤岛或环。',
          '输出格式：{"title":"主题","root":"n1","nodes":[{"id":"n1","title":"...","body":"..."}],"edges":[{"from":"n1","to":"n2"}]}',
        ].join('\n'),
        messages: [{
          role: 'user',
          content: `请围绕「${focusTitle}」生成结构化子树。\n\n上下文：\n${seed.slice(0, 6000)}`,
        }],
        temperature: 0.25,
        maxTokens: 2200,
      })
      const raw = data?.json
      if (!raw || typeof raw !== 'object') throw new Error('AI 返回的内容不是有效 JSON，请重试或换一个模型。')
      if (!Array.isArray(raw.nodes) || raw.nodes.length < 6) {
        throw new Error(`AI 只返回了 ${Array.isArray(raw.nodes) ? raw.nodes.length : 0} 个节点，低于 6 个的最低可用结构（要求 12-24 个），已阻止空结果写入。请重试或换一个模型。`)
      }
      const limited = raw.nodes.slice(0, 60)
      const idMap = new Map()
      limited.forEach((node, index) => {
        const rawId = String(node?.id || `n${index + 1}`)
        if (!idMap.has(rawId)) idMap.set(rawId, uniqueId('ai'))
      })
      const nodes = limited.map((node, index) => {
        const rawId = String(node?.id || `n${index + 1}`)
        return {
          id: idMap.get(rawId),
          kind: 'text',
          title: String(node?.title || '').trim().slice(0, 160) || `节点 ${index + 1}`,
          body: String(node?.body || '').slice(0, 3000),
          x: 0, y: 0, w: 224, tone: 'neutral', roomId: null, color: '', free: false,
        }
      })
      const nodeIds = new Set(nodes.map((node) => node.id))
      const sourceEdges = (Array.isArray(raw.edges) ? raw.edges : []).map((edge) => ({
        from: idMap.get(String(edge?.from || '')),
        to: idMap.get(String(edge?.to || '')),
      })).filter((edge) => edge.from && edge.to && edge.from !== edge.to && nodeIds.has(edge.from) && nodeIds.has(edge.to))
      if (!sourceEdges.length) throw new Error('AI 返回的节点之间没有有效连线，无法组成树。请重试。')
      const requestedRoot = idMap.get(String(raw.root || ''))
      const rootCandidate = requestedRoot || nodes[0].id
      // 连通性校验：从根出发必须能到达所有节点，否则拒绝生成，避免画布出现孤岛。
      const childrenOf = new Map()
      for (const edge of sourceEdges) {
        if (!childrenOf.has(edge.from)) childrenOf.set(edge.from, [])
        childrenOf.get(edge.from).push(edge.to)
      }
      const seen = new Set([rootCandidate])
      const queue = [rootCandidate]
      while (queue.length) {
        const currentId = queue.shift()
        for (const childId of childrenOf.get(currentId) || []) {
          if (!seen.has(childId)) { seen.add(childId); queue.push(childId) }
        }
      }
      if (seen.size !== nodes.length) {
        throw new Error(`AI 返回的结构不连通（${nodes.length - seen.size} 个节点没有挂到根上），请重试。`)
      }
      const edges = sourceEdges.map((edge) => ({
        id: uniqueId('ai_edge'),
        from: edge.from,
        to: edge.to,
        label: '',
        type: 'related',
        manual: true,
        auto: false,
        bidirectional: false,
      }))
      const base = docRef.current
        ? attachFreeNode(docRef.current, selected?.id || '')
        : { ...emptyCanvasDoc(), rooms: Array.isArray(canvas?.rooms) ? canvas.rooms : [], activeRoomId: canvas?.activeRoomId || null, view: canvas?.view || { x: 0, y: 0, zoom: 1 } }
      const attachTo = selected?.id && base.nodes.some((node) => node.id === selected.id)
        ? selected.id
        : (base.nodes.length ? (graph.tree.root?.id || base.nodes[0].id) : '')
      const nextNodes = [...base.nodes, ...nodes]
      const nextEdges = [...base.edges, ...edges]
      if (attachTo) nextEdges.push(makeEdge(attachTo, rootCandidate))
      const ok = applyDoc({ ...base, nodes: nextNodes, edges: nextEdges }, {
        record: true,
        message: `AI 已生成 ${nodes.length} 个节点${selected ? `，挂在「${selected.title}」下` : ''}`,
      })
      if (!ok) throw new Error('导图节点数量超出上限，本次 AI 结果没有写入。请先删除部分节点再试。')
      if (!base.nodes.length) {
        setRootId(rootCandidate)
        setCollapsed(new Set())
      }
      setFocusId(rootCandidate)
      setFitSignal((value) => value + 1)
      if (raw.nodes.length > 60) showToast('AI 返回超过 60 个节点，只保留了前 60 个', 'warn')
    } catch (error) {
      const message = error?.message || 'AI 生成失败：没有得到可用结果'
      // 模型失败时用确定性规则兜底：优先保留 Markdown 标题层级；
      // 没有标题时把正文/最近笔记拆成结构化的四类分支，仍然经过自动布局，避免重叠。
      const fallbackSource = selected?.body
        || (notes[0] && String(notes[0].content || notes[0].body || ''))
        || selected?.title
        || graph.tree.root?.title
        || ''
      let fallbackOk = false
      try {
        let imported = null
        if (fallbackSource && /#{1,6}\s/iu.test(fallbackSource)) {
          const parsed = importMindmapFromMarkdown(fallbackSource, { maxNodes: 30 })
          if (parsed.nodes.length >= 2) imported = parsed
        }
        if (!imported) {
          imported = buildDeterministicSubtree(
            selected?.title || graph.tree.root?.title || '知识结构',
            fallbackSource,
          )
        }
        if (imported?.nodes?.length) {
          const base = docRef.current
            ? attachFreeNode(docRef.current, selected?.id || '')
            : { ...emptyCanvasDoc(), rooms: Array.isArray(canvas?.rooms) ? canvas.rooms : [], activeRoomId: canvas?.activeRoomId || null, view: canvas?.view || { x: 0, y: 0, zoom: 1 } }
          const attachTo = selected?.id && base.nodes.some((node) => node.id === selected.id)
            ? selected.id
            : (base.nodes.length ? (graph.tree.root?.id || base.nodes[0].id) : '')
          const nextNodes = [...base.nodes, ...imported.nodes]
          const nextEdges = [...base.edges, ...imported.edges]
          if (attachTo) nextEdges.push(makeEdge(attachTo, imported.rootId || imported.nodes[0].id))
          fallbackOk = applyDoc({ ...base, nodes: nextNodes, edges: nextEdges }, {
            record: true,
            message: `AI 不可用，已用确定性规则生成 ${imported.nodes.length} 个结构化节点`,
          })
          if (fallbackOk) {
            if (!base.nodes.length) {
              setRootId(imported.rootId || imported.nodes[0].id)
              setCollapsed(new Set())
            }
            setFocusId(imported.rootId || imported.nodes[0].id)
            setFitSignal((value) => value + 1)
            showToast(`模型暂时不可用，已按确定性规则生成兜底结构（${imported.nodes.length} 节点，自动布局不重叠）`, 'info', 6000)
          }
        }
      } catch { /* fallback 失败就交给下面的错误提示 */ }
      if (!fallbackOk) {
        setAiError(message)
        showToast(message, 'warn', 6000)
      }
    } finally {
      setAiBusy(false)
    }
  }

  // AI 整理当前节点：让模型把选中节点下的已有子节点改名/补正文，并补充少量缺口分支。
  // 只接受模型回传的已知 id 修改与新增分支，失败时不改动画布。
  const aiTidyNode = async () => {
    if (!selected) { showToast('先选中一个节点，再让它整理子分支', 'info'); return }
    if (!ensureEditable()) return
    setAiBusy(true)
    setAiError('')
    try {
      const children = (selected.children || []).slice(0, 14)
      if (!children.length) throw new Error('选中节点还没有子节点，先加几个分支再整理，或使用「AI 子树」生成。')
      const seed = [
        `选中节点：${selected.title}`,
        selected.body ? `节点说明：${String(selected.body).slice(0, 400)}` : '',
        '现有子节点（id 必须原样保留）：',
        ...children.map((child) => `- [${child.id}] ${child.title}${child.body ? `：${String(child.body).slice(0, 80)}` : ''}`),
      ].filter((line) => line !== '').join('\n')
      const data = await getJson({
        system: [
          '你是严谨的知识结构整理助手，只输出 JSON，不要 Markdown。',
          '任务：整理选中节点下的子分支——修正标题表述、补充简短 body 说明、并补充缺失的关键兄弟分支。',
          '硬性要求：',
          '1. refines 只允许引用输入中给出的 id，title 不能与输入相同但意思相近、更具体；每个 refines 必须带 10-40 字的 body 解释。',
          '2. additions 是新分支，3-6 个，具体名词或可执行动作，禁止空话；每个带一句话 body。',
          '3. 总数不超过 18 个分支。',
          '输出格式：{"refines":[{"id":"<原id>","title":"...","body":"..."}],"additions":[{"title":"...","body":"..."}]}',
        ].join('\n'),
        messages: [{ role: 'user', content: seed }],
        temperature: 0.35,
        maxTokens: 1800,
      })
      const raw = data?.json
      if (!raw || typeof raw !== 'object') throw new Error('AI 返回的内容不是有效 JSON，请重试。')
      const knownIds = new Set(children.map((child) => child.id))
      const refines = (Array.isArray(raw.refines) ? raw.refines : [])
        .map((item) => ({
          id: String(item?.id || ''),
          title: String(item?.title || '').trim().slice(0, 160),
          body: String(item?.body || '').slice(0, 1200),
        }))
        .filter((item) => knownIds.has(item.id) && item.title && item.title !== selected.id)
      const additions = (Array.isArray(raw.additions) ? raw.additions : [])
        .map((item) => makeNode(String(item?.title || '').trim().slice(0, 160) || '新分支'))
        .map((node, index) => ({ ...node, id: uniqueId('tidy'), body: String(raw.additions[index]?.body || '').slice(0, 1200) }))
        .slice(0, 6)
      if (!refines.length && !additions.length) throw new Error('AI 没有给出可应用的修改，画布未改变。')
      const current = docRef.current
      if (!current) return
      const refinedById = new Map(refines.map((item) => [item.id, item]))
      const nodes = [...current.nodes.map((node) => {
        const refined = refinedById.get(node.id)
        return refined ? { ...node, title: refined.title, body: refined.body } : node
      }), ...additions]
      const edges = [...current.edges, ...additions.map((node) => makeEdge(selected.id, node.id))]
      const ok = applyDoc({ ...current, nodes, edges }, {
        record: true,
        message: `AI 已整理：改写 ${refines.length} 个分支、新增 ${additions.length} 个分支`,
      })
      if (!ok) throw new Error('节点数量超出上限，本次整理没有写入。')
      setFitSignal((value) => value + 1)
    } catch (error) {
      const message = error?.message || 'AI 整理失败：没有得到可用结果'
      // 确定性兜底：修掉重复/空白标题，补齐 2-3 个标准分支。不编造具体知识内容。
      let fallbackOk = false
      try {
        const children = selected.children || []
        const draft = deterministicTidy(selected, children)
        const current = docRef.current
        if (current) {
          const editById = new Map(draft.edits.map((item) => [item.id, item]))
          const nodes = [
            ...current.nodes.map((node) => {
              const edit = editById.get(node.id)
              return edit ? { ...node, title: edit.title } : node
            }),
            ...draft.additions,
          ]
          const edges = [...current.edges, ...draft.additions.map((node) => makeEdge(selected.id, node.id))]
          fallbackOk = applyDoc({ ...current, nodes, edges }, {
            record: true,
            message: `AI 不可用，已用确定性规则整理：修正 ${draft.edits.length} 个标题、补充 ${draft.additions.length} 个分支`,
          })
          if (fallbackOk) {
            setAiError('')
            setFitSignal((value) => value + 1)
            showToast(`模型暂时不可用，已用确定性规则整理分支（自动布局不重叠）`, 'info', 6000)
          }
        }
      } catch { /* 兜底失败再显示错误 */ }
      if (!fallbackOk) {
        setAiError(message)
        showToast(message, 'warn', 6000)
      }
    } finally {
      setAiBusy(false)
    }
  }

const importMermaid = async (source = mermaidText) => {
    setMermaidBusy(true)
    try {
      const imported = importMindmapFromMermaid(source, { maxNodes: MAX_CANVAS_NODES })
      if (!imported.nodes.length) throw new Error('没有从 Mermaid 文本中识别到节点')
      const ok = importGraph(imported, { message: `已导入 ${imported.nodes.length} 个节点` })
      if (ok) {
        setMermaidOpen(false)
        if (imported.truncated) showToast(`Mermaid 节点超过 ${MAX_CANVAS_NODES} 个，只导入了前 ${MAX_CANVAS_NODES} 个`, 'warn')
      }
      return ok
    } catch (error) {
      showToast(error.message || 'Mermaid 导入失败', 'warn', 5000)
      return false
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
      const svgText = mindmapToSvg(layout, { theme: svgTheme, accent, numbers: paper ? nodeNumbers : null, citations: paper ? citationNumbers : null })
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
    const svg = mindmapToSvg(layout, { theme: svgTheme, accent, numbers: paper ? nodeNumbers : null, citations: paper ? citationNumbers : null })
    const win = window.open('', '_blank')
    if (!win) { showToast('浏览器拦截了打印窗口', 'warn'); return }
    win.document.write(`<!doctype html><title>思维导图</title><body style="margin:0">${svg}<script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body>`)
    win.document.close()
  }

  // 导出选中分支：MD / SVG / PNG，其它布局参数沿用当前结构。
  const exportBranch = async (kind) => {
    if (!selected) return
    const branch = restrictTreeToBranch(graph.tree, selected.id)
    if (!branch?.root) return
    const tree = collapseMindTree(branch, collapsed)
    const title = selected.title || '分支'
    const safeTitle = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'branch'
    const branchLayout = layoutMindMap(tree, { mode: mode === 'radial' || mode === 'balanced' ? 'balanced' : mode, width: 900, height: 560 })
    if (kind === 'md') {
      download(`${safeTitle}.md`, mindmapToMarkdown(tree), 'text/markdown;charset=utf-8')
      showToast('分支 Markdown 已导出', 'success')
      return
    }
    const svgText = mindmapToSvg(branchLayout, { theme: svgTheme, accent, numbers: paper ? numberMindTree(tree) : null })
    if (kind === 'svg') {
      download(`${safeTitle}.svg`, svgText, 'image/svg+xml;charset=utf-8')
      showToast('分支 SVG 已导出', 'success')
      return
    }
    try {
      const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }))
      const image = new Image()
      await new Promise((resolve, reject) => {
        image.onload = resolve
        image.onerror = () => reject(new Error('无法渲染分支导图'))
        image.src = url
      })
      const canvas = document.createElement('canvas')
      const scale = 2
      canvas.width = Math.min(6000, Math.max(1, image.naturalWidth || branchLayout.width) * scale)
      canvas.height = Math.min(6000, Math.max(1, image.naturalHeight || branchLayout.height) * scale)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      canvas.toBlob((blob) => {
        if (!blob) { showToast('分支 PNG 导出失败'); return }
        const href = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = href
        anchor.download = `${safeTitle}.png`
        anchor.click()
        URL.revokeObjectURL(href)
        showToast('分支 PNG 已导出', 'success')
      }, 'image/png')
    } catch (error) {
      showToast(error.message || '分支 PNG 导出失败', 'warn')
    }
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
    if (kind === 'svg') download(`${safeTitle}.svg`, mindmapToSvg(layout, { theme: svgTheme, accent, numbers: paper ? nodeNumbers : null, citations: paper ? citationNumbers : null }), 'image/svg+xml;charset=utf-8')
    showToast('思维导图已导出', 'success')
  }

  const generateFromNotes = () => {
    if (docRef.current) { showToast('已经有可编辑导图了，可直接继续编辑', 'info'); return false }
    if (!notes.length) { showToast('笔记库还没有内容，先写一篇笔记，或载入示例导图', 'info'); return false }
    const base = buildVaultDoc(notes)
    const next = {
      ...emptyCanvasDoc(),
      rooms: Array.isArray(canvas?.rooms) ? canvas.rooms : [],
      activeRoomId: canvas?.activeRoomId || null,
      view: canvas?.view || { x: 0, y: 0, zoom: 1 },
      nodes: base.nodes,
      edges: base.edges,
    }
    const ok = applyDoc(next, { record: false, message: '已从当前笔记生成可编辑导图' })
    if (ok) {
      setRootId(base.rootId)
      setCollapsed(new Set())
      setFocusId(base.rootId)
      setFocusMode(false)
      setStartDismissed(true)
      setFitSignal((value) => value + 1)
    }
    return ok
  }

  const loadSample = () => {
    if (docRef.current) { showToast('当前已有导图，示例仅在空态载入', 'info'); return false }
    const sample = buildSampleDoc()
    const next = {
      ...sample,
      rooms: Array.isArray(canvas?.rooms) ? canvas.rooms : [],
      activeRoomId: canvas?.activeRoomId || null,
      view: canvas?.view || { x: 0, y: 0, zoom: 1 },
    }
    const ok = applyDoc(next, { record: false, message: '已载入示例导图' })
    if (ok) {
      setRootId(sample.rootId)
      setCollapsed(new Set())
      setFocusId(sample.rootId)
      setFocusMode(false)
      setStartDismissed(true)
      setFitSignal((value) => value + 1)
    }
    return ok
  }

  const applyTemplate = (templateId) => {
    const template = templateId === 'blank' ? TEMPLATE_BLANK : MINDMAP_TEMPLATES.find((item) => item.id === templateId)
    const built = templateId === 'blank' ? buildBlankDoc() : buildTemplateDoc(templateId)
    if (!template || !built) { showToast('这个模板不存在，请刷新后重试', 'warn'); return }
    const current = docRef.current || emptyCanvasDoc()
    const next = {
      ...current,
      rooms: Array.isArray(canvas?.rooms) ? canvas.rooms : current.rooms || [],
      activeRoomId: canvas?.activeRoomId || current.activeRoomId || null,
      view: canvas?.view || current.view || { x: 0, y: 0, zoom: 1 },
      nodes: built.nodes,
      edges: built.edges,
    }
    // 套用模板走同一套 applyDoc：有旧导图时 ⌘Z 可以一键退回。
    const ok = applyDoc(next, { record: Boolean(docRef.current), message: `已套用「${template.name}」模板，⌘Z 可撤销` })
    if (!ok) return
    setRootId(built.rootId)
    setCollapsed(new Set())
    setFocusId(built.rootId)
    setFocusMode(false)
    setTemplateOpen(false)
    setWorkspace('map')
    setFitSignal((value) => value + 1)
  }

  const chooseTheme = (id) => {
    const theme = MAP_THEMES.find((item) => item.id === id)
    if (!theme) return
    setMapTheme(id)
    setAccent('')
    setMenu('')
    showToast(`已切换「${theme.label}」主题：${theme.desc}${id === 'academic' ? '；层级编号与引用标注已开启' : ''}`, 'success')
  }

  const toggleFocusMode = () => {
    if (focusMode) { setFocusMode(false); return }
    if (!focusId) { showToast('先选择一个节点，再进入专注模式', 'info'); return }
    setFocusMode(true)
    setMenu('')
  }

  const toggleFullscreen = async () => {
    const el = viewportRef.current
    if (!el) return
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (el.requestFullscreen) await el.requestFullscreen()
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen()
      else showToast('当前浏览器不支持全屏', 'warn')
    } catch {
      showToast('浏览器没有允许全屏，可尝试 F11 或系统全屏', 'warn')
    }
    setMenu('')
  }

  const applyNodeColor = (color) => {
    if (!selected) return
    if (!ensureEditable()) return
    if (commitNode(selected.id, { color }, { record: true })) {
      showToast(color ? '已更新节点颜色' : '已恢复默认颜色', 'success')
    }
    setColorPicker(false)
  }

  // 把一篇笔记挂成子节点：标题进节点，正文摘录进备注。
  const insertNoteInto = (note, parentId) => {
    if (!parentId || !note) return
    const title = String(note.title || note.name || '笔记').slice(0, 80)
    const id = addChildTo(parentId, title, { startEdit: false })
    if (!id) return
    const excerpt = String(note.body || note.content || '').slice(0, 600)
    if (excerpt) commitNode(id, { body: excerpt }, { record: true })
    showToast(`已插入「${title}」`, 'success')
  }

  const insertNoteSnippet = (note) => {
    const parentId = snippetMenu?.nodeId
    setSnippetMenu(null)
    insertNoteInto(note, parentId)
  }

  const onPickImage = async (file) => {
    const nodeId = imageTarget
    setImageTarget('')
    if (!file || !nodeId) return
    const readDataUrl = (blob) => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('这张图片读不出来'))
      reader.readAsDataURL(blob)
    })
    // 大图才降采样；小图直接读，少一层异步就有少一个失败点。
    const shrink = (dataUrl) => new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        try {
          const max = 720
          const scale = Math.min(1, max / Math.max(img.width, img.height))
          const w = Math.max(1, Math.round(img.width * scale))
          const h = Math.max(1, Math.round(img.height * scale))
          const canvas = document.createElement('canvas')
          canvas.width = w
          canvas.height = h
          canvas.getContext('2d')?.drawImage(img, 0, 0, w, h)
          resolve(canvas.toDataURL('image/jpeg', 0.82))
        } catch { resolve(dataUrl) }
      }
      img.onerror = () => resolve(dataUrl)
      img.src = dataUrl
    })
    try {
      let dataUrl = await readDataUrl(file)
      if (dataUrl.length > 260000) dataUrl = await shrink(dataUrl)
      if (!dataUrl) throw new Error('这张图片读不出来')
      if (commitNode(nodeId, { image: dataUrl }, { record: true })) {
        showToast('图片已插入节点', 'success')
      } else {
        showToast('没有改动（可能节点已不存在）', 'warn')
      }
    } catch (err) {
      showToast(err?.message || '插图失败', 'warn')
    }
  }

  const openNotePopup = () => {
    if (!selected) return
    if (!ensureEditable()) return
    setNoteDraft(selected.body || '')
    setColorPicker(false)
    setContextMenu(null)
    setNotePopup(true)
  }

  const saveNote = () => {
    if (!selected) return
    commitNode(selected.id, { body: noteDraft }, { record: true })
    setNotePopup(false)
    if (editTitle) setEditBody(noteDraft)
    showToast('备注已保存', 'success')
  }

  const revealNode = (id) => {
    if (!id) return
    const ancestors = ancestorIds(graph.tree.root, id) || []
    setCollapsed((current) => {
      const next = new Set(current)
      ancestors.forEach((ancestor) => next.delete(ancestor))
      next.delete(id)
      return next
    })
    setQuery('')
    setFocusId(id)
    setPendingCenterId(id)
    setMenu('')
    setContextMenu(null)
  }

  const setAsCenterById = (id) => {
    if (!id) return
    setRootId(id)
    setCollapsed(new Set())
    setFocusMode(false)
    setFitSignal((value) => value + 1)
    setContextMenu(null)
  }

  const setAsCenter = () => {
    if (!selected) return
    setAsCenterById(selected.id)
  }

  const copyNodeText = (id) => {
    const node = docRef.current?.nodes.find((item) => item.id === id) || layout.nodes.find((item) => item.id === id)
    const title = String(node?.title || '').trim()
    try { navigator.clipboard?.writeText(title) } catch { /* ignore */ }
    showToast(title ? '已复制节点文字' : '这个节点还没有文字', title ? 'success' : 'warn')
  }

  // 大纲右键里的「导出分支 Markdown」：不依赖当前选中态，直接按节点 id 取这一支。
  const exportBranchById = (id) => {
    if (!id) return
    const branch = restrictTreeToBranch(graph.tree, id)
    if (!branch?.root) return
    const tree = collapseMindTree(branch, collapsed)
    const title = branch.root.title || '分支'
    const safeTitle = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'branch'
    download(`${safeTitle}.md`, mindmapToMarkdown(tree), 'text/markdown;charset=utf-8')
    showToast('分支 Markdown 已导出', 'success')
  }

  const openNodeContextMenu = (event, node) => {
    event.preventDefault()
    event.stopPropagation()
    setFocusId(node.id)
    setColorPicker(false)
    setNotePopup(false)
    // client 坐标交给 portal 菜单使用：菜单挂在 body 上，不受画布 overflow 裁切。
    setContextMenu({
      id: node.id,
      x: event.clientX,
      y: event.clientY,
    })
  }

  const openCanvasContextMenu = (event) => {
    event.preventDefault()
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const { zoom: currentZoom, pan: currentPan } = viewRef.current
    setContextMenu({
      id: '',
      x: event.clientX,
      y: event.clientY,
      worldX: (event.clientX - rect.left - currentPan.x) / currentZoom,
      worldY: (event.clientY - rect.top - currentPan.y) / currentZoom,
    })
  }

  if (status === 'loading') return <div className="mindmap-loading"><Spinner size={18} /> 正在准备思维导图…</div>

  const inlineNode = inlineEdit ? layout.nodes.find((node) => node.id === inlineEdit.id) : null
  const dropHint = draggingNode
    ? dragTarget
      ? (dragTarget.zone === 'before'
        ? '松开：插入到目标节点之前（⌥ 调整层级）'
        : dragTarget.zone === 'after'
          ? '松开：插入到目标节点之后（⌥ 调整层级）'
          : '松开：成为目标节点的子节点（⌥ 调整层级）')
      : '松开：就放在这里（自由拖动）'
    : ''
  const selectedVisible = Boolean(selected?.visible)
  const selectedBox = selected ? nodeBox(selected) : null
  const selectedScreenX = selected ? pan.x + selected.x * zoom : 0
  const selectedScreenY = selected ? pan.y + selected.y * zoom : 0
  const floatLeft = selected ? Math.max(124, Math.min(size.width - 124, selectedScreenX)) : 0
  const floatAbove = selected ? selectedScreenY - (selectedBox.h * zoom) / 2 - 56 : 0
  const floatTop = selected
    ? (floatAbove > 10 ? Math.min(size.height - 80, floatAbove) : Math.min(size.height - 80, selectedScreenY + (selectedBox.h * zoom) / 2 + 50))
    : 0
  const showFloatBar = selectedVisible && !inlineEdit && !draggingNode && !panning && !contextMenu
  const menuModeLabel = MODES.find((item) => item.id === mode)?.label || '结构'
  const showMap = workspace === 'map'
  const showOutline = workspace === 'outline'
  const heavyMap = visible.length > 300
  const activeEntry = library.docs.find((item) => item.id === library.activeId) || null
  const docCount = library.docs.length
  const docTitle = activeEntry?.name || graph.tree.root?.title || '思维导图'

  return (
    <div className={`mindmap-view mm-workspace-${workspace}`}>
      <input ref={embedImageRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden onChange={embedImage} />
      <input ref={embedDocRef} type="file" accept=".md,.markdown,.txt,.csv,.json,text/markdown,text/plain,text/csv,application/json" hidden onChange={embedDoc} />
      <header className="mindmap-head mm-head">
        <div className="mm-head-title">
          <span className="ui-mono">MIND MAP</span>
          <div className="mm-doc-title-row">
            <div className="mindmap-menu-wrap" ref={docsMenuRef}>
              <button
                type="button"
                className="mm-doc-title-btn"
                onClick={() => setMenu(menu === 'docs' ? '' : 'docs')}
                aria-expanded={menu === 'docs'}
                aria-label="导图文档"
                title="切换 / 新建 / 重命名 / 删除导图"
              >
                <strong title={docTitle}>{docTitle}</strong>
                <ChevronDown size={13} />
              </button>
            </div>
            <span
              className="mm-sync-chip"
              title={cloudSync.status === 'offline'
                ? `云端同步暂停：${cloudSync.lastError || '网络不可用'}；本地内容已保留，联网后自动补传`
                : cloudSync.status === 'synced'
                  ? `已同步到云端 · ${(cloudSync.lastSyncedAt || '').slice(11, 19)}`
                  : `待上传 ${cloudSync.queued} 项`}
              aria-live="polite"
            >
              <i className={`mm-sync-dot is-${cloudSync.status || 'idle'}`} aria-hidden="true" />
              {cloudSync.status === 'offline' ? '离线待传' : cloudSync.queued ? `待传 ${cloudSync.queued}` : cloudSync.status === 'synced' ? '已同步' : '同步中'}
            </span>
            <button type="button" className="mm-doc-new" onClick={() => setDocDialog({ mode: 'new', name: '', templateId: 'blank' })} title="新建导图" aria-label="新建导图">
              <FilePlus2 size={14} />
            </button>
            {activeSession && activeEntry ? (
              <button
                type="button"
                className="mm-doc-new"
                title={`关联到当前会话：${activeSession.title}`}
                aria-label="关联到当前会话"
                onClick={() => {
                  addSessionArtifact({ kind: 'mindmap', id: activeEntry.id, title: docTitle, view: 'mindmap', payload: { docId: activeEntry.id } })
                  showToast('已关联到当前会话', 'success')
                }}
              >
                <Link2 size={13} />
              </button>
            ) : null}
          </div>
          <span className="mm-doc-meta">{docCount > 0 ? `${docCount} 份导图` : '还没有导图'} · 自动保存{saving ? '中…' : ''}</span>
        </div>
        <div className="mindmap-controls mm-controls">
          <div className="mindmap-workspaces" role="tablist" aria-label="工作模式">
            {WORKSPACES.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  title={item.label}
                  aria-selected={workspace === item.id}
                  className={workspace === item.id ? 'is-on' : ''}
                  onClick={() => switchWorkspace(item.id)}
                ><Icon size={12} /><span>{item.label}</span></button>
              )
            })}
          </div>

          <div className="mindmap-search-wrap" ref={searchWrapRef}>
            <label className="mindmap-search">
              <Search size={13} />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter' && searchMatches[0]) { event.preventDefault(); revealNode(searchMatches[0].id) }
                  else if (event.key === 'Escape') { event.preventDefault(); setQuery(''); event.target.blur() }
                }}
                placeholder="搜索节点…"
                aria-label="搜索节点"
              />
              {query ? <button type="button" className="mindmap-search-clear" onClick={() => setQuery('')} aria-label="清空搜索"><X size={11} /></button> : null}
            </label>
          </div>

          {showMap ? (
            <>
              <div className="mindmap-menu-wrap" ref={structureMenuRef}>
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={() => setMenu(menu === 'structure' ? '' : 'structure')}
                  icon={<FolderTree size={12} />}
                  aria-expanded={menu === 'structure'}
                >{menuModeLabel}<ChevronDown size={11} /></Btn>
              </div>

              <button
                type="button"
                className={`mindmap-layout-toggle${manualLayout ? ' is-on' : ''}`}
                onClick={toggleManualLayout}
                title={manualLayout ? '当前为手动排布，点击恢复自动布局' : '手动排布：节点可自由拖动定位'}
                aria-pressed={manualLayout}
              ><PenTool size={13} /><span>{manualLayout ? '手动' : '排布'}</span></button>

              <div className="mindmap-zoom" role="group" aria-label="缩放">
                <IconBtn label="缩小" onClick={() => zoomBy(0.86)}><ZoomOut size={14} /></IconBtn>
                <button type="button" className="mindmap-zoom-value" onClick={resetView} title="点击恢复 100%">{Math.round(zoom * 100)}%</button>
                <IconBtn label="放大" onClick={() => zoomBy(1.16)}><ZoomIn size={14} /></IconBtn>
              </div>
              <IconBtn label="适配视图" onClick={() => fitView({ resetTree: true })}><Maximize2 size={14} /></IconBtn>
            </>
          ) : null}

          <div className="mm-tool-group">
            <Btn
              size="sm"
              variant="ghost"
              onClick={() => { setMenu(''); setTemplateOpen(true) }}
              icon={<LayoutTemplate size={12} />}
            >模板</Btn>
            <div className="mindmap-menu-wrap" ref={exportMenuRef}>
              <Btn
                size="sm"
                variant="ghost"
                onClick={() => setMenu(menu === 'export' ? '' : 'export')}
                icon={<Download size={12} />}
                aria-expanded={menu === 'export'}
                disabled={!graph.tree.root}
              >导出<ChevronDown size={11} /></Btn>
            </div>
            <Btn
              size="sm"
              variant="ghost"
              onClick={() => { setMenu(''); generateMindmap() }}
              icon={<Sparkles size={12} />}
              disabled={aiBusy}
            >{aiBusy ? '生成中…' : 'AI 子树'}</Btn>
            <div className="mindmap-menu-wrap" ref={moreMenuRef}>
              <Btn
                size="sm"
                variant="ghost"
                onClick={() => setMenu(menu.startsWith('more') ? '' : 'more')}
                icon={<Menu size={12} />}
                aria-expanded={menu.startsWith('more')}
                aria-label="更多操作"
              ><ChevronDown size={11} /></Btn>
            </div>
          </div>
        </div>
      </header>

      <PortalMenu
        open={menu === 'docs'}
        anchorRef={docsMenuRef}
        align="start"
        width={320}
        className="mindmap-menu mm-doc-menu"
        ariaLabel="导图文档"
      >
        <div className="mindmap-menu-label"><FolderTree size={11} /><span>导图文档</span><em className="mm-doc-count">{docCount}</em></div>
        <div className="mm-doc-list">
          {library.docs.map((entry) => (
            <div key={entry.id} className={`mm-doc-row ${entry.id === library.activeId ? 'is-on' : ''}`}>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={entry.id === library.activeId}
                className="mm-doc-main"
                onClick={() => switchDocument(entry.id)}
                title={entry.name}
              >
                <span className="mm-doc-check">{entry.id === library.activeId ? '✓' : ''}</span>
                <span className="mm-doc-copy"><b>{entry.name}</b><em>{entry.updatedAt ? new Date(entry.updatedAt).toLocaleDateString('zh-CN') : '—'}</em></span>
              </button>
              <button type="button" className="mm-doc-act" title="重命名" aria-label={`重命名 ${entry.name}`} onClick={() => { setMenu(''); setDocDialog({ mode: 'rename', id: entry.id, name: entry.name }) }}><Pencil size={11} /></button>
              <button type="button" className="mm-doc-act is-danger" title="删除" aria-label={`删除 ${entry.name}`} onClick={() => { setMenu(''); setDeleteTarget({ id: entry.id, name: entry.name }) }}><Trash2 size={11} /></button>
            </div>
          ))}
          {library.docs.length === 0 ? <div className="mindmap-context-label">还没有导图，先新建一份</div> : null}
        </div>
        <div className="mindmap-menu-sep" />
        <button type="button" onClick={() => { setMenu(''); setDocDialog({ mode: 'new', name: '', templateId: 'blank' }) }}><FilePlus2 size={12} /><span>新建导图…</span></button>
        <button type="button" onClick={() => { setMenu(''); switchWorkspace('split') }} disabled={library.docs.length === 0}><Columns2 size={12} /><span>分屏对照两份导图</span></button>
        <button type="button" onClick={() => { setMenu(''); setDocDialog({ mode: 'new', name: '', templateId: MINDMAP_TEMPLATES[0]?.id }) }}><LayoutTemplate size={12} /><span>从模板新建…</span></button>
      </PortalMenu>

      <PortalMenu
        open={(showMap || showOutline) && Boolean(query.trim())}
        anchorRef={searchWrapRef}
        align="start"
        width={264}
        className="mindmap-search-results"
        role="listbox"
        ariaLabel="搜索结果"
      >
        {searchMatches.length ? searchMatches.map((item) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={item.id === focusId}
            className={item.id === focusId ? 'is-on' : ''}
            style={{ paddingLeft: 10 + Math.min(6, item.depth) * 10 }}
            onClick={() => revealNode(item.id)}
          >
            <span className="mindmap-search-title">{item.title}</span>
            <span className="mindmap-search-depth">{item.free ? '浮动' : `L${item.depth}`}</span>
          </button>
        )) : <div className="mindmap-search-empty">没有匹配节点</div>}
      </PortalMenu>

      <PortalMenu
        open={menu === 'export'}
        anchorRef={exportMenuRef}
        className="mindmap-menu mindmap-menu-wide"
        ariaLabel="导出"
      >
        {[
          ['md', 'Markdown（层级标题）'], ['opml', 'OPML（幕布 / 大纲工具）'], ['mmd', 'Mermaid'],
          ['mm', 'FreeMind（.mm）'], ['xmind', 'XMind（.xmind）'], ['svg', 'SVG 矢量图'],
          ['png', 'PNG 图片'], ['pdf', 'PDF 打印'],
        ].map(([kind, label]) => (
          <button key={kind} type="button" onClick={() => { setMenu(''); if (kind === 'png') exportPng(); else if (kind === 'pdf') exportPrintPdf(); else exportPayload(kind) }}>
            <Download size={12} /><span>{label}</span>
          </button>
        ))}
      </PortalMenu>

      <PortalMenu
        open={menu === 'structure'}
        anchorRef={structureMenuRef}
        className="mindmap-menu mindmap-structure-menu"
        ariaLabel="布局结构"
      >
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitemradio"
            aria-checked={mode === item.id}
            className={mode === item.id ? 'is-on' : ''}
            onClick={() => { setMode(item.id); setMenu('') }}
          ><span>{item.label}</span><span className="mindmap-menu-check">{mode === item.id ? '✓' : ''}</span></button>
        ))}
        {MODES.length ? <div className="mindmap-menu-sep" /> : null}
        <button
          type="button"
          className={manualLayout ? 'is-on' : ''}
          onClick={() => { toggleManualLayout(); setMenu('') }}
        ><PenTool size={12} /><span>手动排布（自由拖拽）</span><span className="mindmap-menu-check">{manualLayout ? '✓' : ''}</span></button>
        {manualLayout ? (
          <button type="button" onClick={() => { exitManualLayout(); setMenu('') }}><RefreshCw size={12} /><span>恢复自动布局</span></button>
        ) : null}
      </PortalMenu>

      <PortalMenu
        open={menu === 'more'}
        anchorRef={moreMenuRef}
        className="mindmap-menu mindmap-menu-wide"
        ariaLabel="更多操作"
      >
        {showMap ? <button type="button" className={focusMode ? 'is-on' : ''} onClick={() => { toggleFocusMode(); setMenu('') }}><Eye size={12} /><span>专注模式</span></button> : null}
        {showMap ? <button type="button" disabled={!selected || readOnly} onClick={() => { setMenu(''); aiTidyNode() }}><Sparkles size={12} /><span>AI 整理当前节点</span></button> : null}
        {showMap ? <button type="button" onClick={() => { setMenu(''); toggleFullscreen() }}>{fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}<span>{fullscreen ? '退出全屏' : '全屏'}</span></button> : null}
        <div className="mindmap-menu-label"><Palette size={11} /><span>脑图主题</span></div>
        {MAP_THEMES.map((theme) => (
          <button
            key={theme.id}
            type="button"
            className={mapTheme === theme.id ? 'is-on' : ''}
            onClick={() => chooseTheme(theme.id)}
          >
            <span className={`mm-theme-dot is-${theme.id}`} aria-hidden="true" />
            <span className="mm-theme-copy">{theme.label}<em>{theme.desc}</em></span>
            <span className="mindmap-menu-check">{mapTheme === theme.id ? '✓' : ''}</span>
          </button>
        ))}
        <div className="mindmap-menu-sep" />
        <button type="button" onClick={() => { setMenu(''); undo() }} disabled={!history.length}><Undo2 size={12} /><span>撤销</span></button>
        <button type="button" onClick={() => { setMenu(''); redo() }} disabled={!future.length}><Redo2 size={12} /><span>重做</span></button>
        <div className="mindmap-menu-sep" />
        <button type="button" onClick={() => setMenu('more-import')}><Download size={12} /><span>导入…</span></button>
        {showMap ? <button type="button" onClick={() => { setMenu(''); expandAll() }}><Plus size={12} /><span>展开全部分支</span></button> : null}
        {showMap ? <button type="button" onClick={() => { setMenu(''); collapseAll() }}><Minimize2 size={12} /><span>折叠全部分支</span></button> : null}
        <div className="mindmap-menu-sep" />
        <button type="button" onClick={() => { setMenu(''); setHelpOpen(true) }}><HelpCircle size={12} /><span>帮助与快捷键</span></button>
      </PortalMenu>

      <PortalMenu
        open={menu === 'more-import'}
        anchorRef={moreMenuRef}
        className="mindmap-menu mindmap-menu-wide"
        ariaLabel="导入"
      >
        <button type="button" className="mindmap-menu-back" onClick={() => setMenu('more')}><ChevronLeft size={12} /><span>返回</span></button>
        <button type="button" onClick={() => { setMenu(''); importNote() }} disabled={busy}><FolderTree size={12} /><span>笔记层级</span></button>
        <button type="button" onClick={() => { setMenu(''); setWorkspace('mermaid') }}><FileCode2 size={12} /><span>Mermaid 工作台</span></button>
        <button type="button" onClick={() => { setMenu(''); setMermaidOpen(true) }}><FileCode2 size={12} /><span>XMind / FreeMind 文件</span></button>
      </PortalMenu>

      {showOutline ? (
        <OutlineView
          tree={graph.tree}
          collapsed={collapsed}
          focusId={focusId}
          readOnly={readOnly}
          onSelect={revealNode}
          onToggle={toggle}
          onToggleMany={toggleMany}
          onRename={(id, title) => {
            const ok = commitNode(id, { title }, { record: true })
            if (ok && id === focusId) setEditTitle(title)
            return ok
          }}
          onAddChild={(id) => {
            setCollapsed((current) => {
              const next = new Set(current)
              next.delete(id)
              return next
            })
            return addChildTo(id, '新主题', { startEdit: false })
          }}
          onAddSibling={(id) => addSiblingTo(id, '新主题', { startEdit: false })}
          onDelete={(id) => deleteNodes([id])}
          onDeleteMany={deleteNodes}
          onIndent={indentNode}
          onOutdent={outdentNode}
          onMoveMany={moveNodes}
          onPaste={pasteOutline}
          onRequestEditable={makeEditable}
          onEmbedImage={(id) => pickEmbed('image', id)}
          onEmbedDoc={(id) => pickEmbed('doc', id)}
          onRemoveEmbed={removeEmbed}
          onSetColor={(id, color) => { if (commitNode(id, { color }, { record: true })) showToast(color ? '已更新节点颜色' : '已恢复默认颜色', 'success') }}
          onCopyText={copyNodeText}
          onExportBranch={exportBranchById}
          onSetCenter={setAsCenterById}
          onInsertNote={insertNoteInto}
          notes={notes}
          colors={ACCENTS}
          emptyState={(
            <EmptyState
              icon={<ListTree size={22} />}
              title="从一条大纲开始"
              desc="像幕布一样逐条记录，Tab 降级、Enter 新建同级；随时一键切换成脑图。"
              actions={(
                <>
                  <Btn variant="primary" onClick={() => applyTemplate('blank')} icon={<Plus size={12} />}>新建空白导图</Btn>
                  <Btn variant="ghost" onClick={() => setTemplateOpen(true)} icon={<LayoutTemplate size={12} />}>模板库</Btn>
                  {notes.length ? <Btn variant="ghost" onClick={generateFromNotes} icon={<Sparkles size={12} />}>从当前笔记生成</Btn> : null}
                  <Btn variant="ghost" onClick={loadSample}>载入示例</Btn>
                </>
              )}
            />
          )}
        />
      ) : workspace === 'free' ? (
<ExcalidrawCanvas
          ref={excalidrawRef}
          layout={layout}
          doc={doc}
          tree={graph.tree}
          theme={currentTheme()}
          selectedId={focusId}
          onSync={syncCanvasToMap}
          showToast={showToast}
        />
      ) : workspace === 'mermaid' ? (
        <MermaidStudio
          tree={graph.tree}
          readOnly={false}
          busy={mermaidBusy}
          onImportSource={async (source) => {
            const ok = await importMermaid(source)
            if (ok) {
              setWorkspace('map')
              setFitSignal((value) => value + 1)
            }
          }}
          onRequestFile={() => setMermaidOpen(true)}
          showToast={showToast}
        />
      ) : workspace === 'split' ? (
        <SplitView
          library={library}
          activeId={library.activeId}
          getDocBody={getDocBody}
          onSwitch={(id) => switchDocument(id)}
          onCreate={() => setDocDialog({ mode: 'new', name: '', templateId: 'blank' })}
          onLink={linkDocuments}
          onSingle={(id) => { if (id && id !== activeDocIdRef.current) switchDocument(id); setWorkspace('map') }}
          showToast={showToast}
        />
      ) : (
      <div className={`mindmap-body${selected ? ' has-inspector' : ''}`}>
        <div
          className={`mindmap-viewport mm-theme-${mapTheme}${panning ? ' is-panning' : ''}`}
          ref={viewportRef}
          onPointerDown={panStart}
          onPointerMove={panMove}
          onPointerUp={panEnd}
          onPointerLeave={panEnd}
          onContextMenu={openCanvasContextMenu}
        >
          {!hasSource ? (
            <div className="mindmap-empty" onPointerDown={(event) => event.stopPropagation()}>
              <EmptyState
                icon={<Plus size={22} />}
                title="从一张空白导图开始"
                desc="可以把当前笔记的组织结构一键变成导图，也可以先载入示例熟悉操作。"
                actions={(
                  <>
                    <Btn variant="primary" onClick={generateFromNotes} icon={<Sparkles size={12} />}>从当前笔记生成</Btn>
                    <Btn variant="ghost" onClick={() => setTemplateOpen(true)} icon={<LayoutTemplate size={12} />}>模板库</Btn>
                    <Btn variant="ghost" onClick={loadSample}>载入示例</Btn>
                  </>
                )}
              />
            </div>
          ) : (
            <svg
              className={`mindmap-svg${selected ? ' has-selection' : ''} mm-theme-${mapTheme}${heavyMap ? ' is-heavy' : ''}`}
              ref={svgRef}
              style={accent ? { '--mindmap-accent': accent, '--mm-root': accent } : undefined}
              width={size.width}
              height={size.height}
              role="img"
              aria-label={`${graph.tree.root?.title || '知识'}思维导图`}
            >
              <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
                {layout.edges.map((edge) => (
                  <path
                    key={`${edge.from}-${edge.to}`}
                    className={`mindmap-edge depth-${Math.min(5, edge.depth)} ${branchClass(edge.branch)}${selected && (edge.from === selected.id || edge.to === selected.id || (selectedPath.has(edge.from) && selectedPath.has(edge.to))) ? ' is-active' : ''}`}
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
                  const lineStart = -((lines.length - 1) * lineHeight) / 2 + 4
                  const inlineHidden = inlineEdit?.id === node.id
                  const zone = dragTarget?.id === node.id ? dragTarget.zone : ''
                  return (
                    <g
                      key={node.id}
                      data-node-id={node.id}
                      className={`mindmap-node depth-${Math.min(4, node.depth)} ${branchClass(node.branch)}${node.id === selected?.id ? ' is-selected' : ''}${selectedPath.has(node.id) ? ' is-path' : ''}${node.free ? ' is-free' : ''}${draggingNode === node.id ? ' is-dragging' : ''}${inlineHidden ? ' is-editing' : ''}${zone === 'child' ? ' is-drop-child' : ''}${zone === 'before' || zone === 'after' ? ' is-drop-sibling' : ''}`}
                      style={{ transform: `translate(${node.x}px, ${node.y}px)`, '--node-color': node.color || undefined }}
                      tabIndex={0}
                      role="button"
                      aria-label={`${node.title}，${node.children.length} 个子节点${node.free ? '，浮动主题' : ''}`}
                      aria-pressed={node.id === selected?.id}
                      onPointerDown={(event) => onNodeDown(event, node)}
                      onClick={() => {
                        if (suppressNodeClickRef.current) { suppressNodeClickRef.current = false; return }
                        setFocusId(node.id); setContextMenu(null); setColorPicker(false); setNotePopup(false)
                      }}
                      onDoubleClick={(event) => { event.stopPropagation(); startInlineEdit(node.id) }}
                      onContextMenu={(event) => openNodeContextMenu(event, node)}
                      onFocus={() => setFocusId(node.id)}
                    >
                      {node.image ? (
                        <>
                          <defs>
                            <clipPath id={`mm-img-${String(node.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)}`}>
                              <rect x={-box.w / 2} y={-box.h / 2} width={box.w} height={box.h} rx={box.r} />
                            </clipPath>
                          </defs>
                        </>
                      ) : null}
                      {node.attachment ? (
                        <text className="mindmap-node-attach" x={-box.w / 2 + 7} y={box.h / 2 - 6} aria-label={`嵌入文稿 ${node.attachment.name}`}>📎</text>
                      ) : null}
                      {node.id === selected?.id ? (
                        <rect className="mindmap-card-ring" x={-box.w / 2 - 4} y={-box.h / 2 - 4} width={box.w + 8} height={box.h + 8} rx={box.r + 4} />
                      ) : null}
                      {docImages.get(node.id) ? (
                        <image
                          className="mindmap-node-thumb"
                          href={docImages.get(node.id)}
                          x={-box.w / 2 + 6}
                          y={-box.h / 2 + 6}
                          width={Math.min(26, box.h - 12)}
                          height={Math.min(26, box.h - 12)}
                          preserveAspectRatio="xMidYMid slice"
                        />
                      ) : null}
                      {heavyMap ? (
                        <rect x={-box.w / 2} y={-box.h / 2} width={box.w} height={box.h} rx={box.r} className="mindmap-card" />
                      ) : (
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
                      )}
                      {node.image ? (
                        <image
                          href={node.image}
                          x={-box.w / 2}
                          y={-box.h / 2}
                          width={box.w}
                          height={box.h}
                          preserveAspectRatio="xMidYMid slice"
                          clipPath={`url(#mm-img-${String(node.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)})`}
                          opacity="0.5"
                          style={{ pointerEvents: 'none' }}
                        />
                      ) : null}
                      {paper && nodeNumbers.get(node.id) ? (
                        <text className="mindmap-node-number" x={-box.w / 2} y={-box.h / 2 - 6}>{nodeNumbers.get(node.id)}</text>
                      ) : null}
                      {paper && citationNumbers.has(node.id) ? (
                        <text className="mindmap-cite" x={box.w / 2 - 7} y={-box.h / 2 + 12} textAnchor="end">[{citationNumbers.get(node.id)}]</text>
                      ) : null}
                      {!inlineHidden ? (
                        <text className={`mindmap-title${isRoot ? ' is-root' : ''}`} textAnchor="middle">
                          {lines.map((line, index) => <tspan key={index} x={0} y={lineStart + index * lineHeight}>{line}</tspan>)}
                        </text>
                      ) : null}
                      {node.children.length > 0 && (
                        <g className="mindmap-toggle" transform={`translate(${box.w / 2} 0)`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); toggle(node.id) }}>
                          <circle r="9" />
                          <text y="3.5" textAnchor="middle">{node.collapsed ? '+' : '−'}</text>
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

          {hasSource && !doc && notes.length > 0 && !startDismissed && !selected ? (
            <div className="mindmap-start-card" onPointerDown={(event) => event.stopPropagation()}>
              <div className="mindmap-start-copy">
                <strong>把笔记变成导图</strong>
                <span>当前是只读预览，生成后可编辑并自动保存。</span>
              </div>
              <div className="mindmap-start-actions">
                <Btn size="sm" variant="primary" onClick={generateFromNotes} icon={<Sparkles size={12} />}>从当前笔记生成</Btn>
                <Btn size="sm" variant="ghost" onClick={loadSample}>载入示例</Btn>
                <IconBtn label="关闭提示" onClick={() => setStartDismissed(true)}><X size={12} /></IconBtn>
              </div>
            </div>
          ) : null}

          {focusMode ? (
            <div className="mindmap-focus-chip" onPointerDown={(event) => event.stopPropagation()}>
              <Eye size={12} />
              <span>专注：{selected?.title || '当前分支'}</span>
              <button type="button" onClick={() => setFocusMode(false)} aria-label="退出专注模式"><X size={11} /></button>
            </div>
          ) : null}

          {fullscreen ? (
            <div className="mindmap-fs-controls" onPointerDown={(event) => event.stopPropagation()}>
              <button type="button" onClick={() => zoomBy(0.86)} aria-label="缩小">−</button>
              <button type="button" onClick={resetView} title="恢复 100%">{Math.round(zoom * 100)}%</button>
              <button type="button" onClick={() => zoomBy(1.16)} aria-label="放大">+</button>
              <button type="button" onClick={() => fitView()} aria-label="适配视图"><Maximize2 size={13} /></button>
              <button type="button" onClick={toggleFullscreen} aria-label="退出全屏"><Minimize2 size={13} /></button>
            </div>
          ) : null}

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

          {aiBusy ? (
            <div className="mindmap-ai-chip" role="status" onPointerDown={(event) => event.stopPropagation()}>
              <Spinner size={12} /> AI 正在生成结构化子树…
            </div>
          ) : null}

          {aiError ? (
            <div className="mindmap-ai-error" role="alert" onPointerDown={(event) => event.stopPropagation()}>
              <div className="mindmap-ai-error-copy">
                <strong>AI 没有生成可用结果</strong>
                <span>{aiError}</span>
              </div>
              <div className="mindmap-ai-error-actions">
                <Btn size="sm" variant="primary" onClick={generateMindmap} disabled={aiBusy} icon={<Sparkles size={11} />}>重试</Btn>
                <Btn size="sm" variant="ghost" onClick={() => setAiError('')}>关闭</Btn>
              </div>
            </div>
          ) : null}

          {showFloatBar ? (
            <div
              className="mindmap-floatbar"
              style={{ left: floatLeft, top: floatTop }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="mindmap-floatbar-main" role="toolbar" aria-label="节点操作">
                <button type="button" onClick={() => addChildTo(selected.id)} disabled={readOnly} title="添加子级"><Plus size={13} /><span>子级</span></button>
                <button type="button" onClick={() => addSiblingTo(selected.id)} disabled={readOnly} title="添加同级"><Plus size={13} /><span>同级</span></button>
                <button type="button" onClick={() => setColorPicker((value) => !value)} disabled={readOnly} title="节点颜色" className={colorPicker ? 'is-on' : ''}><Palette size={13} /><span>颜色</span></button>
                <button type="button" onClick={openNotePopup} disabled={readOnly} title="编辑备注"><MessageSquare size={13} /><span>备注</span></button>
                <button type="button" onClick={() => deleteNode(selected.id)} disabled={readOnly || selected.depth === 0} title="删除节点"><Trash2 size={13} /><span>删除</span></button>
              </div>
              {colorPicker ? (
                <div className="mindmap-color-pop" role="group" aria-label="节点颜色">
                  <button type="button" className={`mindmap-color-default${!selected.color ? ' is-on' : ''}`} onClick={() => applyNodeColor('')}>默认</button>
                  {ACCENTS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={selected.color === color ? 'is-on' : ''}
                      style={{ background: color }}
                      onClick={() => applyNodeColor(color)}
                      aria-label={`节点颜色 ${color}`}
                    />
                  ))}
                </div>
              ) : null}
              {notePopup ? (
                <div className="mindmap-note-pop">
                  <label className="ui-field"><span className="ui-field-label">备注</span><textarea ref={noteAreaRef} className="ui-textarea" rows={4} maxLength={3000} value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} /></label>
                  <div className="ui-row">
                    <Btn size="sm" variant="primary" onClick={saveNote}>保存</Btn>
                    <Btn size="sm" variant="ghost" onClick={() => setNotePopup(false)}>取消</Btn>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <PortalMenu
            open={Boolean(contextMenu)}
            point={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
            className="mindmap-context"
            ariaLabel={contextMenu?.id ? '节点菜单' : '画布菜单'}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {contextMenu?.id ? (
              <>
                <div className="mindmap-context-title">{selected?.title || '节点'}</div>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); startInlineEdit(contextMenu.id) }}>编辑标题</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); addChildTo(contextMenu.id) }} disabled={readOnly}>加子级</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); addSiblingTo(contextMenu.id) }} disabled={readOnly}>加同级</button>
                <button type="button" role="menuitem" onClick={openNotePopup} disabled={readOnly}>编辑备注</button>
<button type="button" role="menuitem" onClick={() => { const point = contextMenu; setContextMenu(null); setSnippetMenu({ x: point.x, y: point.y, nodeId: point.id }) }} disabled={readOnly}>插入笔记片段…</button>
                <div className="mindmap-context-label">嵌入</div>
                <button type="button" role="menuitem" onClick={() => { const id = contextMenu.id; setContextMenu(null); pickEmbed('image', id) }} disabled={readOnly || Boolean(embedBusy)}>嵌入图片…</button>
                <button type="button" role="menuitem" onClick={() => { const id = contextMenu.id; setContextMenu(null); pickEmbed('doc', id) }} disabled={readOnly || Boolean(embedBusy)}>嵌入文稿…</button>
                {selected?.image || selected?.attachment ? <button type="button" role="menuitem" onClick={() => { const id = contextMenu.id; setContextMenu(null); removeEmbed(id) }} disabled={readOnly}>移除嵌入内容</button> : null}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const title = String(selected?.title || '').trim()
                    try { navigator.clipboard?.writeText(title) } catch { /* ignore */ }
                    setContextMenu(null)
                    showToast(title ? '已复制节点文字' : '这个节点还没有文字', title ? 'success' : 'warn')
                  }}
                >
                  复制文字
                </button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); toggle(contextMenu.id) }}>{collapsed.has(contextMenu.id) ? '展开分支' : '折叠分支'}</button>
                <div className="mindmap-context-colors" aria-label="节点颜色">
                  <button type="button" className={!selected?.color ? 'is-on' : ''} onClick={() => applyNodeColor('')}>默认</button>
                  {ACCENTS.map((color) => (
                    <button key={color} type="button" className={selected?.color === color ? 'is-on' : ''} style={{ background: color }} onClick={() => applyNodeColor(color)} aria-label={`节点颜色 ${color}`} />
                  ))}
                </div>
                <div className="mindmap-menu-sep" />
                <div className="mindmap-context-label">导出分支</div>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); exportBranch('md') }}>Markdown</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); exportBranch('svg') }}>SVG</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); exportBranch('png') }}>PNG</button>
                <div className="mindmap-menu-sep" />
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); setAsCenter() }}>设为中心</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); onNavigate?.('canvas', { nodeId: contextMenu.id }) }}>在画布中定位</button>
                <button type="button" role="menuitem" className="is-danger" onClick={() => { setContextMenu(null); deleteNode(contextMenu.id) }} disabled={readOnly || contextMenu.id === graph.tree.root?.id}>删除节点</button>
              </>
            ) : contextMenu ? (
              <>
                <div className="mindmap-context-title">画布</div>
                <button type="button" role="menuitem" onClick={() => { const point = contextMenu; setContextMenu(null); createFreeNode(point.worldX, point.worldY) }} disabled={readOnly}>在此新建浮动主题</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); fitView({ resetTree: true }) }}>适配视图</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); resetView() }}>恢复 100%</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); toggleManualLayout() }}>{manualLayout ? '恢复自动布局' : '切换为手动排布'}</button>
                <div className="mindmap-menu-sep" />
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); expandAll() }}>展开全部分支</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); collapseAll() }}>折叠全部分支</button>
                <button type="button" role="menuitem" onClick={() => { setContextMenu(null); setHelpOpen(true) }}>帮助与快捷键</button>
              </>
            ) : null}
          </PortalMenu>

          <PortalMenu
            open={Boolean(snippetMenu)}
            point={snippetMenu ? { x: snippetMenu.x, y: snippetMenu.y } : null}
            className="mindmap-context"
            ariaLabel="选择要插入的笔记"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="mindmap-context-title">插入笔记片段</div>
            {(notes || []).slice(0, 18).map((note) => (
              <button
                key={note.path || note.title}
                type="button"
                role="menuitem"
                onClick={() => insertNoteSnippet(note)}
                title={note.path || ''}
              >
                {note.title || note.name || note.path}
              </button>
            ))}
            {!(notes || []).length ? <div className="mindmap-context-label">还没有笔记</div> : null}
          </PortalMenu>

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              onPickImage(file)
            }}
          />
        </div>

        {selected ? (
          <aside className="mindmap-inspector" aria-label="节点详情">
            <div className="ui-between"><Tag tone="accent">{selected.free ? '浮动主题' : selected.depth === 0 ? '中心主题' : `第 ${selected.depth} 层`}</Tag><IconBtn label="关闭详情" onClick={() => setFocusId('')}><X size={13} /></IconBtn></div>
            <h2 className="serif-display">{selected.title}</h2>
            {selected.image ? <img className="mindmap-inspector-image" src={selected.image} alt={selected.title} /> : null}
            {selected.body ? <p>{selected.body.slice(0, 1200)}</p> : <div className="ui-muted">这个节点还没有正文。添加子节点或回到画布补充。</div>}
            {selected.image ? (
              <figure className="mindmap-embed-image">
                <img src={selected.image} alt={`${selected.title} 的嵌入图片`} />
                <figcaption>
                  <span>嵌入图片</span>
                  <button type="button" onClick={() => removeEmbed(selected.id)} disabled={readOnly}>移除</button>
                </figcaption>
              </figure>
            ) : null}
            {selected.attachment ? (
              <div className="mindmap-embed-doc">
                <div className="mindmap-embed-doc-head">📎 {selected.attachment.name}</div>
                <p>{String(selected.attachment.text || '').slice(0, 500) || '（仅记录文件信息）'}</p>
                <div className="ui-row">
                  <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => download(selected.attachment.name, selected.attachment.text || '', selected.attachment.type || 'text/plain;charset=utf-8')}>下载文稿</button>
                  <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => removeEmbed(selected.id)} disabled={readOnly}>移除</button>
                </div>
              </div>
            ) : null}
            {!readOnly ? (
              <div className="ui-row mindmap-embed-actions">
                <Btn size="sm" variant="ghost" onClick={() => pickEmbed('image', selected.id)}>嵌入图片</Btn>
                <Btn size="sm" variant="ghost" onClick={() => pickEmbed('doc', selected.id)}>嵌入文稿</Btn>
              </div>
            ) : null}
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
              <Btn size="sm" variant="ghost" onClick={setAsCenter}>设为中心</Btn>
              <Btn size="sm" variant="ghost" onClick={toggleFocusMode} icon={<Eye size={11} />}>{focusMode ? '退出专注' : '专注此分支'}</Btn>
            </div>
            <div className="ui-muted" style={{ marginTop: 10 }}>Tab 子级 · Shift+Tab 升级 · Enter 编辑 · Space 折叠 · Delete 删除 · ⌘Z 撤销 / ⇧⌘Z 重做 · F 适配 · ? 帮助。</div>
          </aside>
        ) : null}
      </div>
      )}

      {showOutline && aiBusy ? (
        <div className="mindmap-ai-chip mm-float-top" role="status">
          <Spinner size={12} /> AI 正在生成结构化子树…
        </div>
      ) : null}

      {showOutline && aiError ? (
        <div className="mindmap-ai-error mm-float-top" role="alert">
          <div className="mindmap-ai-error-copy">
            <strong>AI 没有生成可用结果</strong>
            <span>{aiError}</span>
          </div>
          <div className="mindmap-ai-error-actions">
            <Btn size="sm" variant="primary" onClick={generateMindmap} disabled={aiBusy} icon={<Sparkles size={11} />}>重试</Btn>
            <Btn size="sm" variant="ghost" onClick={() => setAiError('')}>关闭</Btn>
          </div>
        </div>
      ) : null}

      {showMap ? (
      <div className="mindmap-dock" role="toolbar" aria-label="移动端快捷操作" onPointerDown={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => selected && addChildTo(selected.id)} disabled={!selected || readOnly} aria-label="添加子级"><Plus size={16} /><span>子级</span></button>
        <button type="button" onClick={() => selected && addSiblingTo(selected.id)} disabled={!selected || readOnly} aria-label="添加同级"><Plus size={16} /><span>同级</span></button>
        <button type="button" onClick={() => selected && deleteNode(selected.id)} disabled={!selected || readOnly} aria-label="删除节点"><Trash2 size={16} /><span>删除</span></button>
        <button type="button" onClick={() => fitView({ resetTree: true })} aria-label="适配视图"><Maximize2 size={16} /><span>适配</span></button>
        <button type="button" onClick={() => setHelpOpen(true)} aria-label="帮助与快捷键"><HelpCircle size={16} /><span>帮助</span></button>
      </div>
      ) : null}

      <Portal>
        <Modal open={mermaidOpen} onClose={() => setMermaidOpen(false)} title="导入 XMind / FreeMind" subtitle="文件只在本机解析，导入后作为新的分支挂到当前导图。" width={520} footer={(
          <Btn size="sm" variant="ghost" onClick={() => setMermaidOpen(false)}>关闭</Btn>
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
            <Btn size="sm" variant="ghost" onClick={() => { setMermaidOpen(false); setWorkspace('mermaid') }} icon={<FileCode2 size={12} />}>Mermaid 工作台</Btn>
          </div>
          <p className="ui-muted">Mermaid 的源码编辑与实时渲染在「Mermaid」工作台完成，也可从那里一键把当前导图导出为 Mermaid。</p>
        </Modal>
      </Portal>

      <Portal>
        <Modal open={templateOpen} onClose={() => setTemplateOpen(false)} title="模板库" subtitle="一键套用；已有导图会被替换，但可以用 ⌘Z 撤销回原样。" width={760}>
          <div className="mindmap-templates">
            {[TEMPLATE_BLANK, ...MINDMAP_TEMPLATES].map((template) => (
              <button
                key={template.id}
                type="button"
                className="mindmap-template"
                onClick={() => applyTemplate(template.id)}
              >
                <span className="mindmap-template-swatch" style={{ background: template.accent || 'var(--line-strong)' }} aria-hidden="true" />
                <span className="mindmap-template-name">{template.name}</span>
                <span className="mindmap-template-tag">{template.tag}</span>
                <span className="mindmap-template-desc">{template.desc}</span>
              </button>
            ))}
          </div>
        </Modal>
      </Portal>

      <Portal>
        <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="思维导图帮助" subtitle="快捷键、键盘导航与鼠标 / 触控手势" width={720}>
          <div className="mindmap-help">
            {HELP_SECTIONS.map((section) => (
              <section key={section.title}>
                <h3>{section.title}</h3>
                <dl>
                  {section.items.map(([keys, desc]) => (
                    <div key={keys} className="mindmap-help-row">
                      <dt><Kbd>{keys}</Kbd></dt>
                      <dd>{desc}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
          <p className="ui-muted" style={{ marginTop: 12 }}>提示：所有内容修改都会自动保存并进入撤销历史；折叠、缩放、平移属于视图状态，不写入内容历史。离开画布或点「同步回导图」时会把节点位置、标题和新卡片写回同一份导图文档。</p>
        </Modal>
      </Portal>
      <Portal>
        <Modal
          open={Boolean(docDialog)}
          onClose={() => setDocDialog(null)}
          title={docDialog?.mode === 'rename' ? '重命名导图' : '新建导图'}
          subtitle={docDialog?.mode === 'rename' ? '只改文档名，不动导图里的节点。' : '每份导图独立保存；新建后可在标题旁随时切换。'}
          width={460}
          footer={(
            <>
              <Btn size="sm" variant="ghost" onClick={() => setDocDialog(null)}>取消</Btn>
              <Btn
                size="sm"
                variant="primary"
                disabled={docDialog?.mode === 'new' ? false : !String(docDialog?.name || '').trim()}
                onClick={() => {
                  if (!docDialog) return
                  if (docDialog.mode === 'rename') renameDoc(docDialog.id, docDialog.name)
                  else newDocumentFrom({ name: docDialog.name, templateId: docDialog.templateId })
                  setDocDialog(null)
                }}
              >
                {docDialog?.mode === 'rename' ? '保存名字' : '创建导图'}
              </Btn>
            </>
          )}
        >
          <label className="ui-field">
            <span className="ui-field-label">文档名</span>
            <input
              className="ui-input"
              autoFocus
              value={docDialog?.name || ''}
              placeholder={docDialog?.mode === 'rename' ? '导图名字' : '例如：机器学习总览'}
              maxLength={60}
              onChange={(event) => setDocDialog((current) => (current ? { ...current, name: event.target.value } : current))}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter' && docDialog) {
                  event.preventDefault()
                  if (docDialog.mode === 'rename') renameDoc(docDialog.id, docDialog.name)
                  else newDocumentFrom({ name: docDialog.name, templateId: docDialog.templateId })
                  setDocDialog(null)
                }
              }}
            />
          </label>
          {docDialog?.mode === 'new' ? (
            <div className="mm-doc-template-pick">
              <span className="ui-field-label">起点</span>
              <div className="mm-doc-template-grid">
                {[{ id: 'blank', name: '空白导图', tag: '从一个中心主题开始' }, ...MINDMAP_TEMPLATES].map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    className={docDialog.templateId === template.id ? 'is-on' : ''}
                    onClick={() => setDocDialog((current) => (current ? { ...current, templateId: template.id } : current))}
                  >
                    <b>{template.name}</b>
                    <small>{template.tag}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </Modal>
      </Portal>

      <Portal>
        <Modal
          open={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          title="删除这份导图？"
          subtitle="导图文档和它的本地副本都会删除；笔记和闪卡不受影响。"
          width={420}
          footer={(
            <>
              <Btn size="sm" variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Btn>
              <Btn size="sm" variant="primary" onClick={() => removeDocument(deleteTarget?.id)}>删除</Btn>
            </>
          )}
        >
          <p className="ui-muted">即将删除「{deleteTarget?.name || '未命名导图'}」。这一步不能用撤销恢复。</p>
        </Modal>
      </Portal>

      <SwipeToast toast={toast} />
    </div>
  )
}