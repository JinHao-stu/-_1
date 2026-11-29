import React, { useEffect, useState } from 'react'

// 输入框上方浮层的锚点定位。
// 输入框通常嵌在卡片里，卡片有 overflow:hidden，浮层向上溢出会被裁掉。
// 所以浮层一律 portal 到 body，用 fixed 定位贴着锚点元素的矩形走。
export function useAnchoredAbove(anchorRef, open, gap = 8) {
  const [pos, setPos] = useState(null)

  useEffect(() => {
    if (!open) return undefined
    const el = anchorRef?.current
    if (!el) return undefined

    const measure = () => {
      const r = el.getBoundingClientRect()
      if (!r.width) return
      setPos({
        left: r.left,
        width: r.width,
        bottom: Math.max(8, window.innerHeight - r.top + gap),
      })
    }

    measure()
    window.addEventListener('resize', measure)
    // 捕获阶段监听滚动，任何祖先容器滚动都要重新量
    window.addEventListener('scroll', measure, true)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      ro?.disconnect()
    }
  }, [anchorRef, open, gap])

  return pos
}

export function anchoredStyle(pos) {
  if (!pos) return { visibility: 'hidden' }
  return {
    position: 'fixed',
    left: pos.left,
    width: pos.width,
    bottom: pos.bottom,
  }
}