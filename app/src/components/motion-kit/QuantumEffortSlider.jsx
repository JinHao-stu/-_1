import React, { useCallback, useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '../motion/spring.js'
import './kit.css'

const LEVELS = [
  { id: 'low', label: '低', hint: '更快，适合日常问答' },
  { id: 'medium', label: '中', hint: '平衡速度与推理' },
  { id: 'high', label: '高', hint: '复杂推导与多步任务' },
]

const PALETTE = {
  low: { deep: [0.28, 0.25, 0.32], mid: [0.58, 0.55, 0.63], hi: [0.98, 0.96, 0.93] },
  medium: { deep: [0.36, 0.23, 0.12], mid: [0.72, 0.53, 0.30], hi: [1.0, 0.88, 0.72] },
  high: { deep: [0.24, 0.06, 0.18], mid: [0.66, 0.27, 0.42], hi: [1.0, 0.78, 0.88] },
}

const VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = gl_VertexID == 0 ? vec2(-1.0, -1.0) : (gl_VertexID == 1 ? vec2(3.0, -1.0) : vec2(-1.0, 3.0));
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`

// 改编自 Duoasa/antigravity-quantum-pixel-picker 的 quantum-noise 着色器：
// 保留 2.35px 量子晶格、4-octave FBM 云雾、线性脉冲与星闪；色板换成 COISLE。
const FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uResolution;
uniform float uFront;
uniform float uPhase;
uniform float uMode;
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uHi;

float qHash(vec2 p0) {
  uvec2 p = uvec2(ivec2(floor(p0 * 16.0)));
  uint h = p.x * 0x9e3779b9u ^ p.y * 0x85ebca6bu;
  h ^= h >> 16u; h *= 0x7feb352du; h ^= h >> 15u; h *= 0x846ca68bu; h ^= h >> 16u;
  return float(h >> 8u) * (1.0 / 16777216.0);
}
float qNoise(vec2 p) {
  vec2 cell = floor(p); vec2 f = fract(p); vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(qHash(cell), qHash(cell + vec2(1.0, 0.0)), w.x),
             mix(qHash(cell + vec2(0.0, 1.0)), qHash(cell + vec2(1.0, 1.0)), w.x), w.y);
}
float qFBM(vec2 p0) {
  float v = 0.0; float amp = 0.5; vec2 p = p0;
  for (int i = 0; i < 4; ++i) { v += amp * qNoise(p); p = p * 2.03 + 11.7; amp *= 0.5; }
  return v;
}
float qGrain(vec2 pixel, out vec2 cell, out float seed) {
  vec2 coord = pixel / 2.35;
  cell = floor(coord);
  cell -= floor(cell / 4096.0) * 4096.0;
  seed = qHash(cell + 31.0);
  vec2 jitter = vec2(qHash(cell + 47.0), qHash(cell + 83.0)) - 0.5;
  vec2 local = fract(coord) - 0.5 - jitter * 0.22;
  float radius = mix(0.16, 0.32, seed);
  float d = length(local);
  float drop = 1.0 - smoothstep(radius, radius + 0.10, d);
  float bloom = exp(-max(d - radius, 0.0) * 12.0);
  float occ = step(0.13, qHash(cell + 151.0));
  return (drop + bloom * 0.08) * occ;
}
float qPulseCenter(float phase, float speed, float offset) {
  float cycle = fract(phase * speed + offset);
  float e = cycle * cycle * cycle * (cycle * (cycle * 6.0 - 15.0) + 10.0);
  return mix(-0.22, 1.22, e);
}
float qTransport(vec2 pixel, vec2 res, float front, float phase, out float qPulse) {
  float pos = pixel.x / max(res.x * front, 1.0);
  float h = pixel.y / max(res.y, 1.0);
  float bend = 0.060 * sin(h * 7.0 + phase * 0.6) + 0.030 * sin(h * 19.0 - phase * 0.35);
  float w = 0.085 + 0.025 * sin(h * 11.0 + phase * 0.4);
  float c1 = qPulseCenter(phase, 0.31, 0.0);
  float c2 = qPulseCenter(phase, 0.31, 0.52);
  float j1 = (qHash(vec2(floor(h * 14.0), floor(phase * 0.31))) - 0.5) * 0.035;
  float j2 = (qHash(vec2(floor(h * 18.0) + 41.0, floor(phase * 0.31 + 0.52))) - 0.5) * 0.035;
  float w1 = exp(-0.5 * pow((pos - c1 - j1) / 0.058, 2.0));
  float w2 = exp(-0.5 * pow((pos - c2 - j2) / 0.046, 2.0)) * 0.85;
  qPulse = clamp(max(w1, w2), 0.0, 1.2);
  float cycle = fract(phase * 0.24);
  float gate = smoothstep(0.04, 0.16, cycle) * (1.0 - smoothstep(0.84, 0.96, cycle));
  return exp(-0.5 * pow((pos - qPulseCenter(phase, 0.24, 0.0) - bend) / w, 2.0)) * gate;
}
float qCoverage(vec2 pixel, vec2 res, float front) {
  if (front <= 0.0) return 0.0;
  float y = pixel.y / max(res.y, 1.0);
  float knobX = front * res.x;
  float tail = 52.0;
  float wave = 7.0 * (0.5 + 0.35 * sin(y * 7.0) + 0.15 * sin(y * 19.0));
  float start = max(0.0, knobX - 6.0);
  float edge = knobX + tail - wave;
  float cov = 1.0 - smoothstep(start, edge, pixel.x);
  return mix(cov, 1.0, smoothstep(res.x - 18.0, res.x - 8.0, knobX));
}
void main() {
  vec2 res = max(uResolution, vec2(1.0));
  vec2 pixel = floor(vec2(vUv.x, 1.0 - vUv.y) * res) + 0.5;
  float phase = uPhase;
  vec2 cell; float seed;
  float particle = qGrain(pixel, cell, seed);
  float front = clamp(uFront, 0.0, 1.0);
  float cov = qCoverage(pixel, res, front);
  float qPulse = 0.0;
  float packet = 0.0;
  if (uMode > 0.5) packet = qTransport(pixel, res, max(0.05, front), phase, qPulse);
  vec3 bg = mix(vec3(0.055, 0.045, 0.065), uDeep * 0.34, 0.55);
  vec3 tint = mix(uMid, uHi, 0.42);
  float twinkleRate = mix(2.2, 4.4, qHash(cell + 197.0));
  float wave = 0.5 + 0.5 * sin(phase * twinkleRate + seed * 6.2831853);
  float sparkle = min(0.18 + wave * 0.7 + pow(wave, 5.0) * 0.2, 1.0);
  float flashSeed = qHash(cell + 613.0);
  float flashWave = 0.5 + 0.5 * sin(phase * mix(3.6, 7.0, flashSeed) + flashSeed * 6.2831853 + seed * 3.14159);
  float flash = pow(flashWave, 9.0) * step(0.55, qHash(cell + 733.0)) * smoothstep(0.4, 1.0, uMode);
  float density = particle * sparkle;
  if (uMode > 0.5) density = particle * (sparkle * (0.8 + 0.5 * packet + 0.9 * qPulse)) * 0.36;
  else density = particle * sparkle * (0.55 + 1.8 * pow(qFBM(pixel / res * 3.0 + phase * 0.12), 2.0)) * 0.42;
  float light = pow(max(density, 0.0), 0.78) * smoothstep(0.02, 0.18, density) * (0.28 + 0.72 * cov);
  float glow = qPulse * 0.16 + packet * 0.08;
  vec3 outColor = bg;
  outColor += uDeep * cov * 0.16;
  outColor += tint * light * 0.9;
  outColor += mix(tint, vec3(1.0), 0.62) * flash * particle * cov * 0.6;
  outColor += mix(uMid, uHi, 0.7) * glow * cov * 0.55;
  // 前沿：一条亮色边缘，保证滑块位置一眼可见
  float edge = exp(-pow((pixel.x - front * res.x) / 2.6, 2.0));
  outColor += uHi * edge * 0.4;
  outColor += (qHash(pixel) - 0.5) * 0.02;
  fragColor = vec4(clamp(outColor, 0.0, 1.0), 1.0);
}`

function compile(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  return shader
}

/**
 * QuantumEffortSlider · R15 / R30 / R76
 * 参考 Duoasa/antigravity-quantum-pixel-picker：WebGL2 像素晶格 + FBM 云雾 +
 * 线性量子脉冲 + 星闪。三档（低/中/高）各有色板与运动参数，拖动时 1:1 跟手、
 * 松开磁吸到档位；同时保留键盘与 aria-slider 语义。
 */
export default function QuantumEffortSlider({
  value = 'medium',
  onChange,
  className = '',
  disabled = false,
}) {
  const trackRef = useRef(null)
  const canvasRef = useRef(null)
  const stateRef = useRef({ front: 0.5, mode: 1, phase: 0, palette: PALETTE.medium })
  const [level, setLevel] = useState(() => Math.max(0, LEVELS.findIndex((item) => item.id === value)))
  const [dragging, setDragging] = useState(false)
  const [pct, setPct] = useState(0.5)
  const [fallback, setFallback] = useState(false)
  const reduce = usePrefersReducedMotion()

  const targetIndex = Math.max(0, LEVELS.findIndex((item) => item.id === value))

  useEffect(() => {
    setLevel(targetIndex)
    stateRef.current.mode = targetIndex
    stateRef.current.front = targetIndex / 2
    stateRef.current.palette = PALETTE[LEVELS[targetIndex]?.id] || PALETTE.medium
    setPct(targetIndex / 2)
  }, [targetIndex])

  // WebGL2 渲染
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true })
    if (!gl) { setFallback(true); return undefined }
    const program = gl.createProgram()
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT))
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { setFallback(true); return undefined }
    gl.useProgram(program)
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    const uRes = gl.getUniformLocation(program, 'uResolution')
    const uFront = gl.getUniformLocation(program, 'uFront')
    const uPhase = gl.getUniformLocation(program, 'uPhase')
    const uMode = gl.getUniformLocation(program, 'uMode')
    const uDeep = gl.getUniformLocation(program, 'uDeep')
    const uMid = gl.getUniformLocation(program, 'uMid')
    const uHi = gl.getUniformLocation(program, 'uHi')
    let raf = 0
    let last = 0
    let w = 0
    let h = 0

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      if (!rect.width) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = Math.round(rect.width * dpr)
      h = Math.round(rect.height * dpr)
      canvas.width = w
      canvas.height = h
      gl.viewport(0, 0, w, h)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()

    const draw = (dt) => {
      const s = stateRef.current
      s.phase += dt
      const p = s.palette || PALETTE.medium
      gl.viewport(0, 0, w, h)
      gl.useProgram(program)
      gl.clearColor(0.055, 0.045, 0.065, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(uRes, w, h)
      gl.uniform1f(uFront, s.front)
      gl.uniform1f(uPhase, reduce ? 1.2 : s.phase)
      gl.uniform1f(uMode, s.mode)
      gl.uniform3fv(uDeep, p.deep)
      gl.uniform3fv(uMid, p.mid)
      gl.uniform3fv(uHi, p.hi)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    const loop = (now) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60
      last = now
      draw(dt)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      gl.deleteProgram(program)
    }
  }, [reduce])

  // Canvas2D 降级：仍然有颗粒、前沿光和脉冲，不再是普通短线
  useEffect(() => {
    if (!fallback) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    let raf = 0
    let last = 0
    const points = Array.from({ length: 180 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.5 + 0.4, s: Math.random() }))
    const render = (now) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016
      last = now
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(rect.width * dpr)
      const h = Math.round(rect.height * dpr)
      if (canvas.width !== w) { canvas.width = w; canvas.height = h }
      const s = stateRef.current
      if (!reduce) s.phase += dt
      const grad = ctx.createLinearGradient(0, 0, w, 0)
      const p = s.palette || PALETTE.medium
      grad.addColorStop(0, `rgb(${p.deep.map((v) => Math.round(v * 255)).join(',')})`)
      grad.addColorStop(Math.max(0.03, s.front), `rgb(${p.mid.map((v) => Math.round(v * 255)).join(',')})`)
      grad.addColorStop(1, `rgb(${p.deep.map((v) => Math.round(v * 255)).join(',')})`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, w, h)
      points.forEach((pt) => {
        const drift = (pt.x - (reduce ? 0 : s.phase * (0.02 + s.mode * 0.04))) % 1
        const x = (drift + 1) % 1 * w
        const y = pt.y * h
        const bright = 0.28 + 0.5 * Math.abs(Math.sin(s.phase * 2 + pt.s * 6.28))
        ctx.fillStyle = `rgba(255,245,248,${bright})`
        ctx.fillRect(x, y, pt.r * dpr, pt.r * dpr)
      })
      const edgeX = s.front * w
      const glow = ctx.createLinearGradient(edgeX - 30 * dpr, 0, edgeX + 30 * dpr, 0)
      glow.addColorStop(0, 'rgba(255,255,255,0)')
      glow.addColorStop(0.5, 'rgba(255,255,255,0.5)')
      glow.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = glow
      ctx.fillRect(edgeX - 30 * dpr, 0, 60 * dpr, h)
      raf = requestAnimationFrame(render)
    }
    raf = requestAnimationFrame(render)
    return () => cancelAnimationFrame(raf)
  }, [fallback, reduce])

  const frontToIndex = (front) => Math.max(0, Math.min(2, Math.round(front * 2)))

  const setFromClientX = useCallback((clientX) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect) return
    const front = Math.max(0.02, Math.min(1, (clientX - rect.left) / rect.width))
    stateRef.current.front = front
    stateRef.current.palette = PALETTE[LEVELS[frontToIndex(front)]?.id] || PALETTE.medium
    setPct(front)
  }, [])

  const commit = useCallback((index) => {
    const next = LEVELS[Math.max(0, Math.min(2, index))]
    if (!next) return
    stateRef.current.front = index / 2
    stateRef.current.mode = index
    stateRef.current.palette = PALETTE[next.id] || PALETTE.medium
    setPct(index / 2)
    setLevel(index)
    if (next.id !== value) onChange?.(next.id)
  }, [onChange, value])

  const onPointerDown = (event) => {
    if (disabled) return
    event.preventDefault()
    setDragging(true)
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
    setFromClientX(event.clientX)
  }
  const onPointerMove = (event) => {
    if (!dragging) return
    setFromClientX(event.clientX)
  }
  const onPointerUp = (event) => {
    if (!dragging) return
    setDragging(false)
    const rect = trackRef.current?.getBoundingClientRect()
    const front = rect ? Math.max(0.02, Math.min(1, (event.clientX - rect.left) / rect.width)) : stateRef.current.front
    commit(frontToIndex(front))
  }

  const onKeyDown = (event) => {
    if (disabled) return
    let next = level
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = Math.max(0, level - 1)
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = Math.min(2, level + 1)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = 2
    else return
    event.preventDefault()
    commit(next)
  }

  const active = LEVELS[level] || LEVELS[1]
  return (
    <div className={`mk-root mk-quantum ${className}`.trim()}>
      <div style={{ position: 'relative' }}>
        <div
          ref={trackRef}
          className="mk-quantum-track"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-valuemin={0}
          aria-valuemax={2}
          aria-valuenow={level}
          aria-valuetext={active.label}
          aria-label="思考强度"
          aria-disabled={disabled}
          onKeyDown={onKeyDown}
        >
          <canvas ref={canvasRef} aria-hidden="true" />
          <div className="mk-quantum-veil" aria-hidden="true" />
          <div className="mk-quantum-ticks" aria-hidden="true">
            {LEVELS.map((item, index) => <i key={item.id} className={index <= frontToIndex(pct) ? 'is-on' : ''} />)}
          </div>
          <div className="mk-quantum-knob" style={{ left: `${Math.max(2, Math.min(98, pct * 100))}%` }} aria-hidden="true" />
        </div>
        <span className="mk-quantum-value" style={{ right: 4 }}>{active.label}</span>
      </div>
      <div className="mk-quantum-labels">
        {LEVELS.map((item, index) => (
          <button
            key={item.id}
            type="button"
            className={index === level ? 'is-on' : ''}
            onClick={() => commit(index)}
            title={item.hint}
            disabled={disabled}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="mk-quantum-hint">
        <span>{active.hint}</span>
        <span>拖动 / ← → · 松手吸附</span>
      </div>
    </div>
  )
}

export { LEVELS as EFFORT_LEVELS }