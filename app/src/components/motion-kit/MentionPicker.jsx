import React from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { MessageSquare, Sparkles, Users, Wrench } from 'lucide-react'
import './kit.css'

const KIND_ICON = {
  conversation: MessageSquare,
  member: Users,
  team: Users,
  skill: Sparkles,
  plugin: Wrench,
  command: Wrench,
  mcp: Wrench,
}

/**
 * MentionPicker · 移植自 designbookmark mention-picker
 * 每行有自己的 y / opacity 弹簧（原设置 260/24 与 420/32），过滤时未命中的行
 * 折叠、剩余行补位；高亮用 layoutId 在行间弹簧滑动。
 * 同时复用于输入框的 @ 引用与 / 命令面板。
 */
export default function MentionPicker({
  open = false,
  items = [],
  activeIndex = 0,
  onHover,
  onSelect,
  head = '引用专家或对话',
  empty = '没有匹配项',
  kindLabel,
  className = '',
}) {
  const reduce = useReducedMotion()
  if (!open) return null
  return (
    <motion.div
      className={`mk-root mk-mention ${className}`.trim()}
      initial={reduce ? false : { opacity: 0, y: 8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      role="listbox"
      aria-label={head}
    >
      <div className="mk-mention-head">
        <span>{head}</span>
        <span>↑↓ 选择 · Enter 插入</span>
      </div>
      <div className="mk-mention-list">
        {items.length ? items.map((item, index) => {
          const Icon = item.icon || KIND_ICON[item.kind] || Sparkles
          const active = index === activeIndex
          return (
            <motion.button
              key={`${item.kind || 'item'}:${item.id || item.token || item.label}`}
              layout
              type="button"
              role="option"
              aria-selected={active}
              className={`mk-mention-row mk-btn${active ? ' is-active' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => onHover?.(index)}
              onClick={() => onSelect?.(item, index)}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ type: 'spring', stiffness: 300, damping: 26 }}
            >
              {active ? (
                <motion.span layoutId="mk-mention-hl" className="mk-mention-hl" transition={{ type: 'spring', stiffness: 620, damping: 36 }} />
              ) : null}
              <span className="mk-mention-ico" aria-hidden="true"><Icon size={14} /></span>
              <span className="mk-mention-copy">
                <b>{item.label || item.name}</b>
                <em>{item.hint || item.sub || (item.kind === 'conversation' ? '对话上下文' : item.kind === 'member' ? `${item.teamName || '专家团'} · 成员` : item.kind === 'skill' ? '技能说明会注入本轮' : item.kind === 'plugin' ? '插件说明会注入本轮' : '专家团')}</em>
              </span>
              <span className="mk-mention-kind">{kindLabel ? kindLabel(item) : item.kind === 'conversation' ? '@对话' : item.kind === 'skill' ? '/技能' : item.kind === 'plugin' ? '/插件' : item.kind === 'command' ? '/命令' : '@专家'}</span>
            </motion.button>
          )
        }) : <div className="mk-mention-empty">{empty}</div>}
      </div>
    </motion.div>
  )
}