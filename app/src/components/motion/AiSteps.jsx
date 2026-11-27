import React, { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Circle, Loader2, X } from 'lucide-react'
import { usePrefersReducedMotion } from './spring.js'
import './AiSteps.css'

function formatSeconds(value) {
  const seconds = Math.max(0, Number(value) || 0)
  if (!Number.isFinite(seconds)) return ''
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  return `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s`
}

/** 运行中步骤的实时耗时（每 250ms 更新，只在挂载时开一个 interval）。 */
function LiveDuration({ startedAt }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!startedAt) return undefined
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [startedAt])
  if (!startedAt) return null
  return <span className="ai-steps-duration">{formatSeconds((now - startedAt) / 1000)}</span>
}

function StepStatus({ status }) {
  if (status === 'done') return <span className="ai-steps-status is-done"><Check size={12} strokeWidth={2.4} /></span>
  if (status === 'error') return <span className="ai-steps-status is-error"><X size={12} strokeWidth={2.4} /></span>
  if (status === 'running') return <span className="ai-steps-status is-running"><Loader2 size={12} /></span>
  return <span className="ai-steps-status is-pending"><Circle size={8} fill="currentColor" /></span>
}

/**
 * AiSteps — Kokonut 风格的 AI 步骤列表。
 *
 * 用法：
 *   <AiSteps steps={[
 *     { id: 'read', label: '读取上下文', status: 'done', duration: 0.8 },
 *     { id: 'think', label: '推理', status: 'running', startedAt: Date.now(), logs: ['检索 3 条笔记', '比对你上次的卡点'] },
 *   ]} />
 *
 * status: pending | running | done | error
 * duration 单位：秒；运行中可传 startedAt（毫秒时间戳）显示实时耗时。
 * 全部完成后自动折叠为「Worked for Xs」，可点击展开。
 */
export default function AiSteps({
  steps = [],
  title = '思考过程',
  elapsed,
  defaultCollapsed = true,
  className = '',
}) {
  const reduce = usePrefersReducedMotion()
  const [collapsed, setCollapsed] = useState(false)
  const wasDoneRef = useRef(false)

  const allDone = steps.length > 0 && steps.every((step) => step.status === 'done' || step.status === 'error')
  const total = Number.isFinite(elapsed)
    ? elapsed
    : steps.reduce((sum, step) => sum + (Number(step.duration) || 0), 0)

  useEffect(() => {
    if (!allDone || !defaultCollapsed) {
      if (!allDone) {
        wasDoneRef.current = false
        // 新一轮运行开始：把上一次的折叠重新展开，否则用户会看不到新步骤。
        setCollapsed(false)
      }
      return
    }
    if (!wasDoneRef.current) {
      wasDoneRef.current = true
      setCollapsed(true)
    }
  }, [allDone, defaultCollapsed])

  if (!steps.length) return null

  const running = steps.filter((step) => step.status === 'running')
  const runningLogs = running.flatMap((step) => (step.logs || []).slice(-3))

  const summary = (
    <button
      type="button"
      className={`ai-steps-summary${collapsed ? ' is-collapsed' : ''}`}
      onClick={() => setCollapsed((value) => !value)}
      aria-expanded={!collapsed}
      aria-label={collapsed ? `展开思考过程，共 ${steps.length} 步` : '收起思考过程'}
    >
      <span className="ai-steps-summary-mark" aria-hidden="true"><Check size={12} strokeWidth={2.5} /></span>
      <span className="ai-steps-summary-text">
        Worked for {formatSeconds(total)}
        <span className="ai-steps-summary-sub">{steps.length} 步 · 点击{!collapsed ? '收起' : '展开'}</span>
      </span>
      <ChevronDown size={14} className="ai-steps-chevron" aria-hidden="true" />
    </button>
  )

  return (
    <div className={`ai-steps${collapsed ? ' is-collapsed' : ''}${reduce ? ' is-reduced' : ''} ${className}`.trim()} data-done={allDone ? 'true' : 'false'}>
      <div className="ai-steps-head">
        <span className="ai-steps-title">{title}</span>
        {running.length ? <span className="ai-steps-live" aria-hidden="true" /> : null}
        {allDone ? summary : null}
      </div>

      <div className="ai-steps-body-wrap">
        <div className="ai-steps-body">
          <ol className="ai-steps-list" role="list" aria-label={title}>
            {steps.map((step, index) => {
              const status = step.status || 'pending'
              const logs = status === 'running' ? (step.logs || []).slice(-3) : []
              return (
                <li key={step.id || step.label || index} className={`ai-steps-item is-${status}`}>
                  <StepStatus status={status} />
                  <div className="ai-steps-main">
                    <div className="ai-steps-row">
                      <span className="ai-steps-label">{step.label}</span>
                      {Number.isFinite(step.duration) ? (
                        <span className="ai-steps-duration">{formatSeconds(step.duration)}</span>
                      ) : status === 'running' ? (
                        <LiveDuration startedAt={step.startedAt} />
                      ) : null}
                    </div>
                    {logs.length ? (
                      <div className="ai-steps-logs" aria-live="polite" aria-atomic="false">
                        {logs.map((line, logIndex) => (
                          <span className="ai-steps-log" key={`${logIndex}-${line}`}>
                            <span className="ai-steps-log-dot" aria-hidden="true" />
                            {line}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
      </div>

      {runningLogs.length ? (
        <span className="motion-sr-only" aria-live="polite">{running[running.length - 1]?.logs?.slice(-1)[0] || ''}</span>
      ) : null}
    </div>
  )
}