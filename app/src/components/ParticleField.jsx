import React, { useEffect, useRef } from 'react'
import './particle-field.css'

// 知识图谱背景粒子网络：小点漂移碰边反弹、邻近点淡线、指针推开。
// 装饰层：不拦截指针事件，不影响图谱交互。
const COUNTS = { desktop: 80, tablet: 45, phone: 25 }
const LINK_DISTANCE = { desktop: 120, tablet: 105, phone: 90 }
const PUSH_RADIUS = 110
const PUSH_FORCE = 720 // px/s²，指针静止时推力的终速约 120px/s
const PUSH_DECAY = 6 // /s，推开后速度回落
const SPEED_MIN = 14
const SPEED_MAX = 30
const DOT_MIN = 1.15
const DOT_MAX = 2.2
const DOT_ALPHA_MIN = 0.4
const DOT_ALPHA_MAX = 0.85
const LINE_WIDTH = 0.8
const LINE_ALPHA = 0.34
const MAX_DPR = 2
const MAX_DT = 0.05
const TAU = Math.PI * 2

function deviceTier() {
  if (typeof window === 'undefined') return 'desktop'
  const w = window.innerWidth
  if (w <= 640) return 'phone'
  if (w <= 1024) return 'tablet'
  return 'desktop'
}

function readColors(el) {
  const styles = window.getComputedStyle(el)
  const dot = styles.getPropertyValue('--pf-dot-rgb').trim() || '61, 106, 158'
  const line = styles.getPropertyValue('--pf-line-rgb').trim() || dot
  return { dot, line }
}

const rgba = (rgb, alpha) => `rgba(${rgb}, ${alpha.toFixed(3)})`

export default function ParticleField({ className = '' }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const host = canvas?.parentElement
    const ctx = canvas?.getContext('2d')
    if (!canvas || !host || !ctx) return undefined

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reduced = motionQuery.matches
    let tier = deviceTier()
    let width = 0
    let height = 0
    let dpr = 1
    let particles = []
    let colors = readColors(canvas)
    let raf = 0
    let last = 0
    let running = false

    const pointer = { x: 0, y: 0, active: false }

    const makeParticle = () => {
      const angle = Math.random() * TAU
      const speed = SPEED_MIN + Math.random() * (SPEED_MAX - SPEED_MIN)
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        pvx: 0,
        pvy: 0,
        r: DOT_MIN + Math.random() * (DOT_MAX - DOT_MIN),
        alpha: DOT_ALPHA_MIN + Math.random() * (DOT_ALPHA_MAX - DOT_ALPHA_MIN),
        phase: Math.random() * TAU,
      }
    }

    const resize = () => {
      const rect = host.getBoundingClientRect()
      const prevW = width
      const prevH = height
      width = Math.max(1, rect.width)
      height = Math.max(1, rect.height)
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
      const pixelW = Math.round(width * dpr)
      const pixelH = Math.round(height * dpr)
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW
        canvas.height = pixelH
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      if (prevW > 0 && prevH > 0) {
        const sx = width / prevW
        const sy = height / prevH
        for (const p of particles) {
          p.x *= sx
          p.y *= sy
        }
      }

      tier = deviceTier()
      const target = COUNTS[tier]
      while (particles.length > target) particles.pop()
      while (particles.length < target) particles.push(makeParticle())

      if (reduced) draw(performance.now())
    }

    const update = (dt) => {
      const pushR2 = PUSH_RADIUS * PUSH_RADIUS
      const decay = Math.exp(-PUSH_DECAY * dt)
      for (const p of particles) {
        p.pvx *= decay
        p.pvy *= decay
        if (pointer.active) {
          const dx = p.x - pointer.x
          const dy = p.y - pointer.y
          const d2 = dx * dx + dy * dy
          if (d2 > 0.01 && d2 < pushR2) {
            const d = Math.sqrt(d2)
            const force = (1 - d / PUSH_RADIUS) * PUSH_FORCE * dt
            p.pvx += (dx / d) * force
            p.pvy += (dy / d) * force
          }
        }
        p.x += (p.vx + p.pvx) * dt
        p.y += (p.vy + p.pvy) * dt

        // 碰边反弹
        if (p.x < p.r) {
          p.x = p.r
          p.vx = Math.abs(p.vx)
        } else if (p.x > width - p.r) {
          p.x = width - p.r
          p.vx = -Math.abs(p.vx)
        }
        if (p.y < p.r) {
          p.y = p.r
          p.vy = Math.abs(p.vy)
        } else if (p.y > height - p.r) {
          p.y = height - p.r
          p.vy = -Math.abs(p.vy)
        }
      }
    }

    // 网格分桶找邻近对，再按透明度分 3 批 stroke：每帧最多 3 次 stroke 调用。
    const draw = (now) => {
      ctx.clearRect(0, 0, width, height)
      if (!particles.length) return

      const linkDist = LINK_DISTANCE[tier]
      const linkDist2 = linkDist * linkDist
      const cell = linkDist
      const grid = new Map()
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i]
        const key = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`
        const bucket = grid.get(key)
        if (bucket) bucket.push(i)
        else grid.set(key, [i])
      }

      const batches = [[], [], []]
      for (let i = 0; i < particles.length; i += 1) {
        const a = particles[i]
        const cx = Math.floor(a.x / cell)
        const cy = Math.floor(a.y / cell)
        for (let ox = -1; ox <= 1; ox += 1) {
          for (let oy = -1; oy <= 1; oy += 1) {
            const bucket = grid.get(`${cx + ox}:${cy + oy}`)
            if (!bucket) continue
            for (let k = 0; k < bucket.length; k += 1) {
              const j = bucket[k]
              if (j <= i) continue
              const b = particles[j]
              const dx = a.x - b.x
              const dy = a.y - b.y
              const d2 = dx * dx + dy * dy
              if (d2 > linkDist2 || d2 === 0) continue
              const fade = 1 - Math.sqrt(d2) / linkDist
              const batch = fade > 0.66 ? 2 : fade > 0.33 ? 1 : 0
              batches[batch].push(a.x, a.y, b.x, b.y)
            }
          }
        }
      }

      ctx.lineWidth = LINE_WIDTH
      ctx.lineCap = 'round'
      ctx.strokeStyle = rgba(colors.line, 1)
      for (let b = 0; b < 3; b += 1) {
        const segments = batches[b]
        if (!segments.length) continue
        ctx.globalAlpha = LINE_ALPHA * ((b + 1) / 3)
        ctx.beginPath()
        for (let s = 0; s < segments.length; s += 4) {
          ctx.moveTo(segments[s], segments[s + 1])
          ctx.lineTo(segments[s + 2], segments[s + 3])
        }
        ctx.stroke()
      }

      ctx.fillStyle = rgba(colors.dot, 1)
      for (const p of particles) {
        const shimmer = reduced ? 1 : 0.86 + 0.14 * Math.sin(now * 0.0008 + p.phase)
        ctx.globalAlpha = Math.min(1, p.alpha * shimmer)
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r, 0, TAU)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    }

    const tick = (now) => {
      if (!running) return
      raf = window.requestAnimationFrame(tick)
      const dt = Math.min(MAX_DT, Math.max(0, (now - last) / 1000))
      last = now
      update(dt)
      draw(now)
    }

    const start = () => {
      if (running || reduced || document.hidden) return
      running = true
      last = performance.now()
      raf = window.requestAnimationFrame(tick)
    }

    const stop = () => {
      running = false
      if (raf) {
        window.cancelAnimationFrame(raf)
        raf = 0
      }
    }

    const setPointer = (clientX, clientY) => {
      const rect = host.getBoundingClientRect()
      pointer.x = clientX - rect.left
      pointer.y = clientY - rect.top
      pointer.active = true
    }

    const onPointerMove = (event) => setPointer(event.clientX, event.clientY)
    const onPointerLeave = () => {
      pointer.active = false
    }
    const onTouchMove = (event) => {
      const touch = event.touches?.[0]
      if (touch) setPointer(touch.clientX, touch.clientY)
    }
    const onTouchEnd = () => {
      pointer.active = false
    }

    const onMotionChange = () => {
      reduced = motionQuery.matches
      if (reduced) {
        stop()
        draw(performance.now())
      } else {
        start()
      }
    }

    const onVisibilityChange = () => {
      if (reduced) return
      if (document.hidden) stop()
      else start()
    }

    const themeObserver = new MutationObserver(() => {
      colors = readColors(canvas)
      if (reduced) draw(performance.now())
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    resizeObserver?.observe(host)

    host.addEventListener('pointermove', onPointerMove, { passive: true })
    host.addEventListener('pointerleave', onPointerLeave)
    host.addEventListener('pointercancel', onPointerLeave)
    host.addEventListener('touchmove', onTouchMove, { passive: true })
    host.addEventListener('touchend', onTouchEnd, { passive: true })
    host.addEventListener('touchcancel', onTouchEnd, { passive: true })
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', onVisibilityChange)
    motionQuery.addEventListener?.('change', onMotionChange)

    resize()
    if (reduced) draw(performance.now())
    else start()

    return () => {
      stop()
      resizeObserver?.disconnect()
      themeObserver.disconnect()
      host.removeEventListener('pointermove', onPointerMove)
      host.removeEventListener('pointerleave', onPointerLeave)
      host.removeEventListener('pointercancel', onPointerLeave)
      host.removeEventListener('touchmove', onTouchMove)
      host.removeEventListener('touchend', onTouchEnd)
      host.removeEventListener('touchcancel', onTouchEnd)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      motionQuery.removeEventListener?.('change', onMotionChange)
      pointer.active = false
    }
  }, [])

  return <canvas ref={canvasRef} className={`particle-field ${className}`.trim()} aria-hidden="true" />
}