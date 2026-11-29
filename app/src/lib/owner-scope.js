const OWNER_KEY = 'coisle.owner'
const OWNER_EVENT = 'coisle:owner-change'

function normalizeOwner(ownerId) {
  return String(ownerId || '').replace(/[^\w-]/g, '').slice(0, 64) || 'guest'
}

export function getOwnerScope() {
  try { return normalizeOwner(localStorage.getItem(OWNER_KEY)) } catch { return 'guest' }
}

export function setOwnerScope(ownerId) {
  const owner = normalizeOwner(ownerId)
  let changed = false
  try {
    const previous = localStorage.getItem(OWNER_KEY)
    localStorage.setItem(OWNER_KEY, owner)
    changed = previous !== owner
  } catch { /* storage unavailable */ }
  // owner 就绪时序：ProfileView 等模块可订阅这个事件，在 /api/me 返回后重新读取
  // scoped 数据，避免先挂载的组件把身份卡写到 guest 命名空间。
  // 只有写入成功且值确实变化时才派发，否则存储被禁用时会「派发 → 重读 → 再派发」死循环。
  if (changed && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(OWNER_EVENT, { detail: { owner } }))
    } catch { /* 无 CustomEvent 的环境（如 node 测试桩）忽略 */ }
  }
  return owner
}

/** 订阅 owner 变化；返回取消订阅函数。 */
export function onOwnerScopeChange(listener) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {}
  }
  const handler = (event) => {
    try { listener(event?.detail?.owner || getOwnerScope()) } catch { /* listener errors are isolated */ }
  }
  window.addEventListener(OWNER_EVENT, handler)
  return () => {
    try { window.removeEventListener(OWNER_EVENT, handler) } catch { /* ignore */ }
  }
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

// readScoped 会回落到裸 key，所以清理时必须两个都删。
// 否则旧版本写在裸 key 上的值会在 scoped 被删掉后"复活"——
// 侧边栏「新对话」点了又跳回上一段对话，就是这条引起的。
export function removeScoped(base) {
  try {
    localStorage.removeItem(ownerScopedKey(base))
    localStorage.removeItem(base)
  } catch { /* storage unavailable */ }
}
