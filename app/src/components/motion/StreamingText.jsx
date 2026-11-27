import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SPRINGS, createSpring, tickSpring, usePrefersReducedMotion, useTicker } from './spring.js'
import './StreamingText.css'

const PAD_X = 16
const PAD_Y = 12
const MIN_WIDTH = 56
const MIN_HEIGHT = 34

function tokenize(text) {
  const source = String(text ?? '')
  if (!source) return []
  if (/\s/.test(source)) return source.split(/(\s+)/).filter((token) => token.length > 0)
  return Array.from(source)
}

/**
 * StreamingText — 流式回答气泡：宽高弹簧生长，逐词浮现、模糊渐清。
 *
 * 用法：
 *   <StreamingText words={chunks} speed={38} onDone={() => {}} />
 *   <StreamingText text="完整回答……" />
 */
export default function StreamingText({
  words,
  text = '',
  speed = 38,
  onDone,
  className = '',
  live = true,
}) {
  const reduce = usePrefersReducedMotion()
  const tokens = useMemo(() => {
    if (Array.isArray(words)) return words.map((word) => String(word))
    return tokenize(text)
    // words 数组的边界比 text 更重要；用拼接签名做稳定依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Array.isArray(words) ? words.join('\u0001') : text])
  const signature = tokens.join('\u0001')
  const fullText = tokens.join('')

  const [count, setCount] = useState(0)
  const countRef = useRef(0)
  const [done, setDone] = useState(false)
  const prevTokensRef = useRef([])
  const lastDoneRef = useRef('')
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  useEffect(() => {
    const previous = prevTokensRef.current
    const samePrefix = previous.length <= tokens.length && previous.every((token, index) => token === tokens[index])
    const start = samePrefix ? Math.min(countRef.current, previous.length) : 0
    prevTokensRef.current = tokens
    setDone(false)
    if (reduce) {
      countRef.current = tokens.length
      setCount(tokens.length)
      setDone(true)
      if (lastDoneRef.current !== signature) {
        lastDoneRef.current = signature
        onDoneRef.current?.()
      }
      return undefined
    }
    if (start >= tokens.length) {
      countRef.current = tokens.length
      setCount(tokens.length)
      setDone(true)
      if (tokens.length && lastDoneRef.current !== signature) {
        lastDoneRef.current = signature
        onDoneRef.current?.()
      }
      return undefined
    }
    countRef.current = start
    setCount(start)
    let current = start
    const id = setInterval(() => {
      current += 1
      countRef.current = current
      setCount(current)
      if (current >= tokens.length) {
        clearInterval(id)
        setDone(true)
        if (lastDoneRef.current !== signature) {
          lastDoneRef.current = signature
          onDoneRef.current?.()
        }
      }
    }, Math.max(12, speed))
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, speed, reduce])

  const boxRef = useRef(null)
  const innerRef = useRef(null)
  const springsRef = useRef({
    width: createSpring(MIN_WIDTH, SPRINGS.pixel),
    height: createSpring(MIN_HEIGHT, SPRINGS.pixel),
  })
  const targetsRef = useRef({ width: MIN_WIDTH, height: MIN_HEIGHT })
  const [active, setActive] = useState(false)

  const applySize = () => {
    const box = boxRef.current
    if (!box) return
    const { width, height } = springsRef.current
    box.style.width = `${Math.max(1, width.value).toFixed(2)}px`
    box.style.height = `${Math.max(1, height.value).toFixed(2)}px`
  }

  useTicker((dt) => {
    const springs = springsRef.current
    const settledWidth = tickSpring(springs.width, dt)
    const settledHeight = tickSpring(springs.height, dt)
    applySize()
    if (settledWidth && settledHeight) setActive(false)
  }, active)

  const measure = () => {
    const box = boxRef.current
    const inner = innerRef.current
    if (!box || !inner) return
    inner.style.width = 'max-content'
    const naturalWidth = inner.scrollWidth
    const parentWidth = box.parentElement ? box.parentElement.clientWidth : box.clientWidth
    const maxContentWidth = Math.max(120, (parentWidth || 320) - PAD_X * 2 - 2)
    const contentWidth = Math.max(24, Math.min(naturalWidth, maxContentWidth))
    inner.style.width = `${contentWidth}px`
    const contentHeight = Math.max(20, inner.offsetHeight)
    const target = {
      width: contentWidth + PAD_X * 2,
      height: contentHeight + PAD_Y * 2,
    }
    targetsRef.current = target
    const springs = springsRef.current
    springs.width.target = target.width
    springs.height.target = target.height
    if (reduce) {
      springs.width.value = target.width
      springs.height.value = target.height
      springs.width.velocity = 0
      springs.height.velocity = 0
      applySize()
      setActive(false)
    } else {
      setActive(true)
    }
  }

  useLayoutEffect(() => {
    measure()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, reduce])

  useEffect(() => {
    const box = boxRef.current
    if (!box || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => measure())
    if (box.parentElement) observer.observe(box.parentElement)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  const visibleCount = reduce ? tokens.length : count

  return (
    <div className={`streaming-text ${className}`.trim()}>
      <div
        ref={boxRef}
        className="st-bubble"
        role="group"
        aria-label={fullText || '回答'}
      >
        <div ref={innerRef} className="st-inner">
          {tokens.map((token, index) => (
            <span
              key={`${index}-${token}`}
              className={`st-word${index < visibleCount ? ' is-on' : ''}`}
            >
              {token}
            </span>
          ))}
        </div>
      </div>
      {live ? (
        <span className="motion-sr-only" aria-live="polite">{done ? fullText : ''}</span>
      ) : null}
    </div>
  )
}