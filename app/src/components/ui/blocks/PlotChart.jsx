import React, { useEffect, useMemo, useRef, useState } from 'react'
import { evaluateExpression } from '../../../lib/ui-protocol.js'
import {
  catmullRomPath,
  formatNumber,
  heightColor,
  normalize3D,
  project3D,
  sampleSurface,
  sortPointSeries,
} from '../../../lib/plot-studio.js'

const COLORS = {
  accent: 'var(--accent)',
  rose: '#c25b7d',
  blue: '#4a7ba7',
  green: '#5f8f6b',
  amber: '#b7864c',
  violet: '#8b6aa7',
  teal: '#3b8c8a',
  ink: 'var(--ink-2)',
}
const FALLBACK_COLORS = ['var(--accent)', '#4a7ba7', '#5f8f6b', '#b7864c', '#8b6aa7', '#c25b7d', '#3b8c8a']

export function seriesColor(token, index = 0) {
  if (COLORS[token]) return COLORS[token]
  if (typeof token === 'string' && /^#[0-9a-f]{6}$/i.test(token)) return token
  return FALLBACK_COLORS[index % FALLBACK_COLORS.length]
}

function niceTicks(min, max, count = 5) {
  const span = max - min
  if (!Number.isFinite(span) || span <= 0) return [min]
  const rough = span / count
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const residual = rough / magnitude
  const step = (residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10) * magnitude
  const start = Math.ceil(min / step) * step
  const ticks = []
  for (let value = start; value <= max + step * 1e-9; value += step) {
    ticks.push(Number(value.toFixed(10)))
    if (ticks.length > 20) break
  }
  return ticks
}

function formatTick(value) {
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 10000) return value.toExponential(1)
  if (abs >= 100) return String(Math.round(value))
  if (abs >= 10) return String(Math.round(value * 10) / 10)
  if (abs >= 1) return String(Math.round(value * 100) / 100)
  return String(Math.round(value * 1000) / 1000)
}

function computeBounds(seriesList, fallback) {
  let xMin = Infinity
  let xMax = -Infinity
  let yMin = Infinity
  let yMax = -Infinity
  for (const series of seriesList) {
    for (const point of series.points || []) {
      if (!point) continue
      if (point.x < xMin) xMin = point.x
      if (point.x > xMax) xMax = point.x
      if (point.y < yMin) yMin = point.y
      if (point.y > yMax) yMax = point.y
    }
  }
  if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) return fallback
  if (xMax - xMin < 1e-9) { xMin -= 1; xMax += 1 }
  if (yMax - yMin < 1e-9) { yMin -= 1; yMax += 1 }
  return { xMin, xMax, yMin, yMax }
}

/**
 * 函数/参数曲线图（可交互）。
 * 旧用法（只传 series/xMin/xMax/params）完全兼容；新增：
 *  - 拖动空白处平移、滚轮缩放、双击复位；
 *  - 悬停十字线与坐标读数；
 *  - 点列曲线的控制点可拖；选中函数曲线后拖圆形把手可上下平移；
 *  - 点击曲线/图例选中，供「带这段图去问 AI」使用。
 */
export default function PlotChart({
  series = [],
  xMin = -10,
  xMax = 10,
  samples = 240,
  params = {},
  varName = 'x',
  yMin = null,
  yMax = null,
  xLabel = '',
  yLabel = '',
  grid = true,
  width = 640,
  height = 360,
  interactive = true,
  selectedIndex = -1,
  onSelect,
  onPointMove,
  onLift,
  onViewChange,
  resetSignal = 0,
}) {
  const padding = { left: 48, right: 18, top: 18, bottom: 34 }
  const plotWidth = Math.max(80, width - padding.left - padding.right)
  const plotHeight = Math.max(60, height - padding.top - padding.bottom)
  const wrapRef = useRef(null)
  const svgRef = useRef(null)
  const dragRef = useRef(null)
  const panRef = useRef(null)
  const [hover, setHover] = useState(null)
  const [dragging, setDragging] = useState(null)
  // 没有外部选中状态时（如 lesson 的 sim 直接复用本组件）用内部选中，保证仍可点选。
  const [innerSelected, setInnerSelected] = useState(-1)
  const activeSelected = selectedIndex >= 0 ? selectedIndex : innerSelected
  const selectSeries = (index) => {
    setInnerSelected(index)
    onSelect?.(index)
  }

  const safeXMin = Number.isFinite(xMin) ? xMin : -10
  const safeXMax = Number.isFinite(xMax) && xMax > safeXMin ? xMax : safeXMin + 10

  const baseView = useMemo(() => {
    const scoped = series.map((item, index) => {
      if (Array.isArray(item.points) && item.points.length) {
        return { index, points: sortPointSeries(item.points), color: seriesColor(item.color, index) }
      }
      const ySource = item.expr ?? item.yExpr
      if (!ySource) return { index, points: [], color: seriesColor(item.color, index) }
      const count = Math.max(20, Math.min(400, Math.round(samples) || 240))
      const lift = Number(item.lift) || 0
      const points = []
      for (let i = 0; i < count; i += 1) {
        const t = safeXMin + ((safeXMax - safeXMin) * i) / (count - 1)
        const scope = { ...params, [varName]: t }
        const y = evaluateExpression(ySource, scope)
        const px = item.xExpr ? evaluateExpression(item.xExpr, scope) : t
        points.push(Number.isFinite(px) && Number.isFinite(y) ? { x: px, y: y + lift } : null)
      }
      return { index, points, color: seriesColor(item.color, index) }
    })
    const userY = yMin !== null && yMax !== null && Number.isFinite(yMin) && Number.isFinite(yMax) && yMax > yMin
    const derived = computeBounds(scoped, { xMin: safeXMin, xMax: safeXMax, yMin: -1, yMax: 1 })
    const anyParametric = series.some((item) => Boolean(item.xExpr))
    let bxMin = anyParametric ? derived.xMin : safeXMin
    let bxMax = anyParametric ? derived.xMax : safeXMax
    if (bxMax <= bxMin) { bxMin = safeXMin; bxMax = safeXMax }
    let byMin = userY ? yMin : derived.yMin
    let byMax = userY ? yMax : derived.yMax
    if (!userY) {
      const span = byMax - byMin
      const pad = span * 0.08 || 1
      byMin -= pad
      byMax += pad
      if (byMin > 0 && byMin < span * 0.45) byMin = 0
      if (byMax < 0 && -byMax < span * 0.45) byMax = 0
    }
    if (bxMax <= bxMin) { bxMin -= 1; bxMax += 1 }
    if (byMax <= byMin) { byMin -= 1; byMax += 1 }
    return { xMin: bxMin, xMax: bxMax, yMin: byMin, yMax: byMax }
    // params 只影响自动 y 边界；它变化时不重置视窗，只更新「复位」用的基准。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, params, safeXMin, safeXMax, samples, yMin, yMax, varName])

  const baseRef = useRef(baseView)
  baseRef.current = baseView
  const [view, setView] = useState(baseView)
  const viewRef = useRef(view)
  viewRef.current = view
  const onViewChangeRef = useRef(onViewChange)
  onViewChangeRef.current = onViewChange
  useEffect(() => {
    onViewChangeRef.current?.(view)
  }, [view])
  const resetKey = `${safeXMin}|${safeXMax}|${yMin}|${yMax}|${resetSignal}`
  const lastResetKey = useRef(resetKey)
  useEffect(() => {
    if (lastResetKey.current === resetKey && lastResetKey.current !== undefined) return
    lastResetKey.current = resetKey
    setView(baseRef.current)
  }, [resetKey])
  // 首次挂载时把 key 记下；上面用「key 变化才复位」避免参数变化重置视窗。
  useEffect(() => { lastResetKey.current = resetKey }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const visibleSeries = series.map((item, index) => ({
    ...item,
    index,
    color: seriesColor(item.color, index),
    hidden: item.visible === false,
  }))

  const built = useMemo(() => visibleSeries.map((item) => {
    if (item.hidden) return { ...item, points: [], pointList: [] }
    if (Array.isArray(item.points) && item.points.length) {
      return { ...item, points: sortPointSeries(item.points), pointList: sortPointSeries(item.points) }
    }
    const ySource = item.expr ?? item.yExpr
    if (!ySource) return { ...item, points: [], pointList: [] }
    const count = Math.max(20, Math.min(600, Math.round(samples) || 240))
    const lift = Number(item.lift) || 0
    // 参数曲线按参数区间采样；普通函数按当前视窗采样，放大后仍有足够分辨率。
    const spanMin = item.xExpr ? safeXMin : view.xMin
    const spanMax = item.xExpr ? safeXMax : view.xMax
    const points = []
    for (let i = 0; i < count; i += 1) {
      const t = spanMin + ((spanMax - spanMin) * i) / (count - 1)
      const scope = { ...params, [varName]: t }
      const y = evaluateExpression(ySource, scope)
      const px = item.xExpr ? evaluateExpression(item.xExpr, scope) : t
      points.push(Number.isFinite(px) && Number.isFinite(y) ? { x: px, y: y + lift } : null)
    }
    return { ...item, expr: ySource, points, pointList: [] }
  }), [visibleSeries, safeXMin, safeXMax, view.xMin, view.xMax, samples, params, varName]) // eslint-disable-line react-hooks/exhaustive-deps

  const hasRenderable = built.some((item) => item.points.some(Boolean))
  const toX = (value) => padding.left + ((value - view.xMin) / (view.xMax - view.xMin)) * plotWidth
  const toY = (value) => padding.top + plotHeight - ((value - view.yMin) / (view.yMax - view.yMin)) * plotHeight
  const fromScreen = (clientX, clientY) => {
    const svg = svgRef.current
    if (!svg) return null
    const rect = svg.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    const sx = ((clientX - rect.left) / rect.width) * width
    const sy = ((clientY - rect.top) / rect.height) * height
    return {
      sx,
      sy,
      x: view.xMin + ((sx - padding.left) / plotWidth) * (view.xMax - view.xMin),
      y: view.yMin + ((padding.top + plotHeight - sy) / plotHeight) * (view.yMax - view.yMin),
    }
  }

  // 原生 wheel listener：React 的 onWheel 是 passive，无法 preventDefault。
  useEffect(() => {
    const element = wrapRef.current
    if (!element || !interactive) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      const svg = svgRef.current
      if (!svg) return
      const rect = svg.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const current = viewRef.current
      const sx = ((event.clientX - rect.left) / rect.width) * width
      const sy = ((event.clientY - rect.top) / rect.height) * height
      const point = {
        x: current.xMin + ((sx - padding.left) / plotWidth) * (current.xMax - current.xMin),
        y: current.yMin + ((padding.top + plotHeight - sy) / plotHeight) * (current.yMax - current.yMin),
      }
      const factor = event.deltaY > 0 ? 1.14 : 0.88
      const next = {
        xMin: point.x - (point.x - current.xMin) * factor,
        xMax: point.x + (current.xMax - point.x) * factor,
        yMin: point.y - (point.y - current.yMin) * factor,
        yMax: point.y + (current.yMax - point.y) * factor,
      }
      if (next.xMax - next.xMin < 1e-7 || next.yMax - next.yMin < 1e-7) return
      setView(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
    // fromScreen 依赖 view；用 viewRef 读取最新值，这里只需要重新绑定一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive])

  const handles = useMemo(() => {
    if (!interactive) return []
    const list = []
    for (const item of built) {
      if (item.hidden) continue
      if (item.pointList?.length) {
        item.pointList.forEach((point, pointIndex) => list.push({ index: item.index, pointIndex, point }))
      } else if (item.index === activeSelected && item.expr && !item.xExpr && onLift) {
        const anchorX = view.xMin <= 0 && view.xMax >= 0 ? 0 : (view.xMin + view.xMax) / 2
        const base = evaluateExpression(item.expr, { ...params, [varName]: anchorX })
        if (Number.isFinite(base)) {
          list.push({ index: item.index, pointIndex: -1, point: { x: anchorX, y: base + (Number(item.lift) || 0) } })
        }
      }
    }
    return list
  }, [built, interactive, activeSelected, view.xMin, view.xMax, params, varName, onLift])

  const onPointerDown = (event) => {
    if (!interactive) return
    const point = fromScreen(event.clientX, event.clientY)
    if (!point) return
    let closest = null
    let closestDistance = 13
    for (const handle of handles) {
      const distance = Math.hypot(toX(handle.point.x) - point.sx, toY(handle.point.y) - point.sy)
      if (distance < closestDistance) { closestDistance = distance; closest = handle }
    }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
    if (closest) {
      dragRef.current = { ...closest, anchorX: closest.point.x, startLift: Number(series[closest.index]?.lift) || 0 }
      setDragging({ index: closest.index, pointIndex: closest.pointIndex })
      setHover(point)
      event.preventDefault()
      return
    }
    panRef.current = { clientX: event.clientX, clientY: event.clientY, view: { ...view } }
    setDragging({ pan: true })
  }

  const onPointerMove = (event) => {
    if (!interactive) return
    const point = fromScreen(event.clientX, event.clientY)
    if (!point) return
    setHover(point)
    const drag = dragRef.current
    if (drag) {
      if (drag.pointIndex >= 0) {
        onPointMove?.(drag.index, drag.pointIndex, {
          x: Math.max(view.xMin, Math.min(view.xMax, point.x)),
          y: point.y,
        })
      } else if (drag.anchorX !== undefined) {
        const source = built[drag.index]?.expr || ''
        const base = evaluateExpression(source, { ...params, [varName]: drag.anchorX })
        if (Number.isFinite(base)) onLift?.(drag.index, point.y - base)
      }
      return
    }
    const pan = panRef.current
    if (!pan) return
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const unitsPerCssX = ((pan.view.xMax - pan.view.xMin) / plotWidth) * (width / rect.width)
    const unitsPerCssY = ((pan.view.yMax - pan.view.yMin) / plotHeight) * (height / rect.height)
    const dx = (event.clientX - pan.clientX) * unitsPerCssX
    const dy = (event.clientY - pan.clientY) * unitsPerCssY
    setView({
      xMin: pan.view.xMin - dx,
      xMax: pan.view.xMax - dx,
      yMin: pan.view.yMin + dy,
      yMax: pan.view.yMax + dy,
    })
  }

  const endPointer = (event) => {
    dragRef.current = null
    panRef.current = null
    setDragging(null)
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
  }

  const resetView = () => {
    setView(baseRef.current)
    setHover(null)
  }

  if (!hasRenderable) {
    return (
      <div className="ui-plot-wrap" ref={wrapRef}>
        <div className="ui-plot-empty">
          表达式没有产生可绘制的点，请检查变量与定义域（横轴 {varName}）。
        </div>
      </div>
    )
  }

  const xTicks = niceTicks(view.xMin, view.xMax, 5)
  const yTicks = niceTicks(view.yMin, view.yMax, 4)
  const ySpan = view.yMax - view.yMin

  const pathFor = (points) => {
    let path = ''
    let open = false
    for (const point of points) {
      if (!point) { open = false; continue }
      if (point.y < view.yMin - ySpan * 3 || point.y > view.yMax + ySpan * 3) { open = false; continue }
      if (point.x < view.xMin - (view.xMax - view.xMin) || point.x > view.xMax + (view.xMax - view.xMin)) { open = false; continue }
      const x = toX(point.x).toFixed(2)
      const y = toY(point.y).toFixed(2)
      path += `${open ? 'L' : 'M'}${x} ${y} `
      open = true
    }
    return path.trim()
  }

  const smoothPathFor = (points) => {
    const clipped = points.filter((point) => point.x >= view.xMin && point.x <= view.xMax)
    return catmullRomPath(clipped, toX, toY)
  }

  const readoutSeries = built.find((item) => item.index === activeSelected && !item.hidden && !item.xExpr && item.expr)
    || built.find((item) => !item.hidden && item.expr && !item.xExpr)
  const readoutY = hover && readoutSeries?.expr
    ? evaluateExpression(readoutSeries.expr, { ...params, [varName]: hover.x }) + (Number(readoutSeries.lift) || 0)
    : null

  return (
    <div className="ui-plot-wrap" ref={wrapRef}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`可交互函数图像，共 ${built.length} 条曲线${xLabel ? `，横轴 ${xLabel}` : ''}`}
        className={`ui-plot-svg${interactive ? ' is-interactive' : ''}${dragging ? ' is-dragging' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={() => { if (!dragRef.current && !panRef.current) setHover(null) }}
        onDoubleClick={interactive ? resetView : undefined}
      >
        {grid ? (
          <g className="ui-plot-grid">
            {xTicks.map((tick) => (
              <line key={`gx-${tick}`} x1={toX(tick)} y1={padding.top} x2={toX(tick)} y2={padding.top + plotHeight} />
            ))}
            {yTicks.map((tick) => (
              <line key={`gy-${tick}`} x1={padding.left} y1={toY(tick)} x2={padding.left + plotWidth} y2={toY(tick)} />
            ))}
          </g>
        ) : null}

        <g className="ui-plot-axis">
          <line x1={padding.left} y1={padding.top + plotHeight} x2={padding.left + plotWidth} y2={padding.top + plotHeight} />
          <line x1={padding.left} y1={padding.top} x2={padding.left} y2={padding.top + plotHeight} />
          {view.yMin <= 0 && view.yMax >= 0 ? (
            <line x1={padding.left} y1={toY(0)} x2={padding.left + plotWidth} y2={toY(0)} strokeOpacity="0.75" />
          ) : null}
          {view.xMin <= 0 && view.xMax >= 0 ? (
            <line x1={toX(0)} y1={padding.top} x2={toX(0)} y2={padding.top + plotHeight} strokeOpacity="0.75" />
          ) : null}
        </g>

        {xTicks.map((tick) => (
          <text key={`tx-${tick}`} className="ui-plot-tick" x={toX(tick)} y={padding.top + plotHeight + 15} textAnchor="middle">
            {formatTick(tick)}
          </text>
        ))}
        {yTicks.map((tick) => (
          <text key={`ty-${tick}`} className="ui-plot-tick" x={padding.left - 7} y={toY(tick) + 3} textAnchor="end">
            {formatTick(tick)}
          </text>
        ))}

        {xLabel ? (
          <text className="ui-plot-label" x={padding.left + plotWidth} y={height - 4} textAnchor="end">{xLabel}</text>
        ) : null}
        {yLabel ? (
          <text className="ui-plot-label" x={4} y={padding.top + 2} textAnchor="start">{yLabel}</text>
        ) : null}

        {built.map((item) => {
          if (item.hidden) return null
          const isPointSeries = item.pointList?.length
          const d = isPointSeries ? smoothPathFor(item.points) : pathFor(item.points)
          if (!d) return null
          return (
            <path
              key={`${item.label}-${item.index}`}
              className={`ui-plot-line${item.index === activeSelected ? ' is-selected' : ''}`}
              d={d}
              stroke={item.color}
              onPointerDown={(event) => {
                event.stopPropagation()
                selectSeries(item.index)
              }}
            />
          )
        })}

        {built.map((item) => {
          if (item.hidden || !item.pointList?.length) return null
          return item.pointList.map((point, pointIndex) => (
            <circle
              key={`pt-${item.index}-${pointIndex}`}
              className={`ui-plot-point${item.index === activeSelected ? ' is-selected' : ''}`}
              cx={toX(point.x)}
              cy={toY(point.y)}
              r={item.index === activeSelected ? 5.5 : 4.5}
              fill={item.color}
            />
          ))
        })}

        {handles.filter((handle) => handle.pointIndex < 0).map((handle) => (
          <g key={`handle-${handle.index}`} className="ui-plot-handle-group">
            <line
              x1={toX(handle.point.x)}
              y1={padding.top}
              x2={toX(handle.point.x)}
              y2={padding.top + plotHeight}
              className="ui-plot-handle-guide"
            />
            <circle
              className="ui-plot-handle"
              cx={toX(handle.point.x)}
              cy={toY(handle.point.y)}
              r={6}
              fill={seriesColor(series[handle.index]?.color, handle.index)}
            />
          </g>
        ))}

        {hover && !dragging?.pan ? (
          <g className="ui-plot-cursor" aria-hidden="true">
            <line x1={toX(hover.x)} y1={padding.top} x2={toX(hover.x)} y2={padding.top + plotHeight} />
            <line x1={padding.left} y1={toY(hover.y)} x2={padding.left + plotWidth} y2={toY(hover.y)} />
            {readoutY !== null && Number.isFinite(readoutY) ? (
              <circle cx={toX(hover.x)} cy={toY(readoutY)} r={3.5} fill={readoutSeries?.color || 'var(--accent)'} />
            ) : null}
          </g>
        ) : null}

        {hover ? (
          <g className="ui-plot-readout" aria-live="polite">
            <rect x={padding.left + 8} y={padding.top + 8} width={186} height={readoutY !== null && Number.isFinite(readoutY) ? 42 : 24} rx="7" />
            <text x={padding.left + 16} y={padding.top + 24}>
              {`x = ${formatNumber(hover.x, 3)}`}
            </text>
            <text x={padding.left + 104} y={padding.top + 24}>
              {`y = ${formatNumber(hover.y, 3)}`}
            </text>
            {readoutY !== null && Number.isFinite(readoutY) ? (
              <text x={padding.left + 16} y={padding.top + 41} className="ui-plot-readout-sub">
                {`${readoutSeries?.label || '曲线'}：y = ${formatNumber(readoutY, 3)}`}
              </text>
            ) : null}
          </g>
        ) : null}

        {!hover ? (
          <text className="ui-plot-hint" x={padding.left + plotWidth} y={padding.top + 14} textAnchor="end">
            {interactive ? '滚轮缩放 · 拖动平移 · 双击复位' : ''}
          </text>
        ) : null}
      </svg>

      {built.length > 1 ? (
        <div className="ui-plot-legend">
          {built.map((item) => (
            <button
              type="button"
              className={`ui-plot-legend-item${item.index === activeSelected ? ' is-selected' : ''}${item.hidden ? ' is-hidden' : ''}`}
              key={`${item.label}-${item.index}`}
              onClick={() => selectSeries(item.index)}
              aria-pressed={item.index === activeSelected}
            >
              <span className="ui-plot-dot" style={{ background: item.color }} />
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ------------------------------------------------------------------
// 3D：Canvas 2D 投影（无第三方 3D 库）
// ------------------------------------------------------------------

export function SurfacePlot3D({
  expr = 'sin(x)*cos(y)',
  mode = 'surface',
  xMin = -5,
  xMax = 5,
  yMin = -5,
  yMax = 5,
  res = 26,
  params = {},
  points = [],
  width = 640,
  height = 400,
  resetSignal = 0,
  onData,
}) {
  const canvasRef = useRef(null)
  const wrapRef = useRef(null)
  const dragRef = useRef(null)
  const [yaw, setYaw] = useState(-0.65)
  const [pitch, setPitch] = useState(0.48)
  const [zoom, setZoom] = useState(1)
  const [dragging, setDragging] = useState(false)

  const pointCloud = useMemo(
    () => (Array.isArray(points) ? points : [])
      .filter((point) => [point?.x, point?.y, point?.z].every((value) => Number.isFinite(Number(value))))
      .map((point) => ({ x: Number(point.x), y: Number(point.y), z: Number(point.z) })),
    [points],
  )

  const bounds = useMemo(() => {
    if (!pointCloud.length) return { xMin, xMax, yMin, yMax }
    const xs = pointCloud.map((point) => point.x)
    const ys = pointCloud.map((point) => point.y)
    return {
      xMin: Math.min(xMin, ...xs),
      xMax: Math.max(xMax, ...xs),
      yMin: Math.min(yMin, ...ys),
      yMax: Math.max(yMax, ...ys),
    }
  }, [pointCloud, xMin, xMax, yMin, yMax])

  const surface = useMemo(() => {
    if (pointCloud.length) {
      let zMin = Infinity
      let zMax = -Infinity
      for (const point of pointCloud) {
        zMin = Math.min(zMin, point.z)
        zMax = Math.max(zMax, point.z)
      }
      if (!Number.isFinite(zMin)) return { grid: [], points: [], zMin: 0, zMax: 1, error: '没有可绘制的三维点' }
      if (zMax - zMin < 1e-9) { zMin -= 0.5; zMax += 0.5 }
      return { grid: [], points: pointCloud, zMin, zMax, error: '' }
    }
    return sampleSurface({ expr, xMin, xMax, yMin, yMax, res, params })
  }, [pointCloud, expr, xMin, xMax, yMin, yMax, res, params])
  const stateRef = useRef({ yaw, pitch, zoom })
  stateRef.current = { yaw, pitch, zoom }

  const lastReset = useRef(resetSignal)
  useEffect(() => {
    lastReset.current = resetSignal
  }, [])
  useEffect(() => {
    if (lastReset.current === resetSignal) return
    lastReset.current = resetSignal
    setYaw(-0.65)
    setPitch(0.48)
    setZoom(1)
  }, [resetSignal])

  useEffect(() => {
    onData?.(surface)
  }, [surface, onData])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const context = canvas.getContext('2d')
    if (!context) return
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawSurface(context, {
      surface, mode, width, height, yaw, pitch, zoom, bounds,
    })
  }, [surface, mode, width, height, yaw, pitch, zoom, bounds])

  useEffect(() => {
    const element = wrapRef.current
    if (!element) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      setZoom((value) => Math.max(0.45, Math.min(3.2, value * (event.deltaY > 0 ? 0.9 : 1.1))))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const onPointerDown = (event) => {
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
    dragRef.current = { clientX: event.clientX, clientY: event.clientY, yaw, pitch }
    setDragging(true)
  }
  const onPointerMove = (event) => {
    const drag = dragRef.current
    if (!drag) return
    setYaw(drag.yaw + (event.clientX - drag.clientX) * 0.012)
    setPitch(Math.max(-1.25, Math.min(1.3, drag.pitch + (event.clientY - drag.clientY) * 0.01)))
  }
  const onPointerUp = (event) => {
    dragRef.current = null
    setDragging(false)
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
  }

  return (
    <div className="ui-plot-3d" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className={`ui-plot-3d-canvas${dragging ? ' is-dragging' : ''}`}
        style={{ aspectRatio: `${width} / ${height}` }}
        role="img"
        aria-label={`三维${mode === 'scatter' ? '散点' : '曲面'}：z = ${expr}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      <div className="ui-plot-3d-hint">拖动旋转 · 滚轮缩放</div>
      {surface.error ? <div className="ui-plot-error is-overlay">{surface.error}</div> : null}
    </div>
  )
}

function readCssColor(name, fallback) {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return value || fallback
  } catch { return fallback }
}

function drawSurface(context, { surface, mode, width, height, yaw, pitch, zoom, bounds }) {
  const background = readCssColor('--bg-1', '#ffffff') || '#ffffff'
  context.clearRect(0, 0, width, height)
  context.fillStyle = background
  context.fillRect(0, 0, width, height)
  if (!surface?.points?.length && !surface?.grid?.length) return
  const ink = readCssColor('--ink-2', '#555555') || '#555555'
  const line = readCssColor('--line', '#dddddd') || '#dddddd'
  const scale = Math.min(width, height) * 0.36 * zoom
  const cx = width / 2
  const cy = height / 2 + height * 0.03
  const grid = surface.grid
  const zBounds = { ...bounds, zMin: surface.zMin, zMax: surface.zMax }
  const project = (x, y, z) => project3D(normalize3D(x, y, z, zBounds), { yaw, pitch, scale, cx, cy })

  // 底面参考框：先画，给 3D 一点空间感。
  context.strokeStyle = line
  context.lineWidth = 1
  const corners = [
    [bounds.xMin, bounds.yMin], [bounds.xMax, bounds.yMin],
    [bounds.xMax, bounds.yMax], [bounds.xMin, bounds.yMax],
  ].map(([x, y]) => project(x, y, surface.zMin))
  context.beginPath()
  corners.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, point.y)
    else context.lineTo(point.x, point.y)
  })
  context.closePath()
  context.stroke()

  if (surface.points?.length) {
    const dots = surface.points.map((point) => ({
      ...project(point.x, point.y, point.z),
      z: point.z,
    }))
    dots.sort((a, b) => b.depth - a.depth)
    for (const dot of dots) {
      const t = (dot.z - surface.zMin) / (surface.zMax - surface.zMin || 1)
      context.beginPath()
      context.fillStyle = heightColor(t, 0.92)
      context.arc(dot.x, dot.y, Math.max(1.8, 4.6 * dot.perspective * Math.sqrt(zoom)), 0, Math.PI * 2)
      context.fill()
    }
    drawAxes(context, { project, bounds, zMin: surface.zMin, zMax: surface.zMax, ink, line })
    return
  }

  if (mode === 'scatter') {
    const dots = []
    const step = Math.max(1, Math.round(grid.length / 15))
    for (let j = 0; j < grid.length; j += step) {
      for (let i = 0; i < grid[j].length; i += step) {
        const point = grid[j][i]
        if (!point) continue
        const projected = project(point.x, point.y, point.z)
        dots.push({ ...projected, z: point.z })
      }
    }
    dots.sort((a, b) => b.depth - a.depth)
    for (const dot of dots) {
      const t = (dot.z - surface.zMin) / (surface.zMax - surface.zMin || 1)
      context.beginPath()
      context.fillStyle = heightColor(t, 0.92)
      context.arc(dot.x, dot.y, Math.max(1.6, 4.4 * dot.perspective * Math.sqrt(zoom)), 0, Math.PI * 2)
      context.fill()
    }
    drawAxes(context, { project, bounds, zMin: surface.zMin, zMax: surface.zMax, ink, line })
    return
  }

  const cells = []
  for (let j = 0; j < grid.length - 1; j += 1) {
    for (let i = 0; i < grid[j].length - 1; i += 1) {
      const a = grid[j][i]
      const b = grid[j][i + 1]
      const c = grid[j + 1][i + 1]
      const d = grid[j + 1][i]
      if (!a || !b || !c || !d) continue
      const pa = project(a.x, a.y, a.z)
      const pb = project(b.x, b.y, b.z)
      const pc = project(c.x, c.y, c.z)
      const pd = project(d.x, d.y, d.z)
      const z = (a.z + b.z + c.z + d.z) / 4
      cells.push({
        points: [pa, pb, pc, pd],
        depth: (pa.depth + pb.depth + pc.depth + pd.depth) / 4,
        z,
      })
    }
  }
  cells.sort((a, b) => b.depth - a.depth)
  for (const cell of cells) {
    const t = (cell.z - surface.zMin) / (surface.zMax - surface.zMin || 1)
    context.beginPath()
    context.moveTo(cell.points[0].x, cell.points[0].y)
    for (let index = 1; index < cell.points.length; index += 1) {
      context.lineTo(cell.points[index].x, cell.points[index].y)
    }
    context.closePath()
    context.fillStyle = heightColor(t, 0.93)
    context.fill()
    context.strokeStyle = heightColor(t, 0.32)
    context.lineWidth = 0.7
    context.stroke()
  }
  drawAxes(context, { project, bounds, zMin: surface.zMin, zMax: surface.zMax, ink, line })
}

function drawAxes(context, { project, bounds, zMin, zMax, ink, line }) {
  const origin = project(bounds.xMin, bounds.yMin, zMin)
  const axes = [
    { end: project(bounds.xMax, bounds.yMin, zMin), label: 'x' },
    { end: project(bounds.xMin, bounds.yMax, zMin), label: 'y' },
    { end: project(bounds.xMin, bounds.yMin, zMax), label: 'z' },
  ]
  context.strokeStyle = line
  context.lineWidth = 1.2
  context.fillStyle = ink
  context.font = '12px ui-sans-serif, system-ui, sans-serif'
  for (const axis of axes) {
    context.beginPath()
    context.moveTo(origin.x, origin.y)
    context.lineTo(axis.end.x, axis.end.y)
    context.stroke()
    context.fillText(axis.label, axis.end.x + 5, axis.end.y - 4)
  }
  context.fillStyle = ink
  context.font = '10px ui-monospace, monospace'
  context.fillText(`z ${formatNumber(zMin, 2)} → ${formatNumber(zMax, 2)}`, 12, 18)
}