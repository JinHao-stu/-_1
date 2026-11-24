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
  { id: 'radial', label: '放射' },
  { id: 'tree', label: '纵向' },
  { id: 'org', label: '左右' },
]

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
  const [mode, setMode] = useState(MODES.some((item) => item.id === stored.mode) ? stored.mode : 'radial')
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
  const [childTitle, setChildTitle] = useState('')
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
      localStorage.setItem(ownerScopedKey(STORAGE_BASE), JSON.stringify({ mode, rootId, collapsed: [...collapsed].slice(0, 240) }))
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
    const move = (moveEvent) => {
      const point = localPoint(moveEvent)
      if (!point) return
      nodeDragRef.current.moved = true
      let best = ''
      let bestDistance = Infinity
      for (const candidate of visible) {
        if (candidate.id === node.id) continue
        const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
        if (distance < 72 && distance < bestDistance) { best = candidate.id; bestDistance = distance }
      }
      setDragTarget(best)
    }
    const up = async () => {
      window.removeEventListener('pointermove', move)
      const target = dragTargetRef.current
      nodeDragRef.current = null
      setDragTarget('')
      if (!target) return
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
  const fit = () => { setRootId(graph.tree.root?.id || ''); setCollapsed(new Set()); setQuery(''); resetView() }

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

      <div className={`mindmap-body${selected ? ' has-inspector' : ''}`}>
        <div className={`mindmap-viewport${panning ? ' is-panning' : ''}`} ref={viewportRef} onPointerDown={panStart} onPointerMove={panMove} onPointerUp={panEnd} onPointerLeave={panEnd}>
          {!graph.tree.root ? (
            <EmptyState icon={<Plus size={22} />} title="还没有可展开的知识节点" desc="先在画布或笔记库创建内容，再回到这里生成中心主题。" actions={<Btn variant="primary" onClick={() => onNavigate?.('canvas')}>打开画布</Btn>} />
          ) : (
            <svg className="mindmap-svg" ref={svgRef} style={{ '--mindmap-accent': accent }} width={size.width} height={size.height} role="img" aria-label={`${graph.tree.root.title}思维导图`}>
              <defs>
                <radialGradient id="mindmap-center"><stop offset="0%" stopColor="var(--accent-soft)" /><stop offset="100%" stopColor="var(--bg-glass)" /></radialGradient>
              </defs>
              <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
              {layout.edges.map((edge) => <path key={`${edge.from}-${edge.to}`} className={`mindmap-edge depth-${Math.min(5, edge.depth)}`} d={`M ${edge.x1} ${edge.y1} C ${(edge.x1 + edge.x2) / 2} ${edge.y1}, ${(edge.x1 + edge.x2) / 2} ${edge.y2}, ${edge.x2} ${edge.y2}`} />)}
              {(layout.crossLinks || []).map((edge) => <path key={edge.id} className="mindmap-cross" d={`M ${edge.x1} ${edge.y1} Q ${(edge.x1 + edge.x2) / 2} ${(edge.y1 + edge.y2) / 2 - 50} ${edge.x2} ${edge.y2}`} />)}
              {visible.map((node) => {
                const box = node.depth === 0 ? { w: 196, h: 70, r: 22 } : node.depth === 1 ? { w: 166, h: 54, r: 17 } : { w: 148, h: 48, r: 15 }
                return (
                  <g key={node.id} className={`mindmap-node depth-${Math.min(4, node.depth)}${node.id === selected?.id ? ' is-selected' : ''}${dragTarget === node.id ? ' is-drop-target' : ''}${nodeDragRef.current?.id === node.id ? ' is-dragging' : ''}`} tabIndex={0} onPointerDown={(event) => onNodeDown(event, node)} onClick={() => setFocusId(node.id)} role="button" aria-label={`${node.title}，${node.children.length} 个子节点`} onFocus={() => setFocusId(node.id)} onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && node.children.length) { event.preventDefault(); toggle(node.id) } }}>
                    <motion.rect initial={{ scale: .9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: .22 }} x={node.x - box.w / 2} y={node.y - box.h / 2} width={box.w} height={box.h} rx={box.r} className="mindmap-card" fill={node.depth === 0 ? 'url(#mindmap-center)' : 'var(--bg-glass-strong)'} />
                    {(() => {
                      const limit = node.depth === 0 ? 13 : 10
                      const lines = node.title.length > limit ? [node.title.slice(0, limit), `${node.title.slice(limit, limit * 2)}${node.title.length > limit * 2 ? '…' : ''}`] : [node.title.slice(0, limit)]
                      const startY = lines.length > 1 ? node.y - 6 : node.y + 1
                      return lines.map((line, lineIndex) => (
                        <text key={lineIndex} x={node.x} y={startY + lineIndex * 13} textAnchor="middle" className={`mindmap-title${node.depth === 0 ? ' is-root' : ''}`}>{line}</text>
                      ))
                    })()}
                    <text x={node.x} y={node.y + (node.depth === 0 ? 22 : 18)} textAnchor="middle" className="mindmap-count">{node.body ? `${node.body.length} 字` : node.children.length ? `${node.children.length} 支` : ''}</text>
                    {node.children.length > 0 && <g className="mindmap-toggle" transform={`translate(${node.x + box.w / 2 - 8}, ${node.y - box.h / 2 + 8})`} onPointerDown={(event) => event.stopPropagation()} onClick={() => toggle(node.id)}><circle r="10" /><text y="3.5" textAnchor="middle">{node.collapsed ? '+' : '−'}</text></g>}
                  </g>
                )
              })}
              </g>
            </svg>
          )}
        </div>

        {selected ? (
          <aside className="mindmap-inspector" aria-label="节点详情">
            <div className="ui-between"><Tag tone="accent">{selected.depth === 0 ? '中心主题' : `第 ${selected.depth} 层`}</Tag><IconBtn label="关闭详情" onClick={() => setFocusId('')}><X size={13} /></IconBtn></div>
            <h2 className="serif-display">{selected.title}</h2>
            {selected.body ? <p>{selected.body.slice(0, 1200)}</p> : <div className="ui-muted">这个节点还没有正文。添加子节点或回到画布补充。</div>}
            <div className="mindmap-child-add">
              <input
                className="ui-input"
                value={childTitle}
                onChange={(event) => setChildTitle(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') addChild() }}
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
            <div className="ui-muted" style={{ marginTop: 10 }}>拖动节点到另一个节点可改层级；Enter 折叠分支；点击空白处取消选择。</div>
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
