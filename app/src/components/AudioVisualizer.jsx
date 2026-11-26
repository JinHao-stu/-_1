import React, { useEffect, useRef, useState } from 'react'
import { Pause, Volume2 } from 'lucide-react'
import './audio-visualizer.css'

/**
 * 专注卡片的“环境声”频谱条。
 * - 只有用户点击播放后才创建 AudioContext；不使用麦克风或任何输入设备。
 * - 声音由一组低音量振荡器 + 低通滤波生成，AnalyserNode 每秒读取约 14 次。
 * - 频段按对数划分（高频频带更宽），柱宽也随之略增；峰值标记缓慢回落。
 * - 停止与卸载都会关闭 AudioContext。
 */

const MOBILE_QUERY = '(max-width: 640px)'
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'
const DESKTOP_BANDS = 48
const MOBILE_BANDS = 24
const F_MIN = 55
const F_MAX = 12000
const READ_INTERVAL = 70 // ms，约 14 次/秒读取频段响度
const IDLE_FRAME = 50 // ms，播放前的静态待机刷新
const BAR_HEIGHT = 56
const FALL_RATE = 0.055
const PEAK_DECAY = 0.0045

const inBrowser = typeof window !== 'undefined'

function preferMobileBands() {
  if (!inBrowser || !window.matchMedia) return false
  return window.matchMedia(MOBILE_QUERY).matches
}

export default function AudioVisualizer() {
  const canvasRef = useRef(null)
  const audioRef = useRef(null)
  const rafRef = useRef(0)
  const idleRafRef = useRef(0)
  const lastReadRef = useRef(0)
  const lastIdleRef = useRef(0)
  const levelsRef = useRef([])
  const peaksRef = useRef([])
  const targetsRef = useRef([])
  const bandsRef = useRef(preferMobileBands() ? MOBILE_BANDS : DESKTOP_BANDS)
  const sizeRef = useRef({ width: 0, height: BAR_HEIGHT })
  const gradientRef = useRef(null)
  const reducedRef = useRef(false)
  const playingRef = useRef(false)
  const mountedRef = useRef(true)

  const [bands, setBands] = useState(() => (preferMobileBands() ? MOBILE_BANDS : DESKTOP_BANDS))
  const [playing, setPlaying] = useState(false)
  const [reduced, setReduced] = useState(() => Boolean(inBrowser && window.matchMedia?.(REDUCED_QUERY).matches))
  const [error, setError] = useState('')

  const resetLevels = (count = bandsRef.current) => {
    levelsRef.current = new Array(count).fill(0)
    peaksRef.current = new Array(count).fill(0)
    targetsRef.current = new Array(count).fill(0)
  }

  const setupCanvas = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const width = Math.max(1, rect.width)
    const height = Math.max(1, rect.height || BAR_HEIGHT)
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    sizeRef.current = { width, height }
    const gradient = ctx.createLinearGradient(0, height, 0, 0)
    gradient.addColorStop(0, '#ff8a38')
    gradient.addColorStop(0.45, '#ff6a54')
    gradient.addColorStop(0.75, '#ff5f92')
    gradient.addColorStop(1, '#ffa1d8')
    gradientRef.current = gradient
  }

  const draw = (levels, peaks) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx || !gradientRef.current) return
    const { width, height } = sizeRef.current
    if (width <= 0) return
    ctx.clearRect(0, 0, width, height)

    const n = bandsRef.current
    const t = (index) => (n > 1 ? index / (n - 1) : 0)
    const gap = width < 240 ? 1.5 : 2
    let weightSum = 0
    for (let i = 0; i < n; i += 1) weightSum += 0.7 + 0.9 * t(i)
    const usable = Math.max(0, width - gap * (n - 1))
    const minBar = 1.5
    const maxBar = Math.max(minBar, height - 5)

    let x = 0
    for (let i = 0; i < n; i += 1) {
      const barWidth = Math.max(1.2, (usable * (0.7 + 0.9 * t(i))) / weightSum)
      const level = Math.max(0, Math.min(1, levels?.[i] || 0))
      const barHeight = Math.max(minBar, level * maxBar)
      const y = height - barHeight

      ctx.fillStyle = gradientRef.current
      ctx.beginPath()
      const radius = Math.min(barWidth / 2, 2.5)
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, barWidth, barHeight, radius)
      else ctx.rect(x, y, barWidth, barHeight)
      ctx.fill()

      const peak = Math.max(0, Math.min(1, peaks?.[i] || 0))
      if (peak > 0.015) {
        const peakY = height - Math.max(minBar, peak * maxBar) - 2
        ctx.fillStyle = 'rgba(255, 228, 188, 0.92)'
        ctx.fillRect(x, Math.max(0, peakY), barWidth, 1.4)
      }

      x += barWidth + gap
    }
  }

  const idleLevels = (time) => {
    const n = bandsRef.current
    const levels = new Array(n)
    const still = reducedRef.current
    const phase = still ? 0.9 : time / 2600
    for (let i = 0; i < n; i += 1) {
      const t = n > 1 ? i / (n - 1) : 0
      const wave = still ? 0 : 0.02 * Math.sin(phase + i * 0.62)
      levels[i] = Math.max(0.025, Math.min(0.14, 0.055 + wave + 0.045 * t))
    }
    return levels
  }

  const runIdle = (time = 0) => {
    if (playingRef.current || !mountedRef.current) return
    if (time - lastIdleRef.current < IDLE_FRAME) {
      idleRafRef.current = requestAnimationFrame(runIdle)
      return
    }
    lastIdleRef.current = time
    draw(idleLevels(time), null)
    idleRafRef.current = requestAnimationFrame(runIdle)
  }

  const startIdle = () => {
    cancelAnimationFrame(idleRafRef.current)
    idleRafRef.current = 0
    if (playingRef.current) return
    if (reducedRef.current || !mountedRef.current) {
      draw(idleLevels(0), null)
      return
    }
    idleRafRef.current = requestAnimationFrame(runIdle)
  }

  const readBands = (analyser, data) => {
    const n = bandsRef.current
    if (targetsRef.current.length !== n) targetsRef.current = new Array(n).fill(0)
    const binHz = analyser.context.sampleRate / analyser.fftSize
    const ratio = Math.pow(F_MAX / F_MIN, 1 / n)
    let low = F_MIN
    for (let i = 0; i < n; i += 1) {
      const high = low * ratio
      const first = Math.max(0, Math.floor(low / binHz))
      const last = Math.min(data.length - 1, Math.max(first, Math.ceil(high / binHz) - 1))
      let sum = 0
      for (let bin = first; bin <= last; bin += 1) sum += data[bin]
      const avg = sum / Math.max(1, last - first + 1) / 255
      const relative = n > 1 ? i / (n - 1) : 0
      // 高频能量天然更低，做轻度提亮，让夕阳渐变的上半段也能被看见
      const tilt = 0.55 + 0.9 * relative
      targetsRef.current[i] = Math.min(1, Math.pow(avg, 0.78) * tilt * 1.55)
      low = high
    }
  }

  const tick = (time) => {
    if (!playingRef.current || !mountedRef.current) return
    const audio = audioRef.current
    if (!audio?.analyser) return
    const n = bandsRef.current
    if (levelsRef.current.length !== n) resetLevels(n)

    if (time - lastReadRef.current >= READ_INTERVAL) {
      lastReadRef.current = time
      audio.analyser.getByteFrequencyData(audio.data)
      readBands(audio.analyser, audio.data)
    }

    const levels = levelsRef.current
    const peaks = peaksRef.current
    for (let i = 0; i < n; i += 1) {
      const target = targetsRef.current[i] || 0
      const current = levels[i] || 0
      const next = current + (target - current) * (target > current ? 0.38 : FALL_RATE)
      levels[i] = next
      const peak = peaks[i] || 0
      peaks[i] = next >= peak ? next : Math.max(0, peak - PEAK_DECAY)
    }
    draw(levels, peaks)
    rafRef.current = requestAnimationFrame(tick)
  }

  const closeContext = (audio, immediate = false) => {
    if (!audio?.ctx) return
    const { ctx, master } = audio
    const close = () => {
      if (ctx.state !== 'closed') ctx.close().catch(() => {})
    }
    if (immediate || !master) { close(); return }
    try {
      const now = ctx.currentTime
      master.gain.cancelScheduledValues(now)
      master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now)
      master.gain.exponentialRampToValueAtTime(0.0001, now + 0.16)
    } catch { /* 已关闭的上下文无需淡出 */ }
    setTimeout(close, 190)
  }

  const stopAudio = () => {
    const audio = audioRef.current
    audioRef.current = null
    playingRef.current = false
    cancelAnimationFrame(rafRef.current)
    rafRef.current = 0
    setPlaying(false)
    resetLevels()
    startIdle()
    closeContext(audio)
  }

  const startAudio = async () => {
    if (playingRef.current || audioRef.current) return
    setError('')
    const AudioCtor = window.AudioContext || window.webkitAudioContext
    if (!AudioCtor) {
      setError('当前浏览器不支持 WebAudio')
      return
    }

    let ctx
    try {
      ctx = new AudioCtor()
    } catch {
      setError('音频初始化失败')
      return
    }

    const audio = { ctx, nodes: [] }
    audioRef.current = audio

    try {
      if (ctx.state === 'suspended') await ctx.resume()
      if (!mountedRef.current || audioRef.current !== audio) {
        ctx.close().catch(() => {})
        return
      }

      const t0 = ctx.currentTime
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.82
      audio.analyser = analyser
      audio.data = new Uint8Array(analyser.frequencyBinCount)

      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(1150, t0)
      filter.Q.setValueAtTime(0.55, t0)

      const master = ctx.createGain()
      master.gain.setValueAtTime(0.0001, t0)
      master.gain.exponentialRampToValueAtTime(0.17, t0 + 1.6)
      audio.master = master

      // A 小调和弦：低频正弦打底，中频三角波与少量锯齿波提供泛音，频谱更完整
      const voices = [
        { freq: 110, type: 'sine', gain: 0.5, detune: -3 },
        { freq: 164.81, type: 'triangle', gain: 0.22, detune: 4 },
        { freq: 220, type: 'sawtooth', gain: 0.055, detune: -5 },
        { freq: 261.63, type: 'triangle', gain: 0.09, detune: 3 },
        { freq: 329.63, type: 'sine', gain: 0.06, detune: -2 },
      ]

      voices.forEach((voice, index) => {
        const osc = ctx.createOscillator()
        osc.type = voice.type
        osc.frequency.setValueAtTime(voice.freq, t0)
        osc.detune.setValueAtTime(voice.detune, t0)

        const gain = ctx.createGain()
        gain.gain.setValueAtTime(voice.gain, t0)

        // 每个声部独立的慢速呼吸，让柱状有自然的起伏
        const lfo = ctx.createOscillator()
        lfo.frequency.setValueAtTime(0.05 + index * 0.018, t0)
        const lfoDepth = ctx.createGain()
        lfoDepth.gain.setValueAtTime(voice.gain * 0.32, t0)
        lfo.connect(lfoDepth)
        lfoDepth.connect(gain.gain)

        osc.connect(gain)
        gain.connect(filter)
        osc.start(t0)
        lfo.start(t0)
        audio.nodes.push(osc, lfo, gain, lfoDepth)
      })

      const filterLfo = ctx.createOscillator()
      filterLfo.frequency.setValueAtTime(0.043, t0)
      const filterDepth = ctx.createGain()
      filterDepth.gain.setValueAtTime(380, t0)
      filterLfo.connect(filterDepth)
      filterDepth.connect(filter.frequency)
      filterLfo.start(t0)
      audio.nodes.push(filterLfo, filterDepth, filter, master, analyser)

      filter.connect(master)
      master.connect(analyser)
      analyser.connect(ctx.destination)

      resetLevels()
      lastReadRef.current = 0
      playingRef.current = true
      setPlaying(true)
      startIdle()
      rafRef.current = requestAnimationFrame(tick)
    } catch {
      const current = audioRef.current
      audioRef.current = null
      playingRef.current = false
      closeContext(current, true)
      setPlaying(false)
      setError('音频初始化失败')
    }
  }

  const toggle = () => {
    if (playingRef.current) stopAudio()
    else startAudio()
  }

  // 卸载：停止动画并释放音频上下文（放在其他 effect 前，保证重挂载时 mountedRef 先复位）
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cancelAnimationFrame(rafRef.current)
      cancelAnimationFrame(idleRafRef.current)
      rafRef.current = 0
      idleRafRef.current = 0
      const audio = audioRef.current
      audioRef.current = null
      playingRef.current = false
      if (audio?.ctx && audio.ctx.state !== 'closed') audio.ctx.close().catch(() => {})
    }
  }, [])

  // 减少动态效果：播放前只画静态柱，待机不再有呼吸波动
  useEffect(() => {
    const media = window.matchMedia?.(REDUCED_QUERY)
    if (!media) return undefined
    const apply = () => {
      reducedRef.current = media.matches
      setReduced(media.matches)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [])

  // 手机上减少柱子数量
  useEffect(() => {
    const media = window.matchMedia?.(MOBILE_QUERY)
    if (!media) return undefined
    const apply = () => setBands(media.matches ? MOBILE_BANDS : DESKTOP_BANDS)
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [])

  // 尺寸变化时重建画布；待机状态重画静态柱
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const observer = new ResizeObserver(() => {
      setupCanvas()
      if (!playingRef.current) draw(idleLevels(0), null)
    })
    observer.observe(canvas)
    setupCanvas()
    return () => observer.disconnect()
  }, [])

  // 柱数与减少动态效果变化时，重置数据并重画待机态
  useEffect(() => {
    bandsRef.current = bands
    resetLevels(bands)
    setupCanvas()
    startIdle()
    return () => cancelAnimationFrame(idleRafRef.current)
  }, [bands, reduced])

  return (
    <section className={`audio-visualizer${playing ? ' is-playing' : ''}${reduced ? ' is-reduced' : ''}`} aria-label="环境声频谱">
      <div className="audio-visualizer-head">
        <span className="audio-visualizer-label">
          <span className="audio-visualizer-dot" aria-hidden="true" />
          环境声 · AMBIENT
        </span>
        <button
          type="button"
          className="audio-visualizer-toggle"
          onClick={toggle}
          aria-pressed={playing}
          aria-label={playing ? '停止环境声' : '播放环境声'}
        >
          {playing ? <Pause size={11} /> : <Volume2 size={11} />}
          {playing ? '停止' : '播放'}
        </button>
      </div>
      <canvas ref={canvasRef} className="audio-visualizer-canvas" aria-hidden="true" />
      {error ? <span className="audio-visualizer-error" role="alert">{error}</span> : null}
    </section>
  )
}