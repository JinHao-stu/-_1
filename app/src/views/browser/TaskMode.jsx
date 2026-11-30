import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowUpRight, Check, ClipboardList, Copy, FileText, Loader2, MessageSquare, Play, RotateCcw, Sparkles, X,
} from 'lucide-react'
import { getJson, readUrlApi, webSearchApi } from '../../lib/api.js'
import { useApp } from '../../lib/app-context.jsx'

const STEPS = [
  { id: 'plan', label: '拆解任务' },
  { id: 'search', label: '检索来源' },
  { id: 'read', label: '读正文' },
  { id: 'write', label: '整理成清单' },
]

const TASK_SYSTEM = [
  '你是 COISLE 的浏览器任务代理。用户给一个任务，你只根据下面提供的检索结果与正文，产出可执行结果。',
  '不许编造来源、数字、链接或机构；来源不足就在 caveats 里说明。',
  '只输出 JSON，不要 Markdown 代码块。结构：',
  '{"goal":"一句话重述任务","findings":[{"point":"结论","evidence":"原文依据（≤60字）","source":1}],"steps":[{"title":"动作","detail":"具体怎么做","why":"为什么"}],"caveats":[],"followups":["下一步可以继续检索的自然语言问题（不要代码、JSON 或函数名）"]}',
  'findings 2–4 条，steps 3–5 条，每条都必须能在给定材料里找到依据或明确标为推断。',
].join('\n')

function safeJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(raw) } catch { /* fall through */ }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)) } catch { /* ignore */ }
  }
  return null
}

function isSearchQuery(value) {
  const q = String(value || '').trim()
  if (q.length < 4 || q.length > 120) return false
  if (q.includes('[object Object]')) return false
  if (/[{}"`<>]|=>|Object\.|Array\.|function\s|console\.|__|\|\|/.test(q)) return false
  if (!/[\u4e00-\u9fa5]/.test(q) && !/[A-Za-z]{3,}/.test(q)) return false
  return true
}

function normalize(result, sources) {
  if (!result || typeof result !== 'object') return null
  const findings = (Array.isArray(result.findings) ? result.findings : [])
    .filter((item) => item && (item.point || item.title))
    .slice(0, 5)
    .map((item) => ({
      point: String(item.point || item.title || '').slice(0, 240),
      evidence: String(item.evidence || item.quote || '').slice(0, 200),
      source: Number(item.source) || null,
    }))
  const steps = (Array.isArray(result.steps) ? result.steps : [])
    .filter((item) => item && (item.title || item.detail))
    .slice(0, 6)
    .map((item) => ({
      title: String(item.title || '').slice(0, 80),
      detail: String(item.detail || '').slice(0, 300),
      why: String(item.why || '').slice(0, 160),
    }))
  return {
    goal: String(result.goal || '').slice(0, 200),
    findings,
    steps,
    caveats: (Array.isArray(result.caveats) ? result.caveats : []).map((item) => String(item).slice(0, 200)).slice(0, 5),
    followups: (Array.isArray(result.followups) ? result.followups : []).map((item) => String(item).slice(0, 160)).slice(0, 4),
    sources: sources.slice(0, 12),
  }
}

/** 浏览器任务模式：检索 → 读正文 → 生成可执行清单；所有来源可点开。 */
export default function TaskMode({ open, onClose, onNavigate, showToast }) {
  const { activeProfile, createNote } = useApp()
  const reduce = useReducedMotion()
  const [task, setTask] = useState('')
  const [phase, setPhase] = useState('idle')
  const [stepIndex, setStepIndex] = useState(-1)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState(true)
  const [maxRounds, setMaxRounds] = useState(2)
  const [log, setLog] = useState([])
  const [roundInfo, setRoundInfo] = useState({ index: 1, query: '' })
  const runRef = useRef(0)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => inputRef.current?.focus(), 120)
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => { if (event.key === 'Escape' && !busy) onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onClose])

  const reset = () => {
    if (busy) return
    setPhase('idle')
    setResult(null)
    setError('')
    setStepIndex(-1)
    setLog([])
    setRoundInfo({ index: 1, query: '' })
  }

  const pushLog = (entry) => setLog((current) => [...current.slice(-11), { id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`, ...entry }])

  const readRound = async (query, token, round, carryFindings) => {
    pushLog({ kind: 'search', text: `检索：${query}` })
    setRoundInfo({ index: round + 1, query })
    const search = await webSearchApi({ query, limit: 6 })
    if (runRef.current !== token) return null
    const found = (search?.results || []).filter((item) => item?.url)
    if (!found.length) {
      pushLog({ kind: 'decide', text: `第 ${round + 1} 轮没有搜到来源；保留上一轮结果` })
      return { empty: true, parsed: null, sources: [] }
    }
    const picked = found.slice(0, 3)
    pushLog({ kind: 'open', text: `打开 ${picked.length} 个页面：${picked.map((item) => item.domain || item.url).join(' · ')}` })
    setStepIndex(1)
    const pages = await Promise.all(picked.map(async (item) => {
      try {
        const data = await readUrlApi(item.url)
        return {
          ...item,
          title: data?.source?.title || item.title,
          text: String(data?.source?.text || item.snippet || '').slice(0, 7000),
        }
      } catch {
        return { ...item, text: String(item.snippet || '') }
      }
    }))
    if (runRef.current !== token) return null
    setStepIndex(2)
    pushLog({ kind: 'read', text: `读完 ${pages.filter((item) => item.text).length} 页，开始对照` })
    const sources = pages.map((item, index) => ({
      index: index + 1,
      title: item.title || item.url,
      url: item.url,
      domain: item.domain || '',
      snippet: String(item.snippet || '').slice(0, 240),
    }))
    const material = pages.map((item, index) => (
      `【来源 ${index + 1}】${item.title}\n${item.url}\n${item.text.slice(0, 5000)}`
    )).join('\n\n')
    const carry = carryFindings.length
      ? `\n\n上一轮已经确认（可以复用，但不要当作新证据）：\n${carryFindings.map((item) => `- ${item.point}${item.evidence ? `（${item.evidence}）` : ''}`).join('\n')}`
      : ''
    setStepIndex(3)
    let parsed = null
    let modelError = ''
    try {
      const data = await getJson({
        system: TASK_SYSTEM,
        messages: [{ role: 'user', content: `任务：${valueOfTask()}\n当前检索词：${query}\n\n材料：\n${material}${carry}` }],
        profileId: activeProfile?.id,
        temperature: 0.25,
        maxTokens: 1800,
        task: 'json',
      })
      parsed = safeJson(data?.text || data?.message || data)
    } catch (err) {
      parsed = null
      modelError = String(err?.message || err || '模型调用失败').slice(0, 200)
    }
    if (runRef.current !== token) return null
    if (!parsed) {
      // 只有“结构化解析失败”才降级；请求失败要明确写进 caveats，不能伪造步骤。
      parsed = {
        goal: query,
        findings: pages.map((item, index) => ({ point: item.title, evidence: String(item.snippet || '').slice(0, 120), source: index + 1 })),
        steps: [],
        caveats: [modelError ? `模型调用失败：${modelError}。下面是按检索结果保留的候选，未生成执行步骤。` : '模型没有返回结构化结果；下面是按检索结果保留的候选，未生成执行步骤。'],
        followups: [],
      }
    }
    return { parsed: normalize(parsed, sources), sources }
  }

  let taskValue = ''
  const valueOfTask = () => taskValue

  const run = async (nextTask) => {
    const value = String(nextTask ?? task).trim()
    if (!value) { inputRef.current?.focus(); return }
    if (busy) return
    taskValue = value
    const token = runRef.current + 1
    runRef.current = token
    setBusy(true)
    setError('')
    setResult(null)
    setLog([])
    setPhase('running')
    setStepIndex(0)
    setRoundInfo({ index: 1, query: value })
    try {
      let query = value
      let aggregateSources = []
      let aggregateFindings = []
      let last = null
      const rounds = auto ? Math.max(1, Math.min(4, Number(maxRounds) || 2)) : 1
      for (let round = 0; round < rounds; round += 1) {
        if (runRef.current !== token) return
        const out = await readRound(query, token, round, aggregateFindings)
        if (!out) return
        if (out.empty) break
        const offset = aggregateSources.length
        const localSources = out.sources.map((item) => ({ ...item, index: item.index + offset }))
        aggregateSources = [...aggregateSources, ...localSources].slice(0, 10)
        aggregateFindings = [...aggregateFindings, ...out.parsed.findings.map((item) => ({
          ...item,
          source: item.source ? item.source + offset : null,
        }))].slice(0, 8).map((item) => ({
          ...item,
          source: item.source && item.source <= aggregateSources.length ? item.source : null,
        }))
        last = out.parsed
        const followup = (out.parsed.followups || [])[0]
        if (!auto || round >= rounds - 1 || !followup) break
        if (!isSearchQuery(followup)) {
          pushLog({ kind: 'decide', text: '自动继续已停止：模型给的追问不是可检索的自然语言' })
          break
        }
        query = followup
        pushLog({ kind: 'decide', text: `自动继续 · ${followup}` })
        await new Promise((resolve) => setTimeout(resolve, 280))
        if (runRef.current !== token) return
      }
      if (!last) throw new Error('任务没有产生结果')
      const final = {
        ...last,
        findings: aggregateFindings,
        sources: aggregateSources,
        followups: (last.followups || []).filter((item) => isSearchQuery(item) && !aggregateFindings.some((finding) => finding.point === item)).slice(0, 3),
        caveats: [...new Set([...(last.caveats || []), ...(aggregateSources.length > 6 ? ['来源超过 6 条，只保留了最相关的一批。'] : [])])],
      }
      setResult(final)
      setStepIndex(STEPS.length)
      setPhase('done')
      pushLog({ kind: 'done', text: `完成：${aggregateSources.length} 个来源 · ${aggregateFindings.length} 条结论` })
    } catch (err) {
      if (runRef.current !== token) return
      setError(err?.message || '任务没有完成，请稍后再试')
      setPhase('error')
    } finally {
      if (runRef.current === token) setBusy(false)
    }
  }

  const stopAuto = () => {
    if (!busy) return
    runRef.current += 1
    setBusy(false)
    setPhase('paused')
    setError('已接管：自动执行已停止。你可以改任务重跑，或点“继续”从当前任务再走一轮。')
  }

  const copy = async () => {
    if (!result) return
    const text = [
      `# ${result.goal || task}`,
      '',
      '## 结论',
      ...result.findings.map((item) => `- ${item.point}${item.source ? `（来源 ${item.source}）` : ''}\n  > ${item.evidence}`),
      '',
      '## 下一步',
      ...result.steps.map((item, index) => `${index + 1}. ${item.title}：${item.detail}${item.why ? `（${item.why}）` : ''}`),
      ...(result.caveats.length ? ['', '## 限制', ...result.caveats.map((item) => `- ${item}`)] : []),
      '',
      '## 来源',
      ...result.sources.map((item) => `[${item.index}] ${item.title} ${item.url}`),
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      showToast?.('清单已复制', 'success')
    } catch {
      showToast?.('浏览器拒绝写入剪贴板', 'warn')
    }
  }

  const saveNote = async () => {
    if (!result) return
    try {
      await createNote?.({
        title: `任务清单：${String(result.goal || task).slice(0, 40)}`,
        folder: '收件箱',
        content: [
          `# ${result.goal || task}`,
          '',
          ...result.findings.map((item) => `- ${item.point}${item.source ? `（来源 ${item.source}）` : ''}`),
          '',
          '## 下一步',
          ...result.steps.map((item) => `- [ ] **${item.title}**：${item.detail}`),
          '',
          '## 来源',
          ...result.sources.map((item) => `- [${item.index}] [${item.title}](${item.url})`),
        ].join('\n'),
      })
      showToast?.('已存为笔记 · 收件箱', 'success')
    } catch (err) {
      showToast?.(err?.message || '保存失败', 'warn')
    }
  }

  const steps = useMemo(() => STEPS.map((step, index) => ({
    ...step,
    status: phase === 'idle'
      ? 'pending'
      : index < stepIndex
        ? 'done'
        : index === stepIndex
          ? (busy ? 'running' : phase === 'error' ? 'failed' : phase === 'done' ? 'done' : 'pending')
          : 'pending',
  })), [phase, stepIndex, busy])

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="taskmode-scrim"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose?.() }}
        >
          <motion.section
            className="taskmode glass"
            initial={reduce ? false : { opacity: 0, y: 18, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.99 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            role="dialog"
            aria-modal="true"
            aria-label="浏览器任务模式"
          >
            <header className="taskmode-head">
              <div className="taskmode-title">
                <span className="taskmode-icon"><ClipboardList size={15} /></span>
                <div>
                  <div className="ui-mono">TASK MODE · 浏览器任务</div>
                  <h2>说一个任务，我替你查完、读完、排成下一步</h2>
                </div>
              </div>
              <button type="button" className="taskmode-close" onClick={onClose} disabled={busy} aria-label="关闭任务模式"><X size={15} /></button>
            </header>

            <div className="taskmode-input-row">
              <textarea
                ref={inputRef}
                className="taskmode-input"
                aria-label="浏览器任务"
                rows={2}
                value={task}
                placeholder="例如：帮我找 2025 年间隔复习的元分析，判断值不值得用，并给出这周能做的三步。"
                onChange={(event) => setTask(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) run() }}
                disabled={busy}
              />
              <button type="button" className="taskmode-run" onClick={() => run()} disabled={busy || !task.trim()}>
                {busy ? <Loader2 size={15} className="ui-spin" /> : <Play size={15} />}
                {busy ? '执行中' : '开始'}
              </button>
            </div>

            <div className="taskmode-controls">
              <label>
                <input type="checkbox" checked={auto} onChange={(event) => setAuto(event.target.checked)} disabled={busy} />
                自动连续执行
              </label>
              <select value={maxRounds} onChange={(event) => setMaxRounds(Number(event.target.value))} disabled={busy || !auto} aria-label="最多自动轮数">
                <option value={2}>最多 2 轮</option>
                <option value={3}>最多 3 轮</option>
                <option value={4}>最多 4 轮</option>
              </select>
              <span className="taskmode-controls-hint">自动检索、打开、读取、判断；跨站页面内点击受浏览器同源策略限制</span>
              {busy ? <button type="button" className="taskmode-stop" onClick={stopAuto}>停止自动</button> : null}
            </div>

            {phase !== 'idle' ? (
              <ol className="taskmode-steps" aria-live="polite">
                {steps.map((step) => (
                  <li key={step.id} className={`is-${step.status}`}>
                    <span className="taskmode-step-dot">
                      {step.status === 'done' ? <Check size={10} /> : step.status === 'running' ? <Loader2 size={10} className="ui-spin" /> : null}
                    </span>
                    {step.label}
                  </li>
                ))}
              </ol>
            ) : (
              <div className="taskmode-examples">
                {['查一个概念的最新证据，给出来源和边界', '比较两个方案，指出适用条件', '找一篇能看懂的中文入门材料', '把这个页面变成这周的学习计划'].map((item) => (
                  <button key={item} type="button" onClick={() => setTask(item)}>{item}</button>
                ))}
              </div>
            )}

            {busy ? (
              <div className="taskmode-round">
                <span className="ui-mono">AUTO · 第 {roundInfo.index}/{auto ? maxRounds : 1} 轮</span>
                <b>{roundInfo.query}</b>
              </div>
            ) : null}
            {log.length ? (
              <ol className="taskmode-log" aria-live="polite">
                {log.map((item) => (
                  <li key={item.id} className={`is-${item.kind}`}><span />{item.text}</li>
                ))}
              </ol>
            ) : null}
            {error ? <div className={`taskmode-error${phase === 'paused' ? ' is-paused' : ''}`}>{error}</div> : null}

            {result ? (
              <div className="taskmode-result">
                {result.goal ? <p className="taskmode-goal">{result.goal}</p> : null}
                {result.findings.length ? (
                  <div className="taskmode-block">
                    <div className="taskmode-block-head"><Sparkles size={12} /> 结论</div>
                    {result.findings.map((item, index) => (
                      <div key={index} className="taskmode-finding">
                        <p>{item.point}</p>
                        {item.evidence ? <blockquote>{item.evidence}</blockquote> : null}
                        {item.source && result.sources[item.source - 1] ? (
                          <a href={result.sources[item.source - 1].url} target="_blank" rel="noreferrer">
                            来源 {item.source} · {result.sources[item.source - 1].domain || result.sources[item.source - 1].title}
                            <ArrowUpRight size={10} />
                          </a>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
                {result.steps.length ? (
                  <div className="taskmode-block">
                    <div className="taskmode-block-head"><Check size={12} /> 下一步</div>
                    <ol className="taskmode-actions-list">
                      {result.steps.map((item, index) => (
                        <li key={index}>
                          <b>{item.title}</b>
                          <span>{item.detail}</span>
                          {item.why ? <em>{item.why}</em> : null}
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}
                {result.caveats.length ? (
                  <div className="taskmode-block is-caveat">
                    <div className="taskmode-block-head">限制与不确定</div>
                    {result.caveats.map((item, index) => <p key={index}>{item}</p>)}
                  </div>
                ) : null}
                {result.followups.length ? (
                  <div className="taskmode-followups">
                    <span className="ui-mono">继续深挖</span>
                    {result.followups.map((item) => (
                      <button key={item} type="button" onClick={() => { setTask(item); run(item) }}>{item}</button>
                    ))}
                  </div>
                ) : null}
                <div className="taskmode-sources">
                  {result.sources.map((item) => (
                    <a key={item.url} href={item.url} target="_blank" rel="noreferrer" title={item.title}>
                      <i>{item.index}</i>{item.domain || item.title}
                    </a>
                  ))}
                </div>
                <footer className="taskmode-foot">
                  <button type="button" onClick={copy}><Copy size={12} /> 复制清单</button>
                  <button type="button" onClick={saveNote}><FileText size={12} /> 存为笔记</button>
                  <button
                    type="button"
                    onClick={() => {
                      const prompt = `我在浏览器任务模式里查了「${result.goal || task}」。结论：${result.findings.map((item) => item.point).join('；')}。请当我完全不懂，从直觉开始解释其中最关键的因果关系，再给我一道检查题。`
                      onNavigate?.('chat', { prompt })
                      onClose?.()
                    }}
                  >
                    <MessageSquare size={12} /> 当老师讲给我
                  </button>
                  <button type="button" className="is-ghost" onClick={reset}><RotateCcw size={12} /> 新任务</button>
                </footer>
              </div>
            ) : null}
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}