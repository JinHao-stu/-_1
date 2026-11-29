import React, { useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Check, Send, X } from 'lucide-react'
import './kit.css'

const GAP = 28
const MAX = 5
const emailOk = (value) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(value || '').trim())
const initials = (email) => String(email || '?').split('@')[0].split(/[._-]/).map((part) => part.slice(0, 1)).join('').slice(0, 2).toUpperCase()

/**
 * Invite People · 移植自 designbookmark invite-people
 * 地址离开发送按钮后成为圆脸，滑到队首（队列弹簧 260/24），旧脸依次右移；
 * 超过 5 张折叠成 +N。悬停脸抬起、出现删除叉。用于分享对话 / 邀请协作者（本机记录）。
 */
export default function InvitePeople({
  title = '邀请协作者',
  value = [],
  onChange,
  placeholder = 'name@example.com',
  note = '仅写入本机分享草稿，不会发送邮件。',
  className = '',
}) {
  const reduce = useReducedMotion()
  const [draft, setDraft] = useState('')
  const [bad, setBad] = useState(false)
  const [sent, setSent] = useState(false)
  const [hover, setHover] = useState(null)
  const list = Array.isArray(value) ? value : []
  const shown = list.slice(0, MAX)
  const extra = Math.max(0, list.length - MAX)

  const invite = () => {
    const v = draft.trim()
    if (!emailOk(v)) {
      setBad(true)
      setTimeout(() => setBad(false), 700)
      return
    }
    if (!list.some((item) => item.toLowerCase() === v.toLowerCase())) onChange?.([...list, v])
    setDraft('')
    setSent(true)
    setTimeout(() => setSent(false), 1500)
  }
  const remove = (email) => onChange?.(list.filter((item) => item !== email))

  return (
    <div className={`mk-root mk-invite ${className}`.trim()}>
      <div className="mk-invite-head">
        <b>{title}</b>
        <span className="mk-invite-cnt">{hover ? `移除 ${initials(hover)}` : `${list.length} 人`}</span>
      </div>
      <div className="mk-invite-stack">
        <AnimatePresence initial={false}>
          {shown.map((email, index) => (
            <motion.button
              key={email}
              type="button"
              className="mk-invite-face mk-btn"
              style={{ zIndex: 20 - index }}
              initial={reduce ? false : { x: -24, scale: 0.4, opacity: 0 }}
              animate={{ x: index * GAP, y: hover === email ? -5 : 0, scale: hover === email ? 1.06 : 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: index === 0 ? 520 : 260, damping: index === 0 ? 16 : 24 }}
              onMouseEnter={() => setHover(email)}
              onMouseLeave={() => setHover(null)}
              onClick={() => remove(email)}
              aria-label={`${email}，点击移除`}
              title={email}
            >
              <span className="av">{initials(email)}</span>
              <motion.span
                style={{ position: 'absolute', inset: 2, borderRadius: '50%', background: 'rgba(20,16,26,0.55)', display: 'grid', placeItems: 'center', color: '#fff' }}
                animate={{ opacity: hover === email ? 1 : 0 }}
              >
                <X size={11} />
              </motion.span>
            </motion.button>
          ))}
        </AnimatePresence>
        {extra ? (
          <motion.span
            className="mk-invite-more"
            style={{ left: MAX * GAP }}
            initial={reduce ? false : { scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 520, damping: 16 }}
          >
            +{extra}
          </motion.span>
        ) : null}
      </div>
      <motion.div className={`mk-invite-form${bad ? ' is-bad' : ''}`} animate={bad ? { x: [0, -6, 5, -3, 0] } : { x: 0 }} transition={{ duration: 0.36 }}>
        <input
          value={draft}
          onChange={(event) => { setDraft(event.target.value); setBad(false) }}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); invite() } }}
          placeholder={placeholder}
          aria-label="邀请邮箱"
          inputMode="email"
        />
        <button type="button" className={`mk-invite-go mk-btn${sent ? ' is-sent' : ''}`} onClick={invite}>
          {sent ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Check size={12} /> 已加入</span> : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Send size={12} /> 邀请</span>}
        </button>
      </motion.div>
      {note ? <div className="mk-tags-help">{note}</div> : null}
    </div>
  )
}