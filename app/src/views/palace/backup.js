/**
 * 知栖备份：布局、格子内容（卡片/灵感/进度）、每一格的对话、阅读偏好。
 * 原文 EPUB/PDF 体积大，留在 IndexedDB 不导出；备份文件会明确写出这一点。
 * 每天第一次打开宫殿自动留一份本机快照，最多 3 份，恢复前会再留一份当前状态。
 */
import { getOwnerScope } from '../../lib/owner-scope.js'

const PREFIX = 'coisle.palace.'
const SNAPSHOT_KEY = (owner) => `${PREFIX}snapshots.v1.${owner}`
const FORMAT = 'coisle.palace.backup'
const VERSION = 1
const MAX_BACKUP_BYTES = 6 * 1024 * 1024
const MAX_ENTRY_BYTES = 2 * 1024 * 1024
const GLOBAL_KEYS = new Set([`${PREFIX}skin`, `${PREFIX}epub.font`, `${PREFIX}epub.theme`])

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function palaceKeys(owner) {
  const keys = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (!key || !key.startsWith(PREFIX)) continue
    if (key.startsWith(`${PREFIX}snapshots.`)) continue
    if (GLOBAL_KEYS.has(key)) { keys.push(key); continue }
    if (owner && !key.endsWith(`.${owner}`) && !key.includes(`.${owner}.`)) continue
    keys.push(key)
  }
  return keys.sort()
}

export function collectPalaceEntries(owner = getOwnerScope()) {
  const entries = {}
  for (const key of palaceKeys(owner)) {
    try {
      const value = localStorage.getItem(key)
      if (typeof value === 'string' && value.length <= MAX_ENTRY_BYTES) entries[key] = value
    } catch { /* privacy mode */ }
  }
  return entries
}

export function buildPalaceBackup(owner = getOwnerScope(), now = new Date()) {
  const entries = collectPalaceEntries(owner)
  return {
    format: FORMAT,
    version: VERSION,
    owner,
    at: now.toISOString(),
    note: '布局、卡片、灵感、进度、格内对话和阅读偏好。EPUB/PDF 原文在浏览器本机文件库中，不包含在这份 JSON 里。',
    entries,
  }
}

export function restorePalaceBackup(raw, owner = getOwnerScope(), now = new Date()) {
  let data = raw
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw) } catch { throw new Error('这不是一份知栖备份文件') }
  }
  if (!isRecord(data) || data.format !== FORMAT || Number(data.version) !== VERSION) {
    throw new Error('备份格式不对，或来自更新版本的 COISLE')
  }
  if (data.owner && data.owner !== owner) throw new Error('这份备份属于另一个本机身份，已拒绝导入')
  if (!isRecord(data.entries)) throw new Error('备份里没有可恢复的内容')
  const entries = Object.entries(data.entries).filter(([key, value]) => (
    key.startsWith(PREFIX) && !key.startsWith(`${PREFIX}snapshots.`) && typeof value === 'string' && value.length <= MAX_ENTRY_BYTES
  ))
  if (!entries.length) throw new Error('备份里没有可恢复的知栖数据')

  // 先留一份当前状态，恢复错了还能回来
  snapshotPalace(owner, now)
  for (const key of palaceKeys(owner)) {
    if (!(key in data.entries)) {
      try { localStorage.removeItem(key) } catch { /* ignore */ }
    }
  }
  for (const [key, value] of entries) {
    try { localStorage.setItem(key, value) } catch { /* quota */ }
  }
  return { restored: entries.length, at: data.at || '' }
}

function readSnapshots(owner) {
  try {
    const data = JSON.parse(localStorage.getItem(SNAPSHOT_KEY(owner)) || '[]')
    return Array.isArray(data) ? data.filter((item) => isRecord(item) && isRecord(item.entries)) : []
  } catch {
    return []
  }
}

export function snapshotPalace(owner = getOwnerScope(), now = new Date()) {
  const entries = collectPalaceEntries(owner)
  if (!Object.keys(entries).length) return []
  const snapshots = readSnapshots(owner)
  const day = now.toISOString().slice(0, 10)
  const todayIndex = snapshots.findIndex((item) => String(item.at || '').slice(0, 10) === day)
  const next = { at: now.toISOString(), entries }
  // 同一天只保留最后一次；最多 3 天
  const merged = todayIndex >= 0
    ? snapshots.map((item, index) => (index === todayIndex ? next : item))
    : [...snapshots, next]
  const kept = merged.slice(-3)
  try { localStorage.setItem(SNAPSHOT_KEY(owner), JSON.stringify(kept)) } catch { /* quota: skip */ }
  return kept
}

export function listSnapshots(owner = getOwnerScope()) {
  return readSnapshots(owner).map((item, index) => ({
    index,
    at: item.at,
    cells: Object.keys(item.entries || {}).length,
  }))
}

export function restoreSnapshot(index, owner = getOwnerScope()) {
  const snapshots = readSnapshots(owner)
  const target = snapshots[Number(index)]
  if (!target) throw new Error('找不到这份快照')
  return restorePalaceBackup({
    format: FORMAT,
    version: VERSION,
    owner,
    at: target.at,
    entries: target.entries,
  }, owner)
}