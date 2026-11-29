import React, { useCallback, useEffect, useRef, useState } from 'react'
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion'
import { SPRINGS } from './springs.js'
import './vendor/quantum-noise.js'
import './motion.css'

// 思考强度选择器。
// 视觉与动效来自 Duoasa/antigravity-quantum-pixel-picker（MIT）的
// 「量子噪点 + 三档磁吸」实现：canvas 上是 WebGL2 FBM 噪点（没有 WebGL 时自动退到 Canvas2D），
// 旋钮拖动时噪点能量随档位升高（银白 → 青 → 钴蓝），松手磁吸到最近档位。
// 上层只负责 value/onChange，方便直接接进对话请求。

const TIERS = [
  { id: 'low', label: '低', hint: '快问快答，省额度' },
  { id: 'medium', label: '中', hint: '先想再答，默认' },
  { id: 'high', label: '高', hint: '深推理，慢但更稳' },
]

export default function ThinkingIntensity({ value = 'medium', onChange, disabled = false }) {
  const canvasRef = useRef(null)
  const wrapRef = useRef(null)
  const surfaceRef = useRef(null)
  const [dragging, setDragging] = useState(false)

  const index = Math.max(0, TIERS.findIndex((t) => t.id === value))
  const pct = index / (TIERS.length - 1)

  const x = useMotionValue(0)
  const sx = useSpring(x, SPRINGS.pop)
  const [width, setWidth] = useState(120)
  const knobW = 34

  // 位置 = pct * (宽度 - 旋钮宽)
  const targetX = useCallback((p) => Math.max(0, Math.min(1, p)) * (width - knobW), [width])

  useEffect(() => {
    x.set(targetX(pct))
  }, [pct, targetX, x])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return undefined
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth - 16
      if (w > 0) setWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 创建/销毁噪点表面
  useEffect(() => {
    const canvas = canvasRef.current
    const api = typeof window !== 'undefined' ? window.__agQuantumNoise : null
    if (!canvas || !api?.createQuantumNoiseSurface) return undefined
    const isLight = (document.documentElement.getAttribute('data-theme') || 'light') === 'light'
    const surface = api.createQuantumNoiseSurface({
      canvas,
      effort: value,
      front: pct,
      isLight,
      backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--bg-1').trim() || undefined,
    })
    surfaceRef.current = surface
    return () => {
      surface?.destroy?.()
      surfaceRef.current = null
    }
    // 只在挂载时创建；后续用 setState 更新，避免反复重建 WebGL 上下文
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.__agQuantumNoise : null
    if (!api) return
    const isLight = (document.documentElement.getAttribute('data-theme') || 'light') === 'light'
    surfaceRef.current?.setState?.({ effort: value, front: pct, isLight })
  }, [value, pct])

  const pickFromClientX = useCallback((clientX) => {
    const el = wrapRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const inner = rect.width - 16 - knobW
    const p = inner > 0 ? (clientX - rect.left - 8 - knobW / 2) / inner : 0
    const clamped = Math.max(0, Math.min(1, p))
    x.set(clamped * inner)
  }, [knobW, x])

  const commitFromX = useCallback(() => {
    const el = wrapRef.current
    if (!el) return
    const inner = el.clientWidth - 16 - knobW
    const p = inner > 0 ? x.get() / inner : 0
    const next = TIERS[Math.round(p * (TIERS.length - 1))]
    x.set(targetX(TIERS.indexOf(next) / (TIERS.length - 1)))
    if (next.id !== value) onChange?.(next.id)
  }, [knobW, onChange, targetX, value, x])

  const onPointerDown = (e) => {
    if (disabled) return
    setDragging(true)
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    pickFromClientX(e.clientX)
  }

  const onPointerMove = (e) => {
    if (!dragging) return
    pickFromClientX(e.clientX)
  }

  const onPointerUp = () => {
    if (!dragging) return
    setDragging(false)
    commitFromX()
  }

  const glow = useTransform(sx, [0, width - knobW], [0.25, 1])
  const active = TIERS[index]

  return (
    <div className={`coisle-think${disabled ? ' is-disabled' : ''}`} title={`思考强度：${active.label} · ${active.hint}`}>
      <div
        className={`coisle-think-track${dragging ? ' is-dragging' : ''}`}
        ref={wrapRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        role="slider"
        aria-label="思考强度"
        aria-valuemin={1}
        aria-valuemax={TIERS.length}
        aria-valuenow={index + 1}
        aria-valuetext={active.label}
        tabIndex={disabled ? -1 : 0}
        onKeyDown={(e) => {
          if (disabled) return
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next = TIERS[Math.min(TIERS.length - 1, index + 1)]
            if (next.id !== value) onChange?.(next.id)
          }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault()
            const prev = TIERS[Math.max(0, index - 1)]
            if (prev.id !== value) onChange?.(prev.id)
          }
        }}
      >
        <canvas ref={canvasRef} className="coisle-think-canvas" aria-hidden="true" />
        <div className="coisle-think-ticks" aria-hidden="true">
          {TIERS.map((t, i) => (
            <span key={t.id} className={`coisle-think-tick${i === index ? ' is-on' : ''}`}>{t.label}</span>
          ))}
        </div>
        <motion.div className="coisle-think-knob" style={{ x: sx, opacity: glow }} aria-hidden="true">
          <span />
        </motion.div>
      </div>
    </div>
  )
}

export { TIERS as THINKING_TIERS }