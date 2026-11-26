import React, { useEffect, useMemo, useState } from 'react'
import { Coins, RefreshCw } from 'lucide-react'
import { getMyUsage } from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'
import MetricCard from './usage/MetricCard.jsx'
import UsageChart from './usage/UsageChart.jsx'
import StackedBars from './usage/StackedBars.jsx'
import UsageHealth from './usage/UsageHealth.jsx'
import { formatCompact, formatFull, pctChange, rangeKeys, serverDayKey, shiftDayKey } from './usage/utils.js'
import './usage/usage-visuals.css'

const RANGES = [7, 30, 90]
const FILTERS = [
  { key: 'site', label: '公共' },
  { key: 'own', label: '自备' },
  { key: 'all', label: '合计' },
]

const tokensOf = (row) => (Number(row?.prompt_tokens) || 0) + (Number(row?.completion_tokens) || 0)

function emptyBucket() {
  return { requests: 0, tokens: 0, siteRequests: 0, siteTokens: 0, ownRequests: 0, ownTokens: 0 }
}

function timeAgo(iso) {
  if (!iso) return ''
  const time = new Date(iso).getTime()
  if (!Number.isFinite(time)) return ''
  const diff = Date.now() - time
  if (diff < 0) return ''
  const minutes = Math.round(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} 天前`
  return new Date(time).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export default function UsageDashboard() {
  const { offline, notes, cards, plan } = useApp()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [status, setStatus] = useState('loading')
  const [range, setRange] = useState(30)
  const [filter, setFilter] = useState('all')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (offline) {
      setStatus('ready')
      setRows([])
      setError('')
      return undefined
    }
    let alive = true
    setStatus('loading')
    setError('')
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
  }, [offline, reloadKey])

  const byPeriod = useMemo(() => {
    const map = new Map()
    for (const row of rows) {
      const raw = String(row?.period || '')
      const source = raw.endsWith('@own') ? 'own' : 'site'
      const period = raw.replace('@own', '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) continue
      const previous = map.get(period) || emptyBucket()
      const tokens = tokensOf(row)
      const count = Number(row.requests) || 0
      previous.requests += count
      previous.tokens += tokens
      if (source === 'own') {
        previous.ownRequests += count
        previous.ownTokens += tokens
      } else {
        previous.siteRequests += count
        previous.siteTokens += tokens
      }
      map.set(period, previous)
    }
    return map
  }, [rows])

  const allTotals = useMemo(() => {
    const acc = emptyBucket()
    for (const value of byPeriod.values()) {
      acc.requests += value.requests
      acc.tokens += value.tokens
      acc.siteRequests += value.siteRequests
      acc.siteTokens += value.siteTokens
      acc.ownRequests += value.ownRequests
      acc.ownTokens += value.ownTokens
    }
    return acc
  }, [byPeriod])

  const windows = useMemo(() => {
    const calc = (keys) => {
      const acc = emptyBucket()
      for (const key of keys) {
        const value = byPeriod.get(key)
        if (!value) continue
        acc.requests += value.requests
        acc.tokens += value.tokens
        acc.siteRequests += value.siteRequests
        acc.siteTokens += value.siteTokens
        acc.ownRequests += value.ownRequests
        acc.ownTokens += value.ownTokens
      }
      return acc
    }
    const todayKey = serverDayKey(new Date())
    const yesterdayKey = shiftDayKey(todayKey, -1)
    const today = byPeriod.get(todayKey) || emptyBucket()
    const yesterday = byPeriod.get(yesterdayKey) || emptyBucket()
    const week = calc(rangeKeys(7))
    const previousWeek = calc(rangeKeys(7, 7))
    const sparkKeys = rangeKeys(14)
    return {
      today,
      yesterday,
      week,
      previousWeek,
      sparkKeys,
      requestSpark: sparkKeys.map((key) => byPeriod.get(key)?.requests || 0),
      tokenSpark: sparkKeys.map((key) => byPeriod.get(key)?.tokens || 0),
    }
  }, [byPeriod])

  const chart = useMemo(() => {
    const keys = rangeKeys(range)
    const site = keys.map((key) => byPeriod.get(key)?.siteTokens || 0)
    const own = keys.map((key) => byPeriod.get(key)?.ownTokens || 0)
    const priorKeys = keys.map((key) => shiftDayKey(key, -7))
    const priorSite = priorKeys.map((key) => byPeriod.get(key)?.siteTokens || 0)
    const priorOwn = priorKeys.map((key) => byPeriod.get(key)?.ownTokens || 0)
    const priorAcc = emptyBucket()
    for (const key of rangeKeys(range, range)) {
      const value = byPeriod.get(key)
      if (!value) continue
      priorAcc.siteTokens += value.siteTokens
      priorAcc.ownTokens += value.ownTokens
    }
    const priorTotal = priorAcc.siteTokens + priorAcc.ownTokens
    return {
      keys,
      site,
      own,
      priorSite,
      priorOwn,
      siteTotal: site.reduce((sum, value) => sum + value, 0),
      ownTotal: own.reduce((sum, value) => sum + value, 0),
      priorShare: priorTotal > 0 ? (priorAcc.ownTokens / priorTotal) * 100 : null,
    }
  }, [range, byPeriod])

  const lastUpdated = useMemo(() => {
    let latest = ''
    for (const row of rows) {
      const value = String(row?.updated_at || '')
      if (value > latest) latest = value
    }
    return latest
  }, [rows])

  const hasAny = byPeriod.size > 0
  const ready = status === 'ready'
  const loadingKpis = !hasAny
  const weekShare = windows.week.tokens > 0 ? (windows.week.ownTokens / windows.week.tokens) * 100 : null
  const todayShare = windows.today.tokens > 0 ? (windows.today.ownTokens / windows.today.tokens) * 100 : null

  const kpis = [
    {
      key: 'today-requests',
      label: '今日请求',
      value: windows.today.requests,
      unit: '次',
      delta: pctChange(windows.today.requests, windows.yesterday.requests),
      deltaLabel: '较昨日',
      hint: hasAny ? `累计 ${formatFull(allTotals.requests)} 次 · 公共 / 自备合计` : '还没有请求记录',
      spark: windows.requestSpark,
    },
    {
      key: 'today-tokens',
      label: '今日 Token',
      value: windows.today.tokens,
      unit: 'token',
      delta: pctChange(windows.today.tokens, windows.yesterday.tokens),
      deltaLabel: '较昨日',
      hint: hasAny
        ? `公共 ${formatCompact(windows.today.siteTokens)} · 自备 ${formatCompact(windows.today.ownTokens)}${todayShare != null ? ` · 自备占比 ${todayShare.toFixed(0)}%` : ''}`
        : '还没有 Token 消耗记录',
      spark: windows.tokenSpark,
    },
    {
      key: 'week-requests',
      label: '7 天请求',
      value: windows.week.requests,
      unit: '次',
      delta: pctChange(windows.week.requests, windows.previousWeek.requests),
      deltaLabel: '较前 7 天',
      hint: `累计 ${formatFull(allTotals.requests)} 次 · 日均 ${formatCompact(windows.week.requests / 7)} 次`,
      spark: windows.requestSpark,
    },
    {
      key: 'week-tokens',
      label: '7 天 Token',
      value: windows.week.tokens,
      unit: 'token',
      delta: pctChange(windows.week.tokens, windows.previousWeek.tokens),
      deltaLabel: '较前 7 天',
      hint: `累计 ${formatCompact(allTotals.tokens)} · ${weekShare != null ? `自备占比 ${weekShare.toFixed(0)}%` : '暂无来源构成'}`,
      spark: windows.tokenSpark,
    },
  ]

  const tableRows = useMemo(() => {
    return [...chart.keys].reverse()
      .map((key) => {
        const value = byPeriod.get(key)
        const siteTokens = value?.siteTokens || 0
        const ownTokens = value?.ownTokens || 0
        const total = siteTokens + ownTokens
        return { key, requests: value?.requests || 0, siteTokens, ownTokens, total }
      })
      .filter((row) => row.total > 0 || row.requests > 0)
      .slice(0, 14)
  }, [chart.keys, byPeriod])

  const rangeTotal = chart.siteTotal + chart.ownTotal

  return (
    <section className="usage2 glass" aria-label="我的 Token 消耗">
      <header className="usage2-head">
        <div className="usage2-head-copy">
          <span className="usage2-kicker">USAGE · 我的消耗</span>
          <h3>Token 仪表盘</h3>
          <p>公共与自备 API 的真实调用记录。所有数字来自服务端汇总，不补零、不估算。</p>
        </div>
        <div className="usage2-head-side">
          {offline ? (
            <span className="usage2-offline"><RefreshCw size={12} /> 离线模式</span>
          ) : lastUpdated ? (
            <span className="usage2-updated">更新于 {timeAgo(lastUpdated)}</span>
          ) : null}
          <Coins size={18} aria-hidden="true" />
        </div>
      </header>

      {error ? (
        <div className="usage2-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setReloadKey((value) => value + 1)}>
            <RefreshCw size={12} /> 重试
          </button>
        </div>
      ) : null}

      {offline ? (
        <div className="usage2-notice">
          离线模式下 Token 用量由服务端汇总，暂不可读；学习健康仍来自本地笔记与闪卡。
        </div>
      ) : ready && !hasAny && !error ? (
        <div className="usage2-notice">
          还没有 Token 消耗记录。配置模型并发起一次对话后，这里会出现真实的公共 / 自备用量。
        </div>
      ) : null}

      <div className="usage2-kpis">
        {kpis.map((tile, index) => (
          <MetricCard
            key={tile.key}
            label={tile.label}
            value={tile.value}
            unit={tile.unit}
            delta={tile.delta}
            deltaLabel={tile.deltaLabel}
            hint={tile.hint}
            spark={tile.spark}
            sparkDates={windows.sparkKeys}
            index={index}
            loading={loadingKpis}
          />
        ))}
      </div>

      <div className="usage2-controls" role="group" aria-label="图表时间范围">
        <div className="usage2-seg" role="group" aria-label="时间范围">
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
        <span className="usage2-controls-note">范围同时作用于曲线、每日构成与明细表</span>
      </div>

      <section className="usage2-panel usage2-panel-chart" aria-label="Token 消耗曲线">
        <div className="usage2-panel-head">
          <div>
            <span className="usage2-panel-kicker">TOKEN TREND</span>
            <h4>Token 消耗曲线</h4>
          </div>
          <div className="usage2-panel-tools">
            <div className="usage2-seg is-compact" role="group" aria-label="曲线来源">
              {FILTERS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={filter === item.key}
                  onClick={() => setFilter(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="usage2-panel-meta">近 {range} 天 · 合计 {formatCompact(rangeTotal)}</span>
          </div>
        </div>
        <UsageChart
          days={chart.keys}
          site={chart.site}
          own={chart.own}
          priorSite={chart.priorSite}
          priorOwn={chart.priorOwn}
          filter={filter}
          range={range}
          loading={status === 'loading'}
        />
      </section>

      <div className="usage2-lower">
        <StackedBars
          days={chart.keys}
          site={chart.site}
          own={chart.own}
          range={range}
          priorShare={chart.priorShare}
          loading={status === 'loading'}
        />
        <UsageHealth notes={notes} cards={cards} plan={plan} offline={offline} />
      </div>

      {tableRows.length ? (
        <section className="usage2-table-panel" aria-label="每日用量明细">
          <div className="usage2-table-head">
            <div>
              <span className="usage2-panel-kicker">DAILY LEDGER</span>
              <h4>每日明细</h4>
            </div>
            <span className="usage2-panel-meta">近 {range} 天 · 按日汇总</span>
          </div>
          <div className="usage2-table-wrap">
            <table className="usage2-table">
              <thead>
                <tr>
                  <th scope="col">日期</th>
                  <th scope="col">公共 Token</th>
                  <th scope="col">自备 Token</th>
                  <th scope="col">合计</th>
                  <th scope="col">自备占比</th>
                  <th scope="col">请求</th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map((row) => (
                  <tr key={row.key}>
                    <td title={row.key}>{row.key.slice(5).replace('-', '/')}</td>
                    <td title={formatFull(row.siteTokens)}>{formatCompact(row.siteTokens)}</td>
                    <td title={formatFull(row.ownTokens)}>{formatCompact(row.ownTokens)}</td>
                    <td title={formatFull(row.total)}>{formatCompact(row.total)}</td>
                    <td>{row.total > 0 ? `${Math.round((row.ownTokens / row.total) * 100)}%` : '—'}</td>
                    <td title={formatFull(row.requests)}>{formatCompact(row.requests)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : ready && hasAny ? (
        <div className="usage2-table-empty">所选 {range} 天内没有逐日用量记录。</div>
      ) : null}

      <footer className="usage2-footer">
        公共 API 受站点配额；自备 API 仅统计用量，不限额、不上报。图表数值与明细表来自同一份服务端记录。
      </footer>
    </section>
  )
}