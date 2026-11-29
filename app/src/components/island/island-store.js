// 岛的全局状态：时钟、到点闹钟、久用提醒。
// 只用 useSyncExternalStore 暴露纯数据，副作用都放在模块里，收起面板也不中断。

import { startAlarm, stopAlarm } from './alarm.js'

const LISTENERS = new Set()
const LONG_USE_MINUTES = 45
const REPEAT_MINUTES = 60

let startedAt = Date.now()
let lastReminderAt = 0
let visibleMs = 0
let lastTick = Date.now()
let clockTimer = null
let usageTimer = null
let ringTimer = null

let state = {
  now: Date.now(),
  ringing: false,
  ringLabel: '',
  ringAt: 0,
  longUse: {
    minutes: 0,
    reminder: false,
    threshold: LONG_USE_MINUTES,
  },
}

function emit() {
  for (const listener of LISTENERS) listener()
}

function patch(value) {
  state = { ...state, ...(typeof value === 'function' ? value(state) : value) }
  emit()
}

function tickClock() {
  const now = Date.now()
  patch({ now })
}

function trackUsage() {
  if (typeof document === 'undefined') return
  const now = Date.now()
  const delta = now - lastTick
  lastTick = now
  if (document.visibilityState === 'visible') visibleMs += Math.max(0, delta)
  const minutes = Math.floor(visibleMs / 60000)
  const due = minutes >= LONG_USE_MINUTES && (!lastReminderAt || now - lastReminderAt >= REPEAT_MINUTES * 60000)
  if (due) {
    lastReminderAt = now
    patch({ longUse: { ...state.longUse, minutes, reminder: true } })
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('coisle:long-use', { detail: { minutes, threshold: LONG_USE_MINUTES } }))
    }
  } else if (state.longUse.minutes !== minutes) {
    patch({ longUse: { ...state.longUse, minutes } })
  }
}

function ensureTimers() {
  if (typeof window === 'undefined') return
  if (!clockTimer) {
    clockTimer = window.setInterval(tickClock, 15000)
  }
  if (!usageTimer) {
    lastTick = Date.now()
    usageTimer = window.setInterval(trackUsage, 15000)
  }
}

function clearRingTimer() {
  if (ringTimer) {
    window.clearTimeout(ringTimer)
    ringTimer = null
  }
}

export const islandStore = {
  subscribe(listener) {
    LISTENERS.add(listener)
    ensureTimers()
    return () => LISTENERS.delete(listener)
  },
  getSnapshot() {
    ensureTimers()
    return state
  },
  ring(label = '专注结束') {
    clearRingTimer()
    const sounded = startAlarm()
    patch({ ringing: true, ringLabel: String(label || '专注结束').slice(0, 80), ringAt: Date.now() })
    // 视觉提醒保持 60 秒；声音由 alarm 自己重复若干次后停止。
    ringTimer = window.setTimeout(() => {
      patch({ ringing: false })
      stopAlarm()
    }, 60000)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('coisle:island-ring', { detail: { label, sounded } }))
    }
    return sounded
  },
  stopRing() {
    clearRingTimer()
    stopAlarm()
    patch({ ringing: false })
  },
  markBreak() {
    visibleMs = 0
    startedAt = Date.now()
    lastReminderAt = 0
    patch({ longUse: { ...state.longUse, minutes: 0, reminder: false } })
  },
  dismissReminder() {
    lastReminderAt = Date.now()
    patch({ longUse: { ...state.longUse, reminder: false } })
  },
  // 仅用于本地验收：把连续使用时间推进到指定分钟。
  forceLongUse(minutes = LONG_USE_MINUTES) {
    visibleMs = Math.max(0, Number(minutes) || 0) * 60000
    lastReminderAt = 0
    patch({ longUse: { ...state.longUse, minutes: Number(minutes) || 0 } })
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('coisle:long-use', { detail: { minutes: Number(minutes) || 0, threshold: LONG_USE_MINUTES } }))
    }
    patch({ longUse: { ...state.longUse, reminder: true } })
  },
  markVisible() {
    lastTick = Date.now()
  },
}

if (typeof window !== 'undefined') {
  window.__coisleIsland = islandStore
}