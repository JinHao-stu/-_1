import React from 'react'
import { ArrowRight, Lightbulb, Sparkles, Users, X } from 'lucide-react'
import './ai.css'

const ICONS = {
  start_quiz: Sparkles,
  start_mindmap: Lightbulb,
  start_lesson: Lightbulb,
  escalate_team: Users,
}

/**
 * 主动建议卡 · AI Elements 风格：细边、中性纸面、一个主行动 + 一个次行动。
 * 只有用户点「开始」才执行；「稍后」只关闭这张卡。
 */
export default function SuggestionCard({ suggestion, onStart, onLater, busy = false }) {
  if (!suggestion?.action) return null
  const Icon = ICONS[suggestion.action] || Lightbulb
  const isTeam = suggestion.action === 'escalate_team'
  return (
    <section className="ai-suggestion" aria-label="建议下一步">
      <div className="ai-suggestion-icon" aria-hidden="true"><Icon size={14} /></div>
      <div className="ai-suggestion-main">
        <div className="ai-suggestion-title">{suggestion.label || (isTeam ? '交给专家团' : '建议下一步')}</div>
        {suggestion.reason ? <p className="ai-suggestion-reason">{suggestion.reason}</p> : null}
        <div className="ai-suggestion-foot">
          <button type="button" className="ai-suggestion-primary" onClick={() => onStart?.(suggestion)} disabled={busy}>
            {busy ? '处理中…' : (isTeam ? '拉专家团' : '开始')}
            <ArrowRight size={12} />
          </button>
          <button type="button" className="ai-suggestion-later" onClick={() => onLater?.(suggestion)} disabled={busy}>
            {isTeam ? '留在对话' : '稍后'}
          </button>
          <span className="ai-suggestion-note">不会自动开始</span>
          <button type="button" className="ai-suggestion-close" onClick={() => onLater?.(suggestion)} aria-label="关闭建议" disabled={busy}>
            <X size={11} />
          </button>
        </div>
      </div>
    </section>
  )
}