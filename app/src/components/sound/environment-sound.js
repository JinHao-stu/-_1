// COISLE 环境声引擎：Web Audio 合成，零音频资源。
// 只在用户点击播放后创建 AudioContext；停止时关闭并释放所有节点。

export const AMBIENT_SOUNDS = [
  { id: 'white', label: '白噪音', hint: '均匀持续的底噪，遮住对话声' },
  { id: 'rain', label: '雨声', hint: '细密沙沙的雨' },
  { id: 'stream', label: '溪流', hint: '清澈的流水声' },
  { id: 'cafe', label: '咖啡馆', hint: '轻柔的人声低语与杯碟' },
  { id: 'library', label: '图书馆', hint: '非常安静，偶尔翻页' },
  { id: 'fire', label: '篝火', hint: '木柴噼啪作响' },
]

// 淡入 / 淡出用，避免咔嗒声。
function rampGain(param, target, seconds, now = 0) {
  try {
    param.cancelScheduledValues(now)
    param.setValueAtTime(param.value, now)
    param.linearRampToValueAtTime(target, now + seconds)
  } catch { /* 有些节点 param 不可用 */ }
}

function makeNoiseBuffer(ctx, seconds = 4) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
  const data = buffer.getChannelData(0)
  // 均匀随机 → 白噪。sources 会叠加不同颜色的滤波。
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1
  return buffer
}

function noiseSource(ctx, buffer, loop = true) {
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.loop = loop
  return source
}

/** 每个音景都是一段节点图；返回 { start(ctx, master), stop() }。 */
function buildSound(id, buffer) {
  if (id === 'white') {
    return {
      start(ctx, master) {
        const src = noiseSource(ctx, buffer)
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.setValueAtTime(5200, ctx.currentTime)
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0.055, ctx.currentTime)
        src.connect(filter); filter.connect(gain); gain.connect(master)
        src.start()
        const stop = () => { try { src.stop() } catch { /* already stopped */ } }
        return { stop, nodes: [src, filter, gain] }
      },
    }
  }
  if (id === 'rain') {
    return {
      start(ctx, master) {
        const src = noiseSource(ctx, buffer)
        const filter = ctx.createBiquadFilter()
        filter.type = 'bandpass'
        filter.frequency.setValueAtTime(1600, ctx.currentTime)
        filter.Q.setValueAtTime(0.4, ctx.currentTime)
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0.075, ctx.currentTime)
        // 雨滴的起伏：两个慢 LFO 调制噪声音量。
        const amp = ctx.createGain()
        const lfo1 = ctx.createOscillator()
        lfo1.frequency.setValueAtTime(0.13, ctx.currentTime)
        const lfo1d = ctx.createGain()
        lfo1d.gain.setValueAtTime(0.022, ctx.currentTime)
        const lfo2 = ctx.createOscillator()
        lfo2.frequency.setValueAtTime(0.063, ctx.currentTime)
        const lfo2d = ctx.createGain()
        lfo2d.gain.setValueAtTime(0.018, ctx.currentTime)
        const base = ctx.createGain()
        base.gain.setValueAtTime(0.045, ctx.currentTime)
        src.connect(filter); filter.connect(gain); gain.connect(base); base.connect(amp); amp.connect(master)
        lfo1.connect(lfo1d); lfo1d.connect(amp.gain)
        lfo2.connect(lfo2d); lfo2d.connect(amp.gain)
        base.gain.setValueAtTime(0.05, ctx.currentTime)
        src.start(); lfo1.start(); lfo2.start()
        const stop = () => { try { src.stop(); lfo1.stop(); lfo2.stop() } catch { /* ignore */ } }
        return { stop, nodes: [src, filter, gain, base, amp, lfo1, lfo1d, lfo2, lfo2d] }
      },
    }
  }
  if (id === 'stream') {
    return {
      start(ctx, master) {
        const src = noiseSource(ctx, buffer)
        const filter = ctx.createBiquadFilter()
        filter.type = 'bandpass'
        filter.frequency.setValueAtTime(900, ctx.currentTime)
        filter.Q.setValueAtTime(1.1, ctx.currentTime)
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0.08, ctx.currentTime)
        // 水的流动起伏。
        const amp = ctx.createGain()
        const lfo1 = ctx.createOscillator()
        lfo1.frequency.setValueAtTime(0.22, ctx.currentTime)
        const lfo1d = ctx.createGain()
        lfo1d.gain.setValueAtTime(0.025, ctx.currentTime)
        const lfo2 = ctx.createOscillator()
        lfo2.frequency.setValueAtTime(0.5, ctx.currentTime)
        const lfo2d = ctx.createGain()
        lfo2d.gain.setValueAtTime(0.012, ctx.currentTime)
        const base = ctx.createGain()
        base.gain.setValueAtTime(0.06, ctx.currentTime)
        src.connect(filter); filter.connect(gain); gain.connect(amp); amp.connect(master)
        src.connect(base); base.connect(master)
        lfo1.connect(lfo1d); lfo1d.connect(amp.gain)
        lfo2.connect(lfo2d); lfo2d.connect(amp.gain)
        src.start(); lfo1.start(); lfo2.start()
        const stop = () => { try { src.stop(); lfo1.stop(); lfo2.stop() } catch { /* ignore */ } }
        return { stop, nodes: [src, filter, gain, amp, base, lfo1, lfo1d, lfo2, lfo2d] }
      },
    }
  }
  if (id === 'cafe') {
    return {
      start(ctx, master) {
        // 两个不同频段的人声低语 + 一层很轻的噪声底。
        const layers = [
          { freq: 520, Q: 1.6, gain: 0.045, lfo: 0.31, depth: 0.02 },
          { freq: 1300, Q: 1.2, gain: 0.028, lfo: 0.19, depth: 0.014 },
        ]
        const nodes = []
        layers.forEach((layer, index) => {
          const src = noiseSource(ctx, buffer)
          const filter = ctx.createBiquadFilter()
          filter.type = 'bandpass'
          filter.frequency.setValueAtTime(layer.freq, ctx.currentTime)
          filter.Q.setValueAtTime(layer.Q, ctx.currentTime)
          const g = ctx.createGain()
          g.gain.setValueAtTime(layer.gain, ctx.currentTime)
          const amp = ctx.createGain()
          const lfo = ctx.createOscillator()
          lfo.frequency.setValueAtTime(layer.lfo + index * 0.04, ctx.currentTime)
          const d = ctx.createGain()
          d.gain.setValueAtTime(layer.depth, ctx.currentTime)
          src.connect(filter); filter.connect(g); g.connect(amp); amp.connect(master)
          lfo.connect(d); d.connect(amp.gain)
          src.start(); lfo.start()
          nodes.push(src, filter, g, amp, lfo, d)
        })
        // 杯碟的轻响：非常随机的小短音。
        const clink = () => {
          if (ctx.state !== 'running') return
          const src = ctx.createBufferSource()
          const burst = makeNoiseBuffer(ctx, 0.05)
          src.buffer = burst
          const bp = ctx.createBiquadFilter()
          bp.type = 'bandpass'
          bp.frequency.value = 2800 + Math.random() * 1600
          bp.Q.value = 6
          const g = ctx.createGain()
          g.gain.setValueAtTime(0, ctx.currentTime)
          g.gain.linearRampToValueAtTime(0.012 + Math.random() * 0.02, ctx.currentTime + 0.01)
          g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.09)
          src.connect(bp); bp.connect(g); g.connect(master)
          src.start()
          nodes.push(src, bp, g)
        }
        const timer = window.setInterval(() => {
          if (Math.random() < 0.4) clink()
        }, 9000)
        const stop = () => {
          window.clearInterval(timer)
          for (const node of nodes) { try { node.stop && node.stop() } catch { /* ignore */ } }
        }
        return { stop, nodes }
      },
    }
  }
  if (id === 'library') {
    return {
      start(ctx, master) {
        const src = noiseSource(ctx, buffer)
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.setValueAtTime(720, ctx.currentTime)
        const gain = ctx.createGain()
        gain.gain.setValueAtTime(0.028, ctx.currentTime)
        // 一层非常轻柔的翻页声。
        const page = ctx.createGain()
        const pageSrc = noiseSource(ctx, buffer)
        const pageF = ctx.createBiquadFilter()
        pageF.type = 'bandpass'
        pageF.frequency.setValueAtTime(3400, ctx.currentTime)
        pageF.Q.setValueAtTime(0.5, ctx.currentTime)
        const pageG = ctx.createGain()
        pageG.gain.setValueAtTime(0, ctx.currentTime)
        pageSrc.connect(pageF); pageF.connect(pageG); pageG.connect(master)
        const turn = () => {
          const now = ctx.currentTime
          try {
            rampGain(pageG.gain, 0.02, 0.5, now)
            pageG.gain.linearRampToValueAtTime(0.0004, now + 1.6)
          } catch { /* ignore */ }
        }
        src.connect(filter); filter.connect(gain); gain.connect(master); gain.connect(page).connect(master)
        src.start(); pageSrc.start()
        const timer = window.setInterval(() => {
          if (Math.random() < 0.5) turn()
        }, 13000)
        const stop = () => {
          window.clearInterval(timer)
          try { src.stop(); pageSrc.stop() } catch { /* ignore */ }
        }
        return { stop, nodes: [src, filter, gain, page, pageSrc, pageF, pageG] }
      },
    }
  }
  if (id === 'fire') {
    return {
      start(ctx, master) {
        const nodes = []
        // 持续的柔和烘烤声。
        const bedSrc = noiseSource(ctx, buffer)
        const bedF = ctx.createBiquadFilter()
        bedF.type = 'lowpass'
        bedF.frequency.setValueAtTime(240, ctx.currentTime)
        const bedG = ctx.createGain()
        bedG.gain.setValueAtTime(0.055, ctx.currentTime)
        bedSrc.connect(bedF); bedF.connect(bedG); bedG.connect(master)
        bedSrc.start()
        nodes.push(bedSrc, bedF, bedG)
        // 噼啪声：快速衰减的短噪声爆。
        const crackle = () => {
          if (ctx.state !== 'running') return
          const src = ctx.createBufferSource()
          src.buffer = makeNoiseBuffer(ctx, 0.08)
          const bp = ctx.createBiquadFilter()
          bp.type = 'bandpass'
          bp.frequency.value = 1800 + Math.random() * 2200
          bp.Q.value = 4
          const g = ctx.createGain()
          const now = ctx.currentTime
          g.gain.setValueAtTime(0, now)
          g.gain.linearRampToValueAtTime(0.05 + Math.random() * 0.09, now + 0.004)
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05 + Math.random() * 0.07)
          src.connect(bp); bp.connect(g); g.connect(master)
          src.start()
          nodes.push(src, bp, g)
        }
        const burst = () => {
          const count = 1 + Math.floor(Math.random() * 3)
          for (let i = 0; i < count; i += 1) {
            window.setTimeout(crackle, i * 30 + Math.random() * 70)
          }
        }
        const timer = window.setInterval(burst, 550)
        const stop = () => {
          window.clearInterval(timer)
          for (const node of nodes) { try { node.stop && node.stop() } catch { /* ignore */ } }
        }
        return { stop, nodes }
      },
    }
  }
  return null
}

export class EnvironmentSound {
  constructor() {
    this.ctx = null
    this.master = null
    this.active = new Map() // soundId -> { stop, nodes }
    this.volume = 0.6
  }

  async ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume()
      return this.ctx
    }
    const Ctor = window.AudioContext || window.webkitAudioContext
    if (!Ctor) throw new Error('当前浏览器不支持 WebAudio')
    const ctx = new Ctor()
    const master = ctx.createGain()
    master.gain.setValueAtTime(this.volume, ctx.currentTime)
    master.connect(ctx.destination)
    // 共享的白噪 buffer，供所有音景复用。
    const buffer = makeNoiseBuffer(ctx, 4)
    this.ctx = ctx
    this.master = master
    this.buffer = buffer
    return ctx
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, Number(value) || 0))
    if (this.master && this.ctx) {
      this.master.gain.linearRampToValueAtTime(this.volume, this.ctx.currentTime + 0.04)
    }
  }

  async play(id) {
    const ctx = await this.ensure()
    if (this.active.has(id)) return
    const build = buildSound(id, this.buffer)
    if (!build) return
    const handle = build.start(ctx, this.master)
    this.active.set(id, handle)
  }

  stop(id) {
    const handle = this.active.get(id)
    if (!handle) return
    try { handle.stop() } catch { /* ignore */ }
    this.active.delete(id)
  }

  isPlaying(id) {
    return this.active.has(id)
  }

  toggle(id) {
    if (this.active.has(id)) this.stop(id)
    else this.play(id)
  }

  stopAll() {
    for (const id of [...this.active.keys()]) this.stop(id)
  }

  close() {
    this.stopAll()
    if (this.ctx) {
      this.ctx.close().catch(() => {})
      this.ctx = null
      this.master = null
      this.buffer = null
    }
  }
}

export const MIME_MUSIC_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'mp4', 'm4v', 'webm']

export function musicLabelOf(name) {
  return String(name || '本地音乐').split('/').pop().replace(/\.[A-Za-z0-9]{1,5}$/i, '')
}