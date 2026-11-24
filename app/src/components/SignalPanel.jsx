import React, { useCallback, useMemo, useRef, useState } from 'react'
import {
  Brain, CalendarClock, Check, GraduationCap, Layers, Play, ShieldCheck, Sparkles, Target, Upload, UsersRound, X,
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

const experienceSignature = (card) => `${String(card?.title || '').toLowerCase().replace(/\s+/g, '')}|${String(card?.solution || '').toLowerCase().replace(/\s+/g, '')}`

function evidenceLabel(item) {
  if (item.type === 'failed-run') return `失败运行 ${item.runId} · ${item.category}`
  if (item.type === 'concept-mastery') {
    return `${item.conceptName || item.conceptId} · ${item.attempts} 次作答 / ${item.correctCount} 次正确 · 掌握度 ${Math.round(item.mastery * 100)}%`
  }
  return item.type || '运行证据'
}

export default function SignalPanel({ onNavigate, className = '', compact = false }) {
  const { signals, refreshSignals, logRun, addExperience, experiences = [] } = useApp()
  const [dismissed, setDismissed] = useState([])
  const [approved, setApproved] = useState([])
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState(null)
  const decidingRef = useRef(new Set())
  const list = signals?.signals || []
  const improvements = useMemo(() => {
    const existing = new Set(experiences.map(experienceSignature))
    return (signals?.improvements || []).filter((item) => (
      !dismissed.includes(item.id)
      && !approved.includes(item.id)
      && !existing.has(experienceSignature(item.experience))
    ))
  }, [signals, experiences, dismissed, approved])
  const reload = useCallback(() => { refreshSignals?.() }, [refreshSignals])

  const approve = useCallback(async (proposal) => {
    if (!proposal?.id || decidingRef.current.has(proposal.id)) return
    if (!proposal.experience?.title || !proposal.experience?.solution) {
      setError({ id: proposal.id, message: '这条建议缺少标题或解法，暂不能沉淀。' })
      return
    }
    decidingRef.current.add(proposal.id)
    setBusyId(proposal.id)
    setError(null)
    try {
      await addExperience(proposal.experience)
      setApproved((current) => [...new Set([...current, proposal.id])])
    } catch (err) {
      setError({ id: proposal.id, message: `沉淀失败：${err?.message || '请稍后重试'}` })
    } finally {
      decidingRef.current.delete(proposal.id)
      setBusyId('')
    }
  }, [addExperience])

  const dismiss = useCallback(async (id) => {
    if (!id || decidingRef.current.has(id)) return
    decidingRef.current.add(id)
    setBusyId(id)
    setDismissed((current) => [...new Set([...current, id])])
    setError(null)
    try {
      await logRun({
        id: `rsi-dismissal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        kind: 'rsi-improvement',
        status: 'dismissed',
        improvementId: id,
        createdAt: new Date().toISOString(),
      })
      await reload()
    } catch (err) {
      setDismissed((current) => current.filter((item) => item !== id))
      setError({ id, message: `忽略失败：${err?.message || '请稍后重试'}` })
    } finally {
      decidingRef.current.delete(id)
      setBusyId('')
    }
  }, [logRun, reload])

  if (signals?.error) {
    return (
      <section className={`signal-panel is-error${className ? ` ${className}` : ''}`} role="status">
        <div className="signal-empty">
          <ShieldCheck size={14} />
          <span>主动发现加载失败：{signals.error}</span>
          <button type="button" onClick={reload}>重试</button>
        </div>
      </section>
    )
  }

  if (!list.length && !improvements.length) {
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
    <section className={`signal-panel${improvements.length ? ' has-improvements' : ''}${className ? ` ${className}` : ''}`} aria-label="主动发现">
      <header className="signal-head">
        <span className="ui-mono signal-eyebrow">PROACTIVE · 主动发现</span>
        <span className="ui-mono signal-count">{list.length + improvements.length} 件值得现在做</span>
        <button type="button" className="signal-reload" onClick={reload}>重算</button>
      </header>
      {list.length > 0 && (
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
      )}
      {improvements.length > 0 && (
        <div className="signal-improvements" aria-label="自我改进建议">
          <div className="signal-improvement-head">
            <span><Sparkles size={13} /> SELF-IMPROVEMENT · 自我改进</span>
            <small>真实记录 → 证据提案 → 人工确认 → 经验复用</small>
          </div>
          {improvements.map((proposal) => (
            <article key={proposal.id} className="signal-improvement">
              <div className="signal-improvement-title">
                <span className="signal-icon"><Sparkles size={13} /></span>
                <div>
                  <b>{proposal.title}</b>
                  <p>{proposal.reason}</p>
                </div>
              </div>
              <details className="signal-evidence">
                <summary>{proposal.evidence.length} 条证据 · 查看依据</summary>
                <ul>
                  {proposal.evidence.map((item, index) => <li key={`${item.type}-${item.runId || item.conceptId || index}`}>{evidenceLabel(item)}</li>)}
                </ul>
              </details>
              <div className="signal-experience-preview">
                <span className="ui-mono">建议经验卡</span>
                <p>{proposal.experience.solution}</p>
                <small>适用边界：{proposal.experience.boundary}</small>
              </div>
              {error?.id === proposal.id && <p className="signal-improvement-error" role="alert">{error.message}</p>}
              <div className="signal-improvement-actions">
                <button
                  type="button"
                  className="signal-cta"
                  disabled={busyId === proposal.id}
                  onClick={() => approve(proposal)}
                >
                  <Check size={12} /> {busyId === proposal.id ? '沉淀中…' : '批准并沉淀'}
                </button>
                <button type="button" className="signal-dismiss" disabled={busyId === proposal.id} onClick={() => dismiss(proposal.id)}>
                  <X size={12} /> 暂不采纳
                </button>
                <small>人工确认后才会写入经验卡</small>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
