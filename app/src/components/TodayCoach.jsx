import React, { useEffect, useState } from 'react'
import { Compass, Play } from 'lucide-react'
import { Btn, Tag } from './ui/ui.jsx'
import { coachAct, coachDismiss, getCoachToday } from '../lib/api.js'
import './today-coach.css'

// 「今日教练」：服务端算好一个下一步，这里只做展示与接受/稍后。
export default function TodayCoach({ onNavigate }) {
  const [data, setData] = useState({ primary: null, alternatives: [], budget: null })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    getCoachToday()
      .then((payload) => { if (alive) setData(payload || {}) })
      .catch(() => { if (alive) setData({ primary: null }) })
    return () => { alive = false }
  }, [])

  const primary = data?.primary
  if (!primary) return null

  const act = async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await coachAct(primary.id)
      const payload = result?.action?.payload ?? primary.payload ?? null
      const target = String(payload?.view || primary.target || '').split(':')[0]
      if (target) onNavigate?.(target, payload)
    } catch { /* 保持卡片，用户可重试 */ } finally { setBusy(false) }
  }

  const later = async () => {
    if (busy) return
    setBusy(true)
    try {
      await coachDismiss(primary.id, 'later')
      const alternatives = data?.alternatives || []
      setData({ ...data, primary: alternatives[0] || null, alternatives: alternatives.slice(1) })
    } catch { /* ignore */ } finally { setBusy(false) }
  }

  return (
    <section className="today-coach" aria-label="今日教练">
      <div className="today-coach-kicker">
        <Compass size={12} /> TODAY COACH · 今日教练
        {data?.budget ? <span className="ui-mono">{data.budget.used}/{data.budget.limit}</span> : null}
      </div>
      <h3 className="today-coach-title">{primary.title}</h3>
      {primary.why ? <p className="today-coach-why">{primary.why}</p> : null}
      {Array.isArray(primary.reasons) && primary.reasons.length ? (
        <ul className="today-coach-reasons">
          {primary.reasons.slice(0, 2).map((reason, index) => <li key={index}>{reason}</li>)}
        </ul>
      ) : null}
      <div className="today-coach-actions">
        <Btn size="sm" variant="primary" icon={<Play size={12} />} onClick={act} disabled={busy}>开始</Btn>
        <Btn size="sm" variant="ghost" onClick={later} disabled={busy}>稍后</Btn>
        {primary.tag ? <Tag tone="accent">{primary.tag}</Tag> : null}
      </div>
    </section>
  )
}