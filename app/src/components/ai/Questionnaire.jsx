import React, { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, RotateCcw } from 'lucide-react'
import { MathText } from '../../lib/math.jsx'
import './ai.css'

/**
 * 问卷卡：一次一题，答完再下一题。
 * 只记录用户选择，不自动判分、不伪造“通过”；完成后可手动查看参考解析。
 */
export default function Questionnaire({ items, title = '检查理解', onComplete, className = '' }) {
  const list = useMemo(() => {
    const raw = Array.isArray(items) ? items : (items ? [items] : [])
    return raw.map((item, index) => ({
      id: item?.id || `q_${index}`,
      question: String(item?.question || item?.title || '').trim(),
      options: (Array.isArray(item?.options) ? item.options : [item?.options])
        .map((option) => (typeof option === 'string' ? { text: option } : option))
        .filter((option) => option && option.text)
        .map((option) => ({ text: String(option.text), feedback: option.feedback ? String(option.feedback) : '' })),
      explain: String(item?.explain || item?.explanation || '').trim(),
      answer: Number.isInteger(item?.answer) ? item.answer : null,
    })).filter((item) => item.question && item.options.length >= 2)
  }, [items])

  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState({})
  const [done, setDone] = useState(false)
  const [showExplain, setShowExplain] = useState(false)

  useEffect(() => {
    setIndex(0)
    setAnswers({})
    setDone(false)
    setShowExplain(false)
  }, [list.length, list[0]?.question])

  if (!list.length) return null

  const current = list[Math.min(index, list.length - 1)]
  const selected = answers[index]
  const graded = list.filter((item) => item.answer !== null)
  const correctCount = list.reduce((sum, item, itemIndex) => (item.answer !== null && answers[itemIndex] === item.answer ? sum + 1 : sum), 0)

  const next = () => {
    if (selected === undefined) return
    if (index >= list.length - 1) {
      setDone(true)
      onComplete?.({
        answers: list.map((item, itemIndex) => ({ id: item.id, question: item.question, choice: answers[itemIndex] ?? null })),
        correct: correctCount,
        total: graded.length,
      })
      return
    }
    setIndex((value) => value + 1)
  }

  const reset = () => {
    setIndex(0)
    setAnswers({})
    setDone(false)
    setShowExplain(false)
  }

  return (
    <section className={`ai-questionnaire ${className}`.trim()} aria-label={title}>
      <header className="ai-questionnaire-head">
        <span className="ai-questionnaire-kicker">QUESTIONNAIRE · 一次一题</span>
        <span className="ai-questionnaire-count">{done ? `${list.length}/${list.length}` : `${index + 1}/${list.length}`}</span>
      </header>

      {done ? (
        <div className="ai-questionnaire-done">
          <div className="ai-questionnaire-done-title"><Check size={14} /> 已完成 {list.length} 题</div>
          <p className="ai-questionnaire-note">
            {graded.length ? `本机即时判分：答对 ${correctCount} / ${graded.length}。用于自查，不会直接写入掌握度。` : '这些题没有提供参考答案，你的选择已记录在本机，可对照解析自查。'}
          </p>
          <ol className="ai-questionnaire-summary">
            {list.map((item, itemIndex) => (
              <li key={item.id} className={item.answer === null ? '' : answers[itemIndex] === item.answer ? 'is-correct' : 'is-wrong'}>
                <span className="ai-questionnaire-summary-q">{item.question}</span>
                <span className="ai-questionnaire-summary-a">
                  你的选择：{item.options[answers[itemIndex]]?.text || '未作答'}
                  {item.answer !== null ? (answers[itemIndex] === item.answer ? ' · 正确' : ` · 正确答案：${item.options[item.answer]?.text || String.fromCharCode(65 + item.answer)}`) : ''}
                </span>
                {item.options[answers[itemIndex]]?.feedback ? (
                  <span className="ai-questionnaire-summary-feedback">{item.options[answers[itemIndex]].feedback}</span>
                ) : null}
              </li>
            ))}
          </ol>
          <div className="ai-questionnaire-actions">
            <button type="button" className="ai-questionnaire-ghost" onClick={reset}>
              <RotateCcw size={12} /> 重新作答
            </button>
            {list.some((item) => item.explain) ? (
              <button type="button" className="ai-questionnaire-ghost" onClick={() => setShowExplain((value) => !value)}>
                {showExplain ? '收起参考解析' : '查看参考解析'}
              </button>
            ) : null}
          </div>
          {showExplain ? (
            <div className="ai-questionnaire-explain">
              {list.map((item, itemIndex) => item.explain ? (
                <div key={item.id}>
                  <b>第 {itemIndex + 1} 题</b>
                  <p>{item.explain}</p>
                </div>
              ) : null)}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="ai-questionnaire-body">
          <div className="ai-questionnaire-progress" aria-hidden="true">
            <i style={{ width: `${((index + (selected === undefined ? 0 : 1)) / list.length) * 100}%` }} />
          </div>
          <div className="ai-questionnaire-question"><MathText text={current.question} /></div>
          <div className="ai-questionnaire-options" role="radiogroup" aria-label="选项">
            {current.options.map((option, optionIndex) => (
              <button
                key={optionIndex}
                type="button"
                role="radio"
                aria-checked={selected === optionIndex}
                className={`ai-questionnaire-option${selected === optionIndex ? ' is-selected' : ''}`}
                onClick={() => setAnswers((prev) => ({ ...prev, [index]: optionIndex }))}
              >
                <span className="ai-questionnaire-letter">{String.fromCharCode(65 + optionIndex)}</span>
                <span className="ai-questionnaire-option-text"><MathText text={option.text} /></span>
              </button>
            ))}
          </div>
          <div className="ai-questionnaire-actions">
            <button type="button" className="ai-questionnaire-ghost" onClick={() => setIndex((value) => Math.max(0, value - 1))} disabled={index === 0}>
              <ArrowLeft size={12} /> 上一题
            </button>
            <span className="ai-questionnaire-spacer" />
            <button type="button" className="ai-questionnaire-primary" onClick={next} disabled={selected === undefined}>
              {index >= list.length - 1 ? '完成' : '下一题'} <ArrowRight size={12} />
            </button>
          </div>
        </div>
      )}
    </section>
  )
}