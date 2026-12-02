/**
 * 知栖阅览室：点开笔记 / 课程格子后，这一格在网格里展开。
 * 外壳与三页结构移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）的 Room.tsx / Notebook，
 * 内容换成 COISLE：
 * - 进度：字数 / 闪卡 / 最近修改 + 可打勾的目录、目标日期与阅读节奏；
 * - 卡片：摘录 / 想法 / 错题，可追问答、标记掌握、直接连同标题与摘录送进全局对话；
 * - 灵感：自己写下的一条想法，也能带着标题与正文直接送进对话。
 */
import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../../lib/app-context.jsx'
import { useSession } from '../../lib/session-context.jsx'
import { streamChatWithReasoning } from '../../components/chat/chat-stream.js'
import { readReasoningEffort } from '../../components/ai/chat-prefs.js'
import { getOwnerScope } from '../../lib/owner-scope.js'
import { pullReading, pushRoomChat, roomChatMessages } from '../../lib/reading.js'
import { dueLabel } from '../../lib/srs.js'
import { countWords } from './model.js'
import { iconOf } from './icons.js'
import { Moon, percentText } from './Moon.jsx'
import EpubReader from './EpubReader.jsx'
import { getPalaceFile, parsePalaceFileRef, putPalaceFile } from './files.js'
import {
  CARD_TYPE_LABEL, CARD_TYPES, addCard, addInspiration, cardPrompt, deleteCard,
  deleteInspiration, inspirationPrompt, itemOf, markUpTo, paceOf, patchProgress,
  progressOf, readingPrompt, resetProgress, setSectionDone, updateCard,
  updateInspiration,
} from './content.js'

const ROOM_TABS = [
  ['progress', '进度'],
  ['cards', '卡片'],
  ['inspirations', '灵感'],
]

/** 画面顶上的三个舷窗标签；有数量时在标签下显示一个很小的数字。 */
export function RoomTabs({ tab, onTab, counts = {}, style }) {
  return (
    <nav className="mp-tabs" role="tablist" aria-label="知栖阅览室" style={style} onPointerDown={e => e.stopPropagation()}>
      {ROOM_TABS.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
          <span className="mp-porthole" aria-hidden="true" /><span>{label}{counts[id] ? ` ${counts[id]}` : ''}</span>
        </button>
      ))}
    </nav>
  )
}

function dateText(value) {
  const raw = Number(value) || 0
  if (!raw) return '—'
  const ms = raw < 1e12 ? raw * 1000 : raw
  try {
    return new Date(ms).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
  } catch { return '—' }
}

function shortDate(value) {
  const raw = String(value || '')
  if (/^\d{4}-\d{2}-\d{2}/u.test(raw)) return raw.slice(5, 10).replace('-', '.')
  return raw
}

function courseMeta(course) {
  if (!course) return []
  const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  return [
    ['时间', `${weekdays[(Number(course.weekday) || 1) - 1]} ${course.start || '—'}–${course.end || '—'}`],
    course.location ? ['地点', course.location] : null,
    course.teacher ? ['教师', course.teacher] : null,
    course.weeks ? ['周次', course.weeks] : null,
  ].filter(Boolean)
}

const TYPE_CHOICES = CARD_TYPES.map((id) => [id, CARD_TYPE_LABEL[id]])

function safeJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(raw) } catch { /* slice */ }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)) } catch { /* ignore */ }
  }
  return null
}

function CardImage({ imageId, className = '' }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!imageId) { setUrl(''); return undefined }
    let alive = true
    let objectUrl = ''
    getPalaceFile(imageId).then((record) => {
      if (!alive || !record?.blob) return
      objectUrl = URL.createObjectURL(record.blob)
      setUrl(objectUrl)
    }).catch(() => undefined)
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [imageId])
  if (!url) return null
  return <img className={`mp-card-image ${className}`} src={url} alt="错题截图" loading="lazy" />
}

function CardComposer({ onAdd }) {
  const [type, setType] = useState('thought')
  const [quote, setQuote] = useState('')
  const [note, setNote] = useState('')
  const [answer, setAnswer] = useState('')
  const [image, setImage] = useState(null)
  const [pasting, setPasting] = useState(false)

  const ready = quote.trim() || note.trim() || answer.trim() || image

  const submit = () => {
    if (!ready) return
    onAdd({ type, quote, note, answer, imageId: image?.id || '' })
    setQuote('')
    setNote('')
    setAnswer('')
    setImage(null)
  }

  const pasteImage = async (event) => {
    const files = [...(event.clipboardData?.files || [])].filter((file) => String(file.type || '').startsWith('image/'))
    if (!files.length) return
    event.preventDefault()
    setPasting(true)
    try {
      const record = await putPalaceFile(files[0], { name: files[0].name || '错题截图.png', type: 'image' })
      setImage(record)
    } catch { /* 存图失败仍可只记文字 */ } finally {
      setPasting(false)
    }
  }

  return (
    <div className="mp-compose" onPaste={pasteImage}>
      <div className="mp-compose-types" role="group" aria-label="卡片类型">
        {TYPE_CHOICES.map(([id, label]) => (
          <button key={id} type="button" className={type === id ? 'is-on' : ''} onClick={() => setType(id)}>{label}</button>
        ))}
      </div>
      {type !== 'thought' && (
        <textarea className="mp-textarea" rows={3} value={quote} onChange={(e) => setQuote(e.target.value)}
          placeholder={type === 'excerpt' ? '把书里 / 笔记里打动你的原话贴在这里…' : '错题的题干…'} />
      )}
      {type === 'mistake' ? (
        <div className="mp-compose-shot">
          {image ? <CardImage imageId={image.id} /> : <span>{pasting ? '正在保存截图…' : '错题截图可以直接粘贴到这里（⌘/Ctrl + V）'}</span>}
          {image ? <button type="button" className="mp-text-btn mp-danger" onClick={() => setImage(null)}>移除截图</button> : null}
        </div>
      ) : null}
      <textarea className="mp-textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)}
        placeholder={type === 'excerpt' ? '为什么记下它？（可留空）' : type === 'mistake' ? '错因 / 我的思路（可留空）' : '写下一个想法…'} />
      {type === 'mistake' && (
        <textarea className="mp-textarea" rows={2} value={answer} onChange={(e) => setAnswer(e.target.value)}
          placeholder="参考答案（可留空，之后再看）" />
      )}
      <div className="mp-room-actions">
        <button type="button" className="mp-text-btn mp-primary" onClick={submit} disabled={!ready}>存成卡片</button>
        <span className="mp-room-note">卡片会和这篇笔记一起留在本机。</span>
      </div>
    </div>
  )
}

function downloadShareCard(cell, card) {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1350
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#f7f1e6'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = 'rgba(90, 70, 45, .28)'
    ctx.lineWidth = 2
    ctx.strokeRect(54, 54, canvas.width - 108, canvas.height - 108)
    ctx.fillStyle = '#8a7a63'
    ctx.font = '24px "PingFang SC", system-ui, sans-serif'
    ctx.fillText('COISLE · 知栖', 96, 130)
    ctx.fillStyle = '#2c2822'
    ctx.font = '600 48px "Songti SC", "Noto Serif SC", serif'
    const title = String(cell.title || '摘录')
    ctx.fillText(title.length > 20 ? `${title.slice(0, 20)}…` : title, 96, 220)
    const quote = String(card.quote || card.note || '').slice(0, 420)
    ctx.font = '38px "Songti SC", "Noto Serif SC", serif'
    const maxWidth = canvas.width - 192
    const chars = [...quote]
    let line = ''
    let y = 340
    for (const char of chars) {
      const next = line + char
      if (ctx.measureText(next).width > maxWidth || char === '\n') {
        ctx.fillText(line, 96, y)
        line = char === '\n' ? '' : char
        y += 64
        if (y > 1030) break
      } else line = next
    }
    if (line && y <= 1030) ctx.fillText(line, 96, y)
    if (card.note && card.note !== quote) {
      ctx.fillStyle = '#6f6252'
      ctx.font = '25px "PingFang SC", system-ui, sans-serif'
      const note = String(card.note).slice(0, 120)
      ctx.fillText(note.length > 34 ? `${note.slice(0, 34)}…` : note, 96, 1110)
    }
    ctx.fillStyle = '#9a8a72'
    ctx.font = '22px "PingFang SC", system-ui, sans-serif'
    ctx.fillText(new Date().toLocaleDateString('zh-CN'), 96, 1240)
    ctx.textAlign = 'right'
    ctx.fillText('摘录 · 只在这台机器生成', canvas.width - 96, 1240)
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `知栖-${String(cell.title || '摘录').slice(0, 30)}.png`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    }, 'image/png')
  } catch { /* canvas unavailable */ }
}

function LocalCard({ cell, card, onSend, onUpdate, onDelete, onShare }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({ quote: card.quote, note: card.note, answer: card.answer })
  const [showAnswer, setShowAnswer] = useState(false)
  const label = CARD_TYPE_LABEL[card.type] || '卡片'

  useEffect(() => {
    setDraft({ quote: card.quote, note: card.note, answer: card.answer })
    setEditing(false)
  }, [card.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    onUpdate({ quote: draft.quote, note: draft.note, answer: draft.answer })
    setEditing(false)
  }

  return (
    <article className={`mp-card-item mp-card-${card.type} ${card.status === 'mastered' ? 'is-mastered' : ''}`}>
      <div className="mp-card-head">
        <span className="mp-card-kind">{label}{card.type === 'mistake' && card.status === 'mastered' ? ' · 已掌握' : ''}</span>
        <span className="mp-card-date">{shortDate(card.createdAt)}</span>
      </div>
      {editing ? (
        <div className="mp-compose">
          {card.type !== 'thought' && <textarea className="mp-textarea" rows={2} value={draft.quote} onChange={(e) => setDraft({ ...draft, quote: e.target.value })} aria-label="卡片原文" />}
          <textarea className="mp-textarea" rows={2} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} aria-label="卡片想法" />
          {card.type === 'mistake' && <textarea className="mp-textarea" rows={2} value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })} aria-label="参考答案" />}
          <div className="mp-room-actions">
            <button type="button" className="mp-text-btn mp-primary" onClick={save}>保存</button>
            <button type="button" className="mp-text-btn" onClick={() => setEditing(false)}>取消</button>
          </div>
        </div>
      ) : (
        <>
          <CardImage imageId={card.imageId} />
          {card.quote ? <blockquote className="mp-card-quote">{card.quote}</blockquote> : null}
          {card.note ? <p>{card.note}</p> : null}
          {card.answer ? (showAnswer
            ? <p className="mp-card-answer">{card.answer}</p>
            : <button type="button" className="mp-text-btn mp-answer-toggle" onClick={() => setShowAnswer(true)}>看答案</button>) : null}
        </>
      )}
      <div className="mp-card-actions">
        <button type="button" className="mp-text-btn mp-primary" onClick={() => onSend(cardPrompt(cell, card))}>送进对话</button>
        <button type="button" className="mp-text-btn" onClick={onShare}>分享卡</button>
        {card.type === 'mistake' && (
          <button type="button" className="mp-text-btn" onClick={() => onUpdate({ status: card.status === 'mastered' ? 'todo' : 'mastered' })}>
            {card.status === 'mastered' ? '放回待重做' : '已掌握'}
          </button>
        )}
        {!editing && <button type="button" className="mp-text-btn" onClick={() => setEditing(true)}>编辑</button>}
        <span className="mp-spacer" />
        <button type="button" className="mp-text-btn mp-danger" onClick={onDelete}>删除</button>
      </div>
    </article>
  )
}

function InspirationView({ cell, inspiration, onSend, onUpdate, onDelete }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({ title: inspiration.title, body: inspiration.body })

  useEffect(() => {
    setDraft({ title: inspiration.title, body: inspiration.body })
    setEditing(false)
  }, [inspiration.id]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <article className="mp-inspiration">
      {editing ? (
        <>
          <input className="mp-input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="灵感标题" />
          <textarea className="mp-textarea" rows={4} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} aria-label="灵感正文" />
          <div className="mp-room-actions">
            <button type="button" className="mp-text-btn mp-primary" onClick={() => { onUpdate(draft); setEditing(false) }}>保存</button>
            <button type="button" className="mp-text-btn" onClick={() => setEditing(false)}>取消</button>
          </div>
        </>
      ) : (
        <>
          <header className="mp-inspiration-head">
            <h3>{inspiration.title}</h3>
            <span className="mp-card-date">{shortDate(inspiration.createdAt)}</span>
          </header>
          {inspiration.body ? <p className="mp-inspiration-body">{inspiration.body}</p> : null}
        </>
      )}
      <div className="mp-card-actions">
        <button type="button" className="mp-text-btn mp-primary" onClick={() => onSend(inspirationPrompt(cell, inspiration))}>送进对话</button>
        {!editing && <button type="button" className="mp-text-btn" onClick={() => setEditing(true)}>编辑</button>}
        <span className="mp-spacer" />
        <button type="button" className="mp-text-btn mp-danger" onClick={onDelete}>删除</button>
      </div>
    </article>
  )
}

export function Room({ cell, summary, note, cards = [], course, tab, onClose, onAsk, onNavigate, onMoveOut, content, outline, onContent, peers = [], onAiLinks }) {
  const { loadNoteContent, activeProfile, canChat, memory = [], addMemory } = useApp()
  const { artifact: addSessionArtifact } = useSession()
  const [contentText, setContentText] = useState(() => String(note?.content || note?.body || ''))
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [composerOpen, setComposerOpen] = useState(false)
  const [cardFilter, setCardFilter] = useState('all')
  const [mistakeSeed, setMistakeSeed] = useState(0)
  const [inspTitle, setInspTitle] = useState('')
  const [inspBody, setInspBody] = useState('')
  const [roomChat, setRoomChat] = useState([])
  const ownerScope = getOwnerScope()
  const [roomBusy, setRoomBusy] = useState(false)
  const roomLoadedRef = React.useRef('')
  const [roomError, setRoomError] = useState('')
  const [fileRef, setFileRef] = useState(null)
  const [fileRecord, setFileRecord] = useState(null)
  const [fileError, setFileError] = useState('')
  const [readerOpen, setReaderOpen] = useState(false)
  const [pdfUrl, setPdfUrl] = useState('')
  const [linkBusy, setLinkBusy] = useState(false)
  const [foundLinks, setFoundLinks] = useState([])
  const [linkError, setLinkError] = useState('')
  const [savedLinks, setSavedLinks] = useState([])
  const [remembered, setRemembered] = useState({})

  const item = useMemo(() => itemOf(content, cell.id), [content, cell.id])
  const reading = useMemo(() => progressOf(outline, item.progress), [outline, item.progress])
  const pace = useMemo(() => paceOf(outline, item.progress), [outline, item.progress])

  useEffect(() => {
    const next = String(note?.content || note?.body || '')
    if (next) setContentText(next)
  }, [cell.id, note?.content, note?.body])

  useEffect(() => {
    try {
      const raw = roomChatMessages(cell.id)
      setRoomChat(Array.isArray(raw) ? raw.slice(-30) : [])
    } catch { setRoomChat([]) }
    roomLoadedRef.current = cell.id
    setRoomError('')
    setQuestion('')
  }, [cell.id])

  useEffect(() => {
    if (roomLoadedRef.current !== cell.id) return
    try { localStorage.setItem(`coisle.palace.roomChat.v1.${ownerScope}.${cell.id}`, JSON.stringify(roomChat.slice(-30))) } catch { /* ignore */ }
    pushRoomChat(cell.id, roomChat.slice(-30))
  }, [cell.id, roomChat])

  useEffect(() => {
    const ref = parsePalaceFileRef(note?.content || note?.body || contentText)
    setFileRef(ref)
    setFileError('')
    setReaderOpen(false)
    setFileRecord(null)
    setPdfUrl((current) => {
      if (current) URL.revokeObjectURL(current)
      return ''
    })
  }, [cell.id, note?.content, note?.body]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl)
  }, [pdfUrl])

  const openFile = async () => {
    if (!fileRef) return
    setFileError('')
    try {
      const record = await getPalaceFile(fileRef.id)
      if (!record) {
        setFileError('这个文件不在这台机器上（可能换过浏览器或清过站点数据）。请重新用「放进一格」导入同一个文件。')
        return
      }
      if (fileRef.type === 'pdf') {
        setPdfUrl((current) => {
          if (current) URL.revokeObjectURL(current)
          return URL.createObjectURL(record.blob)
        })
        return
      }
      setFileRecord(record)
      setReaderOpen(true)
    } catch (err) {
      setFileError(String(err?.message || '打不开这个本地文件').slice(0, 240))
    }
  }

  // 大库按需拉正文：先显示骨架，拉到字数再更新
  useEffect(() => {
    if (!note || note.content || note.body) return undefined
    let alive = true
    setLoading(true)
    loadNoteContent?.(cell.path).catch(() => undefined).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [cell.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const words = contentText ? countWords(contentText) : (summary?.words ?? null)
  const meta = courseMeta(course)
  const isCourse = cell.kind === 'course'
  const hasCards = (summary?.total ?? 0) > 0

  const ask = (q) => {
    const title = cell.title
    const excerpt = String(contentText || '').slice(0, 3200)
    const topic = q?.trim() || (isCourse ? '这门课最值得我花时间的地方是什么？' : '这个想法与我读过的书，有什么联系？')
    const prompt = isCourse
      ? `请和我一起想我的课程「${title}」。\n\n我的问题：${topic}\n\n课程信息：${meta.map(([k, v]) => `${k} ${v}`).join(' · ')}`
      : `请和我一起想《${title}》这篇笔记。\n\n我的问题：${topic}\n\n笔记摘录：\n${excerpt || '（笔记正文还没加载，请先根据标题和目录判断。）'}`
    if (typeof onAsk === 'function') onAsk(prompt)
    else onNavigate?.('chat', { prompt })
  }

  const send = (prompt) => {
    if (!prompt) return
    if (typeof onAsk === 'function') onAsk(prompt)
    else onNavigate?.('chat', { prompt })
  }

  const localCards = item.cards
  const mistakeCards = localCards.filter((card) => card.type === 'mistake' && card.status !== 'mastered')
  const randomMistakes = useMemo(() => {
    const pool = [...mistakeCards]
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[pool[i], pool[j]] = [pool[j], pool[i]]
    }
    return pool.slice(0, 5)
    // mistakeSeed 用来重新抽题；cards 变化时也重新抽。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mistakeSeed, localCards.length])
  const shownCards = cardFilter === 'random'
    ? randomMistakes
    : [...localCards].reverse().filter((card) => cardFilter === 'all' || card.type === cardFilter)
  const typesPresent = CARD_TYPES.filter((type) => localCards.some((card) => card.type === type))
  const shownInspirations = [...item.inspirations].reverse()

  const sendRoomChat = async () => {
    const value = question.trim()
    if (!value || roomBusy) return
    if (!canChat) { setRoomError('还没有接入模型；先在设置里配置 API，再和这一格聊。'); return }
    setRoomError('')
    setQuestion('')
    const userMessage = { id: `rc_${Date.now().toString(36)}`, role: 'user', content: value, at: Date.now() }
    const assistantId = `rc_a_${Date.now().toString(36)}`
    const prior = [...roomChat, userMessage]
    setRoomChat([...prior, { id: assistantId, role: 'assistant', content: '', streaming: true, at: Date.now() }])
    setRoomBusy(true)
    let acc = ''
    try {
      const context = [
        `你正在知栖阅览室里和用户一起看《${cell.title}》。`,
        isCourse ? `课程信息：${meta.map(([k, v]) => `${k} ${v}`).join(' · ')}` : `笔记路径：${cell.path || '未提供'}`,
        `当前阅读进度：${reading.done}/${reading.total} 节${pace.overdue ? '，已过目标日期' : ''}。`,
        `本地卡片 ${item.cards.length} 张，灵感 ${item.inspirations.length} 条。`,
        (() => {
          const usable = memory.filter((entry) => entry?.quotable !== false && entry?.text).slice(0, 6)
          return usable.length ? `用户允许引用的记忆（只用于调整讲法，不要当人格标签）：\n${usable.map((entry) => `- [${entry.kind || 'Fact'}] ${entry.text}`).join('\n')}` : ''
        })(),
        contentText ? `正文摘录：\n${String(contentText).slice(0, 5000)}` : '正文尚未加载；不知道就说不知道，不要编造。',
        '只围绕这一格回答；先接住用户的问题，再给一个具体、可验证的解释。不要提“模式/工具”，不要编造原文。',
      ].join('\n\n')
      const history = prior.filter((m) => m.content).slice(-10).map((m) => ({ role: m.role, content: m.content }))
      await streamChatWithReasoning({
        messages: history,
        system: context,
        profileId: activeProfile?.id,
        reasoningEffort: readReasoningEffort(),
        maxTokens: 1800,
      }, {
        onDelta: (delta) => {
          acc += delta
          setRoomChat((current) => current.map((m) => (m.id === assistantId ? { ...m, content: acc } : m)))
        },
      })
      setRoomChat((current) => current.map((m) => (m.id === assistantId ? { ...m, content: acc, streaming: false } : m)))
    } catch (err) {
      setRoomChat((current) => current.filter((m) => m.id !== assistantId))
      setRoomError(String(err?.message || '这一格暂时没有回答').slice(0, 240))
    } finally {
      setRoomBusy(false)
    }
  }

  const findLinks = async () => {
    if (linkBusy) return
    if (!canChat) { setLinkError('还没有接入模型；先在设置里配置 API，再让知栖找联系。'); return }
    if (!peers.length) { setLinkError('宫殿里还没有别的格子可以连。'); return }
    setLinkBusy(true)
    setLinkError('')
    setFoundLinks([])
    try {
      const peerLines = peers.slice(0, 60).map((peer) => `${peer.id}\t${peer.kind}\t${peer.title}\t${peer.subtitle || ''}`).join('\n')
      const body = String(contentText || '').slice(0, 2600)
      const quotes = item.cards.slice(-6).map((card) => card.quote || card.note).filter(Boolean).join('\n')
      const data = await getJson({
        system: [
          '你在帮用户发现记忆宫殿里两格之间的真实联系。只输出 JSON，不要代码块：',
          '{"links":[{"to":"候选格子的 id","why":"一句具体联系，必须引用两边的概念，不要空话"}],"none":"如果确实没有值得连的，写一句为什么"}',
          '规则：只能从候选 id 里选；最多 3 条；没有真实联系就返回空数组；不要因为“都是学习”就连。',
        ].join('\n'),
        messages: [{
          role: 'user',
          content: `当前格：${cell.title}\n类型：${cell.kind}\n正文摘录：${body || '（无正文）'}\n卡片：${quotes || '（无）'}\n\n候选格子（id\t类型\t标题\t副标题）：\n${peerLines}`,
        }],
        profileId: activeProfile?.id,
        temperature: 0.3,
        maxTokens: 900,
        task: 'json',
      })
      const parsed = safeJson(data?.text || data?.message || data)
      if (!parsed) throw new Error('模型没有返回可解析的联系')
      const allowed = new Set(peers.map((peer) => peer.id))
      const links = (Array.isArray(parsed.links) ? parsed.links : [])
        .slice(0, 3)
        .map((link) => ({ to: String(link?.to || ''), why: String(link?.why || '').trim().slice(0, 220) }))
        .filter((link) => allowed.has(link.to) && link.why)
      setFoundLinks(links)
      if (!links.length) setLinkError(parsed.none ? String(parsed.none).slice(0, 160) : '这一格暂时没有值得连过去的真实联系。')
      else onAiLinks?.(links)
    } catch (err) {
      setLinkError(String(err?.message || '找联系失败').slice(0, 220))
    } finally {
      setLinkBusy(false)
    }
  }

  const rememberMessage = async (message) => {
    const value = String(message?.content || '').trim()
    if (!value || remembered[message.id]) return
    try {
      await addMemory?.({
        text: `在《${cell.title}》这一格，用户和知栖聊到：${value.slice(0, 520)}`,
        kind: 'Episode',
        source: `知栖 · ${cell.title}`,
        confidence: 0.7,
        quotable: true,
      })
      setRemembered((current) => ({ ...current, [message.id]: true }))
    } catch (err) {
      setRoomError(String(err?.message || '写入记忆失败').slice(0, 200))
    }
  }

  const saveChatAsInspiration = (message) => {
    const text = String(message?.content || '').trim()
    if (!text) return
    const at = new Date().toISOString().slice(0, 10)
    onContent?.((current) => addInspiration(current, cell.id, {
      title: `和知栖聊：${cell.title} · ${at}`,
      body: `${text}\n\n—— 来自这一格的对话，${at}`,
    }).content)
  }

  const addCardTo = (draft) => {
    onContent?.((current) => addCard(current, cell.id, draft).content)
    addSessionArtifact({ kind: 'palace', id: `palace:${cell.id}:card:${Date.now()}`, title: `卡片 · ${cell.title}`, view: 'palace', payload: { cellId: cell.id } })
  }
  const updateCardIn = (cardId, patch) => onContent?.((current) => updateCard(current, cell.id, cardId, patch))
  const deleteCardIn = (cardId) => onContent?.((current) => deleteCard(current, cell.id, cardId))
  const addInspirationTo = () => {
    if (!inspTitle.trim() && !inspBody.trim()) return
    onContent?.((current) => addInspiration(current, cell.id, { title: inspTitle, body: inspBody }).content)
    addSessionArtifact({ kind: 'palace', id: `palace:${cell.id}:insp:${Date.now()}`, title: `灵感 · ${inspTitle || cell.title}`, view: 'palace', payload: { cellId: cell.id } })
    setInspTitle('')
    setInspBody('')
  }
  const updateInspirationIn = (id, patch) => onContent?.((current) => updateInspiration(current, cell.id, id, patch))
  const deleteInspirationIn = (id) => onContent?.((current) => deleteInspiration(current, cell.id, id))
  const setDone = (sectionId, done) => onContent?.((current) => setSectionDone(current, cell.id, sectionId, done))
  const markTo = (sectionId) => onContent?.((current) => markUpTo(current, cell.id, outline, sectionId))
  const setProgress = (patch) => onContent?.((current) => patchProgress(current, cell.id, patch))
  const resetReading = () => onContent?.((current) => resetProgress(current, cell.id))

  return (
    <div className="mp-room-panel" onPointerDown={e => e.stopPropagation()}>
      <div className="mp-room-heading">
        <div className="mp-room-heading-text">
          <span className="mp-eyebrow">{isCourse ? 'COURSE' : outline?.chapters?.length ? 'READING ROOM' : 'NOTEBOOK'}</span>
          <span className="mp-room-sub">{cell.subtitle || ''}</span>
          <h2 className="mp-room-title">{cell.title}</h2>
          {fileRef ? (
            <button type="button" className="mp-room-file-btn" onClick={openFile}>
              {fileRef.type === 'pdf' ? '打开 PDF 原文' : '读 EPUB 原文'}
            </button>
          ) : null}
        </div>
        <div className="mp-room-moon">
          <Moon icon={iconOf(cell)} percent={summary?.percent} label={cell.title} />
        </div>
      </div>

      <div className="mp-room-body">
        {tab === 'progress' && (
          <div className="mp-room-page">
            <div className="mp-journey">
              <div className="mp-journey-main">
                <span className="mp-eyebrow">THE JOURNEY</span>
                <p className="mp-pct">{reading.finished ? '已读完' : reading.percent !== undefined ? percentText(reading.percent) : '尚未记录进度'}</p>
                <small>{reading.total > 0
                  ? (reading.finished ? '每一页，都是走过的一小段路。' : `${reading.done} / ${reading.total} 节已读${reading.current ? ` · 接下来：${reading.current.title}` : ''}`)
                  : (isCourse ? '课程格子来自伴学计划。' : '这篇笔记还没有可识别的目录。')}</small>
              </div>
              {!isCourse && (
                <label className="mp-target">
                  目标完成日期
                  <input type="date" value={item.progress.targetDate} aria-label="目标完成日期"
                    onChange={(e) => setProgress({ targetDate: e.target.value })} />
                  {pace && (
                    <small className={pace.overdue ? 'mp-danger' : ''}>
                      {reading.finished ? '已经学完' : pace.remaining === 0 ? '已经学完' : pace.overdue
                        ? `已过目标日期，还剩 ${pace.remaining} 节`
                        : `还剩 ${pace.daysLeft} 天 · 每天约 ${pace.perDay} 节`}
                    </small>
                  )}
                </label>
              )}
            </div>

            <div className="mp-stat-grid">
              <div className="mp-stat">
                <span>笔记字数</span>
                <b>{loading && words == null ? '读取中…' : (words == null ? '—' : words.toLocaleString('zh-CN'))}</b>
              </div>
              <div className="mp-stat">
                <span>闪卡</span>
                <b>{summary?.total ?? 0} 张</b>
              </div>
              <div className="mp-stat">
                <span>最近修改</span>
                <b>{dateText(summary?.mtime)}</b>
              </div>
              <div className="mp-stat">
                <span>复习进度</span>
                <b>{hasCards ? (summary?.percent === undefined ? '未开始' : percentText(summary.percent)) : '未开始'}</b>
              </div>
            </div>

            {outline?.chapters?.length > 0 && (
              <div className="mp-outline">
                <div className="mp-outline-head">
                  <span>目录</span>
                  <span className="mp-room-note">{outline.source === 'auto' ? '按段落自动切分' : outline.source === 'course' ? '来自课程' : '来自 Markdown 标题'}</span>
                </div>
                {outline.chapters.map((chapter) => (
                  <section key={chapter.id} className="mp-outline-chapter">
                    <h4>{chapter.title}<small>{chapter.sections.filter((s) => item.progress.done[s.id]).length}/{chapter.sections.length}</small></h4>
                    {chapter.sections.map((section) => {
                      const done = Boolean(item.progress.done[section.id])
                      return (
                        <div key={section.id} className={`mp-outline-row ${done ? 'is-done' : ''} ${reading.current?.id === section.id ? 'is-current' : ''}`}>
                          <input type="checkbox" checked={done} onChange={() => setDone(section.id, !done)} aria-label={`标记 ${section.title}`} />
                          <button type="button" className="mp-outline-title" onClick={() => setDone(section.id, !done)}>{section.title}</button>
                          <button type="button" className="mp-outline-upto" title="学到这里：这一节及之前都标记为已读" onClick={() => markTo(section.id)} aria-label={`学到这里：${section.title}`}>↓</button>
                        </div>
                      )
                    })}
                  </section>
                ))}
                <div className="mp-outline-foot">
                  <span>{reading.done} / {reading.total} 节已读</span>
                  <span className="mp-spacer" />
                  {reading.done > 0 && <button type="button" className="mp-text-btn" onClick={resetReading}>重置进度</button>}
                  <button type="button" className="mp-text-btn" onClick={() => setProgress({ finishedAt: reading.finished ? '' : new Date().toISOString().slice(0, 10) })}>
                    {reading.finished ? '重新标为在读 ↺' : '标记读完 ○'}
                  </button>
                </div>
              </div>
            )}

            {hasCards ? (
              <p className="mp-room-note">
                已复习 {summary.reviewed}/{summary.total} 张 · 累计 {summary.reps} 次 · 今天到期 {summary.due} 张
                {summary.mature ? ` · ${summary.mature} 张已进入长期记忆` : ''}。
              </p>
            ) : (
              <p className="mp-room-note">这篇笔记还没有闪卡。去闪卡页生成一组，格子右上角的进度环就会亮起来。</p>
            )}
            <div className="mp-room-actions">
              {fileRef ? (
                <button type="button" className="mp-text-btn mp-primary" onClick={openFile}>
                  {fileRef.type === 'pdf' ? '打开 PDF 原文' : '读 EPUB 原文'}
                </button>
              ) : (
                <button type="button" className="mp-text-btn mp-primary" onClick={() => send(readingPrompt(cell, outline, item.progress))}>带着进度和 AI 一起读</button>
              )}
              <button type="button" className="mp-text-btn" onClick={() => onNavigate?.('vault', { path: cell.path })}>打开笔记</button>
              {fileRef ? <button type="button" className="mp-text-btn" onClick={() => send(readingPrompt(cell, outline, item.progress))}>带着进度问 AI</button> : null}
              {!isCourse && <button type="button" className="mp-text-btn" onClick={() => onNavigate?.('cards', { generateFor: cell.path })}>去闪卡页</button>}
            </div>
            {fileRef ? <p className="mp-room-note">原文只在这台机器上；划词翻译、存成摘录、问 AI 都不会把整本书上传。</p> : null}
            {fileError ? <p className="mp-inline-error">{fileError}</p> : null}
          </div>
        )}

        {tab === 'cards' && (
          <div className="mp-room-page">
            <div className="mp-room-actions">
              <button type="button" className={`mp-text-btn ${composerOpen ? '' : 'mp-primary'}`} onClick={() => setComposerOpen((open) => !open)}>{composerOpen ? '收起' : '记一张卡片'}</button>
              <span className="mp-room-note">摘录书里的原话、写一句想法，或记一道错题。</span>
            </div>
            {composerOpen && <CardComposer onAdd={addCardTo} />}

            {localCards.length > 0 && (
              <div className="mp-chips">
                <button type="button" className={cardFilter === 'all' ? 'is-on' : ''} onClick={() => setCardFilter('all')}>全部 {localCards.length}</button>
                {typesPresent.map((type) => (
                  <button key={type} type="button" className={cardFilter === type ? 'is-on' : ''} onClick={() => setCardFilter(type)}>{CARD_TYPE_LABEL[type]}</button>
                ))}
                {mistakeCards.length > 1 && (
                  <button type="button" className={cardFilter === 'random' ? 'is-on' : ''} onClick={() => { setMistakeSeed((value) => value + 1); setCardFilter('random') }}>随机抽 {Math.min(5, mistakeCards.length)} 道错题</button>
                )}
              </div>
            )}

            {localCards.length === 0 && composerOpen ? (
              <p className="mp-room-note">卡片会留在这篇笔记的房间里，点「送进对话」时会把标题和摘录一起带过去。</p>
            ) : null}

            {localCards.length > 0 && shownCards.length === 0 ? (
              <div className="mp-room-empty"><p>这个筛选下还没有卡片。</p></div>
            ) : null}

            <div className="mp-card-list">
              {shownCards.map((card) => (
                <LocalCard
                  key={card.id}
                  cell={cell}
                  card={card}
                  onSend={send}
                  onUpdate={(patch) => updateCardIn(card.id, patch)}
                  onDelete={() => deleteCardIn(card.id)}
                  onShare={() => downloadShareCard(cell, card)}
                />
              ))}
            </div>

            {cards.length > 0 && (
              <>
                <div className="mp-outline-head"><span>关联闪卡</span><span className="mp-room-note">来自闪卡页的复习卡</span></div>
                <div className="mp-card-list">
                  {cards.map((card) => (
                    <article key={card.id} className="mp-card-item mp-card-srs">
                      <b>{card.front}</b>
                      <p>{card.back}</p>
                      <div className="mp-card-meta">
                        <span>{dueLabel(card)}</span>
                        <span>{card.srs?.reps || 0} 次复习</span>
                        {Array.isArray(card.tags) && card.tags.slice(0, 2).map(tag => <span key={tag} className="mp-chip">{tag}</span>)}
                      </div>
                      <div className="mp-card-actions">
                        <button type="button" className="mp-text-btn" onClick={() => send(cardPrompt(cell, { type: 'thought', quote: `${card.front}\n${card.back}`, note: '' }))}>送进对话</button>
                      </div>
                    </article>
                  ))}
                </div>
                <div className="mp-room-actions">
                  <button type="button" className="mp-text-btn mp-primary" onClick={() => onNavigate?.('cards')}>去闪卡页复习</button>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'inspirations' && (
          <div className="mp-room-page">
            <div className="mp-inspiration-compose">
              <input className="mp-input" value={inspTitle} onChange={(e) => setInspTitle(e.target.value)} placeholder="给这条灵感起个名字" aria-label="灵感标题" />
              <textarea className="mp-textarea" rows={3} value={inspBody} onChange={(e) => setInspBody(e.target.value)} placeholder="这段文字，让我想起……" aria-label="灵感正文" />
              <div className="mp-room-actions">
                <button type="button" className="mp-text-btn mp-primary" onClick={addInspirationTo} disabled={!inspTitle.trim() && !inspBody.trim()}>存成灵感</button>
                <span className="mp-room-note">灵感可以先写下来，需要时再带着标题和正文送进对话。</span>
              </div>
            </div>

            <div className="mp-inspiration-list">
              {shownInspirations.map((inspiration) => (
                <InspirationView
                  key={inspiration.id}
                  cell={cell}
                  inspiration={inspiration}
                  onSend={send}
                  onUpdate={(patch) => updateInspirationIn(inspiration.id, patch)}
                  onDelete={() => deleteInspirationIn(inspiration.id)}
                />
              ))}
              {shownInspirations.length === 0 ? (
                <div className="mp-room-empty">
                  <p>还没有灵感。写下一条，或先和 AI 聊聊这本书。</p>
                </div>
              ) : null}
            </div>

            <div className="mp-room-links">
              <div className="mp-room-chat-head">
                <span className="mp-field-label">和别的格子有什么联系</span>
                <span className="mp-room-note">AI 只从现有格子里找真实关系；找到后会连成电弧。</span>
              </div>
              <div className="mp-room-actions">
                <button type="button" className="mp-text-btn mp-primary" onClick={findLinks} disabled={linkBusy || !peers.length}>
                  {linkBusy ? '正在读两边的内容…' : '让知栖找联系'}
                </button>
                {foundLinks.map((link) => {
                  const peer = peers.find((entry) => entry.id === link.to)
                  return (
                    <button key={link.to} type="button" className="mp-text-btn" onClick={() => send(`《${cell.title}》和《${peer?.title || '另一格'}》的联系：${link.why}\n\n请判断这个联系是否成立，并给我一个能验证它的例子。`)}>
                      ↔ {peer?.title || '另一格'}
                    </button>
                  )
                })}
              </div>
              {foundLinks.length ? (
                <ul className="mp-room-link-list">
                  {foundLinks.map((link) => {
                    const peer = peers.find((entry) => entry.id === link.to)
                    const saved = savedLinks.includes(link.to)
                    return (
                      <li key={link.to}>
                        <b>{peer?.title || '另一格'}</b>
                        <span>{link.why}</span>
                        <button
                          type="button"
                          className="mp-text-btn"
                          disabled={saved}
                          onClick={() => {
                            addCardTo({
                              type: 'thought',
                              title: `联系 · ${peer?.title || '另一格'}`,
                              body: `《${cell.title}》 ↔ 《${peer?.title || '另一格'}》：${link.why}`,
                            })
                            setSavedLinks((prev) => [...prev, link.to])
                          }}
                        >
                          {saved ? '已存成卡片' : '存成联系卡'}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
              {linkError ? <p className="mp-inline-error">{linkError}</p> : null}
            </div>

            <div className="mp-room-chat">
              <div className="mp-room-chat-head">
                <span className="mp-field-label">在这一格和 AI 聊</span>
                <span className="mp-room-note">带着这一格的正文、进度、卡片与灵感；回答不会混进其他格子。</span>
              </div>
              {roomChat.length ? (
                <div className="mp-room-chat-list">
                  {roomChat.map((message) => (
                    <div key={message.id} className={`mp-room-chat-msg is-${message.role}`}>
                      <span className="mp-room-chat-role">{message.role === 'user' ? '我' : '知栖'}</span>
                      <p>{message.content || (message.streaming ? '…' : '')}</p>
                      {message.role === 'assistant' && message.content && !message.streaming ? (
                        <div className="mp-room-chat-actions">
                          <button type="button" className="mp-text-btn" onClick={() => saveChatAsInspiration(message)}>存成灵感</button>
                          <button type="button" className="mp-text-btn" onClick={() => rememberMessage(message)} disabled={remembered[message.id]}>
                            {remembered[message.id] ? '已记住' : '记住这段'}
                          </button>
                          <button type="button" className="mp-text-btn" onClick={() => ask(message.content)}>送进主对话</button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mp-room-note">还没有这一格的对话。问一个具体问题，比如「这一段到底在说什么？」。</p>
              )}
              {roomError ? <p className="mp-inline-error">{roomError}</p> : null}
              <label className="mp-field-label" htmlFor="mp-question">此刻的问题</label>
              <textarea id="mp-question" className="mp-textarea" value={question} onChange={(e) => setQuestion(e.target.value)}
                placeholder={isCourse ? '这门课和我正在做的事，有什么联系？' : '这段文字，让我想起……'} rows={3} />
              <div className="mp-room-actions">
                <button type="button" className="mp-text-btn mp-primary" onClick={sendRoomChat} disabled={roomBusy || !question.trim()}>
                  {roomBusy ? '知栖在想…' : '就在这一格问'}
                </button>
                <button type="button" className="mp-text-btn" onClick={() => ask(question)}>改用主对话</button>
                <button type="button" className="mp-text-btn" onClick={() => setRoomChat([])} disabled={roomBusy || !roomChat.length}>清空这一格对话</button>
              </div>
              <p className="mp-room-note">对话只保存在这一格（本机）；「存成灵感」会把回答写成这一格的灵感。</p>
            </div>
          </div>
        )}
      </div>

      <div className="mp-room-footer">
        <button type="button" className="mp-text-btn" onClick={onClose}>← 回到宫殿</button>
        <span className="mp-spacer" />
        {cell.parentId !== null && <button type="button" className="mp-text-btn" onClick={onMoveOut}>移出分组</button>}
        {!isCourse && <button type="button" className="mp-text-btn" onClick={() => ask('')}>和这本书聊</button>}
      </div>

      <EpubReader
        open={readerOpen}
        cell={cell}
        record={fileRecord}
        onClose={() => setReaderOpen(false)}
        onAsk={send}
        onExcerpt={(draft) => addCardTo({ type: 'excerpt', quote: draft.quote, note: draft.note })}
      />

      {pdfUrl ? createPortal((
        <div className="mp-pdf-reader" role="dialog" aria-modal="true" aria-label={`${cell.title} PDF 原文`}>
          <header>
            <div><b>{cell.title}</b><span>PDF · 只在这台机器</span></div>
            <button type="button" className="mp-text-btn" onClick={() => setPdfUrl('')}>关闭原文 ×</button>
          </header>
          <iframe title={`${cell.title} PDF 原文`} src={pdfUrl} />
        </div>
      ), document.body) : null}
    </div>
  )
}