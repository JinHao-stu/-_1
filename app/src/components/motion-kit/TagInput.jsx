import React, { useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { X } from 'lucide-react'
import './kit.css'

/**
 * TagInput · 移植自 designbookmark tag-input
 * 新 chip 从较小 scale 弹入（420/16），移除时先收宽度再淡出（340/26），
 * 后面的 chip 自然滑过来。Enter / 逗号添加，空输入 Backspace 删除最后一个。
 */
export default function TagInput({
  label = '',
  value = [],
  onChange,
  placeholder = '输入后按 Enter',
  help = '',
  suggestions = [],
  max = 8,
  className = '',
}) {
  const reduce = useReducedMotion()
  const [draft, setDraft] = useState('')
  const inputRef = useRef(null)
  const tags = Array.isArray(value) ? value : []

  const add = (raw) => {
    const word = String(raw || '').trim()
    if (!word) return
    if (tags.some((tag) => String(tag).toLowerCase() === word.toLowerCase())) { setDraft(''); return }
    if (tags.length >= max) return
    onChange?.([...tags, word])
    setDraft('')
  }
  const remove = (tag) => onChange?.(tags.filter((item) => item !== tag))

  return (
    <div className={`mk-root mk-tags ${className}`.trim()}>
      {label ? <div className="mk-tags-label">{label}</div> : null}
      <div className="mk-tags-field" onClick={() => inputRef.current?.focus()}>
        <AnimatePresence initial={false}>
          {tags.map((tag) => (
            <motion.span
              layout
              key={tag}
              className="mk-tags-chip"
              initial={reduce ? false : { width: 0, scale: 0.5, opacity: 0 }}
              animate={{ width: 'auto', scale: 1, opacity: 1 }}
              exit={{ width: 0, scale: 0.6, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 16 }}
            >
              <span className="in">
                {tag}
                <button type="button" aria-label={`移除 ${tag}`} onClick={(event) => { event.stopPropagation(); remove(tag) }}>
                  <X size={11} />
                </button>
              </span>
            </motion.span>
          ))}
        </AnimatePresence>
        <input
          ref={inputRef}
          value={draft}
          list={suggestions.length ? 'mk-tags-suggestions' : undefined}
          placeholder={tags.length ? '' : placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault()
              add(draft)
            }
            if (event.key === 'Backspace' && !draft && tags.length) remove(tags[tags.length - 1])
          }}
        />
      </div>
      {suggestions.length ? (
        <datalist id="mk-tags-suggestions">
          {suggestions.map((item) => <option key={item} value={item} />)}
        </datalist>
      ) : null}
      {help ? <div className="mk-tags-help">{help}</div> : null}
    </div>
  )
}