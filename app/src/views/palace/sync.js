/**
 * 知栖的落盘同步：localStorage 仍是即时读写层，另外镜像到本机 data/palace-<owner>.json
 * 或云端账号的 palace 文档；每天一份快照，保留 7 份。
 * 网络/服务不可用时静默失败，不影响本地使用。
 */
import { api } from '../../lib/api.js'
import { getOwnerScope } from '../../lib/owner-scope.js'
import { collectPalaceEntries } from './backup.js'

const SYNC_AT = 'coisle.palace.syncedAt'
const PUSH_HASH = 'coisle.palace.pushedHash'

function readMeta(key) {
  try { return localStorage.getItem(key) || '' } catch { return '' }
}

function writeMeta(key, value) {
  try { localStorage.setItem(key, value) } catch { /* quota */ }
}

function normalizeEntries(entries) {
  const out = {}
  if (!entries || typeof entries !== 'object') return out
  for (const [key, value] of Object.entries(entries)) {
    if (!key.startsWith('coisle.palace.') || typeof value !== 'string') continue
    if (value.length > 2 * 1024 * 1024) continue
    out[key] = value
  }
  return out
}

/** 服务端更新时把数据写回本机；返回是否真的改了本机。 */
export async function pullPalaceState() {
  const data = await api('/api/palace/state')
  const entries = normalizeEntries(data?.entries)
  if (!Object.keys(entries).length) return false
  const serverAt = String(data?.at || '')
  const localAt = readMeta(SYNC_AT)
  if (!localAt && Object.keys(collectPalaceEntries(getOwnerScope())).length) return false
  if (serverAt && localAt && serverAt <= localAt) return false
  for (const [key, value] of Object.entries(entries)) {
    try { localStorage.setItem(key, value) } catch { /* quota */ }
  }
  writeMeta(SYNC_AT, serverAt)
  return true
}

/** 只在本机数据变化时推送；用 hash 避免每 6 秒重复写盘。 */
export async function pushPalaceState() {
  const entries = collectPalaceEntries(getOwnerScope())
  if (!Object.keys(entries).length) return false
  const hash = JSON.stringify(entries)
  if (hash === readMeta(PUSH_HASH)) return false
  const data = await api('/api/palace/state', { method: 'POST', body: { entries } })
  if (!data?.ok) return false
  writeMeta(PUSH_HASH, hash)
  writeMeta(SYNC_AT, String(data.at || new Date().toISOString()))
  return true
}