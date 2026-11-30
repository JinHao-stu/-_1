import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Brain, ChevronDown, Pause, Play, RotateCcw, Sparkles, Timer, X } from 'lucide-react'
import { useApp } from '../lib/app-context.jsx'
import { focusTimer } from '../lib/focus-timer.js'
import { runJsonTask } from '../lib/ai.js'
import { studyMethodPrompt } from '../lib/learning-methods.js'
import { createAssessment, getAssessmentDue, getPendingAssessment, recordFocusSession } from '../lib/api.js'
import GradedProbeCard from './GradedProbeCard.jsx'

const PRESETS = [15, 25, 45]
const QUIZ_RECENT_KEY = 'coisle.quiz.recent.v1'
const QUIZ_ANGLES = ['定义边界', '一个反例', '带数字的计算', '真实场景应用', '常见误解', '两个容易混的概念对比']
const recentQuizStems = () => {
  try { const list = JSON.parse(localStorage.getItem(QUIZ_RECENT_KEY) || '[]'); return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(-6) : [] } catch { return [] }
}
const rememberQuizStem = (question) => {
  const text = String(question || '').trim().slice(0, 120)
  if (!text) return
  try { const list = recentQuizStems().filter((item) => item !== text); list.push(text); localStorage.setItem(QUIZ_RECENT_KEY, JSON.stringify(list.slice(-6))) } catch { /* ignore */ }
}
const AUTO_KEY = 'coisle.focus-autoquiz.v1'

export default function GlobalFocusDock() {
  const { cards, notes, canChat, config, refreshPlan } = useApp()
  const state = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)
  const [open, setOpen] = useState(false)
  const [quiz, setQuiz] = useState(null)
  const [quizBusy, setQuizBusy] = useState(false)
  const [quizError, setQuizError] = useState('')
  const [pulse, setPulse] = useState(false)
  const [autoQuiz, setAutoQuiz] = useState(() => {
    try { return localStorage.getItem(AUTO_KEY) !== 'off' } catch { return true }
  })
  const [hasPending, setHasPending] = useState(false)
  const autoRef = useRef(autoQuiz)
  const busyRef = useRef(false)
  const quizRef = useRef(null)
  const mm = String(Math.floor(state.remaining / 60)).padStart(2, '0')
  const ss = String(state.remaining % 60).padStart(2, '0')
  const label = state.done ? '专注完成' : state.running ? '专注中' : '专注计时'

  useEffect(() => { autoRef.current = autoQuiz }, [autoQuiz])
  useEffect(() => { quizRef.current = quiz }, [quiz])
  useEffect(() => { busyRef.current = quizBusy }, [quizBusy])
  useEffect(() => { setHasPending(Boolean(quiz)) }, [quiz])

  useEffect(() => {
    getPendingAssessment()
      .then((data) => { if (data?.probe) { setQuiz(data.probe); setHasPending(true) } })
      .catch(() => {})
  }, [])

  const maybeProactive = async () => {
    if (!canChat || !autoRef.current || busyRef.current || quizRef.current) return
    try {
      const due = await getAssessmentDue()
      if (!due?.due) return
      setOpen(true)
      await askQuiz(due)
    } catch { /* 节奏服务不可用时不打扰用户 */ }
  }

  useEffect(() => {
    const onComplete = (event) => {
      recordFocusSession({
        id: `focus_${Date.now().toString(36)}`,
        task: event?.detail?.task || '',
        minutes: event?.detail?.minutes || state.minutes,
        completed: true,
        startedAt: new Date(Date.now() - (event?.detail?.minutes || state.minutes) * 60_000).toISOString(),
        endedAt: new Date().toISOString(),
      }).catch(() => {})
      setPulse(true)
      setOpen(true)
      const timeout = setTimeout(() => setPulse(false), 4200)
      if (canChat) setTimeout(() => { askQuiz() }, 350)
      return timeout
    }
    const onChatComplete = () => { setTimeout(() => { maybeProactive() }, 900) }
    window.addEventListener('coisle:focus-complete', onComplete)
    window.addEventListener('coisle:chat-complete', onChatComplete)
    return () => {
      window.removeEventListener('coisle:focus-complete', onComplete)
      window.removeEventListener('coisle:chat-complete', onChatComplete)
    }
  }, [canChat])

  const topic = useMemo(() => {
    const due = (cards?.items || []).find((card) => card.front)
    return due?.front || state.task || notes?.[0]?.title || '刚才学习的内容'
  }, [cards, notes, state.task])

  const askQuiz = async (due = null) => {
    if (!canChat) { setQuizError('先配置一个模型，我才能出题考核你。'); return }
    if (busyRef.current) return
    setQuizBusy(true)
    setQuizError('')
    setQuiz(null)
    try {
      const focus = String(due?.topic || topic).slice(0, 180)
      const methods = studyMethodPrompt(config?.prefs)
      const recent = recentQuizStems()
      const angle = QUIZ_ANGLES[Math.floor(Math.random() * QUIZ_ANGLES.length)]
      const generated = await runJsonTask('quiz', {
        topic: focus,
        methods,
        mixTopics: (config?.prefs?.studyMethods || []).includes('interleaving'),
        context: [
          `本次出题角度：${angle}。题干要具体、换一种问法，不要照抄常见原题。`,
          recent.length ? `最近已经出过这些题，不要重复：${recent.map((q) => `「${q}」`).join('、')}` : '',
          due?.promptSeed ? `考核依据：${due.promptSeed}` : '',
          state.task ? `当前专注任务：${state.task}` : '',
          (cards?.items || []).slice(0, 6).map((card) => `${card.front} → ${card.back}`).join('\n'),
          (notes || []).slice(0, 3).map((note) => `${note.title || note.path}: ${String(note.body || note.content || '').slice(0, 500)}`).join('\n'),
        ].filter(Boolean).join('\n\n'),
        count: 1,
      })
      const raw = Array.isArray(generated) ? generated[0] : generated
      if (!raw) throw new Error('模型没有返回有效题目')
      const created = await createAssessment({
        quiz: due?.evidenceRefs?.length ? { ...raw, evidenceRefs: due.evidenceRefs } : raw,
        conceptId: due?.conceptId || cards?.items?.find((card) => card.front === raw.topic)?.conceptId || '',
      })
      rememberQuizStem(raw.question)
      setQuiz(created.probe)
    } catch (error) {
      setQuizError(error.message || '主动考核生成失败')
    } finally {
      setQuizBusy(false)
    }
  }

  const toggleAuto = () => {
    setAutoQuiz((value) => {
      const next = !value
      try { localStorage.setItem(AUTO_KEY, next ? 'on' : 'off') } catch { /* ignore */ }
      return next
    })
  }

  return (
    <div className={`global-focus${open ? ' is-open' : ''}${pulse ? ' is-pulse' : ''}`}>
      <button type="button" className={`focus-orb${state.running ? ' is-running' : ''}${hasPending ? ' has-pending' : ''}`} onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={`${label} ${mm}:${ss}`}>
        <span className="focus-orb-ring" style={{ '--focus-pct': `${state.pct}%` }} />
        {state.running ? <Pause size={13} /> : state.done ? <Sparkles size={13} /> : <Timer size={13} />}
        <span className="ui-mono">{mm}:{ss}</span>
      </button>
      {open && (
        <section className="focus-popover" aria-label="全站专注助手">
          <header>
            <div><span className="ui-mono">FOCUS TUTOR</span><b>{label}</b></div>
            <button type="button" onClick={() => setOpen(false)} aria-label="收起计时器"><X size={13} /></button>
          </header>
          <div className="focus-popover-clock ui-mono">{mm}:{ss}<span>{Math.round(state.pct)}%</span></div>
          <div className="focus-popover-task">{state.task || '未命名专注 · 到点我会主动考你'}</div>
          <div className="focus-popover-actions">
            {state.running ? (
              <button type="button" onClick={() => focusTimer.pause()}><Pause size={12} />暂停</button>
            ) : (
              <button type="button" onClick={() => state.done || state.remaining <= 0 ? focusTimer.start(state.minutes) : focusTimer.resume()}><Play size={12} />{state.done ? '再来一轮' : state.remaining < state.total ? '继续' : '开始'}</button>
            )}
            <button type="button" onClick={() => focusTimer.reset(state.minutes)}><RotateCcw size={12} />重置</button>
            <div className="focus-presets">
              {PRESETS.map((value) => <button key={value} type="button" className={state.minutes === value ? 'is-on' : ''} onClick={() => focusTimer.start(value)}>{value}m</button>)}
            </div>
          </div>
          <button type="button" className="focus-quiz-btn" onClick={askQuiz} disabled={quizBusy}>
            {quizBusy ? <span className="focus-mini-spinner" /> : <Brain size={13} />} {quizBusy ? '正在出题…' : '现在考考我'}
          </button>
          {quizError ? <div className="focus-quiz-error" role="alert">{quizError}</div> : null}
          {quiz ? (
            <div className="focus-quiz-wrap">
              <div className="probe-switch"><button type="button" onClick={() => askQuiz()} disabled={quizBusy}>换一题</button></div>
              <GradedProbeCard probe={quiz} onResult={() => { refreshPlan?.().catch(() => undefined) }} onTeachMe={() => setOpen(false)} />
            </div>
          ) : null}
          <footer className="focus-footer">
            <span><ChevronDown size={10} /> 计时跨页面持续；按节奏主动考核。</span>
            <button type="button" role="switch" aria-checked={autoQuiz} className={`focus-auto${autoQuiz ? ' is-on' : ''}`} onClick={toggleAuto}>
              自动考核 {autoQuiz ? '开' : '关'}
            </button>
          </footer>
        </section>
      )}
    </div>
  )
}