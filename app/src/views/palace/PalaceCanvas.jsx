/**
 * 知栖｜Wisdom Nook 画布：无限格子，拖动平移、缩放；拖格子换位置；拖到另一格合并分组；点击打开阅览室。
 *
 * 性能约定（2026-11 重写）：
 * - 平移 / 缩放只改世界层的 transform，由 rAF 直接写 DOM，不触发 React 重渲染；
 * - 网格用一块视口大小的 SVG pattern 铺满，patternTransform 跟随镜头，不再用 24000px 的巨大图层；
 * - 阅览室渲染在屏幕坐标系里（不是被 transform 的世界层），从格子位置展开到居中，永远不会被裁切。
 *
 * 视觉与交互移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）。
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Orb } from './Orb.jsx'
import { Room, RoomTabs } from './Room.jsx'
import { Moon } from './Moon.jsx'
import { iconOf } from './icons.js'
import { Arcs } from './Arcs.jsx'
import { nextFreeRoot, newGroupId, usePalaceLayout } from './store.js'
import { contentSummary, useOutlines, usePalaceContent } from './content.js'
import { getOwnerScope } from '../../lib/owner-scope.js'
import { delta, matrixOf, project, spreadDrop, spreadLayout, unproject } from './projection.js'
import './palace.css'

/** 格子边长（scale = 1 时的像素）。 */
const B = 268
const MIN_SCALE = 0.32
const MAX_SCALE = 2.4
/** 按下后移动超过这个距离才算拖动，否则算点击。 */
const DRAG_THRESHOLD = 5
const AI_LINKS_KEY = (owner) => `coisle.palace.links.v1.${owner}`

function readAiLinks() {
  try {
    const data = JSON.parse(localStorage.getItem(AI_LINKS_KEY(getOwnerScope())) || '[]')
    return (Array.isArray(data) ? data : [])
      .filter((link) => link && typeof link.from === 'string' && typeof link.to === 'string' && link.from !== link.to)
      .slice(-120)
  } catch {
    return []
  }
}

const linkPairKey = (from, to) => (from < to ? `${from}|${to}` : `${to}|${from}`)

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function capture(el, pointerId) {
  try { el.setPointerCapture(pointerId) } catch { /* 忽略 */ }
}

/** 分组展开后的大小：至少 2×2，内容多了往右下扩；拖动时多留一圈空位方便放进去。 */
function groupSize(cells, groupId, spare) {
  let cols = 2, rows = 2
  for (const c of cells) {
    if (c.parentId !== groupId) continue
    cols = Math.max(cols, c.col + 1)
    rows = Math.max(rows, c.row + 1)
  }
  return spare ? { cols: cols + 1, rows: rows + 1 } : { cols, rows }
}

/** 让最外层的所有格子都落在视野里。 */
function fitCamera(cells, size) {
  const roots = cells.filter(c => c.parentId === null)
  if (roots.length === 0) return { x: size.w / 2 - B / 2, y: size.h / 2 - B / 2, scale: 1 }
  const left = Math.min(...roots.map(c => c.col)) * B, right = (Math.max(...roots.map(c => c.col)) + 1) * B
  const top = Math.min(...roots.map(c => c.row)) * B, bottom = (Math.max(...roots.map(c => c.row)) + 1) * B
  const scale = clamp(Math.min((size.w - 80) / (right - left), (size.h - 140) / (bottom - top), 1), 0.45, 1)
  return { x: size.w / 2 - (left + right) / 2 * scale, y: size.h / 2 - (top + bottom) / 2 * scale, scale }
}

/** 轴测视图的镜头：展开后的全部格子落在视野里。 */
function spreadCamera(layout, cells, size) {
  const roots = layout.roots
  if (roots.length === 0) return fitCamera(cells, size)
  const left = Math.min(...roots.map(c => c.col)) * B, right = Math.max(...roots.map(c => c.col + c.w)) * B
  const top = Math.min(...roots.map(c => c.row)) * B, bottom = Math.max(...roots.map(c => c.row + c.h)) * B
  const pw = (right - left + bottom - top) / Math.SQRT2, ph = (right - left + bottom - top) / Math.sqrt(6)
  const scale = clamp(Math.min((size.w - 110) / pw, (size.h - 210) / ph, 1), MIN_SCALE, 1)
  return { x: size.w / 2 - (left + right) / 2 * scale, y: size.h / 2 + 12 - (top + bottom) / 2 * scale, scale }
}

/** 阅览室的最终位置：尽量大，但四周留出边距，保证内容完整可见。 */
function roomTarget(size) {
  const w = clamp(size.w - 84, 300, 880)
  const h = clamp(size.h - 150, 240, 760)
  return {
    x: Math.round((size.w - w) / 2),
    y: Math.round(Math.max(66, (size.h - h) / 2 + 10)),
    w: Math.round(w),
    h: Math.round(h),
  }
}

const NOOK_PROMPT = '我在「知栖｜Wisdom Nook」里整理笔记。请先总览我的笔记结构，再指出最值得深挖的一条线索，并给我三个可以马上做的下一步。'

/** 格子正面：左上角留白；右上角水彩图标 + 进度；左下角标题。 */
const CellFace = React.memo(function CellFace({ cell, summary, count, groupPercent, onOpen }) {
  const percent = cell.kind === 'group' ? groupPercent : summary?.percent
  return (
    <>
      <Moon icon={iconOf(cell)} percent={percent} label={cell.title}
        onOpen={cell.kind === 'group' ? undefined : () => onOpen(cell.id)} />
      {cell.kind === 'group' && <span className="mp-group-count">{count} 项</span>}
      <span className="mp-cell-title">
        {cell.subtitle !== undefined && cell.subtitle !== '' && <span className="mp-cell-sub" title={cell.subtitle}>{cell.subtitle}</span>}
        <span className="mp-cell-main" title={cell.title}>{cell.title}</span>
      </span>
    </>
  )
})

function GroupBar({ group, empty, onBack, onRename, onDelete, onError }) {
  const [title, setTitle] = useState(group.title)
  useEffect(() => setTitle(group.title), [group.title])
  const save = () => {
    if (title.trim() === group.title) return
    if (!title.trim()) { setTitle(group.title); return }
    try { onRename(title.trim()) } catch (error) { setTitle(group.title); onError?.(error.message) }
  }
  return (
    <div className="mp-groupbar" onPointerDown={e => e.stopPropagation()}>
      <button type="button" className="mp-text-btn" onClick={onBack}>← 返回宫殿</button>
      <input value={title} onChange={e => setTitle(e.target.value)} onBlur={save} onKeyDown={e => e.key === 'Enter' && e.target.blur()} />
      {empty && <button type="button" className="mp-text-btn mp-danger" onClick={onDelete}>删除空分组</button>}
    </div>
  )
}

function NamingDialog({ group, onSubmit, onClose }) {
  const [title, setTitle] = useState(group?.title || '新分组')
  return (
    <div className="mp-dialog-backdrop" onPointerDown={e => e.stopPropagation()}>
      <div className="mp-dialog" role="dialog" aria-modal="true" aria-label="给新分组起名">
        <div className="mp-dialog-head">
          <div>
            <span className="mp-eyebrow">NEW GROUP</span>
            <h2>给这个分组起个名字</h2>
          </div>
          <button type="button" className="mp-dialog-close" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <label>
          分组名
          <input value={title} autoFocus onChange={e => setTitle(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { onSubmit(title.trim() || '新分组'); } if (e.key === 'Escape') onClose() }} />
        </label>
        <div className="mp-dialog-actions">
          <button type="button" className="mp-text-btn mp-primary" onClick={() => onSubmit(title.trim() || '新分组')}>保存</button>
        </div>
      </div>
    </div>
  )
}

export default function PalaceCanvas({ model, onNavigate, initialCellId }) {
  const [layout, setLayout] = usePalaceLayout(model)
  const [aiLinks, setAiLinks] = useState(readAiLinks)
  const addAiLinks = useCallback((from, links) => {
    setAiLinks((current) => {
      const next = [
        ...current.filter((link) => !(link.from === from && links.some((item) => item.to === link.to))),
        ...links.map((item) => ({ from, to: item.to, why: item.why, at: new Date().toISOString() })),
      ].slice(-120)
      try { localStorage.setItem(AI_LINKS_KEY(getOwnerScope()), JSON.stringify(next)) } catch { /* quota */ }
      return next
    })
  }, [])
  const [content, setContent] = usePalaceContent()
  const outlines = useOutlines(model)
  // 阅读进度 / 卡片数来自知栖自己的轻量内容层；没有记录时继续沿用原来的闪卡进度。
  const contentSummaries = useMemo(() => {
    const map = new Map()
    for (const cell of model.cells) {
      if (cell.kind === 'note' || cell.kind === 'course') {
        map.set(cell.id, contentSummary(content, cell.id, outlines.get(cell.id)))
      }
    }
    return map
  }, [content, model.cells, outlines])
  const summaryFor = useCallback((id) => {
    const base = model.summaries[id]
    const extra = contentSummaries.get(id)
    if (!extra) return base
    const percent = extra.readPercent !== undefined ? extra.readPercent : base?.percent
    return { ...base, ...extra, percent }
  }, [contentSummaries, model.summaries])
  const rootRef = useRef(null)
  const worldRef = useRef(null)
  const patternRef = useRef(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [cam, setCam] = useState()
  const [openGroup, setOpenGroup] = useState()
  const [gp, setGp] = useState(0)
  const groupReturn = useRef()
  const [selected, setSelected] = useState()
  const [tab, setTab] = useState('progress')
  const [roomRect, setRoomRect] = useState()
  const [roomReady, setRoomReady] = useState(false)
  const [exiting, setExiting] = useState(false)
  const roomStart = useRef()
  const [naming, setNaming] = useState()
  const [settling, setSettling] = useState()
  const [gesture, setGesture] = useState()
  const [hover, setHover] = useState()
  const [opError, setOpError] = useState()
  const [orbShown, setOrbShown] = useState(false)
  const iso = layout.iso
  const [proj, setProj] = useState(() => (iso ? { amount: 1, spread: 1 } : { amount: 0, spread: 0 }))
  const live = useRef({ iso, proj, cam, size, m: matrixOf(proj.amount), gp: 0 })
  const anim = useRef(0)
  const frame = useRef(0)
  const flatCam = useRef()
  const pointers = useRef(new Map())
  const pinch = useRef()
  const camCommit = useRef(0)

  live.current.iso = iso
  live.current.proj = proj
  live.current.size = size
  live.current.m = matrixOf(proj.amount)

  useLayoutEffect(() => {
    const el = rootRef.current
    if (el === null) return undefined
    const ro = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const cells = useMemo(() => {
    const modelIds = new Set(model.cells.map(c => c.id))
    const list = []
    for (const cell of model.cells) {
      const stored = layout.cells[cell.id]
      if (!stored) continue
      list.push({
        ...cell,
        col: stored.col,
        row: stored.row,
        parentId: stored.parentId,
        title: layout.groups[cell.id]?.title ?? cell.title,
      })
    }
    for (const [id, group] of Object.entries(layout.groups)) {
      if (modelIds.has(id)) continue
      const stored = layout.cells[id]
      if (!stored) continue
      const count = Object.values(layout.cells).filter(c => c.parentId === id).length
      list.push({ id, itemId: id, kind: 'group', title: group.title, subtitle: `${count} 项`, parentId: null, col: stored.col, row: stored.row })
    }
    return list
  }, [model, layout.cells, layout.groups])

  const arcs = useMemo(() => {
    const ids = new Set(cells.map((cell) => cell.id))
    const seen = new Map()
    for (const arc of model.arcs || []) seen.set(linkPairKey(arc.from, arc.to), arc)
    for (const link of aiLinks) {
      if (!ids.has(link.from) || !ids.has(link.to)) continue
      const key = linkPairKey(link.from, link.to)
      if (seen.has(key)) continue
      seen.set(key, {
        from: link.from,
        to: link.to,
        strands: 2,
        why: `AI · ${link.why}`,
        lastAt: link.at || new Date().toISOString(),
      })
    }
    return [...seen.values()]
  }, [model.arcs, aiLinks, cells])

  const layoutView = useMemo(() => spreadLayout(cells), [cells])
  const m = useMemo(() => matrixOf(proj.amount), [proj.amount])

  /** 把镜头与投影写进世界层，并同步网格 pattern。不经过 React 状态。 */
  const paint = useCallback(() => {
    const world = worldRef.current
    const c = live.current.cam
    const sz = live.current.size
    if (!world || c === undefined || sz.w === 0) return
    const mm = matrixOf(live.current.proj.amount)
    const s = c.scale
    const cx = sz.w / 2, cy = sz.h / 2
    const a = mm.a * s, b = mm.b * s, cc = mm.c * s, d = mm.d * s
    const tx = cx + (mm.a * c.x + mm.c * c.y) - (mm.a * cx + mm.c * cy)
    const ty = cy + (mm.b * c.x + mm.d * c.y) - (mm.b * cx + mm.d * cy)
    world.style.transform = `matrix(${a}, ${b}, ${cc}, ${d}, ${tx}, ${ty})`
    world.style.visibility = 'visible'
    if (patternRef.current) patternRef.current.setAttribute('patternTransform', `matrix(${a}, ${b}, ${cc}, ${d}, ${tx}, ${ty})`)
  }, [])

  useLayoutEffect(() => { paint() })

  const paintSoon = useCallback(() => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => { frame.current = 0; paint() })
  }, [paint])

  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current) }, [])

  const saveCam = useCallback((next) => {
    if (next === undefined) return
    clearTimeout(camCommit.current)
    camCommit.current = setTimeout(() => {
      setLayout(prev => {
        const old = prev.camera
        if (old && Math.abs(old.x - next.x) < 0.5 && Math.abs(old.y - next.y) < 0.5 && Math.abs(old.scale - next.scale) < 0.001) return prev
        return { ...prev, camera: { x: next.x, y: next.y, scale: next.scale } }
      })
    }, 320)
  }, [setLayout])

  const commitCam = useCallback(() => {
    clearTimeout(camCommit.current)
    const next = live.current.cam
    if (next === undefined) return
    setCam(next)
    saveCam(next)
  }, [saveCam])

  const scheduleCamCommit = useCallback(() => {
    clearTimeout(camCommit.current)
    camCommit.current = setTimeout(() => {
      const next = live.current.cam
      if (next === undefined) return
      setCam(next)
      saveCam(next)
    }, 220)
  }, [saveCam])

  useEffect(() => {
    if (cam !== undefined || size.w === 0) return
    // 等数据与本地布局对齐后再定镜头（owner 身份异步就绪时不会先按空宫殿居中）
    if (!model.empty && cells.length === 0) return
    const saved = layout.camera
    const next = saved || (iso ? spreadCamera(layoutView, cells, size) : fitCamera(cells, size))
    live.current.cam = next
    setCam(next)
  }, [cam, size.w, size.h, layout.camera, iso, cells.length, model.empty]) // eslint-disable-line react-hooks/exhaustive-deps

  /** 平滑过渡到目标投影（和镜头），650ms；新的过渡会打断旧的。 */
  const animate = (to, toCam, done) => {
    const id = ++anim.current
    const from = live.current.proj, fromCam = live.current.cam
    const duration = reduceMotion() ? 0 : 650
    const start = performance.now()
    const step = (now) => {
      if (id !== anim.current) return
      const t = duration > 0 ? Math.min(1, (now - start) / duration) : 1, e = ease(t)
      const p = {
        amount: from.amount + (to.amount - from.amount) * e,
        spread: from.spread + (to.spread - from.spread) * e,
      }
      live.current.proj = p
      setProj(p)
      if (toCam !== undefined && fromCam !== undefined) {
        live.current.cam = {
          x: fromCam.x + (toCam.x - fromCam.x) * e,
          y: fromCam.y + (toCam.y - fromCam.y) * e,
          scale: fromCam.scale + (toCam.scale - fromCam.scale) * e,
        }
      }
      paint()
      if (t < 1) requestAnimationFrame(step)
      else {
        if (toCam !== undefined) commitCam()
        done?.()
      }
    }
    requestAnimationFrame(step)
  }

  const tweenGroup = (to, toCam, done) => {
    const id = ++anim.current
    const from = live.current.gp, fromCam = live.current.cam
    const duration = reduceMotion() ? 0 : 650
    const start = performance.now()
    const step = (now) => {
      if (id !== anim.current) return
      const t = duration > 0 ? Math.min(1, (now - start) / duration) : 1, e = ease(t)
      const g = from + (to - from) * e
      live.current.gp = g
      setGp(g)
      if (toCam !== undefined && fromCam !== undefined) {
        live.current.cam = {
          x: fromCam.x + (toCam.x - fromCam.x) * e,
          y: fromCam.y + (toCam.y - fromCam.y) * e,
          scale: fromCam.scale + (toCam.scale - fromCam.scale) * e,
        }
        paint()
      }
      if (t < 1) requestAnimationFrame(step)
      else {
        if (toCam !== undefined) commitCam()
        done?.()
      }
    }
    requestAnimationFrame(step)
  }

  const enterGroup = (g) => {
    const c = live.current.cam, sz = live.current.size
    if (c === undefined) return
    groupReturn.current = c
    setOpenGroup(g.id)
    setSelected(undefined)
    const { cols, rows } = groupSize(cells, g.id, false)
    const w = cols * B, h = rows * B
    const ax0 = c.x + g.col * B * c.scale, ay0 = c.y + g.row * B * c.scale
    const left = clamp(ax0, 30, Math.max(30, sz.w - 30 - (w <= sz.w - 60 ? w : B)))
    const top = clamp(ay0, 100, Math.max(100, sz.h - 90 - (h <= sz.h - 190 ? h : B)))
    live.current.gp = 0
    setGp(0)
    tweenGroup(1, { x: left - g.col * B, y: top - g.row * B, scale: 1 })
  }

  const closeGroup = () => {
    if (openGroup === undefined) return
    tweenGroup(0, groupReturn.current, () => { setOpenGroup(undefined); groupReturn.current = undefined })
  }

  const dropGroup = () => { setOpenGroup(undefined); live.current.gp = 0; setGp(0); groupReturn.current = undefined }

  const openCell = useCallback((id) => { setSelected(id) }, [])
  const openedInitialRef = useRef('')

  useEffect(() => {
    if (!initialCellId || openedInitialRef.current === initialCellId) return
    if (!cells.some((cell) => cell.id === initialCellId)) return
    openedInitialRef.current = initialCellId
    setTab('progress')
    openCell(initialCellId)
  }, [initialCellId, cells, openCell])

  const closeRoom = () => {
    if (selected === undefined || exiting) return
    if (reduceMotion()) {
      setExiting(false); setRoomReady(false); setSelected(undefined); setRoomRect(undefined)
      return
    }
    setExiting(true)
    setRoomReady(false)
    if (roomStart.current) setRoomRect(roomStart.current)
    setTimeout(() => { setExiting(false); setSelected(undefined); setRoomRect(undefined) }, 430)
  }

  const worldCell = (c) => {
    if (spreading) {
      const e = layoutView.entries.get(c.id)
      if (e !== undefined) {
        const from = c.parentId !== null ? e.origin : c, t = proj.spread
        return { col: from.col + (e.col - from.col) * t, row: from.row + (e.row - from.row) * t }
      }
    }
    if (c.parentId !== null && openGroupCell !== undefined && c.parentId === openGroupCell.id) {
      return { col: openGroupCell.col + c.col, row: openGroupCell.row + c.row }
    }
    return { col: c.col, row: c.row }
  }
  const worldCellRef = useRef(worldCell)
  worldCellRef.current = worldCell

  // 打开阅览室：从格子的屏幕位置展开到居中，纯屏幕坐标系，不受世界层 transform / 裁切影响
  useEffect(() => {
    if (selected === undefined) return undefined
    const sel = cells.find(c => c.id === selected)
    if (sel === undefined || cam === undefined || size.w === 0) return undefined
    const w = worldCellRef.current(sel)
    const p = project(m, cam.x + w.col * B * cam.scale, cam.y + w.row * B * cam.scale, size.w, size.h)
    const start = { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(B * cam.scale), h: Math.round(B * cam.scale) }
    roomStart.current = start
    setRoomReady(false)
    setRoomRect(start)
    let raf2 = 0
    const raf = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => { setRoomRect(roomTarget(size)); setRoomReady(true) })
    })
    return () => { cancelAnimationFrame(raf); cancelAnimationFrame(raf2) }
  }, [selected, size.w, size.h]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleIso = () => {
    if (cam === undefined) return
    const next = !iso
    setLayout(prev => ({ ...prev, iso: next }))
    live.current.iso = next
    dropGroup()
    if (next) flatCam.current = cam
    const nextCam = next ? spreadCamera(layoutView, cells, size) : (flatCam.current ?? fitCamera(cells, size))
    saveCam(nextCam)
    animate(
      { amount: next ? 1 : 0, spread: next ? 1 : 0 },
      nextCam,
    )
  }

  // I 键切换（在输入框里打字时不算）
  useEffect(() => {
    const onKey = (e) => {
      if (e.key.toLowerCase() !== 'i' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const root = rootRef.current
      if (root === null || !(root.matches(':hover') || root.contains(document.activeElement))) return
      const t = e.target
      if (t?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], .mp-dialog')) return
      e.preventDefault()
      toggleIso()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (openGroup !== undefined && !cells.some(c => c.id === openGroup)) dropGroup()
    if (selected !== undefined && !cells.some(c => c.id === selected)) setSelected(undefined)
  }, [cells, openGroup, selected])

  useEffect(() => {
    if (opError === undefined) return
    const t = setTimeout(() => setOpError(undefined), 4000)
    return () => clearTimeout(t)
  }, [opError])

  // ---------- 布局写操作 ----------
  const patchCell = useCallback((id, patch) => {
    setLayout(prev => {
      const current = prev.cells[id]
      if (!current) return prev
      return { ...prev, cells: { ...prev.cells, [id]: { ...current, ...patch } } }
    })
  }, [setLayout])

  const freeChildSlot = (parentId) => {
    const used = new Set(cells.filter(c => c.parentId === parentId).map(c => `${c.col},${c.row}`))
    for (let i = 0; ; i += 1) {
      const col = i % 2, row = Math.floor(i / 2)
      if (!used.has(`${col},${row}`)) return { col, row }
    }
  }

  const mergeCells = (id, ontoId) => {
    const gid = newGroupId()
    setLayout(prev => {
      const dragged = prev.cells[id], onto = prev.cells[ontoId]
      if (!dragged || !onto) return prev
      return {
        ...prev,
        groups: { ...prev.groups, [gid]: { id: gid, title: '新分组' } },
        cells: {
          ...prev.cells,
          [gid]: { id: gid, itemId: gid, kind: 'group', col: onto.col, row: onto.row, parentId: null },
          [ontoId]: { ...onto, parentId: gid, col: 0, row: 0 },
          [id]: { ...dragged, parentId: gid, col: 1, row: 0 },
        },
      }
    })
    setNaming(gid)
    setSelected(undefined)
  }

  const renameGroup = useCallback((gid, title) => {
    setLayout(prev => ({
      ...prev,
      groups: { ...prev.groups, [gid]: { ...(prev.groups[gid] || { id: gid }), id: gid, title } },
    }))
  }, [setLayout])

  const deleteGroup = (gid) => {
    if (cells.some(c => c.parentId === gid)) { setOpError('分组里还有格子，先把它们拖出去'); return }
    setLayout(prev => {
      const nextCells = { ...prev.cells }
      delete nextCells[gid]
      const nextGroups = { ...prev.groups }
      delete nextGroups[gid]
      return { ...prev, cells: nextCells, groups: nextGroups }
    })
    if (openGroup === gid) dropGroup()
  }

  const moveOut = (id) => {
    const pos = nextFreeRoot(layout.cells)
    patchCell(id, { parentId: null, ...pos })
    closeRoom()
  }

  // ---------- 镜头 ----------
  const zoomAt = (factor, px, py) => {
    const c = live.current.cam
    if (c === undefined) return undefined
    const { m: currentM, size: currentSize } = live.current
    const { x: sx, y: sy } = unproject(currentM, px, py, currentSize.w, currentSize.h)
    const scale = clamp(c.scale * factor, MIN_SCALE, MAX_SCALE)
    const r = scale / c.scale
    const next = { scale, x: sx - (sx - c.x) * r, y: sy - (sy - c.y) * r }
    live.current.cam = next
    paintSoon()
    scheduleCamCommit()
    return next
  }

  useEffect(() => {
    const el = rootRef.current
    if (el === null) return
    const onWheel = (e) => {
      if (e.target.closest?.('.mp-room, .mp-dialog')) return
      e.preventDefault()
      const c = live.current.cam
      if (c === undefined) return
      const rect = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) {
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top)
      } else {
        const d = delta(live.current.m, e.deltaX, e.deltaY)
        const next = { ...c, x: c.x - d.x, y: c.y - d.y }
        live.current.cam = next
        paintSoon()
        scheduleCamCommit()
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [paint, paintSoon, scheduleCamCommit]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 拖动 ----------
  const local = (e) => {
    const rect = rootRef.current.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const onPointerDownCapture = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pointers.current.set(e.pointerId, local(e))
    if (pointers.current.size === 2 && live.current.cam !== undefined && selected === undefined) {
      const ids = [...pointers.current.keys()]
      const a = pointers.current.get(ids[0]), b = pointers.current.get(ids[1])
      pinch.current = {
        ids,
        d: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
        c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        cam: { ...live.current.cam },
      }
      setGesture({ kind: 'pinch' })
      capture(rootRef.current, e.pointerId)
    }
  }

  const onBackgroundDown = (e) => {
    if (e.button !== 0 || live.current.cam === undefined || pinch.current || pointers.current.size > 1) return
    if (selected !== undefined) {
      closeRoom()
      return
    }
    const p = local(e)
    capture(e.currentTarget, e.pointerId)
    setGesture({ kind: 'pan', id: e.pointerId, sx: p.x, sy: p.y, cam: live.current.cam, moved: false })
  }

  const onCellDown = (e, cell) => {
    if (e.button !== 0 || pinch.current || pointers.current.size > 1) return
    e.stopPropagation()
    const p = local(e)
    capture(rootRef.current, e.pointerId)
    setGesture({ kind: 'cell', id: e.pointerId, sx: p.x, sy: p.y, cell, moved: false, px: p.x, py: p.y })
  }

  const onMove = (e) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, local(e))
    if (pinch.current) {
      const ids = pinch.current.ids
      if (pointers.current.size >= 2 && ids.every(id => pointers.current.has(id))) {
        const a = pointers.current.get(ids[0]), b = pointers.current.get(ids[1])
        const d = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y))
        const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const start = pinch.current
        const scale = clamp(start.cam.scale * (d / start.d), MIN_SCALE, MAX_SCALE)
        const anchor = unproject(live.current.m, start.c.x, start.c.y, live.current.size.w, live.current.size.h)
        const r = scale / start.cam.scale
        const pan = delta(live.current.m, c.x - start.c.x, c.y - start.c.y)
        live.current.cam = {
          scale,
          x: anchor.x - (anchor.x - start.cam.x) * r + pan.x,
          y: anchor.y - (anchor.y - start.cam.y) * r + pan.y,
        }
        paintSoon()
      }
      return
    }
    if (gesture === undefined || e.pointerId !== gesture.id) return
    const p = local(e)
    const moved = gesture.moved || Math.hypot(p.x - gesture.sx, p.y - gesture.sy) > DRAG_THRESHOLD
    if (gesture.kind === 'pan') {
      const d = delta(live.current.m, p.x - gesture.sx, p.y - gesture.sy)
      if (moved) {
        live.current.cam = { ...gesture.cam, x: gesture.cam.x + d.x, y: gesture.cam.y + d.y }
        paintSoon()
      }
      if (moved !== gesture.moved) setGesture({ ...gesture, moved })
    } else {
      setGesture({ ...gesture, moved, px: p.x, py: p.y })
    }
  }

  const onPointerUpCapture = (e) => {
    pointers.current.delete(e.pointerId)
    if (pinch.current) {
      const remaining = pinch.current.ids.filter(id => pointers.current.has(id))
      if (remaining.length < 2) {
        pinch.current = undefined
        setGesture(undefined)
        commitCam()
      }
    }
  }

  const onUp = (e) => {
    if (pinch.current) return
    if (gesture === undefined || e.pointerId !== gesture.id) return
    setGesture(undefined)
    const up = local(e)
    if (!gesture.moved && Math.hypot(up.x - gesture.sx, up.y - gesture.sy) > DRAG_THRESHOLD) gesture.moved = true
    if (gesture.kind === 'cell') { gesture.px = up.x; gesture.py = up.y }
    if (gesture.kind === 'pan') {
      if (!gesture.moved) {
        if (selected !== undefined) closeRoom()
        else if (openGroup !== undefined) closeGroup()
      } else {
        commitCam()
      }
      return
    }
    const { cell } = gesture
    if (!gesture.moved) {
      if (cell.kind === 'group') { if (!spreading && openGroup !== cell.id) enterGroup(cell) } else openCell(cell.id)
      return
    }
    const dropped = dropAt({ x: gesture.px, y: gesture.py })
    const target = dropped?.target
    if (dropped === undefined || target === undefined) return
    if (target.parentId === cell.parentId && target.col === cell.col && target.row === cell.row) return
    setSettling({ id: cell.id, ...dropped.shown })
    const settle = () => setSettling(s => (s?.id === cell.id ? undefined : s))
    const onto = cells.find(c => c.parentId === target.parentId && c.col === target.col && c.row === target.row)
    if (onto?.kind === 'group' && cell.kind !== 'group' && target.parentId === null) {
      const slot = freeChildSlot(onto.id)
      patchCell(cell.id, { parentId: onto.id, ...slot })
      setTimeout(settle, 60)
      return
    }
    if (onto !== undefined && onto.kind !== 'group' && cell.kind !== 'group' && target.parentId === null && onto.id !== cell.id) {
      mergeCells(cell.id, onto.id)
      setTimeout(settle, 60)
      return
    }
    patchCell(cell.id, target)
    setTimeout(settle, 60)
  }

  // ---------- 渲染 ----------
  const dragging = gesture?.kind === 'cell' && gesture.moved ? gesture : undefined
  const openGroupCell = openGroup !== undefined ? cells.find(c => c.id === openGroup) : undefined
  const spreading = proj.spread > 0.001 && openGroupCell === undefined
  const roomOpen = selected !== undefined

  const gsize = openGroupCell !== undefined ? groupSize(cells, openGroupCell.id, dragging !== undefined) : undefined
  const roots = cells.filter(c => c.parentId === null)
  const children = openGroupCell !== undefined ? cells.filter(c => c.parentId === openGroupCell.id) : []
  const childCount = useMemo(() => {
    const map = new Map()
    for (const c of cells) if (c.parentId !== null) map.set(c.parentId, (map.get(c.parentId) ?? 0) + 1)
    return map
  }, [cells])
  const groupPercent = useMemo(() => {
    const map = new Map()
    for (const g of cells.filter(c => c.kind === 'group')) {
      const percents = cells.filter(c => c.parentId === g.id).map(c => summaryFor(c.id)?.percent)
      if (percents.length > 0 && percents.every(p => p !== undefined)) map.set(g.id, percents.reduce((a, b) => a + b, 0) / percents.length)
    }
    return map
  }, [cells, summaryFor])

  const covered = (c) => openGroupCell !== undefined && gsize !== undefined
    && c.col >= openGroupCell.col && c.col < openGroupCell.col + gsize.cols
    && c.row >= openGroupCell.row && c.row < openGroupCell.row + gsize.rows

  const dropAt = (pt) => {
    if (cam === undefined) return undefined
    const u = unproject(m, pt.x, pt.y, size.w, size.h)
    const tile = { col: Math.floor((u.x - cam.x) / cam.scale / B), row: Math.floor((u.y - cam.y) / cam.scale / B) }
    if (spreading) return proj.spread > 0.999 ? { target: spreadDrop(layoutView, cells, tile), shown: tile } : undefined
    const groupCell = openGroupCell
    if (groupCell !== undefined) {
      const { cols, rows } = groupSize(cells, groupCell.id, dragging !== undefined)
      const gc = tile.col - groupCell.col, gr = tile.row - groupCell.row
      if (gc >= 0 && gr >= 0 && gc < cols && gr < rows) return { target: { parentId: groupCell.id, col: gc, row: gr }, shown: { col: groupCell.col + gc, row: groupCell.row + gr } }
    }
    return { target: { parentId: null, ...tile }, shown: tile }
  }

  const drop = dragging !== undefined ? dropAt({ x: dragging.px, y: dragging.py }) : undefined

  const cellNodes = useMemo(() => {
    const renderCell = (c, fade = 1) => {
      const isDragged = dragging?.cell.id === c.id
      const w = settling?.id === c.id ? settling : worldCell(c)
      let dx = 0, dy = 0
      if (isDragged && cam !== undefined) {
        const d = delta(m, dragging.px - dragging.sx, dragging.py - dragging.sy)
        dx = d.x / cam.scale
        dy = d.y / cam.scale
      }
      return (
        <div key={c.id} className={`mp-cell mp-${c.kind} ${isDragged ? 'mp-lifted' : ''}`}
          style={{
            left: w.col * B,
            top: w.row * B,
            width: B,
            height: B,
            transform: dx || dy ? `translate(${dx}px, ${dy}px)` : undefined,
            opacity: (spreading && c.parentId !== null ? proj.spread : 1) * fade,
            pointerEvents: fade < 1 ? 'none' : undefined,
          }}
          onPointerEnter={() => setHover(c.id)} onPointerLeave={() => setHover(h => (h === c.id ? undefined : h))}
          onPointerDown={e => onCellDown(e, c)}>
          <CellFace cell={c} summary={summaryFor(c.id)} count={childCount.get(c.id) ?? 0} groupPercent={groupPercent.get(c.id)} onOpen={openCell} />
        </div>
      )
    }
    return spreading ? cells.map(c => renderCell(c)) : roots.filter(c => !covered(c)).map(c => renderCell(c))
  }, [cells, summaryFor, childCount, groupPercent, spreading, proj.spread, openGroup, gp, settling, dragging, cam?.scale]) // eslint-disable-line react-hooks/exhaustive-deps

  const orbView = (() => {
    if (cam === undefined || size.w === 0) return undefined
    if (proj.amount > 0.001 || dragging !== undefined || gesture?.kind === 'pan' || roomOpen) return undefined
    const exclusions = [{ x: 0, y: 0, w: 300, h: 120 }, { x: size.w - 360, y: size.h - 90, w: 360, h: 90 }]
    const shownCells = openGroupCell !== undefined ? [...roots.filter(c => !covered(c)), ...children] : roots
    if (openGroupCell !== undefined && gsize !== undefined) {
      exclusions.push({ x: cam.x + openGroupCell.col * B * cam.scale, y: cam.y + openGroupCell.row * B * cam.scale, w: gsize.cols * B * cam.scale, h: gsize.rows * B * cam.scale })
    }
    return {
      width: size.w, height: size.h, x: cam.x, y: cam.y, spacing: B * cam.scale,
      occupied: shownCells.map(worldCell), exclusions,
    }
  })()

  const det = m.a * m.d - m.b * m.c
  const relief = {
    '--mp-facing': `matrix(${m.d / det},${-m.b / det},${-m.c / det},${m.a / det},0,0)`,
    '--mp-lift': `${-19 * proj.amount}px`,
    '--mp-relief-scale': String(1 + 0.8 * proj.amount),
    '--mp-depth': String(proj.amount),
    '--mp-ground-y': `${14.5 * proj.amount}px`,
    '--mp-ground-scale': String(1 + 0.1 * proj.amount),
  }

  const ask = (prompt) => {
    const text = String(prompt || '').trim() || '请和我聊聊这张卡片：它和我正在学的东西有什么联系？'
    if (typeof onNavigate === 'function') onNavigate('chat', { prompt: text })
  }
  const roomCell = selected !== undefined ? cells.find(c => c.id === selected) : undefined

  return (
    <div ref={rootRef} className={`mp-root ${gesture?.kind === 'pan' && gesture.moved ? 'mp-panning' : ''} ${proj.amount > 0.999 ? 'mp-iso' : ''} ${roomOpen ? 'mp-room-open' : ''} ${exiting ? 'mp-room-exiting' : ''}`}
      style={{ ...relief }}
      onPointerDownCapture={onPointerDownCapture}
      onPointerDown={onBackgroundDown} onPointerMove={onMove} onPointerUpCapture={onPointerUpCapture}
      onPointerUp={onUp} onPointerCancel={() => { pointers.current.clear(); pinch.current = undefined; setGesture(undefined) }}>
      <div className="mp-paper" />
      <svg className="mp-grid" aria-hidden="true" width={Math.max(1, size.w)} height={Math.max(1, size.h)}>
        <defs>
          <pattern id="mp-grid-pattern" ref={patternRef} width={B} height={B} patternUnits="userSpaceOnUse">
            <path d={`M ${B} 0 H 0 V ${B}`} fill="none" stroke="var(--mp-line)" strokeWidth="1" />
            <circle cx="0" cy="0" r="1.4" fill="var(--mp-dot)" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#mp-grid-pattern)" />
      </svg>
      <svg className="mp-defs" aria-hidden="true"><defs>
        <filter id="mp-watercolor-ring" x="-35%" y="-35%" width="170%" height="170%">
          <feTurbulence type="fractalNoise" baseFrequency=".12" numOctaves="2" seed="11" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="2.8" />
          <feGaussianBlur stdDeviation=".45" />
        </filter>
      </defs></svg>

      <div className="mp-world" ref={worldRef} style={{ visibility: cam === undefined ? 'hidden' : undefined }}>
        {spreading && [...layoutView.frames.values()].map((entry) => {
          const p = worldCell(entry.cell), t = proj.spread
          return <div key={entry.cell.id} className="mp-iso-folder" style={{ left: p.col * B, top: p.row * B, width: (1 + (entry.w - 1) * t) * B, height: (1 + (entry.h - 1) * t) * B, opacity: t }} />
        })}

        {cellNodes}

        {openGroupCell !== undefined && gsize !== undefined && (
          <>
            <div className="mp-group-frame" style={{ left: openGroupCell.col * B, top: openGroupCell.row * B, width: B + (gsize.cols * B - B) * gp, height: B + (gsize.rows * B - B) * gp }} />
            {gp < 0.999 && (() => {
              const c = openGroupCell
              return (
                <div key={`g-${c.id}`} className="mp-cell mp-group" style={{ left: c.col * B, top: c.row * B, width: B, height: B, opacity: 1 - gp, pointerEvents: 'none' }}>
                  <CellFace cell={c} summary={summaryFor(c.id)} count={childCount.get(c.id) ?? 0} groupPercent={groupPercent.get(c.id)} onOpen={openCell} />
                </div>
              )
            })()}
            {gp > 0.3 && children.map(c => {
              const w = worldCell(c)
              const isDragged = dragging?.cell.id === c.id
              let dx = 0, dy = 0
              if (isDragged && cam !== undefined) {
                const d = delta(m, dragging.px - dragging.sx, dragging.py - dragging.sy)
                dx = d.x / cam.scale
                dy = d.y / cam.scale
              }
              return (
                <div key={`gc-${c.id}`} className={`mp-cell mp-${c.kind} ${isDragged ? 'mp-lifted' : ''}`}
                  style={{ left: w.col * B + dx, top: w.row * B + dy, width: B, height: B, opacity: Math.min(1, (gp - 0.3) / 0.6), pointerEvents: gp > 0.999 ? undefined : 'none' }}
                  onPointerEnter={() => setHover(c.id)} onPointerLeave={() => setHover(h => (h === c.id ? undefined : h))}
                  onPointerDown={e => onCellDown(e, c)}>
                  <CellFace cell={c} summary={summaryFor(c.id)} count={childCount.get(c.id) ?? 0} groupPercent={groupPercent.get(c.id)} onOpen={openCell} />
                </div>
              )
            })}
          </>
        )}

        {drop !== undefined && <div className="mp-drop" style={{ left: drop.shown.col * B, top: drop.shown.row * B, width: B, height: B }} />}
      </div>

      {spreading && cam !== undefined && proj.amount > 0.001 && !roomOpen && (
        <Arcs arcs={arcs} cells={cells} hover={hover} amount={proj.amount} m={m} cam={cam} size={size} B={B} worldCell={worldCell} />
      )}

      <header className="mp-masthead">
        {openGroupCell === undefined ? (
          <>
            <span className="mp-eyebrow">WISDOM NOOK</span>
            <span className="mp-wordmark">知栖</span>
          </>
        ) : null}
        {roomOpen && <button type="button" className="mp-back" aria-label="回到宫殿" onPointerDown={e => e.stopPropagation()} onClick={closeRoom}><span /></button>}
        {openGroupCell !== undefined && !roomOpen && (
          <GroupBar group={openGroupCell} empty={children.length === 0} onBack={closeGroup}
            onRename={(title) => renameGroup(openGroupCell.id, title)} onDelete={() => deleteGroup(openGroupCell.id)} onError={setOpError} />
        )}
      </header>

      {model.empty && (
        <div className="mp-empty" onPointerDown={e => e.stopPropagation()}>
          <span className="mp-empty-mark" aria-hidden="true">◇</span>
          <p className="mp-empty-title">知栖还是空的</p>
          <p>写第一条笔记，它会自动铺成一格；伴学计划里的课程也会出现在这里。</p>
          <div className="mp-empty-actions">
            <button type="button" className="mp-text-btn mp-primary" onClick={() => onNavigate?.('vault')}>去写笔记</button>
            <button type="button" className="mp-text-btn" onClick={() => onNavigate?.('plan')}>打开伴学计划</button>
          </div>
        </div>
      )}
      {opError && <div className="mp-toast">{opError}</div>}

      <footer className="mp-footer" hidden={roomOpen} onPointerDown={e => e.stopPropagation()}>
        <span className="mp-gesture-hint">单指拖动 · 双指缩放 · 拖格子换位</span>
        <button type="button" className="mp-view-toggle" aria-pressed={iso} aria-keyshortcuts="I" title={iso ? '切换到平面视图（I）' : '切换到轴测视图（I）：看笔记之间的双链电弧'} onClick={toggleIso}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 10 6-10 6L2 9Z M2 13l10 6 10-6 M2 17l10 6 10-6" /></svg>
          <span>{iso ? '平面' : '轴测'}</span>
        </button>
        {!orbShown && <button type="button" className="mp-round mp-ai-orb" title="和知栖对话（打开全局对话）" onClick={() => ask(NOOK_PROMPT)}>AI</button>}
        <div className="mp-zoom">
          <button type="button" onClick={() => zoomAt(1 / 1.2, size.w / 2, size.h / 2)} disabled={(cam?.scale ?? 1) <= MIN_SCALE + 0.001}>−</button>
          <button type="button" className="mp-zoom-reset" title="显示全部" onClick={() => { const next = iso ? spreadCamera(layoutView, cells, size) : fitCamera(cells, size); live.current.cam = next; paint(); commitCam() }}>{Math.round((cam?.scale ?? 1) * 100)}%</button>
          <button type="button" onClick={() => zoomAt(1.2, size.w / 2, size.h / 2)} disabled={(cam?.scale ?? 1) >= MAX_SCALE - 0.001}>＋</button>
        </div>
      </footer>

      {roomOpen && roomRect !== undefined && roomCell !== undefined && (
        <div className={`mp-room-layer ${roomReady ? 'is-open' : ''} ${exiting ? 'is-closing' : ''}`}>
          <RoomTabs tab={tab} onTab={setTab} style={{ left: roomRect.x + roomRect.w / 2, top: 14, opacity: roomReady ? 1 : 0 }}
            counts={{ cards: contentSummaries.get(roomCell.id)?.cardCount || 0, inspirations: contentSummaries.get(roomCell.id)?.inspirationCount || 0 }} />
          <div className={`mp-room ${roomReady ? 'mp-settled' : ''}`}
            style={{ left: roomRect.x, top: roomRect.y, width: roomRect.w, height: roomRect.h }}>
            <Room
              key={roomCell.id}
              cell={roomCell}
              summary={summaryFor(roomCell.id)}
              note={roomCell.kind === 'note' ? model.notesByPath.get(roomCell.path) : undefined}
              course={roomCell.kind === 'course' ? model.coursesById.get(roomCell.id) : undefined}
              cards={roomCell.kind === 'note' ? (model.cardsByPath.get(roomCell.path) || []) : []}
              content={content}
              outline={outlines.get(roomCell.id)}
              onContent={setContent}
              peers={cells.filter((cell) => cell.id !== roomCell.id && cell.kind !== 'group').slice(0, 60).map((cell) => ({ id: cell.id, kind: cell.kind, title: cell.title, subtitle: cell.subtitle || '' }))}
              onAiLinks={(links) => addAiLinks(roomCell.id, links)}
              tab={tab}
              onClose={closeRoom}
              onAsk={ask}
              onNavigate={onNavigate}
              onMoveOut={() => moveOut(roomCell.id)}
            />
          </div>
        </div>
      )}

      <Orb view={orbView} label="打开与知栖的全局对话" open={false} onShown={setOrbShown} onToggle={() => ask(NOOK_PROMPT)} />

      {naming !== undefined && (() => {
        const group = cells.find(c => c.id === naming)
        return <NamingDialog group={group} onSubmit={(title) => { renameGroup(naming, title); setNaming(undefined) }} onClose={() => setNaming(undefined)} />
      })()}
    </div>
  )
}