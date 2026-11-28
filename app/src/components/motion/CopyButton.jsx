import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { usePrefersReducedMotion } from './spring.js'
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
 * CopyButton — 复制图标变对勾、Copy→Copied 滚动、宽度随文案稳定过渡。
 *
 * 宽度用 CSS transition（由 JS 设置精确目标 px），避免 rAF 弹簧与
 * 文案切换不同步造成动画中途卡住；定时器在卸载与重复点击时都正确清理。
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
  const mountedRef = useRef(false)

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
    // 重复点击时重置时钟，避免提前/缺失消失；卸载时清理。
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1600)
  }

  useEffect(() => () => clearTimeout(timerRef.current), [])

  // 文案/档位变化时，把按钮宽度设成对应文案的精确目标 px；
  // 由 CSS transition 负责补间。首帧不带动画，防止出现从“自动宽度”跳过。
  useLayoutEffect(() => {
    const el = btnRef.current
    if (!el) return
    const source = copied ? copiedLabelRef.current : copyLabelRef.current
    const width = source ? Math.ceil(source.getBoundingClientRect().width) : 0
    const padX = compact ? 7 : 12
    const icon = compact ? 12 : 14
    const gap = compact ? 5 : 6
    const target = Math.max(compact ? 48 : 64, width + padX * 2 + icon + gap)
    if (!mountedRef.current || reduce) {
      el.style.transition = 'none'
      el.style.width = `${target}px`
      if (!mountedRef.current && !reduce) {
        // 让首帧先以原始宽度落定，再恢复 transition，从“已是目标宽度”过渡到后续变化
        void el.offsetWidth
        requestAnimationFrame(() => { el.style.transition = '' })
      }
    } else {
      el.style.transition = ''
      el.style.width = `${target}px`
    }
    mountedRef.current = true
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