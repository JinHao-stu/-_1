import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Compass, Focus, Minus, Plus, Search } from 'lucide-react'
import { buildGraph, computeLayout, adjacencyMap } from '../../lib/graph-layout.js'
import { Btn, EmptyState, IconBtn, Tag } from '../../components/ui/ui.jsx'
import TargetCursor from '../../components/bits/anim/TargetCursor.jsx'
import ParticleField from '../../components/ParticleField.jsx'
import './graph-motion.css'

const W = 1000
const H = 700

// 动效预算：超过这个节点数就关闭逐边光点，只保留呼吸与 hover。
const MAX_ANIMATED_NODES = 150
const MAX_PULSES = 220
const PULSES_PER_EDGE = 2
const VIEW_MIN_K = 0.35
const VIEW_MAX_K = 3.2

// 展示用调色：玫瑰 / 梅酒 / 薰衣草（与库逻辑解耦，只作用于渲染）
const NODE_PALETTE = ['#a8446a', '#7a63d6', '#bf7a94', '#9686d6', '#a75a7a', '#6f5cc4', '#d0a0b0', '#8b6fd8']
function roseNodeColor(folder) {
  const key = String(folder || '根目录')
  let h = 0
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return NODE_PALETTE[h % NODE_PALETTE.length]
}

// 稳定的 0..1 相位，让每个节点的呼吸不同步，但每次渲染一致。
function phaseOf(id) {
  let h = 0
  const key = String(id || '')
  for (let i = 0; i < key.length; i += 1) h = (h * 33 + key.charCodeAt(i)) >>> 0
  return (h % 997) / 997
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

export default function GraphView({ notes, activePath, onOpenNote, initialLocal = false }) {
  const [query, setQuery] = useState('')
  const [localMode, setLocalMode] = useState(Boolean(initialLocal))
  const [depth, setDepth] = useState(1)
  const [hoverId, setHoverId] = useState(null)
  const [focusedId, setFocusedId] = useState(null)
  const [focusIds, setFocusIds] = useState(null)
  const [focusTick, setFocusTick] = useState(0)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [manual, setManual] = useState({})
  const [reducedMotion, setReducedMotion] = useState(false)
  const svgRef = useRef(null)
  const canvasRef = useRef(null)
  const viewportRef = useRef(null)

  // 动画循环直接读写这些 ref，避免每帧触发 React 渲染。
  const viewTargetRef = useRef(view)
  const viewCurrentRef = useRef({ ...view })
  const reducedRef = useRef(reducedMotion)
  const highlightRef = useRef(null)
  const positionsRef = useRef({})
  const nodesRef = useRef([])
  const pulseSpecsRef = useRef([])
  const breatheRefs = useRef(new Map())
  const pulseRefs = useRef(new Map())
  const springsRef = useRef(new Map())
  const onScreenRef = useRef(true)
  const openTimerRef = useRef(0)
  const focusTimerRef = useRef(0)
  const draggingRef = useRef(null)

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!mq) return undefined
    const apply = () => setReducedMotion(mq.matches)
    apply()
    mq.addEventListener?.('change', apply)
    return () => mq.removeEventListener?.('change', apply)
  }, [])

  useEffect(() => () => {
    window.clearTimeout(openTimerRef.current)
    window.clearTimeout(focusTimerRef.current)
  }, [])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const px = ((event.clientX - rect.left) / rect.width) * W
      const py = ((event.clientY - rect.top) / rect.height) * H
      const factor = event.deltaY > 0 ? 0.92 : 1.08
      setView((v) => {
        const k = clamp(v.k * factor, VIEW_MIN_K, VIEW_MAX_K)
        return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k }
      })
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [notes.length])

  const graph = useMemo(
    () => buildGraph(notes, { localPath: localMode ? activePath : null, depth }),
    [notes, localMode, activePath, depth],
  )
  const signature = useMemo(
    () => `${graph.nodes.map((n) => n.id).join('|')}::${graph.links.length}::${localMode ? activePath : ''}::${depth}`,
    [graph, localMode, activePath, depth],
  )
  const layout = useMemo(() => {
    const iterations = graph.nodes.length > 180 ? 110 : graph.nodes.length > 80 ? 180 : 240
    return computeLayout(graph.nodes, graph.links, { width: W, height: H, iterations })
  }, [signature])
  const [positions, setPositions] = useState(() => Object.fromEntries(layout))

  useEffect(() => {
    setPositions(Object.fromEntries(layout))
    setManual({})
    setView({ x: 0, y: 0, k: 1 })
    springsRef.current.clear()
  }, [layout])

  const adjacency = useMemo(() => adjacencyMap(graph.links), [graph.links])
  const matchIds = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return null
    const set = new Set()
    for (const n of graph.nodes) {
      if (n.title.toLowerCase().includes(q) || n.path.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q))) set.add(n.id)
    }
    return set
  }, [graph.nodes, query])

  const highlight = useMemo(() => {
    const id = hoverId || focusedId || activePath
    if (!id) return null
    const set = new Set([id, ...(adjacency.get(id) || [])])
    return set
  }, [hoverId, focusedId, activePath, adjacency])

  const folders = useMemo(() => {
    const map = new Map()
    for (const n of graph.nodes) {
      const key = n.folder || '根目录'
      map.set(key, (map.get(key) || 0) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  }, [graph.nodes])

  // 每条边最多两个光点，总量封顶；大图直接关闭。
  const pulseSpecs = useMemo(() => {
    if (reducedMotion || graph.nodes.length > MAX_ANIMATED_NODES) return []
    const perEdge = graph.links.length <= 60 ? PULSES_PER_EDGE : 1
    const step = Math.max(1, Math.ceil((graph.links.length * perEdge) / MAX_PULSES))
    const degreeOf = new Map(graph.nodes.map((n) => [n.id, n.degree || 0]))
    const specs = []
    for (let index = 0; index < graph.links.length; index += step) {
      const link = graph.links[index]
      const degree = Math.max(degreeOf.get(link.source) || 0, degreeOf.get(link.target) || 0)
      const baseSpeed = 0.10 + Math.min(0.08, degree * 0.012)
      const count = Math.min(perEdge, MAX_PULSES - specs.length)
      for (let p = 0; p < count; p += 1) {
        specs.push({
          key: `${link.source}\u0000${link.target}\u0000${p}`,
          source: link.source,
          target: link.target,
          phase: ((index * 0.6180339 + p * 0.471) % 1),
          speed: baseSpeed,
        })
      }
      if (specs.length >= MAX_PULSES) break
    }
    return specs
  }, [graph.links, graph.nodes, reducedMotion])

  // 每帧读取的最新快照。
  viewTargetRef.current = view
  reducedRef.current = reducedMotion
  highlightRef.current = highlight
  positionsRef.current = positions
  nodesRef.current = graph.nodes
  pulseSpecsRef.current = pulseSpecs

  const pos = (id) => positions[id] || layout.get(id) || { x: W / 2, y: H / 2 }

  const zoom = (factor) => {
    setView((v) => {
      const k = clamp(v.k * factor, VIEW_MIN_K, VIEW_MAX_K)
      const cx = W / 2
      const cy = H / 2
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k }
    })
  }

  const fit = () => setView({ x: 0, y: 0, k: 1 })

  const cancelPendingOpen = () => {
    window.clearTimeout(openTimerRef.current)
    openTimerRef.current = 0
  }

  const scheduleOpen = (id) => {
    cancelPendingOpen()
    // 留出镜头的飞行时间，双击则取消并只做聚焦。
    openTimerRef.current = window.setTimeout(() => onOpenNote?.(id), 190)
  }

  const flashFocus = (ids) => {
    const list = Array.from(ids || []).slice(0, 40)
    if (!list.length) return
    window.clearTimeout(focusTimerRef.current)
    setFocusIds(new Set(list))
    setFocusTick((tick) => tick + 1)
    focusTimerRef.current = window.setTimeout(() => setFocusIds(null), 1500)
  }

  // 把一组节点平滑装进视野：目标 view 由动画循环缓动过去，不瞬移。
  const focusNodes = (ids, { maxK = 1.9, pad = 150 } = {}) => {
    const points = Array.from(ids || []).map((id) => pos(id)).filter(Boolean)
    if (!points.length) return
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of points) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
    const spanX = maxX - minX
    const spanY = maxY - minY
    const kx = spanX > 2 ? (W - pad * 2) / spanX : maxK
    const ky = spanY > 2 ? (H - pad * 2) / spanY : maxK
    const k = clamp(Math.min(maxK, kx, ky), 0.45, VIEW_MAX_K)
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    setView({ x: W / 2 - cx * k, y: H / 2 - cy * k, k })
    flashFocus(ids)
  }

  // 搜索防抖后自动飞到匹配节点。
  useEffect(() => {
    const q = query.trim()
    if (!q || !matchIds || !matchIds.size) return undefined
    const timer = window.setTimeout(() => focusNodes(Array.from(matchIds), { maxK: 1.7, pad: 170 }), 280)
    return () => window.clearTimeout(timer)
  }, [query, matchIds])

  // 局部图谱：开场飞向当前笔记，避免一片空白里找节点。
  useEffect(() => {
    if (!localMode || !activePath) return undefined
    const timer = window.setTimeout(() => {
      const p = positions[activePath] || layout.get(activePath)
      if (!p) return
      const k = Math.max(1.2, viewCurrentRef.current.k)
      setView({ x: W / 2 - p.x * k, y: H / 2 - p.y * k, k })
      setFocusedId(activePath)
    }, 280)
    return () => window.clearTimeout(timer)
  }, [signature, localMode, activePath])

  // 单循环：镜头缓动 + 节点呼吸 + 拖拽回弹 + 边光点；不可见时暂停。
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let frame = 0
    const tick = (now) => {
      raf = window.requestAnimationFrame(tick)
      if (document.hidden || !onScreenRef.current) {
        last = now
        return
      }
      const dt = Math.min(64, Math.max(1, now - last))
      last = now
      const reduced = reducedRef.current
      const target = viewTargetRef.current
      const current = viewCurrentRef.current
      if (reduced) {
        current.x = target.x
        current.y = target.y
        current.k = target.k
      } else {
        const alpha = 1 - Math.exp(-dt / 95)
        current.x += (target.x - current.x) * alpha
        current.y += (target.y - current.y) * alpha
        current.k += (target.k - current.k) * alpha
        if (Math.abs(target.x - current.x) < 0.2 && Math.abs(target.y - current.y) < 0.2 && Math.abs(target.k - current.k) < 0.0015) {
          current.x = target.x
          current.y = target.y
          current.k = target.k
        }
      }
      if (viewportRef.current) {
        viewportRef.current.setAttribute('transform', `translate(${current.x.toFixed(2)} ${current.y.toFixed(2)}) scale(${current.k.toFixed(4)})`)
      }
      if (reduced) return

      frame += 1
      const nodes = nodesRef.current
      const bigGraph = nodes.length > MAX_ANIMATED_NODES
      // 大图把呼吸降到约 30fps，省下逐帧布局写入。
      if (frame % (bigGraph ? 2 : 1) === 0) {
        const seconds = now / 1000
        for (const node of nodes) {
          const el = breatheRefs.current.get(node.id)
          if (!el) continue
          const spring = springsRef.current.get(node.id)
          let ox = 0
          let oy = 0
          if (spring) {
            const steps = Math.min(5, Math.max(1, Math.round(dt / 16)))
            const h = dt / 1000 / steps
            for (let s = 0; s < steps; s += 1) {
              const ax = -90 * spring.ox - 13 * spring.vx
              const ay = -90 * spring.oy - 13 * spring.vy
              spring.vx += ax * h
              spring.vy += ay * h
              spring.ox += spring.vx * h
              spring.oy += spring.vy * h
            }
            if (Math.abs(spring.ox) < 0.06 && Math.abs(spring.oy) < 0.06 && Math.abs(spring.vx) < 0.8 && Math.abs(spring.vy) < 0.8) {
              springsRef.current.delete(node.id)
            } else {
              ox = spring.ox
              oy = spring.oy
            }
          }
          const phase = phaseOf(node.id)
          const omega = (seconds * Math.PI * 2) / (5.4 + phase * 2.8) + phase * Math.PI * 2
          const scale = 1 + Math.sin(omega) * (0.014 + phase * 0.006)
          const dx = Math.cos(omega * 0.71 + phase * 5) * (0.9 + phase * 0.7)
          const dy = Math.sin(omega * 0.57 + phase * 7) * (0.9 + phase * 0.7)
          el.setAttribute('transform', `translate(${(dx + ox).toFixed(2)} ${(dy + oy).toFixed(2)}) scale(${scale.toFixed(4)})`)
        }
      }

      const specs = pulseSpecsRef.current
      if (specs.length) {
        const snapshot = positionsRef.current
        const seconds = now / 1000
        const active = highlightRef.current
        for (const spec of specs) {
          const el = pulseRefs.current.get(spec.key)
          if (!el) continue
          const a = snapshot[spec.source]
          const b = snapshot[spec.target]
          if (!a || !b) {
            el.setAttribute('opacity', '0')
            continue
          }
          const engaged = active ? (active.has(spec.source) || active.has(spec.target)) : false
          const t = (seconds * spec.speed * (engaged ? 2.4 : 1) + spec.phase) % 1
          const fade = Math.sin(Math.PI * t)
          el.setAttribute('cx', (a.x + (b.x - a.x) * t).toFixed(1))
          el.setAttribute('cy', (a.y + (b.y - a.y) * t).toFixed(1))
          el.setAttribute('r', (1.2 + fade * 1.35).toFixed(2))
          el.setAttribute('opacity', (0.12 + fade * 0.78).toFixed(2))
        }
      }
    }
    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [])

  // reduced-motion 关闭后清掉残留的呼吸位移。
  useEffect(() => {
    if (!reducedMotion) return
    springsRef.current.clear()
    for (const el of breatheRefs.current.values()) el.removeAttribute('transform')
  }, [reducedMotion])

  // 图谱容器离开视口时暂停循环；回来时恢复。
  useEffect(() => {
    const el = canvasRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => {
      onScreenRef.current = entry.isIntersecting
    }, { threshold: 0.01 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [notes.length])

  const beginDrag = (state, e) => {
    cancelPendingOpen()
    const next = { ...state, samples: [{ t: performance.now(), x: e.clientX, y: e.clientY }] }
    draggingRef.current = next
  }

  const pushSample = (state, e) => {
    if (!state.samples) state.samples = []
    state.samples.push({ t: performance.now(), x: e.clientX, y: e.clientY })
    if (state.samples.length > 8) state.samples.shift()
  }

  const sampleVelocity = (state) => {
    const samples = state.samples || []
    if (samples.length < 2) return { vx: 0, vy: 0 }
    const lastSample = samples[samples.length - 1]
    // 只取最近 140ms 内的样本；松手前停顿过久就不给惯性，避免“自己滑走”。
    if (performance.now() - lastSample.t > 120) return { vx: 0, vy: 0 }
    let first = samples[samples.length - 1]
    for (let i = samples.length - 2; i >= 0; i -= 1) {
      if (lastSample.t - samples[i].t > 140) break
      first = samples[i]
    }
    const dt = lastSample.t - first.t
    if (dt < 1) return { vx: 0, vy: 0 }
    return { vx: (lastSample.x - first.x) / dt, vy: (lastSample.y - first.y) / dt }
  }

  const onPointerDownNode = (e, id) => {
    e.stopPropagation()
    springsRef.current.delete(id)
    setFocusedId(id)
    const p = pos(id)
    beginDrag({ kind: 'node', id, startX: e.clientX, startY: e.clientY, origX: p.x, origY: p.y, moved: false }, e)
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const onPointerDownCanvas = (e) => {
    if (e.button !== 0) return
    cancelPendingOpen()
    beginDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, origX: view.x, origY: view.y, moved: false }, e)
  }

  const onPointerMove = (e) => {
    const active = draggingRef.current
    if (!active) return
    const dx = e.clientX - active.startX
    const dy = e.clientY - active.startY
    if (Math.abs(dx) + Math.abs(dy) > 3) active.moved = true
    pushSample(active, e)
    if (active.kind === 'pan') {
      const next = { ...viewTargetRef.current, x: active.origX + dx, y: active.origY + dy }
      // 平移跟手，不做缓动，避免手感发飘。
      viewCurrentRef.current = next
      setView(next)
    } else {
      const id = active.id
      setPositions((ps) => ({
        ...ps,
        [id]: { x: active.origX + dx / viewCurrentRef.current.k, y: active.origY + dy / viewCurrentRef.current.k },
      }))
      setManual((m) => ({ ...m, [id]: true }))
    }
  }

  const finishDrag = (e, { allowOpen = true } = {}) => {
    const active = draggingRef.current
    if (!active) return
    draggingRef.current = null
    const velocity = sampleVelocity(active)
    if (active.kind === 'pan') {
      if (active.moved && !reducedRef.current) {
        const glideX = clamp(velocity.vx * 90, -150, 150)
        const glideY = clamp(velocity.vy * 90, -150, 150)
        if (Math.abs(glideX) > 1 || Math.abs(glideY) > 1) {
          setView((v) => ({ ...v, x: v.x + glideX, y: v.y + glideY }))
        }
      }
      return
    }
    if (active.moved) {
      if (!reducedRef.current) {
        const k = viewCurrentRef.current.k || 1
        const vx = clamp((velocity.vx * 1000) / k, -240, 240)
        const vy = clamp((velocity.vy * 1000) / k, -240, 240)
        if (Math.abs(vx) > 8 || Math.abs(vy) > 8) {
          springsRef.current.set(active.id, { ox: 0, oy: 0, vx, vy })
        }
      }
      return
    }
    if (!allowOpen) return
    if (e?.metaKey || e?.altKey || e?.ctrlKey) {
      focusNodes([active.id], { maxK: 1.9, pad: 150 })
      return
    }
    // 先让镜头飞向节点，再打开笔记；双击会取消这次打开。
    focusNodes([active.id], { maxK: 1.85, pad: 150 })
    scheduleOpen(active.id)
  }

  const focusFolder = (folder) => {
    const ids = graph.nodes.filter((n) => (n.folder || '根目录') === folder).map((n) => n.id)
    if (ids.length) focusNodes(ids, { maxK: 1.45, pad: 170 })
  }

  if (!notes.length) {
    return (
      <EmptyState
        icon={<Compass size={22} />}
        title="图谱还没有节点"
        desc="图谱直接来自笔记里的 [[双链]]。先新建一篇笔记，写下第一个链接，它就会出现在这里。"
      />
    )
  }

  const hudText = hoverId
    ? (() => {
        const n = graph.nodes.find((x) => x.id === hoverId)
        return n ? `${n.title} · ${n.degree} 条连接 · 单击打开 · 双击聚焦` : ''
      })()
    : query.trim() && matchIds
      ? `${matchIds.size} 个匹配 · 镜头已定位`
      : `${graph.nodes.length} 个节点 · ${graph.links.length} 条双链${graph.unresolved ? ` · ${graph.unresolved} 个未解析` : ''}`

  return (
    <div className="graph-pane">
      <div className="graph-bar">
        <div className="vault-search" style={{ width: 210 }}>
          <Search size={13} />
          <input
            className="ui-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setQuery('') }}
            placeholder="搜索节点…"
            aria-label="搜索图谱节点"
            style={{ height: 32 }}
          />
        </div>
        <Btn size="sm" variant={localMode ? 'primary' : 'ghost'} onClick={() => setLocalMode((v) => !v)} disabled={!activePath}>
          <Focus size={12} /> {localMode ? '局部图谱' : '全局图谱'}
        </Btn>
        {localMode && (
          <select className="ui-select" value={depth} onChange={(e) => setDepth(Number(e.target.value))} style={{ width: 96, height: 32, padding: '0 10px', fontSize: 12 }}>
            <option value={1}>1 层邻居</option>
            <option value={2}>2 层邻居</option>
          </select>
        )}
        <span className="ui-spacer" />
        <span className="ui-mono" style={{ marginRight: 4 }}>拖动 · 滚轮缩放 · 双击聚焦</span>
        <IconBtn label="缩小" onClick={() => zoom(0.9)}><Minus size={14} /></IconBtn>
        <span className="ui-mono" style={{ minWidth: 38, textAlign: 'center' }}>{Math.round(view.k * 100)}%</span>
        <IconBtn label="放大" onClick={() => zoom(1.1)}><Plus size={14} /></IconBtn>
        <Btn size="sm" variant="subtle" onClick={fit}>适应</Btn>
      </div>

      <TargetCursor className="graph-cursor">
      <div className="graph-canvas" ref={canvasRef}>
        <ParticleField />
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={`知识图谱，${graph.nodes.length} 个节点，${graph.links.length} 条连接。Tab 键在节点间移动，回车打开。`}
          onPointerDown={onPointerDownCanvas}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => finishDrag(e)}
          onPointerCancel={(e) => finishDrag(e, { allowOpen: false })}
          onPointerLeave={(e) => finishDrag(e, { allowOpen: false })}
        >
          <g ref={viewportRef}>
            <defs>
              <linearGradient id="coisle-link" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.62" />
                <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0.46" />
              </linearGradient>
              <radialGradient id="coisle-pulse-glow">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.9" />
                <stop offset="60%" stopColor="var(--accent)" stopOpacity="0.35" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
              </radialGradient>
            </defs>

            <g className="graph-links" aria-hidden="true">
              {graph.links.map((l) => {
                const a = pos(l.source)
                const b = pos(l.target)
                const hot = highlight ? (highlight.has(l.source) && highlight.has(l.target)) : false
                const dimEdge = Boolean(highlight) && !hot
                return (
                  <line
                    key={`${l.source}\u0000${l.target}`}
                    className={`graph-link${hot ? ' is-hot' : ''}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={hot ? 'url(#coisle-link)' : 'var(--line-strong)'}
                    strokeWidth={hot ? 2.2 : 1.1}
                    strokeOpacity={dimEdge ? 0.14 : hot ? 0.9 : 0.5}
                    strokeLinecap="round"
                  />
                )
              })}
            </g>

            <g className="graph-pulses" aria-hidden="true">
              {pulseSpecs.map((spec) => (
                <circle
                  key={spec.key}
                  ref={(el) => {
                    if (el) pulseRefs.current.set(spec.key, el)
                    else pulseRefs.current.delete(spec.key)
                  }}
                  className={`graph-pulse${highlight && (highlight.has(spec.source) || highlight.has(spec.target)) ? ' is-hot' : ''}`}
                  r="1.4"
                  opacity="0"
                />
              ))}
            </g>

            <g className="graph-nodes">
              {graph.nodes.map((n) => {
                const p = pos(n.id)
                const color = roseNodeColor(n.folder)
                const r = 8.5 + Math.min(11, Math.sqrt(n.degree) * 3) + (n.id === activePath ? 3.5 : 0)
                const isMatch = !matchIds || matchIds.has(n.id)
                const isHover = hoverId === n.id
                const isFocused = focusedId === n.id
                const isActive = n.id === activePath
                // 搜索命中的节点始终保持可见，避免“已定位却看不清”。
                const dim = (highlight && !highlight.has(n.id) && !isMatch) || (!isMatch && !isHover)
                const showHalo = isHover || isFocused || isActive
                return (
                  <g
                    key={n.id}
                    className={`graph-node${isHover ? ' is-hover' : ''}${isFocused ? ' is-focused' : ''}${isActive ? ' is-active' : ''}${isMatch ? ' is-match' : ' is-dim'}`}
                    transform={`translate(${p.x},${p.y})`}
                    opacity={dim ? 0.22 : 1}
                    tabIndex={0}
                    role="link"
                    aria-label={`${n.title}，${n.degree} 条连接，回车打开`}
                    onPointerDown={(e) => onPointerDownNode(e, n.id)}
                    onPointerEnter={() => setHoverId(n.id)}
                    onPointerLeave={() => setHoverId(null)}
                    onFocus={(e) => {
                      setFocusedId(n.id)
                      if (e.currentTarget.matches?.(':focus-visible')) focusNodes([n.id], { maxK: 1.7, pad: 140 })
                    }}
                    onBlur={() => setFocusedId((cur) => (cur === n.id ? null : cur))}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      cancelPendingOpen()
                      focusNodes([n.id], { maxK: 1.9, pad: 150 })
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        e.stopPropagation()
                        cancelPendingOpen()
                        onOpenNote?.(n.id)
                      } else if (e.key === 'Escape') {
                        setFocusedId(null)
                        e.currentTarget.blur()
                      }
                    }}
                  >
                    <g ref={(el) => {
                      if (el) breatheRefs.current.set(n.id, el)
                      else breatheRefs.current.delete(n.id)
                    }}>
                      {showHalo && (
                        <>
                          <circle className="graph-node-halo" r={r + 7} fill={color} fillOpacity={isActive ? 0.18 : 0.12} />
                          <circle className="graph-node-orbit" r={r + 4.5} fill="none" stroke={color} strokeWidth={0.9} strokeOpacity={isActive ? 0.62 : 0.4} />
                        </>
                      )}
                      <circle className="graph-node-core" r={r} fill={color} fillOpacity={isActive ? 1 : 0.88} stroke="var(--bg-1)" strokeWidth={1.4} />
                      <text className="graph-node-label" y={r + 15} textAnchor="middle" opacity={isHover || isFocused || isActive || n.degree > 1 ? 1 : 0.6}>
                        {n.title}
                      </text>
                    </g>
                    {focusIds?.has(n.id) && (
                      <circle key={`focus-${focusTick}`} className="graph-focus-halo" r={r + 6} />
                    )}
                  </g>
                )
              })}
            </g>
          </g>
        </svg>

        <div className="graph-legend" aria-label="按文件夹聚焦">
          {folders.map(([folder, count]) => (
            <button
              key={folder}
              type="button"
              className="graph-legend-item"
              onClick={() => focusFolder(folder)}
              aria-label={`聚焦 ${folder} 的 ${count} 个节点`}
            >
              <span className="graph-dot" style={{ background: roseNodeColor(folder) }} />
              {folder} · {count}
            </button>
          ))}
        </div>

        <div className="graph-hud" aria-live="polite">
          <Compass size={12} />
          {hudText}
        </div>
      </div>
      </TargetCursor>
    </div>
  )
}