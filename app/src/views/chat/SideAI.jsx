import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowUpRight, Copy, GripVertical, MessageSquarePlus, PanelRightClose, RotateCcw, Sparkles, Tags, Trash2, X } from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import { streamChatWithReasoning } from '../../components/chat/chat-stream.js'
import { readReasoningEffort } from '../../components/ai/chat-prefs.js'
import {
  PromptBox, ThinkingSphere, TagInput, LoadingSuccess, NotificationStack, GhostSuggestion,
} from '../../components/motion-kit/index.js'
import { buildSideAiMessages } from '../../lib/side-ai-messages.js'
import './side-ai.css'

const STORE = 'coisle.chat.sideThreads.v1'
const uid = (prefix = 'side') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

function readThreads() {
  const clean = (raw) => ({
    activeId: raw?.activeId,
    threads: (Array.isArray(raw?.threads) ? raw.threads : []).map((thread) => ({
      ...thread,
      tags: Array.isArray(thread.tags) ? thread.tags.slice(0, 8) : [],
      messages: (Array.isArray(thread.messages) ? thread.messages : [])
        .filter((message) => !(message?.streaming && !message?.content))
        .map((message) => ({ ...message, streaming: false })),
    })),
  })
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || 'null')
    if (raw && Array.isArray(raw.threads) && raw.threads.length) {
      const next = clean(raw)
      if (!next.threads.some((thread) => thread.id === next.activeId)) next.activeId = next.threads[0].id
      return next
    }
  } catch { /* ignore */ }
  const first = { id: uid(), title: '侧栏 AI', createdAt: new Date().toISOString(), tags: [], messages: [] }
  return { activeId: first.id, threads: [first] }
}

function titleOf(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  return clean.length > 18 ? `${clean.slice(0, 18)}…` : clean || '新对话'
}

/**
 * ChatView 右侧独立 AI 对话抽屉。
 * 不写入主对话 messages / conversations；线程、标签与草稿只存 localStorage。
 * 组件落点：PromptBox / ThinkingSphere / TagInput / LoadingSuccess /
 * NotificationStack / GhostSuggestion（R14 组件在真实交互中）。
 */
export default function SideAI({
  open = false,
  onClose,
  activeProfile,
  canChat = true,
  offline = false,
  notes = [],
  cards = [],
  seedText = '',
  onSeedConsumed,
  onInsertQuote,
}) {
  const reduce = useReducedMotion()
  const [store, setStore] = useState(readThreads)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [reasoning, setReasoning] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('idle')
  const [ghost, setGhost] = useState('')
  const [notices, setNotices] = useState([])
  const [tagDraft, setTagDraft] = useState('')
  const [showTags, setShowTags] = useState(false)
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem('coisle.sideAI.width'))
    return Number.isFinite(saved) && saved >= 320 ? Math.min(760, saved) : 380
  })
  const resizeRef = useRef(null)
  const abortRef = useRef(null)
  const runSeqRef = useRef(0)
  const bodyRef = useRef(null)
  const inputRef = useRef(null)
  const reasoningRef = useRef('')
  const active = store.threads.find((t) => t.id === store.activeId) || store.threads[0]

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => inputRef.current?.focus?.(), 200)
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open || !seedText) return
    setInput((current) => (String(current || '').trim() ? `${current}\n\n${seedText}` : seedText))
    setGhost('')
    onSeedConsumed?.()
    const timer = setTimeout(() => inputRef.current?.focus?.(), 120)
    return () => clearTimeout(timer)
  }, [seedText, open, onSeedConsumed])

  useEffect(() => {
    // 流式期间每个 token 都写 localStorage 会卡主线程；去抖 500ms，卸载时立即落一次。
    const timer = setTimeout(() => {
      try { localStorage.setItem(STORE, JSON.stringify(store)) } catch { /* ignore */ }
    }, 500)
    return () => clearTimeout(timer)
  }, [store])

  useEffect(() => () => {
    runSeqRef.current += 1
    abortRef.current?.abort()
  }, [])

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [active?.messages, busy])

  const patchThread = useCallback((id, patch) => {
    setStore((prev) => ({
      ...prev,
      threads: prev.threads.map((thread) => (thread.id === id ? { ...thread, ...patch } : thread)),
    }))
  }, [])

  const pushNotice = useCallback((title, body) => {
    setNotices((prev) => [{ id: uid('notice'), title, body }, ...prev].slice(0, 3))
  }, [])

  const newThread = () => {
    runSeqRef.current += 1
    abortRef.current?.abort()
    setBusy(false)
    const thread = { id: uid(), title: '侧栏 AI', createdAt: new Date().toISOString(), tags: [], messages: [] }
    setStore((prev) => ({ activeId: thread.id, threads: [thread, ...prev.threads].slice(0, 12) }))
    setInput('')
    setGhost('')
  }

  const deleteThread = (id) => {
    runSeqRef.current += 1
    abortRef.current?.abort()
    setBusy(false)
    setStore((prev) => {
      const left = prev.threads.filter((thread) => thread.id !== id)
      if (!left.length) {
        const fresh = { id: uid(), title: '侧栏 AI', createdAt: new Date().toISOString(), tags: [], messages: [] }
        return { activeId: fresh.id, threads: [fresh] }
      }
      return { activeId: prev.activeId === id ? left[0].id : prev.activeId, threads: left }
    })
    setInput('')
    setGhost('')
  }

  const bridgeToMain = () => {
    const digest = (active?.messages || [])
      .filter((message) => message.content && !message.streaming)
      .slice(-8)
      .map((message) => `${message.role === 'user' ? '我' : '侧栏 AI'}：${String(message.content).replace(/\s+/g, ' ').slice(0, 400)}`)
      .join('\n')
    if (!digest) { pushNotice('这个侧栏还没有内容', '先问一句再带进主对话。'); return }
    onInsertQuote?.({ text: `侧栏对话「${active?.title || '侧栏 AI'}」：\n${digest}`, source: `侧栏 AI · ${active?.title || '未命名'}`, role: 'conversation' })
  }

  const clearThread = () => {
    if (!active) return
    runSeqRef.current += 1
    abortRef.current?.abort()
    setBusy(false)
    patchThread(active.id, { messages: [], title: '侧栏 AI' })
    setGhost('')
  }

  const contextTags = Array.isArray(active?.tags) ? active.tags : []
  const contextLine = useMemo(() => {
    const pickedNotes = notes.filter((note) => contextTags.includes(note.title) || contextTags.includes(note.path))
    const pickedCards = cards.filter((card) => contextTags.includes(card.front) || contextTags.includes(card.topic))
    return [
      pickedNotes.length ? `已选笔记：${pickedNotes.slice(0, 6).map((n) => `${n.title}（${n.path}）`).join('；')}` : '',
      pickedCards.length ? `已选闪卡：${pickedCards.slice(0, 6).map((c) => c.front).join('；')}` : '',
    ].filter(Boolean).join('\n')
  }, [notes, cards, contextTags])

  const send = async (text) => {
    const question = String(text || input || '').trim()
    if (!question || busy) return
    if (!canChat) { setError('还没有接入模型，请先在设置里配置 API。'); return }
    setError('')
    setInput('')
    setGhost('')
    const userMessage = { id: uid('m'), role: 'user', content: question, createdAt: new Date().toISOString() }
    const threadId = active.id
    const prior = [...(active.messages || []), userMessage]
    const assistantId = uid('m')
    const placeholder = { id: assistantId, role: 'assistant', content: '', reasoning: '', createdAt: new Date().toISOString(), streaming: true }
    patchThread(threadId, { messages: [...prior, placeholder], title: active.messages?.length ? active.title : titleOf(question) })
    setBusy(true)
    setReasoning('')
    reasoningRef.current = ''
    const controller = new AbortController()
    abortRef.current = controller
    const runId = runSeqRef.current + 1
    runSeqRef.current = runId
    let acc = ''
    try {
      const system = [
        '你是 COISLE 的右侧独立助手，只服务这一条侧栏对话，不写入主对话历史。',
        '用中文 Markdown 回答；默认详细，不为了简短省掉关键步骤。',
        '讲解按自然顺序：先具体问题/现象 → 先猜笨办法 → 卡点 → 引入工具/定义 → 解决 → 换场景验证；不要先抛定义。',
        '讲题必须列出已知/未知/目标，逐步推导，每一步写「做什么/为什么/得到什么」，不跳代数、不写「显然/易得」，最后代数字验算。',
        '涉及笔记/闪卡时明确标注来源。',
        contextLine ? `可引用的用户上下文：\n${contextLine}` : '',
      ].filter(Boolean).join('\n\n')
      await streamChatWithReasoning({
        messages: buildSideAiMessages(prior),
        system,
        profileId: activeProfile?.id,
        reasoningEffort: readReasoningEffort(),
        maxTokens: 3200,
      }, {
        onDelta: (delta) => {
          if (runSeqRef.current !== runId) return
          acc += delta
          patchThread(threadId, {
            messages: [...prior, { ...placeholder, content: acc }],
          })
        },
        onReasoning: (delta) => {
          if (runSeqRef.current !== runId) return
          reasoningRef.current += delta
          setReasoning((prev) => prev + delta)
        },
        onRetry: () => pushNotice('模型重试', '上游空响应，正在自动重试一次。'),
        onReset: () => { acc = ''; reasoningRef.current = ''; setReasoning('') },
        signal: controller.signal,
      })
      if (runSeqRef.current === runId) patchThread(threadId, { messages: [...prior, { id: assistantId, role: 'assistant', content: acc, reasoning: reasoningRef.current, createdAt: new Date().toISOString() }] })
      setGhost('继续追问：把上面的结论用一个反例检验一下')
      pushNotice('侧栏回答完成', '已保存在本机侧栏线程中。')
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (runSeqRef.current === runId) patchThread(threadId, { messages: [...prior, { id: assistantId, role: 'assistant', content: acc || '（已停止）', stopped: true, createdAt: new Date().toISOString() }] })
      } else {
        const message = err?.message || '请求失败'
        setError(message)
        patchThread(threadId, { messages: prior })
        pushNotice('侧栏请求失败', message)
      }
    } finally {
      setBusy(false)
      abortRef.current = null
      setReasoning('')
    }
  }

  const acceptGhost = () => {
    if (!ghost) return
    setInput((prev) => `${prev || ''}${prev ? ' ' : ''}${ghost}`)
    setGhost('')
    inputRef.current?.focus?.()
  }

  const copyLast = async () => {
    const last = [...(active?.messages || [])].reverse().find((m) => m.role === 'assistant' && m.content)
    if (!last) return
    try {
      await navigator.clipboard.writeText(last.content)
      setCopied('done')
      setTimeout(() => setCopied('idle'), 1600)
    } catch {
      setCopied('idle')
      setError('浏览器不允许访问剪贴板')
    }
  }

  const startResize = (event) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    const onMove = (moveEvent) => {
      const next = Math.max(320, Math.min(760, startWidth + (startX - moveEvent.clientX)))
      setWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setWidth((current) => {
        try { localStorage.setItem('coisle.sideAI.width', String(current)) } catch { /* ignore */ }
        return current
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.aside
          className="side-ai glass"
          style={{ '--side-ai-width': `${width}px` }}
          initial={reduce ? false : { x: 40, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 40, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 280, damping: 28 }}
          aria-label="右侧 AI 对话"
        >
          <span className="side-ai-resize" role="separator" aria-label="拖动调整侧栏宽度" onPointerDown={startResize}><GripVertical size={12} /></span>
          <header className="side-ai-head">
            <span className="side-ai-title"><Sparkles size={13} /> 侧栏 AI</span>
            <div className="side-ai-head-actions">
              <button type="button" onClick={copyLast} title="复制上一条回答" aria-label="复制上一条回答"><Copy size={13} /></button>
              <button type="button" onClick={bridgeToMain} title="把本线程带进主对话（成为引用）" aria-label="带进主对话"><ArrowUpRight size={13} /></button>
              <button type="button" onClick={() => active && deleteThread(active.id)} title="删除当前侧栏对话" aria-label="删除当前侧栏对话"><Trash2 size={13} /></button>
              <button type="button" onClick={newThread} title="新侧栏对话" aria-label="新侧栏对话"><MessageSquarePlus size={14} /></button>
              <button type="button" onClick={clearThread} title="清空当前侧栏" aria-label="清空当前侧栏"><RotateCcw size={13} /></button>
              <button type="button" onClick={onClose} title="关闭" aria-label="关闭侧栏 AI"><PanelRightClose size={15} /></button>
            </div>
          </header>
          <div className="side-ai-threadbar">
            {store.threads.slice(0, 8).map((thread) => (
              <span key={thread.id} className={`side-ai-thread-wrap${thread.id === active?.id ? ' is-on' : ''}`}>
                <button
                  type="button"
                  className={`side-ai-thread${thread.id === active?.id ? ' is-on' : ''}`}
                  onClick={() => { setStore((prev) => ({ ...prev, activeId: thread.id })); setGhost('') }}
                  title={thread.title}
                >
                  {thread.title || '侧栏 AI'}
                </button>
                <button
                  type="button"
                  className="side-ai-thread-del"
                  onClick={() => deleteThread(thread.id)}
                  title="删除这条侧栏对话"
                  aria-label={`删除${thread.title || '侧栏对话'}`}
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>

          <div className="side-ai-body" ref={bodyRef}>
            {!active?.messages?.length ? (
              <div className="side-ai-empty">
                <ThinkingSphere size={72} active label="Standby" doneLabel="Ready." />
                <b>独立于主对话的随手问</b>
                <span>不打断主线，也不会写进主对话历史。加上笔记或闪卡标签即可让回答引用。</span>
              </div>
            ) : active.messages.map((message) => (
              <div key={message.id} className={`side-ai-msg is-${message.role}`}>
                <div className="side-ai-msg-role">{message.role === 'user' ? '我' : '侧栏 AI'}{message.stopped ? ' · 已停止' : ''}</div>
                {message.role === 'assistant' ? (
                  message.streaming ? (
                    <div className="side-ai-thinking">
                      <ThinkingSphere size={34} active label="Thinking" />
                      <span>{message.content ? '正在整理…' : '正在思考…'}</span>
                    </div>
                  ) : <Markdown text={message.content} />
                ) : <p>{message.content}</p>}
                {message.role === 'assistant' && message.content && !message.streaming ? (
                  <button type="button" className="side-ai-insert" onClick={() => onInsertQuote?.({ text: message.content, source: '侧栏 AI', role: 'assistant' })}>
                    <ArrowUpRight size={11} /> 引用到主对话
                  </button>
                ) : null}
              </div>
            ))}
            {busy && reasoning ? (
              <details className="side-ai-reasoning">
                <summary>思考链路 · {reasoning.length} 字</summary>
                <pre>{reasoning}</pre>
              </details>
            ) : null}
            {error ? <div className="side-ai-error">{error}</div> : null}
          </div>

          <footer className="side-ai-foot">
            <div className="side-ai-context-row">
              <button type="button" className={`side-ai-context-btn${showTags || contextTags.length ? ' is-on' : ''}`} onClick={() => setShowTags((value) => !value)}>
                <Tags size={11} /> 引用{contextTags.length ? ` · ${contextTags.length}` : ''}
              </button>
              <span className="side-ai-hint">{offline ? '离线 · 仅本机' : activeProfile?.model || '未配置模型'}</span>
            </div>
            {showTags ? (
              <TagInput
                value={contextTags}
                onChange={(next) => patchThread(active.id, { tags: next })}
                placeholder="加笔记 / 闪卡标签"
                suggestions={[...notes.slice(0, 20).map((n) => n.title), ...cards.slice(0, 20).map((c) => c.front)]}
                max={5}
              />
            ) : null}
            <PromptBox
              value={input}
              onChange={(next) => { setInput(next); if (ghost) setGhost('') }}
              onSend={send}
              onStop={() => abortRef.current?.abort()}
              busy={busy}
              status=""
              statusTone="idle"
              placeholder="问侧栏 AI，不打断主线…"
              autoFocus={open}
            />
          </footer>
          <NotificationStack items={notices} onDismiss={(id) => setNotices((prev) => prev.filter((n) => n.id !== id))} />
        </motion.aside>
      ) : null}
    </AnimatePresence>
  )
}

export { readThreads }