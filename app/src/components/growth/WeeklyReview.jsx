import React, { useEffect, useState } from 'react'
import { ArrowRight, CalendarCheck2, EyeOff } from 'lucide-react'
import { Btn, Spinner } from '../ui/ui.jsx'
import { getWeeklyReview } from '../../lib/api.js'
import { readScoped, writeScoped } from '../../lib/owner-scope.js'

const DISMISS_KEY = 'coisle.weekly-review.dismissedAt'
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

function readDismissedAt() {
  const value = Number(readScoped(DISMISS_KEY) || 0)
  return Number.isFinite(value) ? value : 0
}

export default function WeeklyReview({ onNavigate }) {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('loading')
  const [dismissedAt, setDismissedAt] = useState(readDismissedAt)
  const [forced, setForced] = useState(false)

  useEffect(() => {
    let alive = true
    getWeeklyReview()
      .then((payload) => { if (alive) { setData(payload || null); setStatus('ready') } })
      .catch(() => { if (alive) setStatus('error') })
    return () => { alive = false }
  }, [])

  const withinWeek = dismissedAt > 0 && Date.now() - dismissedAt < WEEK_MS

  if (withinWeek && !forced) {
    return (
      <div className="growth-card weekly-review is-dismissed">
        <span className="growth-kicker"><CalendarCheck2 size={13} /> 本周周检</span>
        <p className="growth-desc" style={{ marginBottom: 0 }}>
          这周先不看。7 天内这里不会主动展开；想看的随时可以点开。
        </p>
        <Btn size="sm" variant="ghost" onClick={() => setForced(true)}>仍然查看本周周检</Btn>
      </div>
    )
  }

  const dismiss = () => {
    const now = Date.now()
    writeScoped(DISMISS_KEY, now)
    setDismissedAt(now)
    setForced(false)
  }

  const act = (action) => {
    const view = action?.view || ''
    if (view === 'chat') {
      onNavigate?.('chat', { prompt: action.prompt })
      return
    }
    if (view === 'cards') {
      onNavigate?.('cards', { review: true })
      return
    }
    if (view === 'growth') {
      const input = document.getElementById('growth-seed-input')
      if (input) { input.focus(); input.scrollIntoView({ behavior: 'smooth', block: 'center' }); return }
    }
    if (view) onNavigate?.(view)
  }

  const stats = data?.stats || {}
  const highlights = Array.isArray(data?.highlights) ? data.highlights : []
  const actions = (Array.isArray(data?.suggestedActions) ? data.suggestedActions : []).slice(0, 3)

  return (
    <div className="growth-card weekly-review">
      <div className="growth-card-head">
        <span className="growth-kicker"><CalendarCheck2 size={13} /> 本周周检</span>
        <span className="ui-mono">{data?.range?.days || 7} 天 · 只记录事实</span>
      </div>

      {status === 'loading' ? (
        <div className="growth-loading"><Spinner size={14} /><span>正在聚合这一周…</span></div>
      ) : status === 'error' ? (
        <p className="growth-desc">暂时读不到周检数据，不影响你继续学习。稍后刷新即可。</p>
      ) : (
        <>
          <p className="weekly-summary">
            {highlights.length
              ? highlights.join(' ')
              : '这一周还很安静。没有记录不代表没在成长，想到什么就记一笔，周检会在有素材后自然变得有用。'}
          </p>

          <div className="weekly-stats" role="list">
            {[
              { label: '新增笔记', value: stats.notesAdded },
              { label: '主动回忆', value: stats.reviews },
              { label: '到期闪卡', value: stats.dueCards },
              { label: '已完成待办', value: stats.todosDone },
              { label: '逾期作业', value: stats.overdueAssignments },
              { label: '活跃天数', value: stats.activeDays },
            ].map((item) => (
              <div key={item.label} className="weekly-stat" role="listitem">
                <span className="weekly-stat-value">{Number(item.value) || 0}</span>
                <span className="weekly-stat-label">{item.label}</span>
              </div>
            ))}
          </div>

          {actions.length ? (
            <div className="weekly-actions">
              {actions.map((action) => (
                <button key={action.id} type="button" className="weekly-action" onClick={() => act(action)}>
                  <span className="weekly-action-copy">
                    <b>{action.title}</b>
                    {action.why ? <small>{action.why}</small> : null}
                  </span>
                  <ArrowRight size={14} />
                </button>
              ))}
            </div>
          ) : null}

          <div className="ui-row" style={{ marginTop: 12 }}>
            <Btn size="sm" variant="ghost" icon={<EyeOff size={12} />} onClick={dismiss}>这周先不看</Btn>
            <span className="ui-field-hint">跳过只是把提示收起来，不会记录成任何评价。</span>
          </div>
        </>
      )}
    </div>
  )
}