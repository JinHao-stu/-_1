/**
 * 阅读记录同步层：EPUB 进度、阅读偏好、房间内对话
 * ------------------------------------------------------------
 * 规则与导图那套一致：本地 localStorage 仍是即时缓存（翻页、开房间不能等网络），
 * 云端才是事实源。pullReading 把云端较新的条目逐键写回本地缓存，
 * 于是既有同步读取点不用改成异步也能拿到恢复后的进度；
 * 任何一次网络失败都只保留本地内容并重试，不假装已同步。
 */
import { api } from './api.js'
import { getOwnerScope } from './owner-scope.js'

const PREFS_FONT_KEY = 'coisle.palace.epub.font'
const PREFS_THEME_KEY = 'coisle.palace.epub.theme'
const ROOM_BASE = 'coisle.palace.roomChat.v1'
const SYNC_KEY = () => `coisle.palace.reading.sync.${getOwnerScope()}`
const PUSH_DEBOUNCE_MS = 1500

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const timeOf = (value) => {
  const t = Date.parse(value ?? '')
  return Number.isFinite(t) ? t : 0
}

const locationKey = (cellId) => `coisle.palace.epub.v1.${getOwnerScope()}.${text(cellId, 100)}`
const locationStampKey = (cellId) => `${locationKey(cellId)}.at`
const roomKey = (cellId) => `${ROOM_BASE}.${getOwnerScope()}.${text(cellId, 100)}`

const fragment = { locations: {}, rooms: {}, prefs: {} }
let pushTimer = 0
let syncing = null

export function savedLocationFor(cellId) {
  try { return localStorage.getItem(locationKey(cellId)) || '' } catch { return '' }
}

export function roomChatMessages(cellId) {
  try {
    const raw = JSON.parse(localStorage.getItem(roomKey(cellId)) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch { return [] }
}

function queuePush() {
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    const body = { reading: { locations: fragment.locations, rooms: fragment.rooms, prefs: fragment.prefs } }
    for (const key of Object.keys(fragment)) delete fragment[key]
    api('/api/reading', { method: 'PUT', body }).catch(() => {
      // 失败就把这次改动放回队列，下次再试；本地缓存已经写好了，不会丢。
      Object.assign(fragment, body.reading)
    })
  }, PUSH_DEBOUNCE_MS)
}

export function pushProgress(cellId, cfi) {
  const id = text(cellId, 100)
  const at = new Date().toISOString()
  if (!id || !cfi) return
  try {
    localStorage.setItem(locationKey(id), cfi)
    localStorage.setItem(locationStampKey(id), at)
  } catch { /* 配额或隐私模式：仍然排队上云 */ }
  fragment.locations[id] = { cfi: text(cfi, 400), updatedAt: at }
  queuePush()
}

export function pushPrefs(prefs) {
  const at = new Date().toISOString()
  fragment.prefs = { fontSize: Number(prefs?.fontSize) || 100, theme: text(prefs?.theme, 20) || 'paper', updatedAt: at }
  queuePush()
}

export function pushRoomChat(cellId, messages) {
  const id = text(cellId, 100)
  const at = new Date().toISOString()
  const list = (Array.isArray(messages) ? messages : []).slice(-40)
  try { localStorage.setItem(roomKey(id), JSON.stringify(list)) } catch { /* ignore */ }
  fragment.rooms[id] = { id, messages: list, updatedAt: at }
  queuePush()
}

/**
 * 与云端对齐一次：逐键取较新者写回本地缓存。
 * 同一页面内只真正拉一次（并发调用共享同一个 promise）。
 */
export function pullReading(force = false) {
  if (syncing && !force) return syncing
  syncing = api('/api/reading')
    .then((data) => {
      const remote = data?.reading || {}
      let restored = 0
      for (const [id, location] of Object.entries(remote.locations || {})) {
        const localAt = timeOf(localStorage.getItem(locationStampKey(id)))
        if (timeOf(location.updatedAt) > localAt) {
          try {
            localStorage.setItem(locationKey(id), location.cfi)
            localStorage.setItem(locationStampKey(id), location.updatedAt)
            restored += 1
          } catch { /* 写不进本地就放弃这次恢复，不报错打断阅读 */ }
        }
      }
      for (const [id, room] of Object.entries(remote.rooms || {})) {
        const local = roomChatMessages(id)
        const localAt = local.length ? timeOf(local.at(-1)?.at) : 0
        if ((room.messages?.length || 0) && timeOf(room.updatedAt) > localAt) {
          try { localStorage.setItem(roomKey(id), JSON.stringify(room.messages.slice(-40))) } catch { /* ignore */ }
          restored += 1
        }
      }
      if (remote.prefs?.updatedAt && timeOf(remote.prefs.updatedAt) > timeOf(localStorage.getItem(SYNC_KEY()))) {
        try {
          localStorage.setItem(PREFS_FONT_KEY, String(remote.prefs.fontSize || 100))
          localStorage.setItem(PREFS_THEME_KEY, text(remote.prefs.theme, 20) || 'paper')
          localStorage.setItem(SYNC_KEY(), remote.prefs.updatedAt)
        } catch { /* ignore */ }
      }
      return { ok: true, restored }
    })
    .catch((error) => ({ ok: false, restored: 0, reason: String(error?.message || error).slice(0, 140) }))
    .finally(() => { syncing = null })
  return syncing
}

export function readingSyncState() {
  return { pending: Object.keys(fragment.locations).length + Object.keys(fragment.rooms).length + (fragment.prefs.updatedAt ? 1 : 0) }
}
