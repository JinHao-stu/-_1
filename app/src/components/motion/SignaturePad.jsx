import React, { useEffect, useRef, useState } from 'react'
import { Eraser, Redo2, Undo2 } from 'lucide-react'
import { clamp, cssToken, SPRINGS, createSpring, tickSpring, usePrefersReducedMotion, useTicker } from './spring.js'
import './SignaturePad.css'

const HEIGHT = 160

/**
 * SignaturePad — 指针笔迹带弹簧、速度变粗细、多笔叠加、撤销/清除。
 * onChange / onDraft 在每落一笔、撤销、清除时触发，传出 PNG dataURL（清空时为 null）。
 * 不负责持久化；两者都是「当前画板快照」，不会自动保存。
 *   - onChange：调用方希望自己决定何时持久化时的兼容回调。
 *   - onDraft：只接收草稿，适合「写完多笔后点保存」的流程。
 *
 * 用法：
 *   <SignaturePad onDraft={(dataUrl) => setDraft(dataUrl)} />
 */
export default function SignaturePad({
  onChange,
  onDraft,
  height = HEIGHT,
  label = '签名',
  hint = '按住并拖动签名；可以写多笔，笔迹只保存在本机。',
  disabled = false,
  className = '',
}) {
  const canvasRef = useRef(null)
  const reduce = usePrefersReducedMotion()
  const strokesRef = useRef([])
  const currentRef = useRef(null)
  const drawingRef = useRef(false)
  const lastRawRef = useRef({ x: 0, y: 0, time: 0 })
  const inkRef = useRef('#241f2b')
  const sizeRef = useRef({ width: 0, height: 0, dpr: 1 })
  const springsRef = useRef({
    x: createSpring(0, SPRINGS.pixel),
    y: createSpring(0, SPRINGS.pixel),
    width: createSpring(2.2, SPRINGS.pixel),
  })
  const [drawing, setDrawing] = useState(false)
  const [hasInk, setHasInk] = useState(false)
  const [message, setMessage] = useState('')
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onDraftRef = useRef(onDraft)
  onDraftRef.current = onDraft

  const prepare = () => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const pixelWidth = Math.max(1, Math.round(rect.width * dpr))
    const pixelHeight = Math.max(1, Math.round(rect.height * dpr))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    sizeRef.current = { width: rect.width, height: rect.height, dpr }
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    return { ctx, width: rect.width, height: rect.height }
  }

  const drawStroke = (ctx, stroke, width, height, alpha = 1) => {
    const points = stroke.points
    if (!points.length) return
    ctx.strokeStyle = inkRef.current
    ctx.globalAlpha = alpha
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (points.length === 1) {
      const point = points[0]
      ctx.beginPath()
      ctx.fillStyle = inkRef.current
      ctx.arc(point.x * width, point.y * height, Math.max(0.6, point.w / 2), 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
      return
    }
    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1]
      const point = points[index]
      ctx.beginPath()
      ctx.lineWidth = Math.max(0.7, (previous.w + point.w) / 2)
      ctx.moveTo(previous.x * width, previous.y * height)
      ctx.lineTo(point.x * width, point.y * height)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  const redraw = () => {
    const prepared = prepare()
    if (!prepared) return
    const { ctx, width, height: canvasHeight } = prepared
    ctx.clearRect(0, 0, width, canvasHeight)
    for (const stroke of strokesRef.current) drawStroke(ctx, stroke, width, canvasHeight)
  }

  useEffect(() => {
    redraw()
    const read = () => {
      inkRef.current = cssToken('--ink-0', '#241f2b')
      redraw()
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-accent'] })
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(redraw) : null
    if (resize && canvasRef.current) resize.observe(canvasRef.current)
    return () => {
      observer.disconnect()
      resize?.disconnect()
    }
  }, [])

  const emit = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    if (!strokesRef.current.length) {
      onChangeRef.current?.(null)
      onDraftRef.current?.(null)
      return
    }
    try {
      const url = canvas.toDataURL('image/png')
      onChangeRef.current?.(url)
      onDraftRef.current?.(url)
    } catch { /* canvas unavailable */ }
  }

  useTicker((dt) => {
    const springs = springsRef.current
    const settledX = tickSpring(springs.x, dt)
    const settledY = tickSpring(springs.y, dt)
    tickSpring(springs.width, dt)
    const stroke = currentRef.current
    const canvas = canvasRef.current
    if (!stroke || !canvas) return
    const { width, height: canvasHeight, dpr } = sizeRef.current
    if (!width || !canvasHeight) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const x = springs.x.value
    const y = springs.y.value
    const strokeWidth = springs.width.value
    const last = stroke.points[stroke.points.length - 1]
    if (last) {
      ctx.beginPath()
      ctx.strokeStyle = inkRef.current
      ctx.lineWidth = Math.max(0.7, strokeWidth)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.moveTo(last.x * width, last.y * canvasHeight)
      ctx.lineTo(x * width, y * canvasHeight)
      ctx.stroke()
    }
    stroke.points.push({ x, y, w: strokeWidth })
    if (settledX && settledY && !drawingRef.current) setDrawing(false)
  }, drawing && !reduce)

  const pointFromEvent = (event) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    }
  }

  const onPointerDown = (event) => {
    if (disabled) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const point = pointFromEvent(event)
    if (!point) return
    event.preventDefault()
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* ignore */ }
    const prepared = prepare()
    if (prepared) {
      const { ctx, width, height: canvasHeight } = prepared
      ctx.beginPath()
      ctx.fillStyle = inkRef.current
      ctx.arc(point.x * width, point.y * canvasHeight, 1.6, 0, Math.PI * 2)
      ctx.fill()
    }
    const stroke = { points: [{ x: point.x, y: point.y, w: 2.2 }] }
    currentRef.current = stroke
    strokesRef.current.push(stroke)
    drawingRef.current = true
    const springs = springsRef.current
    springs.x.value = springs.x.target = point.x
    springs.y.value = springs.y.target = point.y
    springs.width.value = springs.width.target = 2.2
    springs.x.velocity = springs.y.velocity = springs.width.velocity = 0
    lastRawRef.current = { x: point.x, y: point.y, time: performance.now() }
    setHasInk(true)
    setDrawing(true)
  }

  const onPointerMove = (event) => {
    if (!drawingRef.current) return
    const point = pointFromEvent(event)
    if (!point) return
    if (reduce) {
      // 减少动效：直接跟随指针落墨，不做弹簧平滑。
      const stroke = currentRef.current
      const last = stroke?.points[stroke.points.length - 1]
      if (stroke && last) {
        const canvas = canvasRef.current
        const { width, height: canvasHeight, dpr } = sizeRef.current
        const ctx = canvas?.getContext('2d')
        if (ctx && width && canvasHeight) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.beginPath()
          ctx.strokeStyle = inkRef.current
          ctx.lineWidth = 2.2
          ctx.lineCap = 'round'
          ctx.moveTo(last.x * width, last.y * canvasHeight)
          ctx.lineTo(point.x * width, point.y * canvasHeight)
          ctx.stroke()
        }
        stroke.points.push({ x: point.x, y: point.y, w: 2.2 })
      }
      const springs = springsRef.current
      springs.x.value = springs.x.target = point.x
      springs.y.value = springs.y.target = point.y
      lastRawRef.current = { x: point.x, y: point.y, time: performance.now() }
      return
    }
    const now = performance.now()
    const last = lastRawRef.current
    const dx = (point.x - last.x) * sizeRef.current.width
    const dy = (point.y - last.y) * sizeRef.current.height
    const distance = Math.hypot(dx, dy)
    const elapsed = Math.max(4, now - last.time)
    const speed = distance / elapsed
    const targetWidth = clamp(3.4 - speed * 0.05 + distance * 0.06, 1.1, 3.6)
    const springs = springsRef.current
    springs.x.target = point.x
    springs.y.target = point.y
    springs.width.target = targetWidth
    lastRawRef.current = { x: point.x, y: point.y, time: now }
  }

  const finishStroke = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    const stroke = currentRef.current
    const springs = springsRef.current
    if (stroke) {
      const last = stroke.points[stroke.points.length - 1]
      const end = { x: springs.x.target, y: springs.y.target, w: springs.width.target }
      if (!last || Math.hypot(end.x - last.x, end.y - last.y) > 0.0005) {
        // 指针抬起时把最后一段同步画完，避免丢帧导致笔尾缺失。
        const canvas = canvasRef.current
        if (canvas && last) {
          const { width, height: canvasHeight, dpr } = sizeRef.current
          const ctx = canvas.getContext('2d')
          if (ctx && width && canvasHeight) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            ctx.beginPath()
            ctx.strokeStyle = inkRef.current
            ctx.lineWidth = Math.max(0.7, end.w)
            ctx.lineCap = 'round'
            ctx.moveTo(last.x * width, last.y * canvasHeight)
            ctx.lineTo(end.x * width, end.y * canvasHeight)
            ctx.stroke()
          }
        }
        stroke.points.push(end)
      }
    }
    currentRef.current = null
    setDrawing(false)
    setMessage(onDraftRef.current ? '已记录这一笔，可继续写或保存' : '已记录签名')
    emit()
  }

  const undo = () => {
    if (disabled || !strokesRef.current.length) return
    strokesRef.current.pop()
    currentRef.current = null
    redraw()
    const has = strokesRef.current.length > 0
    setHasInk(has)
    setMessage(has ? '已撤销一笔' : '已清空签名')
    emit()
  }

  const clear = () => {
    if (disabled) return
    strokesRef.current = []
    currentRef.current = null
    redraw()
    setHasInk(false)
    setMessage('已清空签名')
    emit()
  }

  return (
    <div className={`signature-pad${disabled ? ' is-disabled' : ''} ${className}`.trim()}>
      <div className="sp-head">
        <span className="sp-label">{label}</span>
        <div className="sp-tools">
          <button type="button" className="sp-tool" onClick={undo} disabled={disabled || !hasInk} aria-label="撤销上一笔" title="撤销">
            <Undo2 size={13} />
          </button>
          <button type="button" className="sp-tool" onClick={clear} disabled={disabled || !hasInk} aria-label="清除签名" title="清除">
            <Eraser size={13} />
          </button>
        </div>
      </div>
      <div className="sp-canvas-wrap" style={{ height }}>
        <canvas
          ref={canvasRef}
          className="sp-canvas"
          role="img"
          aria-label="签名画板：按住并拖动完成签名"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          onPointerLeave={(event) => { if (event.pointerType === 'mouse' && drawingRef.current) finishStroke() }}
        />
        {!hasInk ? (
          <span className="sp-placeholder" aria-hidden="true">
            <Redo2 size={15} /> 在这里签下你的名字
          </span>
        ) : null}
        <span className="sp-baseline" aria-hidden="true" />
      </div>
      <div className="sp-foot">
        <span>{hint}</span>
        <span className="sp-dot" aria-hidden="true" />
      </div>
      <span className="motion-sr-only" aria-live="polite">{message}</span>
    </div>
  )
}