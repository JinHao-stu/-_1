import React, { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Eye, EyeOff } from 'lucide-react'
import './kit.css'

const COLORS = ['var(--sem-warn)', 'var(--sem-learning)', 'var(--sem-unverified)', 'var(--sem-mastered)']
const WORDS = ['太短', '偏弱', '一般', '良好', '很强']

function rate(value) {
  const p = String(value || '')
  if (p.length < 6) return 0
  let score = 1
  if (p.length >= 8 && /[a-z]/.test(p) && /[A-Z]/.test(p)) score += 1
  if (/\d/.test(p)) score += 1
  if (/[^A-Za-z0-9]/.test(p) && p.length >= 10) score += 1
  return score
}

/**
 * Password Strength · 移植自 designbookmark password-strength
 * 四段条依次填满（每段 260/24 弹簧，60ms 错峰），颜色从红走到绿；
 * 眼睛按钮按下时斜线自绘、瞳孔收缩。用于分享对话的可选访问口令。
 */
export default function PasswordStrength({
  label = '校验码（可选，不是密码）',
  value = '',
  onChange,
  placeholder = '留空则不设；拿到链接的人都能看到全文',
  className = '',
}) {
  const reduce = useReducedMotion()
  const [shown, setShown] = useState(false)
  const score = rate(value)
  const color = COLORS[Math.max(0, Math.min(3, score - 1))]
  return (
    <div className={`mk-root mk-pass ${className}`.trim()}>
      <div className="mk-pass-lab">{label}</div>
      <div className="mk-pass-field">
        <input
          type={shown ? 'text' : 'password'}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange?.(event.target.value)}
          autoComplete="new-password"
          aria-label={label}
        />
        <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? '隐藏口令' : '显示口令'} aria-pressed={shown}>
          {shown ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>
      </div>
      <div className="mk-pass-bars" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
          <i key={index}>
            <motion.b
              initial={false}
              animate={{ width: index < score ? '100%' : '0%', backgroundColor: color }}
              transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24, delay: index * 0.06 }}
            />
          </i>
        ))}
      </div>
      <div className="mk-pass-foot">
        <motion.span
          className="mk-pass-word"
          key={score}
          initial={reduce ? false : { y: 5, opacity: 0 }}
          animate={{ y: 0, opacity: 1, color: value ? color : 'var(--mk-muted)' }}
          transition={{ type: 'spring', stiffness: 300, damping: 24 }}
        >
          {value ? WORDS[score] : '未设置校验码'}
        </motion.span>
        <span>{value ? '仅用于本机分享卡片，不上传' : '建议 12 位以上'}</span>
      </div>
    </div>
  )
}