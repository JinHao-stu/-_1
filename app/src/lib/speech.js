// 浏览器语音输入：首选 Web Speech API（webkitSpeechRecognition），
// 只做“把说的话转成文字”，不自动发送；不支持时由界面明确提示可打字。
// 国内网络下浏览器识别服务可能不可用，这里只返回真实错误，不伪造转写结果。

export const SPEECH_LANG = 'zh-CN'

export function getSpeechRecognition() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

export function speechSupported() {
  if (!getSpeechRecognition()) return false
  // getUserMedia 与 Web Speech 都要求安全上下文（HTTPS / localhost）。
  return typeof window === 'undefined' || window.isSecureContext !== false
}

export const SPEECH_MESSAGES = {
  'not-allowed': '麦克风或语音识别权限被拒绝；可以在浏览器设置中允许后重试。',
  'service-not-allowed': '浏览器语音识别服务不可用；可以直接打字，或改用录音转写。',
  'audio-capture': '没有找到可用的麦克风；请检查设备后重试，或直接打字。',
  network: '浏览器语音识别服务连不上网络（国内网络常见）；可以直接打字，或改用录音转写。',
  'language-not-supported': '当前浏览器不支持中文语音识别；可以直接打字，或改用录音转写。',
  'no-speech': '没有听到声音；可以再试一次，或直接打字。',
  aborted: '',
}

export function speechMessageFor(code) {
  return SPEECH_MESSAGES[code] || '语音识别中断了；可以再试一次，或直接打字。'
}

/**
 * 创建一次语音识别会话。
 * @param {object} options
 * @param {(text: string) => void} options.onInterim 实时（含临时）文本
 * @param {(text: string) => void} options.onFinal 已确定的文本
 * @param {(info: {code: string, message: string, fallback: boolean}) => void} options.onError
 * @param {(info: {final: string, interim: string, aborted: boolean}) => void} options.onEnd
 * @param {number} options.silenceMs 说完后自动结束的静音时长
 * @param {number} options.maxMs 单次识别最长时间
 * @returns {{start: Function, stop: Function, abort: Function} | null}
 */
export function createSpeechSession({
  lang = SPEECH_LANG,
  onInterim,
  onFinal,
  onError,
  onEnd,
  silenceMs = 2600,
  maxMs = 60000,
} = {}) {
  const Recognition = getSpeechRecognition()
  if (!Recognition) return null

  let recognition = null
  let finalText = ''
  let interimText = ''
  let started = false
  let aborted = false
  let ended = false
  let errorInfo = null
  let silenceTimer = null
  let maxTimer = null

  const clearTimers = () => {
    if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null }
    if (maxTimer) { clearTimeout(maxTimer); maxTimer = null }
  }

  const scheduleSilence = () => {
    if (silenceTimer) clearTimeout(silenceTimer)
    silenceTimer = setTimeout(() => { try { recognition?.stop() } catch { /* ignore */ } }, silenceMs)
  }

  const stop = () => {
    clearTimers()
    try { recognition?.stop() } catch { /* ignore */ }
  }

  const abort = () => {
    aborted = true
    clearTimers()
    try { recognition?.abort() } catch { /* ignore */ }
  }

  const start = () => {
    if (started) return
    started = true
    recognition = new Recognition()
    recognition.lang = lang
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1

    recognition.onresult = (event) => {
      let finalChunk = ''
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]
        const text = result?.[0]?.transcript || ''
        if (result.isFinal) finalChunk += text
        else interim += text
      }
      if (finalChunk) {
        finalText += finalChunk
        onFinal?.(finalText.trim())
      }
      interimText = interim
      onInterim?.((finalText + interim).trim())
      scheduleSilence()
    }

    recognition.onerror = (event) => {
      const code = String(event?.error || 'unknown')
      if (code === 'aborted' || code === 'no-speech') return
      errorInfo = {
        code,
        message: speechMessageFor(code),
        fallback: ['network', 'service-not-allowed', 'language-not-supported', 'audio-capture', 'not-allowed'].includes(code),
      }
      onError?.(errorInfo)
    }

    recognition.onend = () => {
      if (ended) return
      ended = true
      clearTimers()
      onEnd?.({
        final: finalText.trim(),
        interim: interimText.trim(),
        aborted,
        error: errorInfo,
      })
    }

    try {
      recognition.start()
      maxTimer = setTimeout(stop, maxMs)
    } catch (err) {
      ended = true
      clearTimers()
      const info = { code: 'start-failed', message: '无法启动语音识别；可以直接打字。', fallback: true }
      onError?.(info)
      onEnd?.({ final: finalText.trim(), interim: interimText.trim(), aborted, error: info })
    }
  }

  return { start, stop, abort }
}

// 把识别文本追加到已有输入里；空输入时首字母不加空格。
export function appendTranscript(base, transcript) {
  const text = String(transcript || '').trim()
  if (!text) return String(base || '')
  const prefix = String(base || '')
  if (!prefix.trim()) return text
  return `${prefix.replace(/\s+$/, '')} ${text}`
}