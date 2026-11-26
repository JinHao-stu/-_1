import React, { useEffect, useMemo, useRef, useState } from 'react'
import { formatCompact, formatFull, keyLabel } from './utils.js'

/**
 * 每日 Token 构成：公共（底） / 自备（顶）堆叠柱，右侧给出自备占比关键指标。
 * 柱高为当日总量相对于范围内最大日；段与段之间留 2px 表面间隙。
 */
export default function StackedBars({ days = [], site = [], own = [], range = 30, priorShare = null, loading = false }) {
  const [hover, setHover] = useState(null)
  const scrollRef = useRef(null)

  // 90 天时柱图会横向滚动；始终把视口停在最新一天。
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const frame = requestAnimationFrame(() => { el.scrollLeft = el.scrollWidth })
    return () => cancelAnimationFrame(frame)
  }, [days.length])

  useEffect(() => {
    const clear = () => setHover(null)
    window.addEventListener('scroll', clear, { passive: true })
    return () => window.removeEventListener('scroll', clear)
  }, [])

  const rows = useMemo(() => days.map((day, index) => {
    const siteValue = Number(site[index]) || 0
    const ownValue = Number(own[index]) || 0
    const total = siteValue + ownValue
    return { day, index, siteValue, ownValue, total }
  }), [days, site, own])

  const max = rows.reduce((acc, row) => Math.max(acc, row.total), 0)
  const siteTotal = rows.reduce((acc, row) => acc + row.siteValue, 0)
  const ownTotal = rows.reduce((acc, row) => acc + row.ownValue, 0)
  const total = siteTotal + ownTotal
  const share = total > 0 ? (ownTotal / total) * 100 : null
  const shareDelta = share != null && priorShare != null ? share - priorShare : null
  const hasData = total > 0
  const hovered = hover != null ? rows[hover] : null
  const hoverShare = hovered && hovered.total > 0 ? (hovered.ownValue / hovered.total) * 100 : 0

  const labelIndexes = rows.length <= 1
    ? [0]
    : [0, Math.floor((rows.length - 1) / 2), rows.length - 1]

  return (
    <section className={`usage2-bars${loading ? ' is-loading' : ''}`} aria-label="每日 Token 构成">
      <div className="usage2-bars-main">
        <div className="usage2-bars-head">
          <div>
            <span className="usage2-bars-kicker">BILLING FLOW</span>
            <h4>每日 Token 构成</h4>
          </div>
          <span className="usage2-bars-note">公共 + 自备 · 近 {range} 天</span>
        </div>

        <div className="usage2-bars-readout" aria-live="polite">
          {hovered ? (
            <>
              <b>{keyLabel(hovered.day)}</b>
              <span>公共 {formatCompact(hovered.siteValue)}</span>
              <span>自备 {formatCompact(hovered.ownValue)}</span>
              <span>自备占比 {hovered.total > 0 ? hoverShare.toFixed(0) : 0}%</span>
            </>
          ) : (
            <>
              <b>每日总量</b>
              <span>悬停任意柱查看构成</span>
              <span>合计 {formatCompact(total)}</span>
            </>
          )}
        </div>

        <div className="usage2-bars-scroll" ref={scrollRef} style={{ '--days': rows.length }}>
          <div className="usage2-bars-plot">
            {rows.map((row) => {
              const sitePct = row.total > 0 ? (row.siteValue / row.total) * 100 : 0
              const ownPct = row.total > 0 ? (row.ownValue / row.total) * 100 : 0
              const heightPct = max > 0 ? Math.max(row.total > 0 ? 1.5 : 0, (row.total / max) * 100) : 0
              return (
                <button
                  key={row.day}
                  type="button"
                  className={`usage2-bar-col${hover === row.index ? ' is-active' : ''}`}
                  style={{ '--i': row.index }}
                  onPointerEnter={() => setHover(row.index)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover(row.index)}
                  onBlur={() => setHover(null)}
                  aria-label={`${keyLabel(row.day)}，公共 ${formatFull(row.siteValue)} token，自备 ${formatFull(row.ownValue)} token，自备占比 ${row.total > 0 ? ownPct.toFixed(0) : 0}%`}
                >
                  <span className="usage2-bar-stack" style={{ height: `${heightPct}%` }}>
                    {row.siteValue > 0 ? <span className="usage2-bar-seg is-site" style={{ height: `${sitePct}%` }} /> : null}
                    {row.ownValue > 0 ? <span className="usage2-bar-seg is-own" style={{ height: `${ownPct}%` }} /> : null}
                  </span>
                </button>
              )
            })}

            {!hasData && !loading ? <div className="usage2-bars-empty">所选范围内还没有 Token 消耗记录</div> : null}
            {loading ? <div className="usage2-bars-empty">正在读取用量…</div> : null}

            {hovered && hasData ? (
              <div
                className="usage2-bars-tip"
                style={{ left: `clamp(76px, ${((hovered.index + 0.5) / rows.length) * 100}%, calc(100% - 76px))` }}
                role="tooltip"
              >
                <b>{keyLabel(hovered.day)}</b>
                <span>公共 <em>{formatCompact(hovered.siteValue)}</em></span>
                <span>自备 <em>{formatCompact(hovered.ownValue)}</em></span>
                <span>自备占比 <em>{hoverShare.toFixed(0)}%</em></span>
              </div>
            ) : null}
          </div>

          <div className="usage2-bars-axis" aria-hidden="true">
            {labelIndexes.map((index, order) => (
              <span
                key={`bar-axis-${index}`}
                style={order === 0 ? { textAlign: 'left' } : order === labelIndexes.length - 1 ? { textAlign: 'right' } : undefined}
              >
                {keyLabel(rows[index]?.day)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <aside className="usage2-share">
        <span className="usage2-share-kicker">SELF-HOSTED SHARE</span>
        <div className="usage2-share-title">自备 API 占比</div>
        <div className="usage2-share-value" title={share == null ? undefined : `${share.toFixed(1)}%`}>
          {loading || share == null ? '—' : `${share.toFixed(0)}%`}
          {share != null && !loading ? <small>近 {range} 天</small> : null}
        </div>
        <div className="usage2-share-track" aria-hidden="true">
          <span style={{ width: `${share || 0}%` }} />
        </div>
        <div className="usage2-share-meta">
          <span><i className="is-site" />公共 {formatCompact(siteTotal)}</span>
          <span><i className="is-own" />自备 {formatCompact(ownTotal)}</span>
        </div>
        <div className={`usage2-share-delta${shareDelta == null ? ' is-flat' : shareDelta >= 0 ? ' is-up' : ' is-down'}`}>
          {shareDelta == null
            ? '上一周期没有记录，暂不可比'
            : `较前 ${range} 天 ${shareDelta > 0 ? '+' : ''}${shareDelta.toFixed(1)}pp`}
        </div>
        <p className="usage2-share-note">自备 API 仅统计用量，不限额、不上报。</p>
      </aside>
    </section>
  )
}