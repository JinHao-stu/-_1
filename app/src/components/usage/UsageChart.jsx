import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { smoothPath } from '../ui/Sparkline.jsx'
import { formatCompact, formatDelta, keyLabel, pctChange } from './utils.js'

const HEIGHT = 252
const PAD = { left: 54, right: 14, top: 16, bottom: 30 }
const SITE_COLOR = 'var(--accent)'
const OWN_COLOR = '#4d7fb5'
const RATIOS = [0, 0.25, 0.5, 0.75, 1]

function niceScale(maxValue) {
  const raw = Number(maxValue) || 0
  if (!(raw > 0)) return 1
  const exponent = Math.floor(Math.log10(raw))
  const base = 10 ** exponent
  const norm = raw / base
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10
  return step * base
}

/** 把上一组数据按长度重采样，使 7 → 30 → 90 天切换时曲线是形变而不是重画。 */
function sampleSeries(from, length) {
  const source = Array.isArray(from) ? from : []
  if (!source.length) return new Array(length).fill(0)
  if (source.length === length) return source.slice()
  const out = []
  for (let i = 0; i < length; i += 1) {
    const pos = length === 1 ? 0 : (i / (length - 1)) * (source.length - 1)
    const low = Math.floor(pos)
    const high = Math.min(source.length - 1, Math.ceil(pos))
    const t = pos - low
    out.push((source[low] || 0) * (1 - t) + (source[high] || 0) * t)
  }
  return out
}

function useTweenSeries(target, motionKey) {
  const targetRef = useRef(target)
  targetRef.current = target
  const fromRef = useRef(target)
  const [values, setValues] = useState(target)

  useEffect(() => {
    const next = targetRef.current
    let reduce = false
    try { reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true } catch { /* ignore */ }
    if (reduce) {
      fromRef.current = next
      setValues(next)
      return undefined
    }
    const from = sampleSeries(fromRef.current, next.length)
    const start = performance.now()
    let raf = 0
    const tick = (now) => {
      const t = Math.min(1, (now - start) / 460)
      const eased = 1 - (1 - t) ** 3
      setValues(next.map((value, index) => {
        const previous = from[index] || 0
        return previous + (value - previous) * eased
      }))
      if (t < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = next
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [motionKey])

  return values
}

function useTweenNumber(target, motionKey) {
  const [value, setValue] = useState(target)
  const fromRef = useRef(target)

  useEffect(() => {
    let reduce = false
    try { reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true } catch { /* ignore */ }
    if (reduce) { fromRef.current = target; setValue(target); return undefined }
    const from = fromRef.current
    const start = performance.now()
    let raf = 0
    const tick = (now) => {
      const t = Math.min(1, (now - start) / 460)
      const eased = 1 - (1 - t) ** 3
      setValue(from + (target - from) * eased)
      if (t < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [motionKey, target])

  return value
}

function axisLabel(value) {
  const n = Math.max(0, Number(value) || 0)
  if (n >= 1e8) return `${(n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, '')}亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '')}万`
  return Math.round(n).toLocaleString('zh-CN')
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

/**
 * Token 主折线图：公共 / 自备两条真实序列，支持 7/30/90 天与过滤。
 * 切换范围或过滤时用 rAF 在两组值之间插值，Y 轴量级同步过渡；无数据只画基线。
 */
export default function UsageChart({ days = [], site = [], own = [], priorSite = null, priorOwn = null, filter = 'all', range = 30, loading = false }) {
  const plotRef = useRef(null)
  const measuredRef = useRef(0)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState(null)

  useLayoutEffect(() => {
    const el = plotRef.current
    if (!el) return undefined
    const measure = () => {
      const next = el.clientWidth
      if (Math.abs(measuredRef.current - next) > 0.5) {
        measuredRef.current = next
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

  const motionKey = useMemo(
    () => `${range}:${filter}:${site.join('|')}:${own.join('|')}`,
    [range, filter, site, own],
  )

  const targetMax = useMemo(() => {
    const visible = filter === 'site' ? site : filter === 'own' ? own : []
    if (filter === 'all') {
      let max = 0
      for (let i = 0; i < site.length; i += 1) {
        max = Math.max(max, Number(site[i]) || 0, Number(own[i]) || 0)
      }
      return max
    }
    return visible.reduce((max, value) => Math.max(max, Number(value) || 0), 0)
  }, [filter, site, own])

  const scaleMax = niceScale(targetMax)
  const animatedMax = useTweenNumber(scaleMax, motionKey)
  const animatedSite = useTweenSeries(site, motionKey)
  const animatedOwn = useTweenSeries(own, motionKey)

  const w = Math.max(1, width || 640)
  const plotLeft = PAD.left
  const plotRight = w - PAD.right
  const plotTop = PAD.top
  const baseY = HEIGHT - PAD.bottom
  const plotWidth = Math.max(1, plotRight - plotLeft)
  const plotHeight = Math.max(1, baseY - plotTop)
  const safeMax = Math.max(1, animatedMax)
  const hasData = targetMax > 0
  const count = days.length

  const xOf = (index) => (count <= 1 ? plotLeft + plotWidth / 2 : plotLeft + (index / (count - 1)) * plotWidth)
  const yOf = (value) => baseY - (Math.max(0, Number(value) || 0) / safeMax) * plotHeight
  const pointsOf = (values) => values.map((value, index) => {
    const length = values.length
    const x = length <= 1 ? plotLeft + plotWidth / 2 : plotLeft + (index / (length - 1)) * plotWidth
    return { x, y: yOf(value), value, index }
  })

  const sitePoints = pointsOf(animatedSite)
  const ownPoints = pointsOf(animatedOwn)
  const sitePath = sitePoints.length ? smoothPath(sitePoints) : ''
  const ownPath = ownPoints.length ? smoothPath(ownPoints) : ''
  const showSite = filter === 'all' || filter === 'site'
  const showOwn = filter === 'all' || filter === 'own'

  const singlePoints = filter === 'site' ? sitePoints : ownPoints
  const areaPath = (filter !== 'all' && hasData && singlePoints.length)
    ? `${smoothPath(singlePoints)} L${singlePoints[singlePoints.length - 1].x.toFixed(1)},${baseY.toFixed(1)} L${singlePoints[0].x.toFixed(1)},${baseY.toFixed(1)} Z`
    : ''

  const setHoverFromEvent = (event) => {
    if (!hasData || !plotRef.current) return
    const rect = plotRef.current.getBoundingClientRect()
    const ratio = clamp((event.clientX - rect.left - plotLeft) / plotWidth, 0, 1)
    setHover(Math.round(ratio * Math.max(0, count - 1)))
  }

  const onKeyDown = (event) => {
    if (!hasData || !count) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    setHover((current) => {
      const start = current == null ? count - 1 : current
      return clamp(start + (event.key === 'ArrowRight' ? 1 : -1), 0, count - 1)
    })
  }

  const hoverIndex = hover != null && count ? clamp(hover, 0, count - 1) : null
  const hoverSite = hoverIndex == null ? 0 : Number(site[hoverIndex]) || 0
  const hoverOwn = hoverIndex == null ? 0 : Number(own[hoverIndex]) || 0
  const hoverTotal = hoverSite + hoverOwn
  const hoverX = hoverIndex == null ? 0 : xOf(hoverIndex)
  const hoverY = hoverIndex == null ? 0 : yOf(hoverTotal)
  const tipLeft = clamp(hoverX, 112, Math.max(112, w - 112))
  const tipAbove = hoverY > 110

  const rows = hoverIndex == null ? [] : (filter === 'all'
    ? [
      { key: 'site', name: '公共 API', value: hoverSite, prior: priorSite?.[hoverIndex], color: SITE_COLOR },
      { key: 'own', name: '自备 API', value: hoverOwn, prior: priorOwn?.[hoverIndex], color: OWN_COLOR },
    ]
    : [{
      key: filter,
      name: filter === 'site' ? '公共 API' : '自备 API',
      value: filter === 'site' ? hoverSite : hoverOwn,
      prior: filter === 'site' ? priorSite?.[hoverIndex] : priorOwn?.[hoverIndex],
      color: filter === 'site' ? SITE_COLOR : OWN_COLOR,
    }])
  const totalPrior = priorSite && priorOwn && hoverIndex != null
    ? (Number(priorSite[hoverIndex]) || 0) + (Number(priorOwn[hoverIndex]) || 0)
    : null
  const totalDelta = totalPrior != null ? pctChange(hoverTotal, totalPrior) : null

  const labelIndexes = count <= 1
    ? [0]
    : [0, Math.floor((count - 1) / 2), count - 1]

  const siteTotal = site.reduce((sum, value) => sum + (Number(value) || 0), 0)
  const ownTotal = own.reduce((sum, value) => sum + (Number(value) || 0), 0)

  return (
    <div className={`usage2-chart${loading ? ' is-loading' : ''}`}>
      {filter === 'all' ? (
        <div className="usage2-chart-legend">
          <span className="usage2-legend-item"><i className="is-site" />公共 API <b>{formatCompact(siteTotal)}</b></span>
          <span className="usage2-legend-item"><i className="is-own" />自备 API <b>{formatCompact(ownTotal)}</b></span>
          <span className="usage2-legend-total">合计 <b>{formatCompact(siteTotal + ownTotal)}</b></span>
        </div>
      ) : (
        <div className="usage2-chart-legend">
          <span className="usage2-legend-item">
            <i className={filter === 'site' ? 'is-site' : 'is-own'} />
            {filter === 'site' ? '公共 API' : '自备 API'}
            <b>{formatCompact(filter === 'site' ? siteTotal : ownTotal)}</b>
          </span>
          <span className="usage2-legend-total">合计 <b>{formatCompact(siteTotal + ownTotal)}</b></span>
        </div>
      )}

      <div
        className="usage2-chart-plot"
        ref={plotRef}
        onPointerMove={setHoverFromEvent}
        onPointerDown={setHoverFromEvent}
        onPointerLeave={() => setHover(null)}
        onFocus={() => { if (hasData && hover == null) setHover(count - 1) }}
        onBlur={() => setHover(null)}
        onKeyDown={onKeyDown}
        tabIndex={0}
        role="img"
        aria-label={`最近 ${range} 天 Token 消耗曲线，${filter === 'all' ? '公共与自备 API' : filter === 'site' ? '公共 API' : '自备 API'}${hasData ? '' : '，暂无数据'}`}
      >
        <svg className="usage2-chart-svg" viewBox={`0 0 ${w} ${HEIGHT}`} aria-hidden="true">
          <defs>
            <linearGradient id="usage2-area-site" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={SITE_COLOR} stopOpacity="0.16" />
              <stop offset="100%" stopColor={SITE_COLOR} stopOpacity="0" />
            </linearGradient>
            <linearGradient id="usage2-area-own" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={OWN_COLOR} stopOpacity="0.14" />
              <stop offset="100%" stopColor={OWN_COLOR} stopOpacity="0" />
            </linearGradient>
          </defs>

          {RATIOS.map((ratio) => {
            const y = plotTop + (1 - ratio) * plotHeight
            return (
              <g key={`grid-${ratio}`}>
                <line
                  x1={plotLeft}
                  x2={plotRight}
                  y1={y.toFixed(1)}
                  y2={y.toFixed(1)}
                  stroke="var(--line)"
                  strokeWidth="1"
                  opacity={ratio === 0 ? 0.9 : 0.55}
                />
                <text x={plotLeft - 9} y={(y + 3).toFixed(1)} textAnchor="end" className="usage2-axis-y">
                  {hasData ? axisLabel(safeMax * ratio) : (ratio === 0 ? '0' : '')}
                </text>
              </g>
            )
          })}

          {areaPath ? <path d={areaPath} fill={filter === 'site' ? 'url(#usage2-area-site)' : 'url(#usage2-area-own)'} /> : null}

          {showSite && hasData ? (
            <path d={sitePath} fill="none" stroke={SITE_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          ) : null}
          {showOwn && hasData ? (
            <path d={ownPath} fill="none" stroke={OWN_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          ) : null}

          {hoverIndex != null && hasData ? (
            <>
              <line x1={hoverX.toFixed(1)} x2={hoverX.toFixed(1)} y1={plotTop} y2={baseY} stroke="var(--line-strong)" strokeWidth="1" opacity="0.7" />
              {showSite ? (
                <circle cx={xOf(hoverIndex).toFixed(1)} cy={yOf(hoverSite).toFixed(1)} r="4" fill="var(--bg-1)" stroke={SITE_COLOR} strokeWidth="2" />
              ) : null}
              {showOwn ? (
                <circle cx={xOf(hoverIndex).toFixed(1)} cy={yOf(hoverOwn).toFixed(1)} r="4" fill="var(--bg-1)" stroke={OWN_COLOR} strokeWidth="2" />
              ) : null}
            </>
          ) : null}

          {labelIndexes.map((index) => (
            <text
              key={`x-${index}`}
              x={xOf(index).toFixed(1)}
              y={HEIGHT - 9}
              textAnchor={index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'}
              className="usage2-axis-x"
            >
              {keyLabel(days[index])}
            </text>
          ))}
        </svg>

        {!hasData && !loading ? <div className="usage2-chart-empty">所选范围内还没有 Token 消耗记录</div> : null}
        {loading ? <div className="usage2-chart-loading">正在读取用量…</div> : null}

        {hoverIndex != null && hasData ? (
          <div
            className={`usage2-chart-tip${tipAbove ? ' is-above' : ' is-below'}`}
            style={{ left: `${tipLeft}px`, top: `${hoverY}px` }}
          >
            <div className="usage2-tip-date">{keyLabel(days[hoverIndex])}</div>
            {rows.map((row) => {
              const share = hoverTotal > 0 ? (row.value / hoverTotal) * 100 : 0
              const delta = row.prior != null ? pctChange(row.value, row.prior) : null
              return (
                <div key={row.key} className="usage2-tip-row">
                  <i style={{ background: row.color }} />
                  <span>{row.name}</span>
                  <b>{formatCompact(row.value)}</b>
                  <em>占当日 {share.toFixed(0)}%</em>
                  {delta != null ? <small className={delta >= 0 ? 'is-up' : 'is-down'}>{formatDelta(delta)}</small> : null}
                </div>
              )
            })}
            <div className="usage2-tip-total">
              <span>合计</span>
              <b>{formatCompact(hoverTotal)}</b>
              {totalDelta != null ? <em>较上周同日 {formatDelta(totalDelta)}</em> : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}