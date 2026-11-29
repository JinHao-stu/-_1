import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import './motion.css'

// 一组数字按弹簧趋近目标值。
// designbookmark 的 stat-card / storage-meter 都是"每个点一根弹簧"，
// 这里把这个积分器抽出来复用：a = -k(x-target) - c·v。
function useSpringNumbers(targets, key, { stiffness = 280, damping = 22 } = {}) {
  const targetsRef = useRef(targets)
  targetsRef.current = targets
  const stateRef = useRef(targets.map(() => ({ x: 0, v: 0 })))
  const [, force] = useState(0)

  useEffect(() => {
    if (stateRef.current.length !== targetsRef.current.length) {
      stateRef.current = targetsRef.current.map((_, i) => stateRef.current[i] || { x: 0, v: 0 })
    }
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

function nice(n) {
  const v = Number(n) || 0
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(1)} 亿`
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1)} 万`
  if (Math.abs(v) >= 1e3) return v.toLocaleString('zh-CN')
  return String(Math.round(v))
}

// StatCard：一个大数值 + 变化率 + 平滑曲线。
// 曲线用 Catmull-Rom 转三次贝塞尔，和上游一致，看起来是"顺过去的"而不是折线。
export default function StatCard({
  label = '',
  value = 0,
  delta = null,
  points = [],
  hint = '',
  tone = 'accent',
  unit = '',
  sparkline = true,
}) {
  const key = `${label}|${points.length}|${Math.round(value)}`
  const animated = useSpringNumbers(points.length ? points : [0, 0], key, { stiffness: 260, damping: 24 })
  const [displayValue] = useSpringNumbers([value], `v|${Math.round(value)}`, { stiffness: 160, damping: 22 })

  const W = 100
  const H = 32
  const path = useMemo(() => {
    if (!animated.length) return ''
    const n = animated.length
    const xy = animated.map((p, i) => [2 + (i / Math.max(1, n - 1)) * (W - 4), 4 + (1 - Math.max(0, Math.min(1, p))) * (H - 8)])
    let d = `M${xy[0][0].toFixed(2)} ${xy[0][1].toFixed(2)}`
    for (let i = 0; i < n - 1; i += 1) {
      const p0 = xy[i - 1] || xy[i]
      const p1 = xy[i]
      const p2 = xy[i + 1]
      const p3 = xy[i + 2] || p2
      d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(2)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(2)} `
        + `${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(2)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(2)} `
        + `${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`
    }
    return d
  }, [animated])

  const up = (delta ?? 0) >= 0

  return (
    <div className={`coisle-stat is-${tone}`}>
      <div className="coisle-stat-top">
        <span className="coisle-stat-label">{label}</span>
        {delta != null ? (
          <span className={`coisle-stat-delta${up ? ' is-up' : ' is-down'}`}>
            {up ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
            {Math.abs(delta).toFixed(1)}%
          </span>
        ) : null}
      </div>
      <div className="coisle-stat-value">{nice(displayValue)}<em>{unit}</em></div>
      {sparkline ? (
        <svg className="coisle-stat-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={path ? `${path} L${W - 2} ${H} L2 ${H} Z` : ''} className="coisle-stat-area" />
          <path d={path} className="coisle-stat-line" />
        </svg>
      ) : null}
      {hint ? <div className="coisle-stat-hint">{hint}</div> : null}
    </div>
  )
}