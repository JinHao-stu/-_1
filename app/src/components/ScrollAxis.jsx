import React, { useCallback, useEffect, useRef, useState } from 'react'
import '../styles/scroll-axis.css'

const MIN_THUMB_PCT = 7
const SKIP_CLOSEST = '.tool-dock, .side-rail, .md-pre, .composer-input, .composer-bar'

function findScrollTarget() {
  const main = document.querySelector('.app-main')
  if (!main) return null
  let best = null
  let bestRange = 0
  for (const el of main.querySelectorAll('*')) {
    if (el.closest(SKIP_CLOSEST)) continue
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') continue
    if (!/(auto|scroll)/.test(style.overflowY)) continue
    const range = el.scrollHeight - el.clientHeight
    if (range < 24 || el.clientHeight < 48) continue
    if (range > bestRange) { best = el; bestRange = range }
  }
  return best
}

/** 每个界面的右侧滚动轴：点击/拖动定位，滚动时实时反映位置。 */
export default function ScrollAxis({ view }) {
  const [target, setTarget] = useState(null)
  const [metrics, setMetrics] = useState({ progress: 0, thumb: 100, visible: false })
  const [active, setActive] = useState(false)
  const dragRef = useRef(false)
  const hoverRef = useRef(false)
  const hideTimer = useRef(0)
  const trackRef = useRef(null)
  const targetRef = useRef(null)
  const metricsTimer = useRef(0)

  const wake = useCallback(() => {
    setActive(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      if (!dragRef.current && !hoverRef.current) setActive(false)
    }, 1250)
  }, [])

  const read = useCallback(() => {
    const el = targetRef.current
    if (!el || !el.isConnected) {
      setMetrics({ progress: 0, thumb: 100, visible: false })
      return
    }
    const range = el.scrollHeight - el.clientHeight
    if (range < 24 || el.clientHeight < 48) {
      setMetrics({ progress: 0, thumb: 100, visible: false })
      return
    }
    const progress = Math.min(1, Math.max(0, el.scrollTop / range))
    const thumb = Math.min(100, Math.max(MIN_THUMB_PCT, (el.clientHeight / el.scrollHeight) * 100))
    setMetrics({ progress, thumb, visible: true })
  }, [])

  const attach = useCallback((el) => {
    if (!el) {
      // 懒加载空档保留仍可见的容器；切到无滚动页面时清掉隐藏的旧容器。
      const current = targetRef.current
      const stillVisible = current && current.isConnected && current.clientHeight >= 48 && current.offsetParent !== null
      if (!stillVisible && current) {
        targetRef.current = null
        setTarget(null)
        setMetrics({ progress: 0, thumb: 100, visible: false })
      }
      return
    }
    if (targetRef.current === el) { read(); return }
    targetRef.current = el
    setTarget(el)
    read()
  }, [read])

  useEffect(() => {
    let observer = null
    let timers = []
    const scan = () => attach(findScrollTarget())
    const scheduleScan = () => {
      timers.forEach((t) => clearTimeout(t))
      timers = [120, 420, 900].map((ms) => setTimeout(scan, ms))
    }
    scheduleScan()
    const main = document.querySelector('.app-main')
    if (main && typeof MutationObserver === 'function') {
      observer = new MutationObserver(() => {
        clearTimeout(metricsTimer.current)
        metricsTimer.current = window.setTimeout(scan, 260)
      })
      observer.observe(main, { childList: true, subtree: true })
    }
    window.addEventListener('resize', scheduleScan)
    return () => {
      timers.forEach((t) => clearTimeout(t))
      clearTimeout(metricsTimer.current)
      observer?.disconnect()
      window.removeEventListener('resize', scheduleScan)
    }
  }, [view, attach])

  useEffect(() => {
    const el = target
    if (!el) { setMetrics({ progress: 0, thumb: 100, visible: false }); return undefined }
    let timer = 0
    const onScroll = () => {
      wake()
      if (timer) return
      timer = window.setTimeout(() => { timer = 0; read() }, 48)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    read()
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (timer) window.clearTimeout(timer)
    }
  }, [target, read, wake])

  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  const applyRatio = (ratio) => {
    const el = targetRef.current
    if (!el) return
    const range = el.scrollHeight - el.clientHeight
    el.scrollTop = Math.min(1, Math.max(0, ratio)) * range
    read()
  }

  const ratioFromEvent = (event) => {
    const track = trackRef.current
    if (!track) return 0
    const rect = track.getBoundingClientRect()
    return rect.height ? (event.clientY - rect.top) / rect.height : 0
  }

  const onPointerDown = (event) => {
    if (!metrics.visible) return
    event.preventDefault()
    dragRef.current = true
    wake()
    applyRatio(ratioFromEvent(event))
    try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* synthetic pointer */ }
  }

  const onPointerMove = (event) => {
    if (!dragRef.current) return
    applyRatio(ratioFromEvent(event))
  }

  const onPointerUp = (event) => {
    dragRef.current = false
    try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* already released */ }
  }

  if (!metrics.visible) return null

  const thumbTop = metrics.progress * (100 - metrics.thumb)

  return (
    <div className={`scroll-axis${active ? ' is-active' : ''}`} data-target={target ? String(target.className || target.tagName).slice(0, 80) : ''}>
      <div
        ref={trackRef}
        className="scroll-axis-track"
        onPointerEnter={() => { hoverRef.current = true; wake() }}
        onPointerLeave={() => { hoverRef.current = false; wake() }}
        role="scrollbar"
        aria-label="页面滚动位置"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(metrics.progress * 100)}
        tabIndex={-1}
        title="拖动或点击快速定位"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={(event) => {
          const el = targetRef.current
          if (!el) return
          wake()
          el.scrollTop += event.deltaY
          read()
        }}
      >
        <span
          className="scroll-axis-thumb"
          style={{ top: `${thumbTop}%`, height: `${metrics.thumb}%` }}
        />
      </div>
    </div>
  )
}