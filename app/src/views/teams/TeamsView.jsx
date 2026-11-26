import React, { useEffect, useMemo, useState } from 'react'
import {
  Bot, Clock3, ExternalLink, Github, Plus, Sparkles, Star, Trash2, Wand2, X,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import ElectricBorder from '../../components/bits/anim/ElectricBorder.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { getJson, learnGithub } from '../../lib/api.js'
import { RunCard, TeamCard } from './team-cards.jsx'
import TeamChat from './TeamChat.jsx'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'
import '../../components/bits/bits.css'
import '../../styles/plan-teams.css'
import './teams.css'

const emptyTeam = () => ({
  name: '',
  goal: '',
  instructions: '',
  leadAgentId: '',
  skillIds: [],
  selfLearn: false,
  members: [{ id: `m_${Date.now().toString(36)}_0`, name: '', role: '', instructions: '', profileId: '' }],
})

const emptyMember = (i) => ({ id: `m_${Date.now().toString(36)}_${i}`, name: '', role: '', instructions: '', profileId: '' })

export { RunCard } from './team-cards.jsx'

export default function TeamsView({ payload, onConsumePayload, onNavigate, agents = [], onOpenAgent }) {
  const { teams, runTeam, saveTeam, updateTeam, deleteTeam, canChat, refreshTeams, offline, skills = [], addSkill, config } = useApp()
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
  const [ghUrl, setGhUrl] = useState('')
  const [ghBusy, setGhBusy] = useState(false)
  const [ghPreview, setGhPreview] = useState(null)
  const [ghSkill, setGhSkill] = useState(null)
  const [ghError, setGhError] = useState('')
  const [ghCandidates, setGhCandidates] = useState([])
  const [rsiBusy, setRsiBusy] = useState(false)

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
  const profiles = config?.profiles || []
  const defaultProfileName = profiles.find((p) => p.id === config?.activeProfileId)?.name || '当前默认模型'
  const runs = teams?.runs || []
  const presets = teams?.presets || []
  const chatSummaries = teams?.chats || []
  const groupChatOf = (id) => chatSummaries.find((c) => c.teamId === id && (!c.memberId || c.scope === 'group')) || null
  const chatCountOf = (id) => groupChatOf(id)?.count || 0
  const chatSummaryOf = (id) => groupChatOf(id)

  const memberCount = useMemo(() => teamsList.reduce((sum, team) => sum + (team.members?.length || 0), 0), [teamsList])
  const unreadTotal = useMemo(() => chatSummaries.reduce((sum, chat) => sum + (Number(chat.unread) || 0), 0), [chatSummaries])

  const openChat = (team) => {
    if (offline) { showToast('群聊需要连接服务端', 'warn'); return }
    if (!canChat) {
      showToast('先在设置里配置一个模型，专家团才能群聊', 'warn')
      onNavigate?.('settings')
      return
    }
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
      skillIds: [],
      selfLearn: false,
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

  const attachedSkills = (draft.skillIds || [])
    .map((id) => (skills || []).find((skill) => skill.id === id))
    .filter(Boolean)

  const readGithubSkill = async (urlOverride = '') => {
    const url = String(urlOverride || ghUrl).trim()
    if (!url) { showToast('请粘贴 GitHub 仓库地址', 'warn'); return }
    setGhBusy(true)
    setGhError('')
    setGhPreview(null)
    setGhSkill(null)
    try {
      const data = await learnGithub(url)
      setGhPreview(data)
      const readme = String(data?.readme || '').trim()
      if (!readme) throw new Error('这个仓库没有可用的 README')
      let refined = null
      if (canChat) {
        try {
          const json = await getJson({
            system: '你是学习技能编译器。只输出 JSON。把公开 GitHub README 提炼成专家团可挂载的技能：只提炼方法、流程与边界，不复制代码、不编造作者没写的功能。',
            messages: [{
              role: 'user',
              content: `仓库：${data.repo}\n标题：${data.title}\n描述：${data.description || ''}\nREADME：\n${readme.slice(0, 12000)}\n\n输出 JSON：{"name":"技能名","description":"一句话用途","instructions":"给专家团的可执行说明，最多 3000 字","triggers":["何时使用"],"boundaries":["不要做什么"]}`,
            }],
            temperature: 0.2,
            maxTokens: 1600,
          })
          const obj = json?.json
          if (obj?.instructions) {
            refined = {
              name: String(obj.name || data.title || data.repo).slice(0, 60),
              description: String(obj.description || data.description || '').slice(0, 200),
              instructions: String(obj.instructions).slice(0, 8000),
            }
          }
        } catch { /* 模型不可用时退回 README */ }
      }
      setGhSkill(refined || {
        name: String(data.title || data.repo || 'GitHub 技能').slice(0, 60),
        description: String(data.description || `从 ${data.repo} 的 README 学习`).slice(0, 200),
        instructions: readme.slice(0, 8000),
      })
      showToast(canChat && refined ? '已由 AI 提炼为技能，请审阅后挂载' : '已读取 README，请审阅后挂载', 'success')
    } catch (err) {
      setGhError(err.message || '读取 GitHub 失败')
      showToast(err.message || '读取 GitHub 失败', 'warn')
    } finally {
      setGhBusy(false)
    }
  }

  const mountGithubSkill = async () => {
    if (!ghSkill || !ghPreview) return
    try {
      const saved = await addSkill({
        ...ghSkill,
        enabled: true,
        source: 'github',
        repo: ghPreview.repo,
        url: ghPreview.sourceUrl,
        kind: 'github-skill',
      })
      setDraft((current) => ({
        ...current,
        skillIds: Array.from(new Set([...(current.skillIds || []), saved.id])).slice(0, 8),
      }))
      setGhSkill(null)
      setGhUrl('')
      setGhPreview(null)
      showToast('已挂载到团队技能，下一轮群聊会读取', 'success')
    } catch (err) {
      showToast(err.message || '挂载技能失败', 'warn')
    }
  }

  const discoverGithubSkills = async () => {
    if (!canChat) { showToast('先配置模型，团队才能自学生成检索词', 'warn'); return }
    setRsiBusy(true)
    setGhError('')
    setGhCandidates([])
    try {
      const seed = [draft.name, draft.goal, draft.instructions].filter(Boolean).join('\n') || '学习与科研方法'
      const json = await getJson({
        system: '只输出 JSON。你是专家团的技能侦察员：根据团队目标给出最多 3 个英文 GitHub 搜索词，寻找可复用的学习方法、研究流程、文献工具或教学框架。',
        messages: [{ role: 'user', content: seed.slice(0, 2000) }],
        temperature: 0.3,
        maxTokens: 300,
      })
      const queries = Array.isArray(json?.json?.queries) ? json.json.queries.slice(0, 3) : []
      if (!queries.length) throw new Error('模型没有返回可用检索词')
      const found = []
      for (const query of queries) {
        const res = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(String(query).slice(0, 100))}&sort=stars&order=desc&per_page=3`, {
          headers: { Accept: 'application/vnd.github+json' },
        })
        if (!res.ok) continue
        const data = await res.json()
        for (const item of data.items || []) {
          found.push({
            full_name: item.full_name,
            description: item.description || '',
            stars: item.stargazers_count || 0,
            url: item.html_url,
          })
        }
      }
      const unique = [...new Map(found.map((item) => [item.full_name, item])).values()]
        .sort((a, b) => b.stars - a.stars)
        .slice(0, 6)
      setGhCandidates(unique)
      showToast(unique.length ? `找到 ${unique.length} 个候选仓库，选一个继续提炼` : '没有找到合适仓库，可直接粘贴地址', unique.length ? 'success' : 'info')
    } catch (err) {
      setGhError(err.message || 'GitHub 技能发现失败')
      showToast(err.message || 'GitHub 技能发现失败', 'warn')
    } finally {
      setRsiBusy(false)
    }
  }

  const unmountSkill = (id) => {
    setDraft((current) => ({ ...current, skillIds: (current.skillIds || []).filter((skillId) => skillId !== id) }))
  }

  const saveDraft = async () => {
    const name = draft.name.trim()
    const skillIds = (Array.isArray(draft.skillIds) ? draft.skillIds : []).slice(0, 8)
    const members = draft.members
      .map((m) => ({ ...m, name: m.name.trim(), role: m.role.trim(), instructions: m.instructions.trim() }))
      .filter((m) => m.name && m.instructions)
    if (!name) { showToast('请给专家团起个名字', 'warn'); return }
    if (!members.length) { showToast('至少保留一位有名字和职责说明的专家', 'warn'); return }
    try {
      if (draft.id) {
        await updateTeam(draft.id, { ...draft, name, members, skillIds })
        showToast('专家团已更新', 'success')
      } else {
        await saveTeam({ ...draft, name, members, skillIds })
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
      <div className="teams-view tg-console-view">
        <TeamChat
          key={live.id}
          team={live}
          chatSummary={groupChatOf(live.id)}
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
    <div className="teams-view tg-page">
      <header className="tg-page-head">
        <div>
          <div className="tg-kicker">EXPERT TEAMS · 专家团</div>
          <h1 className="tg-page-title">主 agent 拉群组队</h1>
          <p className="tg-page-sub">
            进入群聊逐条对话、@ 点名与检索，或交给主 agent 并行产出后合并。
            成员各自独立发言，共享黑板保留主张、决策、产出与分歧，不强行统一。
          </p>
        </div>
        <div className="tg-head-actions">
          <BloubAvatar size={40} state={busyTeam ? 'working' : 'idle'} label="COISLE 专家团" />
          <Btn size="sm" variant="primary" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }} icon={<Plus size={12} />}>新建团队</Btn>
        </div>
      </header>

      {offline ? (
        <div className="tg-offline" role="status">
          <Bot size={13} /> 当前处于离线 / 本地模式，群聊与协作需要连接服务端。
        </div>
      ) : null}

      <div className="tg-stats" aria-label="专家团概览">
        <div className="tg-stat"><b>{teamsList.length}</b><span>专家团</span></div>
        <div className="tg-stat"><b>{memberCount}</b><span>成员席位 · 每团最多 5</span></div>
        <div className="tg-stat"><b>{runs.length}</b><span>协作记录</span></div>
        <div className={`tg-stat${unreadTotal ? ' is-live' : ''}`}><b>{unreadTotal}</b><span>未读消息</span></div>
      </div>

      <div className="tg-toolbar">
        <div className="tg-seg" role="tablist" aria-label="专家团视图">
          <button type="button" role="tab" aria-selected={tab === 'teams'} className={tab === 'teams' ? 'is-on' : ''} onClick={() => setTab('teams')}>
            <Bot size={12} /> 团队 <span className="tg-mono">{teamsList.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'runs'} className={tab === 'runs' ? 'is-on' : ''} onClick={() => setTab('runs')}>
            <Clock3 size={12} /> 协作记录 <span className="tg-mono">{runs.length}</span>
          </button>
        </div>
        <span className="tg-toolbar-note">MAX 5 EXPERTS / TEAM · 分歧保留 · 证据分层</span>
      </div>

      {tab === 'teams' && (
        <>
          {teamsList.length ? (
            <div className="tg-team-grid">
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
            <div className="tg-empty">
              <div className="tg-empty-icon"><Bot size={19} /></div>
              <div className="tg-empty-title">还没有专家团</div>
              <div className="tg-empty-desc">从预设一键建队，或自己定义专家与职责。建好后进入群聊，主 agent 会先判断意图，再让成员依次或并行发言。</div>
              <Btn size="sm" variant="primary" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }} icon={<Plus size={12} />}>创建专家团</Btn>
            </div>
          )}

          {(presets.length > 0 || agents.length > 0) && (
            <div className="tg-lower">
              {presets.length > 0 && (
                <section className="tg-panel">
                  <div className="tg-panel-head">
                    <span className="tg-label">PRESETS · 一键建队</span>
                    <Sparkles size={12} style={{ color: 'var(--accent)' }} />
                  </div>
                  <div className="tg-preset-list">
                    {presets.map((p) => (
                      <button key={p.key} type="button" className="tg-preset" onClick={() => applyPreset(p)}>
                        <span>
                          <b>{p.name}</b>
                          <small>{p.goal}</small>
                        </span>
                        <span>{p.members.length} EXPERTS</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {agents.length > 0 && (
                <section className="tg-panel">
                  <div className="tg-panel-head">
                    <span className="tg-label">BOTS · 单 Agent 私聊</span>
                    <Bot size={12} style={{ color: 'var(--accent)' }} />
                  </div>
                  <div className="tg-agent-list">
                    {agents.slice(0, 8).map((item) => (
                      <button key={item.id} type="button" className="tg-agent" onClick={() => onOpenAgent?.(item)} title={item.desc}>
                        <AgentAvatar name={item.name} role={item.desc} size={30} status="online" />
                        <span className="tg-agent-info">
                          <b>{item.name}</b>
                          <small>{item.desc || '随时可以开始一段对话'}</small>
                        </span>
                        <span className="tg-agent-go">私聊 →</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}

      {tab === 'runs' && (
        activeRun ? (
          <div className="tg-runs">
            <div className="tg-runs-head">
              <span className="tg-label">{lastRun ? 'JUST NOW · 刚刚的协作' : 'LATEST · 最近协作'}</span>
              <span className="tg-toolbar-note">{runs.length} 条记录 · 最多保留 30 条</span>
            </div>
            <RunCard run={activeRun} onNavigate={onNavigate} />
            {runs.filter((r) => r.id !== activeRun.id).slice(0, 10).map((r) => (
              <RunCard key={r.id} run={r} onNavigate={onNavigate} />
            ))}
          </div>
        ) : (
          <div className="tg-empty">
            <div className="tg-empty-icon"><Clock3 size={19} /></div>
            <div className="tg-empty-title">还没有协作记录</div>
            <div className="tg-empty-desc">选择一个专家团，写下任务，主 agent 会先组队再合并。记录会显示每位成员的产出、失败与合并结论。</div>
          </div>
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
          <div className="team-skill-panel">
            <div className="team-skill-head">
              <span><Github size={14} /> 团队技能 · GITHUB</span>
              <span className="ui-mono">{attachedSkills.length} 挂载</span>
            </div>
            <div className="ui-muted" style={{ fontSize: 11, lineHeight: 1.6 }}>
              挂载的技能会进入所有成员的提示词；只读取公开 README，不执行仓库代码。RSI 自学只给候选，必须你批准才挂载。
            </div>
            {attachedSkills.length ? (
              <div className="team-skill-chips">
                {attachedSkills.map((skill) => (
                  <button key={skill.id} type="button" className="team-skill-chip" onClick={() => unmountSkill(skill.id)} title="点击移除">
                    <b>{skill.name}</b><span>{skill.source === 'github' ? 'GitHub' : '本地'}</span><X size={10} />
                  </button>
                ))}
              </div>
            ) : null}
            <div className="team-skill-import">
              <input
                className="ui-input"
                value={ghUrl}
                onChange={(e) => setGhUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                aria-label="GitHub 仓库地址"
              />
              <Btn size="sm" variant="primary" onClick={() => readGithubSkill()} disabled={ghBusy} icon={ghBusy ? <Spinner size={11} /> : <Github size={11} />}>{ghBusy ? '读取中…' : '读取并提炼'}</Btn>
              <Btn size="sm" variant="ghost" onClick={discoverGithubSkills} disabled={rsiBusy} icon={rsiBusy ? <Spinner size={11} /> : <Sparkles size={11} />}>{rsiBusy ? '搜索中…' : 'RSI 自学'}</Btn>
            </div>
            {ghError ? <div className="team-skill-error" role="alert">{ghError}</div> : null}
            {ghCandidates.length ? (
              <div className="team-gh-candidates">
                {ghCandidates.map((item) => (
                  <button key={item.full_name} type="button" className="team-gh-candidate" onClick={() => readGithubSkill(item.url)}>
                    <span><b>{item.full_name}</b><small>{item.description || '没有描述'}</small></span>
                    <span className="ui-mono"><Star size={9} /> {item.stars}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {ghSkill ? (
              <div className="team-skill-preview">
                <div className="ui-between">
                  <b>{ghSkill.name}</b>
                  <span className="ui-mono">{ghPreview?.repo || ''}</span>
                </div>
                <p>{ghSkill.description}</p>
                <div className="ui-between">
                  <span className="ui-mono">{ghSkill.instructions.length} 字</span>
                  <span className="ui-row" style={{ gap: 6 }}>
                    {ghPreview?.sourceUrl ? <a className="team-gh-link" href={ghPreview.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink size={10} /> 仓库</a> : null}
                    <Btn size="sm" variant="primary" onClick={mountGithubSkill}>挂载到团队</Btn>
                  </span>
                </div>
              </div>
            ) : null}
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
                <div className="ui-field">
                  <span className="ui-field-label">独立模型</span>
                  <select className="ui-input" value={m.profileId || ''} onChange={(e) => patchMember(i, { profileId: e.target.value })}>
                    <option value="">跟随团队（{defaultProfileName}）</option>
                    {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
                  </select>
                </div>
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