import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  AlertCircle, Bookmark, Check, Copy, History, Layers, Link2,
  MessageSquare, PanelLeft, Plus, RotateCcw, Sprout, Stethoscope, StickyNote, Trash2, X,
} from 'lucide-react'
import Composer from './Composer.jsx'
import ChatHome from './ChatHome.jsx'
import ResearchPanel from './ResearchPanel.jsx'
import FocusTimer from './FocusTimer.jsx'
import LabCard from '../../components/labs/LabCard.jsx'
import { parseLabSpec } from '../../components/labs/InteractiveLab.jsx'
import { getBuiltinLab } from '../../components/labs/registry.js'
import ThinkTrace from '../../components/chat/ThinkTrace.jsx'
import PlanCard, { parsePlanBlock } from '../../components/chat/PlanCard.jsx'
import LiteratureCard from '../../components/chat/LiteratureCard.jsx'
import FocusTimerCard from '../../components/chat/FocusTimerCard.jsx'
import SedimentCard from '../../components/chat/SedimentCard.jsx'
import { buildPersona, loadProfileSettings, personaPrompt } from '../../components/personalization.js'
import { streamChatWithReasoning } from '../../components/chat/chat-stream.js'
import Markdown from '../../lib/markdown.jsx'
import { useApp } from '../../lib/app-context.jsx'
import {
  buildSystem, parseCardsBlock, parseToolBlocks, searchNotes, searchExperiences, extractUrls,
  profileLabel, MODES, runJsonTask, detectToolIntents,
} from '../../lib/ai.js'
import { checkEvidence, importNotesApi } from '../../lib/api.js'
import { searchResearch, buildContextBlock } from '../../lib/research.js'
import QuizCard from './cards/QuizCard.jsx'
import { Btn, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import Modal from '../../components/ui/Modal.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import ThoughtLine from '../../components/bits/micro/ThoughtLine.jsx'
import ElectricBorder from '../../components/bits/anim/ElectricBorder.jsx'
import AnimatedList from '../../components/bits/comp/AnimatedList.jsx'
import RefineFrame from '../../components/bits/micro/RefineFrame.jsx'
import { useToast } from '../shared.js'
import { dueLabel, isDue } from '../../lib/srs.js'
import '../../styles/chat-tools.css'

const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

function makeTitle(text, fallback = '新对话') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return fallback
  return clean.length > 26 ? `${clean.slice(0, 26)}…` : clean
}

function toSaved(messages) {
  return messages
    .filter((m) => m.role === 'user' || m.content || m.error || m.tools?.length)
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content || '',
      display: m.display,
      cards: m.cards,
      meta: m.meta,
      error: m.error,
      stopped: m.stopped,
      diagnosis: m.diagnosis,
      labs: m.labs,
      reasoning: m.reasoning,
      trace: m.trace,
      plan: m.plan,
      planStarted: m.planStarted,
      tools: m.tools,
      sediment: m.sediment,
      createdAt: m.createdAt,
    }))
}

function parseAssistantOutput(input) {
  const labbed = parseLabSpec(input)
  const planned = parsePlanBlock(labbed.text)
  const tooled = parseToolBlocks(planned.text)
  const cards = parseCardsBlock(tooled.text)
  return { text: cards.text, cards: cards.cards, labs: labbed.labs, plan: planned.plan, requests: tooled.requests }
}

function literatureQueryOf(text) {
  const raw = String(text || '').trim()
  let cleaned = raw
    .replace(/^(帮我|请|麻烦|能不能|可以|我想)?\s*(查|检索|搜索|搜|找)(一下|一些|下)?\s*/i, '')
    .replace(/^(几篇|一些|几项|几个|一批|篇)?\s*(关于|有关|针对)?\s*/i, '')
    .replace(/(的)?(最新|近期|经典|相关|有关)?(的)?(文献|论文|研究|资料|综述|进展)(有哪些|有什么|推荐|吗|呢|吧)?[？?。.!！]*$/i, '')
    .replace(/[。！？\n][\s\S]*$/, '')
    .trim()
  if (cleaned.length < 2) cleaned = raw
  return cleaned.slice(0, 140)
}

function FlashcardsPack({ list, notePath, onAdd }) {
  const [state, setState] = useState('idle')
  if (!Array.isArray(list) || !list.length) return null
  return (
    <div className="ui-card" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ui-between">
        <span className="ui-row" style={{ fontSize: 12.5, fontWeight: 600 }}>
          <Layers size={14} color="var(--accent)" /> 已生成 {list.length} 张闪卡
        </span>
        <Tag tone="accent">AI</Tag>
      </div>
      <div className="ui-stack" style={{ gap: 5 }}>
        {list.slice(0, 3).map((c, i) => (
          <div key={i} style={{ fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.55 }}>
            · {c.front}
          </div>
        ))}
        {list.length > 3 && <div className="ui-muted">还有 {list.length - 3} 张…</div>}
      </div>
      <div className="ui-row">
        <Btn
          size="sm"
          variant={state === 'added' ? 'subtle' : 'primary'}
          disabled={state === 'adding' || state === 'added'}
          onClick={async () => {
            setState('adding')
            try {
              await onAdd(list.map((c) => ({ ...c, notePath: notePath || '' })))
              setState('added')
            } catch {
              setState('idle')
            }
          }}
        >
          {state === 'adding' ? <Spinner size={13} /> : state === 'added' ? <Check size={13} /> : <Plus size={13} />}
          {state === 'added' ? '已加入复习' : state === 'adding' ? '加入中…' : '加入闪卡'}
        </Btn>
        <span className="ui-muted">之后可在「闪卡」里编辑与复习</span>
      </div>
    </div>
  )
}

function ThinkingLine() {
  return (
    <div className="ui-row" style={{ gap: 8, color: 'var(--ink-2)', fontSize: 12.5 }}>
      <span style={{ display: 'inline-flex', gap: 3 }}>
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            animate={{ y: [0, -3, 0], opacity: [0.4, 1, 0.4] }}
            transition={{ duration: 1, repeat: Infinity, delay: i * 0.15 }}
            style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--accent)' }}
          />
        ))}
      </span>
      正在生成…
    </div>
  )
}

function DiagnosisCard({ data, onTeachMe, onPassed }) {
  const h = data?.hypothesis || {}
  const conf = Math.max(0, Math.min(1, Number(h.confidence) || 0))
  const quiz = data?.quiz
  return (
    <div className="ui-card" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ui-between">
        <span className="ui-row" style={{ fontSize: 12.5, fontWeight: 600 }}>
          <Stethoscope size={14} color="var(--accent)" /> 卡点假设 · {h.code || 'K8'}
        </span>
        <Tag tone="outline">Minimal · 可修正假设</Tag>
      </div>
      <div className="ui-between" style={{ alignItems: 'baseline' }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{h.label || '暂不能判断'}</span>
        <span className="ui-mono">置信度 {Math.round(conf * 100)}%</span>
      </div>
      <div style={{ height: 5, borderRadius: 99, background: 'var(--line-strong)', overflow: 'hidden' }}>
        <div style={{ width: `${conf * 100}%`, height: '100%', background: 'var(--accent)' }} />
      </div>
      {h.reason && <div className="ui-muted">{h.reason}</div>}
      {quiz?.question && (
        <QuizCard
          quiz={{
            question: quiz.question,
            options: (quiz.options || []).map((o) => ({ text: o.text, correct: Boolean(o.correct), feedback: o.feedback })),
            kTag: quiz.kTag || (h.code ? `${h.code} · ${h.label || ''}` : 'K8 · 证据不足'),
            explain: quiz.explain,
          }}
          onPassed={onPassed}
          onTeachMe={onTeachMe}
        />
      )}
      <div className="ui-mono">这是模型根据当前对话给出的假设，不是能力标签；探针答错或跳过只代表证据不足。</div>
    </div>
  )
}

export default function ChatView({ onNavigate, agent = null, pendingPrompt = null, onPromptConsumed = null }) {
  const {
    config, activeProfile, canChat, offline, status, statusError, needsLogin, login, cloud,
    notes, cards, conversations, memory, skills, experiences, plugins: pluginsRaw,
    addCards, addMemory, addSkill, createNote, addExperience, saveConversation, loadConversation,
    deleteConversation, logRun, updateRun, refreshConversations, refreshVault,
  } = useApp()
  const plugins = Array.isArray(pluginsRaw) ? pluginsRaw : []
  const reduceMotion = useReducedMotion()

  const [messages, setMessages] = useState([])
  const [conversationId, setConversationId] = useState(null)
  const [conversationTitle, setConversationTitle] = useState('')
  const [createdAt, setCreatedAt] = useState(null)
  const [input, setInput] = useState('')
  const [autoPrompt, setAutoPrompt] = useState('')
  const [attachments, setAttachments] = useState([])
  const [mode, setMode] = useState('auto')
  const [planMode, setPlanMode] = useState(false)
  const [toolChips, setToolChips] = useState([])
  const [streaming, setStreaming] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [loadingConv, setLoadingConv] = useState(false)
  const [showSetup, setShowSetup] = useState(false)
  const [researchOpen, setResearchOpen] = useState(false)
  const [researchQuery, setResearchQuery] = useState('')
  const [timerOpen, setTimerOpen] = useState(false)
  const [askFx, setAskFx] = useState(false)
  const [strict, setStrict] = useState(() => { try { return localStorage.getItem('coisle.strict') === '1' } catch { return false } })
  const [quotaNotice, setQuotaNotice] = useState('')
  const [evidence, setEvidence] = useState({})
  const [diagnosing, setDiagnosing] = useState(null)
  const [extracting, setExtracting] = useState(null)
  const [rememberFor, setRememberFor] = useState(null)
  const [rememberText, setRememberText] = useState('')
  const [rememberKind, setRememberKind] = useState('Lesson')
  const [toast, showToast] = useToast()

  const abortRef = useRef(null)
  const runSeq = useRef(0)
  const scrollRef = useRef(null)
  const restoredRef = useRef(false)
  const liveRef = useRef(null)
  const messagesRef = useRef([])
  const convMetaRef = useRef({ id: null, title: '', createdAt: null })
  const sedimentCheckedRef = useRef(false)
  const pendingPromptRef = useRef(null)
  const autoSendRef = useRef(null)
  const sendRef = useRef(null)

  const dueCards = useMemo(() => cards.items.filter((c) => isDue(c)), [cards.items])
  const recentNotes = useMemo(() => [...notes].sort((a, b) => (b.mtime || 0) - (a.mtime || 0)), [notes])
  const lastMeta = useMemo(() => [...messages].reverse().find((m) => m.meta)?.meta || null, [messages])
  const lastAssistantId = useMemo(() => [...messages].reverse().find((m) => m.role === 'assistant')?.id || null, [messages])

  useEffect(() => {
    setMode('auto')
  }, [])

  useEffect(() => { messagesRef.current = messages }, [messages])
  useEffect(() => { convMetaRef.current = { id: conversationId, title: conversationTitle, createdAt } }, [conversationId, conversationTitle, createdAt])

  // 自动滚动（用户接近底部时才跟随，避免打断向上翻阅）
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 320
    if (near) el.scrollTop = el.scrollHeight
  }, [messages])

  // 中断/切走时把已生成的部分与用户问题落盘，避免整轮丢失
  const flushLive = useCallback(() => {
    const live = liveRef.current
    liveRef.current = null
    if (!live) return
    const parsed = parseAssistantOutput(live.acc || '')
    const liveReasoning = live.reasoning || ''
    const assistantMsg = {
      id: live.assistantId,
      role: 'assistant',
      content: parsed.text,
      cards: parsed.cards,
      labs: parsed.labs,
      plan: parsed.plan,
      reasoning: liveReasoning,
      trace: live.trace,
      stopped: true,
      createdAt: new Date().toISOString(),
    }
    const finalMessages = messagesRef.current.some((m) => m.id === live.assistantId)
      ? messagesRef.current.map((m) => (m.id === live.assistantId ? assistantMsg : m))
      : [...live.prior, assistantMsg]
    saveConversation({
      id: live.convId,
      title: live.title,
      createdAt: live.createdAt,
      messages: toSaved(finalMessages),
    }).catch(() => {})
  }, [saveConversation])

  const resetThread = useCallback(() => {
    runSeq.current += 1
    abortRef.current?.abort()
    flushLive()
    setStreaming(false)
    abortRef.current = null
    setMessages([])
    messagesRef.current = []
    setConversationId(null)
    setConversationTitle('')
    setCreatedAt(null)
    setInput('')
    setAttachments([])
    setEvidence({})
    setHistoryOpen(false)
    setShowSetup(false)
    setPlanMode(false)
    setToolChips([])
    setResearchQuery('')
    sedimentCheckedRef.current = false
    pendingPromptRef.current = pendingPrompt?.id ?? pendingPromptRef.current
    try { localStorage.removeItem('coisle.lastConv') } catch { /* ignore */ }
  }, [flushLive, pendingPrompt])

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        resetThread()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [resetThread])

  const commitMessages = useCallback((next) => {
    messagesRef.current = next
    setMessages(next)
    return next
  }, [])

  const persistSnapshot = useCallback(async () => {
    const meta = convMetaRef.current
    if (!meta?.id) return
    try {
      await saveConversation({
        id: meta.id,
        title: meta.title || '新对话',
        createdAt: meta.createdAt || new Date().toISOString(),
        messages: toSaved(messagesRef.current),
      })
    } catch { /* 保存失败不打断阅读 */ }
  }, [saveConversation])

  const runLiteratureTool = useCallback(async (messageId, query, existingId = null) => {
    const toolId = existingId || `lit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
    const baseTool = { id: toolId, type: 'literature', query: String(query || '').slice(0, 160), loading: !offline, results: [] }
    const apply = (patch) => {
      const next = messagesRef.current.map((m) => {
        if (m.id !== messageId) return m
        const tools = Array.isArray(m.tools) ? m.tools : []
        return { ...m, tools: tools.map((t) => (t.id === toolId ? { ...t, ...patch } : t)) }
      })
      commitMessages(next)
    }
    const upsert = (patch) => commitMessages(messagesRef.current.map((m) => {
      if (m.id !== messageId) return m
      const tools = Array.isArray(m.tools) ? m.tools : []
      return {
        ...m,
        tools: tools.some((t) => t.id === toolId)
          ? tools.map((t) => (t.id === toolId ? { ...t, ...patch } : t))
          : [...tools, { ...baseTool, ...patch }],
      }
    }))
    if (offline) {
      upsert({ loading: false, error: cloud ? '云端检索暂不可用，请稍后重试。' : '本地服务未启动，暂时无法检索文献。' })
      return
    }
    upsert({ loading: true, error: '', results: [] })
    try {
      const res = await searchResearch({ q: baseTool.query, limit: 8 })
      const results = (Array.isArray(res?.results) ? res.results : []).slice(0, 8)
      apply({ loading: false, results, error: '' })
    } catch (err) {
      apply({ loading: false, results: [], error: err?.message || '多库检索失败' })
    }
    persistSnapshot()
  }, [offline, commitMessages, persistSnapshot])

  const runTimerTool = useCallback((messageId, options = {}) => {
    const tool = {
      id: `timer_${Date.now().toString(36)}`,
      type: 'timer',
      minutes: Math.max(5, Math.min(90, Number(options.minutes) || 25)),
      task: String(options.task || '').slice(0, 120),
    }
    commitMessages(messagesRef.current.map((m) => (m.id === messageId
      ? { ...m, tools: [...(m.tools || []), tool] }
      : m)))
    persistSnapshot()
  }, [commitMessages, persistSnapshot])

  const runLabTool = useCallback((messageId, text) => {
    const value = String(text || '').toLowerCase()
    let id = 'clt'
    if (/(回归|相关|拟合|散点|regression)/.test(value)) id = 'regression'
    else if (/(贝叶斯|概率|先验|bayes)/.test(value)) id = 'bayes'
    else if (/(抛体|运动|速度|角度|projectile)/.test(value)) id = 'projectile'
    const spec = getBuiltinLab(id)
    if (!spec) return
    const tool = { id: `lab_${Date.now().toString(36)}`, type: 'lab', spec }
    commitMessages(messagesRef.current.map((m) => (m.id === messageId
      ? { ...m, tools: [...(m.tools || []), tool] }
      : m)))
    persistSnapshot()
  }, [commitMessages, persistSnapshot])

  const updateSedimentStatus = useCallback((messageId, status) => {
    if (!messageId) return
    const next = messagesRef.current.map((m) => (m.id === messageId && m.sediment
      ? { ...m, sediment: { ...m.sediment, status } }
      : m))
    commitMessages(next)
    persistSnapshot()
  }, [commitMessages, persistSnapshot])

  // 对话达到 3 轮用户发言后，最多做一次严格 JSON 沉淀提取；失败或不值得就静默。
  const runSediment = useCallback(async (finalMessages, messageId) => {
    if (sedimentCheckedRef.current) return
    const userTurns = finalMessages.filter((m) => m.role === 'user').length
    if (userTurns < 3 || !canChat || offline || !activeProfile) return
    sedimentCheckedRef.current = true
    const transcript = finalMessages
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content)
      .slice(-8)
      .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${String(m.content).slice(0, 1800)}`)
      .join('\n\n')
    try {
      const proposal = await runJsonTask('distill', { transcript, memories: memory, skills })
      const memoryPart = proposal?.memory && String(proposal.memory.text || '').trim()
        ? {
            kind: ['Fact', 'Lesson', 'Pattern'].includes(proposal.memory.kind) ? proposal.memory.kind : 'Lesson',
            text: String(proposal.memory.text).trim().slice(0, 400),
            reason: String(proposal.memory.reason || '').trim().slice(0, 240),
          }
        : null
      const skillPart = proposal?.skill && String(proposal.skill.instructions || '').trim()
        ? {
            name: String(proposal.skill.name || '对话沉淀技能').trim().slice(0, 40),
            description: String(proposal.skill.description || '').trim().slice(0, 200),
            instructions: String(proposal.skill.instructions).trim().slice(0, 4000),
          }
        : null
      if (!memoryPart && !skillPart) return
      const next = messagesRef.current.map((m) => (m.id === messageId
        ? { ...m, sediment: { memory: memoryPart, skill: skillPart, status: 'pending' } }
        : m))
      commitMessages(next)
      persistSnapshot()
    } catch {
      // 沉淀是锦上添花，不打扰正文
    }
  }, [canChat, offline, activeProfile, memory, skills, commitMessages, persistSnapshot])

  const runAssistant = useCallback(async (prior, { convId, title, question, searchQuery, planOverride }) => {
    if (!activeProfile) return
    const effectivePlan = planOverride == null ? planMode : Boolean(planOverride)
    const seq = ++runSeq.current
    const assistantId = uid()
    const startedMs = Date.now()
    const convCreatedAt = createdAt || new Date().toISOString()
    const contextNotes = searchNotes(notes, searchQuery || question, 4)
    const contextExperiences = searchExperiences(experiences || [], searchQuery || question, 3)
    const usedMemory = memory.filter((m) => m.quotable !== false).slice(0, 10)
    const enabledSkills = (skills || []).filter((s) => s.enabled !== false && s.instructions)
    const enabledPlugins = plugins.filter((p) => p && p.enabled !== false && p.name)
    const manualChips = toolChips.filter((c) => c && c.name)
    const directives = manualChips.map((chip) => (
      `本轮用户手动启用${chip.type === 'plugin' ? '插件' : '技能'}「${chip.name}」。请优先并完整遵循其说明：\n${String(chip.instructions || chip.description || '').slice(0, 4000)}`
    ))
    const system = buildSystem({
      mode,
      style: config?.prefs?.style || 'balanced',
      memories: usedMemory,
      notes: contextNotes,
      skills,
      plugins,
      directives,
      experiences: contextExperiences,
      agent,
      strict,
      plan: effectivePlan,
      query: searchQuery || question,
      profileName: activeProfile.model || activeProfile.name,
    }) + `\n\n${personaPrompt(buildPersona(loadProfileSettings()))}`
    const apiMessages = prior
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content && !m.error)
      .map((m) => ({ role: m.role, content: m.content }))

    const contextDetail = `${contextNotes.length} 篇笔记${contextExperiences.length ? ` · ${contextExperiences.length} 张经验卡` : ''} · ${usedMemory.length} 条记忆`
    const toolNames = [...enabledSkills.map((s) => `技能 ${s.name}`), ...enabledPlugins.map((p) => `插件 ${p.name}`), ...manualChips.map((c) => `本轮 ${c.name}`)]
    const traceSteps = [
      { id: 'context', label: '检索本地上下文', detail: contextDetail, status: 'done' },
      { id: 'tools', label: '组装技能与插件', detail: toolNames.length ? toolNames.slice(0, 6).join('、') : '未注入技能或插件', status: 'done' },
      { id: 'model', label: `调用 ${activeProfile.model || activeProfile.name}`, detail: '等待首个 token', status: 'running' },
    ]
    const placeholder = {
      id: assistantId,
      role: 'assistant',
      content: '',
      reasoning: '',
      trace: traceSteps,
      createdAt: new Date().toISOString(),
      streaming: true,
      meta: { model: activeProfile.model, profile: activeProfile.name, traceSteps },
    }
    liveRef.current = { prior, acc: '', reasoning: '', trace: traceSteps, convId, title, assistantId, createdAt: convCreatedAt }
    commitMessages([...prior, placeholder])
    setStreaming(true)
    const controller = new AbortController()
    abortRef.current = controller
    let acc = ''
    let reasoningAcc = ''
    let status = 'succeeded'

    try {
      const res = await streamChatWithReasoning({
        messages: apiMessages,
        system,
        profileId: activeProfile.id,
        temperature: config?.prefs?.temperature,
        maxTokens: config?.prefs?.maxTokens,
      }, {
        onDelta: (delta) => {
          if (seq !== runSeq.current) return
          acc += delta
          if (liveRef.current) liveRef.current.acc = acc
          setMessages((ms) => ms.map((m) => (m.id === assistantId ? { ...m, content: acc } : m)))
        },
        onReasoning: (delta) => {
          if (seq !== runSeq.current) return
          reasoningAcc += delta
          if (liveRef.current) liveRef.current.reasoning = reasoningAcc
          setMessages((ms) => ms.map((m) => (m.id === assistantId
            ? { ...m, reasoning: reasoningAcc, trace: (m.trace || []).map((s) => (s.id === 'model' ? { ...s, detail: `已返回 ${reasoningAcc.length} 字推理` } : s)) }
            : m)))
        },
        signal: controller.signal,
      })
      if (seq !== runSeq.current) return
      const aborted = Boolean(res?.aborted) || controller.signal.aborted
      if (aborted) status = 'stopped'
      const parsed = parseAssistantOutput(acc)
      const links = extractUrls(parsed.text)
      const elapsed = Date.now() - startedMs
      const finalTrace = traceSteps.map((step) => (step.id === 'model'
        ? { ...step, detail: `${parsed.text.length} 字 · ${Math.round(elapsed / 100) / 10}s`, status: aborted ? 'warn' : 'done' }
        : step))
      const meta = {
        model: activeProfile.model,
        profile: activeProfile.name,
        agent: agent?.name || '通用助手',
        contextNotes: contextNotes.map((n) => ({ path: n.path, title: n.title })),
        experiencesUsed: contextExperiences.map((c) => ({ id: c.id, title: c.title, reason: c.reason })),
        memoryUsed: usedMemory.length,
        skillsInjected: enabledSkills.map((s) => s.name),
        pluginsInjected: enabledPlugins.map((p) => p.name),
        manualTools: manualChips.map((c) => ({ type: c.type, name: c.name })),
        planMode: effectivePlan,
        links,
        ms: elapsed,
      }
      const finalMsg = {
        id: assistantId,
        role: 'assistant',
        content: parsed.text,
        cards: parsed.cards,
        labs: parsed.labs,
        plan: parsed.plan,
        reasoning: reasoningAcc,
        trace: finalTrace,
        meta,
        stopped: aborted,
        createdAt: new Date().toISOString(),
      }
      const finalMessages = messagesRef.current.some((m) => m.id === assistantId)
        ? messagesRef.current.map((m) => (m.id === assistantId ? finalMsg : m))
        : [...prior, finalMsg]
      commitMessages(finalMessages)
      try {
        await saveConversation({
          id: convId,
          title,
          createdAt: convCreatedAt,
          messages: toSaved(finalMessages),
        })
        refreshConversations()
      } catch { /* 保存失败不打断阅读 */ }
      liveRef.current = null
      logRun({
        id: `run_${assistantId}`,
        title,
        question: searchQuery || question,
        answerPreview: parsed.text.slice(0, 200),
        mode,
        agent: agent?.name || '通用助手',
        model: activeProfile.model,
        profile: activeProfile.name,
        provider: activeProfile.type,
        startedAt: new Date(startedMs).toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs,
        status,
        steps: [
          { type: 'context', notes: contextNotes.map((n) => n.path), memory: usedMemory.length, experiences: contextExperiences.map((c) => c.id) },
          { type: 'provider', provider: activeProfile.type, model: activeProfile.model },
          { type: 'stream', chars: parsed.text.length },
          ...(reasoningAcc ? [{ type: 'reasoning', chars: reasoningAcc.length }] : []),
          ...(parsed.plan ? [{ type: 'plan', steps: parsed.plan.steps?.length || 0 }] : []),
          ...(parsed.cards.length ? [{ type: 'cards', count: parsed.cards.length }] : []),
        ],
        cards: parsed.cards.length,
        links: links.length,
        evidence: { checked: 0, total: links.length },
      })
      // 模型显式请求的工具：在最终消息上内嵌打开，不打断正文
      // 若用户消息已经由意图检测打开了同类工具，则不重复
      const priorTools = prior.flatMap((m) => (Array.isArray(m.tools) ? m.tools : []))
      const hasLiterature = priorTools.some((t) => t.type === 'literature')
      const hasTimer = priorTools.some((t) => t.type === 'timer')
      for (const request of parsed.requests || []) {
        if (request.type === 'literature' && request.query && !hasLiterature) runLiteratureTool(assistantId, request.query)
        else if (request.type === 'timer' && !hasTimer) runTimerTool(assistantId, request)
      }
      runSediment(finalMessages, assistantId)
      if (aborted) showToast('已停止生成 · 已保留当前内容', 'info')
    } catch (err) {
      if (seq !== runSeq.current) return
      const aborted = err?.name === 'AbortError' || controller.signal.aborted
      if (aborted) {
        const parsed = parseAssistantOutput(acc)
        const stoppedMsg = {
          id: assistantId,
          role: 'assistant',
          content: parsed.text,
          labs: parsed.labs,
          plan: parsed.plan,
          reasoning: reasoningAcc,
          trace: traceSteps.map((s) => (s.id === 'model' ? { ...s, status: 'warn', detail: '已停止生成' } : s)),
          stopped: true,
          createdAt: new Date().toISOString(),
        }
        const finalMessages = messagesRef.current.some((m) => m.id === assistantId)
          ? messagesRef.current.map((m) => (m.id === assistantId ? stoppedMsg : m))
          : [...prior, stoppedMsg]
        commitMessages(finalMessages)
        try {
          await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(finalMessages) })
        } catch { /* ignore */ }
        liveRef.current = null
        showToast('已停止生成', 'info')
        return
      }
      const message = err?.message || '模型调用失败'
      if (err?.code === 'quota_exceeded' || err?.code === 'site_api_disabled') {
        const reset = err?.resetAt
          ? new Date(err.resetAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
          : ''
        const notice = err.code === 'site_api_disabled'
          ? '站点公共 API 已被管理员暂停。可在「设置 → 模型与 API」使用自己的 Key。'
          : `站点公共 API 额度已用完${reset ? `，${reset} 重置` : ''}。可在「设置 → 模型与 API」使用自己的 Key。`
        setQuotaNotice(notice)
        showToast(notice, 'warn')
      }
      const failedMsg = {
        id: assistantId,
        role: 'assistant',
        content: acc,
        reasoning: reasoningAcc,
        trace: traceSteps.map((s) => (s.id === 'model' ? { ...s, status: 'warn', detail: message } : s)),
        error: message,
        createdAt: new Date().toISOString(),
      }
      const finalMessages = messagesRef.current.some((m) => m.id === assistantId)
        ? messagesRef.current.map((m) => (m.id === assistantId ? failedMsg : m))
        : [...prior, failedMsg]
      commitMessages(finalMessages)
      try {
        await saveConversation({ id: convId, title, createdAt: convCreatedAt, messages: toSaved(finalMessages) })
        refreshConversations()
      } catch { /* ignore */ }
      liveRef.current = null
      logRun({
        id: `run_${assistantId}`,
        title,
        question: searchQuery || question,
        mode,
        model: activeProfile.model,
        profile: activeProfile.name,
        startedAt: new Date(startedMs).toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs,
        status: 'failed',
        steps: [{ type: 'error', message }],
        cards: 0,
        links: 0,
      })
    } finally {
      if (seq === runSeq.current) {
        setStreaming(false)
        abortRef.current = null
        if (liveRef.current?.assistantId === assistantId) liveRef.current = null
      }
    }
  }, [activeProfile, config, mode, notes, memory, skills, plugins, toolChips, planMode, experiences, agent, strict, createdAt, saveConversation, logRun, refreshConversations, showToast, commitMessages, runLiteratureTool, runTimerTool, runSediment])

  const applyAutoTools = useCallback((text, userMsgId) => {
    let intents = detectToolIntents(text)
    // 已经携带文献上下文块（或由「AI 伴读」自动发起）时不再重复检索
    if (/【文献检索上下文】|请做我的文献伴读/.test(String(text || ''))) {
      intents = intents.filter((type) => type !== 'literature')
    }
    if (!intents.length || !userMsgId) return
    if (intents.includes('literature')) runLiteratureTool(userMsgId, literatureQueryOf(text))
    if (intents.includes('lab')) runLabTool(userMsgId, text)
    if (intents.includes('timer')) runTimerTool(userMsgId, { minutes: 25, task: String(text).slice(0, 80) })
  }, [runLiteratureTool, runLabTool, runTimerTool])

  const send = useCallback((textArg, filesArg, opts = {}) => {
    const rawText = String(textArg ?? input).trim()
    const files = filesArg ?? attachments
    if ((!rawText && !files.length) || streaming) return
    if (!canChat) {
      setShowSetup(true)
      showToast('先在设置里接入一个模型 API', 'warn')
      return
    }
    let composed = rawText
    if (files.length) {
      composed += `${composed ? '\n\n' : ''}${files.map((f) => `> 附件：${f.name}\n\n\`\`\`\n${f.content}\n\`\`\``).join('\n\n')}`
      const stamp = new Date().toISOString().slice(0, 10)
      importNotesApi(files.map((f) => {
        const title = String(f.name || '导入资料').replace(/\.[^.]+$/, '')
        return {
          name: `${title}.md`,
          folder: '资料/导入',
          content: `---\ntitle: ${title}\nsource: ${f.name}\nimported: ${stamp}\ntags: [资料, 导入]\n---\n\n# ${title}\n\n> 由上传文件解析得到，保留原文供检索、讲解与出题引用。\n\n${f.content}\n`,
        }
      })).then(() => refreshVault?.()).catch(() => {})
    }
    const userMsg = {
      id: uid(),
      role: 'user',
      content: composed,
      display: rawText || files.map((f) => f.name).join('、'),
      createdAt: new Date().toISOString(),
    }
    const prior = [...(messagesRef.current.length ? messagesRef.current : messages), userMsg]
    const convId = conversationId || `conv_${Date.now().toString(36)}`
    const title = conversationTitle || makeTitle(rawText || files[0]?.name)
    if (!conversationId) {
      setConversationId(convId)
      setConversationTitle(title)
      setCreatedAt(userMsg.createdAt)
      convMetaRef.current = { id: convId, title, createdAt: userMsg.createdAt }
      try { localStorage.setItem('coisle.lastConv', convId) } catch { /* ignore */ }
    }
    if (!messages.length) {
      setAskFx(true)
      setTimeout(() => setAskFx(false), 900)
    }
    setInput('')
    setAttachments([])
    setShowSetup(false)
    setQuotaNotice('')
    // 主动发送时强制跟到底部；只有用户向上翻阅时的流式更新才保持位置。
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el) el.scrollTop = el.scrollHeight
    }))
    // 先落盘用户问题：即使随后切换对话/刷新，也不会丢掉这一轮
    saveConversation({ id: convId, title, createdAt: userMsg.createdAt, messages: toSaved(prior) }).catch(() => {})
    refreshConversations()
    runAssistant(prior, {
      convId,
      title,
      question: composed,
      searchQuery: rawText || files[0]?.name || '',
      planOverride: opts.planMode,
    })
    // 意图工具只作为对话内嵌卡出现，不打断模型正常回答
    applyAutoTools(rawText, userMsg.id)
    // 手动选择的技能 / 插件只强化这一轮；下一轮需要重新选择
    if (toolChips.length) setToolChips([])
  }, [input, attachments, streaming, canChat, messages, conversationId, conversationTitle, toolChips, runAssistant, applyAutoTools, showToast, saveConversation, refreshConversations, refreshVault])

  sendRef.current = send

  const stop = () => { abortRef.current?.abort() }

  // 计划卡：开始执行会作为一条新的用户消息发出，但本轮不再要求重新规划。
  const startPlan = (msg, plan) => {
    if (!plan || streaming) return
    const steps = (plan.steps || []).map((step, index) => `${index + 1}. ${step.title}${step.detail ? `：${step.detail}` : ''}${step.success ? `（完成标准：${step.success}）` : ''}`).join('\n')
    const text = [
      '开始执行上面的计划。请从第 1 步开始，一次只推进当前步骤；每完成一步给出可核验的结果，遇到需要我决定的地方就停下。',
      plan.goal ? `目标：${plan.goal}` : '',
      steps ? `步骤：\n${steps}` : '',
      plan.firstAction ? `先做这一步：${plan.firstAction}` : '',
      '不要重新规划，也不要假装已经完成没有实际执行的内容。',
    ].filter(Boolean).join('\n\n')
    if (msg?.id) {
      const next = messagesRef.current.map((m) => (m.id === msg.id ? { ...m, planStarted: true } : m))
      commitMessages(next)
      persistSnapshot()
    }
    setPlanMode(false)
    send(text, null, { planMode: false })
  }

  const adjustPlan = (plan) => {
    if (!plan) return
    const steps = (plan.steps || []).map((step, index) => `${index + 1}. ${step.title}`).join('\n')
    setPlanMode(true)
    setInput((prev) => (prev ? `${prev}\n\n` : '') + `请调整这个计划，保留可核验的完成标准：\n目标：${plan.goal || ''}\n${steps}`)
    showToast('计划已放入输入框 · 修改后发送即可', 'info')
  }

  const openResearch = () => {
    setResearchQuery(input)
    setResearchOpen(true)
  }

  const expandLiterature = (query) => {
    setResearchQuery(query || '')
    setResearchOpen(true)
  }

  const saveResearchToVault = useCallback(async (results, query) => {
    const lines = (results || []).map((r, i) => `## [R${i + 1}] ${r.title}\n\n- 年份：${r.year || '—'}\n- 作者：${(r.authors || []).slice(0, 6).join(', ') || '—'}\n- 来源：${r.venue || '—'}\n- DOI：${r.doi || '—'}\n- URL：${r.url || '—'}\n- 来源库：${(r.sources || []).join(' / ') || '—'}\n\n${r.abstract || '（无摘要）'}`)
    const title = `文献调研 · ${String(query || '').slice(0, 24)}`
    await createNote({ title, folder: '文献', content: `---\ntitle: ${title}\ntags: [文献调研]\ncreated: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${title}\n\n> 来自多库检索；摘要级信息，未做全文核验。\n\n${lines.join('\n\n')}\n` })
    showToast(`已保存 ${results.length} 条文献到「文献」笔记`, 'success')
  }, [createNote, showToast])

  const attachResearchToContext = useCallback((results, query) => {
    const block = buildContextBlock({ query, results })
    if (!block) throw new Error('没有可加入的文献')
    setInput((prev) => (prev ? `${prev}\n\n${block}` : block))
    showToast('已加入输入框 · 发送后会作为本轮上下文', 'success')
  }, [showToast])

  const regenerate = (target) => {
    if (streaming || !messages.length) return
    const lastAssistant = target && messages.some((m) => m.id === target.id)
      ? target
      : [...messages].reverse().find((m) => m.role === 'assistant')
    if (!lastAssistant) return
    const idx = messages.findIndex((m) => m.id === lastAssistant.id)
    const prior = messages.slice(0, idx)
    const question = [...prior].reverse().find((m) => m.role === 'user')?.content || ''
    runAssistant(prior, {
      convId: conversationId || `conv_${Date.now().toString(36)}`,
      title: conversationTitle || '新对话',
      question,
      searchQuery: question,
    })
  }

  const openConversation = async (id) => {
    if (id === conversationId) { setHistoryOpen(false); return }
    runSeq.current += 1
    abortRef.current?.abort()
    flushLive()
    setStreaming(false)
    abortRef.current = null
    setLoadingConv(true)
    try {
      const rec = await loadConversation(id)
      if (!rec) {
        showToast('找不到这段对话', 'warn')
        return
      }
      const list = (rec.messages || []).map((m) => ({ ...m, id: m.id || uid() }))
      setMessages(list)
      messagesRef.current = list
      setConversationId(rec.id)
      setConversationTitle(rec.title || '对话')
      setCreatedAt(rec.createdAt)
      convMetaRef.current = { id: rec.id, title: rec.title || '对话', createdAt: rec.createdAt }
      sedimentCheckedRef.current = list.some((m) => m.sediment)
      setPlanMode(false)
      setToolChips([])
      setResearchQuery('')
      try { localStorage.setItem('coisle.lastConv', rec.id) } catch { /* ignore */ }
      setHistoryOpen(false)
      setShowSetup(false)
      requestAnimationFrame(() => {
        const el = scrollRef.current
        if (el) el.scrollTop = el.scrollHeight
      })
    } catch (err) {
      showToast(err.message || '加载对话失败', 'warn')
    } finally {
      setLoadingConv(false)
    }
  }

  // 离开视图再回来 / 刷新页面时，恢复最近一次对话（点「新对话」会先移除记录）
  useEffect(() => {
    // 从开屏带着问题进来：开一段新对话，不恢复上一次会话。
    if (pendingPrompt?.id) return
    if (restoredRef.current || conversationId || !conversations.length) return
    restoredRef.current = true
    let id = null
    try { id = localStorage.getItem('coisle.lastConv') } catch { /* ignore */ }
    if (!id || !conversations.some((c) => c.id === id)) return
    openConversation(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, conversationId])

  // 开屏输入：等历史恢复稳定后填入输入框；有模型时自动发送一次。
  useEffect(() => {
    if (!pendingPrompt?.id || pendingPromptRef.current === pendingPrompt.id) return undefined
    if (status === 'loading' || loadingConv) return undefined
    const timer = setTimeout(() => {
      if (pendingPromptRef.current === pendingPrompt.id || loadingConv || status === 'loading') return
      pendingPromptRef.current = pendingPrompt.id
      const text = String(pendingPrompt.text || '').trim()
      if (!text) { onPromptConsumed?.(); return }
      setInput(text)
      onPromptConsumed?.()
      if (canChat) setAutoPrompt(text)
      else showToast('还没有接入模型：问题已放进输入框，配置后可以继续发送。', 'warn')
    }, 420)
    return () => clearTimeout(timer)
  }, [pendingPrompt, status, loadingConv, conversations.length, canChat, onPromptConsumed, showToast])

  useEffect(() => {
    if (!autoPrompt || loadingConv || streaming || !canChat) return undefined
    const text = autoPrompt
    const timer = setTimeout(() => {
      setAutoPrompt('')
      sendRef.current?.(text)
    }, 90)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrompt, loadingConv, streaming, canChat, messages.length])

  const removeConversation = async (id, e) => {
    e.stopPropagation()
    await deleteConversation(id)
    if (id === conversationId) resetThread()
    showToast('对话已删除', 'info')
  }

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text)
      showToast('已复制', 'success')
    } catch { showToast('浏览器不允许访问剪贴板', 'warn') }
  }

  const checkLinks = async (msg) => {
    const urls = msg.meta?.links || []
    if (!urls.length) { showToast('这条回复里没有可核验的链接', 'info'); return }
    setEvidence((e) => ({ ...e, [msg.id]: { loading: true, results: e[msg.id]?.results || [] } }))
    try {
      const res = await checkEvidence(urls)
      setEvidence((e) => ({ ...e, [msg.id]: { loading: false, results: res.results } }))
      updateRun(`run_${msg.id}`, { evidence: { checked: res.results.length, total: urls.length, checkedAt: new Date().toISOString() } })
      const ok = res.results.filter((r) => r.ok).length
      showToast(`链接核验（L1）：${ok}/${res.results.length} 可达`, ok === res.results.length ? 'success' : 'warn')
    } catch (err) {
      setEvidence((e) => ({ ...e, [msg.id]: { loading: false, results: [], error: err.message } }))
      showToast(err.message || '核验失败', 'warn')
    }
  }

  const saveAsNote = async (msg) => {
    const idx = messages.findIndex((m) => m.id === msg.id)
    const question = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.display || '对话摘录'
    const title = makeTitle(question, '对话摘录')
    try {
      await createNote({
        title,
        folder: '对话沉淀',
        content: `---\ntitle: ${title}\ntags: [对话沉淀]\ncreated: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${title}\n\n## 我的问题\n\n${question}\n\n## 回答\n\n${msg.content}\n\n## 待验证\n\n- \n`,
      })
      showToast('已存为笔记 · 对话沉淀/' + title, 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  // 真实调用模型生成「卡点假设 + 最小探针」；不伪造 BKT 数值
  const runDiagnosis = async (msg) => {
    if (!canChat) { showToast('先接入模型 API 才能做卡点诊断', 'warn'); return }
    if (diagnosing) return
    const idx = messages.findIndex((m) => m.id === msg.id)
    const question = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.display || conversationTitle || '当前问题'
    setDiagnosing(msg.id)
    try {
      const json = await runJsonTask('diagnose', { question, answer: msg.content, context: conversationTitle || '' })
      if (!json?.hypothesis) throw new Error('模型没有返回可用的诊断假设，请重试或换一个模型')
      const updated = { ...msg, diagnosis: json }
      const finalMessages = messages.map((m) => (m.id === msg.id ? updated : m))
      setMessages(finalMessages)
      try {
        await saveConversation({
          id: conversationId || `conv_${Date.now().toString(36)}`,
          title: conversationTitle || makeTitle(question),
          createdAt: createdAt || new Date().toISOString(),
          messages: toSaved(finalMessages),
        })
      } catch { /* ignore */ }
      logRun({
        id: `run_diag_${uid()}`,
        title: `卡点诊断 · ${conversationTitle || '对话'}`,
        question,
        mode: 'diagnose',
        model: activeProfile?.model,
        profile: activeProfile?.name,
        provider: activeProfile?.type,
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        status: 'succeeded',
        steps: [{ type: 'diagnosis', code: json.hypothesis.code, label: json.hypothesis.label, confidence: json.hypothesis.confidence }],
        cards: json.quiz ? 1 : 0,
        links: 0,
        evidence: { checked: 0, total: 0 },
      })
      showToast('已生成卡点假设与最小探针 · 可修正', 'success')
    } catch (err) {
      showToast(err.message || '诊断失败', 'warn')
    } finally {
      setDiagnosing(null)
    }
  }

  // 把一段对话沉淀成候选经验卡；用户可在 Commons 中审核、脱敏、导出
  const extractExperience = async (msg) => {
    if (!canChat) { showToast('先接入模型 API 才能提炼经验卡', 'warn'); return }
    if (extracting) return
    const idx = messages.findIndex((m) => m.id === msg.id)
    const question = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.display || ''
    setExtracting(msg.id)
    try {
      const json = await runJsonTask('experience', {
        conversation: `问题：${question}\n\n回答：${msg.content}`,
        title: conversationTitle || '对话沉淀',
      })
      if (!json?.title || !json?.solution || json.solution === '未提及') throw new Error('模型没有提炼出可用的解法，换一段更完整的回答再试')
      await addExperience({
        ...json,
        source: '对话沉淀',
        status: 'candidate',
        author: '本地用户',
      })
      showToast('已生成候选经验卡 · 在「经验 Commons」审核、脱敏与导出', 'success')
    } catch (err) {
      showToast(err.message || '提炼失败', 'warn')
    } finally {
      setExtracting(null)
    }
  }

  const openRemember = (msg) => {
    setRememberFor(msg)
    setRememberText(String(msg.content || '').slice(0, 240))
    setRememberKind('Lesson')
  }

  const submitRemember = async () => {
    const text = rememberText.trim()
    if (!text) return
    try {
      await addMemory({
        kind: rememberKind,
        text,
        source: `对话 · ${conversationTitle || '未命名'}`,
        evidence: '来自本次对话，用户手动确认',
        confidence: 0.8,
        quotable: true,
      })
      setRememberFor(null)
      showToast('已记住 · 之后可在设置中修改或删除', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const addQuizPassed = () => {
    showToast('探针通过 · 本次作答用于当前诊断，不写入闪卡统计', 'success')
  }

  const openLab = () => {
    const spec = getBuiltinLab('clt')
    const msg = {
      id: uid(),
      role: 'assistant',
      content: '先做一个预测：当样本量 n 变大时，样本均值的分布会怎样？然后拖动 n，看看直方图如何收敛到正态分布。',
      labs: spec ? [spec] : [],
      meta: { agent: '实验设计师', profile: '内置交互实验', model: 'COISLE Lab' },
      createdAt: new Date().toISOString(),
    }
    const next = [...messages, msg]
    setMessages(next)
    if (conversationId) {
      saveConversation({ id: conversationId, title: conversationTitle || '交互实验', createdAt: createdAt || new Date().toISOString(), messages: toSaved(next) }).catch(() => {})
    }
  }

  const renderInlineLabs = (msg) => {
    if (!msg.labs?.length) return null
    return (
      <div className="ui-stack" style={{ marginTop: 10, gap: 12 }}>
        {msg.labs.map((lab, i) => (
          <LabCard
            key={`${lab.id}-${i}`}
            spec={lab}
            onAskFollowUp={(prompt) => send(prompt)}
            onEvent={(name, payload) => {
              if (name === 'quiz-reveal') {
                showToast(payload?.correct ? '预测命中 · 答案已揭晓' : '答案已揭晓 · 这正是值得回看的地方', payload?.correct ? 'success' : 'info')
              }
            }}
          />
        ))}
      </div>
    )
  }

  const renderInlineCards = (msg) => {
    if (!msg.cards?.length) return null
    return (
      <div className="ui-stack" style={{ marginTop: 10, gap: 10 }}>
        {msg.cards.map((card, i) => {
          if (card?.type === 'quiz') {
            return (
              <QuizCard
                key={i}
                quiz={{
                  question: card.question,
                  options: (card.options || []).map((o) => ({ text: o.text, correct: Boolean(o.correct), feedback: o.feedback })),
                  kTag: card.kTag || 'K8 · 证据不足',
                  explain: card.explain,
                }}
                onPassed={addQuizPassed}
                onTeachMe={() => { setMode('teach'); showToast('已切换到「讲给我」', 'success') }}
              />
            )
          }
          if (card?.type === 'flashcards') {
            return (
              <FlashcardsPack
                key={i}
                list={card.flashcards || []}
                notePath={msg.meta?.contextNotes?.[0]?.path}
                onAdd={async (list) => {
                  const res = await addCards(list, 'ai')
                  showToast(`已加入 ${res.added?.length ?? list.length} 张闪卡`, 'success')
                }}
              />
            )
          }
          return null
        })}
      </div>
    )
  }

  const renderToolCards = (msg) => {
    if (!msg.tools?.length) return null
    return (
      <div className="msg-tools">
        {msg.tools.map((tool, index) => {
          if (tool?.type === 'literature') {
            return (
              <LiteratureCard
                key={tool.id || `lit-${index}`}
                tool={tool}
                onExpand={expandLiterature}
                onSave={saveResearchToVault}
                onAttach={attachResearchToContext}
                onRetry={(query) => runLiteratureTool(msg.id, query, tool.id)}
              />
            )
          }
          if (tool?.type === 'timer') {
            return <FocusTimerCard key={tool.id || `timer-${index}`} tool={tool} onOpenFull={() => setTimerOpen(true)} />
          }
          if (tool?.type === 'lab' && tool.spec) {
            return (
              <LabCard
                key={tool.id || `lab-${index}`}
                spec={tool.spec}
                onAskFollowUp={(prompt) => send(prompt)}
                onEvent={(name, payload) => {
                  if (name === 'quiz-reveal') {
                    showToast(payload?.correct ? '预测命中 · 答案已揭晓' : '答案已揭晓 · 这正是值得回看的地方', payload?.correct ? 'success' : 'info')
                  }
                }}
              />
            )
          }
          return null
        })}
      </div>
    )
  }

  const renderMessage = (msg) => {
    if (msg.role === 'user') {
      const hasTools = Array.isArray(msg.tools) && msg.tools.length > 0
      return (
        <motion.div
          key={msg.id}
          className={`msg-user${hasTools ? ' has-tools' : ''}`}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="msg-user-bubble">{msg.display || msg.content}</div>
          {hasTools && renderToolCards(msg)}
        </motion.div>
      )
    }
    const ev = evidence[msg.id]
    return (
      <motion.div
        key={msg.id}
        className="msg-ai"
        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="msg-ai-head">
          <span className="msg-ai-dot" />
          <span className="msg-ai-name">{msg.meta?.profile || activeProfile?.name || 'COISLE'} · {msg.meta?.model || activeProfile?.model || '未配置'}</span>
          {msg.stopped && <Tag tone="outline">已停止</Tag>}
        </div>

        {msg.error ? (
          <div className="msg-error">
            <div className="ui-row" style={{ marginBottom: 6, fontWeight: 600 }}><AlertCircle size={14} /> 调用失败</div>
            <div>{msg.error}</div>
            <div className="ui-row" style={{ marginTop: 8 }}>
              <Btn size="sm" variant="ghost" onClick={() => regenerate(msg)} icon={<RotateCcw size={12} />}>重试</Btn>
              <Btn size="sm" variant="text" onClick={() => onNavigate?.('settings')}>检查模型配置</Btn>
            </div>
          </div>
        ) : (
          <>
            {(msg.trace?.length > 0 || msg.reasoning) ? (
              <ThinkTrace
                steps={msg.trace || []}
                reasoning={msg.reasoning || ''}
                streaming={Boolean(msg.streaming)}
                model={msg.meta?.model || activeProfile?.model || ''}
                durationMs={msg.streaming ? 0 : (msg.meta?.ms || 0)}
              />
            ) : null}

            {msg.streaming && !msg.content ? (
              <ElectricBorder speed={4} style={{ borderRadius: 16 }}>
                <div style={{ padding: '10px 14px' }}>
                  <ThoughtLine phases={['读取上下文', '思考中', '生成回答']} stepMs={1500} />
                </div>
              </ElectricBorder>
            ) : (
              <div className={msg.streaming ? 'msg-cursor' : undefined}>
                <Markdown
                  text={msg.content}
                  onWikilink={(target) => {
                    const note = notes.find((n) => n.title === target || n.path === `${target}.md` || n.name === target)
                    if (note) onNavigate?.('vault', { path: note.path })
                    else {
                      onNavigate?.('vault', { create: target })
                      showToast(`笔记里还没有「${target}」，已为你打开创建入口`, 'info')
                    }
                  }}
                />
              </div>
            )}
            {renderToolCards(msg)}
            {msg.plan && (
              <PlanCard
                plan={msg.plan}
                started={Boolean(msg.planStarted)}
                disabled={streaming}
                onStart={(plan) => startPlan(msg, plan)}
                onAdjust={adjustPlan}
              />
            )}
            {renderInlineLabs(msg)}
            {renderInlineCards(msg)}
            {msg.diagnosis && (
              <DiagnosisCard
                data={msg.diagnosis}
                onTeachMe={() => { setMode('teach'); showToast('已切换到「讲给我」', 'success') }}
                onPassed={() => showToast('探针通过 · 这个假设得到了支持', 'success')}
              />
            )}

            {ev?.results?.length > 0 && (
              <div className="ui-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {ev.results.map((r) => (
                  <Tag key={r.url} tone={r.ok ? 'mastered' : 'warn'}>
                    <Link2 size={10} /> {r.ok ? 'L1 可达' : '不可达'} · {(() => { try { return new URL(r.url).hostname } catch { return r.url } })()}
                  </Tag>
                ))}
              </div>
            )}
            {ev?.error && <div className="ui-muted" style={{ color: 'var(--sem-warn)' }}>{ev.error}</div>}

            {msg.content && !msg.streaming && (
              <div className="msg-actions">
                <button type="button" className="msg-action" onClick={() => copyText(msg.content)}><Copy size={12} /> 复制</button>
                {msg.id === lastAssistantId && <button type="button" className="msg-action" onClick={() => regenerate(msg)}><RotateCcw size={12} /> 重试</button>}
                <button type="button" className="msg-action" onClick={() => openRemember(msg)}><Bookmark size={12} /> 记住</button>
                <button type="button" className="msg-action" onClick={() => saveAsNote(msg)}><StickyNote size={12} /> 存为笔记</button>
                {msg.id === lastAssistantId && (
                  <button type="button" className="msg-action" onClick={() => extractExperience(msg)} disabled={extracting === msg.id}>
                    {extracting === msg.id ? <Spinner size={11} /> : <Sprout size={12} />} 沉淀经验
                  </button>
                )}
                {msg.id === lastAssistantId && msg.content && (
                  <button type="button" className="msg-action" onClick={() => runDiagnosis(msg)} disabled={diagnosing === msg.id}>
                    {diagnosing === msg.id ? <Spinner size={11} /> : <Stethoscope size={12} />} 诊断卡点
                  </button>
                )}
                {msg.meta?.links?.length > 0 && (
                  <button type="button" className="msg-action" onClick={() => checkLinks(msg)}>
                    {ev?.loading ? <Spinner size={11} /> : <Link2 size={12} />} 核验 {msg.meta.links.length} 个链接
                  </button>
                )}
                {msg.meta?.contextNotes?.length > 0 && (
                  <span className="ui-mono" style={{ marginLeft: 4 }}>引用了 {msg.meta.contextNotes.length} 篇笔记</span>
                )}
              </div>
            )}
            {diagnosing === msg.id && !msg.diagnosis && (
              <RefineFrame
                label="卡点诊断"
                duration={2.8}
                style={{ aspectRatio: 'auto', height: 128, marginTop: 6 }}
              />
            )}
            {msg.sediment && !msg.streaming && (
              <SedimentCard
                sediment={msg.sediment}
                onSaveMemory={(memory) => addMemory({
                  kind: memory.kind || 'Lesson',
                  text: memory.text,
                  source: `对话 · ${conversationTitle || '未命名'}`,
                  evidence: memory.reason || '由模型提议，用户点击确认',
                  confidence: 0.7,
                  quotable: true,
                })}
                onSaveSkill={(skill) => addSkill({
                  name: skill.name,
                  description: skill.description || '',
                  instructions: skill.instructions,
                  enabled: true,
                  source: '对话沉淀',
                })}
                onIgnore={(status) => updateSedimentStatus(msg.id, status)}
              />
            )}
          </>
        )}
      </motion.div>
    )
  }

  const showHome = !messages.length
  const modeLabel = MODES.find((m) => m.value === mode)?.label || mode

  return (
    <div className="chat-view">
      <div className="chat-main" style={{ position: 'relative' }}>
        <div className="chat-topbar">
          <IconBtn label="对话历史" onClick={() => setHistoryOpen((v) => !v)} className={historyOpen ? 'is-active' : ''}>
            <PanelLeft size={16} />
          </IconBtn>
          <span className="chat-title">{showHome ? '新对话' : (conversationTitle || '对话')}</span>
          <span className="ui-spacer" />
          {loadingConv && <Spinner size={14} />}
          <IconBtn label="新对话（⌘K）" onClick={resetThread}><Plus size={16} /></IconBtn>
        </div>

        {showHome ? (
          <div className="chat-scroll">
            <ChatHome
              input={input}
              onInputChange={setInput}
              onSend={(text, files) => send(text, files)}
              streaming={streaming}
              attachments={attachments}
              onAttachmentsChange={setAttachments}
              canChat={canChat}
              profileLabel={activeProfile?.model || profileLabel(activeProfile)}
              onOpenSettings={() => onNavigate?.('settings')}
              onResearch={openResearch}
              onOpenLab={openLab}
              onTimer={() => setTimerOpen(true)}
              planMode={planMode}
              onTogglePlan={() => setPlanMode((v) => !v)}
              toolChips={toolChips}
              onAddToolChip={(chip) => setToolChips((list) => (list.some((c) => c.type === chip.type && c.id === chip.id) ? list : [...list, chip]))}
              onRemoveToolChip={(chip) => setToolChips((list) => list.filter((c) => !(c.type === chip.type && c.id === chip.id)))}
              skills={skills}
              plugins={plugins}
              strict={strict}
              onToggleStrict={() => { setStrict((v) => { const n = !v; try { localStorage.setItem('coisle.strict', n ? '1' : '0') } catch { /* ignore */ } return n }) }}
              onNavigate={onNavigate}
              onOpenConversation={openConversation}
              dueCards={dueCards}
              notes={recentNotes}
              conversations={conversations}
              offline={offline}
              needsLogin={needsLogin}
              onLogin={login}
              cloud={cloud}
              statusError={statusError}
            />
          </div>
        ) : (
          <>
            <div className="chat-scroll" ref={scrollRef}>
              <div className="chat-thread">
                {messages.map(renderMessage)}
              </div>
            </div>
            <div style={{ flex: 'none', width: '100%', maxWidth: 840, margin: '0 auto', paddingTop: 8 }}>
              {!canChat && (
                <div className="setup-banner" style={{ marginBottom: 8 }}>
                  <span style={{ flex: 1 }}>还没有接入模型。配置 API 后即可继续这段对话。</span>
                  <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('settings')}>去设置</Btn>
                </div>
              )}
              <Composer
                value={input}
                onChange={setInput}
                onSend={(text, files) => send(text, files)}
                onStop={stop}
                streaming={streaming}
                attachments={attachments}
                onAttachmentsChange={setAttachments}
                toolChips={toolChips}
                onAddToolChip={(chip) => setToolChips((list) => (list.some((c) => c.type === chip.type && c.id === chip.id) ? list : [...list, chip]))}
                onRemoveToolChip={(chip) => setToolChips((list) => list.filter((c) => !(c.type === chip.type && c.id === chip.id)))}
                planMode={planMode}
                onTogglePlan={() => setPlanMode((v) => !v)}
                skills={skills}
                plugins={plugins}
                onResearch={openResearch}
                onLab={openLab}
                onTimer={() => setTimerOpen(true)}
                placeholder="继续追问，或换一种解释…"
                profileLabel={activeProfile?.model || '未配置模型'}
                hint={quotaNotice || 'Enter 发送 · Shift + Enter 换行 · ⌘K 新对话'}
                hintTone={quotaNotice ? 'warn' : undefined}
                strict={strict}
                onToggleStrict={() => { setStrict((v) => { const n = !v; try { localStorage.setItem('coisle.strict', n ? '1' : '0') } catch { /* ignore */ } return n }) }}
              />
            </div>
          </>
        )}

        <AnimatePresence>
          {historyOpen && (
            <motion.div
              className="chat-drawer"
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="chat-drawer-head">
                <span className="ui-row" style={{ fontSize: 12.5, fontWeight: 600 }}><History size={14} /> 对话历史</span>
                <div className="ui-row" style={{ gap: 2 }}>
                  <IconBtn label="新对话" onClick={resetThread}><Plus size={15} /></IconBtn>
                  <IconBtn label="关闭" onClick={() => setHistoryOpen(false)}><X size={15} /></IconBtn>
                </div>
              </div>
              {conversations.length ? (
                <AnimatedList
                  className="chat-drawer-list"
                  style={{ flex: 1, overflowY: 'auto', padding: '4px 8px 12px', gap: 2 }}
                  items={conversations.map((c) => ({
                    id: c.id,
                    content: (
                      <div
                        role="button"
                        tabIndex={0}
                        className={`hist-item${c.id === conversationId ? ' is-on' : ''}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => openConversation(c.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openConversation(c.id) } }}
                      >
                        <span className="hist-item-title">{c.title}</span>
                        <span className="ui-row" style={{ gap: 8 }}>
                          <span className="hist-item-meta">{c.messageCount} 条 · {new Date(c.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}</span>
                          <span className="ui-spacer" />
                          <button
                            type="button"
                            className="ui-icon-btn"
                            style={{ width: 20, height: 20 }}
                            onClick={(e) => removeConversation(c.id, e)}
                            aria-label="删除对话"
                          >
                            <Trash2 size={11} />
                          </button>
                        </span>
                      </div>
                    ),
                  }))}
                />
              ) : (
                <div className="chat-drawer-list">
                  <div className="ui-muted" style={{ padding: '18px 10px' }}>还没有历史对话。发出第一条消息后会自动保存。</div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {!showHome && (
        <aside className="chat-side glass">
          <section className="side-section">
            <div className="ui-section-label">当前对话</div>
            <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.5 }}>{conversationTitle || '未命名'}</div>
            <div className="side-kv"><span>模式</span><span>{modeLabel}</span></div>
            <div className="side-kv"><span>模型</span><span>{activeProfile?.model || '未配置'}</span></div>
            <div className="side-kv"><span>消息</span><span>{messages.length} 条</span></div>
          </section>

          <section className="side-section">
            <div className="ui-section-label">上下文</div>
            {lastMeta?.contextNotes?.length ? (
              <div className="ui-stack" style={{ gap: 6 }}>
                {lastMeta.contextNotes.map((n) => (
                  <button key={n.path} type="button" className="context-note" style={{ textAlign: 'left' }} onClick={() => onNavigate?.('vault', { path: n.path })}>
                    <b>[[{n.title}]]</b><br /><span className="ui-mono">{n.path}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="ui-muted">本轮没有命中相关笔记。你可以在输入框里贴材料，或先写一篇笔记。</div>
            )}
            {lastMeta?.experiencesUsed?.length ? (
              <div className="ui-stack" style={{ gap: 6 }}>
                {lastMeta.experiencesUsed.map((c) => (
                  <div key={c.id} className="context-note">
                    <b>经验卡 · {c.title}</b><br /><span className="ui-mono">{c.reason || '触发信号相近'}</span>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="side-kv"><span>记忆</span><span>{lastMeta ? `${lastMeta.memoryUsed} 条允许引用的记忆` : '—'}</span></div>
          </section>

          <section className="side-section">
            <div className="ui-section-label">证据</div>
            <div className="side-kv"><span>链接</span><span>{lastMeta?.links?.length || 0} 个</span></div>
            <div className="ui-muted">L1 只检查链接是否可达；内容一致性需要你自己或后续的全文核验。未核验不会被标成「已验证」。</div>
          </section>

          <section className="side-section" style={{ marginTop: 'auto' }}>
            <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" style={{ width: '100%' }} onClick={() => onNavigate?.('receipt')}>
              <MessageSquare size={12} /> 本次对话已写入学习回执
            </button>
          </section>
        </aside>
      )}

      <Modal
        open={Boolean(rememberFor)}
        onClose={() => setRememberFor(null)}
        title="记住这条"
        subtitle={cloud ? '记忆保存在你的云端账号下，且允许你随时修改或删除。' : '记忆默认只在本机，且允许你随时修改或删除。'}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setRememberFor(null)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={submitRemember} disabled={!rememberText.trim()}>保存记忆</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">类型</span>
            <select className="ui-select" value={rememberKind} onChange={(e) => setRememberKind(e.target.value)}>
              <option value="Fact">Fact · 事实与状态</option>
              <option value="Lesson">Lesson · 验证过的教训</option>
              <option value="Pattern">Pattern · 反复出现的模式</option>
            </select>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">记忆内容</span>
            <textarea className="ui-textarea" rows={5} value={rememberText} onChange={(e) => setRememberText(e.target.value)} />
            <span className="ui-field-hint">建议写成可验证的一句话，而不是对人格的判断。例如「p 值口径曾混淆，已用探针纠正」。</span>
          </div>
        </div>
      </Modal>

      {showSetup && !canChat && (
        <Modal open onClose={() => setShowSetup(false)} title="先接入一个模型" subtitle={cloud ? '密钥只保存在站点服务端，接口返回时脱敏，不会下发到浏览器。' : '密钥只保存在本机的 config.json，不会上传到 COISLE 服务器。'} width={520}>
          <div className="ui-stack">
            <p className="ui-muted" style={{ fontSize: 13 }}>
              支持 OpenAI 兼容接口、Anthropic、Gemini、DeepSeek、OpenRouter、Ollama 与自定义端点。
              在「设置 → 模型与 API」里选择一个预设，填入 Key 与模型名，点击「测试连接」。
            </p>
            <div className="ui-row">
              <Btn variant="primary" onClick={() => { setShowSetup(false); onNavigate?.('settings') }}>去设置</Btn>
  
            </div>
          </div>
        </Modal>
      )}

      <FocusTimer open={timerOpen} onClose={() => setTimerOpen(false)} />

      {askFx && <div className="ask-morph" aria-hidden="true" />}

      <ResearchPanel
        open={researchOpen}
        onClose={() => { setResearchOpen(false); setResearchQuery('') }}
        initialQuery={researchQuery || input}
        profileId={activeProfile?.id}
        allowSummarize={canChat}
        closeOnAttach
        onAttach={(block) => setInput((prev) => (prev ? `${prev}\n\n${block}` : block))}
        onSaveToVault={saveResearchToVault}
        onCompanionRead={(block, meta) => {
          setResearchOpen(false)
          setResearchQuery('')
          send(`请做我的文献伴读。先建立一张证据表（主张 / 方法 / 数据 / 局限 / 证据等级），再指出这些文献之间的分歧与缺口，最后给我 3 个最值得读的点。不要编造全文结论。\n\n${block}`)
        }}
      />

      <SwipeToast toast={toast} />
    </div>
  )
}