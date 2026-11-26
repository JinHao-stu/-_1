import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './Sparkline.css'

const PAD_X = 3
const PAD_TOP = 6
const PAD_BOTTOM = 5

function formatDay(value) {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

/** 单调三次曲线：不会在数据点之间过冲，保持 sparkline 的克制感。 */
export function smoothPath(points) {
  if (!points.length) return ''
  if (points.length === 1) return `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`

  const n = points.length
  const slopes = []
  for (let i = 0; i < n - 1; i += 1) {
    const dx = points[i + 1].x - points[i].x
    slopes.push(dx ? (points[i + 1].y - points[i].y) / dx : 0)
  }

  const tangents = new Array(n)
  tangents[0] = slopes[0]
  tangents[n - 1] = slopes[n - 2]
  for (let i = 1; i < n - 1; i += 1) {
    const a = slopes[i - 1]
    const b = slopes[i]
    if (a * b <= 0) {
      tangents[i] = 0
    } else {
      const avg = (a + b) / 2
      const limit = 3 * Math.min(Math.abs(a), Math.abs(b))
      tangents[i] = Math.sign(avg) * Math.min(Math.abs(avg), limit)
    }
  }

  let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i]
    const p1 = points[i + 1]
    const h = (p1.x - p0.x) / 3
    const c1x = p0.x + h
    const c1y = p0.y + tangents[i] * h
    const c2x = p1.x - h
    const c2y = p1.y - tangents[i + 1] * h
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`
  }
  return d
}

/**
 * 共用 Sparkline。
 * - viewBox 跟随容器实测宽度重算坐标，不做 preserveAspectRatio="none" 拉伸。
 * - 末点用 2px 竖线标记；hover 显示日期与数值。
 * - 零数据时显示虚线基线与空态，而不是一条贴底的假曲线。
 */
export default function Sparkline({
  values = [],
  dates = null,
  height = 64,
  unit = '',
  xLabels = null,
  emptyLabel = '暂无数据',
  ariaLabel = '趋势图',
  formatValue = (v) => Number(v).toLocaleString('zh-CN'),
  color = 'var(--accent)',
  className = '',
  showAxis = true,
}) {
  const plotRef = useRef(null)
  const measuredWidth = useRef(0)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState(null)
  const uid = useId()
  const gradientId = `spark-${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`

  useLayoutEffect(() => {
    const el = plotRef.current
    if (!el) return undefined
    const measure = () => {
      const next = el.clientWidth
      if (Math.abs(measuredWidth.current - next) > 0.5) {
        measuredWidth.current = next
        setWidth(next)
        setHover(null)
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const clear = () => setHover(null)
    window.addEventListener('scroll', clear, { passive: true })
    return () => window.removeEventListener('scroll', clear)
  }, [])

  const w = Math.max(1, width || 320)
  const nums = useMemo(
    () => values.map((v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)),
    [values],
  )
  const hasData = nums.some((v) => v > 0)
  const max = Math.max(0, ...nums)

  const plotLeft = PAD_X
  const plotRight = w - PAD_X
  const plotTop = PAD_TOP
  const baseY = height - PAD_BOTTOM
  const plotWidth = Math.max(1, plotRight - plotLeft)
  const plotHeight = Math.max(1, baseY - plotTop)
  const scaleMax = max > 0 ? max * 1.1 : 1

  const points = useMemo(() => nums.map((value, index) => {
    const x = nums.length <= 1
      ? plotLeft + plotWidth / 2
      : plotLeft + (index / (nums.length - 1)) * plotWidth
    const y = baseY - (value / scaleMax) * plotHeight
    return { x, y, value, index }
  }), [nums, plotLeft, plotWidth, baseY, scaleMax, plotHeight])

  const line = hasData ? smoothPath(points) : ''
  const first = points[0]
  const last = points[points.length - 1]
  const area = hasData && first && last
    ? `${line} L${last.x.toFixed(1)},${baseY.toFixed(1)} L${first.x.toFixed(1)},${baseY.toFixed(1)} Z`
    : ''

  const gridYs = [0.25, 0.5, 0.75].map((ratio) => plotTop + plotHeight * ratio)

  const axis = xLabels || (dates && dates.length >= 2
    ? [formatDay(dates[0]), formatDay(dates[Math.floor(dates.length / 2)]), formatDay(dates[dates.length - 1])]
    : ['', '', ''])

  const move = (event) => {
    if (!hasData || !plotRef.current) return
    const rect = plotRef.current.getBoundingClientRect()
    const x = event.clientX - rect.left
    const ratio = Math.min(1, Math.max(0, (x - plotLeft) / plotWidth))
    const index = Math.round(ratio * Math.max(0, nums.length - 1))
    setHover(index)
  }

  const hovered = hover != null && hasData ? points[hover] : null
  const hoverDate = hovered && dates && dates[hovered.index] ? formatDay(dates[hovered.index]) : null
  const tipLeft = hovered ? Math.min(Math.max(hovered.x, 70), Math.max(70, w - 70)) : 0
  const tipAbove = hovered ? hovered.y > 38 : true

  return (
    <div className={`sparkline-root ${className}`.trim()} style={{ '--spark-height': `${height}px` }}>
      <div
        className="sparkline-plot"
        ref={plotRef}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setHover(null)}
      >
        <svg
          className="sparkline-svg"
          viewBox={`0 0 ${w} ${height}`}
          role="img"
          aria-label={ariaLabel}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.22" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>

          {hasData ? gridYs.map((y, i) => (
            <line
              key={`grid-${i}`}
              x1={plotLeft}
              x2={plotRight}
              y1={y.toFixed(1)}
              y2={y.toFixed(1)}
              stroke="var(--line)"
              strokeWidth="1"
              opacity="0.7"
            />
          )) : (
            <line
              x1={plotLeft}
              x2={plotRight}
              y1={baseY}
              y2={baseY}
              stroke="var(--line-strong)"
              strokeWidth="1"
              strokeDasharray="3 5"
              opacity="0.65"
            />
          )}

          {hasData ? (
            <>
              <path d={area} fill={`url(#${gradientId})`} />
              <path
                d={line}
                fill="none"
                stroke={color}
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <line
                x1={last.x.toFixed(1)}
                x2={last.x.toFixed(1)}
                y1={(last.y - 4.5).toFixed(1)}
                y2={(last.y + 4).toFixed(1)}
                stroke={color}
                strokeWidth="2"
                strokeLinecap="round"
              />
            </>
          ) : null}

          {hovered ? (
            <>
              <line
                x1={hovered.x.toFixed(1)}
                x2={hovered.x.toFixed(1)}
                y1={plotTop}
                y2={baseY}
                stroke="var(--line-strong)"
                strokeWidth="1"
                opacity="0.75"
              />
              <circle
                cx={hovered.x.toFixed(1)}
                cy={hovered.y.toFixed(1)}
                r="3.4"
                fill="var(--bg-1)"
                stroke="var(--accent)"
                strokeWidth="1.5"
              />
            </>
          ) : null}
        </svg>

        {!hasData ? <div className="sparkline-empty">{emptyLabel}</div> : null}

        {hovered ? (
          <div
            className="sparkline-tooltip"
            style={{
              left: `${tipLeft}px`,
              top: `${hovered.y}px`,
              transform: `translate(-50%, ${tipAbove ? 'calc(-100% - 7px)' : '9px'})`,
            }}
          >
            <span>{hoverDate || `第 ${hovered.index + 1} 天`}</span>
            <b>{formatValue(hovered.value)}</b>
            {unit ? <em>{unit}</em> : null}
          </div>
        ) : null}
      </div>

      {showAxis ? (
        <div className="sparkline-axis" aria-hidden="true">
          <span>{axis[0]}</span>
          <span>{axis[1]}</span>
          <span>{axis[2]}</span>
        </div>
      ) : null}
    </div>
  )
}