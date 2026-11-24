import { ownerScopedKey } from './owner-scope.js'

const BASE = 'coisle.vault.favorites.v1'
const MAX = 2000

export function readFavorites() {
  try {
    const value = JSON.parse(localStorage.getItem(ownerScopedKey(BASE)) || '[]')
    return new Set((Array.isArray(value) ? value : []).filter((path) => typeof path === 'string').slice(-MAX))
  } catch {
    return new Set()
  }
}

export function toggleFavorite(path) {
  const target = String(path || '').trim()
  const next = readFavorites()
  if (!target) return next
  if (next.has(target)) next.delete(target)
  else next.add(target)
  try { localStorage.setItem(ownerScopedKey(BASE), JSON.stringify([...next].slice(-MAX))) } catch { /* storage unavailable */ }
  return next
}