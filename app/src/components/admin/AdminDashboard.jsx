import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity, AlertTriangle, ArrowUpRight, CalendarDays, CheckCircle2, Download, Gauge, Heart, KeyRound, LogIn,
  Bot, RefreshCw, Search, ShieldCheck, Stethoscope, Upload, Users,
} from 'lucide-react'
import { getAdminRegion, getAdminRestrictions, getAdminUsageSeries, runAdminDiagnose, saveAdminRegion, setAdminUserRestriction } from '../../lib/api.js'
import { useApp } from '../../lib/app-context.jsx'
import './admin-dashboard.css'

const DAY = 86400000
const fmt = (value) => {
  const n = Number(value) || 0
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}
const dayKey = (date) => date.toISOString().slice(0, 10)

function lastDays(count) {
  const out = []
  const now = Date.now()
  for (let i = count - 1; i >= 0; i -= 1) out.push(dayKey(new Date(now - i * DAY)))
  return out
}

function Sparkline({ values = [], width = 82, height = 26 }) {
  const data = values.length ? values : [0, 0]
  const max = Math.max(1, ...data)
  const step = width / Math.max(1, data.length - 1)
  const points = data.map((value, index) => `${(index * step).toFixed(1)},${(height - (value / max) * (height - 4) - 2).toFixed(1)}`).join(' ')
  return (
    <svg className="adm-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function LineChart({ series, height = 210 }) {
  const width = 760
  const pad = { left: 34, right: 14, top: 14, bottom: 24 }
  const max = Math.max(1, ...series.map((item) => item.requests))
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  const xOf = (index) => pad.left + (series.length <= 1 ? 0 : (index / (series.length - 1)) * innerW)
  const yOf = (value) => pad.top + innerH - (value / max) * innerH
  const path = series.map((item, index) => `${index === 0 ? 'M' : 'L'}${xOf(index).toFixed(1)} ${yOf(item.requests).toFixed(1)}`).join(' ')
  const area = `${path} L${xOf(series.length - 1).toFixed(1)} ${pad.top + innerH} L${pad.left} ${pad.top + innerH} Z`
  const labels = series.filter((_, index) => index % Math.ceil(series.length / 6) === 0 || index === series.length - 1)
  return (
    <svg className="adm-line" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="最近使用趋势">
      {[0.25, 0.5, 0.75, 1].map((ratio) => (
        <line key={ratio} x1={pad.left} x2={width - pad.right} y1={pad.top + innerH * (1 - ratio)} y2={pad.top + innerH * (1 - ratio)} className="adm-grid-line" />
      ))}
      <path d={area} className="adm-line-area" />
      <path d={path} className="adm-line-path" />
      {series.map((item, index) => (
        <circle key={item.date} cx={xOf(index)} cy={yOf(item.requests)} r="2.6" className="adm-line-dot">
          <title>{`${item.date} · ${item.requests} 次 · ${fmt(item.tokens)} tokens`}</title>
        </circle>
      ))}
      {labels.map((item) => {
        const index = series.findIndex((entry) => entry.date === item.date)
        return (
          <text key={item.date} x={xOf(index)} y={height - 6} textAnchor="middle" className="adm-axis-label">
            {item.date.slice(5)}
          </text>
        )
      })}
    </svg>
  )
}

function Donut({ items }) {
  const total = items.reduce((sum, item) => sum + item.value, 0) || 1
  let offset = 0
  const colors = ['#5b6ee1', '#8b7cf6', '#63b3ed', '#f6ad55', '#68d391']
  return (
    <div className="adm-donut">
      <svg viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="Token 用量构成">
        <circle cx="60" cy="60" r="46" fill="none" stroke="var(--line)" strokeWidth="12" />
        {items.map((item, index) => {
          const fraction = item.value / total
          const dash = fraction * 2 * Math.PI * 46
          const el = (
            <circle
              key={item.id}
              cx="60" cy="60" r="46" fill="none"
              stroke={colors[index % colors.length]}
              strokeWidth="12"
              strokeDasharray={`${dash} ${2 * Math.PI * 46 - dash}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
              transform="rotate(-90 60 60)"
            />
          )
          offset += dash
          return el
        })}
        <text x="60" y="58" textAnchor="middle" className="adm-donut-total">{fmt(total)}</text>
        <text x="60" y="72" textAnchor="middle" className="adm-donut-cap">tokens</text>
      </svg>
      <ul>
        {items.map((item, index) => (
          <li key={item.id}>
            <i style={{ background: colors[index % colors.length] }} />
            <span title={item.id}>{item.label}</span>
            <b>{Math.round((item.value / total) * 100)}%</b>
          </li>
        ))}
        {!items.length ? <li className="ui-muted">暂无用量</li> : null}
      </ul>
    </div>
  )
}

/**
 * 站长仪表盘：按参考图的“欢迎 + 统计卡 + 趋势 + 用量构成 + 成员表 + 登录/限额”布局。
 * 数据全部来自真实 /api/admin/users、/api/admin/usage/series、/api/admin/site、/api/admin/logs。
 */
export default function AdminDashboard({
  site, users = [], logs = [], policyForm, setPolicyForm, onSavePolicy, policyBusy,
  policyErr, onRefresh, onOpenUser, onClearCache, showToast,
}) {
  const [series, setSeries] = useState([])
  const [restrictions, setRestrictions] = useState({})
  const [manageOwner, setManageOwner] = useState('')
  const [manageForm, setManageForm] = useState({ status: 'active', dailyRequests: 0, note: '' })
  const [manageBusy, setManageBusy] = useState(false)
  const [range, setRange] = useState(14)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [diagnose, setDiagnose] = useState(null)
  const [diagnoseBusy, setDiagnoseBusy] = useState(false)
  const [diagnoseErr, setDiagnoseErr] = useState('')
  const [donateBusy, setDonateBusy] = useState(false)
  const [regionOn, setRegionOn] = useState(true)
  const [regionBusy, setRegionBusy] = useState(false)
  const [regionErr, setRegionErr] = useState('')
  const [donateForm, setDonateForm] = useState({ enabled: false, title: '支持 COISLE', note: '', qr: '' })
  const { social, saveDonate } = useApp()

  useEffect(() => {
    const donate = social?.donate || {}
    setDonateForm({ enabled: donate.enabled === true, title: donate.title || '支持 COISLE', note: donate.note || '', qr: donate.qr || '' })
  }, [social?.donate?.enabled, social?.donate?.title, social?.donate?.note, social?.donate?.qr])

  useEffect(() => {
    let alive = true
    setLoading(true)
    getAdminUsageSeries()
      .then((payload) => { if (alive) setSeries(Array.isArray(payload?.rows) ? payload.rows : []) })
      .catch(() => { if (alive) setSeries([]) })
      .finally(() => { if (alive) setLoading(false) })
    getAdminRegion()
      .then((payload) => { if (alive) setRegionOn(payload?.regionEnabled !== false) })
      .catch(() => { /* 读不到就按开启显示，不假装知道 */ })
    getAdminRestrictions()
      .then((payload) => {
        if (!alive) return
        const map = {}
        for (const item of (Array.isArray(payload?.restrictions) ? payload.restrictions : [])) map[item.ownerId] = item
        setRestrictions(map)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const toggleRegion = () => {
    setRegionBusy(true)
    setRegionErr('')
    const next = !regionOn
    saveAdminRegion({ regionEnabled: next })
      .then((payload) => {
        setRegionOn(payload?.regionEnabled !== false)
        showToast(next ? '自治区已重新开放。' : '自治区已封禁：接口一律 410，入口已从导航消失。', 'info')
        onRefresh?.()
      })
      .catch((error) => setRegionErr(error?.message || '没能改到站点策略：只有站长账号可以封禁自治区。'))
      .finally(() => setRegionBusy(false))
  }

  const daily = useMemo(() => {
    const keys = lastDays(range)
    const map = new Map(keys.map((key) => [key, { date: key, requests: 0, tokens: 0 }]))
    for (const row of series) {
      const key = String(row.period || '').slice(0, 10)
      const target = map.get(key)
      if (!target) continue
      target.requests += Number(row.requests) || 0
      target.tokens += (Number(row.prompt_tokens) || 0) + (Number(row.completion_tokens) || 0)
    }
    return keys.map((key) => map.get(key))
  }, [series, range])

  const today = dayKey(new Date())
  const todayRow = daily.find((item) => item.date === today) || { requests: 0, tokens: 0 }
  const yesterday = daily[daily.length - 2] || { requests: 0 }
  const delta = yesterday.requests ? Math.round(((todayRow.requests - yesterday.requests) / yesterday.requests) * 100) : 0
  const requestsToday = todayRow.requests || Number(site?.usage?.daily?.requests) || 0
  const errorsToday = useMemo(() => logs.filter((event) => event.level === 'error' && String(event.at || '').slice(0, 10) === today).length, [logs, today])
  const quotaRequests = Number(policyForm?.limits?.dailyRequests) || 0
  const quotaTokens = Number(policyForm?.limits?.dailyTokens) || 0
  const usedRequests = Number(site?.usage?.daily?.requests) || requestsToday
  const usedTokens = Number(site?.usage?.daily?.tokens) || todayRow.tokens

  const topUsers = useMemo(() => [...users].sort((a, b) => (b.tokens || 0) - (a.tokens || 0)).slice(0, 5), [users])
  const donutItems = topUsers.map((item) => ({
    id: item.ownerId,
    label: String(item.ownerId).slice(-12),
    value: Number(item.tokens) || 0,
  }))
  const filteredUsers = users.filter((item) => !query.trim() || String(item.ownerId).toLowerCase().includes(query.trim().toLowerCase()))
  const recentLogins = useMemo(() => {
    const auth = logs.filter((event) => /admin_login|auth\.login|login|session/i.test(`${event.kind} ${event.message}`))
    return (auth.length ? auth : logs).slice(0, 8).map((event) => ({
      ...event,
      ok: Number(event.status) < 400,
      failed: Number(event.status) >= 400,
    }))
  }, [logs])

  const exportLogs = () => {
    try {
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), logs }, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `coisle-admin-logs-${today}.json`
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      showToast?.('日志已导出', 'success')
    } catch {
      showToast?.('导出失败', 'warn')
    }
  }

  const openManage = (item) => {
    const current = restrictions[item.ownerId] || {}
    setManageOwner(item.ownerId)
    setManageForm({
      status: current.status || 'active',
      dailyRequests: Number(current.dailyRequests) || 0,
      note: current.note || '',
    })
  }

  const saveManage = async () => {
    if (!manageOwner) return
    setManageBusy(true)
    try {
      const payload = await setAdminUserRestriction(manageOwner, manageForm)
      setRestrictions((previous) => ({ ...previous, [manageOwner]: payload?.restriction || manageForm }))
      showToast?.(`已更新 ${manageOwner} 的使用状态`, 'success')
      setManageOwner('')
    } catch (error) {
      showToast?.(error?.message || '保存失败', 'warn')
    } finally {
      setManageBusy(false)
    }
  }

  const runDiagnose = async () => {
    setDiagnoseBusy(true)
    setDiagnoseErr('')
    try {
      setDiagnose(await runAdminDiagnose())
    } catch (error) {
      setDiagnose(null)
      setDiagnoseErr(error?.message || '巡检失败')
    } finally {
      setDiagnoseBusy(false)
    }
  }

  const clearRestriction = async (ownerId) => {
    setManageBusy(true)
    try {
      const payload = await setAdminUserRestriction(ownerId, { status: 'active', dailyRequests: 0, note: '' })
      setRestrictions((previous) => {
        const next = { ...previous }
        if (payload?.restriction?.status === 'active') delete next[ownerId]
        else next[ownerId] = payload?.restriction
        return next
      })
      showToast?.(`已解除 ${ownerId} 的限制`, 'success')
    } catch (error) {
      showToast?.(error?.message || '解除失败', 'warn')
    } finally {
      setManageBusy(false)
    }
  }

  const onDonateQr = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file) return
    if (file.size > 260 * 1024) { showToast?.('二维码图片建议小于 260KB', 'warn'); return }
    const reader = new FileReader()
    reader.onload = () => setDonateForm((form) => ({ ...form, qr: String(reader.result || ''), enabled: true }))
    reader.onerror = () => showToast?.('读取二维码图片失败', 'warn')
    reader.readAsDataURL(file)
  }

  const saveDonation = async () => {
    if (donateForm.enabled && !donateForm.qr) { showToast?.('先上传一张二维码图片', 'warn'); return }
    setDonateBusy(true)
    try {
      await saveDonate({
        enabled: donateForm.enabled && Boolean(donateForm.qr),
        title: donateForm.title,
        note: donateForm.note,
        qr: donateForm.qr,
      })
      showToast?.('打赏设置已保存（仅站长可见）', 'success')
    } catch (error) {
      showToast?.(error?.message || '保存打赏设置失败', 'warn')
    } finally {
      setDonateBusy(false)
    }
  }

  return (
    <section className="adm-dash" aria-label="站长仪表盘">
      <header className="adm-hello">
        <div>
          <div className="adm-kicker"><ShieldCheck size={12} /> SITE ADMIN · OWNER ONLY</div>
          <h2>欢迎回来，站长</h2>
          <p>{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })} · 这是站点今天的运行情况。</p>
        </div>
        <div className="adm-hello-actions">
          <label className="adm-search">
            <Search size={14} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索成员 ID…" aria-label="搜索成员" />
          </label>
          <button type="button" className="adm-icon-btn" onClick={onRefresh} title="刷新数据" aria-label="刷新数据">
            <RefreshCw size={15} className={loading ? 'adm-spin' : ''} />
          </button>
          <span className="adm-avatar" aria-label="站长头像">{(users[0]?.ownerId || 'S').slice(-2).toUpperCase()}</span>
        </div>
      </header>

      <div className="adm-stats">
        <article className="adm-stat">
          <span className="adm-stat-icon is-blue"><Users size={16} /></span>
          <small>成员</small>
          <b>{users.length}</b>
          <em><ArrowUpRight size={11} /> 按真实用量聚合</em>
          <Sparkline values={daily.map((item) => item.requests)} />
        </article>
        <article className="adm-stat">
          <span className="adm-stat-icon is-violet"><Activity size={16} /></span>
          <small>今日请求</small>
          <b>{fmt(requestsToday)}</b>
          <em className={delta >= 0 ? 'is-up' : 'is-down'}>{delta >= 0 ? '↑' : '↓'} {Math.abs(delta)}% <span>较昨日</span></em>
          <Sparkline values={daily.map((item) => item.requests)} />
        </article>
        <article className="adm-stat">
          <span className="adm-stat-icon is-amber"><AlertTriangle size={16} /></span>
          <small>今日错误</small>
          <b>{errorsToday}</b>
          <em>{errorsToday ? '见最近日志' : '运行正常'}</em>
          <Sparkline values={daily.map((item) => item.tokens)} />
        </article>
        <article className="adm-stat">
          <span className="adm-stat-icon is-green"><Gauge size={16} /></span>
          <small>公共配额 · 今日</small>
          <b>{quotaRequests ? `${usedRequests}/${quotaRequests}` : '未启用'}</b>
          <em>{quotaTokens ? `${fmt(usedTokens)} / ${fmt(quotaTokens)} tokens` : '未配置限额'}</em>
          <div className="adm-quota"><i style={{ width: `${quotaRequests ? Math.min(100, (usedRequests / quotaRequests) * 100) : 0}%` }} /></div>
        </article>
      </div>

      <div className="adm-grid">
        <article className="adm-card adm-trend">
          <header>
            <div>
              <h3>使用趋势</h3>
              <p>请求与 Token 按天聚合，数据来自 coisle_api_usage。</p>
            </div>
            <div className="adm-segment" role="group" aria-label="时间范围">
              {[7, 14, 30].map((days) => (
                <button key={days} type="button" className={range === days ? 'is-on' : ''} onClick={() => setRange(days)}>{days} 天</button>
              ))}
            </div>
          </header>
          <LineChart series={daily} />
          <div className="adm-trend-legend">
            <span><i className="is-blue" /> 请求</span>
            <span className="ui-muted">今日 {requestsToday} 次 · {fmt(todayRow.tokens)} tokens</span>
          </div>
        </article>

        <article className="adm-card adm-usage">
          <header><div><h3>用量构成</h3><p>Token 占比 · 前 {topUsers.length} 位成员</p></div></header>
          <Donut items={donutItems} />
          {!users.length ? <p className="ui-muted">还没有成员用量；等第一位成员开始对话后这里会出现。</p> : null}
        </article>

        <article className="adm-card adm-members">
          <header>
            <div><h3>成员与用量</h3><p>只显示账号 ID 与聚合用量，不展示任何笔记内容。</p></div>
            <button type="button" className="adm-link" onClick={onRefresh}>刷新 <RefreshCw size={11} /></button>
          </header>
          <div className="adm-table" role="table" aria-label="成员用量">
            <div className="adm-tr adm-th" role="row"><span>成员</span><span>请求</span><span>Token</span><span>最后活跃</span><span>状态</span></div>
            {filteredUsers.slice(0, 8).map((item) => {
              const active = item.lastActive && (Date.now() - Date.parse(item.lastActive) < 7 * DAY)
              const restriction = restrictions[item.ownerId] || {}
              const stateLabel = restriction.status === 'banned' ? '已封禁' : restriction.status === 'limited' ? '限流' : restriction.status === 'warned' ? '已警告' : (active ? '活跃' : '静默')
              const restricted = ['banned', 'limited', 'warned'].includes(restriction.status)
              return (
                <button key={item.ownerId} type="button" className="adm-tr adm-row" onClick={() => onOpenUser?.(item.ownerId)} title="查看逐日用量">
                  <span className="adm-user">
                    <i>{(item.ownerId || '?').slice(-2).toUpperCase()}</i>
                    <b>{String(item.ownerId).slice(0, 18)}</b>
                    {restriction.note ? <small className="adm-note-inline" title={restriction.note}>{restriction.note}</small> : null}
                  </span>
                  <span>{item.requests}</span>
                  <span>{fmt(item.tokens)}</span>
                  <span className="ui-mono">{String(item.lastActive || '').slice(0, 10) || '—'}</span>
                  <span className="adm-row-actions">
                    <span className={`adm-status${restriction.status === 'banned' ? ' is-banned' : restriction.status === 'limited' ? ' is-limited' : restriction.status === 'warned' ? ' is-warned' : (active ? ' is-on' : '')}`} title={restriction.note || ''}>{stateLabel}</span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="adm-mini"
                      onClick={(event) => { event.stopPropagation(); openManage(item) }}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); openManage(item) } }}
                    >管理</span>
                    {restricted ? (
                      <span
                        role="button"
                        tabIndex={0}
                        className="adm-mini is-unlock"
                        onClick={(event) => { event.stopPropagation(); clearRestriction(item.ownerId) }}
                        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); clearRestriction(item.ownerId) } }}
                      >解除</span>
                    ) : null}
                  </span>
                </button>
              )
            })}
            {!filteredUsers.length ? <div className="adm-empty">还没有成员用量记录。</div> : null}
          </div>
          {manageOwner ? (
            <div className="adm-manage" aria-label="成员使用控制">
              <div className="adm-manage-head">
                <b>{manageOwner}</b>
                <button type="button" className="adm-link" onClick={() => setManageOwner('')}>关闭</button>
              </div>
              <div className="adm-manage-grid">
                <label>
                  <span>状态</span>
                  <select value={manageForm.status} onChange={(event) => setManageForm((form) => ({ ...form, status: event.target.value }))}>
                    <option value="active">正常</option>
                    <option value="warned">警告（不拦截，仅记录）</option>
                    <option value="limited">限流</option>
                    <option value="banned">封禁</option>
                  </select>
                </label>
                <label>
                  <span>每日请求上限（0 = 不限）</span>
                  <input type="number" min="0" value={manageForm.dailyRequests} onChange={(event) => setManageForm((form) => ({ ...form, dailyRequests: Number(event.target.value) || 0 }))} />
                </label>
                <label className="adm-manage-note">
                  <span>备注（可选）</span>
                  <input value={manageForm.note} maxLength={200} onChange={(event) => setManageForm((form) => ({ ...form, note: event.target.value }))} placeholder="例如：滥用公共 API，暂停一周" />
                </label>
              </div>
              <div className="adm-action-row">
                <button type="button" className={`adm-primary${manageForm.status === 'banned' ? ' is-danger' : ''}`} onClick={saveManage} disabled={manageBusy}>
                  {manageBusy ? '保存中…' : (manageForm.status === 'banned' ? '封禁该用户' : manageForm.status === 'warned' ? '记录警告' : '保存')}
                </button>
                {manageForm.status !== 'active' ? (
                  <button type="button" className="adm-ghost" onClick={() => clearRestriction(manageOwner)} disabled={manageBusy}>解除全部限制</button>
                ) : null}
                <span className="adm-note">封禁后，该账号的对话、专家团与结构化调用会立即被拒绝；警告只记录日志并展示备注。</span>
              </div>
            </div>
          ) : null}
        </article>

        <article className="adm-card adm-logins">
          <header><div><h3>登录消息</h3><p><LogIn size={11} /> 站长登录成功 / 失败都会记录；其他人看不到。</p></div><span className="adm-badge">{recentLogins.filter((event) => event.failed).length} 次失败</span></header>
          <ul>
            {recentLogins.map((event) => (
              <li key={event.id || `${event.at}-${event.kind}`}>
                <span className={`adm-dot level-${event.failed ? 'error' : event.level || 'info'}`} />
                <div>
                  <b>{event.failed ? '登录失败' : '登录消息'} · {event.message || event.kind}</b>
                  <small>{String(event.at || '').replace('T', ' ').slice(0, 16)} · {event.actorId || 'system'} · {event.failed ? `拒绝 ${event.status || ''}` : '成功'}</small>
                </div>
              </li>
            ))}
            {!recentLogins.length ? <li className="ui-muted">暂无登录日志。</li> : null}
          </ul>
        </article>

        <article className="adm-card adm-actions">
          <header><div><h3>限流与快捷操作</h3><p>保存后立即生效，站长账号可绕过。</p></div></header>
          <label className="adm-field">
            <span>每日请求上限</span>
            <input type="number" min="0" value={policyForm?.limits?.dailyRequests ?? 0}
              onChange={(event) => setPolicyForm((form) => ({ ...form, limits: { ...form.limits, dailyRequests: Number(event.target.value) || 0 } }))} />
          </label>
          <label className="adm-field">
            <span>每日 Token 上限</span>
            <input type="number" min="0" value={policyForm?.limits?.dailyTokens ?? 0}
              onChange={(event) => setPolicyForm((form) => ({ ...form, limits: { ...form.limits, dailyTokens: Number(event.target.value) || 0 } }))} />
          </label>
          <label className="adm-field">
            <span>每月 Token 上限</span>
            <input type="number" min="0" value={policyForm?.limits?.monthlyTokens ?? 0}
              onChange={(event) => setPolicyForm((form) => ({ ...form, limits: { ...form.limits, monthlyTokens: Number(event.target.value) || 0 } }))} />
          </label>
          {policyErr ? <p className="adm-err">{policyErr}</p> : null}
          <div className="adm-action-row">
            <button type="button" className="adm-primary" onClick={onSavePolicy} disabled={policyBusy}>
              {policyBusy ? '保存中…' : '保存限额'}
            </button>
            <button type="button" className="adm-ghost" onClick={onClearCache}><KeyRound size={12} /> 清缓存</button>
            <button type="button" className="adm-ghost" onClick={exportLogs}><Download size={12} /> 导出日志</button>
          </div>
          <p className="adm-note"><CalendarDays size={11} /> 全站限流与公共 API 限额同时受此处与站点策略控制。</p>
        </article>
        <article className="adm-card adm-region">
          <header><div><h3>自治区</h3><p>上游界面沙箱；关掉后接口一律 410，入口从导航消失。</p></div></header>
          <p className="adm-note"><Bot size={11} /> {regionOn ? '当前：开放。机器人对话走共屿模型运行时。' : '当前：已封禁。任何人打开静态地址也只能看到关停提示。'}</p>
          {regionErr ? <p className="adm-err">{regionErr}</p> : null}
          <div className="adm-action-row">
            <button type="button" className={regionOn ? 'adm-ghost' : 'adm-primary'} onClick={toggleRegion} disabled={regionBusy}>
              {regionBusy ? '处理中…' : regionOn ? '封禁自治区' : '重新开放'}
            </button>
          </div>
          <p className="adm-note">封禁在服务端生效，不是只藏按钮：数据与模型调用会一起断掉。</p>
        </article>
        <article className="adm-card adm-diagnose">
          <header>
            <div><h3><Stethoscope size={14} /> 全站诊断巡检</h3><p>抽样日志与用量，先给规则结论，再用模型归纳；失败会明确标出。</p></div>
            <button type="button" className="adm-primary" onClick={runDiagnose} disabled={diagnoseBusy}>
              {diagnoseBusy ? '巡检中…' : '开始巡检'}
            </button>
          </header>
          {diagnoseErr ? <p className="adm-err" role="alert">{diagnoseErr}</p> : null}
          {diagnose ? (
            <div className={`adm-diagnose-result${diagnose.ok ? '' : ' is-error'}`}>
              <div className="adm-diagnose-head">
                <b>{diagnose.headline}</b>
                <small>{String(diagnose.at || '').replace('T', ' ').slice(0, 16)} · 抽样 {diagnose.sampled?.logs || 0} 条日志 / {diagnose.sampled?.users || 0} 个账号 / 今日 {diagnose.sampled?.todayRequests || 0} 次请求</small>
              </div>
              <ul>
                {(diagnose.findings || []).map((item, index) => (
                  <li key={index} className={`is-${item.level || 'info'}`}>
                    <span className="adm-finding-dot" />
                    <div><b>{item.title}</b>{item.detail ? <small>{item.detail}</small> : null}</div>
                  </li>
                ))}
              </ul>
              {diagnose.ai ? <div className="adm-diagnose-ai"><span className="ui-mono">AI 归纳</span><pre>{diagnose.ai}</pre></div> : null}
              {diagnose.aiError ? <p className="adm-err" role="alert">{diagnose.aiError}</p> : null}
            </div>
          ) : <p className="adm-note">还没有巡检结果。建议在改动限额、封禁或发布前跑一次。</p>}
        </article>

        <article className="adm-card adm-donate">
          <header><div><h3><Heart size={14} /> 打赏设置</h3><p>仅站长可见、可改；普通用户只看到二维码与文案。</p></div><span className={`adm-status${donateForm.enabled ? ' is-on' : ''}`}>{donateForm.enabled ? '已开启' : '未开启'}</span></header>
          <label className="adm-field"><span>标题</span><input value={donateForm.title} maxLength={80} onChange={(event) => setDonateForm((form) => ({ ...form, title: event.target.value }))} placeholder="支持 COISLE" /></label>
          <label className="adm-field"><span>说明文案</span><input value={donateForm.note} maxLength={300} onChange={(event) => setDonateForm((form) => ({ ...form, note: event.target.value }))} placeholder="扫码打赏完全自愿，不影响任何功能。" /></label>
          <div className="adm-donate-row">
            <label className="adm-ghost adm-upload">
              <Upload size={12} /> {donateForm.qr ? '更换二维码' : '上传二维码'}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={onDonateQr} />
            </label>
            {donateForm.qr ? <img className="adm-donate-qr" src={donateForm.qr} alt="打赏二维码预览" /> : <span className="adm-note">还没有二维码；开启前必须先上传。</span>}
          </div>
          <div className="adm-action-row">
            <button type="button" className={`adm-ghost${donateForm.enabled ? ' is-on' : ''}`} onClick={() => setDonateForm((form) => ({ ...form, enabled: !form.enabled }))}>{donateForm.enabled ? '入口已开启' : '开启入口'}</button>
            <button type="button" className="adm-primary" onClick={saveDonation} disabled={donateBusy}>{donateBusy ? '保存中…' : '保存打赏设置'}</button>
          </div>
          <p className="adm-note"><CheckCircle2 size={11} /> 普通用户只能看到二维码与文案；设置入口只在站长管理页。</p>
        </article>
      </div>
    </section>
  )
}