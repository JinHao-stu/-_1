// 实时协作房间：只用随机 id 作为访问凭证，不做账号绑定。
// 云本地同构：云端把每个房间存成 doc_key = collab_room:<id>，本地存 data/collab/<id>.json。

export const COLLAB_LIMITS = Object.freeze({
  maxMessages: 400,
  maxContent: 8000,
  maxTitle: 120,
  maxAuthor: 40,
})

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)

export function collabId() {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `c_${hex}`
}

export function normalizeMessage(raw, fallbackAt = Date.now()) {
  if (!raw || typeof raw !== 'object') return null
  const role = raw.role === 'user' ? 'user' : raw.role === 'assistant' ? 'assistant' : ''
  const content = text(raw.content, COLLAB_LIMITS.maxContent)
  if (!role || !content) return null
  const at = Number(raw.at) || fallbackAt
  return {
    id: text(raw.id, 60) || `cm_${at}_${Math.random().toString(36).slice(2, 8)}`,
    role,
    content,
    author: text(raw.author, COLLAB_LIMITS.maxAuthor),
    at,
  }
}

export function normalizeRoom(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = text(raw.id, 40)
  if (!/^c_[0-9a-f]{32}$/.test(id)) return null
  const messages = (Array.isArray(raw.messages) ? raw.messages : [])
    .slice(-COLLAB_LIMITS.maxMessages)
    .map((message) => normalizeMessage(message, raw.createdAt))
    .filter(Boolean)
  return {
    version: 1,
    id,
    title: text(raw.title, COLLAB_LIMITS.maxTitle) || '协作对话',
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(),
    messages,
  }
}

export function createRoom({ title, messages, author } = {}, now = Date.now()) {
  const authorName = text(author, COLLAB_LIMITS.maxAuthor) || '发起人'
  const seeded = (Array.isArray(messages) ? messages : [])
    .slice(-30)
    .map((message) => normalizeMessage({ ...message, at: Number(message?.at) || now }, now))
    .filter(Boolean)
    .map((message) => ({ ...message, author: message.author || (message.role === 'user' ? authorName : 'COISLE') }))
  return normalizeRoom({
    id: collabId(),
    title: title || seeded.find((message) => message.role === 'user')?.content?.slice(0, 40) || '协作对话',
    createdAt: now,
    updatedAt: now,
    messages: seeded,
  })
}

/** 追加一条消息；返回 { room, message, duplicate }，重复 id 不重复写入。 */
export function appendRoomMessage(room, raw, now = Date.now()) {
  const next = normalizeRoom(room)
  if (!next) throw Object.assign(new Error('协作房间不存在或已失效'), { statusCode: 404, code: 'COLLAB_NOT_FOUND' })
  const parsed = normalizeMessage({ ...raw, at: now }, now)
  if (!parsed) throw Object.assign(new Error('消息不能为空'), { statusCode: 400, code: 'COLLAB_EMPTY_MESSAGE' })
  const message = { ...parsed, author: parsed.author || (parsed.role === 'user' ? '协作者' : 'COISLE') }
  const existing = next.messages.find((item) => item.id === message.id)
  if (existing) return { room: next, message: existing, duplicate: true }
  const messages = [...next.messages, message].slice(-COLLAB_LIMITS.maxMessages)
  return { room: { ...next, messages, updatedAt: now }, message, duplicate: false }
}

export function roomSince(room, since = 0) {
  const normalized = normalizeRoom(room)
  if (!normalized) return null
  const at = Number(since) || 0
  return {
    id: normalized.id,
    title: normalized.title,
    createdAt: normalized.createdAt,
    updatedAt: normalized.updatedAt,
    messages: at ? normalized.messages.filter((message) => message.at > at) : normalized.messages,
  }
}