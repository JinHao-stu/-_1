import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Check, ChevronDown } from 'lucide-react'
import './kit.css'

/**
 * Spring Dropdown · 移植自 designbookmark spring-dropdown
 * 菜单高度是弹簧（300/23），展开时整个控件上抬半个菜单高度保持居中；
 * 行以 45ms 错峰落下，hover 高亮 leading 620/36 + trailing 200/20 拉伸。
 * 用于侧栏「对话模式」切换。
 */
export default function SpringDropdown({
  options = [],
  value,
  onChange,
  label = '',
  className = '',
}) {
  const reduce = useReducedMotion()
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(-1)
  const rootRef = useRef(null)
  const activeIndex = Math.max(0, options.findIndex((item) => item.value === value))
  const active = options[activeIndex] || options[0]

  useEffect(() => {
    if (!open) return undefined
    const onDown = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false) }
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey) }
  }, [open])

  const menuHeight = useMemo(() => options.length * 34 + 10, [options.length])
  return (
    <div ref={rootRef} className={`mk-root mk-dropdown ${className}`.trim()}>
      {label ? <div className="mk-tags-label">{label}</div> : null}
      <motion.div animate={{ y: open ? -Math.min(42, menuHeight / 4) : 0 }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24 }}>
        <button
          type="button"
          className="mk-dropdown-trigger mk-btn"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="listbox"
        >
          <span className="mk-dropdown-dot" style={{ background: active?.color || 'var(--accent)' }} />
          <span className="mk-dropdown-val">{active?.label || '未选择'}</span>
          <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ type: 'spring', stiffness: 300, damping: 26 }} style={{ display: 'grid' }}>
            <ChevronDown size={13} />
          </motion.span>
        </button>
      </motion.div>
      <AnimatePresence>
        {open ? (
          <motion.div
            className="mk-dropdown-menu"
            role="listbox"
            initial={reduce ? false : { height: 0, opacity: 0 }}
            animate={{ height: menuHeight, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 23 }}
          >
            {options.map((option, index) => {
              const on = index === activeIndex
              return (
                <motion.button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`mk-dropdown-opt mk-btn${on ? ' is-on' : ''}`}
                  onMouseEnter={() => setHover(index)}
                  onMouseLeave={() => setHover(-1)}
                  onClick={() => { onChange?.(option.value); setOpen(false) }}
                  initial={reduce ? false : { opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 24, delay: reduce ? 0 : index * 0.045 }}
                >
                  {hover === index ? (
                    <motion.span
                      layoutId="mk-dd-hl"
                      className="mk-dropdown-hl"
                      style={{ top: 0 }}
                      transition={{ type: 'spring', stiffness: 620, damping: 36 }}
                    />
                  ) : null}
                  <span className="mk-dropdown-dot" style={{ background: option.color || 'var(--accent)' }} />
                  <span style={{ position: 'relative' }}>{option.label}</span>
                  {on ? (
                    <motion.span className="mk-dropdown-tick" initial={false} animate={{ scale: 1 }} style={{ position: 'relative' }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: reduce ? 0 : 0.3 }} />
                      </svg>
                    </motion.span>
                  ) : null}
                  {on ? <Check size={0} style={{ display: 'none' }} /> : null}
                </motion.button>
              )
            })}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}