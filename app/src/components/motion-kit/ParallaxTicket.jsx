import React, { useRef, useState } from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import QrCode from '../QrCode.jsx'
import './kit.css'

/**
 * Parallax Ticket · 移植自 designbookmark parallax-ticket
 * 卡片随光标倾斜（220/18），各层按 depth 位移；点击翻面（170/15，轻微过冲），
 * 背面是二维码。用于对话侧栏「学习回执」票据。
 */
export default function ParallaxTicket({
  title = '一段学习对话',
  subtitle = 'COISLE · Learning Pass',
  code = 'COISLE-CHAT',
  seat = { row: '对话', gate: '本机' },
  qrValue,
  onClick,
  className = '',
}) {
  const reduce = useReducedMotion()
  const stage = useRef(null)
  const [flipped, setFlipped] = useState(false)
  const rx = useMotionValue(0)
  const ry = useMotionValue(0)
  const sx = useSpring(rx, { stiffness: 220, damping: 18 })
  const sy = useSpring(ry, { stiffness: 220, damping: 18 })
  const flip = useSpring(0, { stiffness: 170, damping: 15 })
  const [glare, setGlare] = useState({ x: 50, y: 30, on: false })

  const toggle = () => {
    const next = !flipped
    setFlipped(next)
    flip.set(next ? 180 : 0)
    onClick?.(next)
  }

  return (
    <div
      ref={stage}
      className={`mk-root mk-ticket-stage ${className}`.trim()}
      onPointerMove={(event) => {
        if (reduce) return
        const rect = stage.current?.getBoundingClientRect()
        if (!rect) return
        const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1))
        const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1))
        rx.set(-ny * 14)
        ry.set(nx * 14)
        setGlare({ x: (nx + 1) * 50, y: (ny + 1) * 50, on: true })
      }}
      onPointerLeave={() => {
        rx.set(0)
        ry.set(0)
        setGlare((g) => ({ ...g, on: false, x: 50, y: 30 }))
      }}
    >
      <motion.div
        className="mk-ticket"
        role="button"
        tabIndex={0}
        aria-label={`${title}，点击翻面查看二维码`}
        aria-pressed={flipped}
        style={{ rotateX: sx, rotateY: useTransform([sy, flip], ([y, f]) => y + f) }}
        onClick={toggle}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle() } }}
        whileTap={reduce ? undefined : { scale: 0.98 }}
      >
        <div className="mk-ticket-side mk-ticket-front">
          <div className="mk-ticket-shade" />
          <motion.div style={{ x: useTransform(sy, (v) => v * 0.9), y: useTransform(sx, (v) => -v * 0.9) }}>
            <div className="mk-ticket-title">{title}</div>
            <div className="mk-ticket-perf" />
            <div className="mk-ticket-meta">
              <span>{subtitle}</span>
              <b>{code}</b>
            </div>
          </motion.div>
          <div className="mk-ticket-glare" style={{ '--g': glare.on ? 1 : 0.25, '--gx': `${glare.x}%`, '--gy': `${glare.y}%` }} />
        </div>
        <div className="mk-ticket-side mk-ticket-back">
          <div className="mk-ticket-qr">
            <QrCode value={qrValue || code} size={80} />
          </div>
          <div className="mk-ticket-seat">
            <div>阶段<b>{seat.row}</b></div>
            <div>归属<b>{seat.gate}</b></div>
          </div>
          <span className="mk-ticket-hint">点击翻回 · 回执保存在本机</span>
        </div>
      </motion.div>
    </div>
  )
}