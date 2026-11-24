import React, { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
// bits：SpringCheck{checked,onChange,label} / PeekRating{value,onChange}
import SpringCheck from '../../../components/bits/micro/SpringCheck.jsx'
import PeekRating from '../../../components/bits/micro/PeekRating.jsx'
import StatusMark from '../../../components/bits/micro/StatusMark.jsx'
import RuntimeBoundary from '../../../components/RuntimeBoundary.js'
import { MathText } from '../../../lib/math.jsx'
import { normalizeCardEntries } from '../../../lib/ai.js'

// ============================================================
// 探针小测卡（§5.2 quiz）：卡点诊断引擎的最小验证
// 答对 → SpringCheck 点亮 + PeekRating 自评入口（自评优先，D8）
// 答错 → 微震 + K1–K8 归因标签 + 「讲给我」快捷按钮（接入四模式）
// 选中正确即锁定；答错允许换一个再试（演示环境降低挫败感）
// ============================================================
const LETTERS = ['A', 'B', 'C', 'D']

function QuizCardContent({ quiz: rawQuiz, onPassed, onTeachMe, onOutcome }) {
  const quiz = normalizeCardEntries([rawQuiz])[0]
  const [picked, setPicked] = useState(null)
  const [correctIdx, setCorrectIdx] = useState(null)
  const [shakeIdx, setShakeIdx] = useState(null)
  const [selfRating, setSelfRating] = useState(0)
  const [lastOutcome, setLastOutcome] = useState(null)
  const [saveState, setSaveState] = useState('')
  const [saveError, setSaveError] = useState('')
  const mountedRef = useRef(true)
  const correctStartedRef = useRef(false)
  const passedRef = useRef(false)
  const savingRef = useRef(false)
  const passTimerRef = useRef(null)
  const shakeTimerRef = useRef(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimeout(passTimerRef.current)
      clearTimeout(shakeTimerRef.current)
    }
  }, [])

  if (!quiz) return null
  const locked = correctIdx !== null

  const reportOutcome = (correct, retry = false) => {
    if (savingRef.current || (!retry && correct && correctStartedRef.current)) return
    if (correct) correctStartedRef.current = true
    savingRef.current = true
    const requestId = retry && lastOutcome?.requestId
      ? lastOutcome.requestId
      : `qo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    setLastOutcome({ correct, requestId })
    setSaveState('saving')
    setSaveError('')
    Promise.resolve().then(() => typeof onOutcome === 'function' ? onOutcome(correct, requestId) : null).then(() => {
      if (!mountedRef.current) return
      savingRef.current = false
      setSaveState('saved')
      if (!correct || passedRef.current) return
      passedRef.current = true
      passTimerRef.current = setTimeout(() => {
        if (mountedRef.current && typeof onPassed === 'function') onPassed()
      }, 600)
    }).catch((error) => {
      if (!mountedRef.current) return
      savingRef.current = false
      setSaveState('error')
      setSaveError(error?.message || '学习结果保存失败')
    })
  }

  const pick = (i) => {
    if (locked || savingRef.current) return
    const opt = quiz.options[i]
    if (opt.correct) {
      setCorrectIdx(i)
      setPicked(null)
      reportOutcome(true)
    } else {
      setPicked(i)
      setShakeIdx(i)
      clearTimeout(shakeTimerRef.current)
      shakeTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setShakeIdx(null)
      }, 450)
      reportOutcome(false)
    }
  }

  return (
    <div
      style={{
        width: '100%', borderRadius: 'var(--r-soft)',
        background: 'var(--bg-1)', border: '1px solid var(--line-strong)',
        boxShadow: 'var(--shadow-md)', padding: '16px 18px',
      }}
    >
      {/* 卡头 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
          PROBE · 最小探针
        </span>
        <StatusMark status="Real" />
      </div>

      {/* 题干（衬线） */}
      <p className="serif-display" style={{ fontSize: 17, lineHeight: 1.5, color: 'var(--ink-0)', marginBottom: 14 }}>
        <MathText text={quiz.question} />
      </p>

      {/* 选项行（--r-squircle） */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {quiz.options.map((opt, i) => {
          const isCorrect = correctIdx === i
          const isWrongPicked = picked === i
          return (
            <motion.button
              key={i}
              onClick={() => pick(i)}
              className={shakeIdx === i ? 'coisle-shake' : undefined}
              animate={{ x: shakeIdx === i ? undefined : 0 }}
              disabled={locked}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left',
                padding: '10px 14px', borderRadius: 'var(--r-squircle)',
                border: `1px solid ${
                  isCorrect ? 'var(--sem-mastered)'
                  : isWrongPicked ? 'var(--sem-warn)'
                  : 'var(--line)'}`,
                background: isCorrect
                  ? 'var(--sem-mastered-soft)'
                  : isWrongPicked ? 'var(--sem-warn-soft)' : 'var(--bg-glass)',
                cursor: locked ? 'default' : 'pointer',
                opacity: locked && !isCorrect ? 0.55 : 1,
                transition: 'border-color var(--t-fast), background var(--t-fast), opacity var(--t-fast)',
              }}
            >
              <span
                style={{
                  flex: 'none', width: 24, height: 24, borderRadius: '50%',
                  display: 'grid', placeItems: 'center',
                  border: '1px solid var(--line-strong)', fontSize: 12,
                  color: 'var(--ink-1)', fontFamily: 'var(--font-mono)',
                }}
              >
                {LETTERS[i]}
              </span>
              <span style={{ fontSize: 14, color: 'var(--ink-0)', lineHeight: 1.55 }}><MathText text={opt.text} /></span>
            </motion.button>
          )
        })}
      </div>

      {/* 答错反馈：K 归因标签 + 「讲给我」快捷按钮（接入四模式） */}
      {picked !== null && !locked && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          style={{
            marginTop: 12, padding: '10px 14px', borderRadius: 'var(--r-squircle)',
            background: 'var(--sem-warn-soft)', border: '1px solid var(--sem-warn)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
          }}
        >
          <div>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--sem-warn)' }}>
              {quiz.kTag}
            </span>
            <p style={{ fontSize: 13, color: 'var(--ink-1)', marginTop: 2 }}>
              <MathText text={quiz.options[picked].feedback} />
            </p>
          </div>
          <button
            onClick={() => { if (typeof onTeachMe === 'function') onTeachMe() }}
            style={{
              flex: 'none', fontSize: 12, padding: '6px 14px', borderRadius: 'var(--r-pill)',
              border: '1px solid var(--accent)', background: 'var(--accent-soft)',
              color: 'var(--accent)', cursor: 'pointer', whiteSpace: 'nowrap',
            }}
          >
            用「讲给我」重讲
          </button>
        </motion.div>
      )}

      {/* 答对：SpringCheck + PeekRating 自评（自评与 AI 评估并列，自评优先） */}
      {locked && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          style={{
            marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
          }}
        >
          <SpringCheck checked onChange={() => {}} label="探针通过 · 口径已对齐" />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>自评掌握度</span>
            <PeekRating
              value={selfRating}
              onChange={(v) => setSelfRating(v)}
            />
          </div>
        </motion.div>
      )}

      {typeof onOutcome === 'function' && saveState ? (
        <div role={saveState === 'error' ? 'alert' : 'status'} className="ui-row" style={{ marginTop: 10, fontSize: 12, color: saveState === 'error' ? 'var(--sem-warn)' : 'var(--ink-2)' }}>
          <span>{saveState === 'saving' ? '正在保存学习结果…' : saveState === 'saved' ? '本次作答已处理' : saveError}</span>
          {saveState === 'error' && lastOutcome ? (
            <button type="button" className="msg-action" disabled={savingRef.current} onClick={() => reportOutcome(lastOutcome.correct, true)}>重试保存</button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export default function QuizCard(props) {
  const question = typeof props.quiz?.question === 'string' ? props.quiz.question : ''
  return (
    <RuntimeBoundary label="探针小测卡" resetKey={question}>
      <QuizCardContent {...props} />
    </RuntimeBoundary>
  )
}
