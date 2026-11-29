// 计时到点闹钟：Web Audio 合成，不依赖音频文件。
// 第一次用户手势时解锁 AudioContext；到点时若仍被浏览器挂起，
// 岛体特效与文字提醒继续，但不会假装「响过了」。

let ctx = null
let timer = null
let repeats = 0

function Ctor() {
  if (typeof window === 'undefined') return null
  return window.AudioContext || window.webkitAudioContext || null
}

export function unlockAlarm() {
  const AudioCtor = Ctor()
  if (!AudioCtor) return false
  try {
    if (!ctx) ctx = new AudioCtor()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    return ctx.state !== 'closed'
  } catch { return false }
}

function chime(startAt) {
  if (!ctx) return
  const notes = [880, 1174.66, 1567.98]
  notes.forEach((freq, index) => {
    const at = startAt + index * 0.19
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, at)
    osc.frequency.exponentialRampToValueAtTime(freq * 1.004, at + 1.1)
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.22, at + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.35)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(at)
    osc.stop(at + 1.4)
  })
  // 一层很轻的低音垫，避免声音太尖。
  const bass = ctx.createOscillator()
  const bassGain = ctx.createGain()
  bass.type = 'triangle'
  bass.frequency.setValueAtTime(220, startAt)
  bassGain.gain.setValueAtTime(0.0001, startAt)
  bassGain.gain.exponentialRampToValueAtTime(0.05, startAt + 0.03)
  bassGain.gain.exponentialRampToValueAtTime(0.0001, startAt + 1.2)
  bass.connect(bassGain)
  bassGain.connect(ctx.destination)
  bass.start(startAt)
  bass.stop(startAt + 1.3)
}

/** 开始闹钟。返回 false 表示浏览器还没允许出声（需要一次用户手势）。 */
export function startAlarm({ count = 9 } = {}) {
  const ready = unlockAlarm()
  stopAlarm()
  if (!ready || !ctx) return false
  repeats = Math.max(1, Math.min(30, Number(count) || 9))
  let played = 0
  const play = () => {
    if (!ctx) return
    if (played >= repeats) { stopAlarm(); return }
    played += 1
    chime(ctx.currentTime + 0.02)
  }
  play()
  timer = window.setInterval(play, 2200)
  return true
}

export function stopAlarm() {
  if (timer) {
    window.clearInterval(timer)
    timer = null
  }
  repeats = 0
}

export function alarmReady() {
  return Boolean(ctx && ctx.state === 'running')
}