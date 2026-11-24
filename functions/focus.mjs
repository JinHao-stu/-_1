const MAX_SESSIONS = 200
const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)

export function normalizeFocus(input) {
  const raw = input && typeof input === 'object' ? input : {}
  return {
    version: 1,
    sessions: (Array.isArray(raw.sessions) ? raw.sessions : []).slice(-MAX_SESSIONS).map((session) => ({
      id: text(session?.id, 80),
      task: text(session?.task, 120),
      minutes: Math.min(240, Math.max(1, Math.round(Number(session?.minutes) || 25))),
      completed: session?.completed === true,
      startedAt: text(session?.startedAt, 40),
      endedAt: text(session?.endedAt, 40),
    })).filter((session) => session.id),
  }
}

export function recordFocusSession(input, payload = {}, { now = () => Date.now() } = {}) {
  const doc = normalizeFocus(input)
  const entry = {
    id: text(payload.id, 80) || `focus_${now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    task: text(payload.task, 120),
    minutes: payload.minutes,
    completed: payload.completed === true,
    startedAt: text(payload.startedAt, 40),
    endedAt: text(payload.endedAt, 40) || new Date(now()).toISOString(),
  }
  const sessions = [...doc.sessions.filter((session) => session.id !== entry.id), entry].slice(-MAX_SESSIONS)
  return { doc: normalizeFocus({ sessions }), session: sessions[sessions.length - 1] }
}