import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Archive, ArchiveRestore, ArrowDown, ArrowLeft, AtSign, BookOpen, Bot, Brain, Check,
  ChevronDown, CornerDownLeft, FilePlus2, Github, Globe2, Info, MessageCircle, PanelRight, Paperclip, Pause, Pin, Play, Plus, Reply, RotateCcw,
  Search, Sparkles, Square, Wrench, X,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { buildMentionCatalog, buildMentionTask, prepareMentionRoute } from '../../lib/mentions.js'
import { addTeamSourceApi, addTeamTaskApi, clearTeamChat, deleteTeamTaskApi, getTeamChat, getTeamTasks, patchTeamChatMeta, patchTeamTaskApi, sendTeamChat, streamTeamChat } from '../../lib/api.js'
import { OutputActions } from './team-cards.jsx'
import { ArtifactBlock } from './team-files.jsx'
import ResearchDesk from './ResearchDesk.jsx'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'
import {
  CLAIM_TONE_LABEL, buildBoard, clockTime, estimateTokens, firstLine, formatTokens, relativeTime,
} from './team-board.js'
import '../../components/bits/bits.css'
import '../../styles/plan-teams.css'
import './teams.css'

const SUPERVISOR_ID = 'supervisor'
const THREAD_STORE_KEY = 'coisle.teamThreads.v1'
const MUTE_STORE_KEY = 'coisle.teamMuted.v1'
const TASK_STATUS_LABEL = { pending: '待审批', approved: '已批准', running: '执行中', done: '已完成', failed: '失败', rejected: '已拒绝' }
const threadStoreKey = (teamId, memberId = '') => `${teamId}::${memberId || 'group'}`

function supervisorOf(team) {
  if (team?.supervisor?.enabled === false) return null
  return {
    id: SUPERVISOR_ID,
    name: team?.supervisor?.name || '大总管',
    role: '主管 Agent · 顶层任务拆解与派单',
    instructions: team?.supervisor?.instructions || '你只做三件事：拆顶层任务、按团队与成员派单、汇总回执。',
    supervisor: true,
    virtual: true,
  }
}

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

function readMuted(teamId) {
  try {
    const all = JSON.parse(localStorage.getItem(MUTE_STORE_KEY) || '{}')
    return Array.isArray(all?.[teamId]) ? all[teamId].filter((id) => typeof id === 'string') : []
  } catch { return [] }
}

function writeMuted(teamId, ids) {
  try {
    const all = JSON.parse(localStorage.getItem(MUTE_STORE_KEY) || '{}')
    all[teamId] = ids.slice(0, 12)
    localStorage.setItem(MUTE_STORE_KEY, JSON.stringify(all))
  } catch { /* best effort */ }
}

function handoffNames(content, members) {
  const text = String(content || '')
  if (!text) return []
  const names = members
    .filter((member) => member?.name && text.includes(`@${member.name}`))
    .map((member) => member.name)
  if (/指派给|并行交给|转交|接力/.test(text)) {
    for (const member of members) {
      if (member?.name && text.includes(member.name) && !names.includes(member.name)) names.push(member.name)
    }
  }
  return [...new Set(names)].slice(0, 4)
}

function MessageBody({ text, limit = 900, empty = '（这条消息没有内容）' }) {
  const [open, setOpen] = useState(false)
  const value = String(text || '')
  if (!value.trim()) return <div className="tg-empty-output">{empty}</div>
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
      <ArtifactBlock text={value} max={6} />
    </div>
  )
}

function TypingLine({ names, speaker, start }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const elapsed = start ? Math.max(1, Math.round((now - start) / 1000)) : 0
  return (
    <div className="tg-typing" aria-live="polite">
      <AgentAvatar name={speaker?.name || '专家'} role={speaker?.role || ''} size={22} />
      <span>{names.join('、') || '专家'} 正在思考{elapsed ? ` · ${elapsed}s` : ''}</span>
      <i /><i /><i />
    </div>
  )
}

function TeamChat({
  team, chatSummary, canChat, onBack, onRefresh, onNavigate, runs = [],
  initialPrompt = '', initialMemberId = '', initialNotice = '', initialDmMemberId = '',
  embedded = false, threadSignal = null, promptSignal = null,
  onActiveMemberChange, onRuntime, onOpenInspector, onPromptConsumed, onOpenBrowser,
}) {
  const { conversations, teams: teamsData, loadConversation, skills = [], plugins = [], mcp, config, memory = [], addMemory, deleteMemory, createNote, vault, updateTeam } = useApp()
  const [dmMember, setDmMember] = useState(() => (
    initialDmMemberId
      ? (team.members.find((member) => member.id === initialDmMemberId)
        || (initialDmMemberId === SUPERVISOR_ID ? supervisorOf(team) : null))
      : null
  ))
  const activeMemberId = dmMember?.id || ''
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [input, setInput] = useState(() => initialPrompt || readThreadMeta(team.id, activeMemberId).draft)
  const [queue, setQueue] = useState(() => readThreadMeta(team.id, activeMemberId).queue)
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
  const [paused, setPaused] = useState(false)
  const [activeSpeakers, setActiveSpeakers] = useState([])
  const [muted, setMuted] = useState(() => readMuted(team.id))
  const [pane, setPane] = useState('stream')
  const [composerMenu, setComposerMenu] = useState('')
  const [slashOpen, setSlashOpen] = useState(false)
  const [slashQuery, setSlashQuery] = useState('')
  const [attachments, setAttachments] = useState([])
  const [attachBusy, setAttachBusy] = useState(false)
  const [modelOpen, setModelOpen] = useState(false)
  const [modelBusy, setModelBusy] = useState('')
  const [sourceBusy, setSourceBusy] = useState('')
  const attachRef = useRef(null)
  const [mentionOpen, setMentionOpen] = useState(false)
  const [notePicker, setNotePicker] = useState(false)
  const [noteQuery, setNoteQuery] = useState('')
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [boardTab, setBoardTab] = useState('claims')
  const [savedIds, setSavedIds] = useState({})
  const [savingKey, setSavingKey] = useState('')
  const [atBottom, setAtBottom] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [roundStart, setRoundStart] = useState(0)
  const [durations, setDurations] = useState({})
  const scroller = useRef(null)
  const inputRef = useRef(null)
  const sendingRef = useRef(false)
  const abortRef = useRef(null)
  const activeMemberRef = useRef(activeMemberId)
  const queueRef = useRef(queue)
  const sendRef = useRef(null)
  const speakerStartRef = useRef({})
  const stickRef = useRef(true)
  const controlsRef = useRef({})
  const runtimeRef = useRef(onRuntime)
  runtimeRef.current = onRuntime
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
    setPane('stream')
  }
  const openGroup = () => { setDmMember(null); setPane('stream') }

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
    setPaused(false)
    setActiveSpeakers([])
    setBoardTab('claims')
    stickRef.current = true
    setAtBottom(true)
  }, [activeMemberId, team.id])

  useEffect(() => {
    if (!threadSignal?.id) return
    const next = threadSignal.dm && threadSignal.memberId
      ? (team.members.find((member) => member.id === threadSignal.memberId)
        || (threadSignal.memberId === SUPERVISOR_ID ? supervisorOf(team) : null))
      : null
    setDmMember(next)
    setPane('stream')
    setComposerMenu('')
    setNotePicker(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadSignal?.id, team.id])

  useEffect(() => {
    if (!promptSignal?.id) return
    updateInput(promptSignal.text)
    setPane('stream')
    setComposerMenu('')
    setNotePicker(false)
    setSuggestOpen(false)
    inputRef.current?.focus()
    onPromptConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptSignal?.id])

  useEffect(() => {
    onActiveMemberChange?.(activeMemberId)
  }, [activeMemberId, onActiveMemberChange])

  useEffect(() => {
    if (sending || paused || !queue.length || !canChat) return
    const [next, ...rest] = queue
    updateQueue(rest)
    const task = sendRef.current?.(next)
    if (task && typeof task.finally === 'function') task.finally(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending, queue, canChat, paused])

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 20000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => () => {
    // 离开对话时中断仍在进行的流式请求，避免父级工作台停留在「运行中」。
    abortRef.current?.abort()
    sendingRef.current = false
  }, [])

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
  }, [team.id, activeMemberId, sending, reloadKey])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    if (stickRef.current) el.scrollTop = el.scrollHeight
  }, [messages, sending, loading, activeMemberId])

  const handleScroll = () => {
    const el = scroller.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 90
    stickRef.current = near
    setAtBottom(near)
  }
  const jumpToLatest = () => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
    stickRef.current = true
    setAtBottom(true)
  }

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

  const mentionEveryone = () => {
    setMentionOpen(true)
    const active = team.members.filter((member) => !muted.includes(member.id) && !summaryFor(member.id)?.archived)
    if (!active.length) { showToast('所有成员都已暂停，先恢复至少一位', 'warn'); return }
    setInput((prev) => {
      const base = prev.trim() ? `${prev.trim()} ` : ''
      const next = `${base}${active.map((member) => `@${member.name}`).join(' ')} `
      writeThreadMeta(team.id, activeMemberRef.current, { draft: next })
      return next
    })
    if (muted.length) showToast(`已跳过 ${muted.length} 位暂停成员`, 'info')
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

  const revealMention = () => {
    setMentionOpen(true)
    setComposerMenu('')
    updateInput(`${input}${input && !/\s$/.test(input) ? ' ' : ''}@`)
    inputRef.current?.focus()
  }

  const attachNote = (note) => {
    const target = note?.path || note?.name || note?.title || ''
    if (!target) return
    const ref = `[[${target}]]`
    const next = `${input}${input && !/\s$/.test(input) ? ' ' : ''}${ref} `
    updateInput(next)
    setNotePicker(false)
    setNoteQuery('')
    setComposerMenu('')
    setSuggestOpen(false)
    showToast('已把笔记引用插入消息；发送后由本地检索交给团队', 'info')
    inputRef.current?.focus()
  }

  const noteOptions = useMemo(() => {
    const list = Array.isArray(vault?.notes) ? vault.notes : []
    const key = noteQuery.trim().toLowerCase()
    return list
      .filter((note) => {
        if (!key) return true
        return `${note.title || ''} ${note.name || ''} ${note.path || ''} ${note.folder || ''}`.toLowerCase().includes(key)
      })
      .slice(0, 8)
  }, [vault, noteQuery])

  const roundSuggestions = dmMember?.supervisor
    ? [
      { label: '安排其他团队', text: '请把这个顶层任务拆给其他团队并行推进，每个团队只做自己那部分；最后给 5 行回执。' },
      { label: '拆成子任务', text: '先把任务拆成可独立验收的子任务，写清交付物、验收标准和负责人。' },
      { label: '只要回执', text: '不要展开过程，只给 5 行回执：任务 / 派单 / 产出 / 证据与来源 / 下一步。' },
    ]
    : dmMember
    ? [
      { label: '诊断我的缺口', text: '先判断我现在最该补的是什么，再给我一个最小验证题。' },
      { label: '拆成三步', text: '把这个问题拆成今天能完成的三步，并说明每一步的完成标准。' },
      { label: '检查证据缺口', text: '指出你刚才结论里仍然缺乏依据的部分，并给出可验证的下一步。' },
    ]
    : [
      { label: '先独立判断', text: '请让每位专家先独立判断这个问题，再指出彼此分歧：' },
      { label: '全员多角色方案', text: '请让团队用 @everyone 从不同角色给出方案，并保留反对意见：' },
      { label: '整理下一步', text: '请把上一轮结论整理成可验证的下一步，并标注证据缺口：' },
    ]

  const pauseRound = () => {
    if (!sendingRef.current) { setPaused(true); return }
    abortRef.current?.abort()
    setPaused(true)
    showToast('已暂停：当前流式回复中断，跟进队列保留', 'info')
  }

  const resumeRound = () => {
    setPaused(false)
    showToast(queueRef.current.length ? '已继续，跟进队列会自动发送' : '已继续', 'info')
  }

  const stopAll = () => {
    const wasSending = sendingRef.current
    if (wasSending) abortRef.current?.abort()
    updateQueue([])
    setPaused(false)
    if (wasSending) showToast('已停止本轮，并清空跟进队列', 'info')
  }

  const toggleMemberPause = (member) => {
    const next = muted.includes(member.id) ? muted.filter((id) => id !== member.id) : [...muted, member.id]
    setMuted(next)
    writeMuted(team.id, next)
    showToast(next.includes(member.id) ? `${member.name} 已暂停参与 @everyone` : `${member.name} 已恢复参与`, 'info')
  }

  const rerunMember = (member) => {
    if (sendingRef.current) { showToast('当前一轮还没结束，先暂停或停止', 'warn'); return }
    if (dmMember && dmMember.id !== member.id) {
      showToast(`正在和 ${dmMember.name} 私聊；回群聊后可重跑 ${member.name}`, 'warn')
      return
    }
    setReplyMember(null)
    send(`@${member.name} 请单独重跑：以「${member.role || member.name}」的职责重新给出本轮产出。先结论，再证据，最后列出仍不确定的部分。`)
  }

  const send = async (overrideText = null) => {
    let text = String(overrideText ?? input).trim()
    if (!text) return false
    setComposerMenu('')
    setNotePicker(false)
    setSuggestOpen(false)
    setPane('stream')
    if (sendingRef.current) {
      updateQueue([...queueRef.current, text])
      updateInput('')
      showToast('已加入跟进队列，当前回复结束后自动发送', 'info')
      return false
    }
    if (!canChat) { showToast('先在这个团队的沙箱里选一个模型，再开始群聊', 'warn'); return false }
    // 附件先落成团队来源，再发一条带名称的消息；这样后续轮次仍能检索到，不只是一次性上下文。
    const pendingAttachments = overrideText ? [] : attachments
    if (pendingAttachments.length) {
      const saved = []
      for (const file of pendingAttachments) {
        try {
          await addTeamSourceApi(team.id, {
            title: file.name,
            text: file.text,
            memberId: dmMember?.supervisor ? '' : dmMember?.id || '',
          })
          saved.push(file.name)
        } catch {
          showToast(`${file.name} 入库失败，将只发送文件名`, 'warn')
        }
      }
      if (saved.length) text = `${text}\n\n【附件已入库，可用检索读取】${saved.join('、')}`.slice(0, 1980)
    }
    if (paused) setPaused(false)
    let success = false
    sendingRef.current = true
    setSending(true)
    setError('')
    setRoundStart(Date.now())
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
              if (event === 'status') {
                if (payload?.note) setNotice(payload.note)
                const speakers = Array.isArray(payload?.speakers) ? payload.speakers : []
                setActiveSpeakers(speakers)
                const startedAt = Date.now()
                speakerStartRef.current = Object.fromEntries(speakers.filter((speaker) => speaker?.name).map((speaker) => [speaker.name, startedAt]))
              }
              if (event === 'message' && payload?.message) {
                const message = payload.message
                const startedAt = speakerStartRef.current[message.name]
                if (startedAt) {
                  setDurations((prev) => ({ ...prev, [message.name]: Date.now() - startedAt }))
                  delete speakerStartRef.current[message.name]
                }
                setMessages((prev) => prev.some((item) => item.id === message.id) ? prev : [...prev, message])
                setActiveSpeakers((prev) => prev.filter((speaker) => speaker.name !== message.name))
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
        if (pendingAttachments.length) setAttachments([])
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
      setActiveSpeakers([])
      setRoundStart(0)
    }
    return success
  }
  sendRef.current = send

  const clear = async () => {
    try {
      await clearTeamChat(team.id, activeMemberId)
      setMessages([])
      setDurations({})
      speakerStartRef.current = {}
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
  const chatSummaries = teamsData?.chats || []
  const summaryFor = (memberId = '') => chatSummaries.find((c) => c.teamId === team.id && String(c.memberId || '') === memberId)
  const teamRuns = useMemo(() => runs.filter((r) => r.teamId === team.id), [runs, team.id])
  const lastRun = teamRuns[0]
  const historyCount = (activeMemberId ? activeSummary?.count : chatSummary?.count) || messages.length
  const chatMarkdown = messages.map((message) => `### ${message.name || (message.role === 'user' ? '你' : '系统')}\n\n${message.content || ''}`).join('\n\n')
  const leadName = (team.members.find((m) => m.id === team.leadAgentId) || team.members[0] || {}).name || '未指定'
  const leadId = team.leadAgentId || team.members[0]?.id || ''
  const teamSkills = (team.skillIds || []).map((id) => (skills || []).find((skill) => skill.id === id)).filter(Boolean)
  const memberSkills = (dmMember?.skillIds || []).map((id) => (skills || []).find((skill) => skill.id === id)).filter(Boolean)
  const availableSkills = [...new Map([...teamSkills, ...memberSkills].map((skill) => [skill.id, skill])).values()]
  const availableMcp = (mcp?.servers || []).filter((server) => server.enabled !== false && (!(dmMember?.mcpServerIds || []).length || dmMember.mcpServerIds.includes(server.id)))
  const availablePlugins = (dmMember?.pluginIds || []).map((id) => (plugins || []).find((plugin) => plugin.id === id)).filter(Boolean)
  const slashItems = [
    { id: 'attach', label: '/attach', hint: '上传附件并入库', run: () => { setSlashOpen(false); attachRef.current?.click() } },
    { id: 'model', label: '/model', hint: '切换当前 Bot 的模型', run: () => { setSlashOpen(false); setModelOpen(true) } },
    { id: 'clear', label: '/clear', hint: '清空输入框', run: () => { setSlashOpen(false); updateInput('') } },
    ...availableSkills.map((skill) => ({
      id: `skill_${skill.id}`,
      label: `/skill ${skill.name}`,
      hint: skill.description || '让当前 Bot 使用这个技能',
      run: () => {
        updateInput(`${input.replace(/(?:^|\s)\/[^\s/]*$/, '')}${input.trim() && !/\s$/.test(input) ? ' ' : ''}请使用技能「${skill.name}」：`)
        setSlashOpen(false)
        inputRef.current?.focus()
      },
    })),
    ...availableMcp.map((server) => ({
      id: `mcp_${server.id}`,
      label: `/mcp ${server.name}`,
      hint: `${server.transport || 'http'} · 让当前 Bot 调用这个 MCP`,
      run: () => {
        updateInput(`${input.replace(/(?:^|\s)\/[^\s/]*$/, '')}${input.trim() && !/\s$/.test(input) ? ' ' : ''}请使用 MCP「${server.name}」：`)
        setSlashOpen(false)
        inputRef.current?.focus()
      },
    })),
    ...availablePlugins.map((plugin) => ({
      id: `plugin_${plugin.id}`,
      label: `/plugin ${plugin.name}`,
      hint: plugin.description || '按插件流程执行',
      run: () => {
        updateInput(`${input.replace(/(?:^|\s)\/[^\s/]*$/, '')}${input.trim() && !/\s$/.test(input) ? ' ' : ''}请按插件「${plugin.name}」的流程执行：`)
        setSlashOpen(false)
        inputRef.current?.focus()
      },
    })),
  ]
  const slashFiltered = slashItems.filter((item) => !slashQuery || item.label.toLowerCase().includes(slashQuery.toLowerCase()) || item.hint.includes(slashQuery))
  const activeModelMember = dmMember || team.members.find((member) => member.id === team.leadAgentId) || team.members[0] || null
  const changeModel = async (profileId) => {
    if (modelBusy) return
    setModelBusy(profileId || 'default')
    try {
      if (dmMember?.supervisor) {
        await updateTeam(team.id, { supervisor: { ...(team.supervisor || {}), profileId } })
      } else if (activeModelMember?.id) {
        await updateTeam(team.id, {
          members: team.members.map((member) => (member.id === activeModelMember.id ? { ...member, profileId } : member)),
        })
      }
      await onRefresh?.()
      setModelOpen(false)
      showToast(profileId ? '已切换这个 Bot 的模型' : '已恢复跟随团队默认模型', 'success')
    } catch (err) {
      showToast(err.message || '切换模型失败', 'warn')
    } finally {
      setModelBusy('')
    }
  }
  const onAttachFiles = async (event) => {
    const files = [...(event.target.files || [])]
    if (event.target) event.target.value = ''
    if (!files.length) return
    setAttachBusy(true)
    try {
      const next = []
      for (const file of files.slice(0, 5)) {
        if (file.size > 300 * 1024) throw new Error(`${file.name} 超过 300KB；大文件请先在资料库导入`)
        const text = await file.text()
        if (!text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text.slice(0, 2000))) {
          throw new Error(`${file.name} 不是可读文本；PDF/图片请先用资料库导入`)
        }
        next.push({ id: `${Date.now()}_${next.length}`, name: file.name.slice(0, 120), size: file.size, text: text.slice(0, 120000) })
      }
      setAttachments((current) => [...current, ...next].slice(0, 5))
      showToast('附件已加入；发送时会先入库，团队可检索', 'info')
      inputRef.current?.focus()
    } catch (err) {
      showToast(err.message || '读取附件失败', 'warn')
    } finally {
      setAttachBusy(false)
    }
  }
  const saveMessageSource = async (source) => {
    if (!source?.url) return
    const key = source.url
    if (sourceBusy) return
    setSourceBusy(key)
    try {
      await addTeamSourceApi(team.id, {
        title: source.title || source.url,
        url: source.url,
        text: String(source.snippet || '').slice(0, 4000),
        memberId: dmMember?.supervisor ? '' : dmMember?.id || '',
      })
      showToast('来源已加入团队资料，后续轮次可检索', 'success')
      await onRefresh?.()
    } catch (err) {
      showToast(err.message || '来源入库失败', 'warn')
    } finally {
      setSourceBusy('')
    }
  }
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
  const activeSubtitle = dmMember?.supervisor
    ? `大总管 · ${historyCount} 条消息 · 顶层任务拆解与跨团队派单${activeModelLabel ? ` · ${activeModelLabel}` : ''}`
    : dmMember
    ? `私聊 · ${historyCount} 条消息 · 独立上下文${activeModelLabel ? ` · ${activeModelLabel}` : ''}`
    : `群聊 · ${historyCount} 条消息 · ${team.members.length} 位专家${activeModelLabel ? ` · ${activeModelLabel}` : ''}`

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

  const failedErrorAt = useMemo(() => {
    const map = new Map()
    for (const message of messages) {
      if (message.role !== 'system') continue
      const match = String(message.content || '').match(/「(.+?)」调用失败/)
      if (match) map.set(match[1], message.at || '')
    }
    return map
  }, [messages])

  const failedNames = [...failedErrorAt.keys()]
  const lastFailureAt = Math.max(0, ...[...failedErrorAt.values()].map((at) => Date.parse(at) || 0))
  const lastMemberAt = Math.max(0, ...messages.filter((message) => message.role !== 'system').map((message) => Date.parse(message.at) || 0))
  const partialRound = lastRun?.status === 'partial'
    || (lastFailureAt > 0 && lastFailureAt >= lastMemberAt)
    || Boolean(lastRun?.agentOutputs?.some((output) => output?.error) && !lastRun?.agentOutputs?.every((output) => output?.error))

  const memberStats = useMemo(() => {
    const run = teamRuns[0]
    return team.members.map((member) => {
      const mine = messages.filter((message) => (
        (message.role === 'member' || message.role === 'assistant')
        && (message.memberId === member.id || message.name === member.name)
      ))
      const last = mine[mine.length - 1]
      const lastAt = Date.parse(last?.at || '')
      const runAt = Date.parse(run?.at || '')
      const thinking = activeSpeakers.some((speaker) => speaker.id === member.id || speaker.name === member.name)
      const isPaused = muted.includes(member.id)
      const errorAt = Date.parse(failedErrorAt.get(member.name) || '')
      const runOutput = run?.agentOutputs?.find((output) => output.name === member.name)
      const freshRunOutput = runOutput && (!Number.isFinite(lastAt) || (Number.isFinite(runAt) && lastAt < runAt)) ? runOutput : null
      const hasRunOutput = Boolean(freshRunOutput?.output && !freshRunOutput.error)
      const failed = Number.isFinite(errorAt) && (!Number.isFinite(lastAt) || errorAt >= lastAt)
        || (freshRunOutput?.error && (!Number.isFinite(lastAt) || lastAt < runAt))
      const status = thinking ? 'thinking' : isPaused ? 'paused' : failed ? 'failed' : (last || hasRunOutput) ? 'done' : sending ? 'waiting' : 'idle'
      const runTaskText = run?.task && (!last || lastAt < runAt) ? `本轮：${run.task}` : ''
      const task = thinking ? '正在思考…' : last ? firstLine(last.content, 46) : runTaskText || '等待下一轮任务'
      const chars = mine.reduce((sum, message) => sum + String(message.content || '').length, 0)
        + (hasRunOutput ? String(freshRunOutput.output).length : 0)
      return {
        member,
        last,
        count: mine.length,
        hasRunOutput,
        tokens: estimateTokens(chars),
        duration: durations[member.name] || 0,
        ago: last ? relativeTime(last.at, nowTick) : hasRunOutput ? relativeTime(run?.at, nowTick) : '',
        status,
        task,
      }
    })
  }, [team.members, teamRuns, messages, activeSpeakers, muted, sending, failedErrorAt, nowTick, durations])

  const toolActivity = useMemo(() => messages
    .flatMap((message) => (message.toolCalls || []).map((tool) => ({
      name: message.name || 'Bot',
      tool: tool.tool,
      query: tool.query,
      hits: tool.hits,
      sources: tool.sources || [],
      at: message.at,
    })))
    .slice(-30), [messages])

  const board = useMemo(() => buildBoard({
    messages,
    runs: activeMemberId ? [] : teamRuns,
    tasks: activeMemberId ? tasks.filter((task) => task.memberId === activeMemberId) : tasks,
    members: team.members,
  }), [messages, teamRuns, tasks, team.members, activeMemberId])

  const boardCounts = {
    claims: board.claims.length,
    decisions: board.decisions.length,
    artifacts: board.artifacts.length,
    dissent: board.disagreements.length,
  }
  const coverageStatus = (() => {
    if (!board.coverage) return null
    const { ok, total, failed, empty } = board.coverage
    if (!ok) return { label: `${failed + empty}/${total} 未产出`, tone: 'is-error' }
    if (failed || empty) return { label: `${ok}/${total} 有产出 · ${failed + empty} 未完成`, tone: 'is-partial' }
    return { label: `${ok}/${total} 有产出`, tone: 'is-ok' }
  })()

  const totalChars = messages.reduce((sum, message) => {
    const counted = message.role !== 'system' || message.kind === 'synthesis' || message.kind === 'coordinator'
    return counted ? sum + String(message.content || '').length : sum
  }, 0)
  const costTokens = estimateTokens(totalChars)
  const memberMessages = messages.filter((message) => message.role === 'member' || message.role === 'assistant').length
  const callCount = memberMessages
    + messages.filter((message) => message.kind === 'synthesis' || message.kind === 'coordinator').length
    + activeSpeakers.length
  const latestSynthesis = [...messages].reverse().find((message) => message.kind === 'synthesis' && String(message.content || '').trim())
  const roundArtifact = latestSynthesis
    ? { key: `msg-${latestSynthesis.id}`, title: '协作记录', text: chatMarkdown || latestSynthesis.content }
    : lastRun?.synthesis
      ? { key: `run-${lastRun.id}`, title: lastRun.task || '协作结论', text: lastRun.synthesis }
      : null
  const roundSaved = Boolean(roundArtifact && savedIds[roundArtifact.key])

  const saveText = async (key, title, text) => {
    if (!text || savingKey) return
    setSavingKey(key)
    try {
      await createNote({ title: String(title || '专家团产出').slice(0, 80), folder: '专家团', content: text })
      setSavedIds((prev) => ({ ...prev, [key]: true }))
      showToast('已存入知识库', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    } finally {
      setSavingKey('')
    }
  }
  const saveRound = () => {
    if (!roundArtifact || roundSaved) return
    saveText(roundArtifact.key, `${team.name} · ${roundArtifact.title}`, roundArtifact.text)
  }

  const visibleMessages = threadFilter
    ? messages.filter((m) => (m.threadId || '') === threadFilter || m.id === threadFilter || m.replyTo?.id === threadFilter)
    : messages

  const runState = paused
    ? { label: '已暂停', tone: 'is-paused' }
    : sending
      ? { label: '运行中', tone: 'is-live' }
      : lastRun?.status === 'error'
        ? { label: '上轮失败', tone: 'is-error' }
        : lastRun?.status === 'partial'
          ? { label: '部分完成', tone: 'is-paused' }
          : lastRun
            ? { label: '空闲', tone: 'is-done' }
            : { label: '待命', tone: '' }

  const speakerNames = activeSpeakers.length
    ? activeSpeakers.map((speaker) => speaker.name).filter(Boolean)
    : (dmMember ? [dmMember.name] : team.members.slice(0, 2).map((member) => member.name))
  const typingSpeaker = activeSpeakers[0] || (dmMember || team.members[0] || null)

  useEffect(() => {
    controlsRef.current = {
      pause: pauseRound,
      resume: resumeRound,
      stop: stopAll,
      rerun: rerunMember,
      retryRound: () => {
        if (sendingRef.current) return
        send('请重跑本轮：保留上一轮已完成的部分，只补齐失败或空产出的成员。先结论，再证据，最后列出仍不确定的部分。')
      },
      memberState: {
        muted,
        summaryFor,
        togglePause: toggleMemberPause,
        patchThread,
      },
    }
  })

  const runtimeKey = [
    runState.label, runState.tone, coverageStatus?.label || '', coverageStatus?.tone || '',
    costTokens, callCount, queue.length, sending ? 1 : 0, paused ? 1 : 0,
    messages.length, activeMemberId, partialRound ? 1 : 0,
    board.claims.length, board.decisions.length, board.disagreements.length, board.artifacts.length,
    muted.join(','), team.members.map((member) => {
      const summary = summaryFor(member.id)
      return `${member.id}:${summary?.pinned ? 1 : 0}:${summary?.archived ? 1 : 0}`
    }).join('|'),
    failedNames.join('|'), memberStats.map((item) => `${item.member.id}:${item.status}:${item.tokens}`).join(','),
  ].join('::')

  useEffect(() => {
    runtimeRef.current?.({
      board,
      coverageStatus,
      runState,
      costTokens,
      callCount,
      queue,
      sending,
      paused,
      messagesCount: messages.length,
      activeMemberId,
      memberStats,
      partialRound,
      failedNames,
      toolActivity,
      controls: controlsRef.current,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtimeKey])

  const memberRow = (m, archived = false) => {
    const summary = summaryFor(m.id)
    const pinned = summary?.pinned === true
    const unread = Number(summary?.unread) || 0
    const stats = memberStats.find((item) => item.member.id === m.id) || { status: 'idle', task: '', tokens: 0, count: 0, ago: '' }
    const statusLabel = {
      thinking: '思考中',
      waiting: '等待',
      done: '完成',
      failed: '失败',
      paused: '已暂停',
      idle: '待命',
    }[stats.status] || '待命'
    const isPaused = muted.includes(m.id)
    return (
      <div key={m.id} className={`tg-mc${activeMemberId === m.id ? ' is-active' : ''}${archived ? ' is-archived' : ''}`}>
        <button
          type="button"
          className="tg-mc-hit"
          onClick={() => (dmMember || archived ? openDm(m) : mention(m.name))}
          title={archived ? `打开已归档的私聊：${m.name}` : (dmMember ? `继续和 ${m.name} 私聊` : `@${m.name} · ${m.instructions}`)}
        >
          <AgentAvatar name={m.name} role={m.role} size={28} state={stats.status === 'thinking' ? 'thinking' : 'idle'} status={stats.status === 'thinking' ? '' : 'online'} />
          <span className="tg-mc-id">
            <b>
              <span title={m.name}>{m.name}</span>
              {m.id === leadId ? <span className="tg-lead-badge">主</span> : null}
            </b>
            <small>{m.role}</small>
          </span>
          {unread ? <span className="tg-unread-pill" title={`${unread} 条未读`}>{unread > 9 ? '9+' : unread}</span> : null}
          <span className={`tg-dot is-${stats.status}`} title={statusLabel} aria-label={`状态：${statusLabel}`} />
        </button>
        <div className="tg-mc-task" title={stats.task}>{stats.task}</div>
        <div className="tg-mc-meta">
          <span className={`tg-mc-status is-${stats.status}`}>{statusLabel}</span>
          <span>{stats.duration ? `耗时 ${Math.max(1, Math.round(stats.duration / 1000))}s · ` : ''}{stats.ago || '—'} · {stats.count ? `${stats.count} 条 · ` : stats.hasRunOutput ? '本轮有产出 · ' : ''}≈{formatTokens(stats.tokens)} tok</span>
        </div>
        <div className="tg-mc-actions">
          <button type="button" className="tg-mc-act" onClick={() => openDm(m)} title={`和 ${m.name} 私聊`} aria-label={`和 ${m.name} 私聊`}><MessageCircle size={10} /></button>
          <button type="button" className="tg-mc-act" onClick={() => rerunMember(m)} disabled={sending} title={`让 ${m.name} 单独重跑本轮`} aria-label={`让 ${m.name} 单独重跑本轮`}><RotateCcw size={10} /></button>
          <button type="button" className={`tg-mc-act${isPaused ? ' is-on' : ''}`} onClick={() => toggleMemberPause(m)} title={isPaused ? '恢复参与 @everyone' : '暂停参与 @everyone（点名仍可触发）'} aria-label={isPaused ? '恢复参与' : '暂停参与'} aria-pressed={isPaused}>
            {isPaused ? <Play size={10} /> : <Pause size={10} />}
          </button>
          <button type="button" className={`tg-mc-act${pinned ? ' is-on' : ''}`} onClick={() => patchThread(m.id, { pinned: !pinned })} title={pinned ? '取消置顶' : '置顶私聊'} aria-label={pinned ? '取消置顶' : '置顶私聊'}><Pin size={10} /></button>
          {archived ? (
            <button type="button" className="tg-mc-act" onClick={() => patchThread(m.id, { archived: false })} title="恢复这段私聊" aria-label="恢复这段私聊"><ArchiveRestore size={10} /></button>
          ) : (
            <button type="button" className="tg-mc-act" onClick={() => patchThread(m.id, { archived: true })} title="归档这段私聊" aria-label="归档这段私聊"><Archive size={10} /></button>
          )}
        </div>
      </div>
    )
  }

  const renderMessage = (message) => {
    if (message.role === 'system') {
      if (message.kind === 'synthesis') {
        const key = `msg-${message.id}`
        const saved = Boolean(savedIds[key])
        return (
          <article key={message.id} className="tg-synth">
            <div className="tg-synth-head">
              <Bot size={11} /> {message.name || '主 agent'} · 合并结论
              <time>{clockTime(message.at)}</time>
            </div>
            <MessageBody text={message.content} limit={1100} />
            <div className="tg-artifact-foot">
              <span className="tg-mono">保留分歧，不强行统一</span>
              <button
                type="button"
                className={`tg-mini-btn${saved ? ' is-done' : ''}`}
                disabled={saved || savingKey === key}
                onClick={() => saveText(key, `${team.name} · 合并结论`, message.content)}
              >
                <FilePlus2 size={10} /> {saved ? '已入库' : savingKey === key ? '保存中…' : '确认入库'}
              </button>
            </div>
          </article>
        )
      }
      if (message.kind === 'coordinator') {
        const handoffs = handoffNames(message.content, team.members)
        return (
          <div key={message.id} className="tg-route">
            <div className="tg-route-head"><Bot size={10} /> <b>{message.name || '主 agent'}</b> · 调度 <time>{clockTime(message.at)}</time></div>
            <div className="tg-route-text">{message.content}</div>
            {handoffs.length ? (
              <div className="tg-route-handoffs">
                {handoffs.map((name) => <span key={name} className="tg-handoff-chip">↳ @{name}</span>)}
              </div>
            ) : null}
          </div>
        )
      }
      const warn = /失败|错误|无法|异常/.test(String(message.content || ''))
      return (
        <div key={message.id} className={`tg-sysline${warn ? ' is-warn' : ''}`}>
          {warn ? <AlertTriangle size={11} /> : <Info size={11} />}
          <span>{message.content}</span>
        </div>
      )
    }
    if (message.role === 'user') {
      return (
        <div key={message.id} className="tg-msg is-user">
          <div className="tg-bubble is-user">
            {message.replyTo?.excerpt ? (
              <button type="button" className="tg-quote" onClick={() => setThreadFilter(message.threadId || message.id)}>
                回复 {message.replyTo.name}：{message.replyTo.excerpt}
              </button>
            ) : null}
            <div className="tg-md"><Markdown text={String(message.content || '')} /></div>
          </div>
        </div>
      )
    }
    const handoffs = handoffNames(message.content, team.members)
    return (
      <article key={message.id} className="tg-msg">
        <AgentAvatar name={message.name} role={message.roleLabel} size={26} />
        <div className="tg-msg-body">
          <div className="tg-msg-head">
            <b>{message.name}</b>
            <span>{message.roleLabel || '专家'}</span>
            <time>{clockTime(message.at)}</time>
            {dmMember ? null : (
              <button type="button" onClick={() => replyTo(team.members.find((member) => member.name === message.name) || { name: message.name }, message)} title={`回复 ${message.name}`}>
                <Reply size={10} /> 回复
              </button>
            )}
          </div>
          <div className="tg-bubble">
            {message.replyTo?.excerpt ? (
              <button type="button" className="tg-quote" onClick={() => setThreadFilter(message.threadId || message.id)}>
                回复 {message.replyTo.name}：{message.replyTo.excerpt}
              </button>
            ) : null}
            <MessageBody text={message.content} />
            {message.toolCalls?.length ? (
              <div className="tg-tools">
                {message.toolCalls.map((tool, index) => (
                  <div key={index} className="tg-tool">
                    <span><Search size={9} /> {tool.tool === 'search_knowledge' ? '检索知识库' : tool.tool === 'search_literature' ? '文献检索' : tool.tool === 'read_web' ? '读页' : tool.tool}：{tool.query} · {tool.hits} 条</span>
                    {(tool.sources || []).map((source) => (
                      <span key={`${source.url}_${source.title}`} className="tg-tool-source">
                        <a href={source.url} target="_blank" rel="noreferrer" title={source.url}>{source.title || source.url}</a>
                        <button type="button" onClick={() => saveMessageSource(source)} disabled={Boolean(sourceBusy)} title="加入团队资料，后续轮次可检索">
                          {sourceBusy === source.url ? '入库中…' : '入库'}
                        </button>
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            ) : null}
            {handoffs.length ? (
              <div className="tg-handoff">
                {handoffs.map((name) => <span key={name} className="tg-handoff-chip">↳ handoff · @{name}</span>)}
              </div>
            ) : null}
          </div>
        </div>
      </article>
    )
  }

  const boardContent = () => {
    if (dmMember) {
      return (
        <>
          <article className="tg-dm-card">
            <div className="tg-dm-card-top">
              <AgentAvatar name={dmMember.name} role={dmMember.role} size={36} status="online" />
              <div>
                <b>{dmMember.name}</b>
                <small>{dmMember.role}{activeModelLabel ? ` · ${activeModelLabel}` : ''}</small>
              </div>
            </div>
            <p>{dmMember.instructions || '还没有写角色指令。编辑团队时补上，会让这位专家的回答更稳定。'}</p>
            <div className="tg-dm-hint">独立上下文 · 不读入其他 Bot 的私聊 · 只有 {dmMember.name} 回答</div>
            <div className="tg-artifact-foot">
              <span className="tg-mono">{botMemories.length} 条私有记忆 · {botTasks.length} 条任务</span>
              <button type="button" className="tg-mini-btn" onClick={() => setDeskOpen(true)}><BookOpen size={10} /> 研究台</button>
              <button type="button" className="tg-mini-btn" onClick={openGroup}><MessageCircle size={10} /> 回群聊</button>
            </div>
          </article>

          <section className="tg-board-section">
            <div className="tg-board-sec-head"><span>主张 · THIS THREAD</span><span>{board.claims.length}</span></div>
            {board.claims.length ? board.claims.map((claim, index) => (
              <article key={`${claim.author}_${index}`} className={`tg-claim is-${claim.tone}`}>
                <div className="tg-claim-top">
                  <span className="tg-claim-author">{claim.author}</span>
                  <span className="tg-claim-tag">{CLAIM_TONE_LABEL[claim.tone]}</span>
                </div>
                <p>{claim.text}</p>
                <div className="tg-claim-meta"><span>{claim.role || dmMember.role}</span><span>{relativeTime(claim.at, nowTick)}</span></div>
              </article>
            )) : (
              <div className="tg-board-empty"><b>还没有私人主张</b><span>私聊里的回答会自动提炼到这里。</span></div>
            )}
          </section>

          <section className="tg-board-section">
            <div className="tg-board-sec-head"><span>私有记忆 · MEMORY</span><span>{botMemories.length}</span></div>
            <div className="tg-mem-list">
              {botMemories.slice(0, 6).map((item) => (
                <div key={item.id} className="tg-mem-line">
                  <span>{item.text}</span>
                  <IconBtn label="删除记忆" onClick={() => removeBotMemory(item.id)}><X size={9} /></IconBtn>
                </div>
              ))}
              {!botMemories.length ? <div className="tg-board-note">只有 {dmMember.name} 会读到这些记忆，其他 Bot 看不到。</div> : null}
            </div>
            <div className="tg-inline-add">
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

          <section className="tg-board-section">
            <div className="tg-board-sec-head">
              <span>任务队列 · TASKS</span>
              <span>{botTasks.filter((task) => ['pending', 'approved', 'running'].includes(task.status)).length} 待处理</span>
            </div>
            {botTasks.slice(0, 5).map((task) => (
              <div key={task.id} className="tg-task">
                <div className="tg-task-top">
                  <span className={`tg-task-status is-${task.status}`}>{TASK_STATUS_LABEL[task.status]}</span>
                  <span className="tg-task-text" title={task.text}>{task.text}</span>
                </div>
                <div className="tg-task-actions">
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
                  {task.status === 'running' ? <span className="tg-mono">执行中…</span> : null}
                  {['done', 'failed', 'rejected'].includes(task.status) ? (
                    <button type="button" disabled={Boolean(taskBusy)} onClick={() => dropTask(task)}>删除</button>
                  ) : null}
                </div>
                {task.note ? <small className="tg-task-note">{task.note}</small> : null}
              </div>
            ))}
            {!botTasks.length ? <div className="tg-board-note">先写一条任务，批准后才会真正执行。</div> : null}
            <div className="tg-inline-add">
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
        </>
      )
    }

    if (boardTab === 'claims') {
      return board.claims.length ? board.claims.map((claim, index) => (
        <article key={`${claim.author}_${index}`} className={`tg-claim is-${claim.tone}`}>
          <div className="tg-claim-top">
            <span className="tg-claim-author">{claim.author}</span>
            <span className="tg-claim-tag">{CLAIM_TONE_LABEL[claim.tone]}</span>
          </div>
          <p>{claim.text}</p>
          <div className="tg-claim-meta">
            <span>{claim.role || '成员'}</span>
            <span>{claim.source === 'run' ? '并行协作' : '群聊'}</span>
            <span>{relativeTime(claim.at, nowTick)}</span>
          </div>
        </article>
      )) : (
        <div className="tg-board-empty">
          <b>还没有主张</b>
          <span>发一条消息，成员产出会按「主张 · 决策 · 产出 · 分歧」自动归档。这里只做提炼，不改写原话。</span>
        </div>
      )
    }
    if (boardTab === 'decisions') {
      return board.decisions.length ? board.decisions.map((decision, index) => (
        <div key={`${decision.author}_${index}`} className={`tg-decision${decision.meta === '已完成' ? ' is-done' : ''}`}>
          <span className="tg-decision-mark">✓</span>
          <div>
            <p>{decision.text}</p>
            <small>{decision.author} · {decision.meta} {decision.at ? `· ${relativeTime(decision.at, nowTick)}` : ''}</small>
          </div>
        </div>
      )) : (
        <div className="tg-board-empty">
          <b>还没有可执行的决策</b>
          <span>主 agent 的「下一步 / 结论」段落，以及你批准的任务，会出现在这里。</span>
        </div>
      )
    }
    if (boardTab === 'artifacts') {
      return board.artifacts.length ? board.artifacts.map((artifact) => {
        const saved = Boolean(savedIds[artifact.key])
        return (
          <article key={artifact.key} className="tg-artifact">
            <div className="tg-artifact-head">
              <b title={artifact.title}>{artifact.title}</b>
              <small>{artifact.meta}</small>
            </div>
            <div className="tg-artifact-body">
              <MessageBody text={artifact.text} limit={520} />
            </div>
            <div className="tg-artifact-foot">
              <span className="tg-mono">{relativeTime(artifact.at, nowTick)}</span>
              <button
                type="button"
                className={`tg-mini-btn${saved ? ' is-done' : ''}`}
                disabled={saved || savingKey === artifact.key}
                onClick={() => saveText(artifact.key, `${team.name} · ${artifact.title}`, artifact.text)}
              >
                <FilePlus2 size={10} /> {saved ? '已入库' : savingKey === artifact.key ? '保存中…' : '确认入库'}
              </button>
            </div>
          </article>
        )
      }) : (
        <div className="tg-board-empty">
          <b>还没有产出物</b>
          <span>并行协作的合并结论，以及群聊里主 agent 的合并结果，会作为可入库产出物出现在这里。</span>
        </div>
      )
    }
    return (
      <>
        {board.disagreements.length ? board.disagreements.map((item, index) => (
          <div key={`${item.author}_${index}`} className="tg-dissent">
            <div className="tg-dissent-head"><AlertTriangle size={11} /> 分歧 · 未统一</div>
            <p>{item.text}</p>
            <small>{item.author}{item.role ? ` · ${item.role}` : ''}{item.at ? ` · ${relativeTime(item.at, nowTick)}` : ''}</small>
          </div>
        )) : (
          <div className="tg-board-empty">
            <b>没有检测到显式分歧</b>
            <span>「未统一」不等于「没有分歧」：这里只标注成员明确写出的反对、风险或矛盾。</span>
          </div>
        )}
        <div className="tg-board-note">分歧不会被自动合并。主 agent 只做标注与引用，最终判断留给你。</div>
      </>
    )
  }

  const boardTitle = dmMember ? '私聊工作台' : '共享黑板'

  return (
    <div className="tg-console">
      <div className="tg-topbar">
        <div className="tg-top-left">
          <IconBtn label={embedded ? '返回工作台' : '返回团队列表'} onClick={onBack}><ArrowLeft size={14} /></IconBtn>
          {dmMember
            ? <AgentAvatar name={dmMember.name} role={dmMember.role} size={30} status="online" />
            : <BloubAvatar size={30} state={sending ? 'working' : 'idle'} label={team.name} />}
          <div className="tg-title-block">
            <div className="tg-title-row">
              <span className="tg-title" title={activeTitle}>{activeTitle}</span>
              <span className={`tg-run-state ${runState.tone}`}>
                {sending ? <span className="tg-dot is-thinking" aria-hidden="true" /> : null}
                {runState.label}
              </span>
            </div>
            <div className="tg-sub" title={activeSubtitle}>{activeSubtitle}</div>
          </div>
        </div>
        <div className="tg-top-actions">
          {embedded ? (
            <>
              <button type="button" className="tg10-inspector-btn tg-chip" onClick={onOpenInspector} title="打开团队详情面板">
                <PanelRight size={10} /> 详情
              </button>
              <button
                type="button"
                className={`tg-chip${pane === 'board' ? ' is-on' : ''}`}
                onClick={() => setPane((value) => value === 'board' ? 'stream' : 'board')}
                aria-pressed={pane === 'board'}
                title={pane === 'board' ? '回到对话' : (dmMember ? `打开 ${dmMember.name} 的工作台` : '打开共享黑板')}
              >
                <Archive size={10} /> {pane === 'board' ? '对话' : (dmMember ? '工作台' : '黑板')}
              </button>
            </>
          ) : null}
          {dmMember ? (
            <button type="button" className="tg-chip" onClick={() => setDeskOpen(true)} title={`打开 ${dmMember.name} 的研究台`}><BookOpen size={10} /> 研究台</button>
          ) : null}
          <button type="button" className={`tg-chip${useMemory ? ' is-on' : ''}`} onClick={() => setUseMemory((value) => !value)} aria-pressed={useMemory} title="让专家读取你的长期记忆"><Brain size={10} /> 记忆{useMemory ? '·开' : '·关'}</button>
          <button type="button" className={`tg-chip${useLocalSearch ? ' is-on' : ''}`} onClick={() => setUseLocalSearch((value) => !value)} aria-pressed={useLocalSearch} title="允许检索你的笔记、闪卡与经验"><Wrench size={10} /> 资料{useLocalSearch ? '·开' : '·关'}</button>
          <button
            type="button"
            className="tg-chip"
            title="在当前团队的 Bot 浏览器里查资料；可带回群聊"
            onClick={() => onOpenBrowser?.(`${team.name} ${team.goal || ''}`.trim())}
          >
            <Globe2 size={10} /> 查资料
          </button>
          {teamSkills.length ? <span className="tg-chip" title={teamSkills.map((skill) => skill.name).join('、')}><Github size={10} /> 技能·{teamSkills.length}</span> : null}
          <IconBtn label={dmMember ? '清空这段私聊' : '清空群聊'} onClick={() => setClearOpen(true)} disabled={!messages.length}><RotateCcw size={12} /></IconBtn>
        </div>
      </div>

      {!embedded ? (
      <div className="tg-pane-tabs" role="tablist" aria-label="群聊分栏">
        <button type="button" role="tab" aria-selected={pane === 'rail'} className={pane === 'rail' ? 'is-on' : ''} onClick={() => setPane('rail')}>
          成员 <span>{team.members.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={pane === 'board'} className={pane === 'board' ? 'is-on' : ''} onClick={() => setPane('board')}>
          {dmMember ? '工作台' : '黑板'} <span>{boardTab === 'claims' ? boardCounts.claims : boardTab === 'decisions' ? boardCounts.decisions : boardTab === 'artifacts' ? boardCounts.artifacts : boardCounts.dissent}</span>
        </button>
        <button type="button" role="tab" aria-selected={pane === 'stream'} className={pane === 'stream' ? 'is-on' : ''} onClick={() => setPane('stream')}>
          消息 <span>{messages.length}</span>
        </button>
      </div>
      ) : null}

      <div className={`tg-panes is-${pane}${embedded ? ' is-embedded' : ''}`}>
        {!embedded ? (
        <aside className="tg-rail" aria-label="团队成员">
          <div className="tg-rail-head">
            <span className="tg-label">成员</span>
            <span>{liveMembers.length}/{team.members.length}</span>
          </div>
          <button type="button" className={`tg-channel${activeMemberId ? '' : ' is-on'}`} onClick={openGroup} title="团队群聊：所有专家">
            <BloubAvatar size={26} state="idle" label="团队群聊" />
            <span className="tg-channel-id">
              <b>团队群聊</b>
              <small>所有专家 · 主 agent 路由</small>
            </span>
            {chatSummary?.unread ? <span className="tg-unread-pill">{chatSummary.unread > 9 ? '9+' : chatSummary.unread}</span> : null}
          </button>
          {supervisorOf(team) ? (
            <button type="button" className={`tg-channel is-supervisor${activeMemberId === SUPERVISOR_ID ? ' is-on' : ''}`} onClick={() => openDm(supervisorOf(team))} title="和大总管对话：拆顶层任务、安排其他团队干活">
              <AgentAvatar name={supervisorOf(team).name} role="主管 Agent" size={26} status="online" />
              <span className="tg-channel-id">
                <b>{supervisorOf(team).name} <em>总</em></b>
                <small>主管 Agent · 拆单 / 跨团队派单</small>
              </span>
              {summaryFor(SUPERVISOR_ID)?.unread ? <span className="tg-unread-pill">{summaryFor(SUPERVISOR_ID).unread > 9 ? '9+' : summaryFor(SUPERVISOR_ID).unread}</span> : null}
            </button>
          ) : null}
          <div className="tg-rail-sep" />
          {orderedMembers.map((member) => memberRow(member))}
          {archivedMembers.length ? (
            <div>
              <button type="button" className="tg-archived-toggle" onClick={() => setShowArchived((value) => !value)} aria-expanded={showArchived}>
                <Archive size={9} /> 已归档 · {archivedMembers.length}
                <ChevronDown size={9} className={showArchived ? 'is-open' : ''} />
              </button>
              {showArchived ? archivedMembers.map((member) => memberRow(member, true)) : null}
            </div>
          ) : null}
          <div className="tg-rail-foot">
            <div className="tg-lead-card">
              <AgentAvatar name={leadName} role="主 agent" size={26} status="online" />
              <div>
                <b>{leadName}</b>
                <small>主 agent · 路由与合并</small>
              </div>
            </div>
          </div>
        </aside>
        ) : null}

        {(!embedded || pane === 'board') ? (
        <section className="tg-board" aria-label={boardTitle}>
          <header className="tg-board-head">
            <div>
              <span className="tg-label">{dmMember ? '成员信息' : '协作工作区'}</span>
              <h2>{boardTitle}</h2>
            </div>
            {coverageStatus ? <span className={`tg-board-status ${coverageStatus.tone}`}>{coverageStatus.label}</span> : null}
          </header>
          {!dmMember ? (
            <div className="tg-board-tabs" role="tablist" aria-label="黑板分类">
              {[
                ['claims', '主张', boardCounts.claims],
                ['decisions', '决策', boardCounts.decisions],
                ['artifacts', '产出', boardCounts.artifacts],
                ['dissent', '分歧', boardCounts.dissent],
              ].map(([key, label, count]) => (
                <button key={key} type="button" role="tab" aria-selected={boardTab === key} className={`tg-board-tab${boardTab === key ? ' is-on' : ''}`} onClick={() => setBoardTab(key)}>
                  {label} <span>{count}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="tg-board-scroll" tabIndex={0} aria-label={`${boardTitle}内容`}>
            {boardContent()}
            {!dmMember ? (
              <details className="tg-info">
                <summary><span>团队信息与提示词</span><span className="tg-mono">{teamRuns.length} 次协作 · 主 agent {leadName}</span></summary>
                <div className="tg-info-grid">
                  <div><span className="tg-label">TEAM GOAL</span><p>{team.goal || '还没有写团队目标'}</p></div>
                  <div><span className="tg-label">INSTRUCTIONS</span><p>{team.instructions || '还没有团队约定；编辑团队时补充一次即可。'}</p></div>
                </div>
                {teamSkills.length ? (
                  <div className="tg-info-chips">
                    {teamSkills.map((skill) => <span key={skill.id}>{skill.name} · {skill.source === 'github' ? 'GitHub' : '技能'}</span>)}
                  </div>
                ) : null}
                <div className="tg-info-chips">
                  <button type="button" onClick={() => insertPrompt('请精读下面的材料，让每位专家独立给出结论，再交叉验证分歧：')}>精读 · 交叉验证</button>
                  <button type="button" onClick={() => insertPrompt('请找出这些观点之间的矛盾，并指出哪一方证据更弱：')}>找矛盾</button>
                  <button type="button" onClick={() => insertPrompt('把刚才的结论整理成 5 张问答闪卡，只保留可验证的部分。')}>生成复习卡</button>
                </div>
              </details>
            ) : null}
          </div>
        </section>
        ) : null}

        {(!embedded || pane !== 'board') ? (
        <section className="tg-stream" aria-label="消息流">
          <header className="tg-stream-head">
            <div>
              <span className="tg-label">{dmMember ? '私聊线程' : '消息线程'}</span>
              <h2>{dmMember ? `与 ${dmMember.name} 的私聊` : '群聊'}</h2>
            </div>
            <div className="tg-stream-tools">
              {threadFilter ? (
                <button type="button" className="tg-thread-pill" onClick={() => setThreadFilter('')} title="退出线程过滤">
                  <span>线程 · {visibleMessages.length} 条</span><X size={9} />
                </button>
              ) : null}
            </div>
          </header>
          {notice ? <div className="tg-notice"><Info size={11} /><span>{notice}</span></div> : null}
          {error ? (
            <div className="tg-error" role="alert">
              <AlertTriangle size={12} />
              <span>{error}</span>
              <button type="button" onClick={() => setReloadKey((key) => key + 1)}>重试</button>
            </div>
          ) : null}
          {!dmMember && partialRound ? (
            <div className="tg-partial-banner" role="status">
              <AlertTriangle size={12} />
              <span>
                部分完成：{failedNames.length ? `${failedNames.slice(0, 2).join('、')}${failedNames.length > 2 ? ` 等 ${failedNames.length} 位` : ''}调用失败` : '这一轮有成员未产出'}
                ，其余专家的产出与合并结论已保留。
              </span>
            </div>
          ) : null}
          <div className="tg-stream-scroll" ref={scroller} onScroll={handleScroll} tabIndex={0} aria-label="消息列表" aria-busy={loading || sending}>
            {loading ? (
              <div>
                <div className="tg-loading"><Spinner size={14} /> 正在读取群聊…</div>
                <div className="tg-skeleton"><i /><i /><i /></div>
              </div>
            ) : visibleMessages.length ? (
              visibleMessages.map(renderMessage)
            ) : dmMember ? (
              <div className="tg-empty-chat">
                <AgentAvatar name={dmMember.name} role={dmMember.role} size={54} status="online" />
                <b>{dmMember.supervisor ? `和${dmMember.name}对话` : `和 ${dmMember.name} 私聊`}</b>
                <p>{dmMember.supervisor
                  ? '直接说顶层任务。大总管会拆成子任务、按团队与成员派单，结果回到这条对话；也可以只让它回答，不派单。'
                  : `${dmMember.role}。这是一条独立线程，只有你和 ${dmMember.name}，不会读入其他 Bot 的私聊。`}</p>
                <div className="tg-empty-prompts">
                  {(dmMember.supervisor ? [
                    ['安排其他团队并行推进', '请把这个顶层任务拆给其他团队并行推进，每个团队只做自己那部分；最后给 5 行回执。'],
                    ['先拆单，不改内容', '先把任务拆成可独立验收的子任务，写清交付物、验收标准和负责人，不要替成员写内容。'],
                    ['只要 5 行回执', '不要展开过程，只给 5 行回执：任务 / 派单 / 产出 / 证据与来源 / 下一步。'],
                  ] : [
                    ['诊断我的缺口', '先判断我现在最该补的是什么，再给我一个最小验证题。'],
                    ['拆成三步', '把这个问题拆成今天能完成的三步，并说明每一步的完成标准。'],
                    ['检查证据缺口', '指出你刚才结论里仍然缺乏依据的部分，并给出可验证的下一步。'],
                  ]).map(([label, text]) => (
                    <button key={label} type="button" onClick={() => insertPrompt(text)}>{label}</button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="tg-empty-chat">
                <BloubAvatar size={50} state={sending ? 'working' : 'idle'} label={team.name} />
                <div className="tg-empty-avatars">
                  {team.members.slice(0, 4).map((member, index) => (
                    <AgentAvatar key={member.id} name={member.name} role={member.role} size={34} status={index === 0 ? 'online' : ''} />
                  ))}
                </div>
                <b>群聊已就绪</b>
                <p>直接提问，主 agent 会先路由，再让成员依次或并行发言；用「@名字」点名，用「@everyone」全员回答。</p>
                <div className="tg-empty-prompts">
                  <button type="button" onClick={() => insertPrompt('请让每位专家先独立判断这个问题，再指出彼此分歧：')}>让专家先独立判断</button>
                  <button type="button" onClick={() => insertPrompt('请让团队用 @everyone 从不同角色给出方案，并保留反对意见：')}>全员多角色方案</button>
                  <button type="button" onClick={() => insertPrompt('请把上一轮结论整理成可验证的下一步，并标注证据缺口：')}>整理下一步与证据缺口</button>
                </div>
              </div>
            )}
            {sending ? (
              <TypingLine names={speakerNames} speaker={typingSpeaker} start={roundStart} />
            ) : null}
          </div>
          {!atBottom && visibleMessages.length ? (
            <button type="button" className="tg-jump" onClick={jumpToLatest}><ArrowDown size={11} /> 最新</button>
          ) : null}
          {messages.length ? (
            <div className="tg-stream-foot">
              <OutputActions title={`${activeTitle}对话记录`} markdown={chatMarkdown} onNavigate={onNavigate} />
            </div>
          ) : null}
        </section>
        ) : null}
      </div>

      <footer className="tg-dock">
        <div className="tg-costbar">
          <span className={`tg10-run-chip ${runState.tone || ''}`}>
            <i aria-hidden="true" />
            {runState.label}
          </span>
          <span className="tg-cost-main">
            <span>估算用量</span>
            <b title="按消息字符估算，不是真实计费">≈ {formatTokens(costTokens)} tok</b>
            <span className="tg-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.round(costTokens / 240))}%` }} /></span>
          </span>
          <span className="tg-cost-meta">≈ {callCount} 次调用 · {messages.length} 条消息{queue.length ? ` · ${queue.length} 条排队` : ''}{failedNames.length ? ` · ${failedNames.length} 位失败` : ''}</span>
          <div className="tg-controls">
            {sending ? <button type="button" className="tg-ctrl" onClick={pauseRound}><Pause size={10} /> 暂停</button> : null}
            {!sending && paused ? <button type="button" className="tg-ctrl" onClick={resumeRound}><Play size={10} /> 继续</button> : null}
            {(sending || paused || queue.length > 0) ? <button type="button" className="tg-ctrl is-danger" onClick={stopAll}><Square size={9} /> 停止</button> : null}
            <button type="button" className="tg-ctrl is-save" onClick={saveRound} disabled={!roundArtifact || roundSaved} title={roundArtifact ? '把本轮产出与结论存入知识库' : '还没有可入库的产出'}>
              <FilePlus2 size={10} /> {roundSaved ? '已入库' : '确认入库'}
            </button>
          </div>
        </div>

        <form className={`tg-composer tg10-composer${input.trim() ? ' has-text' : ''}`} onSubmit={(e) => { e.preventDefault(); send() }}>
          {dmMember ? (
            <div className="tg-dm-note">
              <AgentAvatar name={dmMember.name} role={dmMember.role} size={18} />
              <span title={profileLabelFor(dmMember) ? `独立模型：${profileLabelFor(dmMember)}` : ''}>私聊 · {dmMember.name} · 独立上下文{profileLabelFor(dmMember) ? ` · ${profileLabelFor(dmMember)}` : ''}</span>
              <button type="button" onClick={openGroup}>回群聊</button>
            </div>
          ) : (
            <>
              {(mentionOpen || replyMember || mentionOptions.length) ? (
                <div className="tg-mention-row">
                  {replyMember ? <button type="button" className="tg-mention is-target" onClick={() => setReplyMember(null)}>定向：@{replyMember.name}<X size={9} /></button> : null}
                  <button type="button" className="tg-mention is-everyone" onClick={mentionEveryone} title={muted.length ? `跳过 ${muted.length} 位暂停成员` : '所有成员都回答'}>
                    @everyone{muted.length ? ` · ${team.members.length - muted.length} 活跃` : ''}
                  </button>
                  {team.members.map((member) => (
                    <button
                      key={member.id}
                      type="button"
                      className={`tg-mention${muted.includes(member.id) ? ' is-off' : ''}`}
                      onClick={() => mention(member.name)}
                      title={muted.includes(member.id) ? `${member.name} 已暂停 @everyone，点名仍可触发` : `@${member.name}`}
                    >
                      @{member.name}
                    </button>
                  ))}
                </div>
              ) : null}
              {mentionOptions.length > 0 && (
                <div className="tg-suggest" role="listbox" aria-label="成员补全">
                  {mentionOptions.map((name) => (
                    <button key={name} type="button" role="option" aria-selected="false" className="tg-suggest-item" onClick={() => completeMention(name)}>
                      <AtSign size={9} /> {name}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {queue.length ? (
            <div className="tg-queue" aria-label="跟进队列">
              <span className="tg-label">NEXT · {queue.length}</span>
              {queue.map((text, index) => (
                <span key={`${index}_${text.slice(0, 12)}`} className="tg-queue-item">
                  <b>{index + 1}</b>
                  <span>{text}</span>
                  <button type="button" onClick={() => updateQueue(queue.filter((_, i) => i !== index))} aria-label="移除这条跟进"><X size={9} /></button>
                </span>
              ))}
            </div>
          ) : null}

          {composerMenu === 'plus' ? (
            <div className="tg10-pop" role="menu" aria-label="消息工具">
              <button type="button" role="menuitem" onClick={() => { attachRef.current?.click(); setComposerMenu('') }}>
                <Paperclip size={12} /><span><b>上传附件</b><small>文本类附件先入库，团队后续仍可检索</small></span>
              </button>
              <button type="button" role="menuitem" onClick={() => { setNotePicker(true); setComposerMenu('') }}>
                <BookOpen size={12} /><span><b>引用笔记</b><small>插入 [[笔记]]，由本地检索读取</small></span>
              </button>
              <button type="button" role="menuitem" onClick={() => { setSlashOpen(true); setSlashQuery(''); setComposerMenu(''); inputRef.current?.focus() }}>
                <span className="tg10-slash-icon">/</span><span><b>斜杠命令</b><small>/skill · /mcp · /plugin · /model</small></span>
              </button>
              {!dmMember ? (
                <button type="button" role="menuitem" onClick={() => { mentionEveryone(); setComposerMenu('') }}>
                  <AtSign size={12} /><span><b>@everyone</b><small>所有未暂停的成员都回答</small></span>
                </button>
              ) : null}
              <button type="button" role="menuitem" onClick={() => { setSuggestOpen((value) => !value); setComposerMenu('') }}>
                <Sparkles size={12} /><span><b>建议问题</b><small>插入一条可直接发送的提示</small></span>
              </button>
              {input.trim() ? (
                <button type="button" role="menuitem" onClick={() => { updateInput(''); setComposerMenu('') }}>
                  <RotateCcw size={12} /><span><b>清空草稿</b><small>只清空输入框</small></span>
                </button>
              ) : null}
            </div>
          ) : null}

          {notePicker ? (
            <div className="tg10-pop tg10-note-pop" role="dialog" aria-label="引用笔记">
              <div className="tg10-note-search">
                <Search size={11} />
                <input
                  value={noteQuery}
                  onChange={(event) => setNoteQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      if (noteOptions[0]) attachNote(noteOptions[0])
                    }
                    if (event.key === 'Escape') { event.preventDefault(); setNotePicker(false) }
                  }}
                  placeholder="搜索笔记标题或路径"
                  autoFocus
                />
              </div>
              <div className="tg10-note-list">
                {noteOptions.map((note) => (
                  <button key={note.path || note.name} type="button" className="tg10-note-row" onClick={() => attachNote(note)}>
                    <BookOpen size={11} />
                    <span><b>{note.title || note.name}</b><small>{note.path || note.folder || ''}</small></span>
                  </button>
                ))}
                {!noteOptions.length ? <div className="tg10-pop-empty">没有匹配的笔记。</div> : null}
              </div>
              <button type="button" className="tg10-pop-foot" onClick={() => onNavigate?.('vault')}>
                打开笔记库
              </button>
            </div>
          ) : null}

          {suggestOpen ? (
            <div className="tg10-pop tg10-suggest-pop" role="menu" aria-label="建议问题">
              {roundSuggestions.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    updateInput(`${input}${input && !/\s$/.test(input) ? ' ' : ''}${item.text}`)
                    setSuggestOpen(false)
                    inputRef.current?.focus()
                  }}
                >
                  <Sparkles size={10} /> {item.label}
                </button>
              ))}
            </div>
          ) : null}

          {slashOpen ? (
            <div className="tg10-pop tg10-slash-pop" role="listbox" aria-label="斜杠命令">
              <div className="tg10-pop-head"><span>命令</span><small>/skill · /mcp · /plugin · /model</small></div>
              {slashFiltered.slice(0, 10).map((item) => (
                <button key={item.id} type="button" role="option" aria-selected="false" onClick={item.run}>
                  <span className="tg10-slash-label">{item.label}</span>
                  <small>{item.hint}</small>
                </button>
              ))}
              {!slashFiltered.length ? <div className="tg10-pop-empty">没有匹配的命令或技能。</div> : null}
            </div>
          ) : null}

          {modelOpen ? (
            <div className="tg10-pop tg10-model-pop" role="dialog" aria-label="切换当前 Bot 模型">
              <div className="tg10-pop-head"><span>{dmMember?.supervisor ? '大总管的模型' : `${activeModelMember?.name || 'Bot'} 的模型`}</span><button type="button" onClick={() => setModelOpen(false)} aria-label="关闭模型选择"><X size={10} /></button></div>
              <button type="button" className={`tg10-model-option${!activeModelMember?.profileId && !dmMember?.supervisor ? ' is-on' : ''}`} onClick={() => changeModel('')} disabled={Boolean(modelBusy)}>
                <span><b>跟随团队默认</b><small>{config?.profiles?.find((p) => p.id === config?.activeProfileId)?.name || '当前默认模型'}</small></span>
                {modelBusy === 'default' ? <Spinner size={11} /> : null}
              </button>
              {(config?.profiles || []).map((profile) => {
                const current = dmMember?.supervisor ? team.supervisor?.profileId === profile.id : activeModelMember?.profileId === profile.id
                return (
                  <button key={profile.id} type="button" className={`tg10-model-option${current ? ' is-on' : ''}`} onClick={() => changeModel(profile.id)} disabled={Boolean(modelBusy)}>
                    <span><b>{profile.name}</b><small>{profile.model}{profile.hasKey ? '' : ' · 无 Key'}</small></span>
                    {modelBusy === profile.id ? <Spinner size={11} /> : current ? <Check size={11} /> : null}
                  </button>
                )
              })}
              {!(config?.profiles || []).length ? <div className="tg10-pop-empty">还没有模型配置。先在团队沙箱里添加或选择一个模型。</div> : null}
            </div>
          ) : null}

          {attachments.length ? (
            <div className="tg10-attach-row" aria-label="待发送附件">
              {attachments.map((file) => (
                <span key={file.id} className="tg10-attach">
                  <Paperclip size={9} />
                  <b>{file.name}</b>
                  <small>{Math.max(1, Math.round(file.size / 1024))}KB</small>
                  <button type="button" onClick={() => setAttachments((list) => list.filter((item) => item.id !== file.id))} aria-label={`移除 ${file.name}`}><X size={9} /></button>
                </span>
              ))}
            </div>
          ) : null}
          <input ref={attachRef} type="file" multiple accept=".txt,.md,.csv,.json,.html,.xml,.js,.ts,.jsx,.tsx,.py,.tex,.log,.yml,.yaml,text/*" hidden onChange={onAttachFiles} />

          <div className="tg10-composer-input">
            <textarea
              ref={inputRef}
              className="tg-textarea"
              rows={2}
              value={input}
              onChange={(e) => {
                const value = e.target.value
                updateInput(value)
                if (/(?:^|\s)@[^\s@]{0,20}$/.test(value)) setMentionOpen(true)
                const slash = value.match(/(?:^|\s)\/([^\s/]*)$/)
                setSlashOpen(Boolean(slash))
                setSlashQuery(slash ? slash[1] : '')
              }}
              onFocus={() => setComposerMenu('')}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { setSlashOpen(false); setModelOpen(false); setMentionOpen(false); return }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (slashOpen && slashFiltered[0]) { slashFiltered[0].run(); return }
                  send()
                }
              }}
              placeholder={dmMember
                ? `继续和 ${dmMember.name} 私聊；Enter 发送。`
                : '问问团队；支持 @点名、@everyone。Enter 发送。'}
            />
          </div>
          <div className="tg10-composer-bar">
            <div className="tg10-composer-tools">
              <button
                type="button"
                className={`tg10-tool-btn${composerMenu === 'plus' ? ' is-on' : ''}`}
                onClick={() => { setComposerMenu((value) => value === 'plus' ? '' : 'plus'); setNotePicker(false); setSuggestOpen(false) }}
                title="更多消息工具"
                aria-expanded={composerMenu === 'plus'}
              >
                <Plus size={14} />
              </button>
              <button
                type="button"
                className="tg10-tool-btn"
                onClick={() => attachRef.current?.click()}
                disabled={attachBusy}
                title="上传附件（文本类；PDF/图片请先导入资料库）"
              >
                {attachBusy ? <Spinner size={12} /> : <Paperclip size={13} />}
                <span className="tg10-tool-label">附件</span>
              </button>
              <button
                type="button"
                className={`tg10-tool-btn${notePicker ? ' is-on' : ''}`}
                onClick={() => { setNotePicker((value) => !value); setComposerMenu(''); setSuggestOpen(false) }}
                title="引用笔记（把笔记链接插入消息）"
                aria-expanded={notePicker}
              >
                <BookOpen size={13} />
                <span className="tg10-tool-label">引用笔记</span>
              </button>
              <button
                type="button"
                className={`tg10-tool-btn${slashOpen ? ' is-on' : ''}`}
                onClick={() => { setSlashOpen((value) => !value); setSlashQuery(''); setComposerMenu(''); setSuggestOpen(false); inputRef.current?.focus() }}
                title="斜杠命令：/skill · /mcp · /plugin · /model"
                aria-expanded={slashOpen}
              >
                <span className="tg10-slash-icon">/</span>
                <span className="tg10-tool-label">命令</span>
              </button>
              {!dmMember ? (
                <button
                  type="button"
                  className={`tg10-tool-btn${mentionOpen ? ' is-on' : ''}`}
                  onClick={revealMention}
                  title="点名成员"
                >
                  <AtSign size={13} />
                  <span className="tg10-tool-label">点名</span>
                </button>
              ) : null}
              {activeModelLabel ? (
                <button
                  type="button"
                  className={`tg10-model-chip${modelOpen ? ' is-on' : ''}`}
                  onClick={() => { setModelOpen((value) => !value); setSlashOpen(false); setComposerMenu('') }}
                  title={`当前模型：${activeModelLabel} · 在团队页内切换`}
                >
                  <Bot size={10} />
                  <span>{activeModelLabel.length > 24 ? `${activeModelLabel.slice(0, 24)}…` : activeModelLabel}</span>
                </button>
              ) : null}
            </div>
            <div className="tg10-composer-actions">
              {queue.length ? <span className="tg10-queue-hint">{queue.length} 条跟进</span> : null}
              {sending ? (
                <button type="button" className="tg10-stop-btn" onClick={stopAll} title="停止本轮并清空跟进队列">
                  <Square size={10} /> 停止
                </button>
              ) : null}
              <button type="submit" className="tg10-send-btn" disabled={!input.trim()} title={sending ? '加入跟进队列（Enter）' : '发送（Enter）'}>
                <span>{sending ? '加入队列' : '发送'}</span>
                <CornerDownLeft size={12} />
              </button>
            </div>
          </div>
          <div className="tg-hint">
            <span>{dmMember ? '这条私聊不会读入其他 Bot 的私聊上下文。' : '支持点名、线程回复；发送中继续输入会进入跟进队列。'}</span>
            <span className="tg-mono">ENTER 发送 · SHIFT+ENTER 换行 · 成本为估算</span>
          </div>
        </form>
      </footer>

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

      {dmMember && !dmMember.supervisor ? (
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