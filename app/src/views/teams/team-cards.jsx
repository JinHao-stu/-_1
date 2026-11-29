import React, { useState } from 'react'
import AgentSteps from '../../motion/AgentSteps.jsx'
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
import { ArtifactBlock } from './team-files.jsx'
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
      <ArtifactBlock text={value} max={5} />
    </div>
  )
}

export function TeamCard({
  team, onRun, onChat, onEdit, onDelete, busy, chatCount = 0, unread = 0,
  status, lastRun = null, runCount = 0,
}) {
  const lead = team.members.find((m) => m.id === team.leadAgentId) || team.members[0]
  const visible = team.members.slice(0, 3)
  const rest = Math.max(0, team.members.length - visible.length)
  const state = status || (busy ? { label: '运行中', tone: 'live' } : { label: '待命', tone: 'idle' })
  const memberStateOf = (member) => {
    if (busy) return 'thinking'
    const output = lastRun?.agentOutputs?.find((item) => item.name === member.name)
    if (output?.error) return 'error'
    if (output?.output) return 'done'
    return 'idle'
  }
  return (
    <article className={`tg-team-card is-${state.tone || 'idle'}`}>
      <div className="tg-team-card-top">
        <BloubAvatar size={44} state={busy ? 'working' : 'idle'} label={team.name} />
        <div className="tg-team-id">
          <div className="tg-team-name-row">
            <h3 title={team.name}>{team.name}</h3>
            <span className={`tg-team-status is-${state.tone || 'idle'}`} title={`状态：${state.label}`}>{state.label}</span>
            {unread ? <span className="tg-unread" title={`${unread} 条未读`}>{unread > 9 ? '9+' : unread}</span> : null}
          </div>
          <div className="tg-team-meta">
            {team.preset ? '预设' : '自定义'} · {team.members.length} 位专家
            {chatCount ? ` · ${chatCount} 条消息` : ''}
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

      <div className="tg-team-facts" aria-label="团队运行统计">
        <span className="tg-fact"><i>协作</i><b>{runCount} 次</b></span>
        <span className="tg-fact"><i>消息</i><b>{chatCount} 条</b></span>
        <span className="tg-fact"><i>最近</i><b>{lastRun ? relativeTime(lastRun.at) || '刚刚' : '—'}</b></span>
      </div>

      <div className="tg-roster">
        {visible.map((member) => {
          const memberState = memberStateOf(member)
          return (
            <div key={member.id} className="tg-roster-row">
              <AgentAvatar name={member.name} role={member.role} size={18} state={memberState === 'thinking' ? 'thinking' : 'idle'} />
              <b title={member.name}>{member.name}</b>
              {member.id === lead?.id ? <span className="tg-lead">主</span> : null}
              <small title={member.role}>{member.role}</small>
              <span className={`tg-roster-dot is-${memberState}`} title={memberState === 'thinking' ? '本轮思考中' : memberState === 'done' ? '本轮有产出' : memberState === 'error' ? '本轮失败' : '待命'} aria-hidden="true" />
            </div>
          )
        })}
        {rest ? <div className="tg-roster-more">+{rest} 位专家</div> : null}
        {!team.members.length ? <div className="tg-roster-more">还没有成员，先编辑团队补上。</div> : null}
      </div>

      <div className="tg-team-foot">
        <div className="tg-team-faces">
          <span className="tg-face-stack" aria-hidden="true">
            {team.members.slice(0, 4).map((member) => (
              <AgentAvatar key={member.id} name={member.name} role={member.role} size={18} />
            ))}
          </span>
          <span>{team.members.length} 位成员 · 主 {lead?.name || '未指定'}</span>
        </div>
        <div className="tg-team-ctas">
          <Btn size="sm" variant="ghost" onClick={() => onChat(team)} disabled={busy || !team.members.length} icon={<AtSign size={11} />}>
            群聊
          </Btn>
          <Btn size="sm" variant="primary" onClick={() => onRun(team)} disabled={busy || !team.members.length} icon={busy ? <Spinner size={11} /> : <Play size={11} />}>
            {busy ? '组队中…' : '协作'}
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

      {outputs.length ? (
        <AgentSteps
          title="本轮委派"
          steps={outputs.map((output, index) => ({
            id: output.memberId || `step-${index}`,
            label: output.name || '成员',
            status: output.error ? 'error' : output.output ? 'done' : 'idle',
            hint: output.error ? '失败' : output.output ? '' : '无产出',
          }))}
        />
      ) : null}

      {run.status === 'error' ? (
        <div className="tg-run-alert" role="alert">
          <Bot size={12} />
          <span>{run.synthesis || '所有专家调用都失败了。检查模型配置后重试。'}</span>
        </div>
      ) : (
        <>
          {run.status === 'partial' || (failed && ok) ? (
            <div className="tg-run-partial" role="status">
              <Bot size={12} />
              <span>
                部分完成：{failed
                  ? `${outputs.filter((output) => output.error).slice(0, 3).map((output) => output.name || '成员').join('、')}${failed > 3 ? ` 等 ${failed} 位` : ''}调用失败`
                  : '有成员没有产出'}
                ，其余产出与合并结论已保留。
              </span>
            </div>
          ) : null}
          <div className="tg-run-synth">
            {String(run.synthesis || '').trim()
              ? <ClampBlock text={run.synthesis} limit={620} />
              : <div className="tg-output-empty">主 agent 没有返回合并结果，成员产出仍保留在下方。</div>}
          </div>
        </>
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