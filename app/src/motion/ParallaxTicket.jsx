import React, { useEffect, useRef, useState } from 'react'
import './motion.css'

// Parallax ticket（designbookmark parallax-ticket 的意图）：
// 一张票，跟着指针做小幅 3D 倾斜，二维码永远朝向你。
// 站点二维码用 qrcode 现生成，不依赖外部图片服务。
export default function ParallaxTicket({ title = 'COISLE', subtitle = '把链接带走', url = '', meta = '' }) {
  const [qr, setQr] = useState('')
  const ref = useRef(null)

  useEffect(() => {
    let alive = true
    if (!url) return undefined
    import('qrcode')
      .then((mod) => {
        const QRCode = mod.default || mod
        return QRCode.toDataURL(url, { margin: 1, width: 240, color: { dark: '#2b2430ff', light: '#00000000' } })
      })
      .then((data) => { if (alive) setQr(data) })
      .catch(() => { /* 生成失败就不显示二维码，不影响卡片本身 */ })
    return () => { alive = false }
  }, [url])

  const onMove = (event) => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const px = (event.clientX - rect.left) / rect.width - 0.5
    const py = (event.clientY - rect.top) / rect.height - 0.5
    el.style.setProperty('--ry', `${px * 14}deg`)
    el.style.setProperty('--rx', `${-py * 12}deg`)
  }
  const reset = () => {
    const el = ref.current
    if (!el) return
    el.style.setProperty('--ry', '0deg')
    el.style.setProperty('--rx', '0deg')
  }

  return (
    <div
      className="coisle-ticket"
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={reset}
      style={{ '--rx': '0deg', '--ry': '0deg' }}
    >
      <div className="coisle-ticket-inner">
        <div className="coisle-ticket-main">
          <div className="coisle-ticket-kicker">{subtitle}</div>
          <div className="coisle-ticket-title">{title}</div>
          {meta ? <div className="coisle-ticket-meta">{meta}</div> : null}
          <div className="coisle-ticket-url">{url}</div>
        </div>
        <div className="coisle-ticket-stub">
          {qr ? <img src={qr} alt={`${title} 二维码`} className="coisle-ticket-qr" /> : <span className="coisle-ticket-qr is-empty">…</span>}
          <span className="coisle-ticket-code">{String(url || '').replace(/^https?:\/\//, '').slice(0, 22)}</span>
        </div>
      </div>
    </div>
  )
}
