import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle, Archive, ArchiveRestore, Bot, CheckCircle2, ChevronDown, Clock3, ExternalLink, Github, Globe2, Inbox,
  LayoutGrid, Map as MapIcon, MessageCircle, PanelRight, Pause, Package, Pin, Play, Plug, Plus, RefreshCw, RotateCcw, Search,
  Settings2, Sparkles, Square, Star, Trash2, Users, Wand2, X, Zap,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import ElectricBorder from '../../components/bits/anim/ElectricBorder.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { useSession } from '../../lib/session-context.jsx'
import SessionOrigin from '../../components/SessionOrigin.jsx'
import { getJson, learnGithub, patchTeamChatMeta, getTeamApps } from '../../lib/api.js'
import { RunCard } from './team-cards.jsx'
import TeamChat from './TeamChat.jsx'
import TeamMarket from './TeamMarket.jsx'
import TeamBrowser from './TeamBrowser.jsx'
import TeamSandbox from './TeamSandbox.jsx'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'
import {
  CLAIM_TONE_LABEL, estimateTokens, firstLine, formatTokens, relativeTime,
} from './team-board.js'
import '../../components/bits/bits.css'
import '../../styles/plan-teams.css'
import './teams.css'
import './teams-v10.css'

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

const RUN_TONE = {
  done: { label: '完成', tone: 'done' },
  partial: { label: '部分完成', tone: 'partial' },
  error: { label: '失败', tone: 'error' },
}

const TASK_LABEL = { pending: '待审批', approved: '已批准', running: '执行中', done: '已完成', failed: '失败', rejected: '已拒绝' }

const PROMPT_SUGGESTIONS = [
  { label: '先独立判断，再看分歧', text: '请让每位专家先独立判断这个问题，再指出彼此分歧：' },
  { label: '找出证据最弱的一方', text: '请找出这些观点之间的矛盾，并指出哪一方证据更弱：' },
  { label: '整理下一步与证据缺口', text: '请把上一轮结论整理成可验证的下一步，并标注证据缺口：' },
]

export { RunCard } from './team-cards.jsx'

function StatusDot({ tone = 'idle', label = '' }) {
  return <i className={`tg10-status-dot is-${tone}`} title={label} aria-label={label ? `状态：${label}` : undefined} />
}

function TeamMapCard({ team, status, lastRun, unread = 0, chatCount = 0, runCount = 0, onOpenTeam, onOpenMember, onOpenSupervisor }) {
  const lead = team.members.find((member) => member.id === team.leadAgentId) || team.members[0]
  const supervisor = null // 全局大总管是唯一调度入口；团队内只保留主 agent 路由。
  const memberTone = (member) => {
    const output = lastRun?.agentOutputs?.find((item) => item.name === member.name)
    if (output?.error) return 'error'
    if (output?.output) return 'done'
    return 'idle'
  }
  return (
    <article className={`tg10-map-card is-${status.tone || 'idle'}`}>
      <header className="tg10-map-card-head">
        <div className="tg10-map-card-id">
          <BloubAvatar size={30} state="idle" label={team.name} />
          <div>
            <b title={team.name}>{team.name}</b>
            <small>{team.members.length} 位专家 · {team.preset ? '预设团队' : '自定义团队'}</small>
          </div>
        </div>
        <span className={`tg10-badge is-${status.tone || 'idle'}`}>{status.label}</span>
      </header>
      <p className="tg10-map-goal" title={team.goal || ''}>{team.goal || '还没有写团队目标。'}</p>
      <div className="tg10-map-canvas">
        <div className="tg10-map-leads">
          <button type="button" className={`tg10-node is-lead${supervisor ? ' is-supervisor' : ''}`} onClick={() => (supervisor ? onOpenSupervisor?.(team) : onOpenTeam(team))} title={supervisor ? '和大总管对话：拆单与跨团队派单' : `打开 ${team.name} 群聊`}>
            <AgentAvatar name={supervisor?.name || lead?.name || '主 agent'} role={supervisor ? '主管 Agent' : '主 agent'} size={24} status="online" />
            <span>
              <b>{supervisor?.name || lead?.name || '未指定主 agent'}</b>
              <small>{supervisor ? '大总管 · 拆单与派单' : '主 agent · 路由与合并'}</small>
            </span>
          </button>
          {supervisor ? (
            <button type="button" className="tg10-node is-lead is-quiet" onClick={() => onOpenTeam(team)} title={`打开 ${team.name} 群聊`}>
              <AgentAvatar name={lead?.name || '主 agent'} role="主 agent" size={20} status="online" />
              <span><b>{lead?.name || '主 agent'}</b><small>群内路由与合并</small></span>
            </button>
          ) : null}
        </div>
        <div className="tg10-map-bus" aria-hidden="true" />
        <div className="tg10-map-members">
          {team.members.length ? team.members.map((member) => {
            const tone = memberTone(member)
            return (
              <button
                key={member.id}
                type="button"
                className={`tg10-node is-member is-${tone}`}
                onClick={() => onOpenMember(team, member)}
                title={`和 ${member.name} 私聊`}
              >
                <span className="tg10-node-avatar">
                  <AgentAvatar name={member.name} role={member.role} size={22} state={tone === 'done' ? 'done' : 'idle'} />
                  <StatusDot tone={tone} label={tone === 'done' ? '本轮有产出' : tone === 'error' ? '本轮失败' : '待命'} />
                </span>
                <b title={member.name}>{member.name}</b>
                <small title={member.role}>{member.role}</small>
                {member.id === lead?.id ? <em>主</em> : null}
              </button>
            )
          }) : <div className="tg10-map-empty">还没有成员。编辑团队补上专家。</div>}
        </div>
      </div>
      <footer className="tg10-map-foot">
        <span><Users size={10} /> {team.members.length} 成员</span>
        <span><MessageCircle size={10} /> {chatCount} 条</span>
        <span><Zap size={10} /> {runCount} 次协作</span>
        {unread ? <em className="tg10-unread-badge">{unread > 99 ? '99+' : unread} 未读</em> : null}
        <button type="button" className="tg10-map-open" onClick={() => onOpenTeam(team)}>群聊 →</button>
      </footer>
    </article>
  )
}

export default function TeamsView({ payload, onConsumePayload, onNavigate, agents = [], onOpenAgent }) {
  const {
    teams, runTeam, saveTeam, updateTeam, deleteTeam, canChat, refreshTeams, offline, skills = [], plugins = [], addSkill, importMcp, config, mcp,
  } = useApp()
  const { ensure: ensureSession, advance: advanceSession, artifact: addSessionArtifact } = useSession()
  const [toast, showToast] = useToast()
  const [chatTeam, setChatTeam] = useState(null)
  const [chatRoute, setChatRoute] = useState(null)
  const [centerMode, setCenterMode] = useState('map')
  const [mobileCenter, setMobileCenter] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [rightTab, setRightTab] = useState('detail')
  const [marketOpen, setMarketOpen] = useState(false)
  const [runFilter, setRunFilter] = useState('all')
  const [chatRuntime, setChatRuntime] = useState(null)
  const [promptSignal, setPromptSignal] = useState(null)
  const [collapsedTeams, setCollapsedTeams] = useState({})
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
  const [query, setQuery] = useState('')
  const [loadState, setLoadState] = useState('idle')
  const [refreshError, setRefreshError] = useState('')
  const [appsCatalog, setAppsCatalog] = useState(null)
  const [appsLoading, setAppsLoading] = useState(false)
  const [appsError, setAppsError] = useState('')
  const [browserSignal, setBrowserSignal] = useState(null)

  const reloadTeams = async () => {
    setLoadState('loading')
    setRefreshError('')
    try {
      await refreshTeams()
      setLoadState('ready')
    } catch (err) {
      setLoadState('error')
      setRefreshError(err?.message || '团队列表刷新失败')
    }
  }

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
          id: `route_${Date.now()}`,
          teamId: team.id,
          prompt: String(payload.prompt || '').trim().slice(0, 1900),
          memberId,
          dm: false,
          notice: String(payload.notice || ''),
        })
        setCenterMode('chat')
        setMobileCenter(true)
      } else if (team) {
        showToast('指定成员不存在或已从团队移除，群聊未打开', 'warn')
      } else if (offline) showToast('群聊需要连接服务端', 'warn')
      else showToast('找不到指定专家团，群聊未打开', 'warn')
      onConsumePayload?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  useEffect(() => {
    let alive = true
    setLoadState('loading')
    refreshTeams()
      .then(() => { if (alive) { setLoadState('ready'); setRefreshError('') } })
      .catch((err) => {
        if (!alive) return
        setLoadState('error')
        setRefreshError(err?.message || '团队列表刷新失败')
      })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const teamsList = teams?.teams || []
  const profiles = config?.profiles || []
  const defaultProfileName = profiles.find((profile) => profile.id === config?.activeProfileId)?.name || '当前默认模型'
  const runs = teams?.runs || []
  const presets = teams?.presets || []
  const chatSummaries = teams?.chats || []
  const tasks = teams?.tasks || []
  const mcpServers = mcp?.servers || []
  const sandboxCatalog = appsCatalog || {
    profiles: profiles.map((profile) => ({ id: profile.id, name: profile.name, model: profile.model, type: profile.type, hasKey: profile.hasKey })),
    skills: (skills || []).map((skill) => ({ id: skill.id, name: skill.name, description: skill.description, source: skill.source, enabled: skill.enabled !== false })),
    plugins: (plugins || []).map((plugin) => ({ id: plugin.id, name: plugin.name, description: plugin.description, enabled: plugin.enabled !== false })),
    mcpServers: mcpServers.map((server) => ({ id: server.id, name: server.name, transport: server.transport, enabled: server.enabled !== false })),
    members: [],
  }
  const groupChatOf = (id) => chatSummaries.find((chat) => chat.teamId === id && (!chat.memberId || chat.scope === 'group')) || null
  const chatCountOf = (id) => groupChatOf(id)?.count || 0
  const unreadOfTeam = (id) => chatSummaries
    .filter((chat) => chat.teamId === id)
    .reduce((sum, chat) => sum + (Number(chat.unread) || 0), 0)
  const memberChatOf = (teamId, memberId) => chatSummaries.find((chat) => chat.teamId === teamId && String(chat.memberId || '') === String(memberId || '')) || null

  const runStats = useMemo(() => {
    const byTeam = new Map()
    for (const team of teamsList) {
      const list = runs.filter((run) => run.teamId === team.id)
      byTeam.set(team.id, { count: list.length, last: list[0] || null })
    }
    return byTeam
  }, [teamsList, runs])

  const statusOf = (team) => {
    if (busyTeam === team.id) return { label: '运行中', tone: 'live' }
    if (activeTeam?.id === team.id && chatRuntime?.sending) return { label: '运行中', tone: 'live' }
    if (activeTeam?.id === team.id && chatRuntime?.paused) return { label: '已暂停', tone: 'partial' }
    const last = runStats.get(team.id)?.last
    if (last?.status === 'error') return { label: '上轮失败', tone: 'error' }
    if (last?.status === 'partial') return { label: '部分完成', tone: 'partial' }
    if (last) return { label: '空闲', tone: 'idle' }
    return { label: '待命', tone: 'idle' }
  }

  const memberToneOf = (team, member) => {
    if (activeTeam?.id === team.id && chatRuntime?.memberStats) {
      const live = chatRuntime.memberStats.find((item) => item.member?.id === member.id)?.status
      if (live) return live === 'thinking' ? 'live' : live === 'failed' ? 'error' : live === 'done' ? 'done' : live === 'paused' ? 'partial' : 'idle'
    }
    const last = runStats.get(team.id)?.last
    const output = last?.agentOutputs?.find((item) => item.name === member.name)
    if (output?.error) return 'error'
    if (output?.output) return 'done'
    return 'idle'
  }

  const normalizedQuery = query.trim().toLowerCase()
  const visibleTeams = useMemo(() => {
    if (!normalizedQuery) return teamsList
    return teamsList.filter((team) => [
      team.name,
      team.goal,
      team.instructions,
      ...(team.members || []).flatMap((member) => [member.name, member.role]),
    ].join(' ').toLowerCase().includes(normalizedQuery))
  }, [teamsList, normalizedQuery])

  const memberCount = useMemo(() => teamsList.reduce((sum, team) => sum + (team.members?.length || 0), 0), [teamsList])
  const unreadTotal = useMemo(() => chatSummaries.reduce((sum, chat) => sum + (Number(chat.unread) || 0), 0), [chatSummaries])
  const attentionRuns = useMemo(() => runs.filter((run) => run.status === 'error' || run.status === 'partial'), [runs])
  const doneRuns = useMemo(() => runs.filter((run) => run.status === 'done' || !run.status), [runs])
  const pendingTasks = useMemo(() => tasks.filter((task) => ['pending', 'approved', 'running'].includes(task.status)), [tasks])
  const attentionCount = attentionRuns.length + pendingTasks.length
  const runningCount = busyTeam ? 1 : 0

  const liveChatTeam = chatTeam ? teamsList.find((team) => team.id === chatTeam.id) || chatTeam : null
  const activeTeam = liveChatTeam
  const activeMemberId = activeTeam && chatRoute?.teamId === activeTeam.id && chatRoute?.dm ? chatRoute.memberId : ''
  const activeSupervisor = activeTeam?.supervisor?.enabled !== false
  // 每个团队不再单独暴露“大总管”；统一走全局大总管。
  const supervisorOf = () => null

  useEffect(() => {
    let alive = true
    if (!activeTeam?.id || offline) { setAppsCatalog(null); return undefined }
    if (!['settings', 'apps', 'browser', 'detail'].includes(rightTab)) return undefined
    setAppsLoading(true)
    setAppsError('')
    getTeamApps(activeTeam.id)
      .then((data) => { if (alive) setAppsCatalog(data) })
      .catch((err) => { if (alive) setAppsError(err?.message || '团队应用目录读取失败') })
      .finally(() => { if (alive) setAppsLoading(false) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTeam?.id, activeTeam?.updatedAt, rightTab, offline, skills.length, plugins.length, mcp?.servers?.length])

  const profileOf = (member) => (member?.profileId ? profiles.find((profile) => profile.id === member.profileId) : null)
  const profileLabelFor = (member) => {
    const own = profileOf(member)
    const active = own || profiles.find((profile) => profile.id === config?.activeProfileId)
    return active ? `${active.name} · ${active.model}` : ''
  }
  const modelSummaryOf = (team) => {
    const labels = [...new Set((team?.members || []).map((member) => profileLabelFor(member)).filter(Boolean))]
    if (labels.length > 1) return `混合模型 ×${labels.length}`
    return labels[0] || defaultProfileName
  }
  const temperature = Number(config?.prefs?.temperature)
  const reasoningLabel = Number.isFinite(temperature)
    ? (temperature <= 0.35 ? '精确' : temperature <= 0.8 ? '平衡' : '发散')
    : '未设置'

  const openChat = (team, member = null) => {
    if (offline) { showToast('群聊需要连接服务端', 'warn'); return }
    if (!canChat) {
      showToast('先在这个团队的沙箱里选一个模型，再开始群聊', 'warn')
      setChatTeam(team)
      setRightTab('settings')
      setInspectorOpen(true)
      setMobileCenter(true)
      return
    }
    setChatTeam(team)
    setChatRoute({ id: `route_${Date.now()}`, teamId: team.id, memberId: member?.id || '', dm: Boolean(member), prompt: '' })
    setChatRuntime(null)
    setCenterMode('chat')
    setMobileCenter(true)
    setInspectorOpen(false)
    setRightTab('detail')
  }

  const handleActiveMember = useCallback((memberId) => {
    setChatRoute((prev) => {
      if (!prev) return prev
      if (prev.memberId === memberId && prev.dm === Boolean(memberId)) return prev
      return { ...prev, id: `route_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, memberId, dm: Boolean(memberId) }
    })
  }, [])

  const handleRuntime = useCallback((next) => {
    setChatRuntime(next)
  }, [])

  const go = (mode) => {
    setCenterMode(mode)
    setMobileCenter(true)
    if (mode !== 'chat') {
      setInspectorOpen(false)
      setChatRuntime(null)
    }
  }

  const injectPrompt = (text) => {
    if (!activeTeam) return
    setPromptSignal({ id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text })
    if (centerMode !== 'chat') {
      setChatRoute({ id: `route_${Date.now()}`, teamId: activeTeam.id, memberId: '', dm: false, prompt: '' })
      setCenterMode('chat')
    }
    setMobileCenter(true)
    setInspectorOpen(false)
  }

  const openSandbox = (team = activeTeam) => {
    if (!team) return
    setChatTeam(team)
    setRightTab('settings')
    setInspectorOpen(true)
    setMobileCenter(true)
  }

  const openBrowser = (team = activeTeam, query = '') => {
    if (!team) return
    setChatTeam(team)
    setBrowserSignal(query ? { id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, query, auto: true } : null)
    setRightTab('browser')
    setInspectorOpen(true)
    setMobileCenter(true)
  }

  const openSupervisor = (team) => {
    const supervisor = supervisorOf(team)
    if (!supervisor) { showToast('这个团队的大总管已停用；在团队沙箱里启用', 'warn'); return }
    openChat(team, supervisor)
  }

  const addMcpInline = async (payload) => {
    const result = await importMcp([payload])
    const added = Array.isArray(result?.servers) ? result.servers : []
    if (added.length) {
      setAppsCatalog((current) => current ? {
        ...current,
        mcpServers: [
          ...added.map((server) => ({ id: server.id, name: server.name, transport: server.transport, enabled: server.enabled !== false })),
          ...(current.mcpServers || []).filter((server) => !added.some((item) => item.id === server.id)),
        ],
      } : current)
    }
    return result
  }

  const saveTeamSandbox = async (id, patch) => {
    const updated = await updateTeam(id, patch)
    await refreshTeams().catch(() => {})
    return updated
  }

  const applyPreset = (preset) => {
    const members = preset.members.map((member, i) => ({ ...member, id: `m_${Date.now().toString(36)}_${i}` }))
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
      members: team.members.length ? team.members.map((member) => ({ ...member })) : [emptyMember(0)],
    })
    setEditOpen(true)
  }

  const patchMember = (i, patch) => {
    setDraft((current) => ({ ...current, members: current.members.map((member, idx) => (idx === i ? { ...member, ...patch } : member)) }))
  }
  const addMember = () => {
    setDraft((current) => (current.members.length >= 5 ? current : { ...current, members: [...current.members, emptyMember(current.members.length)] }))
  }
  const removeMember = (i) => {
    setDraft((current) => ({ ...current, members: current.members.filter((_, idx) => idx !== i) }))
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
      for (const search of queries) {
        const res = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(String(search).slice(0, 100))}&sort=stars&order=desc&per_page=3`, {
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

  // 主 Agent 一键建群：先给一个能立刻开工的三专家小组，用户再按需改名/换人。
  const createAgentTeam = async () => {
    const stamp = Date.now().toString(36)
    try {
      const saved = await saveTeam({
        name: '主 Agent 新建的攻坚组',
        goal: '先检索证据，再给可执行结论；不确定就说明，不替用户下结论。',
        instructions: '先检索后分析；保留分歧；交付 5 行回执（检索、证据等级、结论、缺口、下一步）。',
        members: [
          { id: `m_${stamp}_0`, name: '小拆', role: '问题拆解', instructions: '把任务拆成可检索的子问题，先给检索计划，再给结论。' },
          { id: `m_${stamp}_1`, name: '小审', role: '方法审稿', instructions: '检查证据等级与方法漏洞，标出不确定，不替用户下结论。' },
          { id: `m_${stamp}_2`, name: '小延', role: '延伸研究', instructions: '给出下一步、可复现实验与需要人工接管的节点。' },
        ],
        skillIds: [],
        selfLearn: false,
      })
      await refreshTeams?.()
      if (saved?.id) {
        setChatTeam(saved)
        setChatRoute(null)
        setCenterMode('chat')
        setMobileCenter(true)
      }
      showToast('主 Agent 已建群：小拆 / 小审 / 小延', 'success')
    } catch (err) {
      showToast(err.message || '建群失败', 'warn')
    }
  }

  const saveDraft = async () => {
    const name = draft.name.trim()
    const skillIds = (Array.isArray(draft.skillIds) ? draft.skillIds : []).slice(0, 8)
    const members = draft.members
      .map((member) => ({ ...member, name: member.name.trim(), role: member.role.trim(), instructions: member.instructions.trim() }))
      .filter((member) => member.name && member.instructions)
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
      if (chatTeam?.id === deleteTarget.id) {
        setChatTeam(null)
        setChatRoute(null)
        setCenterMode('map')
      }
      showToast('已删除', 'info')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    } finally {
      setDeleteTarget(null)
    }
  }

  const startRun = (team, task = '') => {
    if (!team) { showToast('找不到对应的专家团', 'warn'); return }
    if (!canChat) {
      showToast('先在这个团队的沙箱里选一个模型，再进行协作', 'warn')
      setChatTeam(team)
      setRightTab('settings')
      setInspectorOpen(true)
      return
    }
    setRunTarget(team)
    setRunTask(task)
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
      const session = ensureSession({
        mode: 'research',
        conversationId: `team:${runTarget.id}`,
        title: task.slice(0, 60),
        goal: task,
      })
      if (session) {
        advanceSession('consolidate', {
          nextAction: { label: '查看这轮回执', view: 'teams', payload: { teamId: runTarget.id, runId: run?.id } },
        })
        addSessionArtifact({
          kind: 'team',
          id: run?.id || `team:${runTarget.id}:${Date.now()}`,
          title: `${runTarget.name || '专家团'} · 回执`,
          view: 'teams',
          payload: { teamId: runTarget.id, runId: run?.id },
        })
      }
      await refreshTeams().catch(() => {})
      setChatRuntime(null)
      setCenterMode('runs')
      setRunFilter('all')
      showToast(run?.status === 'error' ? '专家调用失败，请检查模型' : '专家团已返回结果', run?.status === 'error' ? 'warn' : 'success')
    } catch (err) {
      showToast(err.message || '协作失败', 'warn')
    } finally {
      setBusyTeam(null)
    }
  }

  const patchThreadMeta = async (team, memberId, patch) => {
    if (!team) return
    try {
      await patchTeamChatMeta(team.id, memberId || '', patch)
      await refreshTeams()
    } catch (err) {
      showToast(err.message || '线程状态更新失败', 'warn')
    }
  }

  const showRun = (run) => {
    setLastRun(run)
    setCenterMode('runs')
    setRunFilter('all')
    setMobileCenter(true)
    setInspectorOpen(false)
    setChatRuntime(null)
  }

  const teamForRun = (run) => teamsList.find((team) => team.id === run.teamId) || null
  const memberForTask = (task) => {
    const team = teamsList.find((item) => item.id === task.teamId)
    const member = team?.members?.find((item) => item.id === task.memberId) || null
    return { team, member }
  }

  const filteredRuns = useMemo(() => {
    if (runFilter === 'attention') return runs.filter((run) => run.status === 'error' || run.status === 'partial')
    if (runFilter === 'done') return runs.filter((run) => run.status === 'done' || !run.status)
    return runs
  }, [runs, runFilter])

  const activeRun = useMemo(() => lastRun || runs[0] || null, [lastRun, runs])

  const threadRowsOf = (team) => {
    if (!team) return []
    const group = groupChatOf(team.id)
    const rows = [{
      key: 'group',
      member: null,
      label: '团队群聊',
      scope: '所有专家 · 主 agent 路由',
      summary: group,
      active: activeTeam?.id === team.id && !activeMemberId,
    }]
    const supervisor = supervisorOf(team)
    if (supervisor) {
      rows.push({
        key: 'supervisor',
        member: supervisor,
        label: `${supervisor.name} · 大总管`,
        scope: '主管 Agent · 拆单与派单',
        summary: memberChatOf(team.id, 'supervisor'),
        active: activeTeam?.id === team.id && activeMemberId === 'supervisor',
      })
    }
    for (const member of team.members) {
      const summary = memberChatOf(team.id, member.id)
      rows.push({
        key: member.id,
        member,
        label: member.name,
        scope: member.role || '成员私聊',
        summary,
        active: activeTeam?.id === team.id && activeMemberId === member.id,
      })
    }
    return rows.sort((a, b) => (b.summary?.pinned ? 1 : 0) - (a.summary?.pinned ? 1 : 0))
  }

  const openThreadRow = (team, row) => {
    if (!team) return
    setInspectorOpen(false)
    if (!row.member) {
      openChat(team)
      return
    }
    if (centerMode === 'chat' && activeTeam?.id === team.id) {
      setChatRoute((prev) => (prev ? { ...prev, id: `route_${Date.now()}`, memberId: row.member.id, dm: true } : prev))
      setMobileCenter(true)
    } else {
      openChat(team, row.member)
    }
  }

  const inboxFeed = useMemo(() => {
    const items = []
    for (const chat of chatSummaries) {
      if (!(Number(chat.unread) > 0)) continue
      const team = teamsList.find((item) => item.id === chat.teamId)
      const member = team?.members?.find((item) => item.id === String(chat.memberId || '')) || null
      items.push({
        key: `chat_${chat.teamId}_${chat.memberId || 'group'}`,
        kind: 'unread',
        at: chat.updatedAt,
        team,
        member,
        title: `${team?.name || '专家团'} · ${member?.name || '团队群聊'}`,
        detail: chat.last?.content ? `${chat.last.name ? `${chat.last.name}：` : ''}${firstLine(chat.last.content, 72)}` : `${chat.unread} 条未读`,
        meta: `${chat.unread} 未读`,
      })
    }
    for (const run of attentionRuns) {
      const team = teamForRun(run)
      const outputList = Array.isArray(run.agentOutputs) ? run.agentOutputs : []
      const ok = outputList.filter((output) => output.output && !output.error).length
      items.push({
        key: `run_${run.id}`,
        kind: 'run',
        at: run.at,
        run,
        team,
        title: `${team?.name || run.teamName || '专家团'} · ${run.status === 'error' ? '协作失败' : '部分完成'}`,
        detail: firstLine(run.task, 80) || '（没有任务描述）',
        meta: outputList.length ? `${ok}/${outputList.length} 位有产出` : '未记录成员产出',
      })
    }
    for (const task of pendingTasks) {
      const { team, member } = memberForTask(task)
      items.push({
        key: `task_${task.id}`,
        kind: 'task',
        at: task.updatedAt || task.createdAt,
        task,
        team,
        member,
        title: `${team?.name || '专家团'} · ${member?.name || '成员'} · ${TASK_LABEL[task.status] || task.status}`,
        detail: firstLine(task.text, 80),
        meta: '任务队列',
      })
    }
    return items.sort((a, b) => (Date.parse(b.at || '') || 0) - (Date.parse(a.at || '') || 0)).slice(0, 24)
  }, [chatSummaries, teamsList, attentionRuns, pendingTasks])

  const rightBoard = chatRuntime?.board || null
  const rightCoverage = chatRuntime?.coverageStatus || null

  const renderRightDetail = () => {
    if (!activeTeam) {
      return (
        <div className="tg10-right-empty">
          <BloubAvatar size={52} state="idle" label="专家团" />
          <b>选择一个团队</b>
          <p>从左侧打开团队群聊或成员私聊，右侧会显示模型、推理强度、对话线程、建议问题与团队地图。</p>
          <Btn size="sm" variant="primary" onClick={() => { go('map'); setInspectorOpen(false) }} icon={<MapIcon size={12} />}>打开团队地图</Btn>
        </div>
      )
    }
    const team = activeTeam
    const lead = team.members.find((member) => member.id === team.leadAgentId) || team.members[0]
    const last = runStats.get(team.id)?.last
    const threads = threadRowsOf(team)
    const live = chatRuntime
    const liveState = live?.runState || (last ? { label: RUN_TONE[last.status]?.label || '完成', tone: last.status === 'error' ? 'error' : last.status === 'partial' ? 'paused' : 'done' } : { label: '待命', tone: '' })
    const lastChars = last
      ? String(last.synthesis || '').length + (last.agentOutputs || []).reduce((sum, output) => sum + String(output.output || '').length, 0)
      : 0
    const tokens = live?.costTokens || estimateTokens(lastChars)
    const calls = live?.callCount || ((last?.agentOutputs || []).length || 0)
    const controls = live?.controls || {}
    const memberState = controls.memberState || null
    const canStop = Boolean(live && (live.sending || live.paused || live.queue?.length))
    return (
      <>
        <section className="tg10-profile">
          <BloubAvatar size={54} state={live?.sending ? 'working' : 'idle'} label={team.name} />
          <div className="tg10-profile-id">
            <h2>{team.name}</h2>
            <div className="tg10-profile-sub">
              <span className={`tg10-badge is-${statusOf(team).tone}`}>{statusOf(team).label}</span>
              <span>{team.members.length} 位专家 · {team.preset ? '预设' : '自定义'}</span>
            </div>
          </div>
          <p>{team.goal || '还没有写团队目标。编辑团队时写一句，所有成员每轮都会读到。'}</p>
          <div className="tg10-profile-actions">
            <Btn size="sm" variant="primary" onClick={() => openChat(team)} icon={<MessageCircle size={11} />}>群聊</Btn>
            {activeSupervisor ? <Btn size="sm" variant="ghost" onClick={() => openSupervisor(team)} icon={<Bot size={11} />}>大总管</Btn> : null}
            <Btn size="sm" variant="ghost" onClick={() => openBrowser(team)} icon={<Globe2 size={11} />}>浏览器</Btn>
            <Btn size="sm" variant="ghost" onClick={() => openSandbox(team)} icon={<Settings2 size={11} />}>沙箱</Btn>
            <Btn size="sm" variant="ghost" onClick={() => startRun(team)} disabled={!team.members.length || busyTeam === team.id} icon={<Zap size={11} />}>协作</Btn>
            <IconBtn label="编辑团队" onClick={() => openEdit(team)}><Settings2 size={12} /></IconBtn>
            <IconBtn label="删除团队" onClick={() => setDeleteTarget(team)}><Trash2 size={12} /></IconBtn>
          </div>
        </section>

        <section className="tg10-card tg10-runbox">
          <header>
            <span className="tg10-card-title">运行状态</span>
            <span className={`tg10-run-chip ${liveState.tone || ''}`}><i aria-hidden="true" />{liveState.label}</span>
          </header>
          <div className="tg10-run-metrics">
            <span><b>≈ {formatTokens(tokens)}</b><small>tok 估算</small></span>
            <span><b>{calls}</b><small>次调用</small></span>
            <span><b>{live?.queue?.length || 0}</b><small>排队</small></span>
            <span><b>{live?.failedNames?.length || (last?.agentOutputs || []).filter((output) => output.error).length}</b><small>失败</small></span>
          </div>
          <div className="tg10-meter" aria-hidden="true">
            <i style={{ width: `${Math.min(100, Math.round(tokens / 240))}%` }} />
          </div>
          {live?.partialRound || last?.status === 'partial' ? (
            <div className="tg10-inline-note is-partial" role="status">部分完成：其余成员的产出与合并结论已保留。</div>
          ) : null}
          {live?.failedNames?.length ? (
            <div className="tg10-failed-list">
              <span>失败成员 · 可单独重跑</span>
              {live.failedNames.slice(0, 4).map((name) => {
                const member = team.members.find((item) => item.name === name) || { name, role: '' }
                return (
                  <button key={name} type="button" onClick={() => controls.rerun?.(member)} title={`让 ${name} 单独重跑本轮`}>
                    <RotateCcw size={9} /> {name}
                  </button>
                )
              })}
            </div>
          ) : null}
          <div className="tg10-run-actions">
            {live?.sending ? <button type="button" onClick={() => controls.pause?.()}><Pause size={10} /> 暂停</button> : null}
            {!live?.sending && live?.paused ? <button type="button" onClick={() => controls.resume?.()}><Play size={10} /> 继续</button> : null}
            {canStop ? <button type="button" className="is-danger" onClick={() => controls.stop?.()}><Square size={9} /> 停止</button> : null}
            {last && (last.status === 'error' || last.status === 'partial') ? (
              <button type="button" onClick={() => startRun(team, last.task || '')}><RotateCcw size={10} /> 重试上轮</button>
            ) : null}
            <button type="button" onClick={() => startRun(team)} disabled={!team.members.length}><Wand2 size={10} /> 新协作</button>
          </div>
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">模型与推理</span><span className="tg10-card-hint">真实配置</span></header>
          <div className="tg10-fact-row"><span>模型</span><b title={modelSummaryOf(team)}>{modelSummaryOf(team)}</b></div>
          <div className="tg10-fact-row">
            <span>推理强度</span>
            <b>{reasoningLabel}</b>
            <small>{Number.isFinite(temperature) ? `temperature ${temperature} · 全局设置` : '尚未配置采样温度'}</small>
          </div>
          <div className="tg10-fact-row"><span>主 agent</span><b>{lead?.name || '未指定'}</b><small>负责路由与合并</small></div>
          <div className="tg10-fact-row">
            <span>调度</span>
            <b>全局大总管</b>
            <small><button type="button" className="tg10-inline-link" onClick={() => window.dispatchEvent(new Event('coisle:supervisor-open'))}>打开统一调度入口</button> · 由它决定派给哪个团队</small>
          </div>
          <div className="tg10-fact-row"><span>协作</span><b>{runStats.get(team.id)?.count || 0} 次</b><small>{last ? `最近 ${relativeTime(last.at) || '刚刚'}` : '还没有协作记录'}</small></div>
          <details className="tg10-more">
            <summary>团队约定与主 agent 规则</summary>
            <p>{team.instructions || '还没有团队约定。编辑团队时补充一次，所有成员每轮都会读到。'}</p>
            {team.members.map((member) => (
              <div key={member.id} className="tg10-more-member">
                <b>{member.name}</b>
                <small>{member.instructions || member.role || '没有角色指令'}</small>
              </div>
            ))}
          </details>
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">对话</span><span className="tg10-card-hint">{threads.length} 个线程</span></header>
          <div className="tg10-thread-list">
            {threads.map((row) => {
              const pinned = row.summary?.pinned === true
              const archived = row.summary?.archived === true
              const paused = Boolean(row.member && !row.member.supervisor && memberState?.muted?.includes(row.member.id))
              return (
                <div key={row.key} className={`tg10-thread-row${row.active ? ' is-active' : ''}`}>
                  <button type="button" className="tg10-thread-main" onClick={() => openThreadRow(team, row)}>
                    {row.member
                      ? <AgentAvatar name={row.member.name} role={row.member.role} size={20} status="online" />
                      : <BloubAvatar size={20} state="idle" label="团队群聊" />}
                    <span className="tg10-thread-copy">
                      <b>{row.label}{row.member && row.member.id === lead?.id ? <em>主</em> : null}</b>
                      <small title={row.summary?.last?.content || row.scope}>
                        {paused ? '已暂停 @everyone' : archived ? '已归档' : row.summary?.last?.content ? firstLine(row.summary.last.content, 36) : row.scope}
                      </small>
                    </span>
                    {row.summary?.unread ? <span className="tg10-unread-badge">{row.summary.unread > 9 ? '9+' : row.summary.unread}</span> : null}
                    <span className="tg10-thread-count">{row.summary?.count || 0}</span>
                  </button>
                  <div className="tg10-thread-acts">
                    {row.member && !row.member.supervisor && controls.rerun ? (
                      <button type="button" onClick={() => controls.rerun(row.member)} title={`让 ${row.member.name} 单独重跑本轮`} aria-label={`重跑 ${row.member.name}`}>
                        <RotateCcw size={9} />
                      </button>
                    ) : null}
                    {row.member && !row.member.supervisor && memberState ? (
                      <button type="button" className={paused ? 'is-on' : ''} onClick={() => memberState.togglePause(row.member)} title={paused ? '恢复参与 @everyone' : '暂停参与 @everyone'} aria-label={paused ? '恢复参与' : '暂停参与'}>
                        {paused ? <Play size={9} /> : <Pause size={9} />}
                      </button>
                    ) : null}
                    <button type="button" className={pinned ? 'is-on' : ''} onClick={() => patchThreadMeta(team, row.member?.id || '', { pinned: !pinned })} title={pinned ? '取消置顶' : '置顶线程'} aria-label={pinned ? '取消置顶' : '置顶线程'}>
                      <Pin size={9} />
                    </button>
                    <button type="button" onClick={() => patchThreadMeta(team, row.member?.id || '', { archived: !archived })} title={archived ? '恢复线程' : '归档线程'} aria-label={archived ? '恢复线程' : '归档线程'}>
                      {archived ? <ArchiveRestore size={9} /> : <Archive size={9} />}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">建议问题</span><span className="tg10-card-hint">点击插入输入框</span></header>
          <div className="tg10-suggest-list">
            {PROMPT_SUGGESTIONS.map((item) => (
              <button key={item.label} type="button" onClick={() => injectPrompt(item.text)}>
                <Sparkles size={10} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">团队地图</span><span className="tg10-card-hint">{team.members.length} 个节点</span></header>
          <div className="tg10-mini-map">
            <button type="button" className="tg10-mini-node is-lead" onClick={() => openChat(team)}>
              <AgentAvatar name={lead?.name || '主 agent'} role="主 agent" size={18} status="online" />
              <b>{lead?.name || '主 agent'}</b>
            </button>
            <div className="tg10-mini-trunk" aria-hidden="true" />
            <div className="tg10-mini-members">
              {team.members.map((member) => (
                <button key={member.id} type="button" className="tg10-mini-node" onClick={() => openChat(team, member)} title={member.role}>
                  <AgentAvatar name={member.name} role={member.role} size={18} />
                  <b>{member.name}</b>
                </button>
              ))}
            </div>
          </div>
          <button type="button" className="tg10-link-btn" onClick={() => { go('map'); setInspectorOpen(false) }}>
            打开完整团队地图
          </button>
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">通知</span><span className="tg10-card-hint">{runStats.get(team.id)?.count || 0} 条</span></header>
          <div className="tg10-feed">
            {(runs.filter((run) => run.teamId === team.id).slice(0, 4)).map((run) => {
              const meta = RUN_TONE[run.status] || RUN_TONE.done
              return (
                <button key={run.id} type="button" className="tg10-feed-row" onClick={() => showRun(run)}>
                  <span className={`tg10-feed-dot is-${meta.tone}`} />
                  <span><b>{firstLine(run.task, 34) || '（没有任务描述）'}</b><small>{meta.label} · {relativeTime(run.at) || '刚刚'}</small></span>
                </button>
              )
            })}
            {!runs.some((run) => run.teamId === team.id) ? <div className="tg10-card-empty">还没有协作记录。</div> : null}
          </div>
        </section>
      </>
    )
  }

  const renderRightBoard = () => {
    if (!activeTeam) return <div className="tg10-right-empty"><Archive size={24} /><b>还没有打开团队</b><p>打开群聊后，共享黑板会显示主张、决策、产出与分歧。</p></div>
    if (!rightBoard) return <div className="tg10-right-empty"><Archive size={24} /><b>黑板尚未加载</b><p>进入团队群聊或私聊后，右侧会按「主张 · 决策 · 产出 · 分歧」自动归档。</p><Btn size="sm" variant="ghost" onClick={() => openChat(activeTeam)} icon={<MessageCircle size={11} />}>打开群聊</Btn></div>
    const counts = {
      claims: rightBoard.claims?.length || 0,
      decisions: rightBoard.decisions?.length || 0,
      artifacts: rightBoard.artifacts?.length || 0,
      dissent: rightBoard.disagreements?.length || 0,
    }
    return (
      <>
        <div className="tg10-board-stats">
          <span><b>{counts.claims}</b><small>主张</small></span>
          <span><b>{counts.decisions}</b><small>决策</small></span>
          <span><b>{counts.artifacts}</b><small>产出</small></span>
          <span className={counts.dissent ? 'is-warn' : ''}><b>{counts.dissent}</b><small>分歧</small></span>
        </div>
        {rightCoverage ? <div className={`tg10-inline-note ${rightCoverage.tone === 'is-error' ? 'is-error' : rightCoverage.tone === 'is-partial' ? 'is-partial' : 'is-ok'}`}>{rightCoverage.label}</div> : null}
        <section className="tg10-card">
          <header><span className="tg10-card-title">主张</span><span className="tg10-card-hint">只提炼，不改写</span></header>
          {(rightBoard.claims || []).slice(0, 8).map((claim, index) => (
            <article key={`${claim.author}_${index}`} className={`tg-claim is-${claim.tone}`}>
              <div className="tg-claim-top">
                <span className="tg-claim-author">{claim.author}</span>
                <span className="tg-claim-tag">{CLAIM_TONE_LABEL[claim.tone]}</span>
              </div>
              <p>{claim.text}</p>
            </article>
          ))}
          {!counts.claims ? <div className="tg10-card-empty">还没有提炼出主张。</div> : null}
        </section>
        <section className="tg10-card">
          <header><span className="tg10-card-title">决策</span><span className="tg10-card-hint">{counts.decisions}</span></header>
          {(rightBoard.decisions || []).slice(0, 6).map((decision, index) => (
            <div key={`${decision.author}_${index}`} className={`tg-decision${decision.meta === '已完成' ? ' is-done' : ''}`}>
              <span className="tg-decision-mark">✓</span>
              <div>
                <p>{decision.text}</p>
                <small>{decision.author} · {decision.meta}</small>
              </div>
            </div>
          ))}
          {!counts.decisions ? <div className="tg10-card-empty">还没有可执行的决策。</div> : null}
        </section>
        <section className="tg10-card">
          <header><span className="tg10-card-title">产出</span><span className="tg10-card-hint">{counts.artifacts}</span></header>
          {(rightBoard.artifacts || []).slice(0, 4).map((artifact) => (
            <div key={artifact.key} className="tg10-artifact-row">
              <b title={artifact.title}>{artifact.title}</b>
              <small>{artifact.meta} · {relativeTime(artifact.at) || '刚刚'}</small>
              <p>{firstLine(artifact.text, 110)}</p>
            </div>
          ))}
          {!counts.artifacts ? <div className="tg10-card-empty">还没有可入库的产出。</div> : null}
        </section>
        <section className="tg10-card">
          <header><span className="tg10-card-title">分歧</span><span className="tg10-card-hint">不会被自动合并</span></header>
          {(rightBoard.disagreements || []).slice(0, 5).map((item, index) => (
            <div key={`${item.author}_${index}`} className="tg10-dissent-row">
              <b>{item.author}</b>
              <p>{item.text}</p>
            </div>
          ))}
          {!counts.dissent ? <div className="tg10-card-empty">没有检测到显式分歧。「未统一」不等于「没有分歧」。</div> : null}
        </section>
      </>
    )
  }

  const renderRightApps = () => {
    const teamSkillIds = activeTeam?.skillIds || []
    const teamSkills = teamSkillIds.map((id) => skills.find((skill) => skill.id === id)).filter(Boolean)
    const workspaceSkills = skills.filter((skill) => !teamSkillIds.includes(skill.id))
    return (
      <>
        <section className="tg10-card">
          <header><span className="tg10-card-title">技能 / 插件市场</span><span className="tg10-card-hint">公开仓库</span></header>
          <div className="tg10-app-row">
            <span className="tg10-app-glyph is-on"><Package size={12} /></span>
            <span><b>发现并安装</b><small>按关键词检索或粘贴链接安装；只读 README，不执行仓库代码。</small></span>
            <button type="button" className="tg10-link-btn" onClick={() => setMarketOpen(true)}>打开市场</button>
          </div>
          <div className="tg10-app-row">
            <span className="tg10-app-glyph is-on"><Plug size={12} /></span>
            <span><b>独立沙箱</b><small>模型 / MCP / 技能 / 插件按 Bot 勾选，不跳设置页。</small></span>
            <button type="button" className="tg10-link-btn" onClick={() => openSandbox(activeTeam)}>打开沙箱</button>
          </div>
          <div className="tg10-app-row">
            <span className="tg10-app-glyph is-on"><Globe2 size={12} /></span>
            <span><b>Bot 浏览器</b><small>每个 Bot 自己的检索与读页会话，可带回群聊。</small></span>
            <button type="button" className="tg10-link-btn" onClick={() => openBrowser(activeTeam)}>打开浏览器</button>
          </div>
        </section>
        <section className="tg10-card">
          <header><span className="tg10-card-title">团队技能</span><span className="tg10-card-hint">{teamSkills.length} 已挂载</span></header>
          {teamSkills.map((skill) => (
            <div key={skill.id} className="tg10-app-row">
              <span className={`tg10-app-glyph${skill.enabled ? ' is-on' : ''}`}><Sparkles size={12} /></span>
              <span><b>{skill.name}</b><small>{skill.source === 'github' ? 'GitHub 技能' : '本地技能'} · {skill.description || '无描述'}</small></span>
              <em>{skill.enabled ? '启用' : '停用'}</em>
            </div>
          ))}
          {!teamSkills.length ? <div className="tg10-card-empty">这个团队还没有挂载技能。团队技能会进入所有成员的提示词。</div> : null}
          {activeTeam ? <button type="button" className="tg10-link-btn" onClick={() => openSandbox(activeTeam)}>在沙箱里为每个 Bot 勾选技能</button> : null}
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">应用 · MCP</span><span className="tg10-card-hint">{mcpServers.filter((server) => server.enabled !== false).length}/{mcpServers.length} 启用</span></header>
          {mcpServers.map((server) => {
            const target = (() => {
              if (server.transport === 'stdio') return 'stdio · 本地命令'
              try { return `${server.transport || 'http'} · ${new URL(server.url).host}` } catch { return server.transport || 'MCP Server' }
            })()
            return (
              <div key={server.id} className="tg10-app-row">
                <span className={`tg10-app-glyph${server.enabled !== false ? ' is-on' : ''}`}><Plug size={12} /></span>
                <span>
                  <b>{server.name}</b>
                  <small>{target}</small>
                </span>
                <em>{server.enabled !== false ? '配置启用' : '配置停用'}</em>
              </div>
            )
          })}
          {!mcpServers.length ? (
            <div className="tg10-card-empty">
              还没有连接 MCP Server。这里不会显示伪造的连接状态；导入后才会出现在列表中。
            </div>
          ) : null}
          <button type="button" className="tg10-link-btn" onClick={() => openSandbox(activeTeam)}>在团队沙箱里选择 / 添加 MCP</button>
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">工作区技能</span><span className="tg10-card-hint">{workspaceSkills.length} 个未挂载</span></header>
          {workspaceSkills.slice(0, 8).map((skill) => (
            <div key={skill.id} className="tg10-app-row is-muted">
              <span className={`tg10-app-glyph${skill.enabled ? ' is-on' : ''}`}><Sparkles size={12} /></span>
              <span><b>{skill.name}</b><small>{skill.description || '未挂载到当前团队'}</small></span>
              <em>{skill.enabled ? '可用' : '停用'}</em>
            </div>
          ))}
          {!workspaceSkills.length ? <div className="tg10-card-empty">没有其他工作区技能。</div> : null}
          <button type="button" className="tg10-link-btn" onClick={() => setMarketOpen(true)}>安装更多技能</button>
        </section>

        <section className="tg10-card">
          <header><span className="tg10-card-title">搜索与记忆</span></header>
          <div className="tg10-app-row">
            <span className="tg10-app-glyph is-on"><Search size={12} /></span>
            <span><b>本地资料检索</b><small>群聊中由「资料」开关控制，检索你的笔记、闪卡与经验</small></span>
          </div>
          <div className="tg10-app-row">
            <span className="tg10-app-glyph is-on"><Bot size={12} /></span>
            <span><b>长期记忆</b><small>由「记忆」开关控制，只读取你自己的记忆</small></span>
          </div>
        </section>
      </>
    )
  }

  const renderRightRuns = () => {
    const list = runs.filter((run) => !activeTeam || run.teamId === activeTeam.id).slice(0, 10)
    return (
      <>
        <section className="tg10-card">
          <header><span className="tg10-card-title">{activeTeam ? `${activeTeam.name} · 协作` : '全部协作'}</span><span className="tg10-card-hint">{list.length}</span></header>
          {list.map((run) => {
            const meta = RUN_TONE[run.status] || RUN_TONE.done
            return (
              <div key={run.id} className="tg10-run-row">
                <button type="button" className="tg10-run-row-main" onClick={() => showRun(run)}>
                  <span className={`tg10-feed-dot is-${meta.tone}`} />
                  <span>
                    <b>{firstLine(run.task, 38) || '（没有任务描述）'}</b>
                    <small>{meta.label} · {relativeTime(run.at) || '刚刚'} · {(run.agentOutputs || []).length} 位成员</small>
                  </span>
                </button>
                {(run.status === 'error' || run.status === 'partial') ? (
                  <button
                    type="button"
                    className="tg10-run-retry"
                    title="用同一个任务重试"
                    onClick={() => startRun(teamForRun(run) || activeTeam, run.task || '')}
                  >
                    <RotateCcw size={10} />
                  </button>
                ) : null}
              </div>
            )
          })}
          {!list.length ? <div className="tg10-card-empty">还没有协作记录。</div> : null}
        </section>
      </>
    )
  }

  const renderRightSettings = () => {
    if (!activeTeam) {
      return <div className="tg10-right-empty"><Settings2 size={24} /><b>先打开一个团队</b><p>团队沙箱按 Bot 保存模型、MCP、技能、插件与浏览器开关。</p><Btn size="sm" variant="ghost" onClick={() => go('map')} icon={<MapIcon size={11} />}>打开团队地图</Btn></div>
    }
    return (
      <>
        {appsError ? <div className="tg10-inline-note is-error" role="alert">{appsError}</div> : null}
        {appsLoading && !appsCatalog ? <div className="tg10-card-empty is-roomy"><Spinner size={13} /> 正在读取团队应用目录…</div> : null}
        <TeamSandbox
          team={{ ...activeTeam, members: (sandboxCatalog.members?.length ? sandboxCatalog.members.map((item) => ({ ...activeTeam.members.find((member) => member.id === item.id), ...item })) : activeTeam.members) }}
          catalog={sandboxCatalog}
          onUpdateTeam={saveTeamSandbox}
          onToast={showToast}
          onOpenMember={(member) => openChat(activeTeam, member)}
          onOpenMarket={() => setMarketOpen(true)}
          onAddMcp={addMcpInline}
        />
      </>
    )
  }

  const renderRightBrowser = () => {
    if (!activeTeam) {
      return <div className="tg10-right-empty"><Globe2 size={24} /><b>先打开一个团队</b><p>每个 Bot 有自己的浏览器会话；检索、读页、带来源回群聊都在团队页内完成。</p><Btn size="sm" variant="ghost" onClick={() => go('map')} icon={<MapIcon size={11} />}>打开团队地图</Btn></div>
    }
    const browserMembers = [
      ...(activeTeam.supervisor?.enabled === false ? [] : [supervisorOf(activeTeam)]),
      ...activeTeam.members,
    ].filter(Boolean)
    return (
      <TeamBrowser
        team={activeTeam}
        members={browserMembers}
        activeMemberId={activeMemberId || ''}
        activity={chatRuntime?.toolActivity || []}
        focusSignal={browserSignal}
        onToast={showToast}
        onSendToChat={(text, options = {}) => {
          setCenterMode('chat')
          setPromptSignal({ id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text })
          if (options.memberId) {
            setChatRoute({ id: `route_${Date.now()}`, teamId: activeTeam.id, memberId: options.memberId, dm: true, prompt: '' })
          }
          setMobileCenter(true)
          setInspectorOpen(false)
        }}
      />
    )
  }

  const rightBody = rightTab === 'board' ? renderRightBoard()
    : rightTab === 'apps' ? renderRightApps()
      : rightTab === 'runs' ? renderRightRuns()
        : rightTab === 'settings' ? renderRightSettings()
          : rightTab === 'browser' ? renderRightBrowser()
            : renderRightDetail()

  const renderPageHead = (kicker, title, desc) => (
    <header className="tg10-page-head">
      <div>
        <button type="button" className="tg10-mobile-back" onClick={() => { setMobileCenter(false); setCenterMode('map') }} aria-label="返回列表">
          <ChevronDown size={14} className="tg10-back-icon" />
        </button>
        <div className="tg10-kicker">{kicker}</div>
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      <div className="tg10-page-actions">
        <button type="button" className={`tg10-refresh${loadState === 'loading' ? ' is-loading' : ''}`} onClick={reloadTeams} disabled={loadState === 'loading'} title="刷新团队与协作记录">
          <RefreshCw size={12} /> 刷新
        </button>
        <button type="button" className="tg10-inspector-btn" onClick={() => setInspectorOpen(true)} title="打开详情面板">
          <PanelRight size={12} /> 详情
        </button>
        <Btn size="sm" variant="ghost" onClick={createAgentTeam} icon={<Sparkles size={12} />}>主 Agent 建群</Btn>
        <Btn size="sm" variant="primary" onClick={() => window.dispatchEvent(new Event('coisle:supervisor-open'))} icon={<Bot size={12} />}>找大总管</Btn>
        <Btn size="sm" variant="ghost" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }} icon={<Plus size={12} />}>新建团队</Btn>
      </div>
    </header>
  )

  const renderMapPage = () => (
    <div className="tg10-page">
      {renderPageHead('WORKBENCH · TEAM MAP', '团队工作台', '按团队分组展示机器人、主 agent 与协作关系。点团队进入群聊，点成员进入私聊。')}
      <div className="tg10-stat-row">
        <span><b>{teamsList.length}</b><small>专家团</small></span>
        <span><b>{memberCount}</b><small>成员席位</small></span>
        <span className={runningCount ? 'is-live' : attentionCount ? 'is-live' : ''}><b>{runningCount || attentionCount}</b><small>{runningCount ? '运行中' : '需处理'}</small></span>
        <span className={unreadTotal ? 'is-live' : ''}><b>{unreadTotal}</b><small>未读消息</small></span>
      </div>
      {loadState === 'loading' && !teamsList.length ? (
        <div className="tg10-map-grid" aria-busy="true">
          {[0, 1, 2, 3].map((key) => <div key={key} className="tg10-skel-card"><i /><i /><i /><i /></div>)}
        </div>
      ) : visibleTeams.length ? (
        <div className="tg10-map-grid">
          {visibleTeams.map((team) => (
            <TeamMapCard
              key={team.id}
              team={team}
              status={statusOf(team)}
              lastRun={runStats.get(team.id)?.last || null}
              unread={unreadOfTeam(team.id)}
              chatCount={chatCountOf(team.id)}
              runCount={runStats.get(team.id)?.count || 0}
              onOpenTeam={openChat}
              onOpenMember={openChat}
              onOpenSupervisor={openSupervisor}
            />
          ))}
        </div>
      ) : (
        <div className="tg10-empty">
          <div className="tg10-empty-icon">{normalizedQuery ? <Search size={18} /> : <MapIcon size={18} />}</div>
          <b>{normalizedQuery ? '没有匹配的团队' : '还没有专家团'}</b>
          <p>{normalizedQuery ? `没有找到包含「${query.trim()}」的团队。` : '从模板一键建队，或自己定义专家与职责。建好后点团队进入群聊。'}</p>
          {normalizedQuery
            ? <Btn size="sm" variant="ghost" onClick={() => setQuery('')} icon={<X size={12} />}>清空搜索</Btn>
            : <Btn size="sm" variant="primary" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }} icon={<Plus size={12} />}>创建专家团</Btn>}
        </div>
      )}
      {presets.length ? (
        <section className="tg10-presets">
          <div className="tg10-section-head"><span>从模板开始</span><span>{presets.length} 个预设</span></div>
          <div className="tg10-preset-grid">
            {presets.map((preset) => (
              <button key={preset.key} type="button" className="tg10-preset-card" onClick={() => applyPreset(preset)}>
                <span className="tg10-preset-icon"><Sparkles size={12} /></span>
                <span><b>{preset.name}</b><small>{preset.goal}</small></span>
                <em>{preset.members.length} 位 · 使用</em>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )

  const renderInboxPage = () => (
    <div className="tg10-page">
      {renderPageHead('INBOX · ENGINEERING', '收件箱', '未读消息、失败/部分完成的协作、待处理任务都集中在这里；已完成收件箱单独列出。')}
      <section className="tg10-panel">
        <div className="tg10-section-head">
          <span>需要处理</span>
          <span>{inboxFeed.length} 项</span>
        </div>
        {inboxFeed.length ? inboxFeed.map((item) => (
          <button
            key={item.key}
            type="button"
            className="tg10-inbox-item"
            onClick={() => {
              if (item.kind === 'run') showRun(item.run)
              else if (item.team) openChat(item.team, item.member)
            }}
          >
            <span className={`tg10-inbox-kind is-${item.kind}`}>
              {item.kind === 'run' ? <AlertCircle size={12} /> : item.kind === 'task' ? <Clock3 size={12} /> : <Inbox size={12} />}
            </span>
            <span className="tg10-inbox-copy"><b>{item.title}</b><small>{item.detail}</small></span>
            <span className="tg10-inbox-meta">{item.meta}<small>{relativeTime(item.at) || '刚刚'}</small></span>
          </button>
        )) : (
          <div className="tg10-card-empty is-roomy"><CheckCircle2 size={16} /> 没有需要处理的通知。未读消息、失败协作与待办任务会出现在这里。</div>
        )}
      </section>
      <section className="tg10-panel">
        <div className="tg10-section-head"><span>已完成</span><span>{doneRuns.length} 条</span></div>
        {doneRuns.slice(0, 10).map((run) => (
          <button key={run.id} type="button" className="tg10-inbox-item is-done" onClick={() => showRun(run)}>
            <span className="tg10-inbox-kind is-done"><CheckCircle2 size={12} /></span>
            <span className="tg10-inbox-copy"><b>{teamForRun(run)?.name || run.teamName || '专家团'} · {firstLine(run.task, 40) || '协作完成'}</b><small>{firstLine(run.synthesis, 90) || '合并结论已生成'}</small></span>
            <span className="tg10-inbox-meta">完成<small>{relativeTime(run.at) || '刚刚'}</small></span>
          </button>
        ))}
        {!doneRuns.length ? <div className="tg10-card-empty is-roomy"><Archive size={16} /> 还没有已完成的协作。</div> : null}
      </section>
    </div>
  )

  const renderRunsPage = () => (
    <div className="tg10-page">
      {renderPageHead('RUNS · COST & CONTROL', '协作记录', '每次协作的成员产出、失败与部分成功都保留；成本为字符估算，不是真实计费。')}
      <div className="tg10-filter-row" role="tablist" aria-label="协作筛选">
        {[['all', '全部', runs.length], ['attention', '需处理', attentionRuns.length], ['done', '已完成', doneRuns.length]].map(([key, label, count]) => (
          <button key={key} type="button" role="tab" aria-selected={runFilter === key} className={runFilter === key ? 'is-on' : ''} onClick={() => setRunFilter(key)}>
            {label} <span>{count}</span>
          </button>
        ))}
      </div>
      {filteredRuns.length ? (
        <div className="tg10-run-list">
          {filteredRuns.map((run) => <RunCard key={run.id} run={run} onNavigate={onNavigate} />)}
        </div>
      ) : (
        <div className="tg10-empty">
          <div className="tg10-empty-icon"><Clock3 size={18} /></div>
          <b>{runFilter === 'attention' ? '没有失败或部分完成的协作' : '还没有协作记录'}</b>
          <p>{runFilter === 'attention' ? '所有已记录的协作都完整返回了。' : '选择一个团队，写下任务，主 agent 会先组队再合并。'}</p>
          {runFilter === 'attention' ? <Btn size="sm" variant="ghost" onClick={() => setRunFilter('all')}>查看全部</Btn> : null}
        </div>
      )}
      {activeRun && runFilter === 'all' ? <div className="tg10-run-note">共 {runs.length} 条记录 · 最多保留 30 条 · 最近一条 {relativeTime(activeRun.at) || '刚刚'}</div> : null}
    </div>
  )

  const centerPage = centerMode === 'inbox' ? renderInboxPage() : centerMode === 'runs' ? renderRunsPage() : renderMapPage()

  return (
    <div className={`teams-view tg10-view${centerMode === 'chat' ? ' is-chat-open' : ''}${mobileCenter ? ' is-mobile-center' : ''}${inspectorOpen ? ' is-inspector' : ''}${rightTab === 'settings' || rightTab === 'browser' ? ' is-wide-right' : ''}`}>
      <aside className="tg10-left" aria-label="专家团与收件箱">
        <div className="tg10-brand">
          <BloubAvatar size={30} state="idle" label="专家团" />
          <div className="tg10-brand-copy">
            <b>专家团</b>
            <span>TEAM WORKBENCH</span>
          </div>
          <button type="button" className="tg10-brand-add" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }} title="新建团队" aria-label="新建团队">
            <Plus size={14} />
          </button>
        </div>
        <div className="tg10-left-search">
          <Search size={12} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索团队、成员或目标" aria-label="搜索团队、成员或目标" />
          {query ? <button type="button" onClick={() => setQuery('')} aria-label="清空搜索"><X size={10} /></button> : null}
        </div>

        <nav className="tg10-nav" aria-label="工作台导航">
          <button type="button" className={centerMode === 'map' ? 'is-on' : ''} onClick={() => go('map')}>
            <LayoutGrid size={12} /> 工作台 <span>{teamsList.length}</span>
          </button>
          <button type="button" className={centerMode === 'inbox' ? 'is-on' : ''} onClick={() => go('inbox')}>
            <Inbox size={12} /> 收件箱 {inboxFeed.length ? <em>{inboxFeed.length > 99 ? '99+' : inboxFeed.length}</em> : null}
          </button>
          <button type="button" className={centerMode === 'runs' ? 'is-on' : ''} onClick={() => go('runs')}>
            <Clock3 size={12} /> 协作记录 <span>{runs.length}</span>
          </button>
        </nav>

        {offline ? <div className="tg10-left-alert"><Bot size={11} /> 离线模式：群聊与协作需要连接服务端。</div> : null}
        {refreshError ? (
          <div className="tg10-left-alert is-error" role="alert">
            <AlertCircle size={11} />
            <span>{teamsList.length ? '刷新失败，展示缓存数据。' : refreshError}</span>
            <button type="button" onClick={reloadTeams}>重试</button>
          </div>
        ) : null}

        <div className="tg10-left-scroll">
          {!normalizedQuery ? (
            <section className="tg10-group">
              <div className="tg10-group-head"><span>收件箱</span><span>{unreadTotal} 未读</span></div>
              <button type="button" className="tg10-inbox-quick" onClick={() => go('inbox')}>
                <span className={`tg10-quick-icon${unreadTotal ? ' is-live' : ''}`}><Inbox size={12} /></span>
                <span><b>未读消息</b><small>{unreadTotal ? `${unreadTotal} 条跨团队未读` : '全部已读'}</small></span>
                {unreadTotal ? <em>{unreadTotal > 99 ? '99+' : unreadTotal}</em> : null}
              </button>
              <button type="button" className="tg10-inbox-quick" onClick={() => go('inbox')}>
                <span className={`tg10-quick-icon${attentionCount ? ' is-warn' : ''}`}><AlertCircle size={12} /></span>
                <span><b>需要处理</b><small>{attentionCount ? `${attentionRuns.length} 失败/部分 · ${pendingTasks.length} 任务` : '没有待处理项'}</small></span>
                {attentionCount ? <em className="is-warn">{attentionCount}</em> : null}
              </button>
              <button type="button" className="tg10-inbox-quick" onClick={() => { setRunFilter('done'); go('runs') }}>
                <span className="tg10-quick-icon is-done"><CheckCircle2 size={12} /></span>
                <span><b>已完成</b><small>{doneRuns.length} 条协作记录</small></span>
                <em className="is-done">{doneRuns.length}</em>
              </button>
            </section>
          ) : null}

          <section className="tg10-group">
            <div className="tg10-group-head">
              <span>{normalizedQuery ? '搜索结果' : '团队 · 按团队分组'}</span>
              <span>{visibleTeams.length}/{teamsList.length}</span>
            </div>
            {loadState === 'loading' && !teamsList.length ? (
              <div className="tg10-left-skeleton" aria-busy="true" aria-label="正在加载团队">
                {[0, 1, 2, 3, 4].map((key) => <i key={key} />)}
              </div>
            ) : null}
            {visibleTeams.map((team) => {
              const summary = groupChatOf(team.id)
              const unread = unreadOfTeam(team.id)
              const open = !collapsedTeams[team.id]
              const isActive = chatTeam?.id === team.id
              const status = statusOf(team)
              return (
                <div key={team.id} className="tg10-team-block">
                  <div className={`tg10-team-row${isActive ? ' is-active' : ''}`}>
                    <button type="button" className="tg10-team-hit" onClick={() => openChat(team)} title={`打开 ${team.name} 群聊`}>
                      <BloubAvatar size={22} state={busyTeam === team.id ? 'working' : 'idle'} label={team.name} />
                      <span className="tg10-team-copy">
                        <b>{team.name}</b>
                        <small title={summary?.last?.content || team.goal}>
                          {summary?.last?.content ? firstLine(summary.last.content, 32) : team.goal || `${team.members.length} 位专家 · 还没有群聊`}
                        </small>
                      </span>
                      {unread ? <span className="tg10-unread-badge">{unread > 9 ? '9+' : unread}</span> : null}
                      <StatusDot tone={status.tone} label={status.label} />
                    </button>
                    <button
                      type="button"
                      className="tg10-team-delete"
                      onClick={(event) => { event.stopPropagation(); setDeleteTarget(team) }}
                      aria-label={`删除 ${team.name}`}
                      title="删除这个专家团"
                    >
                      <Trash2 size={11} />
                    </button>
                    <button
                      type="button"
                      className="tg10-team-expand"
                      onClick={() => setCollapsedTeams((current) => ({ ...current, [team.id]: open }))}
                      aria-expanded={open}
                      aria-label={open ? '收起成员' : '展开成员'}
                    >
                      <ChevronDown size={11} className={open ? 'is-open' : ''} />
                    </button>
                  </div>
                  {open ? (
                    <div className="tg10-member-list">
                      {supervisorOf(team) ? (() => {
                        const supervisor = supervisorOf(team)
                        const summary = memberChatOf(team.id, 'supervisor')
                        const active = isActive && activeMemberId === 'supervisor'
                        return (
                          <button
                            type="button"
                            className={`tg10-member-row is-supervisor${active ? ' is-active' : ''}`}
                            onClick={() => openSupervisor(team)}
                            title="和大总管对话：拆顶层任务、跨团队派单、结果回同一条对话"
                          >
                            <AgentAvatar name={supervisor.name} role={supervisor.role} size={17} status="online" />
                            <span><b>{supervisor.name}</b><small>主管 Agent · 拆单派单</small></span>
                            <em>总</em>
                            {summary?.unread ? <span className="tg10-unread-badge">{summary.unread > 9 ? '9+' : summary.unread}</span> : null}
                          </button>
                        )
                      })() : null}
                      {team.members.map((member) => {
                        const tone = memberToneOf(team, member)
                        const activeMember = isActive && activeMemberId === member.id
                        return (
                          <button
                            key={member.id}
                            type="button"
                            className={`tg10-member-row${activeMember ? ' is-active' : ''}`}
                            onClick={() => openChat(team, member)}
                            title={`和 ${member.name} 私聊 · ${member.role}`}
                          >
                            <AgentAvatar name={member.name} role={member.role} size={17} />
                            <span><b>{member.name}</b><small>{member.role || '成员'}</small></span>
                            {member.id === (team.leadAgentId || team.members[0]?.id) ? <em>主</em> : null}
                            <StatusDot tone={tone} label={tone === 'done' ? '本轮有产出' : tone === 'error' ? '本轮失败' : '待命'} />
                          </button>
                        )
                      })}
                      {!team.members.length ? <div className="tg10-member-empty">还没有成员，先编辑团队补上。</div> : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
            {!visibleTeams.length && !(loadState === 'loading' && !teamsList.length) ? (
              <div className="tg10-left-empty">
                <span>{normalizedQuery ? '没有匹配的团队。' : '还没有专家团。'}</span>
                {!normalizedQuery ? <button type="button" onClick={() => { setDraft(emptyTeam()); setEditOpen(true) }}>创建团队</button> : null}
              </div>
            ) : null}
          </section>

          {agents.length && !normalizedQuery ? (
            <section className="tg10-group">
              <div className="tg10-group-head"><span>单 Agent</span><span>{agents.length}</span></div>
              {agents.slice(0, 8).map((agent) => (
                <button key={agent.id} type="button" className="tg10-agent-row" onClick={() => onOpenAgent?.(agent)} title={agent.desc}>
                  <AgentAvatar name={agent.name} role={agent.desc} size={18} status="online" />
                  <span><b>{agent.name}</b><small>{agent.desc || '随时开始一段对话'}</small></span>
                  <MessageCircle size={11} />
                </button>
              ))}
            </section>
          ) : null}
        </div>

        <div className="tg10-left-foot">
          <button type="button" className="tg10-me" onClick={() => (activeTeam ? openSandbox(activeTeam) : onNavigate?.('settings', { section: 'models' }))}>
            <span className="tg10-me-icon"><Bot size={13} /></span>
            <span><b>{activeTeam ? `${activeTeam.name} · 沙箱` : defaultProfileName}</b><small>{mcpServers.length ? `${mcpServers.filter((server) => server.enabled !== false).length}/${mcpServers.length} MCP 可用` : '未连接 MCP'}</small></span>
            <Settings2 size={12} />
          </button>
          <div className="tg10-conn"><i className={offline ? 'is-off' : 'is-on'} />{offline ? '离线模式' : '服务端已连接'}<span>·</span><button type="button" onClick={() => (activeTeam ? openSandbox(activeTeam) : go('map'))}>{activeTeam ? '团队沙箱' : '团队'}</button></div>
        </div>
      </aside>

      <main className="tg10-center" aria-label="对话与工作台">
        <div style={{ padding: '8px 14px 0' }}><SessionOrigin kinds={['team']} onNavigate={onNavigate} /></div>
        {centerMode === 'chat' && activeTeam ? (
          <TeamChat
            key={activeTeam.id}
            team={activeTeam}
            chatSummary={groupChatOf(activeTeam.id)}
            canChat={canChat}
            runs={runs}
            embedded
            initialPrompt={chatRoute?.prompt || ''}
            initialMemberId={chatRoute && !chatRoute.dm ? chatRoute.memberId : ''}
            initialNotice={chatRoute?.notice || ''}
            initialDmMemberId={chatRoute?.dm ? chatRoute.memberId : ''}
            threadSignal={chatRoute && chatRoute.teamId === activeTeam.id ? chatRoute : null}
            promptSignal={promptSignal}
            onPromptConsumed={() => setPromptSignal(null)}
            onActiveMemberChange={handleActiveMember}
            onRuntime={handleRuntime}
            onOpenInspector={() => setInspectorOpen(true)}
            onOpenBrowser={(query) => openBrowser(activeTeam, query)}
            onBack={() => { setCenterMode('map'); setMobileCenter(false); setInspectorOpen(false); setChatRuntime(null) }}
            onRefresh={refreshTeams}
            onNavigate={onNavigate}
          />
        ) : centerPage}
      </main>

      <aside className="tg10-right" aria-label="团队详情">
        <div className="tg10-right-head">
          <div className="tg10-right-tabs" role="tablist" aria-label="详情分类">
            {[['detail', '详情'], ['board', '黑板'], ['apps', '应用'], ['settings', '沙箱'], ['browser', '浏览器'], ['runs', '运行']].map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={rightTab === key} className={rightTab === key ? 'is-on' : ''} onClick={() => { setRightTab(key); if (key === 'browser') setBrowserSignal(null) }}>
                {label}
                {key === 'board' && rightBoard ? <span>{(rightBoard.claims?.length || 0) + (rightBoard.decisions?.length || 0)}</span> : null}
                {key === 'runs' && activeTeam ? <span>{runStats.get(activeTeam.id)?.count || 0}</span> : null}
              </button>
            ))}
          </div>
          <button type="button" className="tg10-inspector-close" onClick={() => setInspectorOpen(false)} aria-label="关闭详情面板">
            <X size={13} />
          </button>
        </div>
        <div className="tg10-right-scroll">{rightBody}</div>
      </aside>

      {inspectorOpen ? <button type="button" className="tg10-inspector-veil" onClick={() => setInspectorOpen(false)} aria-label="关闭详情面板" /> : null}

      <Modal open={Boolean(runTarget)} onClose={() => setRunTarget(null)} title={`交给「${runTarget?.name || ''}」`} subtitle="所有专家会并行回答，再由主 agent 合并。会产生多次模型调用。" width={640} footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setRunTarget(null)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={executeRun} disabled={!runTask.trim()} icon={<Wand2 size={12} />}>开始协作</Btn>
        </>
      )}>
        <div className="ui-stack">
          <div className="team-run-members">
            {(runTarget?.members || []).map((member) => <span key={member.id} className="team-member-chip"><b>{member.name}</b><span>{member.role}</span></span>)}
          </div>
          <ElectricBorder speed={4} style={{ borderRadius: 16 }}>
            <div className="ui-field team-run-field">
              <span className="ui-field-label">这一轮要解决什么</span>
              <textarea className="ui-textarea" rows={5} value={runTask} onChange={(event) => setRunTask(event.target.value)} placeholder="例如：帮我把这周的数学复习安排成三天可执行的计划，并指出我最该先补的薄弱点。" autoFocus />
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
            <div className="ui-field"><span className="ui-field-label">团队名称</span><input className="ui-input" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="论文精读组" autoFocus /></div>
            <div className="ui-field"><span className="ui-field-label">团队目标</span><input className="ui-input" value={draft.goal} onChange={(event) => setDraft({ ...draft, goal: event.target.value })} placeholder="一句话说明这个团队要共同完成什么" /></div>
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
              onChange={(event) => setDraft({ ...draft, instructions: event.target.value.slice(0, 2000) })}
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
                onChange={(event) => setGhUrl(event.target.value)}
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
            {draft.members.map((member, i) => (
              <div key={member.id} className="team-member-form">
                <div className="team-member-form-head">
                  <span className="ui-mono">MEMBER {i + 1}</span>
                  <button
                    type="button"
                    className={`tc-lead-toggle${(draft.leadAgentId || draft.members[0]?.id) === member.id ? ' is-on' : ''}`}
                    aria-pressed={(draft.leadAgentId || draft.members[0]?.id) === member.id}
                    onClick={() => setDraft({ ...draft, leadAgentId: member.id })}
                    title="主 agent 负责决定每轮由谁发言，并合并结论"
                  >
                    <Bot size={11} /> 主 agent
                  </button>
                  {draft.members.length > 1 && <IconBtn label="移除成员" onClick={() => removeMember(i)}><X size={12} /></IconBtn>}
                </div>
                <div className="form-grid">
                  <div className="ui-field"><span className="ui-field-label">名字</span><input className="ui-input" value={member.name} onChange={(event) => patchMember(i, { name: event.target.value })} placeholder="问题拆解者" /></div>
                  <div className="ui-field"><span className="ui-field-label">职责</span><input className="ui-input" value={member.role} onChange={(event) => patchMember(i, { role: event.target.value })} placeholder="还原研究问题" /></div>
                </div>
                <div className="ui-field"><span className="ui-field-label">角色指令</span><textarea className="ui-textarea" rows={3} value={member.instructions} onChange={(event) => patchMember(i, { instructions: event.target.value })} placeholder="只做什么、不做什么、输出格式。" /></div>
                <div className="ui-field">
                  <span className="ui-field-label">独立模型</span>
                  <select className="ui-input" value={member.profileId || ''} onChange={(event) => patchMember(i, { profileId: event.target.value })}>
                    <option value="">跟随团队（{defaultProfileName}）</option>
                    {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {profile.model}</option>)}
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

      <TeamMarket open={marketOpen} onClose={() => setMarketOpen(false)} onToast={showToast} />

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