import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  BookOpen, Brain, CheckCircle2, Flame, Lock, LogOut, Sparkles, Target,
} from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import { focusTimer } from '../../lib/focus-timer.js'
import { commitmentLock, quizPassTarget } from '../../lib/commitment-lock.js'
import { createAssessment, recordCommitmentSessionApi } from '../../lib/api.js'
import { runJsonTask } from '../../lib/ai.js'
import { studyMethodPrompt } from '../../lib/learning-methods.js'
import { removeScoped } from '../../lib/owner-scope.js'
import { Btn } from '../ui/ui.jsx'
import GradedProbeCard from '../GradedProbeCard.jsx'
import './study-lock.css'

const ACTIVE_KEY = 'coisle.commitment.active'

const TARGET_LABELS = {
  chat: '对话',
  vault: '笔记',
  cards: '闪卡',
  plan: '伴学计划',
  palace: '知栖',
  mindmap: '思维导图',
}

const mmss = (seconds) => {
  const value = Math.max(0, Number(seconds) || 0)
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

function collectSuggestions({ plan, notes, cards, coachTask }) {
  const out = []
  const seen = new Set()
  const push = (title, target, kind, conceptId = '') => {
    const text = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!text || seen.has(text)) return
    seen.add(text)
    out.push({ title: text, target, kind, conceptId })
  }

  if (coachTask && coachTask !== '承诺专注') push(coachTask, 'chat', '教练')

  const assignments = (Array.isArray(plan?.assignments) ? plan.assignments : [])
    .filter((item) => item && item.title && item.status !== 'done')
    .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')))
  for (const item of assignments.slice(0, 4)) push(item.title, 'plan', item.due ? `作业 · ${item.due} 截止` : '作业')

  const todos = (Array.isArray(plan?.todos) ? plan.todos : []).filter((item) => item && item.text && !item.done)
  for (const item of todos.slice(0, 4)) push(item.text, 'plan', '待办')

  const concepts = (Array.isArray(plan?.mastery?.concepts) ? plan.mastery.concepts : [])
    .filter((item) => item && item.name)
    .sort((a, b) => Number(a.mastery || 0) - Number(b.mastery || 0))
  for (const item of concepts.slice(0, 4)) {
    push(`把「${item.name}」学到能做题`, 'chat', '掌握度', item.id)
  }

  for (const card of (Array.isArray(cards?.items) ? cards.items : []).slice(0, 3)) {
    if (card?.front) push(`复习闪卡：${card.front}`, 'cards', '闪卡', card.conceptId || '')
  }
  for (const note of (Array.isArray(notes) ? notes : []).slice(0, 3)) {
    if (note?.title || note?.path) push(`复习笔记：${note.title || note.path}`, 'vault', '笔记')
  }
  return out.slice(0, 10)
}

/**
 * StudyLock — 承诺 / 严格模式的常驻锁层。
 *
 * 严格模式：全屏锁，必须先选定任务；完成自述任务（带一句收获）或通过
 * 2–3 道服务端判分题（答对 ≥2）才解锁。刷新会恢复 active 锁。
 * 承诺模式：只显示一个可紧急退出的悬浮条，导航里的娱乐入口由 Shell 拦截。
 */
export default function StudyLock({ wakeSignal = 0, onNavigate }) {
  const { plan, notes, cards, canChat, config } = useApp()
  const lock = useSyncExternalStore(commitmentLock.subscribe, commitmentLock.getSnapshot, commitmentLock.getSnapshot)
  const timer = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)

  const [minimized, setMinimized] = useState(false)
  const [customTitle, setCustomTitle] = useState('')
  const [customTarget, setCustomTarget] = useState('chat')
  const [quizBusy, setQuizBusy] = useState(false)
  const [quizError, setQuizError] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [hold, setHold] = useState(0)
  const [finished, setFinished] = useState(false)
  const [notice, setNotice] = useState('')
  const [takeawayOpen, setTakeawayOpen] = useState(false)
  const [takeaway, setTakeaway] = useState('')
  const [takeawayAck, setTakeawayAck] = useState(false)

  const holdTimerRef = useRef(0)
  const noticeTimerRef = useRef(0)
  const recordedRef = useRef('')
  const abortRef = useRef(null)

  const suggestions = useMemo(
    () => collectSuggestions({ plan, notes, cards, coachTask: timer.task }),
    [plan, notes, cards, timer.task],
  )

  const flashNotice = useCallback((text) => {
    setNotice(text)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(''), 4200)
  }, [])

  const recordSession = useCallback(async (session) => {
    if (!session?.sessionId || recordedRef.current === session.sessionId) return
    recordedRef.current = session.sessionId
    try {
      await recordCommitmentSessionApi({
        id: session.sessionId,
        minutes: session.minutes,
        startedAt: session.startedAt,
        endedAt: new Date().toISOString(),
        completed: true,
      })
    } catch { /* 记录失败不影响解锁 */ }
  }, [])

  const clearHold = useCallback(() => {
    if (holdTimerRef.current) {
      window.clearInterval(holdTimerRef.current)
      holdTimerRef.current = 0
    }
    setHold(0)
  }, [])

  const completeLock = useCallback((reason) => {
    const current = commitmentLock.getSnapshot()
    if (current.status !== 'active') return
    commitmentLock.complete(reason)
    removeScoped(ACTIVE_KEY)
    if (focusTimer.getSnapshot().running) focusTimer.pause()
    recordSession(current)
    setQuizError('')
    setConfirmOpen(false)
    setMinimized(false)
    if (current.level === 'strict') setFinished(true)
    else flashNotice('本次专注完成 · 已解锁')
  }, [flashNotice, recordSession])

  const abortLock = useCallback(() => {
    clearHold()
    const current = commitmentLock.getSnapshot()
    if (current.status !== 'active') {
      setConfirmOpen(false)
      setMinimized(false)
      return
    }
    // 紧急退出只停本地锁和计时：不写 session、不扣分、不写画像。
    commitmentLock.abort('emergency')
    removeScoped(ACTIVE_KEY)
    if (focusTimer.getSnapshot().running) focusTimer.pause()
    setConfirmOpen(false)
    setMinimized(false)
    setFinished(false)
    if (current.level === 'commit') flashNotice('已紧急退出 · 不扣分、不写画像')
  }, [clearHold, flashNotice])
  abortRef.current = abortLock

  useEffect(() => {
    if (wakeSignal) setMinimized(false)
  }, [wakeSignal])

  useEffect(() => {
    if (lock.status === 'idle') {
      setFinished(false)
      setConfirmOpen(false)
      setQuizError('')
      setTakeawayOpen(false)
      setTakeaway('')
      setTakeawayAck(false)
      setMinimized(false)
    }
  }, [lock.status])

  // 承诺模式：计时自然结束时自动完成并记录；严格模式不靠计时解锁。
  useEffect(() => {
    if (lock.status !== 'active' || lock.level !== 'commit' || !timer.done) return
    completeLock('timer-done')
  }, [lock.status, lock.level, timer.done, completeLock])

  useEffect(() => () => {
    if (holdTimerRef.current) window.clearInterval(holdTimerRef.current)
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
  }, [])

  const startHold = (event) => {
    if (holdTimerRef.current) return
    event.preventDefault?.()
    const startedAt = Date.now()
    setHold(1)
    holdTimerRef.current = window.setInterval(() => {
      const pct = Math.min(100, ((Date.now() - startedAt) / 1500) * 100)
      setHold(pct)
      if (pct >= 100) {
        clearHold()
        abortRef.current?.()
      }
    }, 50)
  }

  const chooseTask = (item) => {
    if (!item?.title) return
    commitmentLock.setTask(item)
    focusTimer.setTask(item.title)
  }

  const addCustomTask = () => {
    const title = customTitle.trim()
    if (!title) return
    chooseTask({ title, target: customTarget, kind: '自定义' })
    setCustomTitle('')
  }

  const goStudy = () => {
    const task = commitmentLock.getSnapshot().task
    if (!task) return
    setMinimized(true)
    onNavigate?.(task.target)
  }

  const startQuiz = async () => {
    const task = commitmentLock.getSnapshot().task
    if (!task) return
    if (!canChat) {
      setQuizError('还没有可用的模型。可以先用「完成任务」解锁，或紧急退出后到设置里配置模型。')
      return
    }
    if (quizBusy) return
    setQuizBusy(true)
    setQuizError('')
    try {
      const generated = await runJsonTask('quiz', {
        topic: task.title,
        count: 3,
        methods: studyMethodPrompt(config?.prefs),
        context: [
          '这是「严格模式」的解锁练习：围绕当前任务出 3 道最小验证题，答对 2 道才算通过。',
          '题干要具体，考是否真的理解，不要照抄常见原题；每个错误选项给一句反馈。',
          (cards?.items || []).slice(0, 6).map((card) => `${card.front} → ${card.back}`).join('\n'),
          (notes || []).slice(0, 3).map((note) => `${note.title || note.path}: ${String(note.body || note.content || '').slice(0, 500)}`).join('\n'),
        ].filter(Boolean).join('\n\n'),
      })
      const list = (Array.isArray(generated) ? generated : []).slice(0, 3)
      if (list.length < 2) throw new Error('这次只生成到 1 道题，请再试一次')
      const probes = []
      const batchId = `lock:${task.id || 'task'}:${Math.floor(Date.now() / 60000)}`
      for (const quiz of list) {
        const created = await createAssessment({ quiz, conceptId: task.conceptId || '', batchId })
        if (created?.probe) probes.push(created.probe)
      }
      if (probes.length < 2) throw new Error('题目创建失败，请再试一次')
      commitmentLock.setProbes(probes)
    } catch (error) {
      setQuizError(error.message || '出题失败，请稍后再试')
    } finally {
      setQuizBusy(false)
    }
  }

  const onQuizResult = (answered) => {
    if (!answered) return
    commitmentLock.recordAnswer(answered.correct === true)
  }

  const submitTask = () => {
    if (takeaway.trim().length < 8 || !takeawayAck) return
    // 收获只在本地做「不是敷衍」的校验，不上传、不写画像。
    completeLock('task')
    setTakeaway('')
    setTakeawayOpen(false)
    setTakeawayAck(false)
  }

  const emergency = (
    <div className="study-lock-emergency">
      <div className="study-lock-emergency-copy">
        <b>紧急退出</b>
        <span>长按 1.5 秒或二次确认。退出不扣分、不写画像，下次可以重新开始。</span>
      </div>
      {confirmOpen ? (
        <div className="study-lock-confirm">
          <span>确认结束本次严格模式？</span>
          <button type="button" className="is-danger" onClick={abortLock}>确认退出</button>
          <button type="button" onClick={() => setConfirmOpen(false)}>继续学习</button>
        </div>
      ) : (
        <div className="study-lock-exit-actions">
          <button
            type="button"
            className="study-lock-hold"
            onPointerDown={startHold}
            onPointerUp={clearHold}
            onPointerLeave={clearHold}
            onPointerCancel={clearHold}
            onContextMenu={(event) => event.preventDefault()}
          >
            <LogOut size={14} /> 长按 1.5 秒退出
            {hold > 0 ? <span className="study-lock-hold-fill" style={{ width: `${hold}%` }} aria-hidden="true" /> : null}
          </button>
          <button type="button" className="study-lock-confirm-link" onClick={() => setConfirmOpen(true)}>
            改用二次确认
          </button>
        </div>
      )}
    </div>
  )

  const noticeEl = notice ? (
    <div className="study-lock-notice" role="status"><Sparkles size={13} /> {notice}</div>
  ) : null

  if (lock.status !== 'active') {
    // 完成后的成功页只在当次会话展示；刷新后已完成状态不再挡路。
    if (lock.status === 'completed' && lock.level === 'strict' && finished) {
      return (
        <div className="study-lock-overlay is-done" role="dialog" aria-modal="true" aria-label="严格模式已完成">
          <div className="study-lock-panel is-done">
            <CheckCircle2 size={40} />
            <h2>已解锁 · 严格模式完成</h2>
            <p>本次「{lock.task?.title || '当前任务'}」已完成。退出与完成都不写负面画像。</p>
            <div className="study-lock-done-actions">
              <Btn variant="primary" size="sm" onClick={() => { commitmentLock.reset(); setFinished(false); onNavigate?.('receipt') }}>
                查看学习回执
              </Btn>
              <Btn variant="ghost" size="sm" onClick={() => { commitmentLock.reset(); setFinished(false); onNavigate?.('chat') }}>
                回到对话
              </Btn>
              <Btn variant="ghost" size="sm" onClick={() => { commitmentLock.reset(); setFinished(false) }}>
                关闭
              </Btn>
            </div>
          </div>
        </div>
      )
    }
    return noticeEl
  }

  const task = lock.task

  if (lock.level === 'commit') {
    return (
      <>
        <div className="study-lock-dock is-commit">
          <span className="study-lock-dock-title"><Flame size={14} /> 承诺专注中</span>
          <span className="ui-mono">{mmss(timer.remaining)}</span>
          {confirmOpen ? (
            <span className="study-lock-dock-actions">
              <button type="button" className="is-danger" onClick={abortLock}>确认退出</button>
              <button type="button" onClick={() => setConfirmOpen(false)}>继续</button>
            </span>
          ) : (
            <button type="button" className="study-lock-dock-action" onClick={() => setConfirmOpen(true)}>结束本次</button>
          )}
        </div>
        {noticeEl}
      </>
    )
  }

  if (minimized) {
    return (
      <>
        <button type="button" className="study-lock-dock is-strict" onClick={() => setMinimized(false)}>
          <Lock size={14} />
          <span>严格模式 · {task?.title || '先选定任务'}</span>
          <small>返回锁层</small>
        </button>
        {noticeEl}
      </>
    )
  }

  if (!task) {
    return (
      <div className="study-lock-overlay" role="dialog" aria-modal="true" aria-label="严格模式：选择当前任务">
        <div className="study-lock-panel">
          <header className="study-lock-head">
            <span className="study-lock-badge"><Lock size={14} /> STRICT · 全站学习锁</span>
            <span className="ui-mono">{lock.minutes} 分钟</span>
          </header>
          <h2 className="study-lock-title">先选定这次要完成的任务</h2>
          <p className="study-lock-desc">
            任务来自伴学计划、闪卡、笔记或教练。选定后才会进入学习锁；完成它，或通过 2–3 道练习题（答对 ≥2）就能解锁。
          </p>

          <div className="study-lock-suggestions">
            {suggestions.map((item) => (
              <button key={`${item.kind}-${item.title}`} type="button" className="study-lock-suggestion" onClick={() => chooseTask(item)}>
                <Target size={13} />
                <span>{item.title}</span>
                <small>{item.kind} · {TARGET_LABELS[item.target] || item.target}</small>
              </button>
            ))}
            {!suggestions.length ? <p className="ui-muted">还没有可用的计划或笔记；直接在下面写一个任务也行。</p> : null}
          </div>

          <div className="study-lock-custom">
            <input
              className="ui-input"
              value={customTitle}
              onChange={(event) => setCustomTitle(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') addCustomTask() }}
              placeholder="或者自己写一个能做题的任务，例如：把中心极限定理学到能做题"
              aria-label="自定义当前任务"
            />
            <select className="ui-input study-lock-target" value={customTarget} onChange={(event) => setCustomTarget(event.target.value)} aria-label="去学习的目标页面">
              {Object.entries(TARGET_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <Btn size="sm" variant="primary" onClick={addCustomTask} disabled={!customTitle.trim()}>用这个任务</Btn>
          </div>

          {emergency}
        </div>
      </div>
    )
  }

  const quiz = lock.quiz || { probes: [], index: 0, answered: 0, correct: 0 }
  const passTarget = quizPassTarget(quiz)
  const passed = quiz.probes.length > 0 && quiz.correct >= passTarget
  const currentProbe = quiz.probes[quiz.index] || null
  const quizDone = quiz.probes.length > 0 && quiz.index >= quiz.probes.length
  // 严格模式不允许「刚锁上就点完成」：至少做过一题，或计时走完，才能自述完成。
  // 这是本地行为约束，不是判分；紧急退出仍然随时可用。
  const strictNeedsEvidence = lock.level === 'strict' && !timer.done && quiz.answered === 0

  return (
    <div className="study-lock-overlay" role="dialog" aria-modal="true" aria-label="严格模式学习锁">
      <div className="study-lock-panel">
        <header className="study-lock-head">
          <span className="study-lock-badge"><Lock size={14} /> STRICT · 全站学习锁</span>
          <span className="ui-mono">{mmss(timer.remaining)} · {lock.minutes} 分钟</span>
        </header>

        <div className="study-lock-current">
          <span className="ui-mono">CURRENT TASK</span>
          <b>{task.title}</b>
          <span className="study-lock-meta">
            {TARGET_LABELS[task.target] || task.target}
            {task.kind ? ` · ${task.kind}` : ''}
            {timer.done ? ' · 计时已结束，仍需完成解锁条件' : ''}
          </span>
        </div>

        <div className="study-lock-actions">
          <button type="button" className="study-lock-action is-go" onClick={goStudy}>
            <BookOpen size={20} />
            <b>去学习</b>
            <small>打开{TARGET_LABELS[task.target] || '学习页'}，锁层会收成悬浮条</small>
          </button>
          <button type="button" className="study-lock-action" onClick={startQuiz} disabled={quizBusy}>
            <Brain size={20} />
            <b>{quizBusy ? '正在出题…' : quiz.probes.length ? '换一组练习题' : '开始练习题'}</b>
            <small>3 道题，答对 2 道解锁；服务端判分</small>
          </button>
        </div>

        <p className="study-lock-desc">
          全站只保留学习入口。完成当前任务，或做完这组练习题并答对 {passTarget} 道，才会解除。
          任务完成是自我确认，需要写一句收获；练习题由服务端判分，不能只点按钮。
        </p>

        {quizError ? <div className="study-lock-error" role="alert">{quizError}</div> : null}

        {quiz.probes.length ? (
          <section className="study-lock-quiz" aria-label="解锁练习">
            <div className="study-lock-quiz-head">
              <span className="ui-mono">UNLOCK QUIZ</span>
              <span>已答 {quiz.answered}/{quiz.probes.length} · 答对 {quiz.correct}/{passTarget}</span>
            </div>
            {passed ? (
              <div className="study-lock-pass">
                <CheckCircle2 size={20} />
                <div>
                  <b>已答对 {quiz.correct} 道，满足解锁条件</b>
                  <span>这是服务端判分的结果，不是点击通过。</span>
                </div>
                <Btn variant="primary" size="sm" onClick={() => completeLock('quiz')}>解锁并结束严格模式</Btn>
              </div>
            ) : currentProbe ? (
              <GradedProbeCard key={currentProbe.quizId} probe={currentProbe} onResult={onQuizResult} onTeachMe={() => { setMinimized(true); onNavigate?.('chat') }} />
            ) : quizDone ? (
              <div className="study-lock-quiz-fail">
                <b>这一组答对 {quiz.correct}/{quiz.probes.length}，还差一点</b>
                <span>不是失败，只是还没到解锁线。可以再练一组，或者用完成任务解锁。</span>
                <div className="ui-row">
                  <Btn size="sm" variant="primary" onClick={startQuiz} disabled={quizBusy}>再练一组</Btn>
                  <Btn size="sm" variant="ghost" onClick={() => setTakeawayOpen(true)}>改用完成任务</Btn>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="study-lock-taskdone">
          {!takeawayOpen ? (
            <button type="button" className="study-lock-taskdone-toggle" onClick={() => setTakeawayOpen(true)}>
              我已完成当前任务 · 用一句话说明收获
            </button>
          ) : (
            <div className="study-lock-taskdone-form">
              <label htmlFor="study-lock-takeaway">写下你完成了什么、学会了什么（至少 8 个字，只在本机校验，不上传）</label>
              <textarea
                id="study-lock-takeaway"
                className="ui-input"
                rows={3}
                value={takeaway}
                onChange={(event) => setTakeaway(event.target.value)}
                placeholder="例如：我能独立写出中心极限定理的条件，并做对一道近似概率题。"
              />
              <label className="study-lock-ack">
                <input type="checkbox" checked={takeawayAck} onChange={(event) => setTakeawayAck(event.target.checked)} />
                我确实完成了当前任务；这条自述不写入画像。
              </label>
              <div className="ui-row">
                <Btn size="sm" variant="primary" onClick={submitTask} disabled={takeaway.trim().length < 8 || !takeawayAck || strictNeedsEvidence}>
                  完成并解锁
                </Btn>
                <Btn size="sm" variant="ghost" onClick={() => setTakeawayOpen(false)}>先不提交</Btn>
              </div>
              {strictNeedsEvidence ? (
                <p className="study-lock-meta" role="status">
                  严格模式需要先做一题，或等计时走完，才能用自述完成解锁；这不是判分，只是防止刚锁上就点完成。
                </p>
              ) : null}
            </div>
          )}
        </section>

        {emergency}
      </div>
    </div>
  )
}