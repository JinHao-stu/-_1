import { readScoped, writeScoped } from './owner-scope.js'

// 卡面 = 成就的实际回报。
// 之前成就只是一面"打卡墙"：达成了也只是点亮一颗星，对学习者没有任何用处。
// 这里把成就和闪卡的外观连起来：达成某个成就就解锁一种卡面，可以随心情换。
export const CARD_SKINS = [
  { id: 'paper', name: '素纸', hint: '默认', unlock: null },
  { id: 'ink', name: '墨', hint: '拿到「第一张闪卡」解锁', unlock: 'first-card' },
  { id: 'grid', name: '格纸', hint: '拿到「十篇笔记」解锁', unlock: 'notes-10' },
  { id: 'aurora', name: '极光', hint: '拿到「复习十次」解锁', unlock: 'reviews-10' },
  { id: 'ember', name: '余烬', hint: '拿到「第一次主动回忆」解锁', unlock: 'first-review' },
  { id: 'memory', name: '记忆', hint: '拿到「记忆 5 条」解锁', unlock: 'memory-5' },
]

const KEY = 'coisle.cardSkin'

export function readCardSkin() {
  try {
    const value = readScoped(KEY)
    return CARD_SKINS.some((s) => s.id === value) ? value : 'paper'
  } catch { return 'paper' }
}

export function writeCardSkin(id) {
  const safe = CARD_SKINS.some((s) => s.id === id) ? id : 'paper'
  try { writeScoped(KEY, safe) } catch { /* 存储不可用时静默 */ }
  try { window.dispatchEvent(new CustomEvent('coisle:card-skin', { detail: { id: safe } })) } catch { /* ignore */ }
  return safe
}

// 已达成成就集合 → 可用卡面
export function availableSkins(doneIds = []) {
  const done = new Set(doneIds)
  return CARD_SKINS.map((skin) => ({ ...skin, locked: Boolean(skin.unlock) && !done.has(skin.unlock) }))
}