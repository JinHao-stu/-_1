import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePrefersReducedMotion } from './spring.js'
import './MarkerText.css'

const MarkContext = createContext(null)

function wavy(x, y, width, amplitude = 1.6) {
  const steps = Math.max(4, Math.round(width / 9))
  let d = `M ${x.toFixed(1)} ${y.toFixed(1)}`
  for (let index = 1; index <= steps; index += 1) {
    const px = x + (width * index) / steps
    const py = y + Math.sin(index * 1.35) * amplitude
    const cx = x + (width * (index - 0.5)) / steps
    const cy = py + (index % 2 ? amplitude : -amplitude)
    d += ` Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)}`
  }
  return d
}

function roundedRect(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2)
  return [
    `M ${x + r} ${y}`,
    `H ${x + width - r}`,
    `Q ${x + width} ${y} ${x + width} ${y + r}`,
    `V ${y + height - r}`,
    `Q ${x + width} ${y + height} ${x + width - r} ${y + height}`,
    `H ${x + r}`,
    `Q ${x} ${y + height} ${x} ${y + height - r}`,
    `V ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    'Z',
  ].join(' ')
}

function ellipsePath(x, y, width, height) {
  const rx = width / 2
  const ry = height / 2
  const cx = x + rx
  const cy = y + ry
  return `M ${cx - rx} ${cy} a ${rx} ${ry} 0 1 0 ${width} 0 a ${rx} ${ry} 0 1 0 ${-width} 0`
}

function mergeRects(rects) {
  const sorted = [...rects]
    .filter((rect) => rect.width > 2 && rect.height > 2)
    .sort((a, b) => a.top - b.top || a.left - b.left)
  const merged = []
  for (const rect of sorted) {
    const last = merged[merged.length - 1]
    const sameLine = last && Math.abs(last.top - rect.top) < Math.min(last.height, rect.height) * 0.55
    const adjacent = last && rect.left >= last.left && rect.left - (last.left + last.width) < 18
    if (sameLine && adjacent) {
      const right = Math.max(last.left + last.width, rect.left + rect.width)
      last.width = right - last.left
      last.height = Math.max(last.height, rect.height)
    } else {
      merged.push({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })
    }
  }
  return merged
}

function shapeFor(variant, rect) {
  const { x, y, w, h } = rect
  if (variant === 'underline') return { d: wavy(x + 1, y + h * 0.96, Math.max(2, w - 2)), strokeWidth: 2.4, opacity: 0.9 }
  if (variant === 'strike') return { d: wavy(x + 1, y + h * 0.54, Math.max(2, w - 2), 1.1), strokeWidth: 2.1, opacity: 0.85 }
  if (variant === 'box') return { d: roundedRect(x - 3, y - 2, w + 6, h + 4, Math.min(9, h * 0.32)), strokeWidth: 1.8, opacity: 0.9 }
  if (variant === 'circle') return { d: ellipsePath(x - 5, y - 3, w + 10, h + 7), strokeWidth: 2, opacity: 0.9 }
  return { d: `M ${(x + 2).toFixed(1)} ${(y + h * 0.55).toFixed(1)} L ${(x + w - 2).toFixed(1)} ${(y + h * 0.55).toFixed(1)}`, strokeWidth: h * 0.62, opacity: 0.3 }
}

/** 被 MarkerText 包裹的文本片段；variant: highlight | underline | circle | box | strike */
export function Mark({ children, variant = 'highlight', color, className = '' }) {
  const context = useContext(MarkContext)
  const ref = useRef(null)
  const id = useId()

  useEffect(() => {
    if (!context || !ref.current) return undefined
    return context.register(id, { element: ref.current, variant, color })
  }, [context, id, variant, color])

  return (
    <span ref={ref} className={`marker-mark marker-${variant} ${className}`.trim()} data-variant={variant}>
      {children}
    </span>
  )
}

/**
 * MarkerText — 手绘高亮 / 下划线 / 圈 / 框 / 删除线，按阅读顺序描边。
 *
 * 用法：
 *   <MarkerText>
 *     <Mark variant="underline">今天，想弄懂一个概念</Mark>
 *   </MarkerText>
 *
 * 覆盖层是绝对定位的 SVG，不参与布局，也不会改变原文换行。
 */
export default function MarkerText({ children, className = '', delay = 0 }) {
  const reduce = usePrefersReducedMotion()
  const hostRef = useRef(null)
  const marksRef = useRef(new Map())
  const [version, setVersion] = useState(0)
  const [shapes, setShapes] = useState([])
  const [drawn, setDrawn] = useState(false)

  const register = useCallback((id, payload) => {
    const previous = marksRef.current.get(id)
    marksRef.current.set(id, payload)
    // 同一 Mark 重复注册（StrictMode / context 抖动）时不再触发重渲染，避免更新风暴。
    if (!previous || previous.element !== payload.element || previous.variant !== payload.variant || previous.color !== payload.color) {
      setVersion((value) => value + 1)
    }
    return () => {
      const current = marksRef.current.get(id)
      if (current && current.element !== payload.element) return
      marksRef.current.delete(id)
      setVersion((value) => value + 1)
    }
  }, [])
  // context 必须是稳定引用：Mark 的注册 effect 依赖它，每次新建对象会触发无限重渲染。
  const contextValue = useMemo(() => ({ register }), [register])

  useEffect(() => {
    if (reduce) {
      setDrawn(true)
      return undefined
    }
    const host = hostRef.current
    if (!host || typeof IntersectionObserver === 'undefined') {
      setDrawn(true)
      return undefined
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setDrawn(true)
        observer.disconnect()
      }
    }, { threshold: 0.35 })
    observer.observe(host)
    return () => observer.disconnect()
  }, [reduce])

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false

    const measure = () => {
      if (cancelled) return
      const hostRect = host.getBoundingClientRect()
      const next = []
      let order = 0
      for (const mark of marksRef.current.values()) {
        if (!mark.element || !mark.element.isConnected) continue
        let rects = []
        try {
          const range = document.createRange()
          range.selectNodeContents(mark.element)
          rects = mergeRects([...range.getClientRects()])
        } catch { rects = [] }
        const sorted = rects.sort((a, b) => a.top - b.top || a.left - b.left)
        for (const rect of sorted) {
          const local = {
            x: rect.left - hostRect.left,
            y: rect.top - hostRect.top,
            w: rect.width,
            h: rect.height,
          }
          const shape = shapeFor(mark.variant, local)
          next.push({
            key: `${mark.variant}-${order}`,
            ...shape,
            variant: mark.variant,
            color: mark.color,
            order,
          })
          order += 1
        }
      }
      setShapes(next)
    }

    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(host)
    window.addEventListener('resize', measure)
    if (document.fonts?.ready) document.fonts.ready.then(measure).catch(() => {})
    // SplitText 等入场动画会暂时改变字形位置，稍后再校准一次
    const settle = setTimeout(measure, 950)
    return () => {
      cancelled = true
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      clearTimeout(settle)
    }
  }, [version])

  return (
    <span ref={hostRef} className={`marker-text ${className}`.trim()}>
      <svg className="marker-svg" aria-hidden="true" focusable="false">
        {shapes.map((shape) => (
          <path
            key={shape.key}
            d={shape.d}
            pathLength="1"
            className={`marker-stroke marker-stroke-${shape.variant}${drawn ? ' is-drawn' : ''}`}
            style={{
              strokeWidth: shape.strokeWidth,
              opacity: shape.opacity,
              stroke: shape.color || undefined,
              transitionDelay: drawn ? `${(delay + shape.order * 0.16).toFixed(2)}s` : '0s',
            }}
          />
        ))}
      </svg>
      <MarkContext.Provider value={contextValue}>{children}</MarkContext.Provider>
    </span>
  )
}