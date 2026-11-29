import React, { useEffect, useRef } from 'react'
import './kit.css'

/**
 * Wheel Picker · R14 轮盘选择（计时）
 * 滚动吸附到最近值（原 wheel-snap 240/24），上下渐隐；点击数值也可选中。
 * 用于侧栏「专注计时」的分钟选择，选中后交给现有 focus-timer。
 */
export default function WheelPicker({
  label = '分钟',
  values = [15, 25, 45, 60],
  value,
  onChange,
  className = '',
}) {
  const ref = useRef(null)
  const index = Math.max(0, values.findIndex((item) => String(item) === String(value)))
  const lastRef = useRef(index)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollTo({ top: index * 28, behavior: 'smooth' })
    lastRef.current = index
  }, [index])

  const onScroll = () => {
    const el = ref.current
    if (!el) return
    const next = Math.max(0, Math.min(values.length - 1, Math.round(el.scrollTop / 28)))
    if (next !== lastRef.current) {
      lastRef.current = next
      onChange?.(values[next])
    }
  }

  return (
    <div className={`mk-root ${className}`.trim()}>
      <div className="mk-wheel">
        <div className="mk-wheel-col" ref={ref} onScroll={onScroll} role="listbox" aria-label={label} tabIndex={0}>
          <div style={{ height: 28 }} />
          {values.map((item, i) => (
            <div
              key={item}
              className={`mk-wheel-item${i === index ? ' is-on' : ''}`}
              role="option"
              aria-selected={i === index}
              onClick={() => { onChange?.(item); ref.current?.scrollTo({ top: i * 28, behavior: 'smooth' }) }}
            >
              {item}
            </div>
          ))}
          <div style={{ height: 28 }} />
          <span className="mk-wheel-marker" aria-hidden="true" />
        </div>
        <div style={{ display: 'grid', placeItems: 'center', color: 'var(--mk-muted)', font: '500 11px/1 var(--font-mono)' }}>{label}</div>
      </div>
      <div className="mk-wheel-label">上下滚动选择 · 到点会响铃</div>
    </div>
  )
}