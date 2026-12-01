// 协作房间客户端：随机 id 即访问凭证，轮询增量消息。
import { api } from './api.js'

export const COLLAB_QUERY = 'collab'

export function collabIdFromLocation() {
  if (typeof window === 'undefined') return ''
  try {
    const fromQuery = new URLSearchParams(window.location.search).get(COLLAB_QUERY)
    if (fromQuery && /^c_[0-9a-f]{32}$/.test(fromQuery)) return fromQuery
    const hash = String(window.location.hash || '')
    const match = hash.match(/(?:^#?|&)collab=(c_[0-9a-f]{32})/)
    return match ? match[1] : ''
  } catch {
    return ''
  }
}

export function collabLink(id) {
  if (typeof window === 'undefined') return ''
  const url = new URL(window.location.href)
  url.searchParams.set(COLLAB_QUERY, id)
  url.hash = 'chat'
  return url.toString()
}

export async function createCollabRoom({ title, messages, author } = {}) {
  const data = await api('/api/collab', { method: 'POST', body: { title, messages, author } })
  return data?.room || null
}

export async function getCollabRoom(id, since = 0) {
  const data = await api(`/api/collab/${encodeURIComponent(id)}?since=${Number(since) || 0}`)
  return data?.room || null
}

export async function postCollabMessage(id, message) {
  return api(`/api/collab/${encodeURIComponent(id)}/messages`, { method: 'POST', body: message })
}