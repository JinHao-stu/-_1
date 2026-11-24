const MAX_LOGS = 500
const MAX_MESSAGE = 500

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)

export function normalizeSiteLogs(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const seen = new Set()
  const events = (Array.isArray(raw.events) ? raw.events : []).slice(0, MAX_LOGS).reduce((out, item) => {
    const id = text(item?.id, 100)
    const at = text(item?.at, 40)
    if (!id || !at || seen.has(id)) return out
    seen.add(id)
    out.push({
      id,
      at,
      level: ['info', 'warn', 'error'].includes(item.level) ? item.level : 'info',
      kind: text(item.kind, 80),
      actorId: text(item.actorId, 100),
      path: text(item.path, 300),
      status: Number.isFinite(Number(item.status)) ? Math.max(0, Math.min(599, Math.round(Number(item.status)))) : null,
      durationMs: Number.isFinite(Number(item.durationMs)) ? Math.max(0, Math.min(300000, Math.round(Number(item.durationMs)))) : null,
      message: text(item.message, MAX_MESSAGE),
    })
    return out
  }, [])
  return { version: 1, events }
}

export function appendSiteLog(input, event = {}) {
  const doc = normalizeSiteLogs(input)
  const at = text(event.at || new Date().toISOString(), 40)
  const entry = {
    id: text(event.id || `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`, 100),
    at,
    level: ['info', 'warn', 'error'].includes(event.level) ? event.level : 'info',
    kind: text(event.kind, 80),
    actorId: text(event.actorId, 100),
    path: text(event.path, 300),
    status: event.status ?? null,
    durationMs: event.durationMs ?? null,
    message: text(event.message, MAX_MESSAGE),
  }
  return normalizeSiteLogs({ events: [entry, ...doc.events] })
}

export function querySiteLogs(input, { level = '', kind = '', limit = 100 } = {}) {
  const wantedLevel = ['info', 'warn', 'error'].includes(level) ? level : ''
  const wantedKind = text(kind, 80)
  return normalizeSiteLogs(input).events
    .filter((event) => (!wantedLevel || event.level === wantedLevel) && (!wantedKind || event.kind === wantedKind))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 100)))
}
