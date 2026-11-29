import React, { useEffect, useRef } from 'react'
import './motion.css'

// 滚轮选择器（Kokonut wheel-picker 的手感）：
// 滚动吸附 + 中间高亮 + 上下渐隐，点一下也能选中。
// 用原生 scroll-snap 实现，滚动惯性交给浏览器，松手自动停到刻度上。
export default function WheelPicker({
  values = [],
  value,
  onChange,
  unit = '',
  height = 132,
  itemHeight = 34,
  label = '选择',
}) {
  const listRef = useRef(null)
  const padding = (height - itemHeight) / 2

  const scrollToValue = (val, smooth = true) => {
    const el = listRef.current
    if (!el) return
    const index = Math.max(0, values.indexOf(val))
    el.scrollTo({ top: index * itemHeight, behavior: smooth ? 'smooth' : 'auto' })
  }

  useEffect(() => {
    scrollToValue(value, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.length, itemHeight])

  const commit = () => {
    const el = listRef.current
    if (!el) return
    const index = Math.round(el.scrollTop / itemHeight)
    const next = values[Math.max(0, Math.min(values.length - 1, index))]
    if (next !== undefined && next !== value) onChange?.(next)
  }

  return (
    <div className="coisle-wheel" style={{ height }} role="group" aria-label={label}>
      <div className="coisle-wheel-band" aria-hidden="true" style={{ height: itemHeight }} />
      <div
        className="coisle-wheel-scroll"
        ref={listRef}
        style={{ paddingTop: padding, paddingBottom: padding, scrollSnapType: `y mandatory` }}
        onScroll={() => {
          // 滚动停止后再吸附提交，避免每一帧都触发 onChange
          window.clearTimeout(listRef.current.__t)
          listRef.current.__t = window.setTimeout(commit, 120)
        }}
      >
        {values.map((val) => (
          <button
            key={val}
            type="button"
            className={`coisle-wheel-item${val === value ? ' is-on' : ''}`}
            style={{ height: itemHeight, scrollSnapAlign: 'center' }}
            onClick={() => { onChange?.(val); scrollToValue(val) }}
          >
            {val}{unit}
          </button>
        ))}
      </div>
    </div>
  )
}