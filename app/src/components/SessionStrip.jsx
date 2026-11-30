/**
 * 全站会话条：只显示“当前这一轮在学什么、走到哪、下一步”，不是导航项。
 * 固定在窗口底部中间，只在离开对话页时出现；点下一步会带着 prompt 回到对话。
 */
import React from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, X } from 'lucide-react'
import { useSession } from '../lib/session-context.jsx'
import { STAGE_LABEL } from '../lib/session-spine.js'
import './session-strip.css'

export default function SessionStrip({ view, onNavigate }) {
  const { session, next, finish } = useSession()
  if (!session || session.endedAt || view === 'chat') return null
  const step = STAGE_LABEL[session.stage] || session.stage
  const artifacts = session.artifacts.length
  const goNext = () => {
    if (!next) return
    if (next.view === 'chat') onNavigate?.('chat', next.prompt ? { prompt: next.prompt } : {})
    else onNavigate?.(next.view, next.payload || {})
  }

  return createPortal(
    <div className="session-strip" role="status" aria-live="polite">
      <button type="button" className="session-strip-main" onClick={() => onNavigate?.('chat', {})} title="回到这一轮对话">
        <span className="session-strip-dot" aria-hidden="true" />
        <span className="session-strip-title">{session.conceptName || session.title || '当前会话'}</span>
        <span className="session-strip-stage">{step}</span>
        {artifacts ? <span className="session-strip-count">{artifacts} 个产物</span> : null}
      </button>
      {next ? (
        <button type="button" className="session-strip-next" onClick={goNext} title={next.prompt || next.label}>
          下一步：{next.label}
          <ArrowRight size={11} />
        </button>
      ) : null}
      <button type="button" className="session-strip-close" onClick={() => finish()} aria-label="结束这一轮会话" title="结束这一轮">
        <X size={11} />
      </button>
    </div>,
    document.body,
  )
}