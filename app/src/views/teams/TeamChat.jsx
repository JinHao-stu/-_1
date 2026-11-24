import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, AtSign, Bot, Brain, ChevronDown, Download, FilePlus2, Github, Layers3, Play, Plus, Reply, RotateCcw,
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
import { clearTeamChat, getTeamChat, sendTeamChat, streamTeamChat } from '../../lib/api.js'
import { OutputActions, RunCard, memberTone } from './team-cards.jsx'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'
import '../../components/bits/bits.css'
import '../../styles/plan-teams.css'

function TeamChat({ team, chatSummary, canChat, onBack, onRefresh, onNavigate, runs = [], initialPrompt = '', initialMemberId = '', initialNotice = '' }) {
  const { conversations, teams: teamsData, loadConversation, skills = [] } = useApp()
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
  const leadId = team.leadAgentId || team.members[0]?.id || ''
  const teamSkills = (team.skillIds || []).map((id) => (skills || []).find((skill) => skill.id === id)).filter(Boolean)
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
          <BloubAvatar size={42} state={sending ? 'working' : 'idle'} label={team.name} />
          <div>
            <div className="tc-title">{team.name}</div>
            <div className="ui-mono tc-sub">GROUP CHAT · {historyCount} 条消息 · {team.members.length} 位专家</div>
          </div>
        </div>
        <div className="ui-row tc-top-actions">
          <button type="button" className="tc-context-toggle" onClick={() => setUseMemory((value) => !value)} aria-pressed={useMemory} title="让专家读取你的长期记忆"><Brain size={10} /> 记忆{useMemory ? '·开' : '·关'}</button>
          <button type="button" className="tc-context-toggle" onClick={() => setUseLocalSearch((value) => !value)} aria-pressed={useLocalSearch} title="允许检索你的笔记、闪卡与经验"><Wrench size={10} /> 资料{useLocalSearch ? '·开' : '·关'}</button>
          {teamSkills.length ? <span className="tc-context-toggle" title={teamSkills.map((skill) => skill.name).join('、')}><Github size={10} /> 技能·{teamSkills.length}</span> : null}
          <IconBtn label="清空群聊" onClick={() => setClearOpen(true)} disabled={!messages.length}><RotateCcw size={13} /></IconBtn>
        </div>
      </div>

      <div className="tc-body">
        <aside className="tc-rail">
          <div className="ui-mono tc-rail-title">成员 · 点击插入 @</div>
          {team.members.map((m) => (
            <button key={m.id} type="button" className="tc-member" onClick={() => mention(m.name)} title={m.instructions}>
              <AgentAvatar name={m.name} role={m.role} size={32} status={memberStatus[m.name] ? 'online' : ''} />
              <span className="tc-member-id">
                <b>{m.name}{m.id === leadId ? <span className="tc-lead-badge">主</span> : null}</b>
                <small>{m.role}{memberStatus[m.name] ? ` · ${memberStatus[m.name]}` : ''}</small>
              </span>
              <span className={`tc-status-dot${memberStatus[m.name] ? ' is-active' : ''}`} aria-hidden="true" />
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
                    <AgentAvatar name={m.name} role={m.roleLabel} size={32} />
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

        <aside className="tc-activity" aria-label="团队活动">
          <div className="tc-activity-head">
            <span className="ui-mono">ACTIVITY</span>
            <span className="ui-mono">{teamRuns.length} RUNS</span>
          </div>

          <section className="tc-activity-card">
            <div className="tc-activity-title">协作流程</div>
            <div className="tc-steps">
              <div className="tc-step is-on"><b>1</b><span>主 agent 判断意图</span></div>
              <div className={`tc-step${sending ? ' is-on' : ''}`}><b>2</b><span>专家各自发言</span></div>
              <div className={`tc-step${messages.some((m) => m.kind === 'synthesis') ? ' is-on' : ''}`}><b>3</b><span>合并分歧与结论</span></div>
            </div>
          </section>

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

export default TeamChat
