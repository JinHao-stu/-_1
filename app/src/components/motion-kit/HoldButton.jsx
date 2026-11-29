import React, { useEffect, useRef, useState } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { Check, ShieldCheck } from 'lucide-react'
import './kit.css'

/**
 * HoldButton · 移植自 designbookmark hold-button
 * 按住从左往右填充；提前松手回弹（260/14）并轻微抖动；按住到底胶囊缩成圆
 * （320/20），绿色勾自绘。用于「清空批注」「删除对话」等不可逆操作。
 */
export default function HoldButton({
  label = '按住确认',
  doneLabel = '已完成',
  holdingLabel = '继续按住…',
  duration = 1200,
  width = 190,
  icon: Icon = ShieldCheck,
  onComplete,
  className = '',
}) {
  const reduce = useReducedMotion()
  const [holding, setHolding] = useState(false)
  const [done, setDone] = useState(false)
  const progress = useMotionValue(0)
  const shake = useMotionValue(0)
  const animRef = useRef(null)
  const timerRef = useRef(null)
  const fullWidth = Math.max(140, Number(width) || 190)
  const widthValue = useSpring(fullWidth, { stiffness: 320, damping: 20 })
  const fillWidth = useTransform([progress, widthValue], ([p, w]) => Math.max(0, p * w))
  const clip = useTransform([progress, widthValue], ([p, w]) => `inset(0 ${Math.max(0, w - Math.max(0, p) * w)}px 0 0)`)
  const clipBase = useTransform([progress, widthValue], ([p, w]) => `inset(0 0 0 ${Math.max(0, Math.min(w, p * w))}px)`)

  useEffect(() => () => { animRef.current?.stop?.(); clearTimeout(timerRef.current) }, [])

  const start = () => {
    if (done || holding) return
    setHolding(true)
    animRef.current?.stop?.()
    progress.set(0)
    animRef.current = animate(progress, 1, {
      duration: duration / 1000,
      ease: 'linear',
      onComplete: () => {
        setHolding(false)
        setDone(true)
        widthValue.set(56)
        shake.set(0)
        onComplete?.()
        timerRef.current = setTimeout(() => {
          setDone(false)
          progress.set(0)
          widthValue.set(fullWidth)
        }, 1800)
      },
    })
  }

  const stop = () => {
    if (!holding) return
    setHolding(false)
    animRef.current?.stop?.()
    const p = progress.get()
    animate(progress, 0, { type: 'spring', stiffness: 260, damping: 14 })
    shake.set(p > 0.55 ? 10 : 5)
    animate(shake, 0, { type: 'spring', stiffness: 700, damping: 9 })
  }

  return (
    <motion.button
      type="button"
      className={`mk-root mk-hold mk-btn${done ? ' is-done' : ''} ${className}`.trim()}
      style={{ x: shake, width: widthValue }}
      onPointerDown={(event) => { event.preventDefault(); try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ } start() }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onKeyDown={(event) => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); start() } }}
      onKeyUp={(event) => { if (event.key === ' ' || event.key === 'Enter') stop() }}
      aria-label={done ? doneLabel : label}
      initial={false}
      animate={reduce ? { scale: done ? 0.96 : 1 } : { scale: holding ? 0.97 : done ? 1.04 : 1 }}
      transition={{ type: 'spring', stiffness: 520, damping: 20 }}
    >
      <motion.span className="fill" style={{ width: fillWidth }} aria-hidden="true" />
      <motion.span className="label" style={{ clipPath: clipBase, opacity: done ? 0 : 1 }}>
        <Icon size={15} /> {label}
      </motion.span>
      <motion.span className="label top" style={{ clipPath: clip, opacity: done ? 0 : 1 }}>
        <Icon size={15} /> {label}
      </motion.span>
      <motion.span className="check" animate={{ opacity: done ? 1 : 0, scale: done ? 1 : 0.5 }} transition={{ type: 'spring', stiffness: 320, damping: 18 }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={false} animate={{ pathLength: done ? 1 : 0 }} transition={{ duration: reduce ? 0 : 0.42, delay: reduce ? 0 : 0.12 }} />
        </svg>
      </motion.span>
      <span className="sr-only" aria-live="polite">{done ? doneLabel : holding ? holdingLabel : label}</span>
    </motion.button>
  )
}