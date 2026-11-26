import React, { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// 所有浮层都挂到 document.body：
// Shell 的内容容器带 motion filter / overflow，节点 SVG 又晚于 header 绘制，
// 内联 absolute 菜单会被裁切或被节点盖住。portal + fixed 是唯一稳定的解法。
export function Portal({ children }) {
  const [host, setHost] = useState(null)
  useEffect(() => { setHost(document.body) }, [])
  if (!host) return null
  return createPortal(children, host)
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

// anchorRef：菜单按钮；point：右键菜单的 client 坐标。
// align='end' 时右对齐按钮，避免宽菜单溢出屏幕。
export function PortalMenu({
  open,
  anchorRef,
  anchorRect,
  align = 'end',
  offset = 8,
  point = null,
  width = 0,
  className = '',
  style,
  role = 'menu',
  ariaLabel,
  autoFocus = false,
  onPointerDown,
  children,
}) {
  const [pos, setPos] = useState(null)

  useLayoutEffect(() => {
    if (!open) { setPos(null); return undefined }
    const place = () => {
      if (point) {
        setPos({
          left: clamp(point.x, 8, Math.max(8, window.innerWidth - (width || 220) - 8)),
          top: clamp(point.y, 8, Math.max(8, window.innerHeight - 340)),
        })
        return
      }
      const rect = anchorRect || anchorRef?.current?.getBoundingClientRect?.()
      if (!rect) return
      const next = align === 'end'
        ? { right: Math.max(8, window.innerWidth - rect.right), top: rect.bottom + offset }
        : { left: Math.max(8, rect.left), top: rect.bottom + offset }
      // 下方空间不足时翻到按钮上方。
      if (next.top > window.innerHeight - 180) next.top = Math.max(8, rect.top - 8 - (pos?.height || 0))
      setPos(next)
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
    // pos?.height 不参与依赖：只在开关 / 锚点变化时重排。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, anchorRef, anchorRect?.left, anchorRect?.top, anchorRect?.right, anchorRect?.bottom, align, offset, point?.x, point?.y, width])

  if (!pos) return null
  return (
    <Portal>
      <div
        className={`mm-pop ${className}`}
        style={{ position: 'fixed', zIndex: 1150, maxWidth: 'calc(100vw - 16px)', ...pos, ...(width ? { width } : null), ...style }}
        role={role}
        aria-label={ariaLabel}
        tabIndex={autoFocus ? -1 : undefined}
        onPointerDown={onPointerDown}
      >
        {children}
      </div>
    </Portal>
  )
}