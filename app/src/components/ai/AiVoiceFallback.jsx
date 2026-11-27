import React, { useState } from 'react'
import { X } from 'lucide-react'
import AiVoice from '../motion/AiVoice.jsx'
import { transcribeAudio } from '../../lib/api.js'
import './ai.css'

const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result || ''))
  reader.onerror = () => reject(new Error('录音读取失败'))
  reader.readAsDataURL(blob)
})

/**
 * 录音转写回退：只有用户明确点开时才显示 AiVoice 面板。
 * 录音结束后上传到已配置的转写端点，把文字写回输入框，不自动发送消息。
 */
export default function AiVoiceFallback({
  open = false,
  onClose,
  onInsert,
  profileId = '',
  model = 'whisper-1',
  disabled = false,
}) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  if (!open) return null

  const handleSend = async ({ audio, simulated }) => {
    if (simulated || !audio) {
      setNotice('没有拿到可用的录音（可能是麦克风权限被拒）。可以直接打字，或允许麦克风后重试。')
      return
    }
    if (busy) return
    setBusy(true)
    setNotice('')
    try {
      const dataUrl = await blobToDataUrl(audio)
      const result = await transcribeAudio({
        audio: dataUrl,
        mimeType: audio.type || 'audio/webm',
        profileId: profileId || undefined,
        model: model || undefined,
      })
      const text = String(result?.text || '').trim()
      if (!text) throw new Error('转写服务没有返回文字')
      onInsert?.(text)
      setNotice('已转成文字，确认后点发送。')
      onClose?.()
    } catch (err) {
      setNotice(`录音转写失败：${err?.message || '请稍后重试'}。可以直接打字继续。`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ai-voice-fallback" role="group" aria-label="录音转写回退">
      <div className="ai-voice-fallback-head">
        <span>录音转写（备用）</span>
        <button type="button" className="ai-voice-close" onClick={() => onClose?.()} aria-label="关闭录音转写">
          <X size={12} />
        </button>
      </div>
      <AiVoice
        onSend={handleSend}
        onDiscard={() => { setNotice('已丢弃这段录音'); onClose?.() }}
        disabled={disabled || busy}
      />
      <p className="ai-voice-note">
        {busy ? '正在转写…' : (notice || '浏览器语音识别不可用时可用；录音会经当前配置的转写端点转成文字，不自动发送。')}
      </p>
    </div>
  )
}