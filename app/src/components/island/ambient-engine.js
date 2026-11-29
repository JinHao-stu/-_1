// 环境声单例：面板收起 / 切换视图时不中断；与音乐共用岛内播放条。
import { EnvironmentSound } from '../sound/environment-sound.js'

const LISTENERS = new Set()
let engine = null
let state = { active: [], volume: 0.6 }

function emit() {
  for (const listener of LISTENERS) listener()
}

function ensure() {
  if (typeof window === 'undefined') return null
  if (!engine) engine = new EnvironmentSound()
  return engine
}

export const ambientEngine = {
  subscribe(listener) {
    LISTENERS.add(listener)
    return () => LISTENERS.delete(listener)
  },
  getSnapshot() { return state },
  toggle(id) {
    const sound = ensure()
    if (!sound) return
    const active = state.active.includes(id) ? state.active.filter((item) => item !== id) : [...state.active, id]
    state = { ...state, active }
    emit()
    sound.toggle(id)
    try {
      const ctx = sound.ctx
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {})
    } catch { /* ignore */ }
    if (!sound.ctx) sound.setVolume(state.volume)
  },
  stopAll() {
    ensure()?.stopAll()
    state = { ...state, active: [] }
    emit()
  },
  setVolume(value) {
    const volume = Math.max(0, Math.min(1, Number(value) || 0))
    state = { ...state, volume }
    emit()
    ensure()?.setVolume(volume)
  },
  close() {
    try { engine?.close() } catch { /* ignore */ }
    engine = null
    state = { ...state, active: [] }
    emit()
  },
}