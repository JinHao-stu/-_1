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

function TeamCard({ team, onRun, onChat, onEdit, onDelete, busy, chatCount, unread = 0 }) {
  const lead = team.members.find((m) => m.id === team.leadAgentId) || team.members[0]
  return (
    <article className="glass team-card">
      <div className="team-card-head">
        <div className="team-avatar"><Bot size={18} /></div>
        <div className="team-card-id">
          <h3 className="team-name">{team.name}</h3>
          <div className="ui-mono team-meta">
            主 agent {lead?.name || '未指定'} · {team.members.length} 位专家 · {team.preset ? '预设团队' : '自建团队'}{chatCount ? ` · ${chatCount} 条群聊` : ''}
          </div>
        </div>
        {unread ? <span className="team-unread ui-mono">{unread > 9 ? '9+' : unread}</span> : null}
        <div className="ui-row team-card-actions">
          <IconBtn label="编辑" onClick={() => onEdit(team)}><Pencil size={13} /></IconBtn>
          <IconBtn label="删除" onClick={() => onDelete(team)}><Trash2 size={13} /></IconBtn>
        </div>
      </div>
      {team.goal ? <p className="ui-muted team-goal">{team.goal}</p> : null}
      <div className="team-members">
        {team.members.map((m) => (
          <span key={m.id} className="team-member-chip" title={m.instructions}>
            <b>{m.name}</b><span>{m.role}</span>
          </span>
        ))}
        {!team.members.length && <span className="ui-muted">还没有成员</span>}
      </div>
      <div className="team-card-foot">
        <Btn size="sm" variant="ghost" onClick={() => onChat(team)} disabled={busy || !team.members.length} icon={<AtSign size={12} />}>
          进入群聊
        </Btn>
        <Btn size="sm" variant="primary" onClick={() => onRun(team)} disabled={busy || !team.members.length} icon={busy ? <Spinner size={12} /> : <Play size={12} />}>
          {busy ? '主 agent 正在组队…' : '拉群协作'}
        </Btn>
      </div>
    </article>
  )
}

export function RunCard({ run, onNavigate }) {
  const [open, setOpen] = useState(false)
  const markdown = [
    `任务：${run.task || ''}`, '', '## 合并结论', '', run.synthesis || '（没有合并结果）', '',
    ...(run.agentOutputs || []).flatMap((output) => [`### ${output.name || '专家'}`, '', output.error || output.output || '（空）', '']),
  ].join('\n')
  return (
    <div className="glass team-run">
      <div className="team-run-head">
        <div>
          <div className="ui-mono team-meta">{run.at?.slice(0, 16).replace('T', ' ')} · {run.teamName}</div>
          <div className="team-run-task">{run.task}</div>
        </div>
        <Tag tone={run.status === 'done' ? 'mastered' : run.status === 'partial' ? 'learning' : 'warn'}>
          {run.status === 'done' ? '完成' : run.status === 'partial' ? '部分完成' : '失败'}
        </Tag>
      </div>
      <div className="team-run-synthesis">
        <Markdown text={run.synthesis || '（没有合并结果）'} />
      </div>
      <OutputActions title={`${run.teamName || '专家团'}：${run.task || '协作结果'}`} markdown={markdown} onNavigate={onNavigate} />
      <button type="button" className="team-run-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />} 成员产出 {run.agentOutputs?.length || 0} 份
      </button>
      {open && (
        <div className="team-agent-outputs">
          {(run.agentOutputs || []).map((o, i) => (
            <div key={i} className="team-agent-output">
              <div className="team-agent-name"><Bot size={12} /> {o.name} <span>{o.role}</span></div>
              {o.error ? <div className="result-line err">{o.error}</div> : <Markdown text={o.output || '（空）'} />}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function memberTone(name) {
  const s = String(name || '')
  let h = 0
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0
  return `mc-${Math.abs(h) % 5}`
}

function OutputActions({ title, markdown, onNavigate, onSaved }) {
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
        <Btn size="sm" variant="ghost" onClick={saveNote} disabled={Boolean(busy)} icon={<FilePlus2 size={12} />}>{busy === 'note' ? '保存中' : '存为笔记'}</Btn>
        <Btn size="sm" variant="ghost" onClick={saveCards} disabled={Boolean(busy)} icon={<Layers3 size={12} />}>{busy === 'cards' ? '生成中' : '生成闪卡'}</Btn>
        <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('canvas', { output: { title, body: markdown } })} icon={<StickyNote size={12} />}>加入画布</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportMarkdown({ title, markdown }))} icon={<Download size={12} />}>MD</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportDoc({ title, markdown }))}>DOCX</Btn>
        <Btn size="sm" variant="ghost" onClick={() => deliver(() => exportPdf({ title, markdown }))}>PDF</Btn>
      </div>
      <SwipeToast toast={toast} />
    </>
  )
}

function TeamChat({ team, chatSummary, canChat, onBack, onRefresh, onNavigate, runs = [], initialPrompt = '', initialMemberId = '', initialNotice = '' }) {
  const { conversations, teams: teamsData, loadConversation } = useApp()
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [input, setInput] = useState(initialPrompt)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(initialNotice)
  const [clearOpen, setClearOpen] = useState(false)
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
  const mentionCatalog = useMemo(() => buildMentionCatalog({ conversations, teamsData }), [conversations, teamsData])
  const mentionMatch = input.match(/(?:^|\s)@([^\s@]{0,20})$/)
  const mentionOptions = mentionMatch
    ? ['everyone', ...team.members.map((member) => member.name)]
      .filter((name) => name.toLowerCase().includes(mentionMatch[1].toLowerCase()))
      .slice(0, 6)
    : []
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
        const data = await getTeamChat(team.id)
        if (alive) {
          setMessages((prev) => mergeMessages(prev, data.chat?.messages || []))
          setError((current) => current.startsWith('未执行：') ? current : '')
        }
      } catch (err) {
        if (alive && initial) setError(err.message || '群聊读取失败')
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
  }, [team.id, sending])

  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, sending])

  const mention = (name) => {
    setReplyMember(team.members.find((member) => member.name === name) || null)
    setInput((prev) => {
      const base = prev.trim() ? `${prev.trim()} ` : ''
      return `${base}@${name} `
    })
    inputRef.current?.focus()
  }

  const replyTo = (member, message = null) => {
    setReplyMember(message ? { ...member, excerpt: String(message.content || '').slice(0, 160), threadId: message.threadId || message.id } : member)
    setInput((prev) => `${prev.trim()}${prev.trim() ? '\n' : ''}@${member.name} `)
    inputRef.current?.focus()
  }

  const completeMention = (name) => {
    setInput((prev) => prev.replace(/@[^\s@]{0,20}$/, `@${name} `))
    setReplyMember(team.members.find((member) => member.name === name) || null)
    inputRef.current?.focus()
  }

  const stop = () => {
    abortRef.current?.abort()
  }

  const send = async () => {
    const text = input.trim()
    if (!text || sendingRef.current) return
    if (!canChat) { showToast('先在设置里配置一个模型，专家团才能群聊', 'warn'); return }
    sendingRef.current = true
    setSending(true)
    setError('')
    try {
      const routing = await prepareMentionRoute(text, mentionCatalog, {
        currentTeamId: team.id,
        conversations,
        loadConversation,
        contextChars: 1200,
      })
      if (!routing.ok) {
        setInput(text)
        setError(`未执行：${routing.issues.join(' ')}`)
        showToast('引用无法确定，消息未发送', 'warn')
        return
      }
      const task = buildMentionTask(routing, 1900)
      const memberId = routing.memberId || replyMember?.id || ''
      setNotice(routing.warnings.join('\n'))
      setInput('')
      setReplyMember(null)
      setMessages((prev) => [...prev, { id: `local_${Date.now()}`, role: 'user', name: '你', content: text, at: new Date().toISOString() }])
      const controller = new AbortController()
      abortRef.current = controller
      try {
        let data
        try {
          const threadPayload = replyMember?.excerpt ? {
            replyTo: { id: replyMember.threadId || '', name: replyMember.name, excerpt: replyMember.excerpt },
            threadId: replyMember.threadId || '',
          } : {}
          data = await streamTeamChat(team.id, { message: task, memberId, useMemory, useLocalSearch, ...threadPayload }, {
            signal: controller.signal,
            onEvent: (event, payload) => {
              if (event === 'status' && payload?.note) setNotice(payload.note)
              if (event === 'message' && payload?.message) {
                setMessages((prev) => prev.some((message) => message.id === payload.message.id) ? prev : [...prev, payload.message])
              }
            },
          })
        } catch (streamErr) {
          if (streamErr?.name === 'AbortError' || streamErr?.code !== 'STREAM_UNSUPPORTED') throw streamErr
          const threadPayload = replyMember?.excerpt ? {
            replyTo: { id: replyMember.threadId || '', name: replyMember.name, excerpt: replyMember.excerpt },
            threadId: replyMember.threadId || '',
          } : {}
          data = await sendTeamChat(team.id, { message: task, memberId, useMemory, useLocalSearch, ...threadPayload }, { signal: controller.signal })
        }
        setMessages(data.chat?.messages || [])
        const failed = (data.messages || []).filter((m) => m.role === 'system')
        if (failed.length) showToast(failed[0].content, 'warn')
        onRefresh?.()
      } catch (err) {
        if (err?.name === 'AbortError') {
          setInput(text)
          showToast('已停止本轮发言 · 已保留当前内容', 'info')
        } else {
          throw err
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null
      }
    } catch (err) {
      setInput(text)
      setError(err.message || '群聊失败')
      showToast(err.message || '群聊失败', 'warn')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const clear = async () => {
    try {
      await clearTeamChat(team.id)
      setMessages([])
      setClearOpen(false)
      onRefresh?.()
      showToast('群聊记录已清空', 'success')
    } catch (err) {
      showToast(err.message || '清空失败', 'warn')
    }
  }

  const speakers = team.members.slice(0, 2)
  const historyCount = chatSummary?.count || messages.length
  const teamRuns = runs.filter((r) => r.teamId === team.id)
  const chatMarkdown = messages.map((message) => `### ${message.name || (message.role === 'user' ? '你' : '系统')}\n\n${message.content || ''}`).join('\n\n')
  const lastRun = teamRuns[0]
  const leadName = (team.members.find((m) => m.id === team.leadAgentId) || team.members[0] || {}).name || '未指定'
  const insertPrompt = (text) => {
    setInput(text)
    inputRef.current?.focus()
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
          <div className="team-avatar"><Bot size={16} /></div>
          <div>
            <div className="tc-title">{team.name}</div>
            <div className="ui-mono tc-sub">GROUP CHAT · {historyCount} 条消息 · {team.members.length} 位专家</div>
          </div>
        </div>
        <div className="ui-row tc-top-actions">
          <button type="button" className="tc-context-toggle" onClick={() => setUseMemory((value) => !value)} aria-pressed={useMemory} title="让专家读取你的长期记忆"><Brain size={10} /> 记忆{useMemory ? '·开' : '·关'}</button>
          <button type="button" className="tc-context-toggle" onClick={() => setUseLocalSearch((value) => !value)} aria-pressed={useLocalSearch} title="允许检索你的笔记、闪卡与经验"><Wrench size={10} /> 资料{useLocalSearch ? '·开' : '·关'}</button>
          <IconBtn label="清空群聊" onClick={() => setClearOpen(true)} disabled={!messages.length}><RotateCcw size={13} /></IconBtn>
        </div>
      </div>

      <div className="tc-body">
        <aside className="tc-rail">
          <div className="ui-mono tc-rail-title">成员 · 点击插入 @</div>
          {team.members.map((m) => (
            <button key={m.id} type="button" className="tc-member" onClick={() => mention(m.name)} title={m.instructions}>
              <span className={`tc-avatar ${memberTone(m.name)}`}>{m.name.slice(0, 1)}</span>
              <span className="tc-member-id">
                <b>{m.name}</b>
                <small>{m.role}{memberStatus[m.name] ? ` · ${memberStatus[m.name]}` : ''}</small>
              </span>
            </button>
          ))}
        </aside>

        <div className="tc-main">
          {messages.length > 0 && <OutputActions title={`${team.name}群聊记录`} markdown={chatMarkdown} onNavigate={onNavigate} />}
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
                    <span className={`tc-avatar ${memberTone(m.name)}`}>{m.name.slice(0, 1)}</span>
                    <div className="tc-msg-main">
                      <div className="tc-who"><b>{m.name}</b><span>{m.roleLabel || '专家'}</span><button type="button" onClick={() => replyTo(team.members.find((member) => member.name === m.name) || { name: m.name }, m)} title={`回复 ${m.name}`}><Reply size={11} /> 回复</button></div>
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
            ) : (
              <div className="tc-empty">
                <div className="tc-empty-glyph"><AtSign size={20} /></div>
                <div className="tc-empty-title">群聊已就绪</div>
                <div className="ui-muted">直接提问，团队会依次发言；用「@名字」或「@专家/团队ID/成员ID」点名，用「@对话/对话ID」引用历史。也支持 @everyone。</div>
              </div>
            )}
            {sending && (
              <div className="tc-typing">
                <span className="tc-avatar tc-avatar-typing"><Sparkles size={11} /></span>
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
            <div className="tc-team-prompts">
              <button type="button" onClick={() => insertPrompt('请精读下面的材料，让每位专家独立给出结论，再交叉验证分歧：')}>精读 · 交叉验证</button>
              <button type="button" onClick={() => insertPrompt('请找出这些观点之间的矛盾，并指出哪一方证据更弱：')}>找矛盾</button>
              <button type="button" onClick={() => insertPrompt('把刚才的结论整理成 5 张问答闪卡，只保留可验证的部分。')}>生成复习卡</button>
            </div>
          </details>

          <ElectricBorder speed={4} className="tc-ecomposer" style={{ borderRadius: 18 }}>
          <form className="tc-composer" onSubmit={(e) => { e.preventDefault(); send() }}>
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
            <div className="tc-input-row">
              <textarea
                ref={inputRef}
                className="tc-input"
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
                }}
                placeholder="问问团队；Enter 发送，Shift+Enter 换行。支持 @名字、@everyone、@专家/团队ID/成员ID、@对话/对话ID。"
              />
              <Btn type="submit" variant="primary" size="sm" disabled={sending || !input.trim()} icon={sending ? <Spinner size={12} /> : <Send size={12} />}>
                {sending ? '发言中' : '发送'}
              </Btn>
              {sending ? (
                <Btn type="button" variant="ghost" size="sm" onClick={stop} icon={<Square size={11} />}>停止</Btn>
              ) : null}
            </div>
          </form>
          </ElectricBorder>
        </div>
      </div>

      <Modal open={clearOpen} onClose={() => setClearOpen(false)} title="清空这个团队的群聊？" subtitle="只清空聊天记录，团队定义与协作记录不受影响。" footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setClearOpen(false)}>取消</Btn>
          <Btn size="sm" variant="danger" onClick={clear}><RotateCcw size={12} /> 清空</Btn>
        </>
      )}>
        <div className="ui-muted">{messages.length} 条消息将被移除。</div>
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}

export default function TeamsView({ payload, onConsumePayload, onNavigate }) {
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

      <div className="plan-tabs">
        <button type="button" className={`plan-tab${tab === 'teams' ? ' is-on' : ''}`} onClick={() => setTab('teams')}><Bot size={13} /> 团队</button>
        <button type="button" className={`plan-tab${tab === 'runs' ? ' is-on' : ''}`} onClick={() => setTab('runs')}><Clock3 size={13} /> 协作记录</button>
      </div>

      {tab === 'teams' && (
        <>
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