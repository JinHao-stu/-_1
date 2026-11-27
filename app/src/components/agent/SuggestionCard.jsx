import React from 'react'
import { Lightbulb, Sparkles, Users } from 'lucide-react'
import { Btn, Spinner } from '../ui/ui.jsx'

const ACTION_ICONS = {
  start_quiz: Sparkles,
  start_mindmap: Lightbulb,
  start_lesson: Lightbulb,
  escalate_team: Users,
}

// 模型主动建议：只渲染成一张卡，用户点「开始」才执行；「稍后」只关闭这张卡。
export default function SuggestionCard({ suggestion, onStart, onLater, busy = false }) {
  if (!suggestion?.action) return null
  const Icon = ACTION_ICONS[suggestion.action] || Lightbulb
  const isTeam = suggestion.action === 'escalate_team'
  return (
    <div className="agent-suggestion" role="group" aria-label="主动建议">
      <div className="agent-suggestion-head">
        <Icon size={14} />
        <b>{suggestion.label || (isTeam ? '交给专家团' : '建议下一步')}</b>
      </div>
      {suggestion.reason ? <p className="agent-suggestion-reason">{suggestion.reason}</p> : null}
      <div className="agent-suggestion-actions">
        <Btn size="sm" variant="primary" onClick={() => onStart?.(suggestion)} disabled={busy}>
          {busy ? <Spinner size={12} /> : null}
          {isTeam ? '拉专家团' : '开始'}
        </Btn>
        <Btn size="sm" variant="subtle" onClick={() => onLater?.(suggestion)} disabled={busy}>
          {isTeam ? '留在对话' : '稍后'}
        </Btn>
      </div>
      <div className="agent-suggestion-note">不会自动开始，也不会锁屏；你随时可以退出。</div>
    </div>
  )
}