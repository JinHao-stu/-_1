import React, { useEffect, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import './kit.css'

/**
 * GhostSuggestion · 移植自 designbookmark ghost-suggestion
 * AI 在光标后以弱色补全句子，右侧给一个 Tab 键提示；Tab 接受时每个字依次
 * 变亮并上跳（原弹簧 520 / 16），随后光标落到末尾。
 * 受控 props：typed（已输入文本）、rest（建议后缀）、visible、onAccept。
 */
export default function GhostSuggestion({
  typed = '',
  rest = '',
  visible = false,
  accepted = false,
  onAccept,
  scrollTop = 0,
  className = '',
}) {
  const reduce = useReducedMotion()
  const [bright, setBright] = useState(accepted)
  useEffect(() => { setBright(Boolean(accepted)) }, [accepted])
  const letters = useMemo(() => [...String(rest)], [rest])

  if (!visible || !rest) return null
  return (
    <div
      className={`mk-root mk-ghost ${className}`.trim()}
      style={{ transform: `translateY(${-Math.max(0, scrollTop)}px)` }}
      aria-hidden="true"
      onMouseDown={(event) => { event.preventDefault(); onAccept?.() }}
    >
      <span className="mk-ghost-typed">{typed}</span>
      <span className="mk-ghost-rest">
        {letters.map((char, index) => (
          <motion.span
            key={`${index}-${char}`}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: bright ? 1 : 0.72, y: bright ? -1.5 : 0, color: bright ? 'var(--mk-text)' : 'var(--mk-muted-2)' }}
            transition={{ type: 'spring', stiffness: 520, damping: 16, delay: reduce ? 0 : Math.min(index, 30) * 0.008 }}
          >
            {char}
          </motion.span>
        ))}
        <motion.span
          className="mk-ghost-tab"
          initial={reduce ? false : { opacity: 0, scale: 0.6 }}
          animate={{ opacity: bright ? 0 : 1, scale: bright ? 0.8 : 1 }}
          transition={{ type: 'spring', stiffness: 520, damping: 24 }}
        >
          Tab
        </motion.span>
      </span>
    </div>
  )
}