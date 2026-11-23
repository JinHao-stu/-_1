import React, { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Download, Link2, MessageSquare, ReceiptText, RotateCcw } from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import { Btn, EmptyState, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import TearTicket from '../../components/bits/micro/TearTicket.jsx'
import LoopStrip from '../../components/LoopStrip.jsx'
import { useToast } from '../shared.js'
import '../../styles/receipt-ticket.css'

const MODE_LABEL = { teach: '讲给我', guide: '带我做', execute: '帮我做', cocreate: '一起创', diagnose: '卡点诊断' }

function fmtDate(iso) {
  const d = new Date(iso)
  return {
    date: d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }),
    time: d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
  }
}

function stepSummary(run) {
  const steps = run.steps || []
  const parts = []
  const ctx = steps.find((s) => s.type === 'context')
  if (ctx) parts.push(`检索笔记 ${ctx.notes?.length || 0} 篇 · 引用记忆 ${ctx.memory || 0} 条`)
  const prov = steps.find((s) => s.type === 'provider')
  if (prov) parts.push(`调用 ${prov.model}（${prov.provider}）`)
  const stream = steps.find((s) => s.type === 'stream')
  if (stream) parts.push(`流式生成 ${stream.chars} 字`)
  const cards = steps.find((s) => s.type === 'cards')
  if (cards) parts.push(`生成 ${cards.count} 张结构化卡片`)
  const err = steps.find((s) => s.type === 'error')
  if (err) parts.push(`错误：${err.message}`)
  return parts
}

export default function ReceiptView({ onNavigate }) {
  const { runs } = useApp()
  const [open, setOpen] = useState({})
  const [torn, setTorn] = useState(false)
  const [toast, showToast] = useToast()

  const stats = useMemo(() => {
    const list = runs || []
    const cards = list.reduce((n, r) => n + (r.cards || 0), 0)
    const links = list.reduce((n, r) => n + (r.links || 0), 0)
    const steps = list.reduce((n, r) => n + (r.steps?.length || 0), 0)
    const ok = list.filter((r) => r.status === 'succeeded').length
    return { sessions: list.length, cards, links, steps, ok }
  }, [runs])

  const exportMarkdown = () => {
    const lines = [
      '# COISLE 学习回执',
      '',
      `导出时间：${new Date().toLocaleString('zh-CN')}`,
      `会话数：${stats.sessions} · 结构化卡片：${stats.cards} · 链接：${stats.links}`,
      '',
      '---',
      '',
    ]
    for (const run of runs) {
      lines.push(`## ${run.title || run.question || '未命名会话'}`)
      lines.push(`- 时间：${new Date(run.createdAt || run.startedAt).toLocaleString('zh-CN')}`)
      lines.push(`- 状态：${run.status} · 模式：${run.mode || '—'} · 模型：${run.model || '—'}`)
      lines.push('')
      lines.push(`**我问了什么**：${run.question || '—'}`)
      lines.push('')
      lines.push('**AI 做了什么**：')
      for (const s of stepSummary(run)) lines.push(`- ${s}`)
      lines.push('')
      lines.push(`**我自己完成了什么**：发起提问；选择「${run.mode || '默认'}」模式。`)
      lines.push('')
      lines.push('---')
      lines.push('')
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `coisle-receipt-${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    URL.revokeObjectURL(url)
    showToast('回执已导出为 Markdown', 'success')
  }

  return (
    <div className="receipt-view">
      <LoopStrip current="receipt" onNavigate={onNavigate} className="loop-compact" />
      <div className="receipt-inner">
        <aside className="receipt-side">
          <TearTicket
            width={430}
            height={214}
            stubSize={126}
            radius={18}
            holes={10}
            holeSize={6}
            rotate={2.5}
            tiltMax={6}
            background="var(--card-glass, rgba(255, 255, 255, 0.72))"
            stubBackground="color-mix(in srgb, var(--accent) 14%, var(--bg-glass))"
            color="var(--ink-0)"
            borderColor="var(--line)"
            className="receipt-ticket"
            torn={torn}
            onTear={() => { setTorn(true); exportMarkdown() }}
            disabled={!runs.length}
            ariaLabel="撕下票根并导出学习回执"
            stub={(
              <div className="receipt-ticket-stub">
                <ReceiptText size={20} />
                <b>撕下导出</b>
                <span className="ui-mono">{stats.sessions} 次会话</span>
                <Download size={12} />
              </div>
            )}
          >
            <div className="receipt-ticket-body">
              <div className="ui-mono" style={{ color: 'var(--accent)', letterSpacing: '0.18em' }}>LEARNING RECEIPT</div>
              <div className="serif-display receipt-ticket-title">学习回执</div>
              <p className="ui-muted">每一次提问、检索、生成与失败，都有据可查。</p>
              <div className="receipt-ticket-stats">
                {[
                  { label: '会话', value: stats.sessions },
                  { label: 'AI 动作', value: stats.steps },
                  { label: '卡片', value: stats.cards },
                  { label: '链接', value: stats.links },
                ].map((s) => (
                  <div key={s.label}>
                    <b>{s.value}</b>
                    <span>{s.label}</span>
                  </div>
                ))}
              </div>
              <div className="ui-mono receipt-ticket-hint">拖动右侧票根 · 松手撕下即导出 Markdown</div>
            </div>
          </TearTicket>

          <div className="ui-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('chat')} icon={<MessageSquare size={12} />}>回到对话</Btn>
            <Btn size="sm" variant="ghost" onClick={exportMarkdown} disabled={!runs.length} icon={<Download size={12} />}>直接导出</Btn>
            {torn && <Btn size="sm" variant="ghost" onClick={() => setTorn(false)} icon={<RotateCcw size={12} />}>复原票根</Btn>}
          </div>

          <div className="glass" style={{ borderRadius: 'var(--r-card)', padding: 16 }}>
            <div className="ui-section-label">核验口径</div>
            <div className="ui-muted" style={{ lineHeight: 1.8 }}>
              链接核验目前只到 L1（可达性）。LLM 生成的定量结论没有自动重算，因此本页不会把任何回答标成「已验证」。你可以在回答下方点击「核验链接」自行检查。
            </div>
          </div>
        </aside>

        <main className="receipt-main">
          <div className="ui-section-label">
            <span>时间轴 · 共 {runs.length} 次</span>
            <span className="ui-mono">数据源 /api/runs</span>
          </div>

          {!runs.length ? (
            <div className="glass" style={{ borderRadius: 'var(--r-card)' }}>
              <EmptyState
                icon={<ReceiptText size={22} />}
                title="还没有可展示的回执"
                desc="在对话里问一个问题后，这里会自动生成一条可追溯的记录。失败的调用也会如实保留。"
                actions={<Btn variant="primary" onClick={() => onNavigate?.('chat')}>去提问</Btn>}
              />
            </div>
          ) : runs.map((run, i) => {
            const { date, time } = fmtDate(run.createdAt || run.startedAt)
            const isOpen = open[run.id] ?? i === 0
            const statusTone = run.status === 'succeeded' ? 'mastered' : run.status === 'failed' ? 'warn' : 'outline'
            const summary = stepSummary(run)
            return (
              <motion.div
                key={run.id}
                className="receipt-run"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i * 0.03, 0.2) }}
              >
                <button type="button" className="receipt-run-head" style={{ width: '100%', border: 'none', background: 'none', textAlign: 'left' }} onClick={() => setOpen((o) => ({ ...o, [run.id]: !isOpen }))}>
                  <span className="receipt-date">{date} · {time}</span>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-0)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {run.title || run.question || '未命名会话'}
                  </span>
                  <Tag tone={statusTone}>{run.status === 'succeeded' ? '完成' : run.status === 'failed' ? '失败' : run.status === 'stopped' ? '已停止' : run.status}</Tag>
                  {run.links > 0 && <Tag tone={run.evidence?.checked ? 'mastered' : 'outline'}><Link2 size={10} /> 核验 {run.evidence?.checked || 0}/{run.links}</Tag>}
                  <span className="ui-mono">{run.durationMs ? `${(run.durationMs / 1000).toFixed(1)}s` : ''}</span>
                </button>
                {isOpen && (
                  <div className="receipt-run-body">
                    <div className="receipt-col" style={{ borderTopColor: 'var(--accent)' }}>
                      <div className="receipt-col-title" style={{ color: 'var(--accent)' }}>我问了什么</div>
                      <div className="receipt-col-body">{run.question || '—'}</div>
                    </div>
                    <div className="receipt-col" style={{ borderTopColor: 'var(--ink-3)' }}>
                      <div className="receipt-col-title" style={{ color: 'var(--ink-2)' }}>AI 做了什么</div>
                      <div className="receipt-col-body">
                        {summary.length ? summary.map((s, idx) => <div key={idx}>· {s}</div>) : '· 无工具调用记录'}
                      </div>
                    </div>
                    <div className="receipt-col" style={{ borderTopColor: 'var(--accent-2)' }}>
                      <div className="receipt-col-title" style={{ color: 'var(--sem-mastered)' }}>我自己完成了什么</div>
                      <div className="receipt-col-body">
                        发起提问 · 选择「{MODE_LABEL[run.mode] || run.mode || '默认'}」模式{run.status === 'stopped' ? ' · 中途停止生成' : ''}。
                        {run.status === 'failed' && '（本次调用失败，可重试。）'}
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )
          })}
        </main>
      </div>
      <SwipeToast toast={toast} />
    </div>
  )
}