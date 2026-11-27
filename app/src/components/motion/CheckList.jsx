import React, { useMemo, useState } from 'react'
import './CheckList.css'

function RollingNumber({ value, className = '' }) {
  const digits = String(Math.max(0, Math.floor(Number(value) || 0))).split('')
  return (
    <span className={`cl-roll ${className}`.trim()} aria-hidden="true">
      {digits.map((digit, index) => (
        <span className="cl-digit" key={`${digits.length}-${index}`}>
          <span className="cl-digit-track" style={{ transform: `translateY(-${Number(digit)}em)` }}>
            {'0123456789'.split('').map((number) => <span key={number}>{number}</span>)}
          </span>
        </span>
      ))}
    </span>
  )
}

/**
 * CheckList — 勾选时方框弹跳、对勾描边、删除线从左到右、计数滚动。
 *
 * 用法：
 *   <CheckList
 *     items={[{ id: 'a', label: '复盘昨天的错题', checked: true }]}
 *     onToggle={(id, next) => toggle(id, next)}
 *   />
 */
export default function CheckList({ items = [], onToggle, title = '今日清单', className = '' }) {
  const [message, setMessage] = useState('')
  const list = Array.isArray(items) ? items : []
  const done = useMemo(
    () => list.filter((item) => (item.checked ?? item.done ?? false)).length,
    [list],
  )
  const total = list.length
  const percent = total ? Math.round((done / total) * 100) : 0

  if (!list.length) return null

  const toggle = (item, next) => {
    setMessage(`${next ? '已勾选' : '已取消'} ${item.label || ''}，完成 ${next ? done + 1 : Math.max(0, done - 1)}/${total}`)
    onToggle?.(item.id, next)
  }

  return (
    <div className={`checklist ${className}`.trim()}>
      <div className="cl-head">
        <span className="cl-title">{title}</span>
        <span className="cl-count">
          <span className="motion-sr-only">完成 {done} / {total}</span>
          <RollingNumber value={done} className="cl-count-done" />
          <span className="cl-count-sep">/</span>
          <RollingNumber value={total} />
          <span className="cl-count-sub">完成</span>
        </span>
      </div>
      <div className="cl-progress" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </div>
      <ul className="cl-list" role="list">
        {list.map((item) => {
          const checked = Boolean(item.checked ?? item.done ?? false)
          return (
            <li key={item.id} className="cl-item">
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                className={`cl-row${checked ? ' is-checked' : ''}`}
                onClick={() => toggle(item, !checked)}
              >
                <span className="cl-box" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none">
                    <path d="M5 12.6l4.2 4.2L19 7.2" pathLength="1" />
                  </svg>
                </span>
                <span className="cl-label">
                  <span className="cl-label-text">{item.label}</span>
                  <span className="cl-strike" aria-hidden="true" />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <span className="motion-sr-only" aria-live="polite">{message}</span>
    </div>
  )
}