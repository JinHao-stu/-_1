import React from 'react'
import { Check, GitBranch, Link2 } from 'lucide-react'
import { Tag } from '../ui/ui.jsx'

// 回答后的知识连接：只给 chips，用户点「建立双链」才写入新笔记。
export default function KnowledgeChips({ connections, linked = [], onOpen, onLink }) {
  const list = Array.isArray(connections) ? connections.slice(0, 3) : []
  if (!list.length) return null
  return (
    <section className="agent-connections" aria-label="相关知识连接">
      <div className="agent-connections-head">
        <span className="ui-row" style={{ gap: 6 }}><GitBranch size={13} /><b>可能连得上的概念</b></span>
        <Tag tone="outline">点一下才写入</Tag>
      </div>
      <div className="agent-connections-list">
        {list.map((item) => {
          const done = linked.includes(item.path)
          return (
            <div key={item.path} className="agent-connection">
              <div className="agent-connection-copy">
                <b>[[{item.title}]]</b>
                <span>{item.reason || item.excerpt || '与当前主题相近的本地笔记'}</span>
              </div>
              <div className="agent-connection-actions">
                <button type="button" className="agent-chip-btn" onClick={() => onOpen?.(item)}>
                  <Link2 size={11} /> 看看这条线
                </button>
                <button type="button" className="agent-chip-btn" onClick={() => onLink?.(item)} disabled={done}>
                  {done ? <Check size={11} /> : <GitBranch size={11} />} {done ? '已建立' : '建立双链'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}