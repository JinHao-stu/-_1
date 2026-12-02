import React, { useEffect, useMemo, useRef, useState } from 'react'
import { loadScene, pullScene, saveScene } from './doc-library.js'
import {
  ArrowUpRight, Circle, Copy, Diamond, Download, FileText, Hand, Image as ImageIcon, LayoutGrid, Maximize2,
  MousePointer2, Redo2, Square, StickyNote, Trash2, Type, Undo2, Upload, ZoomIn, ZoomOut,
} from 'lucide-react'
import { uniqueId } from '../../lib/mindmap.js'
import { markdownToSafeHtml } from '../../lib/exporters.js'
import { ownerScopedKey } from '../../lib/owner-scope.js'

const FREE_KEY = 'coisle.mindmap.free.v1'
const MIN_SIZE = 24
const SNAP = 16
const SHAPE_TYPES = ['rect', 'ellipse', 'diamond', 'arrow', 'text', 'sticky', 'image', 'md']
const DEFAULT_SIZE = {
  rect: { w: 168, h: 96 },
  ellipse: { w: 150, h: 104 },
  diamond: { w: 156, h: 104 },
  text: { w: 190, h: 46 },
  sticky: { w: 176, h: 138 },
  image: { w: 240, h: 160 },
  md: { w: 240, h: 180 },
}
const SHAPE_COLORS = ['#a8446a', '#4a7ba7', '#6d8a5b', '#b07a3f', '#8b6aa7', '#3b8c8a']
const STICKY_FILL = '#f6e5b4'

const TOOLS = [
  { id: 'select', label: '选择', key: 'V', icon: MousePointer2 },
  { id: 'rect', label: '矩形', key: 'R', icon: Square },
  { id: 'ellipse', label: '圆', key: 'O', icon: Circle },
  { id: 'diamond', label: '菱形', key: 'D', icon: Diamond },
  { id: 'arrow', label: '箭头', key: 'A', icon: ArrowUpRight },
  { id: 'text', label: '文本', key: 'T', icon: Type },
  { id: 'sticky', label: '便签', key: 'S', icon: StickyNote },
  { id: 'image', label: '图片', key: 'I', icon: ImageIcon },
  { id: 'md', label: 'Markdown', key: 'M', icon: FileText },
  { id: 'hand', label: '平移', key: 'H', icon: Hand },
]

const isFiniteNumber = (value) => Number.isFinite(Number(value))
const clampNumber = (min, max, value) => Math.max(min, Math.min(max, Number(value) || 0))
const snapNumber = (value, snap) => (snap ? Math.round(Number(value) / SNAP) * SNAP : Math.round(Number(value)))
const snapBox = (value, snap) => ({
  x: snapNumber(value.x, snap),
  y: snapNumber(value.y, snap),
  w: Math.max(MIN_SIZE, snapNumber(value.w, snap)),
  h: Math.max(MIN_SIZE, snapNumber(value.h, snap)),
})

function normalizeShape(raw) {
  if (!raw || typeof raw !== 'object') return null
  const type = SHAPE_TYPES.includes(raw.type) ? raw.type : 'rect'
  if (!raw.id) return null
  return {
    id: String(raw.id).slice(0, 80),
    type,
    x: clampNumber(-6000, 6000, raw.x),
    y: clampNumber(-6000, 6000, raw.y),
    w: clampNumber(MIN_SIZE, 2000, raw.w || DEFAULT_SIZE[type]?.w || 140),
    h: clampNumber(MIN_SIZE, 2000, raw.h || DEFAULT_SIZE[type]?.h || 80),
    text: String(raw.text || '').slice(0, 600),
    color: SHAPE_COLORS.includes(raw.color) ? raw.color : '',
  }
}

function readDoc() {
  const raw = loadScene('free')
  {
    if (!raw || !Array.isArray(raw.shapes)) return { shapes: [], links: [] }
    const shapes = raw.shapes.map(normalizeShape).filter(Boolean)
    const ids = new Set(shapes.map((shape) => shape.id))
    const links = (Array.isArray(raw.links) ? raw.links : []).map((link) => {
      if (!link || !link.id) return null
      return {
        id: String(link.id).slice(0, 80),
        fromId: ids.has(String(link.fromId)) ? String(link.fromId) : '',
        toId: ids.has(String(link.toId)) ? String(link.toId) : '',
        x1: clampNumber(-6000, 6000, link.x1),
        y1: clampNumber(-6000, 6000, link.y1),
        x2: clampNumber(-6000, 6000, link.x2),
        y2: clampNumber(-6000, 6000, link.y2),
      }
    }).filter(Boolean).slice(0, 400)
    return { shapes: shapes.slice(0, 300), links }
  } catch { return { shapes: [], links: [] } }
}

const centerOf = (shape) => ({ x: shape.x + shape.w / 2, y: shape.y + shape.h / 2 })

// 从形状中心向目标点求边框交点，让连线贴着卡片边缘而不是穿过文字。
function borderPoint(shape, target) {
  const center = centerOf(shape)
  const dx = target.x - center.x
  const dy = target.y - center.y
  if (!dx && !dy) return center
  const halfW = shape.w / 2
  const halfH = shape.h / 2
  const scale = Math.min(dx ? halfW / Math.abs(dx) : Infinity, dy ? halfH / Math.abs(dy) : Infinity)
  return { x: center.x + dx * scale, y: center.y + dy * scale }
}

function linkGeometry(link, shapesById) {
  const from = link.fromId ? shapesById.get(link.fromId) : null
  const to = link.toId ? shapesById.get(link.toId) : null
  const startCenter = from ? centerOf(from) : { x: link.x1, y: link.y1 }
  const endCenter = to ? centerOf(to) : { x: link.x2, y: link.y2 }
  const start = from ? borderPoint(from, endCenter) : startCenter
  const end = to ? borderPoint(to, startCenter) : endCenter
  return { start, end }
}

function splitLines(text, width, fontSize) {
  const source = String(text || '').trim()
  if (!source) return []
  const perLine = Math.max(4, Math.floor((width - 20) / (fontSize * 0.98)))
  const out = []
  for (const paragraph of source.split(/\r?\n/u)) {
    if (!paragraph) { out.push(''); continue }
    let rest = paragraph
    while (rest.length > perLine) {
      out.push(rest.slice(0, perLine))
      rest = rest.slice(perLine)
    }
    out.push(rest)
    if (out.length > 14) break
  }
  return out.slice(0, 14)
}

function shapeFill(shape, selected) {
  if (shape.type === 'sticky') return shape.color ? `${shape.color}22` : STICKY_FILL
  if (shape.type === 'text') return 'transparent'
  if (shape.type === 'image') return 'var(--bg-1)'
  return shape.color ? `${shape.color}1f` : 'var(--bg-1)'
}

function shapeStroke(shape, selected) {
  return shape.color || (selected ? 'var(--accent)' : 'var(--line-strong)')
}

export default function FreeCanvas({ showToast }) {
  const initial = useMemo(readDoc, [])
  const [shapes, setShapes] = useState(initial.shapes)
  const [links, setLinks] = useState(initial.links)
  // 打开时与云端对齐一次：云端更新就套用，本地刚写过则保留本地，拉不到用缓存。
  useEffect(() => {
    let cancelled = false
    pullScene('free').then((result) => {
      if (cancelled || result?.source !== 'cloud' || !result.scene) return
      const scene = result.scene
      if (Array.isArray(scene.shapes)) setShapes(scene.shapes.slice(0, 300).map(normalizeShape).filter(Boolean))
      if (Array.isArray(scene.links)) setLinks(scene.links.slice(0, 400))
    }).catch(() => { /* 离线就用本地缓存，状态由同步层标注 */ })
    return () => { cancelled = true }
  }, [])
  const [tool, setTool] = useState('select')
  const [selected, setSelectedState] = useState(() => new Set())
  const [linkSelected, setLinkSelectedState] = useState(() => new Set())
  const [view, setView] = useState({ x: 90, y: 70, zoom: 1 })
  const [editing, setEditing] = useState(null)
  const [preview, setPreview] = useState(null)
  const [marquee, setMarquee] = useState(null)
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])
  const [snap, setSnap] = useState(true)
  const [ctxMenu, setCtxMenu] = useState(null)
  const [exportOpen, setExportOpen] = useState(false)
  const imageInputRef = useRef(null)
  const clipboardRef = useRef(null)

  const stageRef = useRef(null)
  const shapesRef = useRef(shapes)
  const linksRef = useRef(links)
  const selectedRef = useRef(selected)
  const linkSelectedRef = useRef(linkSelected)
  const viewRef = useRef(view)
  const toolRef = useRef(tool)
  const gestureRef = useRef(null)
  const spaceRef = useRef(false)
  const cleanupRef = useRef(null)
  const saveTimerRef = useRef(null)
  const historyRef = useRef([])
  const futureRef = useRef([])

  useEffect(() => { shapesRef.current = shapes }, [shapes])
  useEffect(() => { linksRef.current = links }, [links])
  useEffect(() => { viewRef.current = view }, [view])
  useEffect(() => { toolRef.current = tool }, [tool])
  useEffect(() => { historyRef.current = history }, [history])
  useEffect(() => { futureRef.current = future }, [future])
  useEffect(() => { linkSelectedRef.current = linkSelected }, [linkSelected])

  const setSelected = (next) => {
    selectedRef.current = next
    setSelectedState(next)
  }

  const setLinkSelected = (next) => {
    linkSelectedRef.current = next
    setLinkSelectedState(next)
  }

  useEffect(() => () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    cleanupRef.current?.()
    // 切换工作模式时组件会卸载：把 500ms 防抖窗口里未落盘的修改立即写入。
    try {
      saveScene('free', {
        shapes: shapesRef.current.slice(0, 300),
        links: linksRef.current.slice(0, 400),
        savedAt: Date.now(),
        updatedAt: new Date().toISOString(),
      })
    } catch { /* storage may be private */ }
  }, [])

  // 自动保存到本机（独立于导图文档，不与 /api canvas 抢占保存队列）。
  useEffect(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      try {
        saveScene('free', {
          shapes: shapes.slice(0, 300),
          links: links.slice(0, 400),
          savedAt: Date.now(),
          updatedAt: new Date().toISOString(),
        })
      } catch { /* storage may be private */ }
    }, 500)
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current) }
  }, [shapes, links])

  const record = () => {
    historyRef.current = [...historyRef.current, { shapes: shapesRef.current, links: linksRef.current }].slice(-60)
    futureRef.current = []
    setHistory(historyRef.current)
    setFuture([])
  }

  const applySnapshot = (snapshot) => {
    shapesRef.current = snapshot.shapes
    linksRef.current = snapshot.links
    setShapes(snapshot.shapes)
    setLinks(snapshot.links)
    setSelected(new Set())
    setLinkSelected(new Set())
  }

  const undo = () => {
    const stack = historyRef.current
    if (!stack.length) return
    const snapshot = stack[stack.length - 1]
    futureRef.current = [{ shapes: shapesRef.current, links: linksRef.current }, ...futureRef.current].slice(0, 60)
    historyRef.current = stack.slice(0, -1)
    setHistory(historyRef.current)
    setFuture(futureRef.current)
    applySnapshot(snapshot)
  }

  const redo = () => {
    const stack = futureRef.current
    if (!stack.length) return
    const snapshot = stack[0]
    historyRef.current = [...historyRef.current, { shapes: shapesRef.current, links: linksRef.current }].slice(-60)
    futureRef.current = stack.slice(1)
    setHistory(historyRef.current)
    setFuture(futureRef.current)
    applySnapshot(snapshot)
  }

  const toWorld = (clientX, clientY) => {
    const rect = stageRef.current?.getBoundingClientRect()
    const { x, y, zoom } = viewRef.current
    return { x: (clientX - (rect?.left || 0) - x) / zoom, y: (clientY - (rect?.top || 0) - y) / zoom }
  }

  const shapeAt = (point, excludeId = '') => {
    const all = shapesRef.current
    for (let index = all.length - 1; index >= 0; index -= 1) {
      const shape = all[index]
      if (shape.id === excludeId) continue
      if (point.x >= shape.x && point.x <= shape.x + shape.w && point.y >= shape.y && point.y <= shape.y + shape.h) return shape
    }
    return null
  }

  const startEditing = (shape) => {
    if (!shape) return
    setEditing({ id: shape.id, value: shape.text || '' })
  }

  const commitEditing = (nextValue) => {
    const draft = editing
    if (!draft) return
    const value = (nextValue === undefined ? draft.value : nextValue).slice(0, 600)
    const shape = shapesRef.current.find((item) => item.id === draft.id)
    setEditing(null)
    if (!shape) return
    if (!value.trim()) {
      if (shape.type === 'text') {
        record()
        setShapes((current) => current.filter((item) => item.id !== shape.id))
        setLinks((current) => current.filter((link) => link.fromId !== shape.id && link.toId !== shape.id))
      }
      return
    }
    if (value === shape.text) return
    record()
    setShapes((current) => current.map((item) => (item.id === shape.id ? { ...item, text: value } : item)))
  }

  const attachGesture = (move, up) => {
    cleanupRef.current?.()
    const onMove = (event) => move(event)
    const onUp = (event) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      cleanupRef.current = null
      up?.(event)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    cleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }

  const beginPan = (event) => {
    const start = { x: event.clientX, y: event.clientY, view: viewRef.current }
    gestureRef.current = { kind: 'pan' }
    attachGesture((moveEvent) => {
      const next = {
        ...start.view,
        x: start.view.x + moveEvent.clientX - start.x,
        y: start.view.y + moveEvent.clientY - start.y,
      }
      viewRef.current = next
      setView(next)
    }, () => { gestureRef.current = null })
  }

  const beginDraw = (event, type, world) => {
    record()
    const start = { x: world.x, y: world.y }
    gestureRef.current = { kind: 'draw', type }
    setPreview({ type, x: start.x, y: start.y, w: 0, h: 0 })
    attachGesture((moveEvent) => {
      const current = toWorld(moveEvent.clientX, moveEvent.clientY)
      setPreview({
        type,
        x: Math.min(start.x, current.x),
        y: Math.min(start.y, current.y),
        w: Math.abs(current.x - start.x),
        h: Math.abs(current.y - start.y),
      })
    }, (upEvent) => {
      const end = toWorld(upEvent.clientX, upEvent.clientY)
      const created = finishDraw(type, start, end)
      setPreview(null)
      gestureRef.current = null
      if (created) {
        setTool('select')
        toolRef.current = 'select'
        setSelected(new Set([created.id]))
        if (type === 'text' || type === 'sticky') setEditing({ id: created.id, value: created.text })
      }
    })
  }

  const beginLink = (event, world) => {
    record()
    const startShape = shapeAt(world)
    const start = startShape ? centerOf(startShape) : world
    gestureRef.current = { kind: 'link' }
    setPreview({ type: 'arrow', x: start.x, y: start.y, x2: start.x, y2: start.y, fromId: startShape?.id || '' })
    attachGesture((moveEvent) => {
      const current = toWorld(moveEvent.clientX, moveEvent.clientY)
      const target = shapeAt(current, startShape?.id || '')
      setPreview({
        type: 'arrow',
        x: start.x,
        y: start.y,
        x2: target ? centerOf(target).x : current.x,
        y2: target ? centerOf(target).y : current.y,
        fromId: startShape?.id || '',
        toId: target?.id || '',
      })
    }, (upEvent) => {
      const end = toWorld(upEvent.clientX, upEvent.clientY)
      const endShape = shapeAt(end, startShape?.id || '')
      const moved = Math.hypot(end.x - start.x, end.y - start.y)
      if (moved > 12) {
        const link = {
          id: uniqueId('link'),
          fromId: startShape?.id || '',
          toId: endShape?.id || '',
          x1: start.x,
          y1: start.y,
          x2: endShape ? centerOf(endShape).x : end.x,
          y2: endShape ? centerOf(endShape).y : end.y,
        }
        setLinks((current) => [...current, link])
      }
      setPreview(null)
      gestureRef.current = null
    })
  }

  const finishDraw = (type, start, end) => {
    const defaults = DEFAULT_SIZE[type] || DEFAULT_SIZE.rect
    const draggedW = Math.abs(end.x - start.x)
    const draggedH = Math.abs(end.y - start.y)
    const w = draggedW > 8 ? draggedW : defaults.w
    const h = draggedH > 8 ? draggedH : defaults.h
    const x = draggedW > 8 ? Math.min(start.x, end.x) : start.x - w / 2
    const y = draggedH > 8 ? Math.min(start.y, end.y) : start.y - h / 2
    const box = snapBox({ x, y, w, h }, snap)
    const shape = {
      id: uniqueId(type),
      type,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      text: '',
      color: '',
    }
    setShapes((current) => [...current, shape])
    return shape
  }

  const beginMove = (event, shape) => {
    setLinkSelected(new Set())
    const shift = event.shiftKey
    let nextSelected
    if (shift) {
      nextSelected = new Set(selectedRef.current)
      if (nextSelected.has(shape.id)) nextSelected.delete(shape.id)
      else nextSelected.add(shape.id)
    } else if (selectedRef.current.has(shape.id)) {
      nextSelected = new Set(selectedRef.current)
    } else {
      nextSelected = new Set([shape.id])
    }
    setSelected(nextSelected)
    if (!nextSelected.has(shape.id)) return
    record()
    const start = toWorld(event.clientX, event.clientY)
    const originals = new Map()
    for (const item of shapesRef.current) {
      if (nextSelected.has(item.id)) originals.set(item.id, { x: item.x, y: item.y })
    }
    gestureRef.current = { kind: 'move' }
    attachGesture((moveEvent) => {
      const current = toWorld(moveEvent.clientX, moveEvent.clientY)
      const dx = current.x - start.x
      const dy = current.y - start.y
      setShapes((currentShapes) => currentShapes.map((item) => {
        const original = originals.get(item.id)
        return original
          ? { ...item, x: snapNumber(original.x + dx, snap), y: snapNumber(original.y + dy, snap) }
          : item
      }))
    }, () => { gestureRef.current = null })
  }

  const beginResize = (event, shape, corner) => {
    event.stopPropagation()
    record()
    const start = toWorld(event.clientX, event.clientY)
    const original = { x: shape.x, y: shape.y, w: shape.w, h: shape.h }
    gestureRef.current = { kind: 'resize' }
    attachGesture((moveEvent) => {
      const current = toWorld(moveEvent.clientX, moveEvent.clientY)
      const dx = current.x - start.x
      const dy = current.y - start.y
      let { x, y, w, h } = original
      if (corner.includes('e')) w = Math.max(MIN_SIZE, original.w + dx)
      if (corner.includes('s')) h = Math.max(MIN_SIZE, original.h + dy)
      if (corner.includes('w')) { w = Math.max(MIN_SIZE, original.w - dx); x = original.x + (original.w - w) }
      if (corner.includes('n')) { h = Math.max(MIN_SIZE, original.h - dy); y = original.y + (original.h - h) }
      const box = snapBox({ x, y, w, h }, snap)
      setShapes((currentShapes) => currentShapes.map((item) => (item.id === shape.id
        ? { ...item, x: box.x, y: box.y, w: box.w, h: box.h }
        : item)))
    }, () => { gestureRef.current = null })
  }

  const beginMarquee = (event, world) => {
    const start = world
    const additive = event.shiftKey
    const base = additive ? new Set(selectedRef.current) : new Set()
    if (!additive) setSelected(new Set())
    setLinkSelected(new Set())
    gestureRef.current = { kind: 'marquee' }
    setMarquee({ x: start.x, y: start.y, w: 0, h: 0 })
    attachGesture((moveEvent) => {
      const current = toWorld(moveEvent.clientX, moveEvent.clientY)
      setMarquee({
        x: Math.min(start.x, current.x),
        y: Math.min(start.y, current.y),
        w: Math.abs(current.x - start.x),
        h: Math.abs(current.y - start.y),
      })
    }, (upEvent) => {
      const current = toWorld(upEvent.clientX, upEvent.clientY)
      const box = {
        x: Math.min(start.x, current.x),
        y: Math.min(start.y, current.y),
        w: Math.abs(current.x - start.x),
        h: Math.abs(current.y - start.y),
      }
      const next = new Set(base)
      if (box.w > 4 || box.h > 4) {
        for (const shape of shapesRef.current) {
          const overlap = shape.x < box.x + box.w && shape.x + shape.w > box.x
            && shape.y < box.y + box.h && shape.y + shape.h > box.y
          if (overlap) next.add(shape.id)
        }
      }
      setSelected(next)
      setMarquee(null)
      gestureRef.current = null
    })
  }

  const onPointerDown = (event) => {
    if (event.target.closest?.('.mmfree-editor')) return
    if (editing) commitEditing()
    if (event.button === 1 || spaceRef.current || toolRef.current === 'hand') {
      event.preventDefault()
      beginPan(event)
      return
    }
    if (event.button !== 0) return
    const world = toWorld(event.clientX, event.clientY)
    const handle = event.target.closest?.('[data-handle]')
    const shapeEl = event.target.closest?.('[data-mmfree-shape]')
    const linkEl = event.target.closest?.('[data-mmfree-link]')
    const shape = shapeEl ? shapesRef.current.find((item) => item.id === shapeEl.dataset.mmfreeShape) : null
    if (handle && shape) {
      beginResize(event, shape, handle.dataset.handle)
      return
    }
    if (toolRef.current === 'image') {
      event.preventDefault()
      imageInputRef.current?.click()
      return
    }
    if (toolRef.current === 'arrow') {
      event.preventDefault()
      beginLink(event, world)
      return
    }
    if (toolRef.current !== 'select') {
      event.preventDefault()
      beginDraw(event, toolRef.current, world)
      return
    }
    if (shape) {
      event.preventDefault()
      beginMove(event, shape)
      return
    }
    if (linkEl) {
      event.preventDefault()
      const id = linkEl.dataset.mmfreeLink
      const next = new Set(event.shiftKey ? linkSelectedRef.current : [])
      if (next.has(id)) next.delete(id)
      else next.add(id)
      setLinkSelected(next)
      setSelected(new Set())
      return
    }
    event.preventDefault()
    beginMarquee(event, world)
  }

  const onDoubleClick = (event) => {
    const shapeEl = event.target.closest?.('[data-mmfree-shape]')
    if (!shapeEl) return
    const shape = shapesRef.current.find((item) => item.id === shapeEl.dataset.mmfreeShape)
    if (shape) startEditing(shape)
  }

  const deleteSelected = () => {
    const ids = selectedRef.current
    const linkIds = linkSelectedRef.current
    if (!ids.size && !linkIds.size) return
    record()
    setShapes((current) => current.filter((shape) => !ids.has(shape.id)))
    setLinks((current) => current.filter((link) => !linkIds.has(link.id) && !ids.has(link.fromId) && !ids.has(link.toId)))
    setSelected(new Set())
    setLinkSelected(new Set())
  }

  // 复制 / 粘贴 / 复制一份：跨画布会话也保留在本组件内，⌘D 直接生成重叠副本。
  const copySelection = () => {
    const ids = selectedRef.current
    if (!ids.size) return false
    const items = shapesRef.current.filter((shape) => ids.has(shape.id)).map((shape) => ({ ...shape })).slice(0, 60)
    clipboardRef.current = {
      shapes: items,
      links: linksRef.current
        .filter((link) => ids.has(link.fromId) && ids.has(link.toId))
        .map((link) => ({ ...link }))
        .slice(0, 60),
    }
    return true
  }

  const pasteClipboard = (offset = 26) => {
    const content = clipboardRef.current
    if (!content?.shapes?.length) return
    record()
    const idMap = new Map()
    const added = content.shapes.map((shape) => {
      const id = uniqueId(shape.type)
      idMap.set(shape.id, id)
      return { ...shape, id, x: shape.x + offset, y: shape.y + offset }
    })
    const addedLinks = (content.links || []).map((link) => (
      idMap.has(link.fromId) && idMap.has(link.toId)
        ? { ...link, id: uniqueId('link'), fromId: idMap.get(link.fromId), toId: idMap.get(link.toId), x1: 0, y1: 0, x2: 0, y2: 0 }
        : null
    )).filter(Boolean)
    setShapes((current) => [...current, ...added])
    setLinks((current) => [...current, ...addedLinks])
    setSelected(new Set(added.map((shape) => shape.id)))
    setLinkSelected(new Set())
  }

  const duplicateSelected = () => {
    if (!copySelection()) return
    pasteClipboard(26)
  }

  const worldCenter = () => {
    const rect = stageRef.current?.getBoundingClientRect()
    return toWorld((rect?.left || 0) + (rect?.width || 800) / 2, (rect?.top || 0) + (rect?.height || 600) / 2)
  }

  const insertImageNode = (url) => {
    const center = worldCenter()
    const box = snapBox({ x: center.x - 120, y: center.y - 80, w: DEFAULT_SIZE.image.w, h: DEFAULT_SIZE.image.h }, snap)
    const shape = {
      id: uniqueId('image'),
      type: 'image',
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      text: url,
      color: '',
    }
    record()
    setShapes((current) => [...current, shape])
    setSelected(new Set([shape.id]))
    setLinkSelected(new Set())
  }

  const onImageUpload = (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (file) insertImageFile(file)
  }

  const insertImageFile = (file) => {
    if (!file) return
    if (!String(file.type || '').startsWith('image/')) { showToast?.('请选择图片文件', 'warn'); return }
    const reader = new FileReader()
    reader.onload = () => insertImageNode(String(reader.result || ''))
    reader.onerror = () => showToast?.('读取图片失败', 'warn')
    reader.readAsDataURL(file)
  }

  const setZIndex = (ids, mode) => {
    if (!ids.size) return
    const rest = shapesRef.current.filter((shape) => !ids.has(shape.id))
    const picked = shapesRef.current.filter((shape) => ids.has(shape.id))
    record()
    setShapes([...(mode === 'front' ? rest : picked), ...(mode === 'front' ? picked : rest)])
  }

  const openCtxMenu = (event, shapeId) => {
    event.preventDefault()
    event.stopPropagation()
    setExportOpen(false)
    setCtxMenu({ x: event.clientX, y: event.clientY, shapeId, isShape: Boolean(shapeId) })
  }

  const closeCtxMenu = () => setCtxMenu(null)

  // ---------- 导出：PNG / SVG / Markdown ----------
  const shapeSvg = (shape) => {
    const fill = shapeFill(shape, false)
    const stroke = shape.color || '#8a919c'
    const x = shape.x
    const y = shape.y
    const w = shape.w
    const h = shape.h
    const text = String(shape.text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const label = text && shape.type !== 'image'
      ? `<text x="${x + (shape.type === 'text' ? 6 : w / 2)}" y="${y + 14}" font-size="12" fill="#30363f" text-anchor="${shape.type === 'text' ? 'start' : 'middle'}">${text.slice(0, 80)}</text>`
      : ''
    if (shape.type === 'image') {
      return `<image href="${text}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${stroke}" stroke-width="1"/>`
    }
    if (shape.type === 'ellipse') {
      return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>${label}`
    }
    if (shape.type === 'diamond') {
      return `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>${label}`
    }
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${shape.type === 'sticky' ? 8 : 14}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>${label}`
  }

  const buildExportSvg = () => {
    const all = shapesRef.current
    if (!all.length) return null
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity
    for (const shape of all) {
      minX = Math.min(minX, shape.x); minY = Math.min(minY, shape.y)
      maxX = Math.max(maxX, shape.x + shape.w); maxY = Math.max(maxY, shape.y + shape.h)
    }
    const pad = 40
    const content = [
      ...linksRef.current.map((link) => {
        const a = link.fromId ? shapesRef.current.find((item) => item.id === link.fromId) : null
        const b = link.toId ? shapesRef.current.find((item) => item.id === link.toId) : null
        if (!a && !b) return `<line x1="${link.x1}" y1="${link.y1}" x2="${link.x2}" y2="${link.y2}" stroke="#8a919c" stroke-width="1.5"/>`
        const { start, end } = linkGeometry(link, shapesById)
        return `<line x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}" stroke="#8a919c" stroke-width="1.5"/>`
      }),
      ...all.map(shapeSvg),
    ].join('')
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(maxX - minX + pad * 2)}" height="${Math.ceil(maxY - minY + pad * 2)}" viewBox="${Math.floor(minX - pad)} ${Math.floor(minY - pad)} ${Math.ceil(maxX - minX + pad * 2)} ${Math.ceil(maxY - minY + pad * 2)}"><rect x="${minX - pad}" y="${minY - pad}" width="${maxX - minX + pad * 2}" height="${maxY - minY + pad * 2}" fill="#ffffff"/><g font-family="'PingFang SC', system-ui, sans-serif">${content}</g></svg>`
  }

  const downloadText = (name, content, type) => {
    const blob = new Blob([content], { type })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const exportSvg = () => {
    const svg = buildExportSvg()
    if (!svg) { showToast?.('还没有可导出的图形', 'info'); return }
    downloadText('free-canvas.svg', svg, 'image/svg+xml;charset=utf-8')
    showToast?.('已导出 SVG', 'success')
  }

  const exportPng = () => {
    const svg = buildExportSvg()
    if (!svg) { showToast?.('还没有可导出的图形', 'info'); return }
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = Math.min(6000, image.naturalWidth || 800)
      canvas.height = Math.min(6000, image.naturalHeight || 600)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      canvas.toBlob((blob) => {
        if (!blob) { showToast?.('PNG 导出失败', 'warn'); return }
        const href = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = href
        anchor.download = 'free-canvas.png'
        anchor.click()
        URL.revokeObjectURL(href)
        showToast?.('已导出 PNG', 'success')
      }, 'image/png')
    }
    image.onerror = () => { URL.revokeObjectURL(url); showToast?.('PNG 导出失败（浏览器限制 SVG→PNG）', 'warn') }
    image.src = url
  }

  const exportMarkdown = () => {
    const all = shapesRef.current
    if (!all.length) { showToast?.('还没有可导出的图形', 'info'); return }
    const lines = ['# 自由画布', '', ...all.map((shape, index) => {
      const text = String(shape.text || '').trim()
      const kind = shape.type === 'rect' ? '矩形' : shape.type === 'ellipse' ? '圆形' : shape.type === 'diamond' ? '菱形'
        : shape.type === 'text' ? '文本' : shape.type === 'sticky' ? '便签' : shape.type === 'image' ? '图片' : shape.type === 'md' ? 'Markdown 卡片' : '图形'
      return text ? `- ${kind}「${text.slice(0, 60)}」` : `- ${kind}`
    })].filter((line) => line !== '').join('\n')
    downloadText('free-canvas.md', `${lines}\n`, 'text/markdown;charset=utf-8')
    showToast?.('已导出 Markdown 大纲', 'success')
  }

  const fitView = () => {
    const all = shapesRef.current
    if (!all.length) { setView({ x: 90, y: 70, zoom: 1 }); viewRef.current = { x: 90, y: 70, zoom: 1 }; return }
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity
    for (const shape of all) {
      minX = Math.min(minX, shape.x); minY = Math.min(minY, shape.y)
      maxX = Math.max(maxX, shape.x + shape.w); maxY = Math.max(maxY, shape.y + shape.h)
    }
    const rect = stageRef.current?.getBoundingClientRect()
    const width = Math.max(320, rect?.width || 800)
    const height = Math.max(240, rect?.height || 600)
    const pad = 60
    const zoom = clampNumber(0.2, 1.6, Math.min((width - pad * 2) / Math.max(1, maxX - minX), (height - pad * 2) / Math.max(1, maxY - minY)))
    const next = { zoom, x: width / 2 - ((minX + maxX) / 2) * zoom, y: height / 2 - ((minY + maxY) / 2) * zoom }
    viewRef.current = next
    setView(next)
  }

  const zoomAt = (factor, anchorX, anchorY) => {
    const current = viewRef.current
    const nextZoom = clampNumber(0.2, 3, current.zoom * factor)
    if (nextZoom === current.zoom) return
    const ratio = nextZoom / current.zoom
    const next = { zoom: nextZoom, x: anchorX - (anchorX - current.x) * ratio, y: anchorY - (anchorY - current.y) * ratio }
    viewRef.current = next
    setView(next)
  }

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      const rect = stage.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const current = viewRef.current
      const nextZoom = clampNumber(0.2, 3, current.zoom * (event.deltaY < 0 ? 1.1 : 0.9))
      const ratio = nextZoom / current.zoom
      const next = { zoom: nextZoom, x: x - (x - current.x) * ratio, y: y - (y - current.y) * ratio }
      viewRef.current = next
      setView(next)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const onKeyDown = (event) => {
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
      if (mod && event.key.toLowerCase() === 'c') { event.preventDefault(); copySelection(); return }
      if (mod && event.key.toLowerCase() === 'v') { event.preventDefault(); pasteClipboard(); return }
      if (mod && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicateSelected(); return }
      if (event.code === 'Space') {
        if (target instanceof HTMLElement && target.closest('button, a, [role="button"]')) return
        spaceRef.current = true
        event.preventDefault()
        return
      }
      if (event.key === 'Escape') { setSelected(new Set()); setLinkSelected(new Set()); setTool('select'); toolRef.current = 'select'; setEditing(null); setCtxMenu(null); setExportOpen(false); return }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelected(); return }
      const match = TOOLS.find((item) => item.key.toLowerCase() === event.key.toLowerCase() && !mod)
      if (match) {
        setTool(match.id)
        toolRef.current = match.id
      }
    }
    const onKeyUp = (event) => { if (event.code === 'Space') spaceRef.current = false }
    const onPaste = (event) => {
      const items = Array.from(event.clipboardData?.items || [])
      const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'))
      if (!imageItem) return
      event.preventDefault()
      insertImageFile(imageItem.getAsFile())
    }
    const onDownAway = (event) => {
      if (event.target.closest?.('.mmfree-context, .mmfree-export-menu, .mmfree-stage')) return
      setCtxMenu(null)
      setExportOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('paste', onPaste)
    document.addEventListener('pointerdown', onDownAway)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('paste', onPaste)
      document.removeEventListener('pointerdown', onDownAway)
    }
  })

  const applyColor = (color) => {
    const ids = selectedRef.current
    if (!ids.size) return
    record()
    setShapes((current) => current.map((shape) => (ids.has(shape.id) ? { ...shape, color } : shape)))
  }

  const shapesById = useMemo(() => new Map(shapes.map((shape) => [shape.id, shape])), [shapes])
  const single = selected.size === 1 ? shapesById.get([...selected][0]) : null
  const editingShape = editing ? shapesById.get(editing.id) : null
  const zoomPercent = Math.round(view.zoom * 100)

  return (
    <div className={`mmfree tool-${tool}`}>
      <div className="mmfree-bar" role="toolbar" aria-label="自由画布工具">
        <div className="mmfree-tools">
          {TOOLS.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                className={`mmfree-tool${tool === item.id ? ' is-on' : ''}`}
                onClick={() => { setTool(item.id); toolRef.current = item.id }}
                title={`${item.label}（${item.key}）`}
                aria-label={item.label}
                aria-pressed={tool === item.id}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
        <div className="mmfree-sep" />
        <div className="mmfree-tools">
          <button type="button" className="mmfree-tool" onClick={undo} disabled={!history.length} title="撤销 ⌘Z" aria-label="撤销"><Undo2 size={15} /></button>
          <button type="button" className="mmfree-tool" onClick={redo} disabled={!future.length} title="重做 ⇧⌘Z" aria-label="重做"><Redo2 size={15} /></button>
          <button type="button" className="mmfree-tool" onClick={deleteSelected} disabled={!selected.size && !linkSelected.size} title="删除" aria-label="删除选中"><Trash2 size={15} /></button>
        </div>
        {selected.size ? (
          <>
            <div className="mmfree-sep" />
            <div className="mmfree-colors" role="group" aria-label="图形颜色">
              <button type="button" className={`mmfree-color default${single && !single.color ? ' is-on' : ''}`} onClick={() => applyColor('')} title="默认颜色">默认</button>
              {SHAPE_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={single?.color === color ? 'is-on' : ''}
                  style={{ background: color }}
                  onClick={() => applyColor(color)}
                  aria-label={`颜色 ${color}`}
                />
              ))}
            </div>
          </>
        ) : null}
        <div className="mmfree-right">
          <button type="button" className="mmfree-tool" onClick={() => zoomAt(0.87, (stageRef.current?.clientWidth || 800) / 2, (stageRef.current?.clientHeight || 600) / 2)} aria-label="缩小"><ZoomOut size={15} /></button>
          <span className="mmfree-zoom">{zoomPercent}%</span>
          <button type="button" className="mmfree-tool" onClick={() => zoomAt(1.15, (stageRef.current?.clientWidth || 800) / 2, (stageRef.current?.clientHeight || 600) / 2)} aria-label="放大"><ZoomIn size={15} /></button>
          <button type="button" className="mmfree-tool" onClick={fitView} title="适配视图" aria-label="适配视图"><Maximize2 size={15} /></button>
        </div>
      </div>

      <div
        className="mmfree-stage"
        ref={stageRef}
        onPointerDown={onPointerDown}
        onDoubleClick={onDoubleClick}
      >
        <svg className="mmfree-svg" width="100%" height="100%" role="application" aria-label="自由画布">
          <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
            {links.map((link) => {
              const { start, end } = linkGeometry(link, shapesById)
              const angle = Math.atan2(end.y - start.y, end.x - start.x)
              const size = 9
              const head = [
                { x: end.x, y: end.y },
                { x: end.x - size * Math.cos(angle - Math.PI / 7), y: end.y - size * Math.sin(angle - Math.PI / 7) },
                { x: end.x - size * Math.cos(angle + Math.PI / 7), y: end.y - size * Math.sin(angle + Math.PI / 7) },
              ]
              return (
                <g key={link.id} data-mmfree-link={link.id} className={`mmfree-link${linkSelected.has(link.id) ? ' is-selected' : ''}`}>
                  <line x1={start.x} y1={start.y} x2={end.x - size * 0.7 * Math.cos(angle)} y2={end.y - size * 0.7 * Math.sin(angle)} />
                  <polygon points={head.map((point) => `${point.x},${point.y}`).join(' ')} />
                </g>
              )
            })}
            {shapes.map((shape) => {
              const isSelected = selected.has(shape.id)
              const fill = shapeFill(shape, isSelected)
              const stroke = shapeStroke(shape, isSelected)
              const fontSize = shape.type === 'sticky' ? 12.5 : shape.type === 'text' ? 13 : 12
              const lines = splitLines(shape.text, shape.w, fontSize)
              const lineHeight = fontSize * 1.42
              const textTop = shape.y + (shape.type === 'text' ? 16 : shape.h / 2 - ((lines.length - 1) * lineHeight) / 2)
              return (
                <g
                  key={shape.id}
                  data-mmfree-shape={shape.id}
                  className={`mmfree-shape type-${shape.type}${isSelected ? ' is-selected' : ''}`}
                  style={{ '--shape-color': shape.color || undefined }}
                >
                  {shape.type === 'rect' && (
                    <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={14} fill={fill} stroke={stroke} strokeWidth={isSelected ? 2 : 1.2} />
                  )}
                  {shape.type === 'ellipse' && (
                    <ellipse cx={shape.x + shape.w / 2} cy={shape.y + shape.h / 2} rx={shape.w / 2} ry={shape.h / 2} fill={fill} stroke={stroke} strokeWidth={isSelected ? 2 : 1.2} />
                  )}
                  {shape.type === 'diamond' && (
                    <polygon
                      points={`${shape.x + shape.w / 2},${shape.y} ${shape.x + shape.w},${shape.y + shape.h / 2} ${shape.x + shape.w / 2},${shape.y + shape.h} ${shape.x},${shape.y + shape.h / 2}`}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isSelected ? 2 : 1.2}
                    />
                  )}
                  {shape.type === 'sticky' && (
                    <>
                      <path
                        d={`M ${shape.x} ${shape.y + 10} Q ${shape.x} ${shape.y} ${shape.x + 10} ${shape.y} L ${shape.x + shape.w - 22} ${shape.y} L ${shape.x + shape.w} ${shape.y + 22} L ${shape.x + shape.w} ${shape.y + shape.h - 10} Q ${shape.x + shape.w} ${shape.y + shape.h} ${shape.x + shape.w - 10} ${shape.y + shape.h} L ${shape.x + 10} ${shape.y + shape.h} Q ${shape.x} ${shape.y + shape.h} ${shape.x} ${shape.y + shape.h - 10} Z`}
                        fill={fill}
                        stroke={shape.color || '#d9b96a'}
                        strokeWidth={isSelected ? 2 : 1.2}
                      />
                      <path d={`M ${shape.x + shape.w - 22} ${shape.y} L ${shape.x + shape.w - 22} ${shape.y + 22} L ${shape.x + shape.w} ${shape.y + 22}`} fill="rgba(0,0,0,.07)" stroke="#d9b96a" strokeWidth="1" />
                    </>
                  )}
                  {shape.type === 'text' && isSelected && (
                    <rect x={shape.x - 2} y={shape.y - 2} width={shape.w + 4} height={shape.h + 4} rx={8} fill="none" stroke={stroke} strokeWidth="1" strokeDasharray="4 4" />
                  )}
                  {lines.length ? (
                    <text
                      className="mmfree-text"
                      x={shape.type === 'text' ? shape.x + 4 : shape.x + shape.w / 2}
                      y={textTop}
                      textAnchor={shape.type === 'text' ? 'start' : 'middle'}
                      fontSize={fontSize}
                      fill={shape.type === 'sticky' ? '#4a3a1c' : 'var(--ink-0)'}
                      style={shape.type === 'text' ? { fontFamily: 'var(--font-serif)' } : undefined}
                    >
                      {lines.map((line, index) => (
                        <tspan key={index} x={shape.type === 'text' ? shape.x + 4 : shape.x + shape.w / 2} y={textTop + index * lineHeight}>{line || ' '}</tspan>
                      ))}
                    </text>
                  ) : null}
                </g>
              )
            })}
            {preview ? (
              preview.type === 'arrow' ? (
                <line className="mmfree-preview-line" x1={preview.x} y1={preview.y} x2={preview.x2} y2={preview.y2} />
              ) : (
                <rect className="mmfree-preview" x={preview.x} y={preview.y} width={preview.w} height={preview.h} rx={12} />
              )
            ) : null}
            {marquee ? (
              <rect className="mmfree-marquee" x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} rx={4} />
            ) : null}
            {single ? (() => {
              const handles = [
                ['nw', single.x, single.y],
                ['ne', single.x + single.w, single.y],
                ['sw', single.x, single.y + single.h],
                ['se', single.x + single.w, single.y + single.h],
              ]
              return handles.map(([corner, x, y]) => (
                <rect
                  key={corner}
                  data-handle={corner}
                  className="mmfree-handle"
                  x={x - 4.5}
                  y={y - 4.5}
                  width={9}
                  height={9}
                  rx={2}
                />
              ))
            })() : null}
          </g>
        </svg>

        {editing && editingShape ? (
          <textarea
            className="mmfree-editor"
            autoFocus
            value={editing.value}
            onChange={(event) => setEditing((current) => ({ ...current, value: event.target.value }))}
            onBlur={() => commitEditing()}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Escape') { event.preventDefault(); setEditing(null) }
              else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commitEditing() }
            }}
            style={{
              left: view.x + editingShape.x * view.zoom,
              top: view.y + editingShape.y * view.zoom,
              width: Math.max(80, editingShape.w * view.zoom),
              height: Math.max(36, editingShape.h * view.zoom),
              fontSize: Math.max(11, 13 * view.zoom),
            }}
            aria-label="编辑图形文字"
          />
        ) : null}

        {!shapes.length && !preview ? (
          <div className="mmfree-empty">
            <strong>自由画布</strong>
            <span>选一个工具，在画布上拖拽即可绘制；双击图形编辑文字。</span>
            <span>滚轮缩放 · Space + 拖拽平移 · Shift 点选多个 · ⌘Z 撤销</span>
          </div>
        ) : null}
        <div className="mmfree-hint" aria-hidden="true">
          {tool === 'select' ? '框选空白处或拖动图形' : tool === 'hand' ? '拖动平移画布' : tool === 'arrow' ? '从起点拖到终点，经过图形会自动吸附' : '在画布上拖拽绘制，单击使用默认尺寸'}
        </div>
      </div>
    </div>
  )
}