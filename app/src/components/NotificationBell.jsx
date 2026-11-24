import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BellOff, Brain, CalendarClock, ChevronRight, GraduationCap, Layers, ListTodo, Play, ShieldCheck, Target, Upload, UsersRound, X } from 'lucide-react'
import BellToggle from './bits/micro/BellToggle.jsx'
import { useApp } from '../lib/app-context.jsx'
import './bell.css'

const DISMISS_KEY = 'coisle.notify.dismissed'

const SIGNAL_ICONS = {
  review: GraduationCap,
  deadline: CalendarClock,
  consolidate: Layers,
  bootstrap: Upload,
  rigor: ShieldCheck,
  team: UsersRound,
  resume: Play,
  mastery: Target,
  profile: Brain,
}

function loadBell() {
  try { return localStorage.getItem('coisle.bell') !== '0' } catch { return true }
}

function loadDismissed() {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch { return [] }
}

function todayLabel() {
  const d = new Date()
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  return `${d.getMonth() + 1}月${d.getDate()}日 · ${week}`
}

export default function NotificationBell({ onNavigate }) {
  const { plan, cards, signals } = useApp()
  const [on, setOn] = useState(loadBell)
  const [open, setOpen] = useState(false)
  const [dismissed, setDismissed] = useState(loadDismissed)
  const wrapRef = useRef(null)

  useEffect(() => {
    try { localStorage.setItem('coisle.bell', on ? '1' : '0') } catch { /* ignore */ }
    if (!on) setOpen(false)
  }, [on])

  useEffect(() => {
    try { localStorage.setItem(DISMISS_KEY, JSON.stringify(dismissed.slice(-80))) } catch { /* ignore */ }
  }, [dismissed])

  useEffect(() => {
    const openBell = () => setOpen(true)
    window.addEventListener('coisle:bell', openBell)
    return () => window.removeEventListener('coisle:bell', openBell)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const close = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [open])

  const items = useMemo(() => {
    const out = []
    const today = plan?.today
    for (const a of today?.overdue || []) {
      out.push({ key: `o_${a.id}`, tone: 'warn', icon: AlertTriangle, title: a.title, meta: `逾期 · ${a.due}${a.course ? ` · ${a.course}` : ''}`, target: 'plan' })
    }
    for (const a of today?.assignments || []) {
      out.push({ key: `a_${a.id}`, tone: 'accent', icon: CalendarClock, title: a.title, meta: `今天截止${a.course ? ` · ${a.course}` : ''}`, target: 'plan' })
    }
    for (const t of (plan?.todos || []).filter((x) => !x.done).slice(0, 4)) {
      out.push({ key: `t_${t.id}`, tone: 'neutral', icon: ListTodo, title: t.text, meta: '待办未完成', target: 'plan' })
    }
    const due = cards?.stats?.due || 0
    if (due > 0) {
      out.push({ key: 'due_cards', tone: 'accent', icon: Layers, title: `${due} 张闪卡等待复习`, meta: '主动回忆比重读更有效', target: 'cards' })
    }
    const localKeys = new Set(out.map((i) => i.target))
    for (const s of signals?.signals || []) {
      if (['review-due', 'assignment-overdue', 'assignment-today'].includes(s.id)) continue
      const Icon = SIGNAL_ICONS[s.kind] || AlertTriangle
      out.push({
        key: `s_${s.id}`,
        tone: s.severity === 'urgent' ? 'warn' : s.severity === 'info' ? 'neutral' : 'accent',
        icon: Icon,
        title: s.title,
        meta: s.why,
        target: s.action?.view,
        payload: s.action?.payload || null,
        local: localKeys.has(s.action?.view),
      })
    }
    return out
  }, [plan, cards, signals])

  const visible = items.filter((i) => !dismissed.includes(i.key))
  const urgent = visible.filter((i) => i.tone === 'warn')
  const rest = visible.filter((i) => i.tone !== 'warn')
  const count = visible.length

  const go = (target, nextPayload = null) => {
    setOpen(false)
    onNavigate?.(target, nextPayload)
  }

  const dismiss = (key) => setDismissed((prev) => (prev.includes(key) ? prev : [...prev, key]))
  const clearAll = () => setDismissed((prev) => [...new Set([...prev, ...items.map((i) => i.key)])])

  const renderGroup = (label, list) => (
    list.length ? (
      <div className="notify-group">
        <div className="notify-group-label">{label}</div>
        {list.map((item) => {
          const Icon = item.icon
          return (
            <div key={item.key} className={`notify-item tone-${item.tone}`}>
              <button type="button" className="notify-item-hit" onClick={() => go(item.target, item.payload)}>
                <span className="notify-tile"><Icon size={15} /></span>
                <span className="notify-item-main">
                  <b>{item.title}</b>
                  <em>{item.meta}</em>
                </span>
                <ChevronRight size={13} className="notify-chev" />
              </button>
              <button type="button" className="notify-dismiss" aria-label="忽略这条提醒" onClick={() => dismiss(item.key)}>
                <X size={11} />
              </button>
            </div>
          )
        })}
      </div>
    ) : null
  )

  return (
    <div className="notify-wrap" ref={wrapRef}>
      <BellToggle
        value={on}
        onChange={(v) => { setOn(v); if (v) setOpen(true) }}
        count={count}
        className="notify-bell"
      />
      {open && on && (
        <div className="notify-pop glass" role="dialog" aria-label="通知中心">
          <div className="notify-pop-head">
            <div>
              <div className="ui-mono notify-kicker">NOTIFICATION CENTER</div>
              <div className="notify-title">通知中心</div>
              <div className="notify-date">{todayLabel()}</div>
            </div>
            <div className="notify-head-right">
              <span className="notify-count-pill" data-empty={count ? undefined : ''}>{count ? `${count} 条` : '已清空'}</span>
              {count > 0 && (
                <button type="button" className="notify-clear" onClick={clearAll}>全部清除</button>
              )}
            </div>
          </div>
          <div className="notify-list">
            {count ? (
              <>
                {renderGroup('需要立刻处理', urgent)}
                {renderGroup(urgent.length ? '今天' : '待办与复习', rest)}
              </>
            ) : (
              <div className="notify-empty">
                <span className="notify-empty-glyph"><BellOff size={18} /></span>
                <b>今天没有新的提醒</b>
                <span>到期作业、未完成待办与待复习闪卡会出现在这里。留一点空白也很好。</span>
              </div>
            )}
          </div>
          <div className="notify-pop-foot">
            <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => go('plan')}>打开伴学计划</button>
            <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => go('cards')}>去复习</button>
          </div>
        </div>
      )}
    </div>
  )
}
