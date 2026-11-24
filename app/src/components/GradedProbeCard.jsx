import React, { useState } from 'react'
import { CheckCircle2, XCircle } from 'lucide-react'
import { answerAssessment } from '../lib/api.js'
import { MathText } from '../lib/math.jsx'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

export default function GradedProbeCard({ probe, onResult, onTeachMe }) {
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  if (!probe) return null
  const submit = async (optionId) => {
    if (busy || result) return
    setPicked(optionId)
    setBusy(true)
    setError('')
    try {
      const requestId = `aa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
      const answered = await answerAssessment({ quizId: probe.quizId, optionId, requestId })
      setResult(answered)
      onResult?.(answered)
    } catch (err) {
      setError(err.message || '提交失败，请重试')
      setPicked('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="graded-probe" aria-label="主动考核">
      <header><span className="ui-mono">ACTIVE RECALL · 主动考核</span>{probe.topic ? <small>{probe.topic}</small> : null}</header>
      <p className="serif-display"><MathText text={probe.question} /></p>
      <div className="graded-options">
        {probe.options.map((option, index) => {
          const correct = result?.correctOptionId === option.id
          const chosenWrong = result && picked === option.id && !result.correct
          return (
            <button
              key={option.id}
              type="button"
              disabled={busy || Boolean(result)}
              className={`graded-option${correct ? ' is-correct' : ''}${chosenWrong ? ' is-wrong' : ''}${picked === option.id ? ' is-picked' : ''}`}
              onClick={() => submit(option.id)}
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
      ) : <div className="graded-hint">先选择答案，提交后才会显示反馈与解析。</div>}
    </section>
  )
}