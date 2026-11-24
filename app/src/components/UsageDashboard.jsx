import React, { useEffect, useMemo, useState } from 'react'
import { Activity, Coins } from 'lucide-react'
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

  const series = useMemo(() => rows
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(String(row.period || '')))
    .sort((a, b) => String(a.period).localeCompare(String(b.period)))
    .slice(-30), [rows])
  const total = useMemo(() => rows.reduce((sum, row) => sum + (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0), 0), [rows])
  const requests = useMemo(() => rows.reduce((sum, row) => sum + (Number(row.requests) || 0), 0), [rows])
  const max = Math.max(1, ...series.map((row) => (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0)))
  const points = series.map((row, index) => {
    const value = (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0)
    const x = series.length <= 1 ? 0 : (index / (series.length - 1)) * 300
    const y = 72 - (value / max) * 62
    return `${x},${y}`
  }).join(' ')

  return (
    <section className="usage-dashboard glass" aria-label="我的 Token 消耗">
      <header>
        <div><span className="ui-mono">USAGE · 我的消耗</span><h3>Token 仪表盘</h3></div>
        <Coins size={18} />
      </header>
      <div className="usage-stats">
        <div><b>{requests.toLocaleString()}</b><small>累计请求</small></div>
        <div><b>{total.toLocaleString()}</b><small>累计 Token</small></div>
        <div><b>{series.at(-1)?.period || '—'}</b><small>最近日期</small></div>
      </div>
      {error ? <div className="result-line err">{error}</div> : null}
      {series.length ? (
        <svg viewBox="0 0 300 80" className="usage-spark" role="img" aria-label="最近 Token 趋势">
          <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {series.map((row, index) => {
            const value = (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0)
            const x = series.length <= 1 ? 0 : (index / (series.length - 1)) * 300
            const y = 72 - (value / max) * 62
            return <circle key={row.period} cx={x} cy={y} r="2.3" fill="var(--accent)"><title>{row.period}: {value} tokens</title></circle>
          })}
        </svg>
      ) : <div className="ui-muted"><Activity size={13} /> 还没有公共 API 消耗记录；使用站点公共模型后这里会出现真实曲线。</div>}
      <footer>只统计站点公共 API；用自己的 Key 不上报、不进入此看板。</footer>
    </section>
  )
}