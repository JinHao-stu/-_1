import React, { useEffect, useRef, useState } from 'react'
import { Heart, QrCode, Sparkles, Star } from 'lucide-react'
import Modal from './ui/Modal.jsx'
import { Btn } from './ui/ui.jsx'
import PeekRating from './bits/micro/PeekRating.jsx'
import { useApp } from '../lib/app-context.jsx'
import { useToast } from '../views/shared.js'
import SwipeToast from './bits/micro/SwipeToast.jsx'
import './social.css'

function PulseHeart({ active, onClick, count }) {
  return (
    <button type="button" className={`pulse-heart${active ? ' is-on' : ''}`} onClick={onClick} aria-pressed={active} aria-label={active ? '取消星标' : '点亮 COISLE'}>
      <span className="pulse-heart-ripple" aria-hidden="true" />
      <Heart size={26} fill={active ? 'currentColor' : 'none'} strokeWidth={1.6} />
      <span className="pulse-heart-count">{count}</span>
    </button>
  )
}

function TearTicket({ text, fresh }) {
  return (
    <div className={`tear-ticket${fresh ? ' is-fresh' : ''}`}>
      <div className="tear-ticket-stub">
        <Sparkles size={14} />
        <span>ADMIT ONE</span>
      </div>
      <div className="tear-ticket-body">
        <div className="ui-mono tear-ticket-kicker">COISLE · 共屿入场券</div>
        <div className="tear-ticket-code">{text}</div>
        <div className="tear-ticket-note">星标不会解锁功能，只表示你愿意让这座小岛继续亮着。</div>
      </div>
      <div className="tear-ticket-holes" aria-hidden="true" />
    </div>
  )
}

export default function SocialStrip({ compact = false }) {
  const { social, toggleStar, rateSocial } = useApp()
  const [busy, setBusy] = useState(false)
  const [donateOpen, setDonateOpen] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [toast, showToast] = useToast()
  const timer = useRef(null)
  const data = social || {}
  const donate = data.donate || {}

  useEffect(() => () => clearTimeout(timer.current), [])

  const onStar = async () => {
    if (busy) return
    setBusy(true)
    try {
      const next = await toggleStar()
      if (next?.starred && !data.starred) {
        setFresh(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setFresh(false), 2400)
      }
    } catch (err) {
      showToast(err?.message || '点亮失败，请稍后重试', 'warn')
    } finally {
      setBusy(false)
    }
  }

  const onRate = async (value) => {
    try { await rateSocial(value) } catch (err) {
      showToast(err?.message || '评分保存失败，请稍后重试', 'warn')
    }
  }

  return (
    <section className={`glass social-strip${compact ? ' is-compact' : ''}`}>
      <div className="social-star">
        <PulseHeart active={Boolean(data.starred)} count={data.stars || 0} onClick={onStar} />
        <div>
          <div className="social-title">点亮共屿</div>
          <div className="ui-muted">{data.stars || 0} 人按下了这一下 · 跨设备计数</div>
        </div>
      </div>

      <div className="social-rate">
        <div className="social-title">给 COISLE 打分</div>
        <div className="social-rate-row">
          <PeekRating value={data.rating?.mine || 0} onChange={onRate} />
          <span className="ui-mono">
            {data.rating?.count ? `${data.rating.average} / 5 · ${data.rating.count} 人` : '还没有人打分'}
          </span>
        </div>
        {data.rating?.mine ? <div className="ui-muted">你打了 {data.rating.mine} 分，点击可修改。</div> : null}
      </div>

      <div className="social-donate">
        <button type="button" className="social-donate-btn" onClick={() => setDonateOpen(true)}>
          <QrCode size={16} />
          <span>{donate.enabled ? '请开发者喝杯咖啡' : '打赏 / 支持'}</span>
        </button>
      </div>

      {data.ticket ? <TearTicket text={data.ticket} fresh={fresh} /> : null}

      <SwipeToast toast={toast} />
      <Modal
        open={donateOpen}
        onClose={() => setDonateOpen(false)}
        title={donate.title || '支持 COISLE'}
        subtitle={donate.enabled ? '扫码打赏完全自愿，不影响任何功能。' : '站长还没有配置打赏二维码。'}
        footer={<Btn size="sm" variant="ghost" onClick={() => setDonateOpen(false)}>关闭</Btn>}
      >
        {donate.enabled && donate.qr ? (
          <div className="social-donate-modal">
            <img src={donate.qr} alt="打赏二维码" />
            {donate.note ? <p className="ui-muted">{donate.note}</p> : null}
            <div className="ui-mono social-developer">JH &amp; XRY · Developer · best wishes to you</div>
          </div>
        ) : (
          <div className="ui-stack">
            <div className="social-donate-empty">
              <Star size={18} />
              <span>打赏二维码可在「设置 → 高级 → 开发者与支持」中配置。</span>
            </div>
            <p className="ui-muted">如果你正在使用自己部署的 COISLE，可以把自己的收款码放进站点设置。</p>
          </div>
        )}
      </Modal>
    </section>
  )
}