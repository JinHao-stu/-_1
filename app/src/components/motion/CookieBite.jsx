import React, { useEffect, useRef, useState } from 'react'
import { Check, Cookie } from 'lucide-react'
import { usePrefersReducedMotion } from './spring.js'
import './CookieBite.css'

const CRUMB_ANGLES = [
  { dx: 34, dy: -18, delay: 0.12 },
  { dx: 48, dy: 6, delay: 0.32 },
  { dx: 30, dy: 26, delay: 0.5 },
  { dx: 54, dy: -30, delay: 0.36 },
  { dx: 18, dy: 34, delay: 0.58 },
  { dx: 44, dy: 22, delay: 0.62 },
]

/**
 * CookieBite — 确认弹层：接受时三口吃掉饼干、掉碎屑、折叠成一张小票；
 * 拒绝时饼干弹飞。
 *
 * 用法：
 *   <CookieBite
 *     open={confirmOpen}
 *     title="清除本地数据？"
 *     description="会清空本机浏览器里的偏好、签名与缓存。"
 *     acceptLabel="接受并清除"
 *     declineLabel="再想想"
 *     receiptText="本地数据已清除"
 *     onAccept={clearLocalData}
 *     onDecline={() => setConfirmOpen(false)}
 *     onClose={() => setConfirmOpen(false)}
 *   />
 */
export default function CookieBite({
  open = false,
  title = '确定要这样做吗？',
  description = '',
  acceptLabel = '接受',
  declineLabel = '再想想',
  receiptText = '已完成',
  onAccept,
  onDecline,
  onClose,
  children,
}) {
  const reduce = usePrefersReducedMotion()
  const [stage, setStage] = useState('idle') // idle | biting | receipt | leaving
  const acceptRef = useRef(null)
  const timersRef = useRef([])
  const titleId = useRef(`cookie-title-${Math.random().toString(36).slice(2, 8)}`)

  const clearTimers = () => {
    timersRef.current.forEach((timer) => clearTimeout(timer))
    timersRef.current = []
  }

  useEffect(() => {
    if (open) setStage('idle')
    else clearTimers()
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const timer = setTimeout(() => acceptRef.current?.focus(), 60)
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      if (stage === 'biting' || stage === 'leaving') return
      if (stage === 'receipt') onClose?.()
      else decline()
    }
    window.addEventListener('keydown', onKey)
    return () => { clearTimeout(timer); window.removeEventListener('keydown', onKey) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, stage])

  useEffect(() => () => clearTimers(), [])

  const accept = () => {
    if (stage !== 'idle') return
    onAccept?.()
    if (reduce) {
      setStage('receipt')
      return
    }
    setStage('biting')
    const toReceipt = setTimeout(() => setStage('receipt'), 980)
    timersRef.current.push(toReceipt)
  }

  const decline = () => {
    if (stage !== 'idle') {
      if (stage === 'receipt') onClose?.()
      return
    }
    if (reduce) {
      onDecline?.()
      onClose?.()
      return
    }
    setStage('leaving')
    const done = setTimeout(() => {
      onDecline?.()
      onClose?.()
    }, 430)
    timersRef.current.push(done)
  }

  if (!open) return null

  return (
    <div
      className="cookie-bite-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) decline() }}
    >
      <div
        className={`cookie-bite${reduce ? ' is-reduced' : ''}`}
        data-stage={stage}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId.current}
      >
        {stage === 'receipt' ? (
          <div className="cb-receipt" role="status">
            <div className="cb-receipt-head">
              <span className="cb-receipt-check" aria-hidden="true"><Check size={13} strokeWidth={2.6} /></span>
              收据 · RECEIPT
            </div>
            <div className="cb-receipt-body">{receiptText}</div>
            <div className="cb-receipt-line" aria-hidden="true" />
            <button type="button" className="cb-btn cb-btn-primary cb-receipt-done" onClick={() => onClose?.()}>
              完成
            </button>
          </div>
        ) : (
          <>
            <div className="cb-cookie-zone">
              <div className="cb-cookie" aria-hidden="true">
                <span className="cb-chip c1" />
                <span className="cb-chip c2" />
                <span className="cb-chip c3" />
                <span className="cb-chip c4" />
                <span className="cb-bite b1" />
                <span className="cb-bite b2" />
                <span className="cb-bite b3" />
              </div>
              <div className="cb-crumbs" aria-hidden="true">
                {CRUMB_ANGLES.map((crumb, index) => (
                  <span
                    key={index}
                    className="cb-crumb"
                    style={{ '--dx': `${crumb.dx}px`, '--dy': `${crumb.dy}px`, animationDelay: `${crumb.delay}s` }}
                  />
                ))}
              </div>
            </div>

            <h2 className="cb-title" id={titleId.current}>{title}</h2>
            {description ? <p className="cb-desc">{description}</p> : null}
            {children}

            <div className="cb-actions">
              <button type="button" className="cb-btn cb-btn-ghost" onClick={decline}>
                {declineLabel}
              </button>
              <button type="button" ref={acceptRef} className="cb-btn cb-btn-primary" onClick={accept}>
                <Cookie size={13} /> {acceptLabel}
              </button>
            </div>
          </>
        )}
        <span className="motion-sr-only" aria-live="polite">
          {stage === 'biting' ? '正在处理' : stage === 'receipt' ? receiptText : stage === 'leaving' ? '已取消' : ''}
        </span>
      </div>
    </div>
  )
}