import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, Bot, CalendarDays, ChevronRight, CornerDownLeft, GraduationCap, Highlighter, History, Layers, ListTodo,
  Plug, Sparkles, SquarePen, Trash2, Users, Wrench, X,
} from 'lucide-react'
import Markdown from '../lib/markdown.jsx'
import { api, getJson, runTeamApi, webSearchApi, discoverSkillsApi, createSeedApi } from '../lib/api.js'
import {
  buildWebContextBlock, needsWebLookup, shouldSuggestTeam, webQueryOf, wantsSkillDiscovery, suggestionPrompt,
} from '../lib/ai.js'
import { useApp } from '../lib/app-context.jsx'
import { buildMentionCatalog, buildMentionTask, prepareMentionRoute } from '../lib/mentions.js'
import { COMMAND_HELP, matchIntent, parseAction, runIntentKey } from '../lib/intents.js'
import StatusMark from './StatusMark.jsx'
import LiquidOrb from './bits/anim/LiquidOrb.jsx'
import { buildPersona, loadProfileSettings, personaPrompt } from './personalization.js'
import { RunCard } from '../views/teams/TeamsView.jsx'
import SkillCandidateCard from './agent/SkillCandidateCard.jsx'
import Reasoning from './ai/Reasoning.jsx'
import MessageActions from './ai/MessageActions.jsx'
import SuggestionCard from './ai/SuggestionCard.jsx'
import SelectionToolbar from './ai/SelectionToolbar.jsx'
import AnnotationsDialog from './ai/AnnotationsDialog.jsx'
import SpeechButton from './ai/SpeechButton.jsx'
import AiVoiceFallback from './ai/AiVoiceFallback.jsx'
import { addAnnotation, useAnnotations } from './ai/annotations.js'
import { useChatStyle, readReasoningEffort } from './ai/chat-prefs.js'
import { appendTranscript } from '../lib/speech.js'
import { focusTimer } from '../lib/focus-timer.js'
import { addReminder, formatReminder, parseReminder } from '../lib/reminders.js'
import { islandStore } from './island/island-store.js'
import './agent/agent.css'
import './assistant.css'

const SHORTCUTS = [
  { label: '总结今天', text: '根据我的课程、作业和待办，告诉我今天还剩什么没做，按优先级列出来。' },
  { label: '查资料', text: '查一下最近一年关于「间隔复习」的新研究，给我来源链接。' },
  { label: '找方法', text: '帮我找一个能提升专注力的 skill 或工具' },
  { label: '建种子', text: '建种子：把今天最关键的一个想法记下来' },
  { label: '拉专家团', text: '让合适的专家团检查我当前的学习问题，指出证据不足和下一步行动' },
  { label: '开始复习', text: '开始复习' },
  { label: '打开伴学计划', text: '打开伴学计划' },
  { label: '搜索笔记：梯度', text: '搜索笔记：梯度' },
]

const uid = () => `ga_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

const PAGE_LABEL = {
  chat: '对话', palace: '知栖', vault: '笔记与图谱', canvas: '画布', mindmap: '思维导图', workflows: '工作流', cards: '闪卡', plan: '伴学计划', teams: '专家团',
  commons: '经验库', community: '知识社区', receipt: '学习回执', settings: '设置', profile: '个人主页', dream: '梦境',
}

export default function GlobalAssistant({ view, onNavigate, openSignal = 0 }) {
  const { plan, cards, vault, canChat, offline, conversations, teams: teamsData, skills, plugins, loadConversation, refreshTeams, addSkill, savePlan, deleteTeam } = useApp()
  const [open, setOpen] = useState(false)
  const [aura, setAura] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [voiceFallback, setVoiceFallback] = useState(false)
  const [voiceNotice, setVoiceNotice] = useState('')
  const [thread, setThread] = useState(() => {
    try {
      const list = JSON.parse(localStorage.getItem('coisle.global.thread.v1') || '[]')
      return Array.isArray(list) ? list.slice(-60) : []
    } catch { return [] }
  })
  const [previewId, setPreviewId] = useState(null)
  const [annotationsOpen, setAnnotationsOpen] = useState(false)
  const [stretch, setStretch] = useState(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [slashIndex, setSlashIndex] = useState(0)
  const [injected, setInjected] = useState([])
  const chatStyle = useChatStyle()
  const annotations = useAnnotations()
  const [profile, setProfile] = useState(loadProfileSettings)
  const inputRef = useRef(null)
  const bodyRef = useRef(null)
  const busyRef = useRef(false)
  const persona = useMemo(() => buildPersona(profile), [profile])
  const mentionCatalog = useMemo(() => buildMentionCatalog({ conversations, teamsData }), [conversations, teamsData])

  useEffect(() => {
    if (open) setProfile(loadProfileSettings())
  }, [open])

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setOpen((v) => !v)
      }
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!openSignal) return undefined
    setOpen(true)
    setAura(true)
    const t = setTimeout(() => setAura(false), 1000)
    return () => clearTimeout(t)
  }, [openSignal])

  // 久用提醒：岛已经负责视觉/声音，全局 AI 打开时同步显示一条可执行的休息建议。
  useEffect(() => {
    const onLongUse = (event) => {
      setStretch({ minutes: Math.max(1, Number(event?.detail?.minutes) || 45), at: Date.now() })
    }
    window.addEventListener('coisle:long-use', onLongUse)
    return () => window.removeEventListener('coisle:long-use', onLongUse)
  }, [])

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 80)
  }, [open])

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [thread, busy])

  // 全局 AI 对话持久化：关闭面板/刷新后仍能查看；只存本机，可一键清空。
  useEffect(() => {
    try { localStorage.setItem('coisle.global.thread.v1', JSON.stringify(thread.slice(-60))) } catch { /* ignore */ }
  }, [thread])

  const clearThread = () => {
    setThread([])
    setPreviewId(null)
    try { localStorage.removeItem('coisle.global.thread.v1') } catch { /* ignore */ }
  }

  const context = useMemo(() => {
    const lines = [
      `当前页面：${PAGE_LABEL[view] || view}`,
      `笔记 ${vault?.stats?.notes || 0} 篇，闪卡 ${cards?.stats?.total || 0} 张，待复习 ${cards?.stats?.due || 0} 张。`,
    ]
    const t = plan?.today
    if (t) {
      lines.push(`今天是 ${t.date}（${t.weekdayLabel}）。`)
      if (t.courses?.length) lines.push(`今天课程：${t.courses.map((c) => `${c.start}-${c.end} ${c.name}`).join('；')}。`)
      if (t.assignments?.length) lines.push(`今天截止：${t.assignments.map((a) => a.title).join('、')}。`)
      if (t.overdue?.length) lines.push(`逾期：${t.overdue.map((a) => `${a.title}（${a.due}）`).join('、')}。`)
      const todos = (plan.todos || []).filter((x) => !x.done).slice(0, 6)
      if (todos.length) lines.push(`待办：${todos.map((x) => x.text).join('、')}。`)
    }
    return lines.join('\n')
  }, [view, plan, cards, vault])

  const glance = [
    { id: 'courses', icon: CalendarDays, label: '今日课程', value: `${plan?.today?.courses?.length || 0} 节`, target: 'plan' },
    { id: 'due', icon: GraduationCap, label: '今天截止', value: `${plan?.today?.assignments?.length || 0} 项`, target: 'plan' },
    { id: 'todos', icon: ListTodo, label: '待办', value: `${(plan?.todos || []).filter((t) => !t.done).length} 项`, target: 'plan' },
    { id: 'review', icon: Layers, label: '待复习', value: `${cards?.stats?.due || 0} 张`, target: 'cards' },
  ]

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(String(text || ''))
    } catch {
      pushThread({ role: 'assistant', text: '浏览器不允许访问剪贴板；可以手动选中复制。' })
    }
  }

  const dismiss = () => { setOpen(false); setAura(false) }

  const pushThread = (message) => setThread((prev) => [...prev, { id: uid(), at: Date.now(), ...message }])
  const threadDigest = (rounds = 2) => thread
    .filter((message) => (message.role === 'user' || message.role === 'assistant') && message.text)
    .slice(-(rounds * 2))
    .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${String(message.text).slice(0, 900)}`)
    .join('\n\n')
  const lastAssistantText = () => [...thread].reverse().find((message) => message.role === 'assistant' && message.text)?.text || ''
  const recentRounds = (rounds = 2) => thread
    .filter((message) => (message.role === 'user' || message.role === 'assistant') && message.text)
    .slice(-(rounds * 2))
    .map((message) => ({ role: message.role, text: String(message.text).slice(0, 900) }))

  // 跳转对话 / 专家团时把全局 AI 的页面上下文与最近两轮一起带过去。
  // Shell 只透传 {prompt}，因此 chat 另存一份 sessionStorage 交接；teams 直接放在 payload 里。
  const navigateWithHandoff = (target, payload = null) => {
    if ((target === 'chat' || target === 'teams') && payload?.prompt) {
      const summary = {
        contextSummary: payload.contextSummary || context,
        recent: Array.isArray(payload.recent) ? payload.recent : recentRounds(2),
        source: 'global',
      }
      if (target === 'chat') {
        try {
          sessionStorage.setItem('coisle.globalHandoff', JSON.stringify({
            prompt: String(payload.prompt || ''),
            ...summary,
            at: Date.now(),
          }))
        } catch { /* ignore */ }
      }
      onNavigate?.(target, { ...payload, ...summary })
      return
    }
    onNavigate?.(target, payload)
  }

  // SuperAgent 的非跳转动作：计时、老师模式、提醒。返回 true 表示已处理。
  const runSuperIntent = async (intent) => {
    if (!intent) return false
    if (intent.target === 'supervisor') {
      window.dispatchEvent(new Event('coisle:supervisor-open'))
      pushThread({ role: 'assistant', text: '> 已打开全局大总管。你只告诉它要做什么，它会决定派给哪个团队或哪几位 Bot。' })
      setOpen(false)
      return true
    }
    if (intent.target === 'teams' && intent.payload?.deleteTeamName !== undefined) {
      const name = String(intent.payload.deleteTeamName || '').trim()
      let teams = Array.isArray(teamsData?.teams) ? teamsData.teams : []
      try {
        const fresh = await api.getTeams()
        if (Array.isArray(fresh?.teams)) teams = fresh.teams
      } catch { /* 用本地缓存 */ }
      if (!name) {
        pushThread({ role: 'assistant', text: `> 要删除哪个专家团？现在有：${teams.map((team) => `「${team.name}」`).join('、') || '（还没有团队）'}。直接说「删除专家团 <名字>」。` })
        return true
      }
      const exact = teams.find((team) => team.name === name)
      const fuzzy = teams.filter((team) => team.name.includes(name) || name.includes(team.name))
      const target = exact || (fuzzy.length === 1 ? fuzzy[0] : null)
      if (!target) {
        pushThread({ role: 'assistant', text: `> 没有找到唯一的「${name}」。可选：${teams.map((team) => `「${team.name}」`).join('、') || '（还没有团队）'}。` })
        return true
      }
      try {
        await deleteTeam(target.id)
        await refreshTeams?.()
        pushThread({ role: 'assistant', text: `> 已删除专家团「${target.name}」；历史协作记录保留。` })
      } catch (err) {
        pushThread({ role: 'assistant', text: `> 删除「${target.name}」失败：${String(err?.message || err).slice(0, 160)}` })
      }
      return true
    }
    if (intent.target === 'focus') {
      if (intent.payload?.stop) {
        focusTimer.pause()
        const state = focusTimer.getSnapshot?.() || {}
        focusTimer.reset(state.minutes || 25)
        pushThread({ role: 'assistant', text: '> 已停止专注计时；本次不计入完成。' })
      } else {
        const minutes = Math.max(1, Math.min(180, Number(intent.payload?.minutes) || 25))
        focusTimer.start(minutes)
        pushThread({ role: 'assistant', text: `> 已开始 ${minutes} 分钟专注。计时在灵动岛里走，结束会响铃；随时可以点停止。` })
      }
      return true
    }
    if (intent.target === 'teach') {
      const topic = String(intent.payload?.topic || '').trim()
      if (!topic) return false
      navigateWithHandoff('chat', {
        prompt: `请当我的老师，从零开始教我「${topic}」。假设我完全不懂这个领域：先用一个生活里能看到的例子建立直觉，再给定义，再分两步演示，最后出一道只考一个关键步骤的小题（先不要公布答案）。不要一上来堆术语，也不要直接给我完整答案。`,
        contextSummary: `老师模式 · ${topic}`,
      })
      pushThread({ role: 'assistant', text: `> 已切到老师模式：从零讲「${topic}」，先例子后定义，最后用一道小题检验。` })
      return true
    }
    if (intent.target === 'plan_batch') {
      const items = (Array.isArray(intent.payload?.items) ? intent.payload.items : [])
        .map((item) => String(item || '').trim())
        .filter((item) => item.length >= 2)
        .slice(0, 8)
      if (!items.length) {
        pushThread({ role: 'assistant', text: '> 没有识别到要加入的待办。' })
        return true
      }
      const now = Date.now()
      const todos = items.map((text, index) => ({
        id: `todo_${now.toString(36)}_${index}`,
        text,
        done: false,
        createdAt: new Date(now).toISOString(),
      }))
      try {
        if (!savePlan) throw new Error('当前环境不支持写入计划')
        await savePlan({ ...(plan || {}), todos: [...todos, ...((plan?.todos) || [])] })
        pushThread({ role: 'assistant', text: `> 已加入 ${items.length} 条待办：\n${items.map((item) => `- ${item}`).join('\n')}` })
      } catch (err) {
        pushThread({ role: 'assistant', text: `> 待办没有写入：${err?.message || '保存失败'}` })
      }
      return true
    }
    if (intent.target === 'reminder') {
      const raw = String(intent.payload?.text || '').trim()
      const parsed = parseReminder(raw)
      if (!parsed) {
        pushThread({ role: 'assistant', text: `> 还差一个时间。可以这样说：「20:30 背单词」「30 分钟后喝水」「明天 9 点交作业」。` })
        return true
      }
      const result = addReminder({ text: parsed.text, at: parsed.at, source: 'global' })
      pushThread({
        role: 'assistant',
        text: result.ok
          ? `> 已设置本机提醒：${parsed.text} · ${formatReminder(result.reminder)}。应用开着时，到点灵动岛会响铃；关闭浏览器不会后台推送。`
          : `> 提醒没有保存：${result.error}`,
      })
      return true
    }
    return false
  }

  // `/` 面板：复用现有 skills / plugins 数据与本机 chat-prefs，不新增后端。
  // 技能/插件只在本轮注入说明，不静默启用；选中后显示为可移除 chip。
  const slashItems = useMemo(() => {
    const commands = [
      {
        id: 'cmd:browser', kind: 'command', name: '内置浏览器', label: '/浏览器', hint: '打开内置浏览器（可搜索）', icon: ChevronRight,
        run: () => { navigateWithHandoff('browser'); dismiss() },
      },
      {
        id: 'cmd:supervisor', kind: 'command', name: '大总管', label: '/大总管', hint: '唯一调度入口：由它决定派给哪个团队或 Bot', icon: Bot,
        run: () => { window.dispatchEvent(new Event('coisle:supervisor-open')); dismiss() },
      },
      {
        id: 'cmd:teams', kind: 'command', name: '专家团', label: '/专家团', hint: '把当前问题交给专家团接力', icon: Users,
        run: () => { runTeamForThread(lastUserText(), '用户从斜杠命令发起接力') },
      },
      {
        id: 'cmd:history', kind: 'command', name: '全局 AI 历史', label: '/历史', hint: '按条查看与删除本机历史', icon: History,
        run: () => setHistoryOpen(true),
      },
      {
        id: 'cmd:rest', kind: 'command', name: '休息 2 分钟', label: '/休息', hint: '开始 2 分钟起身活动计时', icon: Activity,
        run: () => { focusTimer.start(2); islandStore.markBreak(); pushThread({ role: 'assistant', text: '> 已开始 2 分钟休息计时；岛的计时器会走完并响铃。' }) },
      },
      {
        id: 'cmd:focus', kind: 'command', name: '专注 25 分钟', label: '/专注', hint: '直接开始 25 分钟计时，不跳页', icon: Activity,
        run: () => { focusTimer.start(25); pushThread({ role: 'assistant', text: '> 已开始 25 分钟专注；计时在灵动岛里走，结束会响铃。' }) },
      },
      {
        id: 'cmd:review', kind: 'command', name: '开始复习', label: '/复习', hint: '进入今日待复习闪卡', icon: Layers,
        run: () => { navigateWithHandoff('cards', { review: true }); dismiss() },
      },
      {
        id: 'cmd:clear', kind: 'command', name: '清空历史', label: '/清空', hint: '清空全局 AI 的本机历史', icon: Trash2,
        run: () => clearThread(),
      },
    ]
    const skillItems = (Array.isArray(skills) ? skills : [])
      .filter((skill) => skill && skill.enabled !== false && skill.name)
      .map((skill) => ({
        id: `skill:${skill.name}`,
        kind: 'skill',
        name: skill.name,
        label: `/${skill.name}`,
        hint: skill.description ? `技能 · ${skill.description}` : '技能 · 本轮注入说明',
        instructions: String(skill.instructions || skill.description || '').slice(0, 3000),
        icon: Sparkles,
      }))
    const pluginItems = (Array.isArray(plugins) ? plugins : [])
      .filter((plugin) => plugin && plugin.enabled !== false && plugin.name)
      .map((plugin) => ({
        id: `plugin:${plugin.name}`,
        kind: 'plugin',
        name: plugin.name,
        label: `/${plugin.name}`,
        hint: plugin.description ? `插件 · ${plugin.description}` : '插件 · 本轮注入说明',
        instructions: String(plugin.instructions || plugin.description || '').slice(0, 3000),
        icon: Plug,
      }))
    return [...commands, ...skillItems, ...pluginItems]
    // thread / teamsData 变化时重建命令，避免斜杠命令闭包拿到旧对话上下文。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skills, plugins, thread, teamsData])

  const slashMatch = String(input).match(/(^|\s)\/([\w一-龥-]*)$/u)
  const slashQuery = slashMatch ? slashMatch[2].toLowerCase() : null
  const slashMatches = useMemo(() => {
    if (slashQuery == null) return []
    return slashItems.filter((item) => {
      if (!slashQuery) return true
      return [item.name, item.label, String(item.id).replace(/^(cmd|skill|plugin):/, '')]
        .some((value) => String(value || '').toLowerCase().includes(slashQuery))
    }).slice(0, 8)
  }, [slashItems, slashQuery])
  const slashOpen = slashQuery != null && slashMatches.length > 0
  const activeSlashIndex = Math.max(0, Math.min(slashIndex, slashMatches.length - 1))

  const removeSlashFragment = () => {
    setInput((prev) => String(prev).replace(/(^|\s)\/[\w一-龥-]*$/u, (match, lead) => (lead ? ' ' : '')).trimEnd())
  }

  const pickSlash = (item) => {
    if (!item) return
    if (item.kind === 'command') {
      removeSlashFragment()
      setSlashIndex(0)
      item.run?.()
      return
    }
    setInjected((prev) => (prev.some((entry) => entry.id === item.id) ? prev : [...prev, item]))
    removeSlashFragment()
    setSlashIndex(0)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const onComposerKeyDown = (event) => {
    if (!slashOpen) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSlashIndex((index) => (index + 1) % slashMatches.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSlashIndex((index) => (index - 1 + slashMatches.length) % slashMatches.length)
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      pickSlash(slashMatches[activeSlashIndex])
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setInput((prev) => String(prev).replace(/(^|\s)\/[\w一-龥-]*$/u, (match, lead) => (lead ? ' ' : '')).trimEnd())
    }
  }

  const deleteMessage = (id) => {
    if (!id) return
    setThread((prev) => prev.filter((item) => item.id !== id))
    if (previewId === id) setPreviewId(null)
  }

  const lastUserText = () => [...thread].reverse().find((item) => item.role === 'user')?.text || ''

  const createSeedFromThread = async (explicit = '') => {
    const candidate = String(explicit || '').trim()
    const content = candidate && candidate.length >= 12 && !/(^把|帮我|记下|记住|刚刚|刚才)/.test(candidate) ? candidate : ''
    const seedText = (content || lastAssistantText() || candidate).trim().slice(0, 2000)
    if (!seedText) {
      pushThread({ role: 'assistant', text: '还没有可存成种子的内容：先问我一个问题，或写成「建种子：你的想法」。' })
      return
    }
    try {
      await createSeedApi({ text: seedText, source: '全局 AI · 对话', concepts: [] })
      pushThread({ role: 'assistant', text: '> 已存为种子（未静默写入，是你刚刚点/说的）。可在「经验」里转成笔记或项目。' })
    } catch (err) {
      pushThread({ role: 'assistant', text: `种子保存失败：${err?.message || '请稍后重试'}` })
    }
  }

  const discoverSkillsFor = async (query) => {
    try {
      const data = await discoverSkillsApi({ query: query || 'study assistant skill' })
      pushThread({
        role: 'assistant',
        text: data?.candidates?.length
          ? '我从 GitHub 找到了这些公开候选。点「安装」只会写入技能说明，不会执行仓库脚本。'
          : (data?.note || '没有找到匹配的公开仓库，可以换一个更具体的关键词。'),
        skillCandidates: data,
      })
    } catch (err) {
      pushThread({ role: 'assistant', text: `GitHub 技能发现失败：${err?.message || '请稍后重试'}`, retry: query ? `帮我找工具：${query}` : '' })
    }
  }

  const runTeamForThread = async (question, reason = '') => {
    const team = Array.isArray(teamsData?.teams) ? teamsData.teams[0] : null
    if (!team) {
      pushThread({ role: 'assistant', text: '还没有专家团。可以先在「专家团」里创建一个，再把这个问题交给它。' })
      return null
    }
    const task = [
      `用户的问题：${String(question || '').slice(0, 1200)}`,
      threadDigest(2) ? `对话摘要：\n${threadDigest(2)}` : '',
      reason ? `升级原因：${reason}` : '',
      '请从不同视角并行检查：分别指出支持证据、矛盾证据与证据不足之处，并给出下一步可执行建议。不要编造文献或数据。',
    ].filter(Boolean).join('\n\n').slice(0, 3000)
    try {
      const data = await runTeamApi({ teamId: team.id, task })
      const run = data?.run || null
      if (!run) throw new Error('专家团没有返回执行结果')
      refreshTeams?.().catch(() => {})
      pushThread({
        role: 'assistant',
        text: run.status === 'error'
          ? `专家团执行失败：${run.agentOutputs?.find((output) => output?.error)?.error || '请检查模型配置后重试。'}`
          : `${run.synthesis || '专家团已完成协作。'}`,
        run,
      })
      return run
    } catch (err) {
      pushThread({ role: 'assistant', text: `专家团执行失败：${err?.message || '请稍后重试'}` })
      return null
    }
  }

  const dismissSuggestion = (message) => {
    setThread((prev) => prev.map((item) => (item.id === message.id ? { ...item, suggestions: [] } : item)))
  }

  const handleSuggestion = async (message, suggestion) => {
    if (!suggestion?.action) return
    dismissSuggestion(message)
    if (suggestion.action === 'escalate_team') {
      const question = [...thread].reverse().find((item) => item.role === 'user')?.text || ''
      await runTeamForThread(question, suggestion.reason)
      return
    }
    const prompt = suggestionPrompt(suggestion.action)
    if (!prompt) return
    navigateWithHandoff('chat', { prompt })
    dismiss()
  }

  const send = async (raw, extraInjected = []) => {
    const text = String(raw ?? input).trim()
    if (!text || busyRef.current) return
    setInput('')
    // 直接输入 `/命令` 也能执行；技能/插件命令在没有补充问题时只加入本轮，不空发消息。
    const slashCommand = text.match(/^\/([\w一-龥-]+)\s*([\s\S]*)$/u)
    if (slashCommand) {
      const needle = slashCommand[1].toLowerCase()
      const rest = slashCommand[2].trim()
      const item = slashItems.find((entry) => (
        [entry.name, entry.label, String(entry.id).replace(/^(cmd|skill|plugin):/, '')]
          .some((value) => String(value || '').toLowerCase() === needle)
      )) || slashItems.find((entry) => String(entry.name || '').toLowerCase().includes(needle))
      if (item) {
        if (item.kind === 'command') {
          if (item.id === 'cmd:teams' && rest) {
            busyRef.current = true
            setBusy(true)
            setThread((prev) => [...prev, { role: 'user', text: rest }])
            try { await runTeamForThread(rest, '用户从 /专家团 发起接力') } finally { busyRef.current = false; setBusy(false) }
            return
          }
          item.run?.()
          if (rest) return send(rest)
          return
        }
        setInjected((prev) => (prev.some((entry) => entry.id === item.id) ? prev : [...prev, item]))
        if (!rest) {
          setThread((prev) => [...prev, {
            role: 'assistant',
            text: `> 已把${item.kind === 'skill' ? '技能' : '插件'}「${item.name}」加入本轮注入。写下问题后发送即可；发送完会自动移出。`,
          }])
          return
        }
        return send(rest, [item])
      }
    }
    if (!text.includes('@') && /通知|提醒/.test(text) && /打开|看|查/.test(text) && text.length <= 14) {
      window.dispatchEvent(new Event('coisle:bell'))
      setOpen(false)
      return
    }

    setInjected([])
    busyRef.current = true
    setBusy(true)
    setThread((prev) => [...prev, { role: 'user', text }])
    try {
      const routing = await prepareMentionRoute(text, mentionCatalog, {
        conversations,
        loadConversation,
        contextChars: 4000,
      })
      if (!routing.ok) {
        setThread((prev) => [...prev, { role: 'assistant', text: `> 未执行：${routing.issues.join('\n')}` }])
        return
      }
      if (routing.kind === 'model' && !routing.parsed.mentions.length) {
        const intent = matchIntent(text)
        if (intent) {
          if (await runSuperIntent(intent)) return
          navigateWithHandoff(intent.target, intent.payload)
          setThread((prev) => [...prev, { role: 'assistant', text: `> 已执行：${intent.label}` }])
          setOpen(false)
          return
        }
      }
      // 链接 / 视频：交给伴学计划的导入器（服务端统一代理抓取，前端不直连第三方）
      const urls = text.match(/https?:\/\/[^\s<>"'）)]+/g) || []
      if (urls.length && /导入|视频|链接|资料|课|学|读|论文|看/.test(text)) {
        navigateWithHandoff('plan', { importLink: urls[0], autoImport: true })
        setThread((prev) => [...prev, {
          role: 'assistant',
          text: `> 已交给伴学计划的导入器：${urls[0]}\n\n导入面板会显示解析到的标题、字幕与可加入计划的任务；没有公开字幕时会明确标注，并基于可得文本先生成伴学框架。`,
        }])
        setOpen(false)
        return
      }
      if (!canChat) {
        setThread((prev) => [...prev, { role: 'assistant', text: '这个操作我还不认识，且当前没有可用模型。可以试试：打开伴学计划 / 记个待办：读论文 / 搜索笔记：关键词。' }])
        return
      }

      const plain = routing.kind === 'model' && !routing.parsed.mentions.length
      if (plain) {
        const seedMatch = text.match(/^(?:建种子|存为种子|记个种子|记种子)\s*[：:]?\s*([\s\S]*)$/)
        if (seedMatch) {
          await createSeedFromThread(seedMatch[1])
          return
        }
        if (/(拉专家团|叫专家团|让.{0,12}专家团.{0,12}(检查|看|评估|讨论)|交给专家团)/.test(text)) {
          await runTeamForThread(text, '用户明确要求多视角 / 专家团检查')
          return
        }
        if (wantsSkillDiscovery(text)) {
          await discoverSkillsFor(webQueryOf(text))
          return
        }
      }

      if (routing.kind === 'member-chat') {
        const prompt = buildMentionTask(routing, 1900)
        navigateWithHandoff('teams', {
          teamId: routing.teamId,
          memberId: routing.memberId,
          prompt,
          notice: routing.warnings.join('\n'),
        })
        setThread((prev) => [...prev, { role: 'assistant', text: '> 已打开对应专家团群聊，并定向到指定成员；确认后发送。' }])
        dismiss()
        return
      }

      if (routing.kind === 'team') {
        const task = buildMentionTask(routing, 3000)
        const data = await runTeamApi({ teamId: routing.teamId, task })
        const teamRun = data?.run || null
        if (!teamRun) throw new Error('专家团没有返回执行结果')
        refreshTeams?.().catch(() => {})
        const warning = routing.warnings.length ? `> 提示：${routing.warnings.join(' ')}\n\n` : ''
        const reply = teamRun.status === 'error'
          ? `${warning}专家团执行失败：${teamRun.agentOutputs?.find((output) => output?.error)?.error || '请检查模型配置后重试。'}`
          : `${warning}已交给「${teamRun.teamName || '专家团'}」完成协作。`
        setThread((prev) => [...prev, { role: 'assistant', text: reply, run: teamRun }])
        return
      }

      const sendInjected = extraInjected.length ? [...injected, ...extraInjected] : injected
      const sendInjectedBlock = sendInjected.length
        ? sendInjected.map((item) => `## 本轮启用${item.kind === 'skill' ? '技能' : '插件'}：${item.name}\n${item.instructions || item.hint || ''}`).join('\n\n')
        : ''
      const livePersona = buildPersona(loadProfileSettings())
      const baseSystem = [
        '你是 COISLE 的全局控制助理：能解释页面、直接操作应用，也能联网检索、查文献、发现技能与发起专家团。',
        '基于用户提供的真实数据与联网结果回答，不编造课程、作业、文献、DOI 或链接。',
        '回答用中文 Markdown；默认详细。涉及讲解时按正常获取知识的顺序：先具体问题/现象 → 先猜笨办法 → 猜不通在哪 → 引入工具/定义 → 解决 → 换场景验证；再按「结论一句 → 例子 → 直觉 → 形式化 → 反例/边界 → 检查理解」。',
        '讲题必须列已知/未知/目标，给出笨办法与卡点，逐步推导，每步写「做什么/为什么/得到什么」，不跳代数、不写「显然/易得」，最后代数字验算并给迁移题。涉及科研时必须给 DOI/URL 与证据等级，查不到就说查不到。',
        '外部事实（推荐/最新/有哪些/值不值得/现在怎么样）必须先联网并给来源；没有联网结果就明说。',
        COMMAND_HELP,
        '执行界面操作时只选一行 ACTION，参数写清楚；不需要操作时不要输出 ACTION。',
        sendInjectedBlock,
      ].filter(Boolean).join('\n')
      let webData = null
      let webBlock = ''
      if (needsWebLookup(text)) {
        if (offline) {
          webBlock = '【联网检索】当前处于离线 / 本地服务未连接，无法联网核实外部事实。请明确告诉用户「没查到」，不要凭记忆编造。'
        } else try {
          const data = await webSearchApi({ query: webQueryOf(text), limit: 5 })
          if (data?.ok && data.results?.length) {
            webData = data
            webBlock = buildWebContextBlock(data)
          } else {
            webBlock = `【联网检索】没有查到可用结果：${data?.error || '搜索服务没有返回结果'}。请明确告诉用户没查到，不要编造。`
          }
        } catch (err) {
          webBlock = `【联网检索】本次检索失败：${String(err?.message || '网络或代理问题').slice(0, 120)}。请明确告诉用户当前无法联网核实。`
        }
      }
      const threadContext = threadDigest(2)
      const agentContext = [context, threadContext ? `## 最近两轮对话\n${threadContext}` : '', webBlock].filter(Boolean).join('\n\n')
      const task = buildMentionTask(routing, 6000)
      let replyText
      let teamRun = null
      let serverAction = null
      let serverToolCalls = []
      let serverSuggestions = []
      let serverSources = []
      try {
        const data = await api('/api/agent', {
          method: 'POST',
          body: {
            system: baseSystem,
            persona: personaPrompt(livePersona),
            context: agentContext,
            message: task,
            temperature: 0.4,
            maxTokens: 3200,
            allowTools: true,
            reasoningEffort: readReasoningEffort(),
          },
        })
        teamRun = data?.run || null
        serverAction = data?.action || null
        serverToolCalls = Array.isArray(data?.toolCalls) ? data.toolCalls : []
        serverSuggestions = Array.isArray(data?.suggestions) ? data.suggestions : []
        serverSources = Array.isArray(data?.sources) ? data.sources : []
        replyText = serverAction?.type === 'run_team'
          ? data?.rest || `已交给「${teamRun?.teamName || '专家团'}」完成协作。`
          : data?.text
      } catch (err) {
        if (err?.code !== 'OFFLINE' && err?.status !== 404) throw err
        const data = await getJson({
          system: `${baseSystem}\n${personaPrompt(livePersona)}${webBlock ? `\n\n${webBlock}` : ''}`,
          messages: [{ role: 'user', content: `${agentContext}\n\n用户：${task}` }],
          temperature: 0.4,
          maxTokens: 3200,
          reasoningEffort: readReasoningEffort(),
        })
        replyText = data?.text
      }
      let reply = String(replyText || '').trim() || '模型返回了空内容。'
      const action = serverAction?.type === 'run_team' ? null : parseAction(reply)
      if (action) {
        let done = runIntentKey(action.key, action.arg)
        // 模型有时只写「内置浏览器」而不带链接：从参数或上一条回复里抽第一个 URL 再执行。
        if (!done && (action.key === 'open_browser' || action.key === 'play_video')) {
          const pool = `${action.arg || ''}\n${lastAssistantText()}\n${reply}`
          const url = pool.match(/https?:\/\/[^\s)\]"'<>]+/i)?.[0]
          if (url) done = runIntentKey(action.key, url)
        }
        if (done) {
          if (await runSuperIntent(done)) {
            reply = action.rest || `> 已执行：${done.label}`
          } else {
            navigateWithHandoff(done.target, done.payload)
            reply = `${action.rest ? `${action.rest}\n\n` : ''}> 已执行：${done.label}`
          }
        } else {
          reply = action.rest || '这个操作暂时不可用，可以换一种说法。'
        }
      }
      if (routing.warnings.length) reply = `> 提示：${routing.warnings.join(' ')}\n\n${reply}`
      const mergedSources = []
      for (const source of [...serverSources, ...(webData?.results || [])]) {
        if (!source?.url || mergedSources.some((item) => item.url === source.url)) continue
        mergedSources.push(source)
      }
      const teamReady = Array.isArray(teamsData?.teams) && teamsData.teams.length > 0
      const localTeamSuggestion = teamReady
        && !teamRun
        && !serverSuggestions.some((suggestion) => suggestion?.action === 'escalate_team')
        && shouldSuggestTeam(text)
        ? [{
          action: 'escalate_team',
          label: '交给专家团接力',
          reason: '这条任务包含多个子问题 / 多视角 / 文献证据需求。点一下会把当前问题与最近对话交给专家团并行检查，结果回到这段对话里。',
        }]
        : []
      pushThread({
        role: 'assistant',
        text: reply,
        run: teamRun,
        toolCalls: serverToolCalls,
        sources: mergedSources,
        suggestions: serverSuggestions.length ? serverSuggestions : localTeamSuggestion,
      })
    } catch (err) {
      const raw = String(err?.message || '')
      const friendly = err?.code === 'OFFLINE'
        ? '本地服务没有启动，或网络不可达。先确认本地 API 在运行，再试一次。'
        : err?.status === 401
          ? '需要先登录 Qoder 账号，或改用本地模型。'
          : /Cannot read propert|is not a function|undefined is not/.test(raw)
            ? '这次调用在解析返回时出错了（不是你的问题）。可以重试一次；如果仍然失败，换一个模型或稍后再试。'
            : raw || '调用失败，请稍后重试。'
      setThread((prev) => [...prev, { role: 'assistant', text: friendly, retry: text }])
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const quoteSelection = (text) => {
    const quoted = String(text || '').split('\n').map((line) => `> ${line}`).join('\n')
    setInput((prev) => `${prev ? `${String(prev).replace(/\s+$/, '')}\n\n` : ''}${quoted}\n\n`)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const askSelection = (text) => {
    if (busyRef.current) {
      pushThread({ role: 'assistant', text: '我正在处理上一条消息，稍后再追问。' })
      return
    }
    const quoted = String(text || '').split('\n').map((line) => `> ${line}`).join('\n')
    send(`请围绕我选中的这段内容继续：\n\n${quoted}\n\n请解释它的含义、指出关键假设，并给我一个能验证理解的问题。`)
  }

  const annotateSelection = (text) => {
    const item = addAnnotation({ text, source: PAGE_LABEL[view] || view })
    if (item) pushThread({ role: 'assistant', text: '> 已保存到本机批注；可在顶栏「批注」里查看或删除。' })
  }

  const retryMessage = (message) => {
    const index = thread.findIndex((item) => item.id === message.id)
    const question = [...thread.slice(0, index < 0 ? thread.length : index)].reverse().find((item) => item.role === 'user')?.text
    if (question) send(question)
  }

  return (
    <>
      {aura && <div className="assistant-aura" aria-hidden="true" />}
      {open && <button type="button" className="assistant-scrim" onClick={dismiss} aria-label="关闭全局 AI" />}

      {open && (
        <div className="assistant-panel glass is-siri" role="dialog" aria-label="COISLE 全局 AI">
            <div className="assistant-glow" aria-hidden="true"><i /><i /><i /></div>
            <div className="assistant-head">
              <LiquidOrb size={64} hue={0.16} className="assistant-orb" />
              <div className="assistant-head-copy">
                <div className="ui-mono assistant-kicker">COISLE SUPER AGENT · ⌘J</div>
                <div className="assistant-title">我在，想做什么？<span className="assistant-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span></div>
                <div className="assistant-persona" title={persona.teachingStyle}>
                  <StatusMark icon={profile.statusIcon} size={12} />
                  <span>{profile.status || '还没有设置状态'}</span>
                  <em>{persona.iconLabel}模式</em>
                </div>
              </div>
              <span className="ui-mono assistant-page">{PAGE_LABEL[view] || view}</span>
              <button
                type="button"
                className={`assistant-close${historyOpen ? ' is-active' : ''}`}
                onClick={() => setHistoryOpen((value) => !value)}
                aria-label="按条查看全局 AI 历史"
                aria-expanded={historyOpen}
                title="按条查看 / 删除本机历史"
              >
                <History size={13} />
                {thread.length ? <span className="assistant-history-count">{thread.length}</span> : null}
              </button>
              <button
                type="button"
                className="assistant-close assistant-clear"
                onClick={clearThread}
                aria-label="清空全局 AI 对话"
                title="清空全局 AI 对话（只清本机记录）"
              >
                <Trash2 size={13} />
              </button>
              <button type="button" className="assistant-close" onClick={dismiss} aria-label="关闭"><X size={14} /></button>
            </div>

            {historyOpen ? (
              <div className="assistant-history" role="region" aria-label="全局 AI 历史（按条）">
                <div className="assistant-history-head">
                  <b><History size={12} /> 历史 {thread.length} 条</b>
                  <span>点条目删除单条；不会影响其他页面</span>
                  <button type="button" onClick={() => setHistoryOpen(false)} aria-label="收起历史"><X size={12} /></button>
                </div>
                {thread.length ? (
                  <div className="assistant-history-list">
                    {[...thread].reverse().map((item, index) => (
                      <div className={`assistant-history-row is-${item.role}`} key={item.id || `h-${index}`}>
                        <span className="assistant-history-role">{item.role === 'user' ? '你' : 'AI'}</span>
                        <button
                          type="button"
                          className="assistant-history-text"
                          title="点击查看这条原文"
                          onClick={() => { setPreviewId(item.role === 'assistant' ? item.id : null); setHistoryOpen(false) }}
                        >
                          {String(item.text || item.run?.teamName || '（过程记录）').replace(/\s+/g, ' ').slice(0, 120)}
                        </button>
                        <span className="ui-mono assistant-history-time">
                          {item.at ? new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }) : ''}
                        </span>
                        <button
                          type="button"
                          className="assistant-history-del"
                          onClick={() => deleteMessage(item.id)}
                          aria-label="删除这条历史"
                          title="删除这条"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : <p className="assistant-history-empty">还没有历史。发出第一条消息后会出现在这里。</p>}
              </div>
            ) : null}

            {stretch ? (
              <div className="assistant-stretch" role="status">
                <Activity size={14} />
                <div>
                  <b>已经连续使用 {stretch.minutes} 分钟</b>
                  <span>起身活动 2 分钟，回来再继续；这比硬撑更省时间。</span>
                </div>
                <button
                  type="button"
                  className="ui-btn ui-btn-primary ui-btn-sm"
                  onClick={() => { focusTimer.start(2); islandStore.markBreak(); setStretch(null); dismiss() }}
                >
                  休息 2 分钟
                </button>
                <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => { islandStore.dismissReminder(); setStretch(null) }}>稍后</button>
              </div>
            ) : null}

            <div className={`assistant-body is-${chatStyle}`} ref={bodyRef}>
              {thread.length === 0 && (
                <div className="assistant-intro">
                  <div className="assistant-glance">
                    {glance.map((g) => (
                      <button key={g.id} type="button" className="assistant-glance-cell" onClick={() => { navigateWithHandoff(g.target); dismiss() }}>
                        <g.icon size={13} />
                        <b>{g.value}</b>
                        <small>{g.label}</small>
                      </button>
                    ))}
                  </div>
                  <p>我盯着你的课程、作业、待办和复习队列，也能直接替你操作。现在还会联网查资料、检索文献、发现可安装技能，并在任务复杂时建议拉专家团；每次工具调用与来源都会显示在回复下面。</p>
                  <div className="assistant-chips">
                    {SHORTCUTS.map((s) => (
                      <button key={s.label} type="button" className="quick-chip" onClick={() => send(s.text)}>{s.label}</button>
                    ))}
                  </div>
                </div>
              )}
              {thread.map((m, i) => (
                <div key={m.id || i} className={`assistant-msg is-${m.role}`}>
                  {m.role === 'assistant' ? (
                    <>
                      <Reasoning
                        steps={[
                          ...(m.toolCalls || []).map((call, index) => ({
                            id: `tool-${index}-${call.tool}`,
                            type: 'tool',
                            label: call.tool || '工具调用',
                            detail: `${call.query ? String(call.query).slice(0, 120) : '已执行'}${call.hits ? ` · ${call.hits} 条` : ''}${call.evidenceStatus ? ` · ${call.evidenceStatus}` : ''}`,
                            status: 'done',
                          })),
                          ...(m.sources?.length ? [{
                            id: 'ga-sources',
                            type: 'sources',
                            label: '联网来源',
                            detail: `${m.sources.length} 条`,
                            sources: m.sources.map((source, index) => ({
                              id: source.url || `source-${index}`,
                              title: source.title || source.url,
                              url: source.url || '',
                              snippet: source.snippet || '',
                            })),
                          }] : []),
                          ...(m.run ? [{
                            id: 'ga-team',
                            type: 'subagent',
                            label: m.run.teamName || '专家团',
                            detail: '多视角协作',
                            status: m.run.status === 'error' ? 'error' : 'done',
                          }] : []),
                          ...(m.skillCandidates ? [{
                            id: 'ga-skill',
                            type: 'tool',
                            label: '技能发现',
                            detail: `${m.skillCandidates.candidates?.length || 0} 个候选`,
                          }] : []),
                        ]}
                      />
                      {previewId === m.id ? <pre className="ai-md-source">{m.text}</pre> : <Markdown text={m.text} />}
                    </>
                  ) : (
                    <p>{m.text}</p>
                  )}
                  {m.skillCandidates ? (
                    <SkillCandidateCard
                      data={m.skillCandidates}
                      onInstall={async (install) => {
                        await addSkill(install)
                        pushThread({ role: 'assistant', text: `> 已安装技能「${install?.name || '未命名'}」。之后可在对话里手动启用。` })
                      }}
                      onDismiss={() => setThread((prev) => prev.map((item) => (item.id === m.id ? { ...item, skillCandidates: null } : item)))}
                    />
                  ) : null}
                  {m.suggestions?.length ? (
                    <SuggestionCard
                      suggestion={m.suggestions[0]}
                      onStart={(suggestion) => handleSuggestion(m, suggestion)}
                      onLater={() => dismissSuggestion(m)}
                    />
                  ) : null}
                  {m.run ? <div className="assistant-team-run"><RunCard run={m.run} onNavigate={onNavigate} /></div> : null}
                  <MessageActions
                    role={m.role === 'assistant' ? 'assistant' : 'user'}
                    onCopy={() => copyText(m.text)}
                    preview={previewId === m.id}
                    onTogglePreview={m.role === 'assistant' ? () => setPreviewId((current) => (current === m.id ? null : m.id)) : undefined}
                    onRetry={m.role === 'assistant' ? () => (m.retry ? send(m.retry) : retryMessage(m)) : undefined}
                    busy={busy}
                  />
                  <button
                    type="button"
                    className="assistant-msg-del"
                    onClick={() => deleteMessage(m.id)}
                    aria-label="删除这条消息"
                    title="删除这条消息"
                  >
                    <Trash2 size={11} />
                  </button>
                  {m.role === 'assistant' && m.sources?.some((source) => source.url) ? (
                    <div className="assistant-source-actions">
                      <button
                        type="button"
                        onClick={() => {
                          const url = m.sources.find((source) => source.url)?.url
                          if (!url) return
                          navigateWithHandoff('browser', { url })
                          dismiss()
                        }}
                      >
                        在内置浏览器打开
                      </button>
                      {m.sources.slice(0, 3).map((source) => source.url ? (
                        <a key={source.url} href={source.url} target="_blank" rel="noreferrer noopener">
                          {String(source.title || source.url).slice(0, 36)}
                        </a>
                      ) : null)}
                    </div>
                  ) : null}
                </div>
              ))}
              {busy && (
                <div className="assistant-msg is-assistant">
                  <Reasoning
                    streaming
                    steps={[{ id: 'ga-busy', type: 'task', label: '正在看你的上下文…', status: 'running' }]}
                  />
                </div>
              )}
            </div>

            <SelectionToolbar
              containerRef={bodyRef}
              onQuote={quoteSelection}
              onAsk={askSelection}
              onAnnotate={annotateSelection}
            />

            <div className="assistant-context">
              <span className="assistant-context-chip">页面 · {PAGE_LABEL[view] || view}</span>
              <span className="assistant-context-chip">笔记 {vault?.stats?.notes || 0}</span>
              <span className="assistant-context-chip">待复习 {cards?.stats?.due || 0}</span>
              <span className="assistant-context-chip">待办 {(plan?.todos || []).filter((t) => !t.done).length}</span>
              {Array.isArray(teamsData?.teams) && teamsData.teams.length ? (
                <button
                  type="button"
                  className="assistant-context-chip is-action"
                  disabled={busy || !lastUserText()}
                  onClick={() => runTeamForThread(lastUserText(), '用户从全局 AI 一键交给专家团接力')}
                  title="把当前问题与最近对话交给专家团；结果回到这段对话"
                >
                  <Users size={10} /> 交专家团接力
                </button>
              ) : null}
              <button
                type="button"
                className="assistant-context-chip is-action"
                onClick={() => setAnnotationsOpen(true)}
              >
                <Highlighter size={10} /> 批注 {annotations.length}
              </button>
              <span className="assistant-context-hint">可随时执行：新建笔记 · 记待办 · 开始复习 · 打开页面</span>
            </div>

            {(voiceNotice || voiceFallback) ? (
              <div className="ai-speech-notice" role="status">
                {voiceNotice ? <span>{voiceNotice}</span> : null}
                {voiceFallback ? (
                  <button type="button" className="ai-speech-fallback" onClick={() => setVoiceOpen((value) => !value)}>
                    {voiceOpen ? '收起录音转写' : '改用录音转写（备用）'}
                  </button>
                ) : null}
              </div>
            ) : null}
            <AiVoiceFallback
              open={voiceOpen}
              onClose={() => setVoiceOpen(false)}
              onInsert={(text) => {
                setInput((prev) => appendTranscript(prev, text))
                requestAnimationFrame(() => inputRef.current?.focus())
              }}
              disabled={busy}
            />
            <div className="assistant-composer">
              {injected.length ? (
                <div className="assistant-injected" aria-label="本轮注入">
                  {injected.map((item) => (
                    <span key={item.id} className="assistant-injected-chip" title={item.hint}>
                      {item.kind === 'skill' ? <Sparkles size={10} /> : <Plug size={10} />}
                      {item.name}
                      <button
                        type="button"
                        onClick={() => setInjected((prev) => prev.filter((entry) => entry.id !== item.id))}
                        aria-label={`移除${item.name}`}
                      >
                        <X size={9} />
                      </button>
                    </span>
                  ))}
                  <span className="assistant-injected-hint">只在下一轮生效</span>
                </div>
              ) : null}
              {slashOpen ? (
                <div className="assistant-slash" role="listbox" aria-label="斜杠命令、技能与插件">
                  <div className="assistant-slash-head">
                    <Wrench size={11} /> 命令 / 技能 / 插件
                    <span>↑↓ 选择 · Enter 确认 · Esc 关闭</span>
                  </div>
                  {slashMatches.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={index === activeSlashIndex}
                      className={`assistant-slash-item${index === activeSlashIndex ? ' is-on' : ''}`}
                      onMouseEnter={() => setSlashIndex(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pickSlash(item)}
                    >
                      <span className={`assistant-slash-kind is-${item.kind}`}>
                        {item.kind === 'skill' ? <Sparkles size={11} /> : item.kind === 'plugin' ? <Plug size={11} /> : <ChevronRight size={11} />}
                      </span>
                      <b>{item.label}</b>
                      <small>{item.hint}</small>
                    </button>
                  ))}
                </div>
              ) : null}
              <form
                className="assistant-input-row"
                onSubmit={(e) => { e.preventDefault(); send() }}
              >
                <SpeechButton
                  value={input}
                  onChange={setInput}
                  disabled={busy}
                  onNotice={setVoiceNotice}
                  onFallback={() => setVoiceFallback(true)}
                />
                <input
                  ref={inputRef}
                  className="ui-input"
                  value={input}
                  onChange={(e) => { setInput(e.target.value); setSlashIndex(0) }}
                  onKeyDown={onComposerKeyDown}
                  placeholder="例如：查一下最新进展 / 输入「/」调用命令、技能与插件"
                  maxLength={400}
                  aria-autocomplete="list"
                  aria-expanded={slashOpen}
                />
                <button type="submit" className="assistant-send" disabled={!input.trim() || busy} aria-label="发送">
                  <CornerDownLeft size={15} />
                </button>
              </form>
            </div>
        </div>
      )}

      <AnnotationsDialog open={annotationsOpen} onClose={() => setAnnotationsOpen(false)} />
    </>
  )
}