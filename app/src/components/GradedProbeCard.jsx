import React, { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Timer, XCircle } from 'lucide-react'
import { answerAssessment } from '../lib/api.js'
import { MathText } from '../lib/math.jsx'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

export default function GradedProbeCard({ probe, onResult, onTeachMe }) {
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const requestIdRef = useRef('')
  const timeLimit = Number(probe?.timeLimitSec) || 0
  const serverDeadline = Number(probe?.deadlineAt) || 0
  const [started, setStarted] = useState(!timeLimit)
  const [startedAt, setStartedAt] = useState(0)
  const deadline = started && timeLimit && startedAt
    ? Math.min(startedAt + timeLimit * 1000, serverDeadline || Infinity)
    : 0
  const [remaining, setRemaining] = useState(() => (deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0))
  const expired = Boolean(started && deadline && remaining <= 0 && !result)

  useEffect(() => {
    if (!deadline || result) return undefined
    const tick = () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [deadline, result])

  const begin = () => {
    if (started) return
    setStartedAt(Date.now())
    setStarted(true)
  }

  if (!probe) return null
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0')
  const ss = String(remaining % 60).padStart(2, '0')
  const submit = async (optionId) => {
    if (busy || result || expired) return
    setPicked(optionId)
    setBusy(true)
    setError('')
    try {
      if (!requestIdRef.current) requestIdRef.current = `aa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
      const requestId = requestIdRef.current
      const answered = await answerAssessment({ quizId: probe.quizId, optionId, requestId })
      setResult(answered)
      onResult?.(answered)
    } catch (err) {
      setError(err.message || '提交失败，请重试')
      if (err?.code === 'ASSESSMENT_EXPIRED') setRemaining(0)
      setPicked('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={`graded-probe${expired ? ' is-expired' : ''}`} aria-label="主动考核">
      <header>
        <span className="ui-mono">ACTIVE RECALL · 主动考核</span>
        <span className="graded-head-meta">
          {started && deadline ? <span className="graded-timer" aria-live="polite"><Timer size={11} /> {mm}:{ss}</span> : null}
          {probe.topic ? <small>{probe.topic}</small> : null}
        </span>
      </header>
      <p className="serif-display"><MathText text={probe.question} /></p>
      {timeLimit && !started ? (
        <div className="graded-ready">
          <span>先读完上面的讲解，准备好了再开始；计时开始前不会扣时间。</span>
          <button type="button" onClick={begin}>准备好了 · 开始作答（{Math.round(timeLimit / 60)} 分钟）</button>
        </div>
      ) : null}
      <div className={`graded-options${timeLimit && !started ? ' is-waiting' : ''}`}>
        {probe.options.map((option, index) => {
          const correct = result?.correctOptionId === option.id
          const chosenWrong = result && picked === option.id && !result.correct
          return (
            <button
              key={option.id}
              type="button"
              disabled={busy || Boolean(result) || expired || (timeLimit > 0 && !started && false)}
              className={`graded-option${correct ? ' is-correct' : ''}${chosenWrong ? ' is-wrong' : ''}${picked === option.id ? ' is-picked' : ''}`}
              onClick={() => { if (timeLimit && !started) begin(); submit(option.id) }}
            >
              <span>{LETTERS[index] || index + 1}</span>
              <MathText text={option.text} />
              {correct ? <CheckCircle2 size={15} /> : chosenWrong ? <XCircle size={15} /> : null}
            </button>
          )
        })}
      </div>
      {busy ? <div className="ui-muted">正在评分…</div> : null}
      {error ? <div className="result-line err" role="alert">{error}</div> : null}
      {result ? (
        <div className={`graded-result${result.correct ? ' is-correct' : ' is-wrong'}`} role="status">
          <b>{result.correct ? '答对了' : '这次没有答对'}</b>
          {result.feedback ? <p><MathText text={result.feedback} /></p> : null}
          {result.explain ? <details><summary>查看解析</summary><p><MathText text={result.explain} /></p></details> : null}
          {!result.correct && onTeachMe ? <button type="button" onClick={onTeachMe}>讲给我</button> : null}
        </div>
      ) : expired ? (
        <div className="graded-hint">答题时间已到。为防止偷看答案，本题不会直接揭示解析；告诉 AI「再来一道」即可换题。</div>
      ) : <div className="graded-hint">先选择答案，提交后才会显示反馈与解析{started && deadline ? '；计时结束前提交才有效' : '。'}</div>}
    </section>
  )
}