/**
 * 页内回链：这一页里哪些东西来自当前会话。
 * 只在真的有产物时出现，避免每个页面都多一条常驻横幅。
 */
import React from 'react'
import { ArrowUpRight, Link2 } from 'lucide-react'
import { useSession } from '../lib/session-context.jsx'
import { ARTIFACT_LABEL } from '../lib/session-spine.js'

export default function SessionOrigin({ kinds, onNavigate, title = '来自本次会话' }) {
  const { session } = useSession()
  if (!session?.artifacts?.length) return null
  const wanted = Array.isArray(kinds) ? new Set(kinds) : null
  const items = session.artifacts.filter((item) => !wanted || wanted.has(item.kind))
  if (!items.length) return null
  return (
    <div className="session-origin">
      <span className="session-origin-label"><Link2 size={11} /> {title} · {session.conceptName || session.title}</span>
      <div className="session-origin-items">
        {items.slice(-4).map((item) => (
          <button
            key={`${item.kind}:${item.id}`}
            type="button"
            onClick={() => onNavigate?.(item.view, item.payload || {})}
            title={`打开${ARTIFACT_LABEL[item.kind] || ''}`}
          >
            {ARTIFACT_LABEL[item.kind] || item.kind} · {item.title}
          </button>
        ))}
      </div>
      <button type="button" className="session-origin-back" onClick={() => onNavigate?.('chat', {})}>
        回到对话 <ArrowUpRight size={11} />
      </button>
    </div>
  )
}