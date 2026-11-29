import React, { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '../motion/spring.js'
import './kit.css'

/**
 * Thinking Sphere · 移植自 designbookmark thinking-sphere
 * 900 个点沿 fibonacci 球面呼吸、带景深；完成时每个点沿曲线飞向被栅格化的
 * 文字（默认 “Ready.”），按 x 从左到右错峰，弹簧 72/11 带轻微过冲。
 * 颜色读取 COISLE token（--ink-0 / --accent），WebGL2 不可用时降级为 CSS 球。
 */
export default function ThinkingSphere({
  size = 120,
  active = true,
  done = false,
  label = 'Thinking',
  doneLabel = 'Ready.',
  onClick,
  className = '',
}) {
  const ref = useRef(null)
  const glRef = useRef(null)
  const stateRef = useRef({ active, done, label, doneLabel })
  const [fallback, setFallback] = useState(false)
  const reduce = usePrefersReducedMotion()
  stateRef.current = { active, done, label, doneLabel }

  useEffect(() => {
    const cv = ref.current
    if (!cv) return undefined
    const gl = cv.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true })
    if (!gl) { setFallback(true); return undefined }
    glRef.current = gl
    const compile = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s }
    const prog = gl.createProgram()
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, `#version 300 es
in vec4 a; in float b; uniform vec2 uRes; out float vA; out float vS;
void main(){ vec2 c = a.xy/uRes*2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.); gl_PointSize = a.z; vA = a.w; vS = max(b, 1.8/a.z); }`))
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; in float vA; in float vS; uniform vec3 uCol; out vec4 o;
void main(){ float r = length(gl_PointCoord - .5)*2.; float e = (1. - smoothstep(1. - vS, 1., r))*vA; o = vec4(uCol*e, e); }`))
    gl.linkProgram(prog)
    const uRes = gl.getUniformLocation(prog, 'uRes')
    const uCol = gl.getUniformLocation(prog, 'uCol')
    const N = 900
    const STRIDE = 5
    const buf = new Float32Array(N * STRIDE)
    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, buf.byteLength, gl.DYNAMIC_DRAW)
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    const la = gl.getAttribLocation(prog, 'a')
    const lb = gl.getAttribLocation(prog, 'b')
    gl.enableVertexAttribArray(la)
    gl.vertexAttribPointer(la, 4, gl.FLOAT, false, STRIDE * 4, 0)
    gl.enableVertexAttribArray(lb)
    gl.vertexAttribPointer(lb, 1, gl.FLOAT, false, STRIDE * 4, 16)
    gl.bindVertexArray(null)

    const bx = new Float32Array(N)
    const by = new Float32Array(N)
    const bz = new Float32Array(N)
    const s = new Float32Array(N)
    const v = new Float32Array(N)
    const dl = new Float32Array(N)
    const tx = new Float32Array(N)
    const ty = new Float32Array(N)
    const jx = new Float32Array(N)
    const jy = new Float32Array(N)
    const sw = new Float32Array(N)
    const GA = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < N; i += 1) {
      const y = 1 - (i / (N - 1)) * 2
      const r = Math.sqrt(Math.max(0, 1 - y * y))
      const th = GA * i
      bx[i] = Math.cos(th) * r
      by[i] = y
      bz[i] = Math.sin(th) * r
      jx[i] = (Math.random() - 0.5) * 50
      jy[i] = 26 + Math.random() * 42
      sw[i] = 0.7 + Math.random() * 0.6
    }

    let W = 0
    let H = 0
    let dpr = 1
    let minx = 0
    let maxx = 1
    let raf = 0
    let last = 0
    let t = 0
    let mode = 0
    let modeAt = -10
    let yaw = 0
    let yawV = 0.32
    let drag = null
    let col = [0.7, 0.65, 0.72]

    const readCol = () => {
      const style = getComputedStyle(cv)
      const m = style.color.match(/[\d.]+/g)
      if (m) col = m.slice(0, 3).map((n) => Number(n) / 255)
    }

    const targets = (text) => {
      if (!W) return
      const off = document.createElement('canvas')
      off.width = Math.ceil(W)
      off.height = Math.ceil(H)
      const x = off.getContext('2d')
      const fs = Math.round(Math.max(9, Math.min(22, W * 0.16)))
      x.fillStyle = 'white'
      x.font = `600 ${fs}px Inter, system-ui, sans-serif`
      x.textAlign = 'center'
      x.textBaseline = 'middle'
      x.fillText(text, W / 2, H / 2 + 1)
      const img = x.getImageData(0, 0, off.width, off.height).data
      let list = []
      for (let g = 1.2; g < 4; g += 0.08) {
        list = []
        for (let y = 0; y < off.height; y += g) for (let xx = 0; xx < off.width; xx += g) {
          const k = ((y | 0) * off.width + (xx | 0)) * 4 + 3
          if (img[k] > 140) list.push(xx, y)
        }
        if (list.length / 2 <= N) break
      }
      const M = list.length / 2
      if (!M) return
      minx = 1e9; maxx = -1e9
      for (let i = 0; i < N; i += 1) {
        const k = i % M
        tx[i] = list[k * 2]; ty[i] = list[k * 2 + 1]
        minx = Math.min(minx, tx[i]); maxx = Math.max(maxx, tx[i])
      }
    }

    const resize = () => {
      const r = cv.getBoundingClientRect()
      if (!r.width) return
      W = r.width; H = r.height; dpr = Math.min(2, window.devicePixelRatio || 1)
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr)
      targets(stateRef.current.doneLabel)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(cv)
    resize()
    readCol()

    const setMode = (m) => {
      mode = m; modeAt = t
      const span = Math.max(1, maxx - minx)
      for (let i = 0; i < N; i += 1) {
        dl[i] = m ? t + 0.12 + ((tx[i] - minx) / span) * 0.85 + Math.random() * 0.16 : t + Math.random() * 0.42
      }
    }

    const local = (event) => {
      const b = cv.getBoundingClientRect()
      return [(event.clientX - b.left) * W / b.width, (event.clientY - b.top) * H / b.height]
    }
    const onDown = (event) => {
      try { cv.setPointerCapture(event.pointerId) } catch { /* ignore */ }
      const [x, y] = local(event)
      drag = { x0: x, y0: y, x, y, t, moved: false, vx: 0 }
    }
    const onMove = (event) => {
      if (!drag) return
      const [x] = local(event)
      const dx = x - drag.x
      const dt = Math.max(1 / 240, t - drag.t)
      if (Math.hypot(x - drag.x0, event.clientY - drag.y0) > 6) drag.moved = true
      if (drag.moved) { yaw += dx * 0.011; drag.vx = dx * 0.011 / dt; yawV = drag.vx }
      drag.x = x; drag.t = t
    }
    const onUp = () => {
      if (!drag) return
      if (!drag.moved) setMode(mode ? 0 : 1)
      drag = null
    }
    cv.addEventListener('pointerdown', onDown)
    cv.addEventListener('pointermove', onMove)
    cv.addEventListener('pointerup', onUp)
    cv.addEventListener('pointercancel', onUp)

    const draw = (dt) => {
      if (!W) return
      const want = stateRef.current.done ? 1 : 0
      if (want !== mode && t - modeAt > 0.05) setMode(want)
      const base = reduce ? 0.04 : 0.32
      if (!drag) { yawV += (base - yawV) * (1 - Math.exp(-dt * 1.4)) }
      yaw += yawV * dt
      const cx = W / 2; const cy = H / 2
      const R = Math.min(W * 0.3, H * 0.3, 42)
      const ry = yaw
      const rx = 0.3
      const cyw = Math.cos(ry); const syw = Math.sin(ry)
      const cxp = Math.cos(rx); const sxp = Math.sin(rx)
      const tt = reduce ? 0 : t
      const F = 520
      const zf = R * 0.75
      const k = 72; const c = 11
      for (let i = 0; i < N; i += 1) {
        const px = bx[i]; const py = by[i]; const pz = bz[i]
        const nz = 0.1 * Math.sin(px * 2.3 + tt * 0.9) * Math.sin(py * 2.9 - tt * 0.7 + 1.3) * Math.sin(pz * 2.1 + tt * 1.1 + 0.5)
        const r = R * (1 + nz)
        let x = (px * cyw - pz * syw) * r
        let z = (px * syw + pz * cyw) * r
        let y = py * r
        const y2 = y * cxp - z * sxp
        z = y * sxp + z * cxp
        y = y2
        const sc = F / (F - z)
        let sx = cx + x * sc
        let sy = cy + y * sc
        const front = Math.max(0, Math.min(1, (z / R + 1) / 2))
        const blur = Math.max(0, Math.min(1, Math.abs(z - zf) / (R * 1.5)))
        let psize = (1.35 + 0.7 * front) * sc + blur * blur * 6.5
        let al = (0.16 + 0.84 * front) * (1 - blur * 0.45) / (1 + blur * blur * 2.2)
        let soft = blur
        const tg = t >= dl[i] ? mode : 1 - mode
        if (s[i] !== tg || v[i] !== 0) {
          const h = dt / 2
          for (let n = 0; n < 2; n += 1) { v[i] += (-k * (s[i] - tg) - c * v[i]) * h; s[i] += v[i] * h }
          if (Math.abs(s[i] - tg) < 1e-4 && Math.abs(v[i]) < 1e-3) { s[i] = tg; v[i] = 0 }
        }
        let X = sx; let Y = sy
        const u = Math.max(0, Math.min(1, s[i]))
        if (s[i] > 0) {
          const ox = sx - cx; const oy = sy - cy
          const ol = Math.hypot(ox, oy) + 0.001
          const p1x = sx - oy / ol * 58 * sw[i]
          const p1y = sy + ox / ol * 58 * sw[i] - 14
          const p2x = tx[i] + jx[i]
          const p2y = ty[i] - jy[i]
          const e = 1 - u
          const b0 = e * e * e; const b1 = 3 * e * e * u; const b2 = 3 * e * u * u; const b3 = u * u * u
          X = b0 * sx + b1 * p1x + b2 * p2x + b3 * tx[i]
          Y = b0 * sy + b1 * p1y + b2 * p2y + b3 * ty[i]
          if (s[i] > 1) { const o = (s[i] - 1) * 1.2; X += (tx[i] - p2x) * o; Y += (ty[i] - p2y) * o }
          const fly = Math.sin(u * Math.PI)
          psize = psize + (2.0 - psize) * u + fly * 0.6
          al = al + (1 - al) * u
          soft = soft * (1 - Math.min(1, u * 1.6))
        }
        const q = i * STRIDE
        buf[q] = X * dpr; buf[q + 1] = Y * dpr; buf[q + 2] = psize * dpr; buf[q + 3] = Math.max(0, Math.min(1, al)); buf[q + 4] = soft * 0.85
      }
      gl.viewport(0, 0, cv.width, cv.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.useProgram(prog)
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf)
      gl.uniform2f(uRes, cv.width, cv.height)
      gl.uniform3f(uCol, col[0], col[1], col[2])
      gl.drawArrays(gl.POINTS, 0, N)
    }

    const loop = (now) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60
      last = now
      t += dt
      if (stateRef.current.active) draw(dt)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      cv.removeEventListener('pointerdown', onDown)
      cv.removeEventListener('pointermove', onMove)
      cv.removeEventListener('pointerup', onUp)
      cv.removeEventListener('pointercancel', onUp)
    }
  }, [reduce])

  return (
    <div className={`mk-root mk-sphere-wrap ${className}`.trim()} style={{ width: size, height: size }} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}>
      {fallback ? <div className="mk-sphere-fallback" aria-hidden="true" /> : <canvas ref={ref} className="mk-sphere" aria-label={done ? doneLabel : label} />}
      <span className="sr-only" aria-live="polite">{done ? doneLabel : label}</span>
    </div>
  )
}