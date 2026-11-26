import React, { useEffect, useMemo, useState } from 'react'
import { Coins, TrendingUp } from 'lucide-react'
import Sparkline from './ui/Sparkline.jsx'
import { getMyUsage } from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'

const RANGES = [7, 30]

const tokensOf = (row) => (Number(row?.prompt_tokens) || 0) + (Number(row?.completion_tokens) || 0)
const formatFull = (value) => (Number(value) || 0).toLocaleString('zh-CN')

function localKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** 大数字压缩到 万 / 亿，保留有效小数；完整值放在 title 里。 */
function formatCompact(value) {
  const n = Number(value) || 0
  if (n >= 1e8) return `${(n / 1e8).toFixed(2).replace(/\.?0+$/, '')}亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(2).replace(/\.?0+$/, '')}万`
  return n.toLocaleString('zh-CN')
}

export default function UsageDashboard() {
  const { offline } = useApp()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [status, setStatus] = useState('loading')
  const [range, setRange] = useState(30)

  useEffect(() => {
    if (offline) {
      setStatus('ready')
      return undefined
    }
    let alive = true
    setStatus('loading')
    getMyUsage()
      .then((payload) => {
        if (!alive) return
        setRows(Array.isArray(payload?.rows) ? payload.rows : [])
        setStatus('ready')
      })
      .catch((err) => {
        if (!alive) return
        setError(err?.message || '用量读取失败')
        setStatus('ready')
      })
    return () => { alive = false }
  }, [offline])

  const byPeriod = useMemo(() => {
    const map = new Map()
    for (const row of rows) {
      const raw = String(row?.period || '')
      const source = raw.endsWith('@own') ? 'own' : 'site'
      const period = raw.replace('@own', '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) continue
      const prev = map.get(period) || { requests: 0, tokens: 0, siteRequests: 0, siteTokens: 0, ownRequests: 0, ownTokens: 0 }
      const tokens = tokensOf(row)
      const count = Number(row.requests) || 0
      prev.requests += count
      prev.tokens += tokens
      if (source === 'own') { prev.ownRequests += count; prev.ownTokens += tokens }
      else { prev.siteRequests += count; prev.siteTokens += tokens }
      map.set(period, prev)
    }
    return map
  }, [rows])

  const totals = useMemo(() => {
    const acc = { requests: 0, tokens: 0, site: { requests: 0, tokens: 0 }, own: { requests: 0, tokens: 0 } }
    for (const value of byPeriod.values()) {
      acc.requests += value.requests
      acc.tokens += value.tokens
      acc.site.requests += value.siteRequests
      acc.site.tokens += value.siteTokens
      acc.own.requests += value.ownRequests
      acc.own.tokens += value.ownTokens
    }
    return acc
  }, [byPeriod])
  const total = totals.tokens
  const requests = totals.requests

  const todayKeys = useMemo(() => {
    const now = new Date()
    return new Set([localKey(now), now.toISOString().slice(0, 10)])
  }, [])

  const today = useMemo(() => {
    let requestCount = 0
    let tokenCount = 0
    for (const key of todayKeys) {
      const value = byPeriod.get(key)
      if (!value) continue
      requestCount += value.requests
      tokenCount += value.tokens
    }
    return { requests: requestCount, tokens: tokenCount }
  }, [byPeriod, todayKeys])

  const chart = useMemo(() => {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const days = []
    for (let offset = range - 1; offset >= 0; offset -= 1) {
      const day = new Date(start)
      day.setDate(start.getDate() - offset)
      days.push(day)
    }
    const values = days.map((day) => byPeriod.get(localKey(day))?.siteTokens || 0)
    const ownValues = days.map((day) => byPeriod.get(localKey(day))?.ownTokens || 0)
    return { days, values, ownValues }
  }, [range, byPeriod])

  const recentDays = useMemo(
    () => [...byPeriod.entries()]
      .filter(([, value]) => value.tokens > 0 || value.requests > 0)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 5),
    [byPeriod],
  )

  const hasData = byPeriod.size > 0
  const ready = status === 'ready'
  const showValues = ready && hasData

  const tiles = [
    { key: 'today-requests', label: '今日请求', value: today.requests, unit: '次', hint: `公共 ${formatCompact(totals.site.requests)} · 自备 ${formatCompact(totals.own.requests)}` },
    { key: 'today-tokens', label: '今日 Token', value: today.tokens, unit: 'token', hint: `公共 ${formatCompact(totals.site.tokens)} · 自备 ${formatCompact(totals.own.tokens)}` },
    { key: 'total-requests', label: '累计请求', value: requests, unit: '次', hint: '站点公共与自备 API 合计' },
    { key: 'total-tokens', label: '累计 Token', value: total, unit: 'token', hint: '站点公共与自备 API 合计' },
  ]

  return (
    <section className="usage-dashboard glass" aria-label="我的 Token 消耗">
      <header>
        <div>
          <span className="ui-mono">USAGE · 我的消耗</span>
          <h3>Token 仪表盘</h3>
        </div>
        <Coins size={18} aria-hidden="true" />
      </header>

      <div className="usage-tiles">
        {tiles.map((tile) => (
          <div key={tile.key} className="usage-tile">
            <span className="usage-tile-label">{tile.label}</span>
            <div className="usage-tile-value">
              <b title={showValues ? formatFull(tile.value) : undefined}>
                {showValues ? formatCompact(tile.value) : '—'}
              </b>
              {showValues ? <span className="usage-tile-unit">{tile.unit}</span> : null}
            </div>
            <p className="usage-tile-hint">{tile.hint}</p>
          </div>
        ))}
      </div>

      {error ? <div className="usage-error" role="alert">{error}</div> : null}

      <div className="usage-chart">
        <div className="usage-chart-head">
          <span className="usage-chart-title"><TrendingUp size={12} aria-hidden="true" /> 真实消耗曲线</span>
          <div className="usage-range" role="group" aria-label="趋势时间范围">
            {RANGES.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={range === value}
                onClick={() => setRange(value)}
              >
                {value} 天
              </button>
            ))}
          </div>
        </div>
        {status === 'loading' ? (
          <div className="usage-placeholder">正在读取用量…</div>
        ) : (
          <>
          <div className="usage-series">
            <div className="usage-series-head"><span className="usage-series-dot is-site" /> 站点公共 API <b>{formatCompact(totals.site.tokens)}</b></div>
            <Sparkline
              values={chart.values}
              dates={chart.days}
              height={78}
              unit="token"
              color="var(--accent)"
              xLabels={[`${range} 天前`, `${Math.round(range / 2)} 天前`, '今天']}
              emptyLabel="还没有公共 API 消耗记录"
              ariaLabel={`最近 ${range} 天公共 API Token 消耗趋势`}
            />
          </div>
          <div className="usage-series">
            <div className="usage-series-head"><span className="usage-series-dot is-own" /> 自备 API <b>{formatCompact(totals.own.tokens)}</b></div>
            <Sparkline
              values={chart.ownValues}
              dates={chart.days}
              height={78}
              unit="token"
              color="#4d7fb5"
              xLabels={[`${range} 天前`, `${Math.round(range / 2)} 天前`, '今天']}
              emptyLabel="还没有自备 API 消耗记录"
              ariaLabel={`最近 ${range} 天自备 API Token 消耗趋势`}
            />
          </div>
          </>
        )}
      </div>

      {showValues && recentDays.length ? (
        <div className="usage-detail">
          <div className="usage-detail-head">
            <span>最近明细</span>
            <span className="ui-mono">按日汇总</span>
          </div>
          <table className="usage-table">
            <thead>
              <tr><th scope="col">日期</th><th scope="col">公共</th><th scope="col">自备</th></tr>
            </thead>
            <tbody>
              {recentDays.map(([period, value]) => (
                <tr key={period}>
                  <td title={period}>{period.slice(5).replace('-', '/')}</td>
                  <td>{formatFull(value.siteTokens)}</td>
                  <td>{formatFull(value.ownTokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <footer>公共 API 受站点配额；自备 API 仅统计用量，不限额、不上报。</footer>
    </section>
  )
}