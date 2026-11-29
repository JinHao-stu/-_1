import React, { useMemo } from 'react'
import './motion.css'

// 密码强度：四格进度 + 一句人话建议。
// 只用于"设置新密码"，登录时给强度打分没有意义。
function scoreOf(value) {
  const text = String(value || '')
  if (!text) return { score: 0, tips: [] }
  let score = 0
  if (text.length >= 8) score += 1
  if (text.length >= 12) score += 1
  if (/[a-z]/.test(text) && /[A-Z]/.test(text)) score += 1
  if (/\d/.test(text)) score += 1
  if (/[^A-Za-z0-9]/.test(text)) score += 1
  const tips = []
  if (text.length < 12) tips.push('再长一点（12 位以上）')
  if (!/\d/.test(text)) tips.push('加数字')
  if (!/[^A-Za-z0-9]/.test(text)) tips.push('加符号')
  if (!/[A-Z]/.test(text) || !/[a-z]/.test(text)) tips.push('大小写混用')
  return { score: Math.min(4, score), tips: tips.slice(0, 2) }
}

const LABELS = ['太弱', '偏弱', '一般', '较强', '很强']

export default function PasswordStrength({ value = '' }) {
  const { score, tips } = useMemo(() => scoreOf(value), [value])
  if (!value) return null
  return (
    <div className="coisle-pass" data-score={score} aria-live="polite">
      <div className="coisle-pass-bars" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <i key={i} className={i < score ? 'is-on' : ''} style={{ '--i': i }} />
        ))}
      </div>
      <div className="coisle-pass-row">
        <span className="coisle-pass-label">{LABELS[score]}</span>
        {tips.length ? <span className="coisle-pass-tip">建议：{tips.join('、')}</span> : <span className="coisle-pass-tip">可以用</span>}
      </div>
    </div>
  )
}
