import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Search } from 'lucide-react'
import './kit.css'

/**
 * SpringyInput · 移植自 designbookmark springy-input
 * 真实的 <input> 保持可输入/可选中，文本透明；mirror 层逐字落位（CSS drop 关键帧，
 * 0.42s cubic-bezier(.2,.8,.2,1)），光标用弹簧跟随（700/32）并按速度拉伸。
 */
export default function SpringyInput({
  value = '',
  onChange,
  onSubmit,
  placeholder = '搜索…',
  icon = null,
  className = '',
  ariaLabel = '搜索',
}) {
  const reduce = useReducedMotion()
  const mirrorRef = useRef(null)
  const inputRef = useRef(null)
  const [caret, setCaret] = useState({ x: 0, width: 2 })
  const [focus, setFocus] = useState(false)
  const [blink, setBlink] = useState(true)
  const prevRef = useRef('')
  const freshRef = useRef(0)

  useEffect(() => {
    if (!focus) { setBlink(false); return undefined }
    const timer = setTimeout(() => setBlink(true), 480)
    return () => clearTimeout(timer)
  }, [value, focus])

  useLayoutEffect(() => {
    const text = String(value)
    const prev = prevRef.current
    if (text.length > prev.length) freshRef.current = prev.length
    prevRef.current = text
    const input = inputRef.current
    const mirror = mirrorRef.current
    if (!input || !mirror) return
    const spans = mirror.querySelectorAll('.ch')
    const index = input.selectionEnd ?? text.length
    let x = 0
    if (spans.length) {
      if (index < spans.length) x = spans[index].offsetLeft
      else x = spans[spans.length - 1].offsetLeft + spans[spans.length - 1].offsetWidth
    }
    setCaret({ x, width: 2 })
  }, [value])

  const chars = [...String(value)]
  return (
    <div className={`mk-root mk-springy${icon ? ' has-ico' : ''} ${className}`.trim()}>
      {icon || (placeholder.includes('搜索') ? <Search size={14} className="search-ico" /> : null)}
      <div className="box">
        <div className="mirror" ref={mirrorRef} aria-hidden="true">
          <div className="mirror-in">
            {chars.map((char, index) => (
              <span
                key={index}
                className={`ch${index >= freshRef.current ? ' is-in' : ''}`}
                style={{ '--d': `${Math.min(index - freshRef.current, 30) * 16}ms` }}
              >
                {char === ' ' ? ' ' : char}
              </span>
            ))}
            {!chars.length ? <span style={{ opacity: 0 }}>{placeholder}</span> : null}
          </div>
        </div>
        <motion.span
          className={`caret${focus && blink ? ' is-blink' : ''}`}
          animate={{ x: caret.x }}
          transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 700, damping: 32 }}
          style={{ opacity: focus ? 1 : 0 }}
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          onChange={(event) => onChange?.(event.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          onSelect={() => {
            // 让光标跟随选区；用同一套测量。
            const input = inputRef.current
            const mirror = mirrorRef.current
            if (!input || !mirror) return
            const spans = mirror.querySelectorAll('.ch')
            const index = input.selectionEnd ?? chars.length
            let x = 0
            if (spans.length) {
              x = index < spans.length ? spans[index].offsetLeft : spans[spans.length - 1].offsetLeft + spans[spans.length - 1].offsetWidth
            }
            setCaret({ x, width: 2 })
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); onSubmit?.(String(value || '')) }
          }}
        />
      </div>
    </div>
  )
}