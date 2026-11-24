import React, { useState } from 'react'
import {
  AtSign, Bot, ChevronDown, ChevronUp, Download, FilePlus2, Layers3, Pencil, Play, StickyNote, Trash2,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import { Btn, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { exportDoc, exportMarkdown, exportPdf } from '../../lib/exporters.js'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'

export function TeamCard({ team, onRun, onChat, onEdit, onDelete, busy, chatCount, unread = 0 }) {
  const lead = team.members.find((m) => m.id === team.leadAgentId) || team.members[0]
  return (
    <article className="glass team-card">
      <div className="team-card-head">
        <BloubAvatar size={44} state={busy ? 'working' : 'idle'} label={team.name} />
        <div className="team-card-id">
          <h3 className="team-name">{team.name}</h3>
          <div className="ui-mono team-meta">
            主 agent {lead?.name || '未指定'} · {team.members.length} 位专家 · {team.preset ? '预设团队' : '自建团队'}{chatCount ? ` · ${chatCount} 条群聊` : ''}
          </div>
        </div>
        {unread ? <span className="team-unread ui-mono">{unread > 9 ? '9+' : unread}</span> : null}
        <div className="ui-row team-card-actions">
          <IconBtn label="编辑" onClick={() => onEdit(team)}><Pencil size={13} /></IconBtn>
          <IconBtn label="删除" onClick={() => onDelete(team)}><Trash2 size={13} /></IconBtn>
        </div>
      </div>
      {team.goal ? <p className="ui-muted team-goal">{team.goal}</p> : null}
      <div className="team-members">
        {team.members.map((m) => (
          <span key={m.id} className="team-member-chip" title={m.instructions}>
            <AgentAvatar name={m.name} role={m.role} size={20} />
            <b>{m.name}</b><span>{m.role}</span>
          </span>
        ))}
        {!team.members.length && <span className="ui-muted">还没有成员</span>}
      </div>
      <div className="team-card-foot">
        <Btn size="sm" variant="ghost" onClick={() => onChat(team)} disabled={busy || !team.members.length} icon={<AtSign size={12} />}>
          进入群聊
        </Btn>
        <Btn size="sm" variant="primary" onClick={() => onRun(team)} disabled={busy || !team.members.length} icon={busy ? <Spinner size={12} /> : <Play size={12} />}>
          {busy ? '主 agent 正在组队…' : '拉群协作'}
        </Btn>
      </div>
    </article>
  )
}

export function RunCard({ run, onNavigate }) {
  const [open, setOpen] = useState(false)
  const markdown = [
    `任务：${run.task || ''}`, '', '## 合并结论', '', run.synthesis || '（没有合并结果）', '',
    ...(run.agentOutputs || []).flatMap((output) => [`### ${output.name || '专家'}`, '', output.error || output.output || '（空）', '']),
  ].join('\n')
  return (
    <div className="glass team-run">
      <div className="team-run-head">
        <div>
          <div className="ui-mono team-meta">{run.at?.slice(0, 16).replace('T', ' ')} · {run.teamName}</div>
          <div className="team-run-task">{run.task}</div>
        </div>
        <Tag tone={run.status === 'done' ? 'mastered' : run.status === 'partial' ? 'learning' : 'warn'}>
          {run.status === 'done' ? '完成' : run.status === 'partial' ? '部分完成' : '失败'}
        </Tag>
      </div>
      <div className="team-run-synthesis">
        <Markdown text={run.synthesis || '（没有合并结果）'} />
      </div>
      <OutputActions title={`${run.teamName || '专家团'}：${run.task || '协作结果'}`} markdown={markdown} onNavigate={onNavigate} />
      <button type="button" className="team-run-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />} 成员产出 {run.agentOutputs?.length || 0} 份
      </button>
      {open && (
        <div className="team-agent-outputs">
          {(run.agentOutputs || []).map((o, i) => (
            <div key={i} className="team-agent-output">
              <div className="team-agent-name"><Bot size={12} /> {o.name} <span>{o.role}</span></div>
              {o.error ? <div className="result-line err">{o.error}</div> : <Markdown text={o.output || '（空）'} />}
            </div>
          ))}
        </div>
      )}
    </div>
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
        <Btn size="sm" variant="ghost" onClick={saveNote} disabled={Boolean(busy)} icon={<FilePlus2 size={12} />}>{busy === 'note' ? '保存中' : '存为笔记'}</Btn>
        <Btn size="sm" variant="ghost" onClick={saveCards} disabled={Boolean(busy)} icon={<Layers3 size={12} />}>{busy === 'cards' ? '生成中' : '生成闪卡'}</Btn>
        <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('canvas', { output: { title, body: markdown } })} icon={<StickyNote size={12} />}>加入画布</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportMarkdown({ title, markdown }))} icon={<Download size={12} />}>MD</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportDoc({ title, markdown }))}>DOCX</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportPdf({ title, markdown }))}>PDF</Btn>
      </div>
      <SwipeToast toast={toast} />
    </>
  )
}