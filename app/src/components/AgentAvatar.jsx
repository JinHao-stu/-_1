import React, { useId } from 'react'
import './agent-avatar.css'

// Aora-style character avatars: one body shape per role, shared eyes/blush, no external assets.
const VARIANTS = {
  mochi: { bg: ['#fff1e7', '#efd0bd'], body: '#fff9f4', accent: '#bc5a7e', eye: '#2f2230' },
  cat: { bg: ['#f1eaff', '#d8c8f5'], body: '#fbf8ff', accent: '#8b6aa7', eye: '#2f2230' },
  cloud: { bg: ['#e5f2ff', '#c6ddf7'], body: '#f7fbff', accent: '#4a7ba7', eye: '#243b53' },
  robot: { bg: ['#ffe9df', '#f3c8ad'], body: '#fff8f4', accent: '#b07a3f', eye: '#2f2230' },
  star: { bg: ['#e6f6ec', '#c6e6d1'], body: '#fbfffc', accent: '#6d8a5b', eye: '#243b2b' },
  flask: { bg: ['#ffe7f0', '#f5c6d8'], body: '#fff7fa', accent: '#bc5a7e', eye: '#2f2230' },
}

function variantOf({ name = '', role = '', kind = '' }) {
  const text = `${name} ${role} ${kind}`.toLowerCase()
  if (kind === 'team' || /团队|group|team/.test(text)) return 'cloud'
  if (/苏格拉底|导师|tutor|socratic/.test(text)) return 'cat'
  if (/文献|研究|research|paper|精读/.test(text)) return 'cloud'
  if (/审稿|审查|critic|review|风险|错题|诊断|错误/.test(text)) return 'robot'
  if (/数据|统计|analyst|analysis|图表|训练|规划|节奏/.test(text)) return 'star'
  if (/实验|lab|实验设计|方案|设计/.test(text)) return 'flask'
  if (/架构|框架|结构|知识/.test(text)) return 'cloud'
  return 'mochi'
}

function Face({ colors, expression, variant }) {
  const eyeY = variant === 'cloud' ? 44 : 40
  const look = expression === 'think' ? 1.4 : 0
  const happy = expression === 'happy'
  if (variant === 'robot') {
    return (
      <>
        <rect x="22" y={eyeY - 4} width="20" height="8" rx="4" fill={colors.eye} />
        <rect x="35" y={eyeY - 4} width="20" height="8" rx="4" fill={colors.eye} opacity=".16" />
        <circle cx="27" cy={eyeY} r="1.7" fill="#fff" opacity=".9" />
        <circle cx="40" cy={eyeY} r="1.7" fill="#fff" opacity=".9" />
        <path d={`M45 ${eyeY + 8} Q50 ${eyeY + 11} 55 ${eyeY + 8}`} stroke={colors.eye} strokeWidth="2" fill="none" strokeLinecap="round" />
        <path d="M30 18V12" stroke={colors.accent} strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="30" cy="10.5" r="3.2" fill={colors.accent} />
      </>
    )
  }
  return (
    <>
      <ellipse cx={40 + look} cy={eyeY} rx="3.4" ry={happy ? 2.2 : 4.3} fill={colors.eye} />
      <ellipse cx={60 + look} cy={eyeY} rx="3.4" ry={happy ? 2.2 : 4.3} fill={colors.eye} />
      <circle cx={41 + look} cy={eyeY - 1.5} r="1.2" fill="#fff" opacity=".92" />
      <circle cx={61 + look} cy={eyeY - 1.5} r="1.2" fill="#fff" opacity=".92" />
      {happy ? (
        <path d={`M45 ${eyeY + 10} Q50 ${eyeY + 15} 55 ${eyeY + 10}`} stroke={colors.eye} strokeWidth="2" fill="none" strokeLinecap="round" />
      ) : expression === 'think' ? (
        <ellipse cx="50" cy={eyeY + 12} rx="2.4" ry="2" fill={colors.eye} opacity=".8" />
      ) : (
        <path d={`M46 ${eyeY + 10} Q50 ${eyeY + 12.6} 54 ${eyeY + 10}`} stroke={colors.eye} strokeWidth="1.9" fill="none" strokeLinecap="round" />
      )}
      <ellipse cx="29" cy={eyeY + 9} rx="5" ry="3" fill={colors.accent} opacity=".16" />
      <ellipse cx="71" cy={eyeY + 9} rx="5" ry="3" fill={colors.accent} opacity=".16" />
    </>
  )
}

function Body({ variant, colors }) {
  if (variant === 'cat') {
    return (
      <>
        <path d="M22 30L18 16L33 23Z" fill={colors.body} stroke={colors.accent} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M78 30L82 16L67 23Z" fill={colors.body} stroke={colors.accent} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M22 30L20 21L30 25Z" fill={colors.accent} opacity=".25" />
        <path d="M78 30L80 21L70 25Z" fill={colors.accent} opacity=".25" />
        <circle cx="50" cy="48" r="29" fill={colors.body} stroke={colors.accent} strokeWidth="1.6" />
        <path d="M22 50H10M22 56H11M78 50H90M78 56H89" stroke={colors.accent} strokeWidth="1.2" strokeLinecap="round" opacity=".5" />
      </>
    )
  }
  if (variant === 'cloud') {
    return (
      <>
        <path d="M18 58C10 58 8 46 18 43C17 31 31 26 38 35C42 22 64 22 68 35C82 31 90 44 82 52C92 58 88 70 74 70H26C18 70 14 64 18 58Z" fill={colors.body} stroke={colors.accent} strokeWidth="1.6" strokeLinejoin="round" />
      </>
    )
  }
  if (variant === 'star') {
    return (
      <>
        <path d="M50 12L59 34L83 36L64 51L71 75L50 62L29 75L36 51L17 36L41 34Z" fill={colors.body} stroke={colors.accent} strokeWidth="1.6" strokeLinejoin="round" />
      </>
    )
  }
  if (variant === 'flask') {
    return (
      <>
        <path d="M39 16H61V30L76 62C79 69 74 76 66 76H34C26 76 21 69 24 62L39 30Z" fill={colors.body} stroke={colors.accent} strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M30 58H70L76 70C78 74 76 76 72 76H28C24 76 22 74 24 70Z" fill={colors.accent} opacity=".18" />
        <path d="M37 16H63" stroke={colors.accent} strokeWidth="3" strokeLinecap="round" />
        <circle cx="42" cy="64" r="2.2" fill={colors.accent} opacity=".6" />
        <circle cx="56" cy="68" r="1.7" fill={colors.accent} opacity=".6" />
      </>
    )
  }
  // mochi
  return (
    <>
      <rect x="14" y="20" width="72" height="56" rx="26" fill={colors.body} stroke={colors.accent} strokeWidth="1.6" />
      <path d="M24 68C16 72 15 78 21 79H35" fill={colors.body} stroke={colors.accent} strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M76 68C84 72 85 78 79 79H65" fill={colors.body} stroke={colors.accent} strokeWidth="1.4" strokeLinejoin="round" />
    </>
  )
}

export default function AgentAvatar({ name = '', role = '', kind = '', size = 38, status = '', state = 'idle', className = '' }) {
  const variant = variantOf({ name, role, kind })
  const colors = VARIANTS[variant] || VARIANTS.mochi
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const gid = `agent-bg-${rawId}`
  const expression = state === 'thinking' ? 'think' : state === 'done' ? 'happy' : 'neutral'

  return (
    <span
      className={`agent-avatar agent-avatar-${variant} is-${state}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${name || '专家'} 的头像`}
      title={name || '专家'}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={colors.bg[0]} />
            <stop offset="100%" stopColor={colors.bg[1]} />
          </linearGradient>
        </defs>
        <rect width="100" height="100" rx="30" fill={`url(#${gid})`} />
        <ellipse cx="50" cy="87" rx="27" ry="5" fill={colors.accent} opacity=".12" />
        <g className="agent-body">
          <Body variant={variant} colors={colors} />
          <Face colors={colors} expression={expression} variant={variant} />
        </g>
      </svg>
      {status ? <span className={`agent-avatar-status${status === 'online' ? ' is-online' : ''}`} aria-hidden="true" /> : null}
    </span>
  )
}