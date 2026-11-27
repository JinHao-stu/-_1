import React, { useEffect, useRef, useState } from 'react'
import { Hash, X } from 'lucide-react'
import './TagInput.css'

/**
 * TagInput — 回车成 chip；删除时 chip 宽度收缩，其它 chip 自然滑过来。
 *
 * 用法：
 *   <TagInput value={tags} onChange={setTags} max={10} />
 */
export default function TagInput({
  value = [],
  onChange,
  placeholder = '输入标签后回车',
  max = 12,
  label = '标签',
  disabled = false,
  className = '',
}) {
  const tags = Array.isArray(value) ? value.map((tag) => String(tag)) : []
  const [draft, setDraft] = useState('')
  const [leaving, setLeaving] = useState([])
  const [message, setMessage] = useState('')
  const inputRef = useRef(null)
  const composingRef = useRef(false)
  const timersRef = useRef({})

  useEffect(() => () => {
    Object.values(timersRef.current).forEach((timer) => clearTimeout(timer))
  }, [])

  const addTag = (raw) => {
    if (disabled) return
    const tag = String(raw ?? '').trim().replace(/^#+/, '').replace(/\s+/g, ' ')
    if (!tag) return
    if (tags.some((item) => item.toLowerCase() === tag.toLowerCase())) {
      setDraft('')
      setMessage(`已存在 #${tag}`)
      return
    }
    if (tags.length >= max) {
      setMessage(`最多 ${max} 个标签`)
      return
    }
    onChange?.([...tags, tag])
    setDraft('')
    setMessage(`已添加 #${tag}`)
  }

  const removeTag = (tag) => {
    if (disabled) return
    if (leaving.includes(tag)) return
    const next = tags.filter((item) => item !== tag)
    setLeaving((list) => [...list, tag])
    clearTimeout(timersRef.current[tag])
    timersRef.current[tag] = setTimeout(() => {
      onChange?.(next)
      setLeaving((list) => list.filter((item) => item !== tag))
      delete timersRef.current[tag]
      setMessage(`已移除 #${tag}`)
      inputRef.current?.focus()
    }, 220)
  }

  const onKeyDown = (event) => {
    if (event.nativeEvent?.isComposing || composingRef.current) return
    if (event.key === 'Enter' || event.key === ',' || event.key === '，' || event.key === '、') {
      if (!draft.trim()) return
      event.preventDefault()
      addTag(draft)
      return
    }
    if (event.key === 'Backspace' && !draft && tags.length) {
      event.preventDefault()
      removeTag(tags[tags.length - 1])
      return
    }
    if (event.key === 'Escape') {
      setDraft('')
    }
  }

  return (
    <div className={`tag-input${disabled ? ' is-disabled' : ''} ${className}`.trim()}>
      <div
        className="tag-input-field"
        onClick={() => inputRef.current?.focus()}
        role="presentation"
      >
        <Hash size={13} className="tag-input-hash" aria-hidden="true" />
        <div className="tag-chips" role="list" aria-label={label}>
          {tags.map((tag) => (
            <span
              key={tag}
              role="listitem"
              className={`tag-chip${leaving.includes(tag) ? ' is-leaving' : ''}`}
            >
              <span className="tag-chip-text">#{tag}</span>
              <button
                type="button"
                className="tag-chip-x"
                aria-label={`移除标签 ${tag}`}
                onClick={(event) => { event.stopPropagation(); removeTag(tag) }}
                disabled={disabled}
              >
                <X size={10} strokeWidth={2.4} />
              </button>
            </span>
          ))}
          <input
            ref={inputRef}
            className="tag-input-native"
            value={draft}
            placeholder={tags.length ? '' : placeholder}
            disabled={disabled}
            aria-label={label}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onCompositionStart={() => { composingRef.current = true }}
            onCompositionEnd={() => { composingRef.current = false }}
            onBlur={() => { if (draft.trim()) addTag(draft) }}
          />
        </div>
      </div>
      <div className="tag-input-foot">
        <span>回车添加 · 退格删除</span>
        <span className="tag-input-count">{tags.length}/{max}</span>
      </div>
      <span className="motion-sr-only" aria-live="polite">{message}</span>
    </div>
  )
}