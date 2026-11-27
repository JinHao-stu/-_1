import React, { useEffect, useId, useRef, useState } from 'react'
import { usePrefersReducedMotion } from './spring.js'
import './GooThinking.css'

/**
 * GooThinking — 聊天思考态：三个点在胶囊里跳动并 goo 融合，
 * 结束后汇成一滴、展开成回答气泡。
 *
 * 用法：
 *   <GooThinking
 *     thinking={streaming}
 *     reply={answer}
 *     onDone={() => setShowBubble(true)}
 *   />
 */
export default function GooThinking({ thinking = true, reply = '', onDone, className = '' }) {
  const reduce = usePrefersReducedMotion()
  const rawId = useId()
  const filterId = `goo-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const [stage, setStage] = useState(thinking ? 'thinking' : 'merging')
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  const doneRef = useRef(false)

  useEffect(() => {
    doneRef.current = false
    if (thinking) {
      setStage('thinking')
      return undefined
    }
    if (reduce) {
      setStage('expanded')
      if (!doneRef.current) { doneRef.current = true; onDoneRef.current?.() }
      return undefined
    }
    setStage('merging')
    const toBubble = setTimeout(() => setStage('expanded'), 380)
    const finish = setTimeout(() => {
      setStage('done')
      if (!doneRef.current) { doneRef.current = true; onDoneRef.current?.() }
    }, 880)
    return () => { clearTimeout(toBubble); clearTimeout(finish) }
  }, [thinking, reduce])

  const showBubble = stage === 'expanded' || stage === 'done'
  const srText = thinking ? '正在思考' : (typeof reply === 'string' ? reply : '')

  return (
    <div className={`goo-thinking ${className}`.trim()} data-stage={stage}>
      <svg className="goo-defs" aria-hidden="true" focusable="false">
        <defs>
          <filter id={filterId} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur in="SourceGraphic" stdDeviation="4.6" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 19 -9"
              result="goo"
            />
            <feBlend in="SourceGraphic" in2="goo" />
          </filter>
        </defs>
      </svg>

      <div className="goo-capsule" aria-hidden={showBubble || undefined}>
        <div className="goo-dots" style={{ filter: `url(#${filterId})` }}>
          <span className="goo-dot" />
          <span className="goo-dot" />
          <span className="goo-dot" />
        </div>
        <span className="goo-drop" />
      </div>

      {showBubble ? (
        <div className={`goo-reply${stage === 'done' ? ' is-done' : ''}`} role="status" aria-live="polite">
          {reply || null}
        </div>
      ) : null}

      <span className="motion-sr-only" aria-live="polite">{srText}</span>
    </div>
  )
}