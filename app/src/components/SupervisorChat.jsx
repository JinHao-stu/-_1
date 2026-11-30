import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowUpRight, Bot, Check, ChevronRight, ClipboardList, Loader2, Send, Trash2, Users, X,
} from 'lucide-react'
import Modal from './ui/Modal.jsx'
import Markdown from '../lib/markdown.jsx'
import { getJson, runTeamApi } from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'
import { useToast } from '../views/shared.js'
import './supervisor.css'

const STORE = 'coisle.supervisor.thread.v1'

const PLAN_SYSTEM = [
  '你是 COISLE 唯一的全局大总管（Supervisor）。用户只对你说话，由你决定要不要派单、派给哪个专家团或哪位 Bot。',
  '你不是某个团队的主管；你面前是所有团队与成员的全局名册。',
  '职责：接住顶层任务 → 判断是否需要专家 → 拆成可独立验收的子任务 → 按团队与成员职责派单 → 收回结果并合并。',
  '规则：',
  '- 简单问题、闲聊、你自己能直接答清楚的：tasks 返回空数组，reply 直接回答。',
  '- 需要多视角/检索/分工时才派单；最多 3 个任务，每个任务只派 1–3 位成员。',
  '- 只能用名册里真实存在的 teamId 与成员名字；不要编造。',
  '- 每个子任务必须写清交付物与验收标准；需要来源时明确要求先检索、给链接。',
  '- 不要替成员写内容，也不要在这一轮假装已经完成。',
  '只输出 JSON，不要代码块：',
  '{"reply":"回给用户的一句话","reason":"为什么这样派单或为什么不派","tasks":[{"teamId":"","members":["成员名"],"task":"子任务 + 交付物 + 验收标准"}]}',
].join('\n')

const SYNTH_SYSTEM = [
  '你是 COISLE 的全局大总管。你刚把用户的顶层任务拆给多个团队，现在只做合并与验收。',
  '规则：先给结论，再给分工；保留分歧、失败与证据缺口，不掩盖。不得引入结果之外的新事实、数字或链接。',
  '最后必须给出 5 行回执，每行以 `- ` 开头：任务 / 派单 / 产出 / 证据与来源 / 下一步。',
  '中文 Markdown，900 字以内。',
].join('\n')

function readThread() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || '[]')
    return Array.isArray(raw) ? raw.filter((item) => item && item.role && item.text).slice(-40) : []
  } catch {
    return []
  }
}

function safeJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(raw) } catch { /* ignore */ }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)) } catch { /* ignore */ }
  }
  return null
}

function rosterOf(teamsData) {
  return (teamsData?.teams || []).map((team) => ({
    id: String(team.id || ''),
    name: String(team.name || '未命名团队'),
    goal: String(team.goal || '').slice(0, 160),
    members: (team.members || []).map((member) => ({
      id: String(member.id || ''),
      name: String(member.name || ''),
      role: String(member.role || '').slice(0, 80),
    })).filter((member) => member.name),
  })).filter((team) => team.id && team.members.length)
}

function rosterText(roster) {
  return roster.map((team) => [
    `- ${team.name}（teamId=${team.id}）目标：${team.goal || '未填写'}`,
    ...team.members.map((member) => `  · ${member.name}（${member.role || '成员'}）`),
  ].join('\n')).join('\n')
}

function normalizePlan(raw, roster) {
  const data = raw && typeof raw === 'object' ? raw : {}
  const tasks = (Array.isArray(data.tasks) ? data.tasks : []).slice(0, 3).map((item) => {
    const team = roster.find((entry) => entry.id === String(item?.teamId || ''))
    if (!team) return null
    const requested = Array.isArray(item?.members) ? item.members.map((name) => String(name).trim()) : []
    const members = team.members.filter((member) => requested.includes(member.name)).slice(0, 3)
    const task = String(item?.task || '').trim().slice(0, 900)
    if (!task) return null
    return {
      teamId: team.id,
      teamName: team.name,
      members: members.length ? members : team.members.slice(0, 1),
      task,
    }
  }).filter(Boolean)
  return {
    reply: String(data.reply || '').trim().slice(0, 1200),
    reason: String(data.reason || '').trim().slice(0, 400),
    tasks,
  }
}

function fallbackReceipt(message, results) {
  const ok = results.filter((item) => item.ok)
  return [
    `已完成 ${ok.length}/${results.length} 个派单。`,
    '',
    ...results.map((item) => [
      `### ${item.teamName} · ${item.members.join('、')}`,
      item.ok ? (item.synthesis || '（没有返回文本，但任务已执行）') : `执行失败：${item.error || '未知错误'}`,
    ].join('\n')),
    '',
    '- 任务：' + message.slice(0, 160),
    '- 派单：' + (results.map((item) => `${item.teamName}/${item.members.join('、')}`).join('；') || '未派单'),
    '- 产出：' + (ok.length ? `${ok.length} 个团队返回结果` : '没有可用产出'),
    '- 证据与来源：' + (ok.some((item) => /https?:\/\//.test(item.synthesis || '')) ? '见各团队结果中的链接' : '团队结果未提供可核验链接'),
    '- 下一步：检查失败项，必要时缩小任务后重派',
  ].join('\n')
}

/** 唯一的全局大总管：用户只对它说话，它决定派给哪个团队/哪个 Bot。 */
export default function SupervisorChat({ open, onClose, onNavigateTeam }) {
  const { teams: teamsData, canChat, activeProfile } = useApp()
  const reduce = useReducedMotion()
  const [toast, showToast] = useToast()
  const [thread, setThread] = useState(readThread)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState('')
  const [error, setError] = useState('')
  const scrollRef = useRef(null)
  const runRef = useRef(0)
  const abortRef = useRef(null)
  const roster = useMemo(() => rosterOf(teamsData), [teamsData])

  useEffect(() => {
    try { localStorage.setItem(STORE, JSON.stringify(thread.slice(-40))) } catch { /* ignore */ }
  }, [thread])

  useEffect(() => () => {
    runRef.current += 1
    abortRef.current?.abort()
  }, [])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }, 120)
    return () => clearTimeout(timer)
  }, [open, thread.length, busy])

  const push = (message) => setThread((current) => [...current, { id: `sup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`, at: Date.now(), ...message }].slice(-40))

  const send = async () => {
    const message = input.trim()
    if (!message || busy) return
    if (!canChat) { showToast('先配置一个可用模型，大总管才能调度', 'warn'); return }
    if (!roster.length) { showToast('还没有可调度的团队。先创建一个专家团。', 'warn'); return }
    setInput('')
    setError('')
    setBusy(true)
    const token = runRef.current + 1
    runRef.current = token
    const controller = new AbortController()
    abortRef.current = controller
    push({ role: 'user', text: message })
    try {
      setStage('拆解任务')
      let plan = null
      try {
        const data = await getJson({
          system: PLAN_SYSTEM,
          messages: [{ role: 'user', content: `全局名册：\n${rosterText(roster)}\n\n用户：${message}` }],
          profileId: activeProfile?.id,
          temperature: 0.2,
          maxTokens: 1200,
          task: 'json',
        })
        plan = normalizePlan(safeJson(data?.text || data?.message || data), roster)
      } catch {
        plan = null
      }
      if (runRef.current !== token) return
      if (!plan) {
        plan = { reply: '大总管没有返回可解析的派单计划。可以直接告诉我「派给哪个团队做什么」，或重试一次。', reason: '', tasks: [] }
      }
      if (!plan.tasks.length) {
        push({ role: 'assistant', text: plan.reply || '这件事不需要派单，我直接回答：请把问题再说具体一点。', plan })
        setBusy(false)
        setStage('')
        return
      }
      const results = []
      for (let index = 0; index < plan.tasks.length; index += 1) {
        if (runRef.current !== token) return
        const task = plan.tasks[index]
        setStage(`派单 ${index + 1}/${plan.tasks.length} · ${task.teamName}`)
        const mention = task.members.map((member) => `@${member.name}`).join(' ')
        try {
          const data = await runTeamApi({ teamId: task.teamId, task: `${mention} ${task.task}` }, { signal: controller.signal })
          const run = data?.run || null
          results.push({
            teamId: task.teamId,
            teamName: task.teamName,
            members: task.members.map((member) => member.name),
            ok: Boolean(run && run.status !== 'error'),
            synthesis: String(run?.synthesis || run?.text || '').slice(0, 5000),
            error: run?.status === 'error' ? (run.agentOutputs?.find((item) => item?.error)?.error || '团队执行失败') : '',
          })
        } catch (err) {
          results.push({
            teamId: task.teamId,
            teamName: task.teamName,
            members: task.members.map((member) => member.name),
            ok: false,
            synthesis: '',
            error: String(err?.message || err).slice(0, 300),
          })
        }
      }
      if (runRef.current !== token) return
      setStage('合并结果')
      let synthesis = ''
      try {
        const data = await getJson({
          system: SYNTH_SYSTEM,
          messages: [{
            role: 'user',
            content: [
              `用户顶层任务：${message}`,
              `派单理由：${plan.reason || '未说明'}`,
              '',
              ...results.map((item) => [
                `### ${item.teamName} · ${item.members.join('、')}`,
                item.ok ? item.synthesis : `执行失败：${item.error}`,
              ].join('\n')),
            ].join('\n'),
          }],
          profileId: activeProfile?.id,
          temperature: 0.25,
          maxTokens: 1600,
        })
        synthesis = String(data?.text || '').trim()
      } catch {
        synthesis = ''
      }
      if (runRef.current !== token) return
      push({
        role: 'assistant',
        text: synthesis || fallbackReceipt(message, results),
        plan,
        results,
      })
      setStage('')
    } catch (err) {
      if (err?.name === 'AbortError') return
      if (runRef.current !== token) return
      setError(String(err?.message || '大总管调度失败').slice(0, 240))
    } finally {
      if (runRef.current === token) { setBusy(false); setStage('') }
    }
  }

  const stop = () => {
    if (!busy) return
    runRef.current += 1
    abortRef.current?.abort()
    setBusy(false)
    setStage('已停止')
    setError('已停止调度；已经返回的团队结果保留，未执行的派单不会继续。')
  }

  const clear = () => {
    if (busy) return
    setThread([])
    try { localStorage.removeItem(STORE) } catch { /* ignore */ }
    showToast('大总管对话已清空', 'success')
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="大总管 · 全局调度"
      subtitle="只有这一个调度入口。你只告诉它做什么，它决定派给哪个团队或哪位 Bot，再把结果收回同一条对话。"
      width={820}
      footer={(
        <div className="sup-foot">
          <button type="button" className="sup-ghost" onClick={clear} disabled={busy}><Trash2 size={12} /> 清空对话</button>
          {busy ? <button type="button" className="sup-ghost is-stop" onClick={stop}>停止调度</button> : null}
          <span className="sup-stage">{busy ? <><Loader2 size={11} className="ui-spin" /> {stage || '调度中'}</> : `${roster.length} 个团队可调度`}</span>
        </div>
      )}
    >
      <div className="sup-wrap">
        <div className="sup-roster">
          <span><Users size={11} /> {roster.length} 个团队 · {roster.reduce((sum, team) => sum + team.members.length, 0)} 位专家</span>
          <span className="sup-roster-note">它只派单，不替专家写内容；每个子任务都要求可验收的交付物。</span>
        </div>

        <div className="sup-thread" ref={scrollRef}>
          {!thread.length ? (
            <div className="sup-empty">
              <span className="sup-empty-orb"><Bot size={20} /></span>
              <b>说吧，今天要推进什么？</b>
              <p>例如：帮我把「中国 PM2.5 暴露」拆成三个可并行的子任务，派给合适的团队，最后给我一份带来源的验收回执。</p>
              <div className="sup-suggestions">
                {['把这个问题拆给最合适的团队并行推进', '先判断这件事需不需要专家团', '安排一个团队做文献综述，另一个做数据核验'].map((item) => (
                  <button key={item} type="button" onClick={() => setInput(item)}>{item}</button>
                ))}
              </div>
            </div>
          ) : null}

          <AnimatePresence initial={false}>
            {thread.map((message) => (
              <motion.div
                key={message.id}
                className={`sup-msg is-${message.role}`}
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: 'spring', stiffness: 360, damping: 30 }}
              >
                <div className="sup-msg-role">{message.role === 'user' ? '你' : '大总管'}</div>
                {message.role === 'assistant' ? <Markdown text={message.text} /> : <p>{message.text}</p>}
                {message.plan?.tasks?.length ? (
                  <div className="sup-dispatch">
                    <div className="sup-dispatch-head"><ClipboardList size={11} /> 本轮派单 · {message.plan.tasks.length}</div>
                    {message.plan.tasks.map((task, index) => {
                      const result = message.results?.[index]
                      return (
                        <div key={`${task.teamId}_${index}`} className="sup-task">
                          <span className={`sup-task-dot${result ? (result.ok ? ' is-ok' : ' is-bad') : ''}`}>{result?.ok ? <Check size={9} /> : null}</span>
                          <div>
                            <b>{task.teamName} · {task.members.map((member) => member.name).join('、')}</b>
                            <p>{task.task}</p>
                            {result && !result.ok ? <em>{result.error}</em> : null}
                          </div>
                          <button type="button" className="sup-task-open" onClick={() => onNavigateTeam?.(task.teamId)} title="打开这个团队">
                            <ChevronRight size={11} />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                ) : null}
              </motion.div>
            ))}
          </AnimatePresence>
          {busy ? (
            <div className="sup-msg is-assistant is-thinking" role="status" aria-live="polite"><Loader2 size={13} className="ui-spin" /> {stage || '调度中'}</div>
          ) : null}
          {error ? <div className="sup-error" role="alert">{error}</div> : null}
        </div>

        <div className="sup-input-row">
          <textarea
            aria-label="给大总管的任务"
            rows={2}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send() }}
            placeholder="告诉大总管你要做什么；它来决定派给谁。⌘/Ctrl + Enter 发送"
            disabled={busy}
          />
          <button type="button" className="sup-send" onClick={send} disabled={busy || !input.trim()} aria-label="发送给大总管">
            {busy ? <Loader2 size={14} className="ui-spin" /> : <Send size={14} />}
          </button>
        </div>
        {toast?.text ? <div className="sup-toast">{toast.text}</div> : null}
        <div className="sup-hint"><ArrowUpRight size={10} /> 结果来自真实团队执行；失败会保留，不会被合并成“看起来完成”。</div>
      </div>
    </Modal>
  )
}