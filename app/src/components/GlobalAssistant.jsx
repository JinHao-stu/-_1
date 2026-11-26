import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, CornerDownLeft, GraduationCap, Layers, ListTodo, Loader2, X } from 'lucide-react'
import Markdown from '../lib/markdown.jsx'
import { api, getJson, runTeamApi } from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'
import { buildMentionCatalog, buildMentionTask, prepareMentionRoute } from '../lib/mentions.js'
import { COMMAND_HELP, matchIntent, parseAction, runIntentKey } from '../lib/intents.js'
import StatusMark from './StatusMark.jsx'
import LiquidOrb from './bits/anim/LiquidOrb.jsx'
import { buildPersona, loadProfileSettings, personaPrompt } from './personalization.js'
import { RunCard } from '../views/teams/TeamsView.jsx'
import './assistant.css'

const SHORTCUTS = [
  { label: '记个待办：读一篇论文', text: '记个待办：读一篇论文' },
  { label: '开始复习', text: '开始复习' },
  { label: '打开伴学计划', text: '打开伴学计划' },
  { label: '今天还有什么没做？', text: '根据我的课程、作业和待办，告诉我今天还剩什么没做，按优先级列出来。' },
  { label: '搜索笔记：梯度', text: '搜索笔记：梯度' },
  { label: '去知识社区看看', text: '打开知识社区' },
  { label: '诊断全站学习闭环', text: '检查我的笔记、闪卡、计划和回执，指出学习闭环里最薄弱的环节和下一步。' },
  { label: '打开思维导图', text: '打开思维导图' },
  { label: '让专家团检查学习计划', text: '让合适的专家团检查我的学习计划，指出证据不足和下一步行动' },
]

const PAGE_LABEL = {
  chat: '对话', palace: '知栖', vault: '笔记与图谱', canvas: '画布', mindmap: '思维导图', workflows: '工作流', cards: '闪卡', plan: '伴学计划', teams: '专家团',
  commons: '经验库', community: '知识社区', receipt: '学习回执', settings: '设置', profile: '个人主页',
}

export default function GlobalAssistant({ view, onNavigate, openSignal = 0 }) {
  const { plan, cards, vault, canChat, conversations, teams: teamsData, loadConversation, refreshTeams } = useApp()
  const [open, setOpen] = useState(false)
  const [aura, setAura] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [thread, setThread] = useState([])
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

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 80)
  }, [open])

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [thread, busy])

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

  const dismiss = () => { setOpen(false); setAura(false) }

  const send = async (raw) => {
    const text = String(raw ?? input).trim()
    if (!text || busyRef.current) return
    setInput('')
    if (!text.includes('@') && /通知|提醒/.test(text) && /打开|看|查/.test(text) && text.length <= 14) {
      window.dispatchEvent(new Event('coisle:bell'))
      setOpen(false)
      return
    }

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
          onNavigate?.(intent.target, intent.payload)
          setThread((prev) => [...prev, { role: 'assistant', text: `> 已执行：${intent.label}` }])
          setOpen(false)
          return
        }
      }
      // 链接 / 视频：交给伴学计划的导入器（服务端统一代理抓取，前端不直连第三方）
      const urls = text.match(/https?:\/\/[^\s<>"'）)]+/g) || []
      if (urls.length && /导入|视频|链接|资料|课|学|读|论文|看/.test(text)) {
        onNavigate?.('plan', { importLink: urls[0], autoImport: true })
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

      if (routing.kind === 'member-chat') {
        const prompt = buildMentionTask(routing, 1900)
        onNavigate?.('teams', {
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

      const livePersona = buildPersona(loadProfileSettings())
      const baseSystem = `你是 COISLE 的全局控制助理，能解释页面、也能直接操作应用。基于用户提供的真实数据回答，不编造课程、作业或文献。用中文 Markdown，最多 180 字。\n${COMMAND_HELP}\n执行操作时只选一行 ACTION，参数写清楚；不需要操作时不要输出 ACTION。`
      const task = buildMentionTask(routing, 6000)
      let replyText
      let teamRun = null
      let serverAction = null
      try {
        const data = await api('/api/agent', {
          method: 'POST',
          body: {
            system: baseSystem,
            persona: personaPrompt(livePersona),
            context,
            message: task,
            temperature: 0.4,
            maxTokens: 700,
            allowTools: true,
          },
        })
        teamRun = data?.run || null
        serverAction = data?.action || null
        replyText = serverAction?.type === 'run_team'
          ? data?.rest || `已交给「${teamRun?.teamName || '专家团'}」完成协作。`
          : data?.text
      } catch (err) {
        if (err?.code !== 'OFFLINE' && err?.status !== 404) throw err
        const data = await getJson({
          system: `${baseSystem}\n${personaPrompt(livePersona)}`,
          messages: [{ role: 'user', content: `${context}\n\n用户：${task}` }],
          temperature: 0.4,
          maxTokens: 700,
        })
        replyText = data?.text
      }
      let reply = String(replyText || '').trim() || '模型返回了空内容。'
      const action = serverAction?.type === 'run_team' ? null : parseAction(reply)
      if (action) {
        const done = runIntentKey(action.key, action.arg)
        if (done) {
          onNavigate?.(done.target, done.payload)
          reply = `${action.rest ? `${action.rest}\n\n` : ''}> 已执行：${done.label}`
        } else {
          reply = action.rest || '这个操作暂时不可用，可以换一种说法。'
        }
      }
      if (routing.warnings.length) reply = `> 提示：${routing.warnings.join(' ')}\n\n${reply}`
      setThread((prev) => [...prev, { role: 'assistant', text: reply, run: teamRun }])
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

  return (
    <>
      {aura && <div className="assistant-aura" aria-hidden="true" />}
      {open && <button type="button" className="assistant-scrim" onClick={dismiss} aria-label="关闭全局 AI" />}

      {open && (
        <div className="assistant-panel glass is-siri" role="dialog" aria-label="COISLE 全局 AI">
            <div className="assistant-glow" aria-hidden="true"><i /><i /><i /></div>
            <div className="assistant-head">
              <LiquidOrb size={46} hue={0.12} className="assistant-orb" />
              <div className="assistant-head-copy">
                <div className="ui-mono assistant-kicker">COISLE INTELLIGENCE · ⌘J</div>
                <div className="assistant-title">我在，想做什么？<span className="assistant-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span></div>
                <div className="assistant-persona" title={persona.teachingStyle}>
                  <StatusMark icon={profile.statusIcon} size={12} />
                  <span>{profile.status || '还没有设置状态'}</span>
                  <em>{persona.iconLabel}模式</em>
                </div>
              </div>
              <span className="ui-mono assistant-page">{PAGE_LABEL[view] || view}</span>
              <button type="button" className="assistant-close" onClick={dismiss} aria-label="关闭"><X size={14} /></button>
            </div>

            <div className="assistant-body" ref={bodyRef}>
              {thread.length === 0 && (
                <div className="assistant-intro">
                  <div className="assistant-glance">
                    {glance.map((g) => (
                      <button key={g.id} type="button" className="assistant-glance-cell" onClick={() => { onNavigate?.(g.target); dismiss() }}>
                        <g.icon size={13} />
                        <b>{g.value}</b>
                        <small>{g.label}</small>
                      </button>
                    ))}
                  </div>
                  <p>我盯着你的课程、作业、待办和复习队列，也能直接替你操作：新建笔记、记待办、开始复习、打开页面。我还读得到你的简介与状态，会据此调整讲解的详略与节奏。</p>
                  <div className="assistant-chips">
                    {SHORTCUTS.map((s) => (
                      <button key={s.label} type="button" className="quick-chip" onClick={() => send(s.text)}>{s.label}</button>
                    ))}
                  </div>
                </div>
              )}
              {thread.map((m, i) => (
                <div key={i} className={`assistant-msg is-${m.role}`}>
                  {m.role === 'assistant' ? <Markdown text={m.text} /> : <p>{m.text}</p>}
                  {m.run ? <div className="assistant-team-run"><RunCard run={m.run} onNavigate={onNavigate} /></div> : null}
                  {m.retry ? (
                    <div className="assistant-retry">
                      <button type="button" onClick={() => send(m.retry)} disabled={busy}>重试一次</button>
                    </div>
                  ) : null}
                </div>
              ))}
              {busy && (
                <div className="assistant-msg is-assistant">
                  <span className="assistant-thinking"><Loader2 size={12} className="ui-spin" /> 正在看你的上下文…</span>
                </div>
              )}
            </div>

            <div className="assistant-context" aria-hidden="true">
              <span className="assistant-context-chip">页面 · {PAGE_LABEL[view] || view}</span>
              <span className="assistant-context-chip">笔记 {vault?.stats?.notes || 0}</span>
              <span className="assistant-context-chip">待复习 {cards?.stats?.due || 0}</span>
              <span className="assistant-context-chip">待办 {(plan?.todos || []).filter((t) => !t.done).length}</span>
              <span className="assistant-context-hint">可随时执行：新建笔记 · 记待办 · 开始复习 · 打开页面</span>
            </div>

            <form
              className="assistant-input-row"
              onSubmit={(e) => { e.preventDefault(); send() }}
            >
              <input
                ref={inputRef}
                className="ui-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="例如：记个待办：读论文 / 新建笔记：梯度 / 今天还剩什么？"
                maxLength={400}
              />
              <button type="submit" className="assistant-send" disabled={!input.trim() || busy} aria-label="发送">
                <CornerDownLeft size={15} />
              </button>
            </form>
        </div>
      )}
    </>
  )
}