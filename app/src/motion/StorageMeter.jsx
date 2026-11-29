import React, { useEffect, useMemo, useRef, useState } from 'react'
import './motion.css'

// StorageMeter：分段用量条。
// 上游的要点是"每段尺寸各有一根弹簧"——释放空间时该段缩、后面的段向左滑；
// 选中段用 pop 弹簧鼓起来，其余变暗。这里保留这个手感，数据换成本站的用量。
function useSpringArray(targets, key, { stiffness = 260, damping = 24 } = {}) {
  const targetsRef = useRef(targets)
  targetsRef.current = targets
  const stateRef = useRef(targets.map(() => ({ x: 0, v: 0 })))
  const [, force] = useState(0)
  useEffect(() => {
    let raf = null
    let last = performance.now()
    const loop = (now) => {
      const dt = Math.min((now - last) / 1000, 1 / 30)
      last = now
      let moving = false
      stateRef.current.forEach((s, i) => {
        const t = Number(targetsRef.current[i] ?? 0)
        const a = -stiffness * (s.x - t) - damping * s.v
        s.v += a * dt
        s.x += s.v * dt
        if (Math.abs(s.x - t) > 0.0004 || Math.abs(s.v) > 0.0004) moving = true
      })
      force((n) => n + 1)
      if (moving) raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => { if (raf) cancelAnimationFrame(raf) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, stiffness, damping])
  return stateRef.current.map((s) => s.x)
}

function fmt(n) {
  const v = Number(n) || 0
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(1)} 万`
  return String(Math.round(v))
}

const PALETTE = ['var(--accent)', 'var(--sem-info)', 'var(--sem-learning)', 'var(--sem-mastered)']

export default function StorageMeter({
  title = '用量',
  segments = [],
  cap = 0,
  capLabel = '',
  unit = '',
  hint = '',
}) {
  const [active, setActive] = useState(-1)
  const total = segments.reduce((sum, s) => sum + (Number(s.value) || 0), 0)
  const used = cap > 0 ? Math.min(1, total / cap) : Math.min(1, total)
  const targets = useMemo(() => {
    if (!segments.length) return [0, 1]
    const sum = segments.reduce((s, x) => s + (Number(x.value) || 0), 0) || 1
    return segments.map((s) => (Number(s.value) || 0) / sum)
  }, [segments])
  const widths = useSpringArray(targets, `${segments.length}|${Math.round(total)}`, { stiffness: 240, damping: 24 })

  return (
    <div className="coisle-meter">
      <div className="coisle-meter-head">
        <span>{title}</span>
        <b>{fmt(total)}{unit}{cap ? ` / ${fmt(cap)}${unit}` : ''}</b>
      </div>
      <div className="coisle-meter-bar" role="img" aria-label={`${title}：已用 ${Math.round(used * 100)}%`}>
        {segments.length ? widths.map((w, i) => (
          <button
            key={segments[i].name}
            type="button"
            className={`coisle-meter-seg${active === i ? ' is-active' : ''}`}
            style={{ flexGrow: Math.max(0.0001, w), background: segments[i].color || PALETTE[i % PALETTE.length] }}
            onClick={() => setActive(active === i ? -1 : i)}
            aria-label={`${segments[i].name} ${fmt(segments[i].value)}${unit}`}
            title={`${segments[i].name} · ${fmt(segments[i].value)}${unit}`}
          />
        )) : <span className="coisle-meter-empty" />}
      </div>
      <div className="coisle-meter-legend">
        {segments.map((s, i) => (
          <span key={s.name} className={`coisle-meter-chip${active === i ? ' is-active' : ''}`} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(-1)}>
            <i style={{ background: s.color || PALETTE[i % PALETTE.length] }} />
            {s.name}
            <em>{fmt(s.value)}{unit}</em>
          </span>
        ))}
      </div>
      {capLabel ? <div className="coisle-meter-cap">{capLabel}</div> : null}
      {hint ? <div className="coisle-meter-hint">{hint}</div> : null}
    </div>
  )
}