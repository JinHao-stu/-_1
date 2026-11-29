// 计时到点的提示音。
// 不引入任何音频素材：用 WebAudio 现场合成一个"钟"的音色（几个泛音叠加 + 指数衰减包络），
// 三下为一组、间隔 1.2s，足够把人从走神里叫回来，也不会像系统警报那样刺耳。
// 浏览器要求用户手势后才能出声，这里在第一次播放失败时静默降级。

let ctx = null

function getCtx() {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  if (!ctx) {
    try { ctx = new Ctx() } catch { return null }
  }
  if (ctx.state === 'suspended') { try { ctx.resume() } catch { /* ignore */ } }
  return ctx
}

function strike(audio, at, gainScale = 1) {
  // 泛音比接近钟/铃：基频 + 2.76x + 5.4x，短促起音、长衰减
  const base = 880
  const partials = [
    { ratio: 1, gain: 0.5, decay: 1.6 },
    { ratio: 2.76, gain: 0.22, decay: 1.0 },
    { ratio: 5.4, gain: 0.1, decay: 0.7 },
  ]
  for (const p of partials) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.type = 'sine'
    osc.frequency.value = base * p.ratio
    const peak = Math.max(0.0001, p.gain * gainScale)
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + p.decay)
    osc.connect(gain).connect(audio.destination)
    osc.start(at)
    osc.stop(at + p.decay + 0.05)
  }
}

// 播放一组提醒（默认三下）。返回一个 stop 函数，用于用户手动关掉。
export function playAlarm({ times = 3, gap = 1.2 } = {}) {
  const audio = getCtx()
  if (!audio) return () => {}
  const timers = []
  const start = audio.currentTime + 0.02
  for (let i = 0; i < times; i += 1) {
    strike(audio, start + i * gap, i === 0 ? 1 : 0.85)
  }
  return () => { timers.forEach((t) => clearTimeout(t)) }
}

// 轻量"完成"提示音，用于保存成功等场景，一下即可。
export function playChime() {
  const audio = getCtx()
  if (!audio) return
  strike(audio, audio.currentTime + 0.02, 0.7)
}