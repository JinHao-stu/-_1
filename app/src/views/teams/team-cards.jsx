import React, { useState } from 'react'
import {
  AtSign, Bot, ChevronDown, ChevronUp, Download, FilePlus2, Layers3, Pencil, Play, StickyNote, Trash2,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { exportDoc, exportMarkdown, exportPdf } from '../../lib/exporters.js'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'
import { relativeTime } from './team-board.js'
import './teams.css'

const STATUS_META = {
  done: { label: '完成', tone: 'is-done' },
  partial: { label: '部分完成', tone: 'is-partial' },
  error: { label: '失败', tone: 'is-error' },
}

function ClampBlock({ text, limit = 760 }) {
  const [open, setOpen] = useState(false)
  const value = String(text || '')
  if (!value.trim()) return <div className="tg-output-empty">（空产出）</div>
  const long = value.length > limit
  return (
    <div className="tg-md-wrap">
      <div className={`tg-md${long && !open ? ' is-clamped' : ''}`}>
        <Markdown text={value} />
      </div>
      {long ? (
        <button type="button" className="tg-expand" onClick={() => setOpen((next) => !next)} aria-expanded={open}>
          {open ? '收起' : `展开全文 · ${value.length} 字`}
        </button>
      ) : null}
    </div>
  )
}

export function TeamCard({ team, onRun, onChat, onEdit, onDelete, busy, chatCount, unread = 0 }) {
  const lead = team.members.find((m) => m.id === team.leadAgentId) || team.members[0]
  const visible = team.members.slice(0, 3)
  const rest = Math.max(0, team.members.length - visible.length)
  return (
    <article className={`tg-team-card${busy ? ' is-busy' : ''}`}>
      <div className="tg-team-card-top">
        <BloubAvatar size={38} state={busy ? 'working' : 'idle'} label={team.name} />
        <div className="tg-team-id">
          <h3 title={team.name}>{team.name}</h3>
          <div className="tg-team-meta">
            {team.preset ? 'PRESET' : 'CUSTOM'} · {team.members.length} EXPERTS
            {chatCount ? ` · ${chatCount} MSG` : ''}
          </div>
        </div>
        <div className="tg-team-card-actions">
          <IconBtn label="编辑团队" onClick={() => onEdit(team)}><Pencil size={12} /></IconBtn>
          <IconBtn label="删除团队" onClick={() => onDelete(team)}><Trash2 size={12} /></IconBtn>
        </div>
      </div>

      <p className="tg-team-goal" title={team.goal || ''}>
        {team.goal || '还没有写团队目标 — 编辑团队时写一句，所有成员每轮都会读到。'}
      </p>

      <div className="tg-roster">
        {visible.map((member) => (
          <div key={member.id} className="tg-roster-row">
            <AgentAvatar name={member.name} role={member.role} size={18} />
            <b title={member.name}>{member.name}</b>
            <small title={member.role}>
              {member.id === lead?.id ? <span className="tg-lead">主</span> : null} {member.role}
            </small>
          </div>
        ))}
        {rest ? <div className="tg-roster-more">+{rest} 位专家</div> : null}
        {!team.members.length ? <div className="tg-roster-more">还没有成员，先编辑团队补上。</div> : null}
      </div>

      <div className="tg-team-foot">
        <span className="tg-mono">
          {unread ? <span className="tg-unread" title={`${unread} 条未读`}>{unread > 9 ? '9+' : unread}</span> : null}
          {' '}主 agent {lead?.name || '未指定'}
        </span>
        <div className="tg-team-ctas">
          <Btn size="sm" variant="ghost" onClick={() => onChat(team)} disabled={busy || !team.members.length} icon={<AtSign size={11} />}>
            群聊
          </Btn>
          <Btn size="sm" variant="primary" onClick={() => onRun(team)} disabled={busy || !team.members.length} icon={busy ? <Spinner size={11} /> : <Play size={11} />}>
            {busy ? '组队中…' : '拉群协作'}
          </Btn>
        </div>
      </div>
      {busy ? <div className="tg-busy-line"><Spinner size={10} /> 所有成员并行产出，主 agent 合并中…</div> : null}
    </article>
  )
}

export function RunCard({ run, onNavigate }) {
  const [open, setOpen] = useState(false)
  const outputs = Array.isArray(run.agentOutputs) ? run.agentOutputs : []
  const ok = outputs.filter((output) => output.output && !output.error).length
  const failed = outputs.filter((output) => output.error).length
  const empty = outputs.filter((output) => !output.output && !output.error).length
  const status = STATUS_META[run.status] || STATUS_META.done
  const markdown = [
    `任务：${run.task || ''}`, '', '## 合并结论', '', run.synthesis || '（没有合并结果）', '',
    ...outputs.flatMap((output) => [
      `### ${output.name || '专家'}${output.role ? ` · ${output.role}` : ''}`, '',
      output.error ? `调用失败：${output.error}` : output.output || '（本轮没有产出）', '',
    ]),
  ].join('\n')

  return (
    <article className={`tg-run ${status.tone}`}>
      <div className="tg-run-head">
        <div className="tg-run-head-main">
          <div className="tg-run-meta">
            <b>{run.teamName || '专家团'}</b>
            <span>·</span>
            <span>{relativeTime(run.at) || '刚刚'}</span>
            {outputs.length ? <span>· {ok}/{outputs.length} 位有产出</span> : null}
            {failed ? <span>· {failed} 失败</span> : null}
            {empty ? <span>· {empty} 空产出</span> : null}
          </div>
          <div className="tg-run-task" title={run.task || ''}>{run.task || '（没有任务描述）'}</div>
        </div>
        <span className={`tg-run-status ${status.tone}`}>{status.label}</span>
      </div>

      {run.status === 'error' ? (
        <div className="tg-run-alert" role="alert">
          <Bot size={12} />
          <span>{run.synthesis || '所有专家调用都失败了。检查模型配置后重试。'}</span>
        </div>
      ) : (
        <div className="tg-run-synth">
          {String(run.synthesis || '').trim()
            ? <ClampBlock text={run.synthesis} limit={620} />
            : <div className="tg-output-empty">主 agent 没有返回合并结果，成员产出仍保留在下方。</div>}
        </div>
      )}

      <OutputActions title={`${run.teamName || '专家团'}：${run.task || '协作结果'}`} markdown={markdown} onNavigate={onNavigate} />

      {outputs.length ? (
        <>
          <button type="button" className="tg-run-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
            {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            成员产出 · {outputs.length} 份
            <small>{ok} 有产出 · {empty} 空 · {failed} 失败</small>
          </button>
          {open ? (
            <div className="tg-run-outputs">
              {outputs.map((output, index) => {
                const state = output.error ? 'fail' : output.output ? 'ok' : 'empty'
                return (
                  <div key={`${output.name || 'member'}_${index}`} className="tg-output">
                    <div className="tg-output-head">
                      <Bot size={11} />
                      <b>{output.name || `专家 ${index + 1}`}</b>
                      <span>{output.role || ''}</span>
                      <em className={`is-${state}`}>{state === 'ok' ? '有产出' : state === 'fail' ? '失败' : '空产出'}</em>
                    </div>
                    <div className="tg-output-body">
                      {output.error
                        ? <div className="tg-output-error" role="alert">{output.error}</div>
                        : <ClampBlock text={output.output} limit={900} />}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}
        </>
      ) : (
        <div className="tg-board-note">这一轮没有记录到成员产出。可能是旧数据，或所有成员都返回了空内容。</div>
      )}
    </article>
  )
}

export function memberTone(name) {
  const s = String(name || '')
  let h = 0
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0
  return `mc-${Math.abs(h) % 5}`
}

export function OutputActions({ title, markdown, onNavigate, onSaved }) {
  const { createNote, addCards } = useApp()
  const [busy, setBusy] = useState('')
  const { toast, showToast } = useToast()
  const saveNote = async () => {
    setBusy('note')
    try {
      await createNote({ title, folder: '专家团', content: markdown })
      onSaved?.()
      showToast('已保存到知识库', 'success')
    } catch (err) { showToast(err.message || '保存笔记失败', 'warn') }
    finally { setBusy('') }
  }
  const saveCards = async () => {
    setBusy('cards')
    try {
      await addCards([{ front: title, back: markdown.slice(0, 5000), source: '专家团' }], 'team')
      onSaved?.()
      showToast('已生成复习闪卡', 'success')
    } catch (err) { showToast(err.message || '保存闪卡失败', 'warn') }
    finally { setBusy('') }
  }
  const deliver = async (action) => {
    setBusy('export')
    try { await action() } catch (err) { showToast(err.message || '导出失败', 'warn') }
    finally { setBusy('') }
  }
  return (
    <>
      <div className="team-output-actions">
        <Btn size="sm" variant="ghost" onClick={saveNote} disabled={Boolean(busy)} icon={<FilePlus2 size={11} />}>{busy === 'note' ? '保存中' : '存为笔记'}</Btn>
        <Btn size="sm" variant="ghost" onClick={saveCards} disabled={Boolean(busy)} icon={<Layers3 size={11} />}>{busy === 'cards' ? '生成中' : '生成闪卡'}</Btn>
        <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('canvas', { output: { title, body: markdown } })} icon={<StickyNote size={11} />}>加入画布</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportMarkdown({ title, markdown }))} icon={<Download size={11} />}>MD</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportDoc({ title, markdown }))}>DOCX</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportPdf({ title, markdown }))}>PDF</Btn>
      </div>
      <SwipeToast toast={toast} />
    </>
  )
}