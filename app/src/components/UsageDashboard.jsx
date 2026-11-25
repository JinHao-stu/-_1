import React, { useEffect, useMemo, useState } from 'react'
import { Activity, Coins, TrendingUp } from 'lucide-react'
import { getMyUsage } from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'

export default function UsageDashboard() {
  const { offline } = useApp()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (offline) return
    getMyUsage().then((payload) => setRows(Array.isArray(payload?.rows) ? payload.rows : [])).catch((err) => setError(err.message || '用量读取失败'))
  }, [offline])

  const tokensOf = (row) => (Number(row?.prompt_tokens) || 0) + (Number(row?.completion_tokens) || 0)
  const series = useMemo(() => rows
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(String(row.period || '')))
    .sort((a, b) => String(a.period).localeCompare(String(b.period)))
    .slice(-14), [rows])
  const total = useMemo(() => rows.reduce((sum, row) => sum + tokensOf(row), 0), [rows])
  const requests = useMemo(() => rows.reduce((sum, row) => sum + (Number(row.requests) || 0), 0), [rows])
  const todayKeys = useMemo(() => {
    const now = new Date()
    const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    return new Set([local, now.toISOString().slice(0, 10)])
  }, [])
  const today = useMemo(() => {
    let requestCount = 0
    let tokenCount = 0
    for (const row of rows) {
      if (!todayKeys.has(String(row.period))) continue
      requestCount += Number(row.requests) || 0
      tokenCount += tokensOf(row)
    }
    return { requests: requestCount, tokens: tokenCount }
  }, [rows, todayKeys])
  const max = Math.max(1, ...series.map(tokensOf))
  const width = 320
  const height = 92
  const points = series.map((row, index) => {
    const x = series.length <= 1 ? width / 2 : (index / (series.length - 1)) * width
    const y = height - 10 - (tokensOf(row) / max) * (height - 24)
    return { x, y, row, value: tokensOf(row) }
  })
  const line = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
  const area = points.length ? `M0,${height - 6} L${points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L')} L${width},${height - 6} Z` : ''

  return (
    <section className="usage-dashboard glass" aria-label="我的 Token 消耗">
      <header>
        <div><span className="ui-mono">USAGE · 我的消耗</span><h3>Token 仪表盘</h3></div>
        <Coins size={18} />
      </header>
      <div className="usage-stats">
        <div><b>{today.requests.toLocaleString()}</b><small>今日请求</small></div>
        <div><b>{today.tokens.toLocaleString()}</b><small>今日 Token</small></div>
        <div><b>{requests.toLocaleString()}</b><small>累计请求</small></div>
        <div><b>{total.toLocaleString()}</b><small>累计 Token</small></div>
      </div>
      {error ? <div className="result-line err">{error}</div> : null}
      {series.length ? (
        <div className="usage-chart">
          <div className="usage-chart-head"><span><TrendingUp size={12} /> 最近 {series.length} 天 Token</span><b>{today.tokens.toLocaleString()} 今日</b></div>
          <svg viewBox={`0 0 ${width} ${height}`} className="usage-spark" role="img" aria-label="最近 Token 趋势">
            <defs>
              <linearGradient id="usage-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity=".28" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity=".02" />
              </linearGradient>
            </defs>
            {[0.25, 0.5, 0.75].map((ratio) => <line key={ratio} x1="0" x2={width} y1={height * ratio} y2={height * ratio} stroke="var(--line)" strokeDasharray="2 5" />)}
            {area ? <path d={area} fill="url(#usage-area)" /> : null}
            <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {points.map((point) => (
              <g key={point.row.period}>
                <circle cx={point.x} cy={point.y} r="3" fill="var(--bg-1)" stroke="var(--accent)" strokeWidth="1.6" />
                <title>{point.row.period}: {point.value} tokens</title>
              </g>
            ))}
          </svg>
        </div>
      ) : <div className="ui-muted"><Activity size={13} /> 还没有公共 API 消耗记录；使用站点公共模型后这里会出现真实曲线。</div>}
      <footer>只统计站点公共 API；用自己的 Key 不上报、不进入此看板。</footer>
    </section>
  )
}