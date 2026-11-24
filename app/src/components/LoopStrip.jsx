import React, { useMemo } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { useApp } from '../lib/app-context.jsx'
import { isDue } from '../lib/srs.js'

import '../styles/loop-strip.css'

const FLOW = [
  { key: 'chat', label: '提问与精读', hint: '诊断卡点，读透材料', view: 'chat' },
  { key: 'vault', label: '沉淀为笔记', hint: '证据留在自己的库', view: 'vault' },
  { key: 'cards', label: '变成闪卡', hint: '间隔复习调度', view: 'cards' },
  { key: 'plan', label: '进入计划', hint: '专注、待办与课程', view: 'plan' },
  { key: 'receipt', label: '留下回执', hint: '整条链可导出审计', view: 'receipt' },
]

export default function LoopStrip({ current = 'chat', onNavigate, className = '' }) {
  const app = useApp() || {}
  const notes = app.notes || []
  const conversations = app.conversations || []
  const cardItems = app.cards?.items || []
  const plan = app.plan || {}
  const runs = app.runs || []

  const stats = useMemo(() => {
    const due = cardItems.filter((card) => isDue(card)).length
    const openTodos = (plan.todos || []).filter((t) => !t.done).length
    const openAssignments = (plan.assignments || []).filter((a) => a.status !== 'done').length
    return {
      chat: conversations.length ? `${conversations.length} 段对话` : '从一次提问开始',
      vault: notes.length ? `${notes.length} 篇笔记` : '还没有笔记',
      cards: cardItems.length ? (due ? `${due} 张到期` : '今日已清') : '还没有闪卡',
      plan: openTodos + openAssignments ? `${openTodos + openAssignments} 项待办` : '计划是空的',
      receipt: runs.length ? `${runs.length} 次可回看` : '还没有回执',
    }
  }, [cardItems, conversations.length, notes.length, plan.assignments, plan.todos, runs.length])

  const filled = useMemo(() => {
    const flags = [
      conversations.length > 0,
      notes.length > 0,
      cardItems.length > 0,
      (plan.todos || []).length > 0 || (plan.assignments || []).length > 0,
      runs.length > 0,
    ]
    return flags.filter(Boolean).length
  }, [cardItems.length, conversations.length, notes.length, plan.assignments, plan.todos, runs.length])

  const next = useMemo(() => {
    const server = app.signals?.next
    if (server?.action?.view) {
      return { text: server.title, view: server.action.view, payload: server.action.payload || undefined }
    }
    const due = cardItems.filter((card) => isDue(card)).length
    if (due > 0) return { text: `先清 ${due} 张到期闪卡`, view: 'cards', payload: { review: true } }
    const openTodos = (plan.todos || []).filter((t) => !t.done).length
    if (openTodos > 0) return { text: `完成 ${openTodos} 条待办`, view: 'plan' }
    if (!notes.length) return { text: '把这次对话沉淀成笔记', view: 'chat' }
    if (!runs.length) return { text: '导出第一份学习回执', view: 'receipt' }
    return { text: '继续上一段对话', view: 'chat' }
  }, [app.signals, cardItems, notes.length, plan.todos, runs.length])

  return (
    <section className={`loop-strip${className ? ` ${className}` : ''}`} aria-label="学习闭环">
      <header className="loop-head">
        <span className="loop-orb" aria-hidden="true" />
        <span className="loop-eyebrow">LEARNING LOOP · 学习闭环</span>
        <span className="loop-count ui-mono">{filled}/5 已打通</span>
        <button type="button" className="loop-next" onClick={() => onNavigate?.(next.view, next.payload)}>
          <Sparkles size={12} />
          <span>{next.text}</span>
          <ArrowRight size={12} />
        </button>
      </header>
      <ol className="loop-rail">
        {FLOW.map((step, index) => (
          <li
            key={step.key}
            className="loop-step"
            data-current={current === step.key ? '' : undefined}
            data-done={index < filled ? '' : undefined}
          >
            <button type="button" onClick={() => onNavigate?.(step.view)} title={step.hint}>
              <span className="loop-idx ui-mono">{String(index + 1).padStart(2, '0')}</span>
              <span className="loop-label">{step.label}</span>
              <span className="loop-stat ui-mono">{stats[step.key]}</span>
            </button>
            {index < FLOW.length - 1 ? <span className="loop-link" aria-hidden="true" /> : null}
          </li>
        ))}
      </ol>
    </section>
  )
}