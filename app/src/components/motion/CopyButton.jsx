import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { SPRINGS, createSpring, tickSpring, usePrefersReducedMotion, useTicker } from './spring.js'
import './CopyButton.css'

function fallbackCopy(value) {
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    area.style.pointerEvents = 'none'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch { return false }
}

/**
 * CopyButton — 复制图标变对勾、Copy→Copied 滚动、宽度弹簧变化。
 *
 * 用法：
 *   <CopyButton text={code} />
 *   <CopyButton getText={() => selectedText()} labels={{ copy: '复制', copied: '已复制' }} compact />
 */
export default function CopyButton({
  text = '',
  getText,
  labels,
  compact = false,
  className = '',
  onCopied,
  disabled = false,
  ariaLabel = '复制',
}) {
  const reduce = usePrefersReducedMotion()
  const [copied, setCopied] = useState(false)
  const btnRef = useRef(null)
  const copyLabelRef = useRef(null)
  const copiedLabelRef = useRef(null)
  const timerRef = useRef(0)
  const springsRef = useRef({ width: createSpring(compact ? 58 : 76, SPRINGS.pixel) })
  const [ticking, setTicking] = useState(false)

  const copyLabel = labels?.copy ?? '复制'
  const copiedLabel = labels?.copied ?? '已复制'

  const doCopy = async () => {
    if (disabled) return
    const value = typeof getText === 'function' ? String(getText() ?? '') : String(text ?? '')
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
        ok = true
      }
    } catch { ok = false }
    if (!ok) ok = fallbackCopy(value)
    if (!ok) return
    setCopied(true)
    onCopied?.(value)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1600)
  }

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const applyWidth = () => {
    if (btnRef.current) btnRef.current.style.width = `${Math.max(36, springsRef.current.width.value).toFixed(2)}px`
  }

  useTicker((dt) => {
    if (tickSpring(springsRef.current.width, dt)) {
      applyWidth()
      setTicking(false)
    } else {
      applyWidth()
    }
  }, ticking)

  useLayoutEffect(() => {
    const activeLabel = copied ? copiedLabelRef.current : copyLabelRef.current
    const width = activeLabel ? activeLabel.offsetWidth : 0
    const padX = compact ? 7 : 12
    const icon = compact ? 12 : 14
    const gap = compact ? 5 : 6
    const target = Math.max(compact ? 48 : 64, width + padX * 2 + icon + gap)
    const spring = springsRef.current.width
    spring.target = target
    if (reduce) {
      spring.value = target
      spring.velocity = 0
      applyWidth()
      setTicking(false)
    } else {
      setTicking(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copied, compact, copyLabel, copiedLabel, reduce])

  return (
    <button
      ref={btnRef}
      type="button"
      className={`copy-btn${compact ? ' is-compact' : ''}${copied ? ' is-copied' : ''} ${className}`.trim()}
      onClick={doCopy}
      disabled={disabled}
      aria-label={copied ? copiedLabel : ariaLabel}
      title={copied ? copiedLabel : ariaLabel}
    >
      <span className="cb-icon" aria-hidden="true">
        <Copy size={compact ? 11 : 13} className="cb-copy" />
        <Check size={compact ? 11 : 13} className="cb-check" />
      </span>
      <span className="cb-label-roll" aria-hidden="true">
        <span className="cb-label" ref={copyLabelRef}>{copyLabel}</span>
        <span className="cb-label" ref={copiedLabelRef}>{copiedLabel}</span>
      </span>
      <span className="motion-sr-only" aria-live="polite">{copied ? copiedLabel : ''}</span>
    </button>
  )
}