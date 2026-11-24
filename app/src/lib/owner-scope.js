const OWNER_KEY = 'coisle.owner'

export function setOwnerScope(ownerId) {
  const owner = String(ownerId || '').replace(/[^\w-]/g, '').slice(0, 64) || 'guest'
  try { localStorage.setItem(OWNER_KEY, owner) } catch { /* storage unavailable */ }
}

export function ownerScopedKey(base) {
  let owner = 'guest'
  try { owner = localStorage.getItem(OWNER_KEY) || 'guest' } catch { /* storage unavailable */ }
  return `${base}.${owner}`
}
export function readScoped(base) {
  try {
    const scoped = localStorage.getItem(ownerScopedKey(base))
    if (scoped != null) return scoped
    return localStorage.getItem(base)
  } catch { return null }
}

export function writeScoped(base, value) {
  try { localStorage.setItem(ownerScopedKey(base), String(value)) } catch { /* storage unavailable */ }
}

export function removeScoped(base) {
  try { localStorage.removeItem(ownerScopedKey(base)) } catch { /* storage unavailable */ }
}
