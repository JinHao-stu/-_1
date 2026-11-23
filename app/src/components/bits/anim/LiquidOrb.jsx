import React, { useEffect, useRef } from 'react'

import './LiquidOrb.css'

const VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

const FRAG = `#version 300 es
precision highp float;

uniform vec2 uRes;
uniform float uTime;
uniform float uHue;
uniform vec2 uPointer;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = r * p * 2.03;
    a *= 0.5;
  }
  return v;
}

vec3 palette(float t) {
  vec3 rose = vec3(0.78, 0.31, 0.47);
  vec3 amber = vec3(0.90, 0.66, 0.38);
  vec3 sage = vec3(0.45, 0.62, 0.52);
  vec3 violet = vec3(0.51, 0.42, 0.72);
  vec3 a = mix(rose, violet, smoothstep(0.0, 0.6, t));
  vec3 b = mix(amber, sage, smoothstep(0.4, 1.0, t));
  return mix(a, b, clamp(t, 0.0, 1.0));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float t = uTime * 0.32;
  float R = 0.40;
  float r = length(uv);
  float inside = smoothstep(R, R - 0.014, r);
  float z = sqrt(max(0.0, 1.0 - pow(r / R, 2.0)));
  vec3 n = vec3(uv / R, z);

  vec3 lightDir = normalize(vec3(-0.45 + uPointer.x * 0.35, 0.55 + uPointer.y * 0.35, 0.82));
  float diff = clamp(dot(n, lightDir), 0.0, 1.0);

  vec2 q = n.xy * 1.55;
  float f1 = fbm(q * 1.7 + vec2(t * 0.52, -t * 0.38));
  float f2 = fbm(q * 2.7 - vec2(t * 0.31, t * 0.46) + f1 * 0.9);
  float swirl = smoothstep(0.22, 0.86, f2 * 0.72 + f1 * 0.5);

  vec3 body = mix(palette(uHue + f1 * 0.22) * 0.52, palette(uHue + 0.34 + f2 * 0.2) * 1.12, swirl);
  body = mix(body, vec3(0.97, 0.95, 0.96), pow(diff, 5.0) * 0.42);

  float fres = pow(1.0 - n.z, 2.3);
  vec3 rim = palette(uHue + 0.1 + f1 * 0.1) * 1.45;
  vec3 col = body * (0.58 + 0.55 * diff) + rim * fres * 1.05;

  vec3 hv = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float spec = pow(clamp(dot(n, hv), 0.0, 1.0), 56.0);
  col += vec3(1.0) * spec * 0.85;

  float caustic = pow(clamp(f1 * f2 * 2.2, 0.0, 1.0), 3.0);
  col += palette(uHue + 0.5) * caustic * 0.25;

  float aura = exp(-max(0.0, r - R) * 13.0) * (1.0 - inside);
  vec3 auraCol = palette(uHue + 0.18) * 0.85;
  float contact = exp(-pow((uv.y + R * 0.94) / (R * 0.22), 2.0)) * smoothstep(R * 1.35, 0.0, abs(uv.x));
  col *= 1.0 - contact * 0.22 * inside;

  float alpha = inside + aura * 0.34 + contact * 0.18;
  vec3 outc = col + auraCol * aura + auraCol * contact * 0.25;
  fragColor = vec4(outc * alpha, alpha);
}`

const compile = (gl, type, source) => {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

const link = (gl) => {
  const vs = compile(gl, gl.VERTEX_SHADER, VERT)
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG)
  const program = vs && fs ? gl.createProgram() : null
  if (!vs || !fs || !program) return null
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return null
  }
  return {
    program,
    uniforms: {
      res: gl.getUniformLocation(program, 'uRes'),
      time: gl.getUniformLocation(program, 'uTime'),
      hue: gl.getUniformLocation(program, 'uHue'),
      pointer: gl.getUniformLocation(program, 'uPointer'),
    },
  }
}

/**
 * LiquidOrb — WebGL2 液态玻璃球：虹彩流质 + 菲涅尔边缘 + 指针光照。
 * 无 WebGL2 时退化为 CSS 渐变球，视觉与布局保持一致。
 */
export default function LiquidOrb({
  size = 48,
  hue = 0.16,
  speed = 1,
  interactive = true,
  className = '',
  ariaLabel,
}) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
    })
    const linked = gl ? link(gl) : null
    if (!gl || !linked) return undefined

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
    let raf = 0
    let time = 0
    let last = performance.now()
    let visible = true
    let pageVisible = document.visibilityState !== 'hidden'

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr))
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr))
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      gl.viewport(0, 0, canvas.width, canvas.height)
    }

    const frame = (now) => {
      raf = 0
      const dt = Math.min(0.05, (now - last) / 1000 || 0)
      last = now
      time += dt * (reduced ? 0.25 : 1) * speed
      pointer.x += (pointer.tx - pointer.x) * (1 - Math.exp(-dt / 0.18))
      pointer.y += (pointer.ty - pointer.y) * (1 - Math.exp(-dt / 0.18))
      resize()
      const u = linked.uniforms
      gl.useProgram(linked.program)
      gl.uniform2f(u.res, canvas.width, canvas.height)
      gl.uniform1f(u.time, time)
      gl.uniform1f(u.hue, hue)
      gl.uniform2f(u.pointer, pointer.x, pointer.y)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (visible && pageVisible) raf = requestAnimationFrame(frame)
    }

    const wake = () => {
      if (raf || !visible || !pageVisible) return
      last = performance.now()
      raf = requestAnimationFrame(frame)
    }

    const onPointer = (event) => {
      if (!interactive) return
      const rect = canvas.getBoundingClientRect()
      pointer.tx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1))
      pointer.ty = Math.max(-1, Math.min(1, -(((event.clientY - rect.top) / rect.height) * 2 - 1)))
      wake()
    }

    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting)
      wake()
    })
    observer.observe(canvas)

    const onVisibility = () => {
      pageVisible = document.visibilityState !== 'hidden'
      wake()
    }

    window.addEventListener('pointermove', onPointer, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    resize()
    wake()

    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      window.removeEventListener('pointermove', onPointer)
      document.removeEventListener('visibilitychange', onVisibility)
      if (!gl.isContextLost()) gl.deleteProgram(linked.program)
    }
  }, [hue, speed, interactive])

  return (
    <span
      className={`liquid-orb${className ? ` ${className}` : ''}`}
      style={{ '--orb-size': `${size}px` }}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : 'true'}
    >
      <canvas ref={canvasRef} />
    </span>
  )
}