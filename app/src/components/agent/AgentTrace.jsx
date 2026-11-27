import React from 'react'
import { Brain, Github, Globe2, Library, Search, Wrench } from 'lucide-react'
import { Tag } from '../ui/ui.jsx'

const TOOL_META = {
  search_knowledge: { icon: Search, label: '本地检索' },
  search_literature: { icon: Library, label: '文献检索' },
  web_search: { icon: Globe2, label: '联网搜索' },
  wiki: { icon: Globe2, label: '维基摘要' },
  web_read: { icon: Globe2, label: '读取网页' },
  github_search: { icon: Github, label: 'GitHub 技能' },
  mcp: { icon: Wrench, label: 'MCP 工具' },
}

// 全局 AI 的工具轨迹：让用户看到「查了什么、有没有查到」，而不是只给一段结论。
export default function AgentTrace({ toolCalls }) {
  const calls = Array.isArray(toolCalls) ? toolCalls.filter((call) => call?.tool) : []
  if (!calls.length) return null
  return (
    <div className="agent-trace" aria-label="工具轨迹">
      <span className="agent-trace-kicker"><Brain size={11} /> 工具轨迹</span>
      <div className="agent-trace-list">
        {calls.map((call, index) => {
          const meta = TOOL_META[call.tool] || { icon: Wrench, label: call.tool }
          const Icon = meta.icon
          return (
            <Tag key={`${call.tool}-${index}`} tone={call.hits > 0 ? 'info' : 'outline'} title={`${call.query || ''}${call.evidenceStatus ? ` · ${call.evidenceStatus}` : ''}`}>
              <Icon size={10} /> {meta.label}{call.hits ? ` · ${call.hits} 条` : ' · 无结果'}
            </Tag>
          )
        })}
      </div>
    </div>
  )
}