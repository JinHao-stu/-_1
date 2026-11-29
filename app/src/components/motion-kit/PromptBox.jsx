import React, { useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { ArrowUp, Square } from 'lucide-react'
import './kit.css'

/**
 * PromptBox · 移植自 designbookmark prompt-box
 * 字段随文本增长（原弹簧 stiffness 420 / damping 34），发送按钮在箭头上/停止间做
 * 90° 旋转 + 缩放（520 / 30），状态行从 0 到 30px 展开（380 / 30）。
 * COISLE 适配：颜色全部走 mk- token，增加 busy / status 受控 props。
 */
export default function PromptBox({
  value = '',
  onChange,
  onSend,
  onStop,
  busy = false,
  status = '',
  statusTone = 'idle',
  placeholder = '问点什么…',
  rowsMax = 88,
  disabled = false,
  autoFocus = false,
  className = '',
}) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(rowsMax, el.scrollHeight || 22)}px`
  }, [value, rowsMax])

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  const submit = () => {
    if (busy) { onStop?.(); return }
    if (String(value).trim()) onSend?.(String(value).trim())
  }

  const ready = busy || Boolean(String(value).trim())
  return (
    <div className={`mk-root mk-prompt ${className}`.trim()}>
      <motion.div
        className={`mk-prompt-status ${statusTone === 'thinking' ? 'is-think' : statusTone === 'done' ? 'is-done' : ''}`}
        initial={false}
        animate={{ height: status ? 26 : 0, opacity: status ? 1 : 0 }}
        transition={{ type: 'spring', stiffness: 380, damping: 30 }}
        aria-live="polite"
      >
        <span className="mk-mark" aria-hidden="true" />
        <span className="mk-label">{status}</span>
      </motion.div>
      <div className="mk-prompt-row">
        <textarea
          ref={ref}
          rows={1}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(event) => onChange?.(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              submit()
            }
          }}
          aria-label={placeholder}
        />
        <button
          type="button"
          className={`mk-prompt-send mk-btn${ready ? ' is-ready' : ''}`}
          onClick={submit}
          disabled={disabled || (!busy && !String(value).trim())}
          aria-label={busy ? '停止生成' : '发送'}
        >
          <motion.i
            initial={false}
            animate={{ scale: busy ? 0 : 1, rotate: busy ? 90 : 0 }}
            transition={{ type: 'spring', stiffness: 520, damping: 30 }}
            aria-hidden="true"
          >
            <ArrowUp size={16} />
          </motion.i>
          <motion.i
            initial={false}
            animate={{ scale: busy ? 1 : 0 }}
            transition={{ type: 'spring', stiffness: 520, damping: 30 }}
            aria-hidden="true"
          >
            <span className="mk-prompt-stop" />
          </motion.i>
        </button>
      </div>
    </div>
  )
}