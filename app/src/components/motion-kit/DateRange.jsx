import React, { useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import './kit.css'

const WEEK = ['一', '二', '三', '四', '五', '六', '日']
const DAY = 86400000
const startOfDay = (date) => { const d = new Date(date); d.setHours(0, 0, 0, 0); return d }
const keyOf = (date) => { const d = startOfDay(date); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/**
 * DateRange · 移植自 designbookmark date-range（snap + fade）
 * 先选入住、再选离店；候选中浅色带即时跟随，确认时整条带淡入（0.19s，
 * cubic-bezier 与源码一致）；月份横向滑动。用于对话历史按日期筛选。
 */
export default function DateRange({
  value,
  onChange,
  monthsBefore = 6,
  monthsAfter = 2,
  className = '',
}) {
  const reduce = useReducedMotion()
  const today = useMemo(() => startOfDay(Date.now()), [])
  const [cursor, setCursor] = useState(() => {
    const d = value?.start ? new Date(value.start) : new Date()
    d.setDate(1); d.setHours(0, 0, 0, 0); return d
  })
  const [hover, setHover] = useState(null)
  const start = value?.start || null
  const end = value?.end || null

  const minMonth = useMemo(() => { const d = new Date(today); d.setMonth(d.getMonth() - monthsBefore); d.setDate(1); return d }, [today, monthsBefore])
  const maxMonth = useMemo(() => { const d = new Date(today); d.setMonth(d.getMonth() + monthsAfter); d.setDate(1); return d }, [today, monthsAfter])
  const canPrev = cursor > minMonth
  const canNext = cursor < maxMonth

  const days = useMemo(() => {
    const first = new Date(cursor)
    const offset = (first.getDay() + 6) % 7
    const count = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate()
    return { offset, count }
  }, [cursor])

  const pick = (date) => {
    const key = keyOf(date)
    if (!start || (start && end)) {
      onChange?.({ start: key, end: null })
      setHover(null)
      return
    }
    if (key < start) { onChange?.({ start: key, end: null }); return }
    onChange?.({ start, end: key })
    setHover(null)
  }

  const shift = (delta) => {
    const d = new Date(cursor); d.setMonth(d.getMonth() + delta); d.setDate(1); d.setHours(0, 0, 0, 0)
    if (d < minMonth || d > maxMonth) return
    setCursor(d)
  }

  const previewEnd = end || (hover && start && hover >= start ? hover : null)
  const nights = start && end ? Math.round((new Date(`${end}T00:00:00`) - new Date(`${start}T00:00:00`)) / DAY) : 0

  return (
    <div className={`mk-root mk-range ${className}`.trim()}>
      <div className="mk-range-head">
        <span className="mk-range-title">{cursor.getFullYear()} 年 {cursor.getMonth() + 1} 月</span>
        <div className="mk-range-nav">
          <button type="button" className="mk-range-arrow mk-btn" onClick={() => shift(-1)} disabled={!canPrev} aria-label="上个月"><ChevronLeft size={13} /></button>
          <button type="button" className="mk-range-arrow mk-btn" onClick={() => shift(1)} disabled={!canNext} aria-label="下个月"><ChevronRight size={13} /></button>
        </div>
      </div>
      <div className="mk-range-week">{WEEK.map((w) => <span key={w}>{w}</span>)}</div>
      <div className="mk-range-grid" onMouseLeave={() => setHover(null)}>
        {Array.from({ length: days.offset }, (_, i) => <span key={`pad-${i}`} />)}
        {Array.from({ length: days.count }, (_, i) => {
          const date = new Date(cursor.getFullYear(), cursor.getMonth(), i + 1)
          const key = keyOf(date)
          const past = date < today
          const inRange = start && previewEnd && key > start && key < previewEnd
          const isStart = start === key
          const isEnd = end === key
          return (
            <motion.button
              key={key}
              type="button"
              className={`mk-range-day mk-btn${past ? ' is-past' : ''}${inRange ? ' is-in' : ''}`}
              onClick={() => { if (!past) pick(date) }}
              onMouseEnter={() => { if (!past && start && !end) setHover(key) }}
              disabled={past}
              style={{
                background: isStart || isEnd ? 'var(--accent)' : inRange ? 'var(--mk-fill-2)' : 'transparent',
                color: isStart || isEnd ? '#fff' : inRange ? 'var(--mk-text)' : undefined,
                borderRadius: isStart || isEnd ? 9 : 0,
              }}
              whileTap={reduce ? undefined : { scale: 0.9 }}
              transition={{ type: 'spring', stiffness: 420, damping: 24 }}
            >
              {i + 1}
            </motion.button>
          )
        })}
      </div>
      <div className="mk-range-foot">
        <span className="mk-range-sum">
          {!start ? '选择开始日期' : !end ? `${start} · 选择结束日期` : `${start} → ${end}`}
        </span>
        {nights > 0 ? <span className="mk-range-chip">{nights} 天</span> : null}
        {start ? (
          <button type="button" className="mk-range-arrow mk-btn" onClick={() => onChange?.(null)} aria-label="清除日期范围" style={{ width: 22, height: 22 }}>
            <span style={{ fontSize: 11 }}>×</span>
          </button>
        ) : null}
      </div>
    </div>
  )
}