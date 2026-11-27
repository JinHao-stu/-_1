import React from 'react'
import './ai.css'

/**
 * 输入框下方的上下文 chips：当前页面 / 笔记数 / 待复习 / 附件 / 引用。
 * 只展示真实计数；长文本省略，不挤占发送按钮。
 */
export default function ContextChips({ items = [], hint = '', className = '' }) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item && item.label)
  if (!list.length && !hint) return null
  return (
    <div className={`ai-context-row ${className}`.trim()} aria-label="本轮上下文">
      {list.map((item) => {
        const Tag = item.onClick ? 'button' : 'span'
        const Icon = item.icon
        return (
          <Tag
            key={item.id || `${item.label}:${item.value}`}
            type={item.onClick ? 'button' : undefined}
            className={`ai-context-chip${item.onClick ? ' is-action' : ''}${item.tone ? ` is-${item.tone}` : ''}`}
            title={item.title || `${item.label}${item.value ? ` · ${item.value}` : ''}`}
            onClick={item.onClick}
          >
            {Icon ? <Icon size={10} aria-hidden="true" /> : null}
            <span>{item.label}</span>
            {item.value ? <b>{item.value}</b> : null}
          </Tag>
        )
      })}
      {hint ? <span className="ai-context-hint">{hint}</span> : null}
    </div>
  )
}