import React, { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, Search } from 'lucide-react'
// bits 组件（标准签名：RotatingText{words,interval} / VoicePill{onTranscript} / DriftWall{density}）
import RotatingText from '../components/bits/text/RotatingText.jsx'
import VoicePill from '../components/bits/micro/VoicePill.jsx'
import DriftWall from '../components/bits/comp/DriftWall.jsx'

// ============================================================
// Launcher · Spotlight 简洁输入框（招牌时刻前半，§3 前置态）
// 布局：衬线大字标语 + RotatingText 副标语 + 居中玻璃输入框
// 空闲 3s → 液化呼吸态（liquid-orb-editor 气质）；任意输入即恢复
// Enter / 点击展开箭头 → 记录输入内容 → onOpen() 展开工作台
// ============================================================
export default function Launcher({ onOpen }) {
  const [value, setValue] = useState('')
  const [idle, setIdle] = useState(false) // 空闲液化呼吸开关
  const [leaving, setLeaving] = useState(false) // S1 吸气预备（scale 1→1.02）
  const openedRef = useRef(false)
  const timersRef = useRef([])
  const inputRef = useRef(null)

  // 空闲 3s 且无输入 → 液化呼吸（提示「可以说话」）；输入/聚焦即恢复
  useEffect(() => {
    if (value || leaving) { setIdle(false); return }
    const t = setTimeout(() => setIdle(true), 3000)
    timersRef.current.push(t)
    return () => clearTimeout(t)
  }, [value, leaving])

  useEffect(() => {
    inputRef.current?.focus()
    return () => { timersRef.current.forEach(clearTimeout); timersRef.current = [] }
  }, [])

  const open = (text) => {
    if (openedRef.current) return
    openedRef.current = true
    // 输入内容交给 Shell 的对话视图（sessionStorage：Shell 无 props 的协议约定）
    try {
      const q = (text ?? value).trim()
      if (q) sessionStorage.setItem('coisle.entry', q)
    } catch { /* 隐私模式等场景下静默降级 */ }
    setLeaving(true) // S1：吸气预备 80ms
    timersRef.current.push(setTimeout(() => onOpen?.(), 150))
  }

  const out = [0.22, 1, 0.36, 1] // --ease-out

  return (
    <motion.div
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--bg-0)', overflow: 'hidden',
      }}
    >
      <div style={{ position: 'absolute', inset: 0, opacity: 0.42 }}>
        <DriftWall density={2} />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.32, ease: out }}
        style={{
          position: 'relative', zIndex: 2,
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18,
          transform: 'translateY(-4vh)',
        }}
      >
        {/* logo 呼应：开屏双环 ∞ 的微缩静态版（渐变描边） */}
        <svg width={54} height={28} viewBox="0 0 148 76" style={{ marginBottom: 6 }}>
          <defs>
            <linearGradient id="coisle-launch-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--accent)" />
              <stop offset="100%" stopColor="var(--accent-2)" />
            </linearGradient>
          </defs>
          <circle cx={48} cy={38} r={26} fill="none" stroke="url(#coisle-launch-grad)" strokeWidth={9} strokeLinecap="round" />
          <circle cx={100} cy={38} r={26} fill="none" stroke="url(#coisle-launch-grad)" strokeWidth={9} strokeLinecap="round" />
        </svg>

        {/* 衬线大字标语（参考图气质：克制、留白） */}
        <h1 className="serif-display" style={{ fontSize: 42, color: 'var(--ink-0)', letterSpacing: '0.01em', textAlign: 'center' }}>
          会生长的学习与科研伙伴
        </h1>

        {/* 副标语轮播：懂你卡点 / 沉淀经验 / 证明成长 */}
        <div style={{ height: 24, color: 'var(--ink-1)', fontSize: 15, letterSpacing: '0.06em' }}>
          <RotatingText words={['懂你卡点', '沉淀经验', '证明成长']} interval={2800} />
        </div>

        {/* Spotlight 输入框：640×72 玻璃强胶囊（液体化为输入框的接缝感） */}
        <motion.div
          animate={leaving ? { scale: 1.02 } : { scale: 1 }}
          transition={{ duration: 0.08 }}
          className={idle ? 'coisle-orb' : undefined}
          style={{
            width: 'min(640px, 86vw)', height: 72, borderRadius: 'var(--r-pill)',
            background: 'var(--bg-glass-strong)',
            backdropFilter: 'blur(30px) saturate(1.4)',
            WebkitBackdropFilter: 'blur(30px) saturate(1.4)',
            border: '1px solid var(--line)',
            boxShadow: 'var(--card-shadow)',
            display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px 0 22px',
            marginTop: 10,
          }}
        >
          <Search size={18} color="var(--ink-3)" style={{ flex: 'none' }} />
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onFocus={() => setIdle(false)}
            onKeyDown={(e) => { if (e.key === 'Enter') open(value) }}
            placeholder="今天想弄懂什么？"
            style={{
              flex: 1, minWidth: 0, height: '100%',
              background: 'transparent', border: 'none', outline: 'none',
              fontSize: 16, color: 'var(--ink-0)',
            }}
          />
          {/* 语音钮：转写完成即以该内容展开（入口即工作台入口） */}
          <VoicePill onTranscript={(t) => { const q = (t || '').trim(); if (q) open(q) }} />
          {/* 展开箭头：点击进入工作台（空输入则以预置演示问题进入） */}
          <button
            onClick={() => open(value)}
            aria-label="展开工作台"
            style={{
              flex: 'none', width: 46, height: 46, borderRadius: '50%',
              border: '1px solid var(--line-strong)', background: 'var(--bg-1)',
              display: 'grid', placeItems: 'center', cursor: 'pointer',
              transition: 'background var(--t-fast), transform var(--t-fast)',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--accent-soft)' }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--bg-1)' }}
          >
            <ArrowRight size={18} color="var(--ink-1)" />
          </button>
        </motion.div>

        {/* 液化呼吸态提示（D8：不催促的引导） */}
        <motion.div
          animate={{ opacity: idle ? 0.75 : 0 }}
          transition={{ duration: 0.4 }}
          style={{ height: 16, fontSize: 12, color: 'var(--ink-2)', letterSpacing: '0.04em' }}
        >
          空闲液化态 · 可以说话，也可以直接输入
        </motion.div>

        {/* 键位提示（caption 级 mono） */}
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-3)', letterSpacing: '0.08em', marginTop: 2 }}>
          Enter 展开工作台 · 你的输入会成为对话的第一条消息
        </div>
      </motion.div>
    </motion.div>
  )
}
