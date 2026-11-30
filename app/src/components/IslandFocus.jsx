import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Brain, Pause, Play, RotateCcw, Sparkles, Timer, X } from 'lucide-react'
import { useApp } from '../lib/app-context.jsx'
import { focusTimer } from '../lib/focus-timer.js'
import { runJsonTask } from '../lib/ai.js'
import { studyMethodPrompt } from '../lib/learning-methods.js'
import { createAssessment, getAssessmentDue, getPendingAssessment, recordFocusSession } from '../lib/api.js'
import Counter from './bits/comp/Counter.jsx'
import PillNav from './bits/comp/PillNav.jsx'
import GradedProbeCard from './GradedProbeCard.jsx'
import AudioVisualizer from './AudioVisualizer.jsx'
import WheelPicker from '../motion/WheelPicker.jsx'
import { playAlarm } from '../lib/alarm.js'

const AUTO_KEY = 'coisle.focus-autoquiz.v1'
const PRESETS = [15, 25, 45]
const MINUTE_VALUES = Array.from({ length: 24 }, (_, i) => (i + 1) * 5) // 5…120 分钟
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

export default function IslandFocus() {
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
  const autoRef = useRef(autoQuiz)
  const busyRef = useRef(false)
  const quizRef = useRef(null)
  const rootRef = useRef(null)
  const mm = String(Math.floor(state.remaining / 60)).padStart(2, '0')
  const ss = String(state.remaining % 60).padStart(2, '0')
  const label = state.done ? '完成' : state.running ? '专注中' : '计时'

  useEffect(() => { autoRef.current = autoQuiz }, [autoQuiz])
  useEffect(() => { quizRef.current = quiz }, [quiz])
  useEffect(() => { busyRef.current = quizBusy }, [quizBusy])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (event) => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false) }
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    getPendingAssessment()
      .then((data) => {
        const probe = data?.probe
        const created = Number(probe?.createdAt) || 0
        // 只显示 10 分钟内生成的待答题；过期的不再让用户看到同一道题
        if (probe && (!created || Date.now() - created < 10 * 60_000)) setQuiz(probe)
      })
      .catch(() => {})
  }, [])

  const maybeProactive = async () => {
    if (!canChat || !autoRef.current || busyRef.current || quizRef.current) return
    try {
      const due = await getAssessmentDue()
      if (!due?.due) return
      setOpen(true)
      await askQuiz(due)
    } catch { /* 节奏服务不可用时不打扰 */ }
  }

  useEffect(() => {
    const onOpen = () => setOpen(true)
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
      // 到点必须响：这是"沉浸式平台"最容易漏掉的一环。
      playAlarm({ times: 3, gap: 1.2 })
      const timeout = setTimeout(() => setPulse(false), 4200)
      if (canChat) setTimeout(() => { askQuiz() }, 350)
      return timeout
    }
    const onChatComplete = () => { setTimeout(() => { maybeProactive() }, 900) }
    window.addEventListener('coisle:focus-open', onOpen)
    window.addEventListener('coisle:focus-complete', onComplete)
    window.addEventListener('coisle:chat-complete', onChatComplete)
    return () => {
      window.removeEventListener('coisle:focus-open', onOpen)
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

  const presetOptions = PRESETS.map((value) => ({ id: value, label: `${value}m` }))

  return (
    <div className={`island-focus${open ? ' is-open' : ''}${pulse ? ' is-pulse' : ''}`} ref={rootRef}>
      <button
        type="button"
        className={`island-timer${state.running ? ' is-running' : ''}${state.done ? ' is-done' : ''}${quiz ? ' has-quiz' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={`${label} ${mm}:${ss}`}
      >
        {state.running ? <Pause size={11} /> : state.done ? <Sparkles size={11} /> : <Timer size={11} />}
        <span className="island-timer-digits" aria-hidden="true">
          <Counter value={Number(mm)} minDigits={2} direction="down" duration={0.3} fade={0.2} motionBlur={false} fontSize="inherit" />
          <span>:</span>
          <Counter value={Number(ss)} minDigits={2} direction="down" duration={0.3} fade={0.2} motionBlur={false} fontSize="inherit" />
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.section
            className="island-focus-pop"
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            aria-label="灵动岛专注与考核"
          >
            <header>
              <div>
                <span className="ui-mono">FOCUS · 专注</span>
                <b>{state.task || (state.running ? '正在专注' : state.done ? '这一轮结束了' : '准备开始')}</b>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="收起计时器"><X size={13} /></button>
            </header>

            {/* 环形进度：比一个大数字更像"在走"的计时器 */}
            <div className="focus-dial" role="img" aria-label={`剩余 ${mm} 分 ${ss} 秒，已完成 ${Math.round(state.pct)}%`}>
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle className="focus-dial-track" cx="60" cy="60" r="52" />
                <circle
                  className={`focus-dial-arc${state.running ? ' is-running' : ''}${state.done ? ' is-done' : ''}`}
                  cx="60" cy="60" r="52"
                  style={{ strokeDasharray: 2 * Math.PI * 52, strokeDashoffset: 2 * Math.PI * 52 * (1 - Math.min(1, Math.max(0, state.pct / 100))) }}
                />
              </svg>
              <div className="focus-dial-center">
                <span className="focus-dial-time">{mm}:{ss}</span>
                <span className="focus-dial-sub">{state.done ? '完成' : state.running ? `还剩 ${Math.round(state.pct)}% 的进度` : `共 ${state.minutes} 分钟`}</span>
              </div>
            </div>

            <div className="island-focus-presets">
              <PillNav
                options={presetOptions}
                value={state.minutes}
                onChange={(value) => focusTimer.start(value)}
                size="sm"
                surface="glass"
                layout="joined"
                ariaLabel="专注时长"
              />
            </div>
            <div className="island-focus-wheel">
              <WheelPicker
                values={MINUTE_VALUES}
                value={state.minutes}
                unit="m"
                height={106}
                itemHeight={30}
                label="专注时长（滚轮）"
                onChange={(value) => focusTimer.start(value)}
              />
              <span className="ui-muted" style={{ fontSize: 11 }}>滚轮选时长</span>
            </div>
            <div className="island-focus-actions">
              {state.running ? (
                <button type="button" onClick={() => focusTimer.pause()}><Pause size={12} />暂停</button>
              ) : (
                <button type="button" onClick={() => state.done || state.remaining <= 0 ? focusTimer.start(state.minutes) : focusTimer.resume()}><Play size={12} />{state.done ? '再来一轮' : state.remaining < state.total ? '继续' : '开始'}</button>
              )}
              <button type="button" onClick={() => focusTimer.reset(state.minutes)}><RotateCcw size={12} />重置</button>
              <button type="button" className="island-focus-quiz" onClick={() => askQuiz()} disabled={quizBusy}>
                {quizBusy ? <span className="island-mini-spinner" /> : <Brain size={12} />} {quizBusy ? '出题中…' : '现在考考我'}
              </button>
            </div>
            {quizError ? <div className="island-focus-error" role="alert">{quizError}</div> : null}
            {quiz ? (
              <div className="island-focus-probe">
                <div className="probe-switch"><button type="button" onClick={() => askQuiz()} disabled={quizBusy}>换一题</button></div>
                <GradedProbeCard probe={quiz} onResult={() => { refreshPlan?.().catch(() => undefined) }} onTeachMe={() => setOpen(false)} />
              </div>
            ) : null}
            <footer>
              <span>跨页面持续 · 到点主动考你</span>
              <button type="button" role="switch" aria-checked={autoQuiz} className={`island-auto${autoQuiz ? ' is-on' : ''}`} onClick={toggleAuto}>自动考核 {autoQuiz ? '开' : '关'}</button>
            </footer>
            <AudioVisualizer />
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  )
}