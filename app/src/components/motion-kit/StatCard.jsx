import React, { useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { createSpring, step, useTicker } from '../motion/spring.js'
import './kit.css'

function usePointSprings(points) {
  const springs = useRef(null)
  const [values, setValues] = useState(points)
  const [active, setActive] = useState(false)
  const pointsRef = useRef(points)
  pointsRef.current = points
  const key = points.map((p) => Number(p) || 0).join(',')
  if (!springs.current || springs.current.length !== points.length) {
    springs.current = points.map((p) => createSpring(Number(p) || 0, { stiffness: 200, damping: 17, restDelta: 0.001, restSpeed: 0.001 }))
  }
  useEffect(() => {
    const list = pointsRef.current
    list.forEach((p, index) => {
      const s = springs.current[index]
      if (s) s.target = Number(p) || 0
    })
    setActive(true)
    // 只跟随数值变化，不跟随调用方每次 render 新建的数组引用，避免无限重渲染。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useTicker((dt) => {
    let all = true
    const next = springs.current.map((s) => {
      const settled = step(s, s.target, s.config, dt)
      if (!settled) all = false
      return s.value
    })
    setValues(next)
    if (all) setActive(false)
  }, active)
  return values
}

function smoothPath(xy, width, height) {
  const n = xy.length
  let d = `M${xy[0][0].toFixed(2)} ${xy[0][1].toFixed(2)}`
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = xy[i - 1] || xy[i]
    const p1 = xy[i]
    const p2 = xy[i + 1]
    const p3 = xy[i + 2] || p2
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(2)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(2)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(2)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(2)} ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`
  }
  return d
}

/**
 * StatCard · 移植自 designbookmark stat-card
 * 每个图表点一条 200/17 弹簧，切换区间时从左到右重定向；数字/涨幅也弹簧滚动。
 * 用于对话侧栏「本轮统计」与学习仪表。
 */
export default function StatCard({
  title = '本周学习',
  value = '0',
  delta = '',
  icon: Icon,
  ranges,
  index = 0,
  onRangeChange,
  className = '',
  points = [0.3, 0.42, 0.36, 0.5, 0.46, 0.58, 0.52, 0.64, 0.6, 0.7, 0.66, 0.78],
}) {
  const reduce = useReducedMotion()
  const [active, setActive] = useState(index)
  const list = Array.isArray(ranges) && ranges.length ? ranges : [{ label: '本周', points }]
  const current = list[Math.min(active, list.length - 1)] || list[0]
  const safePoints = Array.isArray(current?.points) && current.points.length >= 2 ? current.points : points
  const pts = usePointSprings(safePoints)
  const width = 300
  const height = 72
  const xy = pts.map((p, i) => [4 + (i / Math.max(1, pts.length - 1)) * (width - 8), 7 + (1 - Math.max(-0.05, Math.min(1.05, p))) * (height - 14)])
  const d = useMemo(() => smoothPath(xy, width, height), [pts])
  const fill = `${d} L${xy[xy.length - 1][0].toFixed(2)} ${height} L${xy[0][0].toFixed(2)} ${height} Z`
  const last = xy[xy.length - 1]

  return (
    <div className={`mk-root mk-stat ${className}`.trim()}>
      <div className="mk-stat-top">
        <div>
          <div className="mk-stat-lab">{Icon ? <Icon size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} /> : null}{title}</div>
          <motion.div
            className="mk-stat-big"
            key={String(value)}
            initial={reduce ? false : { y: 8, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 160, damping: 22 }}
          >
            {value}
          </motion.div>
        </div>
        {delta ? <span className="mk-stat-delta">{delta}</span> : null}
      </div>
      <svg className="mk-stat-chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="mk-stat-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <motion.path d={fill} fill="url(#mk-stat-fill)" />
        <motion.path
          d={d}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={reduce ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
        <circle cx={last[0]} cy={last[1]} r="3.2" fill="var(--accent)" />
      </svg>
      {list.length > 1 ? (
        <div className="mk-stat-seg" role="tablist">
          <motion.span
            className="mk-stat-pill"
            style={{ width: `${100 / list.length}%` }}
            animate={{ x: `${active * 100}%` }}
            transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 30 }}
          />
          {list.map((range, i) => (
            <button
              key={range.label || i}
              type="button"
              role="tab"
              aria-selected={i === active}
              className={i === active ? 'is-on' : ''}
              onClick={() => { setActive(i); onRangeChange?.(i) }}
            >
              {range.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}