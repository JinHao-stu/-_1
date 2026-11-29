import React, { useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, Gauge, Save, ShieldCheck as ShieldIcon, Users } from 'lucide-react'
import StatCard from '../../motion/StatCard.jsx'
import StorageMeter from '../../motion/StorageMeter.jsx'
import { Tag } from '../ui/ui.jsx'
import '../../motion/motion.css'

// 站长总览：把散在几个卡片里的数字先摆出来。
// 数据全部来自 AdminPanel 已经拉到的 owners / logs / policy / users，不额外发请求。
function dayKey(value) {
  try { return new Date(value).toISOString().slice(0, 10) } catch { return '' }
}

function fmtTokens(n) {
  const v = Number(n) || 0
  if (v >= 1e8) return `${(v / 1e8).toFixed(1)} 亿`
  if (v >= 1e4) return `${(v / 1e4).toFixed(1)} 万`
  return String(Math.round(v))
}

export default function AdminOverview({ owners = [], logs = [], limits = {}, site = null, cloud = false, users = [], onSaveLimits = null }) {
  const stats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    const todayLogs = logs.filter((e) => dayKey(e.at || e.createdAt || e.time) === today)
    const errors = logs.filter((e) => String(e.level || '').toLowerCase() === 'error')
    // 按最近 12 个时间桶做趋势，只用于展示形状，不当作精确计数
    const buckets = new Array(12).fill(0)
    const now = Date.now()
    logs.forEach((e) => {
      const t = Date.parse(e.at || e.createdAt || e.time || '')
      if (!Number.isFinite(t)) return
      const idx = 11 - Math.min(11, Math.floor((now - t) / (1000 * 60 * 60)))
      if (idx >= 0) buckets[idx] += 1
    })
    const peak = Math.max(1, ...buckets)
    const totalTokens = users.reduce((sum, u) => sum + (Number(u.tokens) || 0), 0)
    const totalRequests = users.reduce((sum, u) => sum + (Number(u.requests) || 0), 0)
    return {
      members: owners.length,
      users: users.length,
      todayRequests: todayLogs.length,
      errors: errors.length,
      quota: Number(limits.dailyRequests) || 0,
      errorRate: logs.length ? (errors.length / logs.length) * 100 : 0,
      series: buckets.map((n) => n / peak),
      totalTokens,
      totalRequests,
    }
  }, [logs, owners.length, limits.dailyRequests, users])

  // 「每个人登录消息我都该知道」：把 admin_login 事件单独拎出来。
  const logins = useMemo(() => {
    return logs
      .filter((e) => String(e.kind || '') === 'admin_login')
      .map((e) => ({
        at: e.at || e.createdAt || '',
        actorId: e.actorId || e.ownerId || '—',
        ok: !(Number(e.status) >= 400),
        message: e.message || '',
      }))
      .sort((x, y) => String(y.at).localeCompare(String(x.at)))
      .slice(0, 6)
  }, [logs])
  const failedLogins = useMemo(
    () => logs.filter((e) => String(e.kind || '') === 'admin_login' && Number(e.status) >= 400).length,
    [logs],
  )

  const topUsers = useMemo(
    () => [...users].sort((a, b) => (Number(b.tokens) || 0) - (Number(a.tokens) || 0)).slice(0, 5),
    [users],
  )

  // 限流的草稿：改完点保存才提交，避免每敲一个数字就打一次接口。
  const [draft, setDraft] = useState({
    dailyRequests: Number(limits.dailyRequests) || 0,
    dailyTokens: Number(limits.dailyTokens) || 0,
    monthlyTokens: Number(limits.monthlyTokens) || 0,
  })
  useEffect(() => {
    setDraft({
      dailyRequests: Number(limits.dailyRequests) || 0,
      dailyTokens: Number(limits.dailyTokens) || 0,
      monthlyTokens: Number(limits.monthlyTokens) || 0,
    })
  }, [limits.dailyRequests, limits.dailyTokens, limits.monthlyTokens])
  const dirty = draft.dailyRequests !== (Number(limits.dailyRequests) || 0)
    || draft.dailyTokens !== (Number(limits.dailyTokens) || 0)
    || draft.monthlyTokens !== (Number(limits.monthlyTokens) || 0)

  const quotaSegments = stats.quota
    ? [
      { name: '今日已用', value: Math.min(stats.todayRequests, stats.quota), color: 'var(--accent)' },
      { name: '剩余额度', value: Math.max(0, stats.quota - stats.todayRequests), color: 'var(--line-strong)' },
    ]
    : [{ name: '今日请求', value: stats.todayRequests, color: 'var(--accent)' }]

  return (
    <div className="admin-overview">
      <div className="admin-overview-head">
        <span className="ui-section-label" style={{ margin: 0 }}>数据总览</span>
        <Tag tone="outline">{cloud ? '云端' : '本机'} · 按最近日志统计</Tag>
      </div>

      <div className="admin-overview-grid">
        <StatCard
          label="成员"
          value={stats.members}
          unit="人"
          points={[0.2, 0.25, 0.3, 0.28, 0.4, 0.45, 0.42, 0.5, 0.52, 0.6, 0.58, 0.62].map((v) => v * Math.min(1, 0.4 + stats.members / 10))}
          tone="accent"
          hint={owners[0]?.name ? `站长：${owners[0].name}` : '还没有登记成员'}
        />
        <StatCard
          label="今日请求"
          value={stats.todayRequests}
          unit="次"
          points={stats.series}
          tone="info"
          hint={`上限 ${stats.quota || '未设置'}${stats.quota ? ' 次/日' : ''}`}
        />
        <StatCard
          label="错误"
          value={stats.errors}
          unit="条"
          delta={-stats.errorRate}
          points={stats.series.map((v) => v * 0.6)}
          tone="warn"
          hint={`占全部日志 ${stats.errorRate.toFixed(1)}%`}
        />
        <div className="admin-overview-meter">
          <StorageMeter
            title="站点配额"
            segments={quotaSegments}
            cap={stats.quota}
            unit="次"
            capLabel={site?.model ? `公共 API 模型：${site.model}` : '尚未配置站点公共 API'}
            hint="数字来自管理员日志；真实计费以服务端记录为准。"
          />
        </div>
      </div>

      <div className="admin-overview-quick">
        <span><Users size={12} /> 成员 {owners.length}</span>
        <span><Activity size={12} /> 活跃用户 {stats.users}</span>
        <span><Gauge size={12} /> 日请求上限 {stats.quota || '未设置'}</span>
        <span className={stats.errors ? 'is-warn' : ''}><AlertTriangle size={12} /> 错误 {stats.errors}</span>
        <span>累计 {fmtTokens(stats.totalRequests)} 次 · {fmtTokens(stats.totalTokens)} tokens</span>
      </div>

      <div className="admin-overview-columns">
        <div className="admin-overview-panel">
          <div className="admin-overview-panel-head">
            <span><Gauge size={12} /> 限流</span>
            <button
              type="button"
              className={`admin-overview-save${dirty ? ' is-dirty' : ''}`}
              disabled={!dirty || !onSaveLimits}
              onClick={() => onSaveLimits?.(draft)}
            >
              <Save size={12} /> {dirty ? '保存' : '已是最新'}
            </button>
          </div>
          <div className="admin-limit-grid">
            <label>
              <span>日请求上限</span>
              <input
                type="number"
                min="0"
                value={draft.dailyRequests}
                onChange={(e) => setDraft((d) => ({ ...d, dailyRequests: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </label>
            <label>
              <span>日 Token 上限</span>
              <input
                type="number"
                min="0"
                value={draft.dailyTokens}
                onChange={(e) => setDraft((d) => ({ ...d, dailyTokens: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </label>
            <label>
              <span>月 Token 上限</span>
              <input
                type="number"
                min="0"
                value={draft.monthlyTokens}
                onChange={(e) => setDraft((d) => ({ ...d, monthlyTokens: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </label>
          </div>
          <div className="admin-overview-panel-note">0 表示不限制。保存后立即对公共 API 生效，站长账号不受限。</div>
        </div>

        <div className="admin-overview-panel">
          <div className="admin-overview-panel-head">
            <span><ShieldIcon size={12} /> 最近登录</span>
            <span className="ui-mono" style={{ fontSize: 10 }}>{failedLogins ? `失败 ${failedLogins}` : '无失败'}</span>
          </div>
          {logins.length ? logins.map((item, i) => (
            <div key={`${item.at}-${i}`} className="admin-topuser-row">
              <span className="ui-mono">{String(item.at).slice(5, 16).replace('T', ' ')}</span>
              <span className="ui-mono" title={item.actorId}>{String(item.actorId).slice(0, 12)}</span>
              <span className={item.ok ? '' : 'is-warn'}>{item.ok ? '成功' : '失败'}</span>
            </div>
          )) : <div className="admin-overview-panel-note">还没有管理员登录记录。</div>}
        </div>

        <div className="admin-overview-panel">
          <div className="admin-overview-panel-head">
            <span><Users size={12} /> 用量最高的用户</span>
            <span className="ui-mono" style={{ fontSize: 10 }}>共 {stats.users} 人</span>
          </div>
          {topUsers.length ? topUsers.map((user) => (
            <div key={user.ownerId} className="admin-topuser-row">
              <span className="ui-mono" title={user.ownerId}>{String(user.ownerId).slice(0, 14)}</span>
              <span>{user.requests} 次</span>
              <span className="ui-mono">{fmtTokens(user.tokens)}</span>
            </div>
          )) : <div className="admin-overview-panel-note">还没有公共 API 的使用记录。</div>}
        </div>
      </div>
    </div>
  )
}