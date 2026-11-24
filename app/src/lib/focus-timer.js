const KEY = 'coisle.focus-timer.v1'
const listeners = new Set()
let timer = null
let interval = null

function read() {
  if (timer) return timer
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (raw && Number.isFinite(raw.total) && Number.isFinite(raw.endsAt)) {
      timer = {
        minutes: Math.max(5, Math.min(120, Number(raw.minutes) || 25)),
        total: Math.max(60, Number(raw.total) || 1500),
        running: raw.running === true,
        done: raw.done === true,
        endsAt: Number(raw.endsAt) || 0,
        remaining: Math.max(0, Number(raw.remaining) || 0),
        task: String(raw.task || '').slice(0, 120),
        updatedAt: Date.now(),
      }
    }
  } catch { /* storage unavailable */ }
  if (!timer) timer = { minutes: 25, total: 1500, running: false, done: false, endsAt: 0, remaining: 1500, task: '', updatedAt: Date.now() }
  return timer
}

function remainingNow(value = read()) {
  return value.running && value.endsAt ? Math.max(0, Math.ceil((value.endsAt - Date.now()) / 1000)) : value.remaining
}

function emit() {
  try { localStorage.setItem(KEY, JSON.stringify(read())) } catch { /* ignore */ }
  for (const listener of listeners) listener()
}

function ensureTicker() {
  if (interval || !read().running) return
  interval = setInterval(() => {
    const value = read()
    if (!value.running) { clearInterval(interval); interval = null; return }
    const remaining = remainingNow(value)
    if (remaining <= 0) {
      timer = { ...value, running: false, done: true, remaining: 0, updatedAt: Date.now() }
      clearInterval(interval)
      interval = null
      emit()
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('coisle:focus-complete', { detail: { task: timer.task, minutes: timer.minutes } }))
      return
    }
    if (value.remaining !== remaining) {
      timer = { ...value, remaining }
      emit()
    }
  }, 1000)
}

export const focusTimer = {
  subscribe(listener) {
    listeners.add(listener)
    ensureTicker()
    return () => listeners.delete(listener)
  },
  getSnapshot() {
    const value = read()
    const remaining = remainingNow(value)
    return { ...value, remaining, pct: Math.min(100, Math.max(0, ((value.total - remaining) / Math.max(1, value.total)) * 100)) }
  },
  start(minutes) {
    const value = read()
    const total = Math.max(60, Math.round((Number(minutes) || value.minutes) * 60))
    timer = { ...value, minutes: Math.round(total / 60), total, remaining: total, endsAt: Date.now() + total * 1000, running: true, done: false, updatedAt: Date.now() }
    ensureTicker()
    emit()
  },
  pause() {
    const value = read()
    timer = { ...value, remaining: remainingNow(value), running: false, endsAt: 0, updatedAt: Date.now() }
    emit()
  },
  resume() {
    const value = read()
    if (value.done || value.remaining <= 0) return
    timer = { ...value, endsAt: Date.now() + value.remaining * 1000, running: true, updatedAt: Date.now() }
    ensureTicker()
    emit()
  },
  reset(minutes) {
    const value = read()
    const nextMinutes = Math.max(5, Math.min(120, Number(minutes) || value.minutes || 25))
    timer = { ...value, minutes: nextMinutes, total: nextMinutes * 60, remaining: nextMinutes * 60, endsAt: 0, running: false, done: false, updatedAt: Date.now() }
    emit()
  },
  setTask(task) {
    timer = { ...read(), task: String(task || '').slice(0, 120), updatedAt: Date.now() }
    emit()
  },
}

export function resetFocusTimerForTests() {
  timer = null
  if (interval) clearInterval(interval)
  interval = null
  listeners.clear()
  try { localStorage.removeItem(KEY) } catch { /* ignore */ }
}