import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, BadgeCheck, BookOpen, Copy, Download, Sparkles } from 'lucide-react'
import Code39 from '../../lib/code39.jsx'
import { loadIdentityCard, loadProfileSettings, ACCENT_OPTIONS } from '../../components/personalization.js'
import './badge.css'

/**
 * 扫码后的名片页（#u/<code>）。
 * 二维码里带 n / s / a 三个短参数，因此不依赖后端也能在任意设备上打开；
 * 如果扫码的人正好在这台设备上，则用本地身份与头像渲染完整名片。
 */
function timeGreeting() {
  try {
    const h = new Date().getHours()
    if (h < 5) return '这个点还在学习，注意休息'
    if (h < 9) return '早安，今天也慢慢来'
    if (h < 12) return '上午好，先做最重要的一件事'
    if (h < 18) return '下午好，记得起来走两步'
    if (h < 23) return '晚上好，今天学到哪了'
    return '夜里安静，适合想清楚一个问题'
  } catch { return '很高兴认识你' }
}

const ACCENT_BG = {
  rose: 'linear-gradient(140deg, #d98aa6 0%, #a8446a 54%, #6d3f63 100%)',
  sand: 'linear-gradient(140deg, #e2bf8f 0%, #b7864c 54%, #7b5730 100%)',
  iris: 'linear-gradient(140deg, #9c8ce0 0%, #6d5bd0 54%, #b04f7a 100%)',
  teal: 'linear-gradient(140deg, #7cc9b6 0%, #1f8a74 54%, #4d7fb5 100%)',
  ink: 'linear-gradient(140deg, #8d88a8 0%, #4a4560 54%, #7a63d6 100%)',
}

function parseHash() {
  try {
    const raw = String(window.location.hash || '')
    const match = raw.match(/^#u\/([^?]+)(?:\?(.*))?$/)
    if (!match) return null
    const code = decodeURIComponent(match[1])
    const params = new URLSearchParams(match[2] || '')
    return {
      code,
      name: params.get('n') || '',
      status: params.get('s') || '',
      accent: params.get('a') || '',
    }
  } catch { return null }
}

export function readBadgeRoute() {
  if (typeof window === 'undefined') return null
  return parseHash()
}

function vcardOf({ name, status, code, bio }) {
  const safe = (value) => String(value || '').replace(/\n/g, ' ').replace(/[,;]/g, ' ')
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${safe(name)}`,
    `ORG:COISLE 共屿`,
    `TITLE:${safe(status)}`,
    `NOTE:${safe(bio || 'COISLE 学习名片')}`,
    `UID:${safe(code)}`,
    'END:VCARD',
  ].join('\n')
}

export default function BadgeView({ route, onEnter }) {
  const [local, setLocal] = useState(null)
  const [copied, setCopied] = useState('')
  const [burst, setBurst] = useState(0)
  const tiltRef = useRef(null)
  const [tilt, setTilt] = useState({ x: 0, y: 0 })

  useEffect(() => {
    let alive = true
    Promise.all([
      loadIdentityCard().catch(() => null),
      Promise.resolve().then(() => loadProfileSettings()),
    ]).then(([identity, profile]) => {
      if (alive) setLocal({ identity, profile })
    })
    return () => { alive = false }
  }, [])

  const code = route?.code || ''
  const mine = Boolean(code && local?.identity?.code === code)
  const accent = route?.accent && ACCENT_BG[route.accent] ? route.accent : (mine ? local?.profile?.cardAccent : 'rose') || 'rose'
  const name = (mine ? local?.profile?.name : '') || route?.name || '一位 COISLE 学习者'
  const status = (mine ? local?.profile?.status : '') || route?.status || '正在把知识拆成可验证的下一步'
  const bio = mine ? local?.profile?.bio : ''
  const initial = String(name || '学').trim().slice(0, 1) || '学'
  const accentLabel = useMemo(
    () => ACCENT_OPTIONS.find((item) => item.key === accent)?.label || '卡片',
    [accent],
  )

  const copy = async (text, kind) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(kind)
      setBurst((n) => n + 1)
      setTimeout(() => setCopied(''), 1400)
    } catch { setCopied('') }
  }

  const save = () => {
    const blob = new Blob([vcardOf({ name, status, code, bio })], { type: 'text/vcard;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${name}-coisle.vcf`
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1200)
    setBurst((n) => n + 1)
  }

  const greet = () => {
    try {
      sessionStorage.setItem('coisle.badgeGreet', JSON.stringify({ name, code, status }))
    } catch { /* 隐私模式 */ }
    onEnter?.()
  }

  const enter = () => onEnter?.()

  return (
    <div className="badge-stage" role="main">
      <div className="badge-aurora" aria-hidden="true" />
      <div className="badge-sparks" aria-hidden="true">
        {Array.from({ length: 26 }, (_, i) => <i key={i} style={{ '--i': i }} />)}
      </div>

      <div className="badge-tilt" ref={tiltRef}
        onPointerMove={(e) => {
          if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
          const rect = e.currentTarget.getBoundingClientRect()
          const px = (e.clientX - rect.left) / rect.width - 0.5
          const py = (e.clientY - rect.top) / rect.height - 0.5
          setTilt({ x: py * -5, y: px * 7 })
        }}
        onPointerLeave={() => setTilt({ x: 0, y: 0 })}
        style={{ transform: `rotateX(${tilt.x.toFixed(2)}deg) rotateY(${tilt.y.toFixed(2)}deg)` }}>
      <div className={`badge-card${mine ? ' is-mine' : ''}`} style={{ '--badge-accent': ACCENT_BG[accent] }}>
        <div className="badge-card-sheen" aria-hidden="true" />
        <div className="badge-eyebrow">
          <span>COISLE</span>
          <span>LEARNER CARD · {accentLabel}</span>
        </div>
        <p className="badge-greeting">你扫到了一张还在生长的名片 · {timeGreeting()}</p>

        <div className="badge-identity">
          <div className="badge-avatar" aria-hidden="true">
            {mine && local?.profile?.avatar
              ? <img src={local.profile.avatar} alt="" />
              : <span>{initial}</span>}
          </div>
          <div className="badge-copy">
            <h1>{name}</h1>
            <p>{status}</p>
            {bio ? <p className="badge-bio">{bio}</p> : null}
            <div className="badge-tags">
              <span><BookOpen size={11} /> 学习与科研</span>
              {mine ? <span><BadgeCheck size={11} /> 本人</span> : <span><Sparkles size={11} /> 扫码认识</span>}
            </div>
          </div>
        </div>

        <div className="badge-code">
          <div>
            <span className="ui-mono">MEMBER · {code || '未编号'}</span>
            <small>扫一扫，认识一个正在学习的人</small>
          </div>
          {code ? <span className="badge-barcode"><Code39 value={code.replace(/-/g, '')} height={24} color="rgba(255,246,250,0.82)" /></span> : null}
        </div>

        <div className="badge-actions">
          <button type="button" className="badge-btn primary" onClick={greet}>
            和 ta 打个招呼 <ArrowRight size={14} />
          </button>
          <button type="button" className="badge-btn" onClick={save}>
            <Download size={13} /> 保存名片
          </button>
          <button type="button" className="badge-btn" onClick={() => copy(window.location.href, 'link')}>
            <Copy size={13} /> {copied === 'link' ? '已复制' : '复制链接'}
          </button>
        </div>

        <div className="badge-foot">
          <span>© COISLE 共屿 · 本地优先</span>
          <button type="button" onClick={enter}>进入我的 COISLE</button>
        </div>
        {burst ? (
          <span key={burst} className="badge-burst" aria-hidden="true">
            {Array.from({ length: 18 }, (_, i) => <i key={i} style={{ '--c': i }} />)}
          </span>
        ) : null}
      </div>
      </div>

      <p className="badge-hint">
        {code ? `名片编号 ${code}` : '这是一张 COISLE 学习名片'}
        <button type="button" onClick={enter}>我也要一张</button>
      </p>
    </div>
  )
}