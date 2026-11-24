import React, { useCallback } from 'react'
import {
  Brain, CalendarClock, GraduationCap, Layers, Play, ShieldCheck, Target, Upload, UsersRound,
} from 'lucide-react'
import { useApp } from '../lib/app-context.jsx'
import '../styles/signal-panel.css'

const ICONS = {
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

/**
 * 主动发现面板：内容完全来自 /api/signals（后端按真实状态算出来的），
 * 不是用户输入命令才出现。每条都带一个可执行动作，点了直接跳到对应视图。
 */
export default function SignalPanel({ onNavigate, className = '', compact = false }) {
  const { signals, refreshSignals } = useApp()
  const list = signals?.signals || []
  const reload = useCallback(() => { refreshSignals?.() }, [refreshSignals])

  if (!list.length) {
    if (compact) return null
    return (
      <section className={`signal-panel is-empty${className ? ` ${className}` : ''}`}>
        <div className="signal-empty">
          <ShieldCheck size={14} />
          <span>现在没有需要你操心的事。继续问问题就好，我盯着课程、作业、复习和证据。</span>
          <button type="button" onClick={reload}>重新看一遍</button>
        </div>
      </section>
    )
  }

  return (
    <section className={`signal-panel${className ? ` ${className}` : ''}`} aria-label="主动发现">
      <header className="signal-head">
        <span className="ui-mono signal-eyebrow">PROACTIVE · 主动发现</span>
        <span className="ui-mono signal-count">{list.length} 件值得现在做</span>
        <button type="button" className="signal-reload" onClick={reload}>重算</button>
      </header>
      <ul className="signal-list">
        {list.map((s) => {
          const Icon = ICONS[s.kind] || Target
          return (
            <li key={s.id} className={`signal-item is-${s.severity || 'offer'}`}>
              <span className="signal-icon"><Icon size={13} /></span>
              <span className="signal-copy">
                <b>{s.title}</b>
                <small>{s.why}</small>
              </span>
              <button
                type="button"
                className="signal-cta"
                onClick={() => onNavigate?.(s.action?.view, s.action?.payload || undefined)}
                disabled={!s.action?.view}
              >
                {s.action?.label || '去看看'}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
