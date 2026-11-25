import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive, ArchiveRestore, ArrowLeft, AtSign, BookOpen, Bot, Brain, ChevronDown, Download, FilePlus2, Github, Layers3, MessageCircle, Pin, Play, Plus, Reply, RotateCcw,
  Search, Send, Sparkles, Square, StickyNote, Trash2, Wand2, Wrench, X,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import ElectricBorder from '../../components/bits/anim/ElectricBorder.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { buildMentionCatalog, buildMentionTask, prepareMentionRoute } from '../../lib/mentions.js'
import { addTeamTaskApi, clearTeamChat, deleteTeamTaskApi, getTeamChat, getTeamTasks, patchTeamChatMeta, patchTeamTaskApi, sendTeamChat, streamTeamChat } from '../../lib/api.js'
import { OutputActions, RunCard, memberTone } from './team-cards.jsx'
import ResearchDesk from './ResearchDesk.jsx'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'
import '../../components/bits/bits.css'
import '../../styles/plan-teams.css'

const THREAD_STORE_KEY = 'coisle.teamThreads.v1'
const TASK_STATUS_LABEL = { pending: '待审批', approved: '已批准', running: '执行中', done: '已完成', failed: '失败', rejected: '已拒绝' }
const threadStoreKey = (teamId, memberId = '') => `${teamId}::${memberId || 'group'}`

function readThreadStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(THREAD_STORE_KEY) || '{}')
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch { return {} }
}

function readThreadMeta(teamId, memberId = '') {
  const meta = readThreadStore()[threadStoreKey(teamId, memberId)]
  return meta && typeof meta === 'object'
    ? { draft: String(meta.draft || ''), queue: Array.isArray(meta.queue) ? meta.queue.filter((item) => typeof item === 'string' && item.trim()).slice(0, 10) : [] }
    : { draft: '', queue: [] }
}

function writeThreadMeta(teamId, memberId = '', patch = {}) {
  try {
    const store = readThreadStore()
    const key = threadStoreKey(teamId, memberId)
    const current = readThreadMeta(teamId, memberId)
    const next = { ...current, ...patch }
    if (!next.draft && !next.queue?.length) delete store[key]
    else store[key] = next
    localStorage.setItem(THREAD_STORE_KEY, JSON.stringify(store))
  } catch { /* drafts are best effort */ }
}

function TeamChat({ team, chatSummary, canChat, onBack, onRefresh, onNavigate, runs = [], initialPrompt = '', initialMemberId = '', initialNotice = '' }) {
  const { conversations, teams: teamsData, loadConversation, skills = [], config, memory = [], addMemory, deleteMemory } = useApp()
  const [dmMember, setDmMember] = useState(null)
  const activeMemberId = dmMember?.id || ''
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [input, setInput] = useState(() => initialPrompt || readThreadMeta(team.id, '').draft)
  const [queue, setQueue] = useState(() => readThreadMeta(team.id, '').queue)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(initialNotice)
  const [clearOpen, setClearOpen] = useState(false)
  const [memText, setMemText] = useState('')
  const [memBusy, setMemBusy] = useState(false)
  const [tasks, setTasks] = useState([])
  const [taskText, setTaskText] = useState('')
  const [taskBusy, setTaskBusy] = useState('')
  const [deskOpen, setDeskOpen] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [useMemory, setUseMemory] = useState(true)
  const [useLocalSearch, setUseLocalSearch] = useState(true)
  const [threadFilter, setThreadFilter] = useState('')
  const [replyMember, setReplyMember] = useState(() => initialMemberId
    ? team.members.find((member) => member.id === initialMemberId) || null
    : null)
  const [toast, showToast] = useToast()
  const scroller = useRef(null)
  const inputRef = useRef(null)
  const sendingRef = useRef(false)
  const abortRef = useRef(null)
  const activeMemberRef = useRef(activeMemberId)
  const queueRef = useRef(queue)
  const sendRef = useRef(null)
  const mentionCatalog = useMemo(() => buildMentionCatalog({ conversations, teamsData }), [conversations, teamsData])
  const mentionMatch = input.match(/(?:^|\s)@([^\s@]{0,20})$/)
  const mentionOptions = mentionMatch
    ? ['everyone', ...team.members.map((member) => member.name)]
      .filter((name) => name.toLowerCase().includes(mentionMatch[1].toLowerCase()))
      .slice(0, 6)
    : []
  const updateInput = (value) => {
    setInput(value)
    writeThreadMeta(team.id, activeMemberRef.current, { draft: value })
  }
  const updateQueue = (items) => {
    const next = items.slice(0, 10)
    queueRef.current = next
    setQueue(next)
    writeThreadMeta(team.id, activeMemberRef.current, { queue: next })
  }
  const openDm = (member) => {
    if (!member) return
    setDmMember(member)
  }
  const openGroup = () => setDmMember(null)

  useEffect(() => {
    const next = activeMemberId
    if (activeMemberRef.current === next) return
    activeMemberRef.current = next
    const meta = readThreadMeta(team.id, next)
    setInput(meta.draft)
    queueRef.current = meta.queue
    setQueue(meta.queue)
    setMessages([])
    setError('')
    setThreadFilter('')
    setReplyMember(null)
    setLoading(true)
    setDeskOpen(false)
  }, [activeMemberId, team.id])

  useEffect(() => {
    if (sending || !queue.length || !canChat) return
    const [next, ...rest] = queue
    updateQueue(rest)
    const task = sendRef.current?.(next)
    if (task && typeof task.finally === 'function') task.finally(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending, queue, canChat])

  const memberStatus = useMemo(() => {
    const status = {}
    for (const member of team.members) {
      const last = [...messages].reverse().find((message) => message.role === 'assistant' && message.name === member.name)
      if (!last) { status[member.name] = ''; continue }
      const at = Date.parse(last.at || '')
      if (!Number.isFinite(at)) { status[member.name] = '已发言'; continue }
      const minutes = Math.round((Date.now() - at) / 60000)
      status[member.name] = minutes <= 2 ? '刚刚发言' : minutes < 60 ? `${minutes} 分钟前` : '已发言'
    }
    return status
  }, [messages, team.members])

  useEffect(() => {
    let alive = true
    getTeamTasks(team.id)
      .then((data) => { if (alive) setTasks(Array.isArray(data?.tasks) ? data.tasks : []) })
      .catch(() => { /* 任务列表是增强能力，读取失败不阻断聊天 */ })
    return () => { alive = false }
  }, [team.id])

  useEffect(() => {
    let alive = true
    let inFlight = false
    const mergeMessages = (current, incoming) => {
      const byId = new Map((current || []).map((message) => [message.id, message]))
      for (const message of incoming || []) byId.set(message.id, message)
      return [...byId.values()]
    }
    const load = async (initial = false) => {
      if (inFlight || sending || document.hidden) return
      inFlight = true
      if (initial) setLoading(true)
      try {
        const data = await getTeamChat(team.id, activeMemberId)
        if (alive) {
          setMessages((prev) => mergeMessages(prev, data.chat?.messages || []))
          setError((current) => current.startsWith('未执行：') ? current : '')
        }
      } catch (err) {
        if (alive && initial) setError(err.message || (activeMemberId ? '私聊读取失败' : '群聊读取失败'))
      } finally {
        inFlight = false
        if (alive) setLoading(false)
      }
    }
    load(true)
    const timer = setInterval(() => load(false), 5000)
    const onFocus = () => load(false)
    window.addEventListener('focus', onFocus)
    return () => { alive = false; clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [team.id, activeMemberId, sending])

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, sending])

  const mention = (name) => {
    setReplyMember(team.members.find((member) => member.name === name) || null)
    setInput((prev) => {
      const base = prev.trim() ? `${prev.trim()} ` : ''
      const next = `${base}@${name} `
      writeThreadMeta(team.id, activeMemberRef.current, { draft: next })
      return next
    })
    inputRef.current?.focus()
  }

  const replyTo = (member, message = null) => {
    setReplyMember(message ? { ...member, excerpt: String(message.content || '').slice(0, 160), threadId: message.threadId || message.id } : member)
    setInput((prev) => {
      const next = `${prev.trim()}${prev.trim() ? '\n' : ''}@${member.name} `
      writeThreadMeta(team.id, activeMemberRef.current, { draft: next })
      return next
    })
    inputRef.current?.focus()
  }

  const completeMention = (name) => {
    setInput((prev) => {
      const next = prev.replace(/@[^\s@]{0,20}$/, `@${name} `)
      writeThreadMeta(team.id, activeMemberRef.current, { draft: next })
      return next
    })
    setReplyMember(team.members.find((member) => member.name === name) || null)
    inputRef.current?.focus()
  }

  const stop = () => {
    abortRef.current?.abort()
  }

  const send = async (overrideText = null) => {
    const text = String(overrideText ?? input).trim()
    if (!text) return false
    if (sendingRef.current) {
      updateQueue([...queueRef.current, text])
      updateInput('')
      showToast('已加入跟进队列，当前回复结束后自动发送', 'info')
      return false
    }
    if (!canChat) { showToast('先在设置里配置一个模型，专家团才能群聊', 'warn'); return false }
    let success = false
    sendingRef.current = true
    setSending(true)
    setError('')
    const sentMemberId = dmMember?.id || ''
    const setDraftForSent = (value) => {
      writeThreadMeta(team.id, sentMemberId, { draft: value })
      if (activeMemberRef.current === sentMemberId) setInput(value)
    }
    try {
      let task = text
      let memberId = dmMember?.id || ''
      if (!dmMember) {
        const routing = await prepareMentionRoute(text, mentionCatalog, {
          currentTeamId: team.id,
          conversations,
          loadConversation,
          contextChars: 1200,
        })
        if (!routing.ok) {
          setDraftForSent(text)
          setError(`未执行：${routing.issues.join(' ')}`)
          showToast('引用无法确定，消息未发送', 'warn')
          return false
        }
        task = buildMentionTask(routing, 1900)
        memberId = routing.memberId || replyMember?.id || ''
        setNotice(routing.warnings.join('\n'))
      } else {
        setNotice('')
      }
      setDraftForSent('')
      setReplyMember(null)
      if (activeMemberRef.current === sentMemberId) {
        setMessages((prev) => [...prev, { id: `local_${Date.now()}`, role: 'user', name: '你', content: text, at: new Date().toISOString() }])
      }
      const controller = new AbortController()
      abortRef.current = controller
      const scope = dmMember ? 'member' : 'group'
      try {
        let data
        try {
          const threadPayload = !dmMember && replyMember?.excerpt ? {
            replyTo: { id: replyMember.threadId || '', name: replyMember.name, excerpt: replyMember.excerpt },
            threadId: replyMember.threadId || '',
          } : {}
          data = await streamTeamChat(team.id, { message: task, memberId, scope, useMemory, useLocalSearch, ...threadPayload }, {
            signal: controller.signal,
            onEvent: (event, payload) => {
              if (activeMemberRef.current !== sentMemberId) return
              if (event === 'status' && payload?.note) setNotice(payload.note)
              if (event === 'message' && payload?.message) {
                setMessages((prev) => prev.some((message) => message.id === payload.message.id) ? prev : [...prev, payload.message])
              }
            },
          })
        } catch (streamErr) {
          if (streamErr?.name === 'AbortError' || streamErr?.code !== 'STREAM_UNSUPPORTED') throw streamErr
          const threadPayload = !dmMember && replyMember?.excerpt ? {
            replyTo: { id: replyMember.threadId || '', name: replyMember.name, excerpt: replyMember.excerpt },
            threadId: replyMember.threadId || '',
          } : {}
          data = await sendTeamChat(team.id, { message: task, memberId, scope, useMemory, useLocalSearch, ...threadPayload }, { signal: controller.signal })
        }
        if (activeMemberRef.current === sentMemberId) setMessages(data.chat?.messages || [])
        success = true
        const failed = (data.messages || []).filter((m) => m.role === 'system')
        if (failed.length) showToast(failed[0].content, 'warn')
        onRefresh?.()
      } catch (err) {
        if (err?.name === 'AbortError') {
          setDraftForSent(text)
          showToast('已停止本轮发言 · 已保留当前内容', 'info')
        } else {
          throw err
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null
      }
    } catch (err) {
      setDraftForSent(text)
      setError(err.message || (sentMemberId ? '私聊失败' : '群聊失败'))
      showToast(err.message || (dmMember ? '私聊失败' : '群聊失败'), 'warn')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
    return success
  }
  sendRef.current = send

  const clear = async () => {
    try {
      await clearTeamChat(team.id, activeMemberId)
      setMessages([])
      setClearOpen(false)
      onRefresh?.()
      showToast(activeMemberId ? '私聊记录已清空' : '群聊记录已清空', 'success')
    } catch (err) {
      showToast(err.message || '清空失败', 'warn')
    }
  }

  const activeSummary = (teamsData?.chats || []).find((item) => (
    item.teamId === team.id && String(item.memberId || '') === activeMemberId
  ))
  const speakers = dmMember ? [dmMember] : team.members.slice(0, 2)
  const historyCount = (activeMemberId ? activeSummary?.count : chatSummary?.count) || messages.length
  const teamRuns = runs.filter((r) => r.teamId === team.id)
  const chatMarkdown = messages.map((message) => `### ${message.name || (message.role === 'user' ? '你' : '系统')}\n\n${message.content || ''}`).join('\n\n')
  const lastRun = teamRuns[0]
  const leadName = (team.members.find((m) => m.id === team.leadAgentId) || team.members[0] || {}).name || '未指定'
  const leadId = team.leadAgentId || team.members[0]?.id || ''
  const teamSkills = (team.skillIds || []).map((id) => (skills || []).find((skill) => skill.id === id)).filter(Boolean)
  const insertPrompt = (text) => {
    updateInput(text)
    inputRef.current?.focus()
  }
  const activeTitle = dmMember ? `${dmMember.name} · 私聊` : team.name
  const profileLabelFor = (member) => {
    const own = member?.profileId ? (config?.profiles || []).find((p) => p.id === member.profileId) : null
    const active = own || (config?.profiles || []).find((p) => p.id === config?.activeProfileId)
    return active ? `${active.name} · ${active.model}` : ''
  }
  const activeModelLabel = (() => {
    if (dmMember) return profileLabelFor(dmMember)
    const labels = [...new Set(team.members.map((m) => profileLabelFor(m)).filter(Boolean))]
    if (labels.length > 1) return `混合模型 ×${labels.length}`
    return labels[0] || ''
  })()
  const botMemories = dmMember
    ? (memory || []).filter((m) => m.memberId === dmMember.id && (!m.teamId || m.teamId === team.id))
    : []
  const saveBotMemory = async () => {
    const text = memText.trim()
    if (!text || !dmMember || memBusy) return
    setMemBusy(true)
    try {
      await addMemory({
        kind: 'Fact',
        text,
        source: `专家团 · ${team.name} · ${dmMember.name}`,
        teamId: team.id,
        memberId: dmMember.id,
      })
      setMemText('')
      showToast(`已记住，仅「${dmMember.name}」可见`)
    } catch {
      showToast('保存记忆失败，请稍后再试', 'warn')
    } finally {
      setMemBusy(false)
    }
  }
  const removeBotMemory = async (id) => {
    try {
      await deleteMemory(id)
    } catch {
      showToast('删除失败，请稍后再试', 'warn')
    }
  }
  const botTasks = dmMember ? tasks.filter((task) => task.memberId === dmMember.id) : []
  const addTask = async () => {
    const text = taskText.trim()
    if (!text || !dmMember || taskBusy) return
    setTaskBusy('new')
    try {
      const data = await addTeamTaskApi(team.id, { memberId: dmMember.id, text })
      setTasks(Array.isArray(data?.tasks) ? data.tasks : [])
      setTaskText('')
      showToast('任务已加入待审批队列')
    } catch (err) {
      showToast(err.message || '添加任务失败', 'warn')
    } finally {
      setTaskBusy('')
    }
  }
  const decideTask = async (task, status) => {
    if (taskBusy) return
    setTaskBusy(task.id)
    try {
      const data = await patchTeamTaskApi(team.id, task.id, { status })
      setTasks(Array.isArray(data?.tasks) ? data.tasks : [])
    } catch (err) {
      showToast(err.message || '任务状态更新失败', 'warn')
    } finally {
      setTaskBusy('')
    }
  }
  const runTask = async (task) => {
    if (taskBusy || sendingRef.current) return
    setTaskBusy(task.id)
    try {
      const started = await patchTeamTaskApi(team.id, task.id, { status: 'running' })
      setTasks(Array.isArray(started?.tasks) ? started.tasks : [])
      const ok = await send(task.text)
      const done = await patchTeamTaskApi(team.id, task.id, {
        status: ok ? 'done' : 'failed',
        note: ok ? '' : '本轮没有成功完成，可重新执行。',
      })
      setTasks(Array.isArray(done?.tasks) ? done.tasks : [])
      if (!ok) showToast('任务未成功完成，已在队列中标记失败', 'warn')
    } catch (err) {
      showToast(err.message || '任务执行失败', 'warn')
    } finally {
      setTaskBusy('')
    }
  }
  const dropTask = async (task) => {
    if (taskBusy) return
    setTaskBusy(task.id)
    try {
      await deleteTeamTaskApi(team.id, task.id)
      setTasks((list) => list.filter((item) => item.id !== task.id))
    } catch (err) {
      showToast(err.message || '删除任务失败', 'warn')
    } finally {
      setTaskBusy('')
    }
  }
  const activeSubtitle = dmMember
    ? `PRIVATE CHAT · ${historyCount} 条消息 · 只有 ${dmMember.name} 会回答${activeModelLabel ? ` · ${activeModelLabel}` : ''}`
    : `GROUP CHAT · ${historyCount} 条消息 · ${team.members.length} 位专家${activeModelLabel ? ` · ${activeModelLabel}` : ''}`
  const chatSummaries = teamsData?.chats || []
  const summaryFor = (memberId = '') => chatSummaries.find((c) => c.teamId === team.id && String(c.memberId || '') === memberId)
  const archivedMembers = team.members.filter((m) => summaryFor(m.id)?.archived)
  const liveMembers = team.members.filter((m) => !summaryFor(m.id)?.archived)
  const orderedMembers = [
    ...liveMembers.filter((m) => summaryFor(m.id)?.pinned),
    ...liveMembers.filter((m) => !summaryFor(m.id)?.pinned),
  ]
  const patchThread = async (memberId, patch) => {
    try {
      await patchTeamChatMeta(team.id, memberId, patch)
      await onRefresh?.()
    } catch (err) {
      showToast(err.message || '线程状态更新失败', 'warn')
    }
  }
  const memberRow = (m, archived = false) => {
    const summary = summaryFor(m.id)
    const pinned = summary?.pinned === true
    const unread = Number(summary?.unread) || 0
    return (
      <div key={m.id} className={`tc-member${activeMemberId === m.id ? ' is-dm' : ''}${archived ? ' is-archived' : ''}`}>
        <button
          type="button"
          className="tc-member-hit"
          onClick={() => (dmMember || archived ? openDm(m) : mention(m.name))}
          title={archived ? `打开已归档的私聊：${m.name}` : (dmMember ? `继续和 ${m.name} 私聊` : m.instructions)}
        >
          <AgentAvatar name={m.name} role={m.role} size={32} status={memberStatus[m.name] ? 'online' : ''} />
          <span className="tc-member-id">
            <b>{m.name}{m.id === leadId ? <span className="tc-lead-badge">主</span> : null}</b>
            <small>{m.role}{memberStatus[m.name] ? ` · ${memberStatus[m.name]}` : ''}</small>
          </span>
          {unread ? <span className="tc-unread" title={`${unread} 条未读`}>{unread > 9 ? '9+' : unread}</span> : null}
          {pinned ? <Pin size={9} className="tc-pin-mark" /> : null}
          <span className={`tc-status-dot${memberStatus[m.name] ? ' is-active' : ''}`} aria-hidden="true" />
        </button>
        <span className="tc-thread-acts">
          {archived ? (
            <button type="button" className="tc-thread-act" title="恢复这段私聊" aria-label="恢复这段私聊" onClick={() => patchThread(m.id, { archived: false })}>
              <ArchiveRestore size={11} />
            </button>
          ) : (
            <>
              <button type="button" className={`tc-thread-act${pinned ? ' is-on' : ''}`} title={pinned ? '取消置顶' : '置顶私聊'} aria-label={pinned ? '取消置顶' : '置顶私聊'} onClick={() => patchThread(m.id, { pinned: !pinned })}>
                <Pin size={11} />
              </button>
              <button type="button" className="tc-thread-act" title="归档这段私聊" aria-label="归档这段私聊" onClick={() => patchThread(m.id, { archived: true })}>
                <Archive size={11} />
              </button>
            </>
          )}
        </span>
        <button type="button" className="tc-dm-btn" onClick={() => openDm(m)} title={`和 ${m.name} 私聊`} aria-label={`和 ${m.name} 私聊`}>
          <MessageCircle size={12} />
        </button>
      </div>
    )
  }
  const bentoCells = [
    {
      key: 'goal',
      glow: 'rgba(188, 90, 126, 0.3)',
      content: (
        <div className="tc-bento-cell">
          <span className="ui-mono tc-bento-k">TEAM GOAL</span>
          <b className="tc-bento-v">{team.goal || '还没有写团队目标'}</b>
          <small className="tc-bento-s">主 agent：{leadName} · {team.members.length} 位专家 · 保留分歧，不强行统一</small>
        </div>
      ),
    },
    {
      key: 'rules',
      glow: 'rgba(176, 122, 60, 0.26)',
      content: (
        <div className="tc-bento-cell">
          <span className="ui-mono tc-bento-k">团队约定 · INSTRUCTIONS</span>
          <small className="tc-bento-s">{team.instructions || '还没有写团队约定；编辑团队时可以补上，所有成员每轮都会读到。'}</small>
        </div>
      ),
    },
    {
      key: 'runs',
      glow: 'rgba(122, 107, 168, 0.26)',
      content: (
        <div className="tc-bento-cell">
          <span className="ui-mono tc-bento-k">RUNS</span>
          <b className="tc-bento-v">{teamRuns.length} 次协作</b>
          <small className="tc-bento-s">{lastRun ? `${lastRun.at?.slice(5, 10) || ''} · ${lastRun.task?.slice(0, 18) || '上一轮任务'}` : '还没有协作记录'}</small>
        </div>
      ),
    },
    {
      key: 'prompts',
      glow: 'rgba(42, 138, 116, 0.24)',
      content: (
        <div className="tc-bento-cell">
          <span className="ui-mono tc-bento-k">提示词模板</span>
          <div className="tc-bento-chips">
            <button type="button" onClick={() => insertPrompt('请精读下面的材料，让每位专家独立给出结论，再交叉验证分歧：')}>精读 · 交叉验证</button>
            <button type="button" onClick={() => insertPrompt('请找出这些观点之间的矛盾，并指出哪一方证据更弱：')}>找矛盾</button>
            <button type="button" onClick={() => insertPrompt('把刚才的结论整理成 5 张问答闪卡，只保留可验证的部分。')}>生成复习卡</button>
          </div>
        </div>
      ),
    },
  ]

  return (
    <div className="tc-shell">
      <div className="tc-topbar glass">
        <div className="ui-row">
          <IconBtn label="返回团队列表" onClick={onBack}><ArrowLeft size={14} /></IconBtn>
          {dmMember
            ? <AgentAvatar name={dmMember.name} role={dmMember.role} size={42} status="online" />
            : <BloubAvatar size={42} state={sending ? 'working' : 'idle'} label={team.name} />}
          <div>
            <div className="tc-title">{activeTitle}</div>
            <div className="ui-mono tc-sub">{activeSubtitle}</div>
          </div>
        </div>
        <div className="ui-row tc-top-actions">
          {dmMember ? (
            <button type="button" className="tc-context-toggle is-active" onClick={openGroup} title="回到团队群聊"><MessageCircle size={10} /> 私聊中 · 回群聊</button>
          ) : null}
          <button type="button" className="tc-context-toggle" onClick={() => setUseMemory((value) => !value)} aria-pressed={useMemory} title="让专家读取你的长期记忆"><Brain size={10} /> 记忆{useMemory ? '·开' : '·关'}</button>
          <button type="button" className="tc-context-toggle" onClick={() => setUseLocalSearch((value) => !value)} aria-pressed={useLocalSearch} title="允许检索你的笔记、闪卡与经验"><Wrench size={10} /> 资料{useLocalSearch ? '·开' : '·关'}</button>
          {dmMember ? <button type="button" className="tc-context-toggle tc-desk-open" onClick={() => setDeskOpen(true)} title={`打开 ${dmMember.name} 的研究台：读网页、存来源、生成审批任务`}><BookOpen size={10} /> 研究台</button> : null}
          {teamSkills.length ? <span className="tc-context-toggle" title={teamSkills.map((skill) => skill.name).join('、')}><Github size={10} /> 技能·{teamSkills.length}</span> : null}
          <IconBtn label={dmMember ? '清空这段私聊' : '清空群聊'} onClick={() => setClearOpen(true)} disabled={!messages.length}><RotateCcw size={13} /></IconBtn>
        </div>
      </div>

      <div className="tc-body">
        <aside className="tc-rail">
          <div className="ui-mono tc-rail-title">会话 · 群聊 / 私聊</div>
          <div className={`tc-member${activeMemberId ? '' : ' is-dm'}`}>
            <button type="button" className="tc-member-hit" onClick={openGroup} title="团队群聊：所有专家">
              <BloubAvatar size={30} state="idle" label="团队群聊" />
              <span className="tc-member-id">
                <b>团队群聊</b>
                <small>所有专家 · 主 agent 路由</small>
              </span>
              {chatSummary?.unread ? <span className="tc-unread">{chatSummary.unread > 9 ? '9+' : chatSummary.unread}</span> : null}
            </button>
          </div>
          <div className="tc-rail-sep" />
          {orderedMembers.map((m) => memberRow(m))}
          {archivedMembers.length ? (
            <div className="tc-archived">
              <button type="button" className="tc-archived-toggle" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
                <Archive size={10} /> 已归档 · {archivedMembers.length}
                <ChevronDown size={10} className={showArchived ? 'is-open' : ''} />
              </button>
              {showArchived ? archivedMembers.map((m) => memberRow(m, true)) : null}
            </div>
          ) : null}
        </aside>

        <div className="tc-main">
          <div className="tc-bento-strip" aria-label="团队概览">
            {bentoCells.slice(0, 3).map((cell) => (
              <div key={cell.key} className="tc-bento-tile" style={{ '--bento-glow': cell.glow }}>{cell.content}</div>
            ))}
          </div>
          {messages.length > 0 && <OutputActions title={`${activeTitle}对话记录`} markdown={chatMarkdown} onNavigate={onNavigate} />}
          {threadFilter ? (
            <div className="tc-thread-bar">
              <span>正在查看线程 · {messages.filter((m) => (m.threadId || '') === threadFilter || m.id === threadFilter || m.replyTo?.id === threadFilter).length} 条</span>
              <button type="button" onClick={() => setThreadFilter('')}><X size={10} /> 退出线程</button>
            </div>
          ) : null}
          <div className="tc-scroll" ref={scroller}>
            {loading ? (
              <div className="tc-loading"><Spinner size={16} /> 正在读取群聊…</div>
            ) : messages.length ? (
              (threadFilter
                ? messages.filter((m) => (m.threadId || '') === threadFilter || m.id === threadFilter || m.replyTo?.id === threadFilter)
                : messages).map((m) => {
                if (m.role === 'system') {
                  if (m.kind === 'coordinator' || m.kind === 'synthesis') {
                    return (
                      <div key={m.id} className={`tc-marker is-${m.kind}`}>
                        <span className="tc-marker-head"><Bot size={11} /> {m.name} · {m.kind === 'coordinator' ? '调度' : '合并结论'}</span>
                        {m.kind === 'synthesis' ? <Markdown text={m.content} /> : <span className="tc-marker-text">{m.content}</span>}
                      </div>
                    )
                  }
                  return <div key={m.id} className="tc-system">{m.content}</div>
                }
                if (m.role === 'user') {
                  return (
                    <div key={m.id} className="tc-msg is-user">
                      <div className="tc-bubble is-user">
                        {m.replyTo?.excerpt ? <button type="button" className="tc-quote" onClick={() => setThreadFilter(m.threadId || m.id)}>回复 {m.replyTo.name}：{m.replyTo.excerpt}</button> : null}
                        {m.content}
                      </div>
                      <span className="tc-who">你</span>
                    </div>
                  )
                }
                return (
                  <div key={m.id} className="tc-msg">
                    <AgentAvatar name={m.name} role={m.roleLabel} size={32} />
                    <div className="tc-msg-main">
                      <div className="tc-who"><b>{m.name}</b><span>{m.roleLabel || '专家'}</span>{dmMember ? null : <button type="button" onClick={() => replyTo(team.members.find((member) => member.name === m.name) || { name: m.name }, m)} title={`回复 ${m.name}`}><Reply size={11} /> 回复</button>}</div>
                      <div className="tc-bubble">
                        {m.replyTo?.excerpt ? <button type="button" className="tc-quote" onClick={() => setThreadFilter(m.threadId || m.id)}>回复 {m.replyTo.name}：{m.replyTo.excerpt}</button> : null}
                        <Markdown text={m.content} />
                        {m.toolCalls?.length ? (
                          <div className="tc-tools">
                            {m.toolCalls.map((t, i) => (
                              <span key={i} className="tc-tool"><Search size={10} /> {t.tool === 'search_knowledge' ? '检索知识库' : t.tool}：{t.query} · {t.hits} 条</span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )
              })
            ) : dmMember ? (
              <div className="tc-empty tc-empty-dm">
                <AgentAvatar name={dmMember.name} role={dmMember.role} size={64} status="online" />
                <div className="tc-empty-title">和 {dmMember.name} 私聊</div>
                <div className="ui-muted">{dmMember.role}。这是一条独立线程，只有你和 {dmMember.name}，不会读入其他 Bot 的私聊。</div>
                <div className="tc-flow">
                  <span><b>1</b>独立上下文</span>
                  <i>→</i>
                  <span><b>2</b>按职责回答</span>
                  <i>→</i>
                  <span><b>3</b>需要时回群聊</span>
                </div>
                <div className="tc-empty-prompts">
                  <button type="button" onClick={() => insertPrompt('先判断我现在最该补的是什么，再给我一个最小验证题。')}>诊断我的缺口</button>
                  <button type="button" onClick={() => insertPrompt('把这个问题拆成今天能完成的三步，并说明每一步的完成标准。')}>拆成三步</button>
                  <button type="button" onClick={() => insertPrompt('指出你刚才结论里仍然缺乏依据的部分，并给出可验证的下一步。')}>检查证据缺口</button>
                </div>
              </div>
            ) : (
              <div className="tc-empty">
                <BloubAvatar size={62} state={sending ? 'working' : 'idle'} className="tc-empty-bloub" label={team.name} />
                <div className="tc-empty-avatars">
                  {team.members.slice(0, 4).map((member, index) => (
                    <AgentAvatar key={member.id} name={member.name} role={member.role} size={42} status={index === 0 ? 'online' : ''} />
                  ))}
                </div>
                <div className="tc-empty-title">群聊已就绪</div>
                <div className="ui-muted">直接提问，主 agent 会先路由，再让成员依次或并行发言；用「@名字」点名，用「@everyone」全员回答。</div>
                <div className="tc-flow">
                  <span><b>1</b>主 agent 判断意图</span>
                  <i>→</i>
                  <span><b>2</b>专家各自发言</span>
                  <i>→</i>
                  <span><b>3</b>合并分歧与结论</span>
                </div>
                <div className="tc-empty-prompts">
                  <button type="button" onClick={() => insertPrompt('请让每位专家先独立判断这个问题，再指出彼此分歧：')}>让专家先独立判断</button>
                  <button type="button" onClick={() => insertPrompt('请让团队用 @everyone 从不同角色给出方案，并保留反对意见：')}>全员多角色方案</button>
                  <button type="button" onClick={() => insertPrompt('请把上一轮结论整理成可验证的下一步，并标注证据缺口：')}>整理下一步与证据缺口</button>
                </div>
              </div>
            )}
            {sending && (
              <div className="tc-typing">
                <AgentAvatar name={speakers[0]?.name || '专家'} role={speakers[0]?.role || ''} size={30} />
                <span>{speakers.map((m) => m.name).join('、')} 正在思考</span>
                <i /><i /><i />
              </div>
            )}
          </div>

          {(error || notice) && <div className="tc-error">{error || notice}</div>}

          <details className="tc-team-info">
            <summary><span>团队信息与提示词</span><span className="ui-mono">{teamRuns.length} 次协作 · 主 agent {leadName}</span></summary>
            <div className="tc-team-info-grid">
              <div><span className="ui-mono">TEAM GOAL</span><p>{team.goal || '还没有写团队目标'}</p></div>
              <div><span className="ui-mono">INSTRUCTIONS</span><p>{team.instructions || '还没有团队约定；编辑团队时补充一次即可。'}</p></div>
            </div>
            {teamSkills.length ? (
              <div className="tc-team-prompts">
                {teamSkills.map((skill) => <span key={skill.id} className="team-member-chip"><b>{skill.name}</b><span>{skill.source === 'github' ? 'GitHub' : '技能'}</span></span>)}
              </div>
            ) : null}
            <div className="tc-team-prompts">
              <button type="button" onClick={() => insertPrompt('请精读下面的材料，让每位专家独立给出结论，再交叉验证分歧：')}>精读 · 交叉验证</button>
              <button type="button" onClick={() => insertPrompt('请找出这些观点之间的矛盾，并指出哪一方证据更弱：')}>找矛盾</button>
              <button type="button" onClick={() => insertPrompt('把刚才的结论整理成 5 张问答闪卡，只保留可验证的部分。')}>生成复习卡</button>
            </div>
          </details>

          <ElectricBorder speed={4} className="tc-ecomposer" style={{ borderRadius: 18 }}>
          <form className="tc-composer" onSubmit={(e) => { e.preventDefault(); send() }}>
            {dmMember ? (
              <div className="tc-dm-composer-note">
                <AgentAvatar name={dmMember.name} role={dmMember.role} size={20} />
                <span title={profileLabelFor(dmMember) ? `独立模型：${profileLabelFor(dmMember)}` : ''}>私聊 · {dmMember.name} · 独立上下文{profileLabelFor(dmMember) ? ` · ${profileLabelFor(dmMember)}` : ''}</span>
                <button type="button" onClick={openGroup}>回群聊</button>
              </div>
            ) : (
              <>
                <div className="tc-mentions">
                  {replyMember && <button type="button" className="tc-mention is-target" onClick={() => setReplyMember(null)}>定向：@{replyMember.name}<X size={10} /></button>}
                  <button type="button" className="tc-mention is-everyone" onClick={() => mention('everyone')} title="所有人都要回答">@everyone</button>
                  {team.members.map((m) => (
                    <button key={m.id} type="button" className="tc-mention" onClick={() => mention(m.name)}>@{m.name}</button>
                  ))}
                </div>
                {mentionOptions.length > 0 && (
                  <div className="tc-suggest" role="listbox" aria-label="成员补全">
                    {mentionOptions.map((name) => (
                      <button key={name} type="button" role="option" aria-selected="false" className="tc-suggest-item" onClick={() => completeMention(name)}>
                        <AtSign size={10} /> {name}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            {queue.length ? (
              <div className="tc-followups" aria-label="跟进队列">
                <span className="ui-mono">NEXT · {queue.length}</span>
                {queue.map((text, index) => (
                  <span key={`${index}_${text.slice(0, 12)}`} className="tc-followup">
                    <b>{index + 1}</b>
                    <span>{text}</span>
                    <button type="button" onClick={() => updateQueue(queue.filter((_, i) => i !== index))} aria-label="移除这条跟进"><X size={9} /></button>
                  </span>
                ))}
              </div>
            ) : null}
            <div className="tc-input-row">
              <textarea
                ref={inputRef}
                className="tc-input"
                rows={2}
                value={input}
                onChange={(e) => updateInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
                }}
                placeholder={dmMember
                  ? `继续和 ${dmMember.name} 私聊；Enter 发送，发送中按 Enter 会加入跟进队列。`
                  : '问问团队；Enter 发送，Shift+Enter 换行。支持 @名字、@everyone、@专家/团队ID/成员ID、@对话/对话ID。'}
              />
              <Btn type="submit" variant="primary" size="sm" disabled={!input.trim()} icon={<Send size={12} />}>
                {sending ? '排队' : '发送'}
              </Btn>
              {sending ? (
                <Btn type="button" variant="ghost" size="sm" onClick={stop} icon={<Square size={11} />}>停止</Btn>
              ) : null}
            </div>
            <div className="tc-composer-hint">
              {dmMember ? '这条私聊不会读入其他 Bot 的私聊上下文。' : '支持点名、线程回复；发送中继续输入会进入跟进队列。'}
            </div>
          </form>
          </ElectricBorder>
        </div>

        <aside className="tc-activity" aria-label="团队活动">
          <div className="tc-activity-head">
            <span className="ui-mono">ACTIVITY</span>
            <span className="ui-mono">{teamRuns.length} RUNS</span>
          </div>

          {dmMember ? (
            <section className="tc-activity-card tc-dm-context">
              <div className="tc-activity-title">PRIVATE THREAD</div>
              <div className="tc-lead-card">
                <AgentAvatar name={dmMember.name} role={dmMember.role} size={36} status="online" />
                <div><b>{dmMember.name}</b><small>{dmMember.role}</small></div>
              </div>
              <div className="tc-dm-note">独立上下文 · 不读入其他 Bot 私聊</div>
              <button type="button" className="tc-dm-back" onClick={openGroup}><MessageCircle size={11} /> 回到团队群聊</button>
            </section>
          ) : (
            <section className="tc-activity-card">
              <div className="tc-activity-title">协作流程</div>
              <div className="tc-steps">
                <div className="tc-step is-on"><b>1</b><span>主 agent 判断意图</span></div>
                <div className={`tc-step${sending ? ' is-on' : ''}`}><b>2</b><span>专家各自发言</span></div>
                <div className={`tc-step${messages.some((m) => m.kind === 'synthesis') ? ' is-on' : ''}`}><b>3</b><span>合并分歧与结论</span></div>
              </div>
            </section>
          )}

          {dmMember ? (
            <section className="tc-activity-card tc-bot-memory">
              <div className="tc-activity-title">这位专家的记忆 <span className="ui-mono">{botMemories.length}</span></div>
              <div className="tc-bot-memory-list">
                {botMemories.slice(0, 4).map((item) => (
                  <div key={item.id} className="tc-bot-memory-line">
                    <span>{item.text}</span>
                    <IconBtn label="删除记忆" onClick={() => removeBotMemory(item.id)}><X size={10} /></IconBtn>
                  </div>
                ))}
                {!botMemories.length ? <div className="ui-muted">只有 {dmMember.name} 会读到这些记忆，其他 Bot 看不到。</div> : null}
              </div>
              <div className="tc-bot-memory-add">
                <input
                  className="ui-input"
                  value={memText}
                  maxLength={300}
                  placeholder={`记住 ${dmMember.name} 的偏好或结论`}
                  onChange={(e) => setMemText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); saveBotMemory() } }}
                />
                <Btn size="sm" variant="ghost" disabled={!memText.trim() || memBusy} onClick={saveBotMemory}>记住</Btn>
              </div>
            </section>
          ) : null}

          {dmMember ? (
            <section className="tc-activity-card tc-bot-tasks">
              <div className="tc-activity-title">任务队列 <span className="ui-mono">{botTasks.filter((task) => ['pending', 'approved', 'running'].includes(task.status)).length} 待处理</span></div>
              <div className="tc-bot-task-list">
                {botTasks.slice(0, 4).map((task) => (
                  <div key={task.id} className={`tc-bot-task is-${task.status}`}>
                    <div className="tc-bot-task-top">
                      <span className={`tc-task-status is-${task.status}`}>{TASK_STATUS_LABEL[task.status]}</span>
                      <span className="tc-bot-task-text" title={task.text}>{task.text}</span>
                    </div>
                    <div className="tc-bot-task-actions">
                      {task.status === 'pending' ? (
                        <>
                          <button type="button" disabled={Boolean(taskBusy)} onClick={() => decideTask(task, 'approved')}>批准</button>
                          <button type="button" disabled={Boolean(taskBusy)} onClick={() => decideTask(task, 'rejected')}>拒绝</button>
                        </>
                      ) : null}
                      {task.status === 'approved' ? (
                        <>
                          <button type="button" disabled={Boolean(taskBusy) || sending} onClick={() => runTask(task)}>{taskBusy === task.id ? '执行中…' : '执行'}</button>
                          <button type="button" disabled={Boolean(taskBusy)} onClick={() => decideTask(task, 'rejected')}>拒绝</button>
                        </>
                      ) : null}
                      {task.status === 'running' ? <span className="ui-mono">执行中…</span> : null}
                      {['done', 'failed', 'rejected'].includes(task.status) ? (
                        <button type="button" disabled={Boolean(taskBusy)} onClick={() => dropTask(task)}>删除</button>
                      ) : null}
                    </div>
                    {task.note ? <small className="tc-bot-task-note">{task.note}</small> : null}
                  </div>
                ))}
                {!botTasks.length ? <div className="ui-muted">先写一条任务，批准后才会真正执行。</div> : null}
              </div>
              <div className="tc-bot-memory-add">
                <input
                  className="ui-input"
                  value={taskText}
                  maxLength={300}
                  placeholder={`给 ${dmMember.name} 排一条待审批任务`}
                  onChange={(e) => setTaskText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addTask() } }}
                />
                <Btn size="sm" variant="ghost" disabled={!taskText.trim() || Boolean(taskBusy)} onClick={addTask}>添加</Btn>
              </div>
            </section>
          ) : null}

          <section className="tc-activity-card">
            <div className="tc-activity-title">主 agent</div>
            <div className="tc-lead-card">
              <AgentAvatar name={leadName} role="主 agent" size={36} status="online" />
              <div><b>{leadName}</b><small>负责路由与合并</small></div>
            </div>
          </section>

          <section className="tc-activity-card">
            <div className="tc-activity-title">最近协作</div>
            {teamRuns.length ? teamRuns.slice(0, 3).map((run) => (
              <div key={run.id} className="tc-run-line">
                <span className={`tc-run-dot is-${run.status || 'done'}`} />
                <span>{String(run.task || '协作任务').slice(0, 42)}</span>
                <small>{run.at?.slice(5, 10) || ''}</small>
              </div>
            )) : <div className="ui-muted">还没有协作记录。</div>}
          </section>

          <section className="tc-activity-card">
            <div className="tc-activity-title">团队技能</div>
            {teamSkills.length ? teamSkills.map((skill) => (
              <div key={skill.id} className="tc-skill-line">
                <Github size={11} /><span>{skill.name}</span><small>{skill.source === 'github' ? 'GitHub' : '技能'}</small>
              </div>
            )) : <div className="ui-muted">在编辑团队里挂载 GitHub 技能。</div>}
          </section>
        </aside>
      </div>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title={dmMember ? `清空和「${dmMember.name}」的私聊？` : '清空这个团队的群聊？'}
        subtitle={dmMember ? '只清空这条私聊，团队定义、群聊与其他 Bot 的私聊不受影响。' : '只清空团队群聊，团队定义、协作记录与成员私聊不受影响。'}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setClearOpen(false)}>取消</Btn>
            <Btn size="sm" variant="danger" onClick={clear}><RotateCcw size={12} /> 清空</Btn>
          </>
        )}
      >
        <div className="ui-muted">{messages.length} 条消息将被移除。</div>
      </Modal>

      <SwipeToast toast={toast} />

      {dmMember ? (
        <ResearchDesk
          open={deskOpen}
          team={team}
          member={dmMember}
          onClose={() => setDeskOpen(false)}
          onSend={insertPrompt}
          onTasksChanged={(next) => setTasks(Array.isArray(next) ? next : [])}
        />
      ) : null}
    </div>
  )
}

export default TeamChat
