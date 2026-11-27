import React, { useEffect, useRef, useState } from 'react'
import { Mic, Pause, Play, Send, Square, Trash2 } from 'lucide-react'
import { clamp, cssToken, usePrefersReducedMotion, useTicker } from './spring.js'
import './AiVoice.css'

/**
 * AiVoice — 全局 AI 的语音输入控件（只负责组件与状态，不直接对接后端）。
 *
 * 用法：
 *   <AiVoice
 *     onStop={({ duration, simulated, audio, url }) => {}}
 *     onSend={({ duration, simulated, audio, url }) => uploadVoice(audio)}
 *     onDiscard={() => {}}
 *   />
 *
 * 有麦克风权限时用 MediaRecorder 真实录音；没有权限 / 浏览器不支持时
 * 自动退回模拟波形并在界面上明确提示「语音输入需要麦克风权限」。
 */
export default function AiVoice({ onSend, onStop, onDiscard, disabled = false, className = '' }) {
  const reduce = usePrefersReducedMotion()
  const [phase, setPhase] = useState('idle') // idle | recording | review
  const [simulated, setSimulated] = useState(false)
  const [notice, setNotice] = useState('')
  const [duration, setDuration] = useState(0)
  const [audioUrl, setAudioUrl] = useState('')
  const [playing, setPlaying] = useState(false)

  const aliveRef = useRef(true)
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const simulatedRef = useRef(false)
  const durationRef = useRef(0)
  const playingRef = useRef(false)
  const startRef = useRef(0)
  const playStartRef = useRef(0)
  const progressRef = useRef(0)

  const streamRef = useRef(null)
  const recorderRef = useRef(null)
  const audioCtxRef = useRef(null)
  const analyserRef = useRef(null)
  const freqRef = useRef(null)
  const chunksRef = useRef([])
  const blobRef = useRef(null)
  const urlRef = useRef('')

  const liveBarsRef = useRef([])
  const reviewBarsRef = useRef([])
  const canvasRef = useRef(null)
  const audioRef = useRef(null)
  const colorsRef = useRef({ accent: '#a8446a', idle: '#b3adc7' })

  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  // 色彩跟随主题；canvas 不能直接吃 CSS 变量。
  useEffect(() => {
    const read = () => {
      colorsRef.current = {
        accent: cssToken('--accent', '#a8446a'),
        idle: cssToken('--ink-3', '#b3adc7'),
      }
      paint(phaseRef.current === 'recording' ? 0 : progressRef.current)
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-accent'] })
    return () => observer.disconnect()
  }, [])

  // 录音计时
  useEffect(() => {
    if (phase !== 'recording') return undefined
    const id = setInterval(() => {
      const value = (Date.now() - startRef.current) / 1000
      durationRef.current = value
      setDuration(value)
    }, 200)
    return () => clearInterval(id)
  }, [phase])

  // 组件卸载：释放麦克风、录音器、音频上下文与 blob URL
  useEffect(() => () => {
    stopStream()
    try { if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop() } catch { /* ignore */ }
    try { audioCtxRef.current?.close?.() } catch { /* ignore */ }
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
  }, [])

  const stopStream = () => {
    const stream = streamRef.current
    if (stream) {
      try { stream.getTracks().forEach((track) => track.stop()) } catch { /* ignore */ }
    }
    streamRef.current = null
    analyserRef.current = null
    freqRef.current = null
    try { audioCtxRef.current?.close?.() } catch { /* ignore */ }
    audioCtxRef.current = null
  }

  const releaseUrl = () => {
    if (urlRef.current) {
      try { URL.revokeObjectURL(urlRef.current) } catch { /* ignore */ }
    }
    urlRef.current = ''
    blobRef.current = null
    setAudioUrl('')
  }

  const reset = () => {
    stopStream()
    try { if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop() } catch { /* ignore */ }
    recorderRef.current = null
    chunksRef.current = []
    releaseUrl()
    playingRef.current = false
    setPlaying(false)
    progressRef.current = 0
    durationRef.current = 0
    setDuration(0)
    liveBarsRef.current = []
    reviewBarsRef.current = []
    setNotice('')
    setSimulated(false)
    simulatedRef.current = false
  }

  const startRecording = async () => {
    if (disabled || phase !== 'idle') return
    reset()
    setPhase('recording')
    startRef.current = Date.now()
    durationRef.current = 0
    liveBarsRef.current = []

    let stream
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw new Error('mediaDevices unavailable')
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!aliveRef.current) {
        stream.getTracks().forEach((track) => { try { track.stop() } catch { /* ignore */ } })
        return
      }
      streamRef.current = stream

      const AudioCtor = window.AudioContext || window.webkitAudioContext
      if (AudioCtor) {
        const ctx = new AudioCtor()
        const source = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        source.connect(analyser)
        audioCtxRef.current = ctx
        analyserRef.current = analyser
        freqRef.current = new Uint8Array(analyser.frequencyBinCount)
      }

      if (typeof MediaRecorder !== 'undefined') {
        const recorder = new MediaRecorder(stream)
        chunksRef.current = []
        recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunksRef.current.push(event.data) }
        recorder.onstop = () => {
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
          if (!aliveRef.current || !blob.size) return
          blobRef.current = blob
          const url = URL.createObjectURL(blob)
          urlRef.current = url
          setAudioUrl(url)
        }
        recorder.start()
        recorderRef.current = recorder
      }
      setSimulated(false)
      simulatedRef.current = false
      setNotice('')
    } catch {
      // 权限被拒 / 浏览器不支持：保留录音态，但用模拟波形演示完整交互
      if (stream) { try { stream.getTracks().forEach((track) => track.stop()) } catch { /* ignore */ } }
      setSimulated(true)
      simulatedRef.current = true
      setNotice('语音输入需要麦克风权限 · 当前为模拟波形')
    }
  }

  const stopRecording = () => {
    if (phase !== 'recording') return
    const value = startRef.current ? (Date.now() - startRef.current) / 1000 : durationRef.current
    durationRef.current = value
    setDuration(value)
    reviewBarsRef.current = [...liveBarsRef.current]
    stopStream()
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
    } catch { /* ignore */ }
    progressRef.current = 0
    playingRef.current = false
    setPlaying(false)
    setPhase('review')
    if (simulatedRef.current) setNotice('语音输入需要麦克风权限 · 当前为模拟波形')
    const payload = { duration: value, simulated: simulatedRef.current, audio: blobRef.current, url: urlRef.current }
    onStop?.(payload)
  }

  const finish = (kind) => {
    const payload = {
      duration: durationRef.current,
      simulated: simulatedRef.current,
      audio: blobRef.current,
      url: urlRef.current,
      mime: blobRef.current?.type || '',
    }
    if (kind === 'send') onSend?.(payload)
    else onDiscard?.(payload)
    reset()
    setPhase('idle')
  }

  const togglePlay = () => {
    if (phase !== 'review') return
    if (simulatedRef.current) {
      if (playingRef.current) {
        playingRef.current = false
        setPlaying(false)
      } else {
        if (progressRef.current >= 0.999) progressRef.current = 0
        playStartRef.current = performance.now() - progressRef.current * durationRef.current * 1000
        playingRef.current = true
        setPlaying(true)
      }
      return
    }
    const audio = audioRef.current
    if (!audio || !audioUrl) {
      // 没有 MediaRecorder（例如旧版 Safari）时，回放同样用模拟进度。
      if (playingRef.current) {
        playingRef.current = false
        setPlaying(false)
      } else {
        if (progressRef.current >= 0.999) progressRef.current = 0
        playStartRef.current = performance.now() - progressRef.current * durationRef.current * 1000
        playingRef.current = true
        setPlaying(true)
      }
      return
    }
    if (playingRef.current) {
      audio.pause()
    } else {
      if (progressRef.current >= 0.999) progressRef.current = 0
      audio.play().catch(() => {})
    }
  }

  // 共享循环：录音采样 + 回放扫过
  useTicker((dt) => {
    if (phaseRef.current === 'recording') {
      let level
      const analyser = analyserRef.current
      if (analyser && freqRef.current) {
        analyser.getByteFrequencyData(freqRef.current)
        let sum = 0
        const stride = 4
        let count = 0
        for (let i = 0; i < freqRef.current.length; i += stride) { sum += freqRef.current[i]; count += 1 }
        level = clamp(sum / Math.max(1, count) / 150, 0.06, 1)
      } else {
        const t = performance.now() / 1000
        level = 0.16 + 0.58 * Math.abs(Math.sin(t * 4.4)) * Math.abs(Math.cos(t * 1.9)) + Math.random() * 0.1
      }
      const bars = liveBarsRef.current
      bars.push(level)
      if (bars.length > 64) bars.shift()
      paint(0)
      return
    }
    if (phaseRef.current === 'review' && playingRef.current) {
      const audio = audioRef.current
      if (!simulatedRef.current && audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        progressRef.current = clamp(audio.currentTime / audio.duration, 0, 1)
      } else {
        const elapsed = (performance.now() - playStartRef.current) / 1000
        progressRef.current = durationRef.current ? clamp(elapsed / durationRef.current, 0, 1) : 1
        if (progressRef.current >= 1) {
          playingRef.current = false
          setPlaying(false)
        }
      }
      paint(progressRef.current)
    }
  }, phase === 'recording' || (phase === 'review' && playing))

  const paint = (progress) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const width = rect.width
    const height = rect.height
    if (width < 2 || height < 2) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(height * dpr)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const recording = phaseRef.current === 'recording'
    const bars = recording ? liveBarsRef.current : reviewBarsRef.current
    const count = 42
    const gap = Math.max(2, width * 0.0055)
    const barWidth = Math.max(2, (width - gap * (count - 1)) / count)
    const colors = colorsRef.current
    for (let i = 0; i < count; i += 1) {
      const value = bars[bars.length - count + i] ?? 0.1
      const barHeight = Math.max(3, Math.min(height, value * height * 0.9))
      const x = i * (barWidth + gap)
      const y = (height - barHeight) / 2
      const passed = !recording && progress > 0 && (i + 1) / count <= progress
      ctx.globalAlpha = recording || passed || progress === 0 ? 0.92 : 0.42
      ctx.fillStyle = recording || passed || progress === 0 ? colors.accent : colors.idle
      const radius = Math.min(barWidth / 2, 3)
      ctx.beginPath()
      if (ctx.roundRect) ctx.roundRect(x, y, barWidth, barHeight, radius)
      else ctx.rect(x, y, barWidth, barHeight)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  // 首次挂载 / 阶段切换时画一帧
  useEffect(() => { paint(0) }, [phase])

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = 0
    }
    progressRef.current = 0
  }, [audioUrl])

  const mmss = (seconds) => {
    const value = Math.max(0, Math.round(seconds || 0))
    return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
  }

  const statusText = phase === 'recording'
    ? `录音中 ${Math.round(duration)} 秒${simulated ? '，模拟波形' : ''}`
    : phase === 'review'
      ? `回放 ${Math.round(duration)} 秒，可发送或丢弃`
      : '语音输入待机'

  return (
    <div className={`ai-voice ${className}`.trim()} data-phase={phase}>
      <span className="motion-sr-only" aria-live="polite">{statusText}</span>

      {phase === 'idle' ? (
        <div className="ai-voice-idle">
          <button
            type="button"
            className="ai-voice-mic"
            onClick={startRecording}
            disabled={disabled}
            aria-label="开始语音输入"
            title="开始语音输入"
          >
            <Mic size={26} strokeWidth={1.6} />
            <span className="ai-voice-ring" aria-hidden="true" />
          </button>
          <div className="ai-voice-copy">
            <b>语音输入</b>
            <span>说出你的问题，转成文字后再发送。</span>
          </div>
        </div>
      ) : null}

      {phase === 'recording' ? (
        <div className="ai-voice-live">
          <div className={`ai-voice-orb${reduce ? ' is-reduced' : ''}`} aria-hidden="true"><Mic size={18} strokeWidth={1.6} /></div>
          <div className="ai-voice-wave">
            <canvas ref={canvasRef} />
            <span className="ai-voice-time">{mmss(duration)}</span>
          </div>
          <button type="button" className="ai-voice-stop" onClick={stopRecording} aria-label="停止录音" title="停止录音">
            <Square size={15} fill="currentColor" />
          </button>
        </div>
      ) : null}

      {phase === 'review' ? (
        <div className="ai-voice-review">
          <button
            type="button"
            className="ai-voice-play"
            onClick={togglePlay}
            aria-label={playing ? '暂停回放' : '回放录音'}
            title={playing ? '暂停回放' : '回放录音'}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <div className="ai-voice-wave">
            <canvas ref={canvasRef} />
            <span className="ai-voice-time">{mmss(duration)}</span>
          </div>
          <div className="ai-voice-actions">
            <button type="button" className="ai-voice-icon" onClick={() => finish('discard')} aria-label="丢弃这段录音" title="丢弃">
              <Trash2 size={15} />
            </button>
            <button type="button" className="ai-voice-send" onClick={() => finish('send')}>
              <Send size={13} /> 发送
            </button>
          </div>
          {!simulated && audioUrl ? (
            <audio
              ref={audioRef}
              src={audioUrl}
              onPlay={() => { playingRef.current = true; setPlaying(true) }}
              onPause={() => { if (playingRef.current) { playingRef.current = false; setPlaying(false) } }}
              onEnded={() => { playingRef.current = false; setPlaying(false); progressRef.current = 1; paint(1) }}
              hidden
            />
          ) : null}
        </div>
      ) : null}

      {notice ? <p className="ai-voice-notice" role="status">{notice}</p> : null}
    </div>
  )
}