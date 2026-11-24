import React, { useCallback, useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, ArrowUp, BookOpen, Lock, Lightbulb, NotebookPen, Sigma } from 'lucide-react'
import CoisleMark from '../components/CoisleMark.jsx'
import { CLOUD } from '../lib/api.js'
import TechText from '../components/bits/text/TechText.jsx'
import RotatingText from '../components/bits/text/RotatingText.jsx'
import ScrollExpand from '../components/ScrollExpand.jsx'
import '../styles/splash.css'

// ============================================================
// 首次进入的开屏
// 1. 奶油纸底 + 大号 COISLE 标记（描边、轨道、呼吸、液态光）
// 2. COISLE 乱码解码 / 共屿 衬线 / 轮播 tagline
// 3. 约 2.4s 后揭示居中的输入框（不自动关闭）
// 4. 提交或「直接进入」→ ScrollExpand 液态光带转场 → onDone(prompt)
// ============================================================

const EASE_OUT = [0.22, 1, 0.36, 1]
const REVEAL_MS = 2400
const REDUCED_REVEAL_MS = 360
const EXIT_MS = 860

const TAGLINES = ['会生长的学习与科研伙伴', '把问题想到底', '让知识留下来']

const CHIPS = [
  { icon: Lightbulb, label: '解释一个概念', text: '从直觉出发，解释「熵」为什么总是增加。' },
  { icon: Sigma, label: '推导一遍', text: '从零推导一遍贝叶斯公式，并说明每一步的直觉。' },
  { icon: BookOpen, label: '读懂一篇论文', text: '帮我读懂一篇论文的核心贡献与局限。' },
  { icon: NotebookPen, label: '整理成笔记', text: '把这节课的内容整理成可以复习的笔记。' },
]

const PARTICLES = [
  { angle: 18, size: 3.4, delay: -4 },
  { angle: 96, size: 2.6, delay: -11 },
  { angle: 168, size: 3, delay: -17 },
  { angle: 238, size: 2.4, delay: -23 },
  { angle: 312, size: 3.2, delay: -31 },
]

export default function Splash({ onDone }) {
  const reduced = Boolean(useReducedMotion())
  const [revealed, setRevealed] = useState(false)
  const [value, setValue] = useState('')
  const [leaving, setLeaving] = useState(null)
  const pendingPrompt = useRef('')
  const doneRef = useRef(false)
  const inputRef = useRef(null)
  const composerRef = useRef(null)

  const finish = useCallback(
    (prompt = '') => {
      if (doneRef.current) return
      doneRef.current = true
      onDone?.(prompt)
    },
    [onDone]
  )

  // 只在 2.4s 后揭示输入框；开屏本身不会自动关闭
  useEffect(() => {
    const t = setTimeout(() => setRevealed(true), reduced ? REDUCED_REVEAL_MS : REVEAL_MS)
    return () => clearTimeout(t)
  }, [reduced])

  // 自动聚焦：仅在输入框揭示之后
  useEffect(() => {
    if (!revealed || leaving) return undefined
    const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80)
    return () => clearTimeout(t)
  }, [revealed, leaving])

  // 输入框随内容增高（上限 104px，保证 1280x800 与移动端都不溢出）
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(104, Math.max(52, el.scrollHeight))}px`
  }, [value, revealed])

  const beginExit = (prompt) => {
    if (leaving || doneRef.current) return
    pendingPrompt.current = prompt

    // 转场依赖 rAF/动画回调；标签页不可见或被内嵌预览暂停时也必须能进入工作台
    if (globalThis.document?.hidden || typeof globalThis.requestAnimationFrame !== 'function') {
      finish(prompt)
      return
    }

    const rect = composerRef.current?.getBoundingClientRect?.()
    setLeaving(
      rect
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, radius: 32 }
        : {}
    )
    setTimeout(() => finish(prompt), (reduced ? 220 : EXIT_MS) + 600)
  }

  const submit = () => {
    const text = value.trim()
    if (!text || leaving) return
    beginExit(text)
  }

  const skip = () => beginExit('')

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      submit()
    }
  }

  const applyChip = (text) => {
    setValue(text)
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus({ preventScroll: true })
      el.setSelectionRange(text.length, text.length)
    })
  }

  const revealDelay = reduced ? 0 : 0.45

  return (
    <div className="splash" role="main" aria-label="COISLE 共屿 开屏">
      {/* 奶油纸氛围：玫瑰 / 琥珀柔光 + 细微纸纹，不拦截交互 */}
      <div className="splash-atmos" aria-hidden="true">
        <span className="splash-blob splash-blob-rose" />
        <span className="splash-blob splash-blob-amber" />
        <span className="splash-blob splash-blob-cream" />
      </div>
      <div className="splash-grain" aria-hidden="true" />

      <div className="splash-shell">
        <div className="splash-stage">
          <section className="splash-hero">
            <motion.div
              className="splash-logo"
              initial={reduced ? false : { opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 1.1, ease: EASE_OUT }}
            >
              <span className="splash-halo" aria-hidden="true" />
              <span className="splash-orbit splash-orbit-outer" aria-hidden="true">
                {PARTICLES.map((p, i) => (
                  <i
                    key={i}
                    className="splash-particle"
                    style={{ '--a': `${p.angle}deg`, '--size': `${p.size}px`, '--delay': `${p.delay}s` }}
                  />
                ))}
              </span>
              <span className="splash-orbit splash-orbit-inner" aria-hidden="true" />
              <span className="splash-mark-breathe">
                <span className="splash-mark-draw">
                  <CoisleMark size={220} strokeWidth={1} />
                </span>
              </span>
            </motion.div>

            <div className="splash-copy">
              <motion.h1
                className="splash-wordmark serif-display"
                initial={reduced ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: revealDelay, duration: 0.7, ease: EASE_OUT }}
              >
                <TechText
                  text="COISLE"
                  autoStart
                  delay={reduced ? 0 : 780}
                  interval={46}
                  scrambleChars="ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#/<>"
                />
              </motion.h1>

              <motion.div
                className="splash-cn serif-display"
                initial={reduced ? false : { opacity: 0, y: 8, filter: 'blur(6px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                transition={{ delay: reduced ? 0 : 1.25, duration: 0.6, ease: EASE_OUT }}
              >
                共屿
              </motion.div>

              <motion.div
                className="splash-tagline"
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: reduced ? 0 : 1.6, duration: 0.7, ease: EASE_OUT }}
              >
                {reduced ? (
                  <span className="splash-tagline-static">{TAGLINES[0]}</span>
                ) : (
                  <RotatingText words={TAGLINES} interval={2800} />
                )}
              </motion.div>
            </div>
          </section>

          <section
            className={`splash-entry${revealed ? ' is-on' : ''}`}
            aria-hidden={!revealed}
            inert={revealed ? undefined : ''}
          >
            <form
              className="splash-form"
              onSubmit={(e) => {
                e.preventDefault()
                submit()
              }}
            >
              <div className="splash-composer" ref={composerRef}>
                <textarea
                  ref={inputRef}
                  className="splash-input"
                  rows={1}
                  value={value}
                  placeholder="今天，想弄懂什么？"
                  aria-label="输入你想弄懂的问题"
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={onKeyDown}
                  spellCheck={false}
                  enterKeyHint="send"
                  autoComplete="off"
                />
                <button
                  type="submit"
                  className="splash-send"
                  disabled={!value.trim()}
                  aria-label="开始探索"
                >
                  <ArrowUp size={19} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>

              <div className="splash-chips" role="group" aria-label="可以试试这些问题">
                {CHIPS.map(({ icon: Icon, label, text }) => (
                  <button
                    key={label}
                    type="button"
                    className="splash-chip"
                    onClick={() => applyChip(text)}
                  >
                    <Icon size={12} strokeWidth={1.7} aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="splash-skip"
                onClick={skip}
                aria-label={CLOUD ? '进入云端工作台' : '直接进入，跳过开屏'}
              >
                {CLOUD ? '进入云端工作台' : '直接进入'}
                <ArrowRight size={13} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </form>
          </section>
        </div>

        <footer className="splash-foot">
          <span className="splash-local">
            <Lock size={11} strokeWidth={1.7} aria-hidden="true" />
            {CLOUD ? 'Qoder 账号云端同步 · 密钥仅在服务端' : '本地优先 · 数据留在本机'}
          </span>
        </footer>
      </div>

      {leaving && (
        <ScrollExpand
          originRect={leaving}
          duration={reduced ? 220 : EXIT_MS}
          onComplete={() => finish(pendingPrompt.current)}
        />
      )}
    </div>
  )
}