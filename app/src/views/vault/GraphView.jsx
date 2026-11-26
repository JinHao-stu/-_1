import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Compass, Focus, Minus, Plus, Search } from 'lucide-react'
import { buildGraph, computeLayout, adjacencyMap } from '../../lib/graph-layout.js'
import { Btn, EmptyState, IconBtn, Tag } from '../../components/ui/ui.jsx'
import TargetCursor from '../../components/bits/anim/TargetCursor.jsx'
import ParticleField from '../../components/ParticleField.jsx'

const W = 1000
const H = 700

// 展示用调色：玫瑰 / 梅酒 / 薰衣草（与库逻辑解耦，只作用于渲染）
const NODE_PALETTE = ['#a8446a', '#7a63d6', '#bf7a94', '#9686d6', '#a75a7a', '#6f5cc4', '#d0a0b0', '#8b6fd8']
function roseNodeColor(folder) {
  const key = String(folder || '根目录')
  let h = 0
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return NODE_PALETTE[h % NODE_PALETTE.length]
}

export default function GraphView({ notes, activePath, onOpenNote, initialLocal = false }) {
  const [query, setQuery] = useState('')
  const [localMode, setLocalMode] = useState(Boolean(initialLocal))
  const [depth, setDepth] = useState(1)
  const [hoverId, setHoverId] = useState(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [dragging, setDragging] = useState(null)
  const [manual, setManual] = useState({})
  const svgRef = useRef(null)

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      const px = ((event.clientX - rect.left) / rect.width) * W
      const py = ((event.clientY - rect.top) / rect.height) * H
      const factor = event.deltaY > 0 ? 0.92 : 1.08
      setView((v) => {
        const k = Math.max(0.35, Math.min(3.2, v.k * factor))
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
    const id = hoverId || activePath
    if (!id) return null
    const set = new Set([id, ...(adjacency.get(id) || [])])
    return set
  }, [hoverId, activePath, adjacency])

  const folders = useMemo(() => {
    const map = new Map()
    for (const n of graph.nodes) {
      const key = n.folder || '根目录'
      map.set(key, (map.get(key) || 0) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  }, [graph.nodes])

  const pos = (id) => positions[id] || layout.get(id) || { x: W / 2, y: H / 2 }

  const zoom = (factor) => {
    setView((v) => {
      const k = Math.max(0.35, Math.min(3.2, v.k * factor))
      const cx = W / 2
      const cy = H / 2
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k }
    })
  }

  const fit = () => setView({ x: 0, y: 0, k: 1 })

  const onPointerDownNode = (e, id) => {
    e.stopPropagation()
    const p = pos(id)
    setDragging({ kind: 'node', id, startX: e.clientX, startY: e.clientY, origX: p.x, origY: p.y, moved: false })
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const onPointerDownCanvas = (e) => {
    if (e.button !== 0) return
    setDragging({ kind: 'pan', startX: e.clientX, startY: e.clientY, origX: view.x, origY: view.y, moved: false })
  }

  const onPointerMove = (e) => {
    if (!dragging) return
    const dx = e.clientX - dragging.startX
    const dy = e.clientY - dragging.startY
    if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true
    if (dragging.kind === 'pan') {
      setView((v) => ({ ...v, x: dragging.origX + dx, y: dragging.origY + dy }))
    } else {
      const id = dragging.id
      setPositions((ps) => ({
        ...ps,
        [id]: { x: dragging.origX + dx / view.k, y: dragging.origY + dy / view.k },
      }))
      setManual((m) => ({ ...m, [id]: true }))
    }
  }

  const onPointerUp = () => {
    if (dragging?.kind === 'node' && !dragging.moved) onOpenNote?.(dragging.id)
    setDragging(null)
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

  return (
    <div className="graph-pane">
      <div className="graph-bar">
        <div className="vault-search" style={{ width: 210 }}>
          <Search size={13} />
          <input className="ui-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索节点…" style={{ height: 32 }} />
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
        <span className="ui-mono" style={{ marginRight: 4 }}>拖动 · 滚轮缩放</span>
        <IconBtn label="缩小" onClick={() => zoom(0.9)}><Minus size={14} /></IconBtn>
        <span className="ui-mono" style={{ minWidth: 38, textAlign: 'center' }}>{Math.round(view.k * 100)}%</span>
        <IconBtn label="放大" onClick={() => zoom(1.1)}><Plus size={14} /></IconBtn>
        <Btn size="sm" variant="subtle" onClick={fit}>适应</Btn>
      </div>

      <TargetCursor className="graph-cursor">
      <div className="graph-canvas">
        <ParticleField />
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          onPointerDown={onPointerDownCanvas}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
        >
          <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            <defs>
              <linearGradient id="coisle-link" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.55" />
                <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0.40" />
              </linearGradient>
            </defs>
            {graph.links.map((l) => {
              const a = pos(l.source)
              const b = pos(l.target)
              const on = highlight ? (highlight.has(l.source) && highlight.has(l.target)) : true
              return (
                <line
                  key={`${l.source}-${l.target}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={on ? 'url(#coisle-link)' : 'var(--line-strong)'}
                  strokeWidth={on ? 1.8 : 1.1}
                  strokeOpacity={on ? 0.62 : 0.5}
                  strokeLinecap="round"
                />
              )
            })}
            {graph.nodes.map((n) => {
              const p = pos(n.id)
              const color = roseNodeColor(n.folder)
              const r = 8.5 + Math.min(11, Math.sqrt(n.degree) * 3) + (n.id === activePath ? 3.5 : 0)
              const isMatch = !matchIds || matchIds.has(n.id)
              const isHover = hoverId === n.id
              const dim = (highlight && !highlight.has(n.id) && n.id !== activePath) || (!isMatch && !isHover)
              return (
                <g
                  key={n.id}
                  transform={`translate(${p.x},${p.y})`}
                  opacity={dim ? 0.22 : 1}
                  style={{ cursor: 'pointer' }}
                  onPointerDown={(e) => onPointerDownNode(e, n.id)}
                  onPointerEnter={() => setHoverId(n.id)}
                  onPointerLeave={() => setHoverId(null)}
                >
                  {(isHover || n.id === activePath) && (
                    <>
                      <circle r={r + 7} fill={color} fillOpacity={0.12} />
                      <circle r={r + 4} fill="none" stroke={color} strokeWidth={0.8} strokeOpacity={0.35} />
                    </>
                  )}
                  <circle r={r} fill={color} fillOpacity={n.id === activePath ? 1 : 0.86} stroke="var(--bg-1)" strokeWidth={1.4} />
                  <text className="graph-node-label" y={r + 15} textAnchor="middle" opacity={isHover || n.id === activePath || n.degree > 1 ? 1 : 0.6}>
                    {n.title}
                  </text>
                </g>
              )
            })}
          </g>
        </svg>

        <div className="graph-legend">
          {folders.map(([folder, count]) => (
            <div key={folder} className="graph-legend-item">
              <span className="graph-dot" style={{ background: roseNodeColor(folder) }} />
              {folder} · {count}
            </div>
          ))}
        </div>

        <div className="graph-hud">
          <Compass size={12} />
          {hoverId
            ? (() => {
                const n = graph.nodes.find((x) => x.id === hoverId)
                return n ? `${n.title} · ${n.degree} 条连接 · 点击打开` : ''
              })()
            : `${graph.nodes.length} 个节点 · ${graph.links.length} 条双链${graph.unresolved ? ` · ${graph.unresolved} 个未解析` : ''}`}
        </div>
      </div>
      </TargetCursor>
    </div>
  )
}