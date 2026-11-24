import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, AtSign, Bot, Brain, ChevronDown, ChevronUp, Clock3, Download, FilePlus2, Layers3, Pencil, Play, Plus,
  Reply, RotateCcw, Search, Send, Sparkles, Square, StickyNote, Trash2, Wand2, Wrench, X,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import ElectricBorder from '../../components/bits/anim/ElectricBorder.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { buildMentionCatalog, buildMentionTask, prepareMentionRoute } from '../../lib/mentions.js'
import { exportDoc, exportMarkdown, exportPdf } from '../../lib/exporters.js'
import { clearTeamChat, getTeamChat, sendTeamChat, streamTeamChat } from '../../lib/api.js'
import { TeamCard } from './team-cards.jsx'
import TeamChat from './TeamChat.jsx'
import '../../components/bits/bits.css'
import '../../styles/plan-teams.css'

const emptyTeam = () => ({
  name: '',
  goal: '',
  instructions: '',
  leadAgentId: '',
  members: [{ id: `m_${Date.now().toString(36)}_0`, name: '', role: '', instructions: '' }],
})

const emptyMember = (i) => ({ id: `m_${Date.now().toString(36)}_${i}`, name: '', role: '', instructions: '' })

export { RunCard } from './team-cards.jsx'

export default function TeamsView({ payload, onConsumePayload, onNavigate, agents = [], onOpenAgent }) {
  const { teams, runTeam, saveTeam, updateTeam, deleteTeam, canChat, refreshTeams, offline } = useApp()
  const [toast, showToast] = useToast()
  const [tab, setTab] = useState('teams')
  const [chatTeam, setChatTeam] = useState(null)
  const [chatRoute, setChatRoute] = useState(null)
  const [editOpen, setEditOpen] = useState(false)
  const [draft, setDraft] = useState(emptyTeam)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [runTarget, setRunTarget] = useState(null)
  const [runTask, setRunTask] = useState('')
  const [busyTeam, setBusyTeam] = useState(null)
  const [lastRun, setLastRun] = useState(null)

  useEffect(() => {
    if (payload?.create) {
      setDraft(emptyTeam())
      setEditOpen(true)
      onConsumePayload?.()
    }
    if (payload?.teamId) {
      const team = (teams?.teams || []).find((item) => item.id === payload.teamId)
      const memberId = String(payload.memberId || '')
      const validMember = !memberId || team?.members?.some((member) => member.id === memberId)
      if (team && validMember) {
        setChatTeam(team)
        setChatRoute({
          prompt: String(payload.prompt || '').trim().slice(0, 1900),
          memberId,
          notice: String(payload.notice || ''),
        })
      } else if (team) {
        showToast('指定成员不存在或已从团队移除，群聊未打开', 'warn')
      } else if (offline) showToast('群聊需要连接服务端', 'warn')
      else showToast('找不到指定专家团，群聊未打开', 'warn')
      onConsumePayload?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  const teamsList = teams?.teams || []
  const runs = teams?.runs || []
  const presets = teams?.presets || []
  const chatSummaries = teams?.chats || []
  const chatCountOf = (id) => chatSummaries.find((c) => c.teamId === id)?.count || 0
  const chatSummaryOf = (id) => chatSummaries.find((c) => c.teamId === id) || null

  const openChat = (team) => {
    if (offline) { showToast('群聊需要连接服务端', 'warn'); return }
    if (!canChat) { showToast('先在设置里配置一个模型，专家团才能群聊', 'warn'); return }
    setChatRoute(null)
    setChatTeam(team)
  }

  const applyPreset = (preset) => {
    const members = preset.members.map((m, i) => ({ ...m, id: `m_${Date.now().toString(36)}_${i}` }))
    setDraft({
      name: preset.name,
      goal: preset.goal,
      instructions: preset.instructions || '',
      leadAgentId: members[0]?.id || '',
      preset: preset.key,
      members,
    })
    setEditOpen(true)
  }

  const openEdit = (team) => {
    setDraft({
      ...team,
      leadAgentId: team.leadAgentId || team.members[0]?.id || '',
      members: team.members.length ? team.members.map((m) => ({ ...m })) : [emptyMember(0)],
    })
    setEditOpen(true)
  }

  const patchMember = (i, patch) => {
    setDraft((d) => ({ ...d, members: d.members.map((m, idx) => (idx === i ? { ...m, ...patch } : m)) }))
  }
  const addMember = () => {
    setDraft((d) => (d.members.length >= 5 ? d : { ...d, members: [...d.members, emptyMember(d.members.length)] }))
  }
  const removeMember = (i) => {
    setDraft((d) => ({ ...d, members: d.members.filter((_, idx) => idx !== i) }))
  }

  const saveDraft = async () => {
    const name = draft.name.trim()
    const members = draft.members
      .map((m) => ({ ...m, name: m.name.trim(), role: m.role.trim(), instructions: m.instructions.trim() }))
      .filter((m) => m.name && m.instructions)
    if (!name) { showToast('请给专家团起个名字', 'warn'); return }
    if (!members.length) { showToast('至少保留一位有名字和职责说明的专家', 'warn'); return }
    try {
      if (draft.id) {
        await updateTeam(draft.id, { ...draft, name, members })
        showToast('专家团已更新', 'success')
      } else {
        await saveTeam({ ...draft, name, members })
        showToast('专家团已创建', 'success')
      }
      setEditOpen(false)
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    try {
      await deleteTeam(deleteTarget.id)
      showToast('已删除', 'info')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    } finally {
      setDeleteTarget(null)
    }
  }

  const startRun = (team) => {
    if (!canChat) { showToast('先在设置里配置一个模型，专家团才能协作', 'warn'); return }
    setRunTarget(team)
    setRunTask('')
    setLastRun(null)
  }

  const executeRun = async () => {
    if (!runTarget) return
    const task = runTask.trim()
    if (!task) { showToast('先写下这轮要解决的任务', 'warn'); return }
    setBusyTeam(runTarget.id)
    setRunTarget(null)
    try {
      const run = await runTeam({ teamId: runTarget.id, task })
      setLastRun(run)
      await refreshTeams().catch(() => {})
      setTab('runs')
      showToast(run?.status === 'error' ? '专家调用失败，请检查模型' : '专家团已返回结果', run?.status === 'error' ? 'warn' : 'success')
    } catch (err) {
      showToast(err.message || '协作失败', 'warn')
    } finally {
      setBusyTeam(null)
    }
  }

  const activeRun = useMemo(() => lastRun || runs[0] || null, [lastRun, runs])

  if (chatTeam) {
    const live = teamsList.find((t) => t.id === chatTeam.id) || chatTeam
    return (
      <div className="teams-view">
        <TeamChat
          key={live.id}
          team={live}
          chatSummary={chatSummaries.find((c) => c.teamId === live.id)}
          canChat={canChat}
          runs={runs}
          initialPrompt={chatRoute?.prompt || ''}
          initialMemberId={chatRoute?.memberId || ''}
          initialNotice={chatRoute?.notice || ''}
          onBack={() => { setChatTeam(null); setChatRoute(null) }}
          onRefresh={refreshTeams}
          onNavigate={onNavigate}
        />
      </div>
    )
  }

  return (
    <div className="teams-view">
      <header className="plan-header">
        <div>
          <div className="ui-mono plan-overline">EXPERT TEAMS · 专家团</div>
          <h1 className="serif-display plan-title">主 agent 拉群组队</h1>
          <p className="ui-muted">两种协作：进入群聊逐条对话、@ 点名与检索；或交给主 agent 并行产出后合并。保留分歧，不强行统一。</p>
        </div>
        <div className="ui-row" style={{ flexWrap: 'wrap' }}>
          <Btn size="sm" variant="ghost" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }} icon={<Plus size={12} />}>自建团队</Btn>
        </div>
      </header>

      <div className="team-flow-strip glass" aria-label="专家团协作流程">
        <span><b>主 agent</b> 接任务与路由</span>
        <i>→</i>
        <span><b>专家团</b> 按职责独立发言</span>
        <i>→</i>
        <span><b>合并</b> 分歧与可验证结论</span>
      </div>

      <div className="plan-tabs">
        <button type="button" className={`plan-tab${tab === 'teams' ? ' is-on' : ''}`} onClick={() => setTab('teams')}><Bot size={13} /> 团队</button>
        <button type="button" className={`plan-tab${tab === 'runs' ? ' is-on' : ''}`} onClick={() => setTab('runs')}><Clock3 size={13} /> 协作记录</button>
      </div>

      {tab === 'teams' && (
        <>
          {agents.length > 0 && (
            <div className="glass team-bots">
              <div className="plan-card-head">
                <span className="ui-mono">BOTS · 单 Agent 私聊</span>
                <Bot size={13} style={{ color: 'var(--accent)' }} />
              </div>
              <div className="team-bot-row">
                {agents.slice(0, 8).map((item) => (
                  <button key={item.id} type="button" className="team-bot" onClick={() => onOpenAgent?.(item)} title={item.desc}>
                    <span className="team-bot-avatar">{React.createElement(item.icon || Bot, { size: 16, strokeWidth: 1.6 })}</span>
                    <span className="team-bot-info">
                      <b>{item.name}</b>
                      <small>{item.desc || '随时可以开始一段对话'}</small>
                    </span>
                    <span className="team-bot-go">私聊 →</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {presets.length > 0 && (
            <div className="glass team-presets">
              <div className="plan-card-head">
                <span className="ui-mono">PRESETS · 一键建队</span>
                <Sparkles size={13} style={{ color: 'var(--accent)' }} />
              </div>
              <div className="team-preset-row">
                {presets.map((p) => (
                  <button key={p.key} type="button" className="team-preset" onClick={() => applyPreset(p)}>
                    <b>{p.name}</b>
                    <span>{p.members.length} 位专家 · {p.goal.slice(0, 26)}…</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {teamsList.length ? (
            <div className="team-grid">
              {teamsList.map((team) => (
                <TeamCard
                  key={team.id}
                  team={team}
                  busy={busyTeam === team.id}
                  chatCount={chatCountOf(team.id)}
                  unread={chatSummaryOf(team.id)?.unread || 0}
                  onChat={openChat}
                  onRun={startRun}
                  onEdit={openEdit}
                  onDelete={setDeleteTarget}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<Bot size={22} />}
              title="还没有专家团"
              desc="从预设一键建队，或自己定义专家与职责。每个团队最多 5 位专家。"
              actions={<Btn variant="primary" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }} icon={<Plus size={13} />}>创建专家团</Btn>}
            />
          )}
        </>
      )}

      {tab === 'runs' && (
        activeRun ? (
          <div className="team-runs">
            {lastRun && <div className="team-latest-label ui-mono">刚刚的协作</div>}
            <RunCard run={activeRun} onNavigate={onNavigate} />
            {runs.filter((r) => r.id !== activeRun.id).slice(0, 10).map((r) => <RunCard key={r.id} run={r} onNavigate={onNavigate} />)}
          </div>
        ) : (
          <EmptyState icon={<Clock3 size={22} />} title="还没有协作记录" desc="选择一个专家团，写下任务，主 agent 会先组队再合并。" />
        )
      )}

      <Modal open={Boolean(runTarget)} onClose={() => setRunTarget(null)} title={`交给「${runTarget?.name || ''}」`} subtitle="所有专家会并行回答，再由主 agent 合并。会产生多次模型调用。" width={640} footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setRunTarget(null)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={executeRun} disabled={!runTask.trim()} icon={<Wand2 size={12} />}>开始协作</Btn>
        </>
      )}>
        <div className="ui-stack">
          <div className="team-run-members">
            {(runTarget?.members || []).map((m) => <span key={m.id} className="team-member-chip"><b>{m.name}</b><span>{m.role}</span></span>)}
          </div>
          <ElectricBorder speed={4} style={{ borderRadius: 16 }}>
            <div className="ui-field team-run-field">
              <span className="ui-field-label">这一轮要解决什么</span>
              <textarea className="ui-textarea" rows={5} value={runTask} onChange={(e) => setRunTask(e.target.value)} placeholder="例如：帮我把这周的数学复习安排成三天可执行的计划，并指出我最该先补的薄弱点。" autoFocus />
              <span className="ui-field-hint">任务会同时发给所有成员；主 agent 不会替成员编造信息。</span>
            </div>
          </ElectricBorder>
        </div>
      </Modal>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={draft.id ? '编辑专家团' : '创建专家团'} subtitle="成员职责越具体，协作结果越可用。最多 5 位。" width={720} footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setEditOpen(false)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={saveDraft}>{draft.id ? '保存修改' : '创建团队'}</Btn>
        </>
      )}>
        <div className="ui-stack">
          <div className="form-grid">
            <div className="ui-field"><span className="ui-field-label">团队名称</span><input className="ui-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="论文精读组" autoFocus /></div>
            <div className="ui-field"><span className="ui-field-label">团队目标</span><input className="ui-input" value={draft.goal} onChange={(e) => setDraft({ ...draft, goal: e.target.value })} placeholder="一句话说明这个团队要共同完成什么" /></div>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">
              团队约定 · INSTRUCTIONS
              <em className="team-limit">{(draft.instructions || '').length}/2000</em>
            </span>
            <textarea
              className="ui-textarea"
              rows={3}
              maxLength={2000}
              value={draft.instructions || ''}
              onChange={(e) => setDraft({ ...draft, instructions: e.target.value.slice(0, 2000) })}
              placeholder="所有成员每一轮都要遵守的规则：证据分层、输出格式、分歧怎么处理、什么情况必须说「缺乏依据」。"
            />
          </div>
          <div className="team-member-editor">
            {draft.members.map((m, i) => (
              <div key={m.id} className="team-member-form">
                <div className="team-member-form-head">
                  <span className="ui-mono">MEMBER {i + 1}</span>
                  <button
                    type="button"
                    className={`tc-lead-toggle${(draft.leadAgentId || draft.members[0]?.id) === m.id ? ' is-on' : ''}`}
                    aria-pressed={(draft.leadAgentId || draft.members[0]?.id) === m.id}
                    onClick={() => setDraft({ ...draft, leadAgentId: m.id })}
                    title="主 agent 负责决定每轮由谁发言，并合并结论"
                  >
                    <Bot size={11} /> 主 agent
                  </button>
                  {draft.members.length > 1 && <IconBtn label="移除成员" onClick={() => removeMember(i)}><X size={12} /></IconBtn>}
                </div>
                <div className="form-grid">
                  <div className="ui-field"><span className="ui-field-label">名字</span><input className="ui-input" value={m.name} onChange={(e) => patchMember(i, { name: e.target.value })} placeholder="问题拆解者" /></div>
                  <div className="ui-field"><span className="ui-field-label">职责</span><input className="ui-input" value={m.role} onChange={(e) => patchMember(i, { role: e.target.value })} placeholder="还原研究问题" /></div>
                </div>
                <div className="ui-field"><span className="ui-field-label">角色指令</span><textarea className="ui-textarea" rows={3} value={m.instructions} onChange={(e) => patchMember(i, { instructions: e.target.value })} placeholder="只做什么、不做什么、输出格式。" /></div>
              </div>
            ))}
            {draft.members.length < 5 && (
              <Btn size="sm" variant="ghost" onClick={addMember} icon={<Plus size={12} />}>再加一位专家</Btn>
            )}
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="删除这个专家团？" subtitle="只会删除团队定义，历史协作记录会保留。" footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Btn>
          <Btn size="sm" variant="danger" onClick={confirmDelete}><Trash2 size={12} /> 删除</Btn>
        </>
      )}>
        <div className="ui-muted">{deleteTarget?.name}</div>
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}