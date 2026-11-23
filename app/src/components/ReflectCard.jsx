import React, { useMemo, useRef } from 'react'

// ============================================================
// ReflectCard · 反光收藏闪卡
// 每张卡从 card.id / title / front 派生独立材质：
//   - 3 个色相 + 渐变角度 + 纹理；同一张卡稳定，换一张卡明显不同
//   - 指针跟随高光 / 虹彩偏转 / 3D 微倾斜
//   - 正反面翻转、长答案滚动、标签、响应式尺寸
// 样式全部走组件内 <style>（rc- 前缀），不修改 global.css。
// ============================================================

const MATERIAL_NAMES = [
  'AURORA', 'PRISM', 'MOONGLASS', 'EMBER',
  'TIDAL', 'VESPER', 'CITRINE', 'NEBULA',
  'HALCYON', 'SABLE', 'GOSSAMER', 'OPALINE',
]

const RC_CSS = `
.rc-stage {
  --rc-px: 50;
  --rc-py: 38;
  --rc-tx: 0deg;
  --rc-ty: 0deg;
  position: relative;
  width: 100%;
  height: clamp(320px, 48vh, 428px);
  perspective: 1700px;
  cursor: pointer;
  outline: none;
  -webkit-tap-highlight-color: transparent;
  user-select: text;
}
.rc-stage:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 38px; }
.rc-tilt {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transform: rotateX(var(--rc-tx)) rotateY(var(--rc-ty));
  transition: transform 200ms ease-out;
  will-change: transform;
}
.rc-inner {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 620ms cubic-bezier(0.22, 1, 0.36, 1);
}
.rc-stage.is-flipped .rc-inner { transform: rotateY(180deg); }

.rc-face {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: clamp(24px, 3vw, 36px);
  border: 1px solid hsl(var(--rc-h2) 62% 78% / 0.55);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
  background:
    radial-gradient(130% 110% at 12% -4%, hsl(var(--rc-h1) 96% 97% / 0.98) 0%, hsl(var(--rc-h1) 90% 94% / 0.35) 42%, transparent 72%),
    radial-gradient(130% 120% at 100% 106%, hsl(var(--rc-h2) 92% 92% / 0.90) 0%, hsl(var(--rc-h2) 88% 93% / 0.35) 46%, transparent 76%),
    radial-gradient(90% 80% at 82% 8%, hsl(var(--rc-h3) 96% 95% / 0.80), transparent 68%),
    linear-gradient(var(--rc-angle), hsl(var(--rc-h1) 86% 96%), hsl(var(--rc-h3) 82% 94%) 54%, hsl(var(--rc-h2) 84% 95%));
  box-shadow:
    0 34px 70px -32px hsl(var(--rc-h1) 52% 30% / 0.50),
    0 3px 12px -6px rgba(36, 31, 43, 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.85),
    inset 0 0 70px hsl(var(--rc-h2) 90% 96% / 0.28);
}
[data-theme='dark'] .rc-face {
  border-color: hsl(var(--rc-h2) 55% 62% / 0.28);
  background:
    radial-gradient(130% 110% at 12% -4%, hsl(var(--rc-h1) 48% 26% / 0.95), transparent 68%),
    radial-gradient(130% 120% at 100% 106%, hsl(var(--rc-h2) 52% 22% / 0.96), transparent 72%),
    radial-gradient(90% 80% at 82% 8%, hsl(var(--rc-h3) 46% 24% / 0.80), transparent 66%),
    linear-gradient(var(--rc-angle), hsl(var(--rc-h1) 42% 14%), hsl(var(--rc-h3) 36% 16%) 54%, hsl(var(--rc-h2) 44% 14%));
  box-shadow:
    0 38px 80px -34px rgba(0, 0, 0, 0.85),
    inset 0 1px 0 rgba(255, 255, 255, 0.12),
    inset 0 0 80px hsl(var(--rc-h2) 80% 60% / 0.16);
}
.rc-back { transform: rotateY(180deg); }

.rc-rainbow, .rc-pattern, .rc-sheen, .rc-edge { position: absolute; inset: 0; pointer-events: none; }
.rc-rainbow {
  inset: -18%;
  background: conic-gradient(from var(--rc-angle) at 50% 50%,
    hsl(var(--rc-h1) 95% 72% / 0.55),
    hsl(calc(var(--rc-h1) + 55) 90% 68% / 0.45),
    hsl(var(--rc-h2) 92% 70% / 0.50),
    hsl(calc(var(--rc-h2) + 60) 92% 70% / 0.42),
    hsl(var(--rc-h3) 92% 72% / 0.50),
    hsl(var(--rc-h1) 95% 72% / 0.55));
  opacity: 0.30;
  mix-blend-mode: soft-light;
  transform: translate3d(calc((var(--rc-px) - 50) * 0.5px), calc((var(--rc-py) - 50) * 0.45px), 0);
  transition: transform 380ms ease-out;
}
[data-theme='dark'] .rc-rainbow { opacity: 0.38; mix-blend-mode: screen; }
.rc-pattern {
  background-image: var(--rc-pattern-img);
  background-size: var(--rc-pattern-size);
  background-position: center;
  opacity: 0.27;
  mix-blend-mode: overlay;
}
.rc-sheen {
  background:
    radial-gradient(46% 38% at calc(var(--rc-px) * 1%) calc(var(--rc-py) * 1%), rgba(255, 255, 255, 0.64), transparent 70%),
    radial-gradient(24% 20% at calc(var(--rc-px) * 1%) calc(var(--rc-py) * 1%), hsl(var(--rc-h2) 100% 88% / 0.55), transparent 72%);
  opacity: 0.32;
  mix-blend-mode: screen;
  transition: opacity 300ms ease-out;
}
.rc-stage:hover .rc-sheen, .rc-stage:focus-visible .rc-sheen { opacity: 0.9; }
.rc-edge {
  border-radius: inherit;
  box-shadow:
    inset 0 0 0 1px hsl(var(--rc-h1) 90% 100% / 0.35),
    inset 0 -28px 60px -30px hsl(var(--rc-h2) 70% 30% / 0.30);
}
[data-theme='dark'] .rc-edge {
  box-shadow:
    inset 0 0 0 1px hsl(var(--rc-h2) 80% 90% / 0.10),
    inset 0 -30px 60px -28px rgba(0, 0, 0, 0.55);
}

.rc-content {
  position: relative;
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
  padding: clamp(20px, 2.9vw, 40px) clamp(20px, 3.4vw, 44px);
}
.rc-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex: none; min-height: 24px; }
.rc-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  letter-spacing: 0.17em;
  padding: 5px 10px;
  border-radius: 99px;
  color: var(--ink-1);
  background: rgba(255, 255, 255, 0.52);
  border: 1px solid rgba(255, 255, 255, 0.66);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  white-space: nowrap;
}
.rc-chip-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: hsl(var(--rc-h2) 85% 55%);
  box-shadow: 0 0 0 3px hsl(var(--rc-h2) 85% 55% / 0.16);
}
[data-theme='dark'] .rc-chip { background: rgba(255, 255, 255, 0.08); border-color: rgba(255, 255, 255, 0.14); }
.rc-serial {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.13em;
  color: var(--ink-2);
  opacity: 0.9;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rc-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 4px;
}
.rc-body-inner {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin: auto 0;
}
.rc-question {
  font-family: var(--font-serif);
  font-size: clamp(21px, 2.4vw, 29px);
  line-height: 1.48;
  letter-spacing: -0.01em;
  color: var(--ink-0);
  text-wrap: pretty;
}
.rc-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.rc-tag {
  font-family: var(--font-mono);
  font-size: 10px;
  padding: 3px 8px;
  border-radius: 99px;
  color: var(--ink-1);
  background: rgba(255, 255, 255, 0.46);
  border: 1px solid rgba(255, 255, 255, 0.58);
  white-space: nowrap;
}
[data-theme='dark'] .rc-tag { background: rgba(255, 255, 255, 0.08); border-color: rgba(255, 255, 255, 0.13); }

.rc-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 8px;
}
.rc-scroll::-webkit-scrollbar { width: 6px; }
.rc-scroll::-webkit-scrollbar-thumb { background: hsl(var(--rc-h2) 45% 60% / 0.35); border-radius: 99px; }
.rc-answer {
  font-family: var(--font-sans);
  font-size: clamp(14.5px, 1.3vw, 17px);
  line-height: 1.8;
  color: var(--ink-1);
}
.rc-answer > :first-child { margin-top: 0; }
.rc-answer > :last-child { margin-bottom: 0; }

.rc-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: auto;
  min-height: 22px;
}
.rc-hint {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  color: var(--ink-2);
}
.rc-note { max-width: 58%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media (max-height: 780px) {
  .rc-stage { height: 300px; }
  .rc-content { gap: 10px; padding: 20px 26px; }
  .rc-question { font-size: 21px; }
  .rc-answer { font-size: 15px; }
}
@media (max-width: 680px) {
  .rc-stage { height: clamp(320px, 62vh, 430px); }
  .rc-content { padding: 20px 20px; }
  .rc-question { font-size: 21px; }
  .rc-serial { display: none; }
  .rc-note { max-width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .rc-tilt { transform: none; }
  .rc-inner { transition-duration: 1ms; }
  .rc-rainbow, .rc-sheen { transition: none; }
}
`

function hashString(input) {
  let h = 2166136261 >>> 0
  const str = String(input || '')
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function patternFor(seed, h1, h2, h3) {
  switch (seed % 4) {
    case 0:
      return {
        img: `repeating-linear-gradient(115deg, hsl(${h2} 85% 70% / 0.55) 0 1.5px, transparent 1.5px 13px)`,
        size: 'auto',
      }
    case 1:
      return {
        img: `radial-gradient(hsl(${h2} 88% 66% / 0.62) 1.1px, transparent 1.5px)`,
        size: '15px 15px',
      }
    case 2:
      return {
        img: `linear-gradient(hsl(${h3} 80% 66% / 0.45) 1px, transparent 1px), linear-gradient(90deg, hsl(${h2} 80% 66% / 0.45) 1px, transparent 1px)`,
        size: '28px 28px, 28px 28px',
      }
    default:
      return {
        img: `repeating-radial-gradient(circle at 82% 12%, transparent 0 17px, hsl(${h2} 88% 68% / 0.42) 17px 18px, transparent 18px 34px)`,
        size: 'auto',
      }
  }
}

// 由卡面内容派生稳定的独特材质；导出给成就卡等复用。
export function reflectMaterial(card) {
  const seed = hashString(`${card?.id || ''}|${card?.title || ''}|${card?.front || ''}`)
  const h1 = seed % 360
  const h2 = (h1 + 52 + ((seed >>> 8) % 132)) % 360
  const h3 = (h2 + 46 + ((seed >>> 17) % 116)) % 360
  const angle = 102 + ((seed >>> 4) % 126)
  const pattern = patternFor((seed >>> 12) % 4, h1, h2, h3)
  const serial = 1000 + ((seed >>> 3) % 9000)
  return {
    h1,
    h2,
    h3,
    angle,
    name: MATERIAL_NAMES[seed % MATERIAL_NAMES.length],
    serial: String(serial).padStart(4, '0'),
    vars: {
      '--rc-h1': h1,
      '--rc-h2': h2,
      '--rc-h3': h3,
      '--rc-angle': `${angle}deg`,
      '--rc-pattern-img': pattern.img,
      '--rc-pattern-size': pattern.size,
    },
  }
}

export default function ReflectCard({
  card,
  flipped = false,
  onFlip,
  front,
  back,
  tags = [],
  noteAction = null,
  frontLabel = 'QUESTION · 先自己回答',
  backLabel = 'ANSWER · 核对',
  hintFront = '点击卡片或按空格翻面',
  hintBack = '根据真实感受评分，不用猜“正确答案”',
  size = 'md',
  style,
  className = '',
}) {
  const stageRef = useRef(null)
  const material = useMemo(
    () => reflectMaterial(card),
    [card?.id, card?.title, card?.front],
  )

  const handlePointerMove = (e) => {
    const el = stageRef.current
    if (!el || e.pointerType === 'touch') return
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return
    const x = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))
    const y = Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100))
    el.style.setProperty('--rc-px', x.toFixed(2))
    el.style.setProperty('--rc-py', y.toFixed(2))
    el.style.setProperty('--rc-tx', `${((y - 50) * -0.085).toFixed(2)}deg`)
    el.style.setProperty('--rc-ty', `${((x - 50) * 0.105).toFixed(2)}deg`)
  }

  const resetPointer = () => {
    const el = stageRef.current
    if (!el) return
    el.style.setProperty('--rc-px', '50')
    el.style.setProperty('--rc-py', '38')
    el.style.setProperty('--rc-tx', '0deg')
    el.style.setProperty('--rc-ty', '0deg')
  }

  const handleClick = (e) => {
    const interactive = e.target?.closest?.('button, a, input, textarea, select, label, [data-rc-no-flip]')
    if (interactive) return
    const selection = typeof window !== 'undefined' ? window.getSelection?.() : null
    if (selection && String(selection).length > 0 && stageRef.current?.contains(selection.anchorNode)) return
    onFlip?.()
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      onFlip?.()
    }
  }

  const tagList = Array.isArray(tags) ? tags.filter(Boolean) : []
  const isCompact = size === 'sm'

  return (
    <div
      ref={stageRef}
      className={`rc-stage${flipped ? ' is-flipped' : ''}${className ? ` ${className}` : ''}`}
      style={{
        ...material.vars,
        ...(isCompact ? { height: 'clamp(238px, 32vh, 300px)' } : null),
        ...style,
      }}
      onClick={handleClick}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetPointer}
      onKeyDown={handleKeyDown}
      role="button"
      tabIndex={0}
      aria-pressed={flipped}
      aria-label={flipped ? '闪卡答案面，点击翻回问题' : '闪卡问题面，点击翻到答案'}
    >
      <style>{RC_CSS}</style>
      <div className="rc-tilt">
        <div className="rc-inner">
          <div className="rc-face" aria-hidden={flipped}>
            <span className="rc-rainbow" aria-hidden="true" />
            <span className="rc-pattern" aria-hidden="true" />
            <span className="rc-sheen" aria-hidden="true" />
            <span className="rc-edge" aria-hidden="true" />
            <div className="rc-content">
              <div className="rc-head">
                <span className="rc-chip"><span className="rc-chip-dot" />{frontLabel}</span>
                <span className="rc-serial">No.{material.serial} · {material.name}</span>
              </div>
              <div className="rc-body">
                <div className="rc-body-inner">
                  <div className="rc-question">{front}</div>
                  {tagList.length > 0 && (
                    <div className="rc-tags">
                      {tagList.map((t) => <span key={t} className="rc-tag">#{t}</span>)}
                    </div>
                  )}
                </div>
              </div>
              <div className="rc-foot">
                <span className="rc-hint">{hintFront}</span>
              </div>
            </div>
          </div>

          <div className="rc-face rc-back" aria-hidden={!flipped}>
            <span className="rc-rainbow" aria-hidden="true" />
            <span className="rc-pattern" aria-hidden="true" />
            <span className="rc-sheen" aria-hidden="true" />
            <span className="rc-edge" aria-hidden="true" />
            <div className="rc-content">
              <div className="rc-head">
                <span className="rc-chip"><span className="rc-chip-dot" />{backLabel}</span>
                <span className="rc-serial">No.{material.serial} · {material.name}</span>
              </div>
              <div className="rc-scroll">
                <div className="rc-answer">{back}</div>
              </div>
              <div className="rc-foot">
                {noteAction ? <span className="rc-note">{noteAction}</span> : <span />}
                <span className="rc-hint">{hintBack}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}