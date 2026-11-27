import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { clamp, SPRINGS, createSpring, tickSpring, usePrefersReducedMotion, useTicker } from './spring.js'
import './MorphTooltip.css'

/**
 * MorphTooltip — 一个 tooltip 在工具栏按钮间移动、拉伸，旧标签滑出、新标签滑入。
 *
 * 用法：
 *   <MorphTooltip
 *     items={[{ id: 'growth', label: '成长' }, { id: 'stats', label: '数据' }]}
 *     value={tab}
 *     onChange={setTab}
 *   />
 */
export default function MorphTooltip({
  items = [],
  value,
  onChange,
  label = '视图',
  className = '',
}) {
  const reduce = usePrefersReducedMotion()
  const [hoverIndex, setHoverIndex] = useState(-1)
  const [focusIndex, setFocusIndex] = useState(-1)
  const initialItem = items.find((item) => item.id === value) || items[0]
  const [display, setDisplay] = useState(() => ({ current: initialItem?.label || '', prev: '' }))
  const [ticking, setTicking] = useState(false)
  const wrapRef = useRef(null)
  const bubbleRef = useRef(null)
  const labelRef = useRef(null)
  const buttonsRef = useRef([])
  const readyRef = useRef(false)
  const clearPrevRef = useRef(0)
  const springsRef = useRef({
    left: createSpring(0, SPRINGS.pixel),
    width: createSpring(0, SPRINGS.pixel),
  })

  const activeIndex = Math.max(0, items.findIndex((item) => item.id === value))
  const targetIndex = hoverIndex >= 0 ? hoverIndex : focusIndex >= 0 ? focusIndex : activeIndex
  const targetItem = items[targetIndex]

  useEffect(() => {
    if (!targetItem) return undefined
    setDisplay((previous) => {
      if (previous.current === targetItem.label) return previous
      return { current: targetItem.label, prev: previous.current }
    })
    clearTimeout(clearPrevRef.current)
    clearPrevRef.current = setTimeout(() => {
      setDisplay((previous) => ({ ...previous, prev: '' }))
    }, 260)
    return () => clearTimeout(clearPrevRef.current)
  }, [targetItem?.label])

  const apply = () => {
    const bubble = bubbleRef.current
    if (!bubble) return
    bubble.style.left = `${springsRef.current.left.value.toFixed(2)}px`
    bubble.style.width = `${Math.max(2, springsRef.current.width.value).toFixed(2)}px`
  }

  useTicker((dt) => {
    const springs = springsRef.current
    const settledLeft = tickSpring(springs.left, dt)
    const settledWidth = tickSpring(springs.width, dt)
    apply()
    if (settledLeft && settledWidth) setTicking(false)
  }, ticking)

  useLayoutEffect(() => {
    const wrap = wrapRef.current
    const button = buttonsRef.current[targetIndex]
    const labelEl = labelRef.current
    if (!wrap || !button || !labelEl) return
    const wrapRect = wrap.getBoundingClientRect()
    const buttonRect = button.getBoundingClientRect()
    const width = labelEl.offsetWidth + 22
    const center = buttonRect.left - wrapRect.left + buttonRect.width / 2
    const maxLeft = Math.max(4, wrapRect.width - width - 4)
    const left = clamp(center - width / 2, 4, maxLeft)
    const springs = springsRef.current
    springs.left.target = left
    springs.width.target = width
    if (!readyRef.current || reduce) {
      readyRef.current = true
      springs.left.value = left
      springs.left.velocity = 0
      springs.width.value = width
      springs.width.velocity = 0
      apply()
      setTicking(false)
    } else {
      setTicking(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetIndex, display.current, reduce])

  return (
    <div className={`morph-tooltip ${className}`.trim()} ref={wrapRef} role="group" aria-label={label}>
      {items.map((item, index) => {
        const active = item.id === value
        return (
          <button
            key={item.id}
            ref={(element) => { buttonsRef.current[index] = element }}
            type="button"
            className={`mt-item${active ? ' is-active' : ''}`}
            aria-pressed={active}
            onMouseEnter={() => setHoverIndex(index)}
            onMouseLeave={() => setHoverIndex(-1)}
            onFocus={() => setFocusIndex(index)}
            onBlur={() => setFocusIndex(-1)}
            onClick={() => onChange?.(item.id)}
          >
            {item.icon ? <span className="mt-item-icon" aria-hidden="true">{item.icon}</span> : null}
            <span>{item.label}</span>
          </button>
        )
      })}

      <span className="mt-bubble" ref={bubbleRef} aria-hidden="true">
        <span className="mt-labels">
          <span className="mt-label mt-label-current" ref={labelRef} key={`cur-${display.current}`}>{display.current}</span>
          {display.prev && display.prev !== display.current ? (
            <span className="mt-label mt-label-prev" key={`prev-${display.prev}`}>{display.prev}</span>
          ) : null}
        </span>
      </span>

      <span className="motion-sr-only" aria-live="polite">{targetItem ? targetItem.label : ''}</span>
    </div>
  )
}