import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, CornerDownLeft, GraduationCap, Layers, ListTodo, Loader2, Mic, X } from 'lucide-react'
import Markdown from '../lib/markdown.jsx'
import { api, getJson, runTeamApi, webSearchApi, discoverSkillsApi, createSeedApi, transcribeAudio } from '../lib/api.js'
import { buildWebContextBlock, needsWebLookup, webQueryOf, wantsSkillDiscovery, suggestionPrompt } from '../lib/ai.js'
import { useApp } from '../lib/app-context.jsx'
import { buildMentionCatalog, buildMentionTask, prepareMentionRoute } from '../lib/mentions.js'
import { COMMAND_HELP, matchIntent, parseAction, runIntentKey } from '../lib/intents.js'
import StatusMark from './StatusMark.jsx'
import LiquidOrb from './bits/anim/LiquidOrb.jsx'
import { buildPersona, loadProfileSettings, personaPrompt } from './personalization.js'
import { RunCard } from '../views/teams/TeamsView.jsx'
import AgentTrace from './agent/AgentTrace.jsx'
import SourcesCard from './agent/SourcesCard.jsx'
import SuggestionCard from './agent/SuggestionCard.jsx'
import AiVoice from './motion/AiVoice.jsx'
import SkillCandidateCard from './agent/SkillCandidateCard.jsx'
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
  const { plan, cards, vault, canChat, offline, conversations, teams: teamsData, loadConversation, refreshTeams, addSkill } = useApp()
  const [open, setOpen] = useState(false)
  const [aura, setAura] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [voiceBusy, setVoiceBusy] = useState(false)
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

  const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('录音读取失败'))
    reader.readAsDataURL(blob)
  })

  const sendVoice = async ({ audio, simulated }) => {
    if (simulated || !audio) {
      setThread((prev) => [...prev, {
        role: 'assistant',
        text: '没有拿到可用的录音（可能是麦克风权限被拒）。可以直接打字，或在系统设置里允许 COISLE 使用麦克风后再试。',
      }])
      return
    }
    if (voiceBusy) return
    setVoiceBusy(true)
    try {
      const dataUrl = await blobToDataUrl(audio)
      const result = await transcribeAudio({ audio: dataUrl, mimeType: audio.type || 'audio/webm' })
      const text = String(result?.text || '').trim()
      if (!text) throw new Error('语音服务没有返回文字')
      setVoiceOpen(false)
      await send(text)
    } catch (err) {
      setThread((prev) => [...prev, {
        role: 'assistant',
        text: `语音转写失败：${err?.message || '请稍后重试'}。可以直接打字继续。`,
      }])
    } finally {
      setVoiceBusy(false)
    }
  }

  const dismiss = () => { setOpen(false); setAura(false) }

  const pushThread = (message) => setThread((prev) => [...prev, { id: uid(), ...message }])
  const threadDigest = (rounds = 2) => thread
    .filter((message) => (message.role === 'user' || message.role === 'assistant') && message.text)
    .slice(-(rounds * 2))
    .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${String(message.text).slice(0, 900)}`)
    .join('\n\n')
  const lastAssistantText = () => [...thread].reverse().find((message) => message.role === 'assistant' && message.text)?.text || ''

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
    onNavigate?.('chat', { prompt })
    dismiss()
  }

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
      const baseSystem = [
        '你是 COISLE 的全局控制助理：能解释页面、直接操作应用，也能联网检索、查文献、发现技能与发起专家团。',
        '基于用户提供的真实数据与联网结果回答，不编造课程、作业、文献、DOI 或链接。',
        '回答用中文 Markdown；完整但不啰嗦。涉及讲解时按「先结论一句 → 例子 → 直觉 → 形式化 → 反例/边界 → 检查理解」；涉及科研时必须给 DOI/URL 与证据等级，查不到就说查不到。',
        '外部事实（推荐/最新/有哪些/值不值得/现在怎么样）必须先联网并给来源；没有联网结果就明说。',
        COMMAND_HELP,
        '执行界面操作时只选一行 ACTION，参数写清楚；不需要操作时不要输出 ACTION。',
      ].join('\n')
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
            maxTokens: 1200,
            allowTools: true,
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
          maxTokens: 1200,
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
      const mergedSources = []
      for (const source of [...serverSources, ...(webData?.results || [])]) {
        if (!source?.url || mergedSources.some((item) => item.url === source.url)) continue
        mergedSources.push(source)
      }
      pushThread({
        role: 'assistant',
        text: reply,
        run: teamRun,
        toolCalls: serverToolCalls,
        sources: mergedSources,
        suggestions: serverSuggestions,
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
                  {m.role === 'assistant' ? <Markdown text={m.text} /> : <p>{m.text}</p>}
                  {m.toolCalls?.length ? <AgentTrace toolCalls={m.toolCalls} /> : null}
                  {m.sources?.length ? (
                    <SourcesCard
                      compact
                      data={{ engine: 'web', at: new Date().toISOString(), results: m.sources }}
                    />
                  ) : null}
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

            {voiceOpen ? (
              <div className="assistant-voice">
                <AiVoice onSend={sendVoice} onDiscard={() => setVoiceOpen(false)} disabled={voiceBusy || busy} />
                {voiceBusy ? <span className="assistant-voice-status">正在把语音变成文字…</span> : null}
              </div>
            ) : null}
            <form
              className="assistant-input-row"
              onSubmit={(e) => { e.preventDefault(); send() }}
            >
              <button
                type="button"
                className={`assistant-mic${voiceOpen ? ' is-on' : ''}`}
                aria-label={voiceOpen ? '收起语音输入' : '语音输入'}
                aria-pressed={voiceOpen}
                onClick={() => setVoiceOpen((value) => !value)}
              >
                <Mic size={15} />
              </button>
              <input
                ref={inputRef}
                className="ui-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="例如：查一下最新进展 / 帮我找个专注力工具 / 建种子：… / 拉专家团"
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