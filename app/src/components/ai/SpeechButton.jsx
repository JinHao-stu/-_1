import React, { useEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { appendTranscript, createSpeechSession, speechSupported, speechMessageFor } from '../../lib/speech.js'
import './ai.css'

/**
 * 语音输入按钮：点击开始听，说完自动把文字写进输入框，由用户自己点发送。
 * 不自动发送；不支持 Web Speech 时只给一句小提示，并允许上层提供录音转写回退。
 */
export default function SpeechButton({
  value = '',
  onChange,
  disabled = false,
  onNotice,
  onFallback,
  className = '',
}) {
  const [listening, setListening] = useState(false)
  const [notice, setNotice] = useState('')
  const sessionRef = useRef(null)
  const baseRef = useRef('')
  const errorRef = useRef(null)

  const announce = (message) => {
    setNotice(message || '')
    onNotice?.(message || '')
  }

  useEffect(() => () => {
    sessionRef.current?.abort()
    sessionRef.current = null
  }, [])

  useEffect(() => {
    if (disabled && listening) {
      sessionRef.current?.stop()
    }
  }, [disabled, listening])

  const start = () => {
    if (!speechSupported()) {
      announce('当前浏览器不支持浏览器语音识别；可以直接打字，或使用录音转写。')
      onFallback?.('unsupported')
      return
    }
    const session = createSpeechSession({
      lang: 'zh-CN',
      onInterim: (text) => onChange?.(appendTranscript(baseRef.current, text)),
      onFinal: (text) => onChange?.(appendTranscript(baseRef.current, text)),
      onError: (info) => {
        errorRef.current = info
        if (info.message) announce(info.message)
        if (info.fallback) onFallback?.(info.code)
      },
      onEnd: (info) => {
        sessionRef.current = null
        setListening(false)
        if (info.aborted) return
        const text = info.final || info.interim
        if (text) {
          onChange?.(appendTranscript(baseRef.current, text))
          announce('已转成文字，确认后点发送。')
          return
        }
        const infoError = info.error || errorRef.current
        if (infoError) {
          if (infoError.code === 'no-speech') announce(speechMessageFor('no-speech'))
          else if (infoError.fallback) onFallback?.(infoError.code)
          return
        }
        announce('没有听到内容；可以再试一次，或直接打字。')
      },
    })
    if (!session) {
      announce('当前浏览器不支持浏览器语音识别；可以直接打字，或使用录音转写。')
      onFallback?.('unsupported')
      return
    }
    baseRef.current = String(value || '')
    errorRef.current = null
    sessionRef.current = session
    announce('正在听，说完会自动转成文字…')
    setListening(true)
    session.start()
  }

  const toggle = () => {
    if (listening) {
      sessionRef.current?.stop()
      setListening(false)
      return
    }
    if (disabled) return
    start()
  }

  return (
    <span className={`ai-speech ${className}`.trim()}>
      <button
        type="button"
        className={`ai-bar-btn ai-speech-btn${listening ? ' is-listening' : ''}`}
        aria-label={listening ? '停止语音输入' : '语音输入'}
        aria-pressed={listening}
        title={listening ? '正在听…点击停止' : '语音输入（自动转文字，不自动发送）'}
        onClick={toggle}
        disabled={disabled && !listening}
      >
        {listening ? <Square size={11} fill="currentColor" /> : <Mic size={15} />}
        {listening ? <span className="ai-speech-wave" aria-hidden="true"><i /><i /><i /></span> : null}
      </button>
      <span className="ai-sr-only" aria-live="polite">
        {listening ? '正在听，说完会自动转成文字' : notice}
      </span>
    </span>
  )
}