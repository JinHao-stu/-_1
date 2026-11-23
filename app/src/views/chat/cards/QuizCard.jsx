import React, { useState } from 'react'
import { motion } from 'framer-motion'
// bits：SpringCheck{checked,onChange,label} / PeekRating{value,onChange}
import SpringCheck from '../../../components/bits/micro/SpringCheck.jsx'
import PeekRating from '../../../components/bits/micro/PeekRating.jsx'
import StatusMark from '../../../components/bits/micro/StatusMark.jsx'

// ============================================================
// 探针小测卡（§5.2 quiz）：卡点诊断引擎的最小验证
// 答对 → SpringCheck 点亮 + PeekRating 自评入口（自评优先，D8）
// 答错 → 微震 + K1–K8 归因标签 + 「讲给我」快捷按钮（接入四模式）
// 选中正确即锁定；答错允许换一个再试（演示环境降低挫败感）
// ============================================================
const LETTERS = ['A', 'B', 'C', 'D']

export default function QuizCard({ quiz, onPassed, onTeachMe }) {
  const [picked, setPicked] = useState(null) // 已选中的错误选项（展示反馈）
  const [correctIdx, setCorrectIdx] = useState(null) // 答对锁定的选项下标
  const [shakeIdx, setShakeIdx] = useState(null)
  const [selfRating, setSelfRating] = useState(0)

  const locked = correctIdx !== null

  const pick = (i) => {
    if (locked) return
    const opt = quiz.options[i]
    if (opt.correct) {
      setCorrectIdx(i) // 选中即锁定
      setPicked(null)
      // 留 600ms 让 SpringCheck 完成勾画，再通知会话继续
      setTimeout(() => onPassed?.(), 600)
    } else {
      setPicked(i)
      setShakeIdx(i)
      setTimeout(() => setShakeIdx(null), 450)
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
        {quiz.question}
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
              <span style={{ fontSize: 14, color: 'var(--ink-0)', lineHeight: 1.55 }}>{opt.text}</span>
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
              {quiz.options[picked].feedback}
            </p>
          </div>
          <button
            onClick={() => onTeachMe?.()}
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
    </div>
  )
}
