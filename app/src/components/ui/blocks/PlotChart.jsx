import React, { useMemo } from 'react'
import { evaluateExpression } from '../../../lib/ui-protocol.js'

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
const FALLBACK_COLORS = ['var(--accent)', '#4a7ba7', '#5f8f6b', '#b7864c']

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
    for (const point of series.points) {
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
 * 函数/参数曲线图。series 项：{ label, expr, x?, color }，
 * expr 与可选 x 都使用受控表达式（变量 + 参数，无 eval）。
 */
export default function PlotChart({
  series = [],
  xMin = -10,
  xMax = 10,
  samples = 160,
  params = {},
  varName = 'x',
  yMin = null,
  yMax = null,
  xLabel = '',
  yLabel = '',
  grid = true,
  width = 640,
  height = 360,
}) {
  const chart = useMemo(() => {
    const safeXMin = Number.isFinite(xMin) ? xMin : -10
    const safeXMax = Number.isFinite(xMax) && xMax > safeXMin ? xMax : safeXMin + 10
    const safeSamples = Math.max(20, Math.min(400, Math.round(samples) || 160))
    const scopeBase = { ...params }

    const built = series.map((item, index) => {
      const yExpr = item.yExpr ?? item.expr
      if (!yExpr) return null
      const points = []
      const span = safeXMax - safeXMin
      let parametric = false
      for (let i = 0; i < safeSamples; i += 1) {
        const t = safeXMin + span * (i / (safeSamples - 1))
        const scope = { ...scopeBase, [varName]: t }
        const py = evaluateExpression(yExpr, scope)
        let px = t
        if (item.xExpr) {
          parametric = true
          px = evaluateExpression(item.xExpr, scope)
        }
        points.push(Number.isFinite(px) && Number.isFinite(py) ? { x: px, y: py } : null)
      }
      return {
        label: item.label || `曲线 ${index + 1}`,
        color: seriesColor(item.color, index),
        points,
        parametric,
      }
    }).filter(Boolean)

    if (!built.length) return null

    const userY = yMin !== null && yMax !== null && Number.isFinite(yMin) && Number.isFinite(yMax) && yMax > yMin
    const derived = computeBounds(built, { xMin: safeXMin, xMax: safeXMax, yMin: -1, yMax: 1 })
    const anyParametric = built.some((item) => item.parametric)
    let bxMin = anyParametric ? derived.xMin : safeXMin
    let bxMax = anyParametric ? derived.xMax : safeXMax
    if (bxMax <= bxMin) { bxMin = safeXMin; bxMax = safeXMax }
    let byMin = userY ? yMin : derived.yMin
    let byMax = userY ? yMax : derived.yMax
    if (byMax <= byMin) { byMin = -1; byMax = 1 }
    if (!userY) {
      const span = byMax - byMin
      const pad = span * 0.08 || 1
      byMin -= pad
      byMax += pad
      // 数据离 0 不远时把 0 纳入视窗，读图更符合直觉。
      if (byMin > 0 && byMin < span * 0.45) byMin = 0
      if (byMax < 0 && -byMax < span * 0.45) byMax = 0
    }
    if (bxMax <= bxMin) { bxMin -= 1; bxMax += 1 }
    if (byMax <= byMin) { byMin -= 1; byMax += 1 }

    return { built, bxMin, bxMax, byMin, byMax }
  }, [series, xMin, xMax, samples, params, varName, yMin, yMax])

  if (!chart) {
    return <div className="ui-plot-empty">表达式没有产生可绘制的点，请检查变量与定义域。</div>
  }

  const padding = { left: 46, right: 18, top: 18, bottom: 34 }
  const plotWidth = Math.max(80, width - padding.left - padding.right)
  const plotHeight = Math.max(60, height - padding.top - padding.bottom)
  const { built, bxMin, bxMax, byMin, byMax } = chart
  const toX = (value) => padding.left + ((value - bxMin) / (bxMax - bxMin)) * plotWidth
  const toY = (value) => padding.top + plotHeight - ((value - byMin) / (byMax - byMin)) * plotHeight

  const xTicks = niceTicks(bxMin, bxMax, 5)
  const yTicks = niceTicks(byMin, byMax, 4)
  const ySpan = byMax - byMin

  const pathFor = (points) => {
    let path = ''
    let open = false
    for (const point of points) {
      if (!point) { open = false; continue }
      // 远离视窗的值多为渐近线，断线而不是连一条竖线。
      if (point.y < byMin - ySpan * 3 || point.y > byMax + ySpan * 3) { open = false; continue }
      const x = toX(point.x).toFixed(2)
      const y = toY(point.y).toFixed(2)
      path += `${open ? 'L' : 'M'}${x} ${y} `
      open = true
    }
    return path.trim()
  }

  const showLegend = built.length > 1

  return (
    <div className="ui-plot-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`函数图像，共 ${built.length} 条曲线${xLabel ? `，横轴 ${xLabel}` : ''}`}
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
          {byMin <= 0 && byMax >= 0 ? (
            <line x1={padding.left} y1={toY(0)} x2={padding.left + plotWidth} y2={toY(0)} strokeOpacity="0.75" />
          ) : null}
          {bxMin <= 0 && bxMax >= 0 ? (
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

        {built.map((item, index) => (
          <path
            key={`${item.label}-${index}`}
            className="ui-plot-line"
            d={pathFor(item.points)}
            stroke={item.color}
          />
        ))}
      </svg>
      {showLegend ? (
        <div className="ui-plot-legend">
          {built.map((item, index) => (
            <span className="ui-plot-legend-item" key={`${item.label}-${index}`}>
              <span className="ui-plot-dot" style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}