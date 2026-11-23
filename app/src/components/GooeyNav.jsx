import React, {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring } from 'framer-motion'
import './gooey-nav.css'

const BLOB_SIZE = 26

/**
 * GooeyNav — ReactBits 风格的黏性 pill 指示器导航。
 *
 * props:
 *  - items     [{ id, label, icon? }]，icon 可传 lucide 组件或已渲染元素
 *  - value     当前激活项的 id
 *  - onChange  (id) => void，点击 / 方向键选择时触发
 *  - orientation  'vertical' | 'horizontal'（默认 vertical）
 *  - label     nav 的 aria-label
 *  - className / style
 *
 * 指示层包含 pill + 跟随悬停的 blob，二者由 SVG feGaussianBlur / feColorMatrix
 * 滤镜粘连在一起；文字层在滤镜之上，保持清晰。键盘：Tab 进入，↑↓ 或 ←→ 切换，
 * Home / End 跳到首尾。
 */
export default function GooeyNav({
  items = [],
  value,
  onChange,
  orientation = 'vertical',
  label = '分区导航',
  className = '',
  style,
}) {
  const navRef = useRef(null)
  const itemRefs = useRef([])
  const [hovered, setHovered] = useState(-1)
  const reduceMotion = useReducedMotion()
  const rawId = useId()
  const filterId = `gooey-nav-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const vertical = orientation !== 'horizontal'

  const activeIndex = Math.max(0, items.findIndex((item) => item.id === value))

  // raw → spring（reduced motion 时直接使用 raw）
  const pillRawX = useMotionValue(0)
  const pillRawY = useMotionValue(0)
  const pillRawW = useMotionValue(0)
  const pillRawH = useMotionValue(0)
  const blobRawX = useMotionValue(0)
  const blobRawY = useMotionValue(0)
  const pillX = useSpring(pillRawX, { stiffness: 460, damping: 38, mass: 0.7 })
  const pillY = useSpring(pillRawY, { stiffness: 460, damping: 38, mass: 0.7 })
  const pillW = useSpring(pillRawW, { stiffness: 460, damping: 40, mass: 0.7 })
  const pillH = useSpring(pillRawH, { stiffness: 460, damping: 40, mass: 0.7 })
  const blobX = useSpring(blobRawX, { stiffness: 260, damping: 24, mass: 0.6 })
  const blobY = useSpring(blobRawY, { stiffness: 260, damping: 24, mass: 0.6 })

  const measurePill = useCallback((index) => {
    const el = itemRefs.current[index]
    if (!el) return
    pillRawX.set(el.offsetLeft + 3)
    pillRawY.set(el.offsetTop + 3)
    pillRawW.set(Math.max(20, el.offsetWidth - 6))
    pillRawH.set(Math.max(22, el.offsetHeight - 6))
  }, [pillRawX, pillRawY, pillRawW, pillRawH])

  const measureBlob = useCallback((index) => {
    const el = itemRefs.current[index]
    if (!el) return
    blobRawX.set(el.offsetLeft + el.offsetWidth / 2 - BLOB_SIZE / 2)
    blobRawY.set(el.offsetTop + el.offsetHeight / 2 - BLOB_SIZE / 2)
  }, [blobRawX, blobRawY])

  useLayoutEffect(() => {
    measurePill(activeIndex)
  }, [activeIndex, items.length, orientation, measurePill])

  useLayoutEffect(() => {
    measureBlob(hovered >= 0 ? hovered : activeIndex)
  }, [hovered, activeIndex, items.length, orientation, measureBlob])

  useEffect(() => {
    let alive = true
    const reflow = () => {
      if (!alive) return
      measurePill(activeIndex)
      measureBlob(hovered >= 0 ? hovered : activeIndex)
    }
    window.addEventListener('resize', reflow)
    let observer
    if (typeof ResizeObserver !== 'undefined' && navRef.current) {
      observer = new ResizeObserver(reflow)
      observer.observe(navRef.current)
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(reflow).catch(() => {})
    }
    return () => {
      alive = false
      window.removeEventListener('resize', reflow)
      observer?.disconnect()
    }
  }, [activeIndex, hovered, measurePill, measureBlob])

  const handleKeyDown = (event) => {
    const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft'
    const nextKey = vertical ? 'ArrowDown' : 'ArrowRight'
    const current = itemRefs.current.findIndex((el) => el === document.activeElement)
    if (current < 0) return
    let next = null
    if (event.key === prevKey) next = (current - 1 + items.length) % items.length
    else if (event.key === nextKey) next = (current + 1) % items.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.length - 1
    if (next == null || !items[next]) return
    event.preventDefault()
    itemRefs.current[next]?.focus()
    onChange?.(items[next].id)
  }

  const indicatorStyle = (raw, spring) => (reduceMotion ? raw : spring)

  return (
    <nav
      ref={navRef}
      className={`gooey-nav gooey-nav-${vertical ? 'vertical' : 'horizontal'} ${className}`.trim()}
      style={style}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      onKeyDown={handleKeyDown}
      onMouseLeave={() => setHovered(-1)}
    >
      <svg className="gooey-nav-defs" aria-hidden="true" focusable="false">
        <defs>
          <filter id={filterId} x="-40%" y="-40%" width="180%" height="180%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9"
              result="goo"
            />
          </filter>
        </defs>
      </svg>

      <div className="gooey-nav-goo" style={{ filter: `url(#${filterId})` }} aria-hidden="true">
        <motion.span
          className="gooey-nav-pill"
          style={{
            x: indicatorStyle(pillRawX, pillX),
            y: indicatorStyle(pillRawY, pillY),
            width: indicatorStyle(pillRawW, pillW),
            height: indicatorStyle(pillRawH, pillH),
          }}
        />
        <motion.span
          className="gooey-nav-blob"
          style={{
            x: indicatorStyle(blobRawX, blobX),
            y: indicatorStyle(blobRawY, blobY),
            width: BLOB_SIZE,
            height: BLOB_SIZE,
          }}
        />
      </div>

      {items.map((item, index) => {
        const on = index === activeIndex
        const icon = React.isValidElement(item.icon)
          ? item.icon
          : item.icon
            ? React.createElement(item.icon, { size: 14, strokeWidth: 1.8, 'aria-hidden': true })
            : null
        return (
          <button
            key={item.id}
            ref={(el) => { itemRefs.current[index] = el }}
            type="button"
            className={`gooey-nav-item${on ? ' is-on' : ''}`}
            aria-current={on ? 'true' : undefined}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange?.(item.id)}
            onMouseEnter={() => setHovered(index)}
            onFocus={() => setHovered(index)}
            onBlur={() => setHovered(-1)}
          >
            {icon}
            <span className="gooey-nav-label">{item.label}</span>
          </button>
        )
      })}
    </nav>
  )
}