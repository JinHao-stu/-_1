// 客户端事件队列：离线先存本地，恢复后按 id 幂等重放。
// 只允许记录「客户端看到的事实」（诊断、产物、课程阶段、未知块），掌握度等由服务端写。
const STORAGE_KEY = 'coisle.events.pending.v1'
const MAX_PENDING = 200

const defaultSend = async (events) => {
  const api = await import('./api.js')
  return api.appendEventsApi(events)
}

function safeStorage() {
  try { return globalThis.localStorage || null } catch { return null }
}

export function createEventQueue({ storage = safeStorage(), send = defaultSend, max = MAX_PENDING, now = () => new Date().toISOString() } = {}) {
  const read = () => {
    try {
      const raw = storage?.getItem(STORAGE_KEY)
      const list = raw ? JSON.parse(raw) : []
      return Array.isArray(list) ? list : []
    } catch { return [] }
  }
  const write = (list) => {
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(list.slice(-max))) } catch { /* 存不下就丢最旧的 */ }
  }
  return {
    enqueue(event) {
      const list = read()
      list.push({ id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, at: now(), actor: 'user', ...event })
      write(list)
      return list.length
    },
    pendingCount() { return read().length },
    peek() { return read() },
    async flush() {
      const list = read()
      if (!list.length) return { appended: 0, pending: 0 }
      try {
        const result = await send(list)
        write([])
        return { ...result, pending: 0 }
      } catch {
        return { appended: 0, pending: read().length, offline: true }
      }
    },
    clear() { write([]) },
  }
}

export const eventQueue = createEventQueue()

export function logEvent(event) {
  try { eventQueue.enqueue(event) } catch { /* 记录失败不影响主流程 */ }
}

export function flushEvents() {
  return eventQueue.flush()
}