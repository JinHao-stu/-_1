/**
 * 知栖的本地布局：owner 作用域的 localStorage `coisle.palace.v1.<owner>`。
 * 保存 {cells:[{id,itemId,kind,col,row,parentId}], groups, camera}；
 * 笔记 / 闪卡 / 计划本身仍然走 COISLE 原有数据层，这里只记用户摆出来的位置。
 * 视觉与交互移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）。
 */
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api.js'
import { getOwnerScope, onOwnerScopeChange } from '../../lib/owner-scope.js'

const BASE = 'coisle.palace.v1'
const VERSION = 1

export const layoutKey = (owner) => `${BASE}.${owner}`
export const newGroupId = () => `group:${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

const emptyLayout = () => ({ version: VERSION, cells: {}, groups: {}, camera: null, iso: false })
const int = (value, fallback = NaN) => Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback

function hydrate(raw) {
  if (!raw || typeof raw !== 'object') return emptyLayout()
  const cells = {}
  for (const c of Array.isArray(raw.cells) ? raw.cells : []) {
    if (!c || typeof c.id !== 'string') continue
    const id = c.id
    cells[id] = {
      id,
      itemId: String(c.itemId || id),
      kind: c.kind === 'group' ? 'group' : c.kind === 'course' ? 'course' : 'note',
      col: int(c.col),
      row: int(c.row),
      parentId: typeof c.parentId === 'string' ? c.parentId : null,
    }
  }
  const groups = {}
  if (raw.groups && typeof raw.groups === 'object') {
    for (const [id, group] of Object.entries(raw.groups)) {
      groups[id] = { id, title: String(group?.title || '分组') }
    }
  }
  const camera = raw.camera && Number.isFinite(Number(raw.camera.x)) && Number.isFinite(Number(raw.camera.y)) && Number.isFinite(Number(raw.camera.scale))
    ? { x: Number(raw.camera.x), y: Number(raw.camera.y), scale: Math.max(0.1, Math.min(3, Number(raw.camera.scale))) }
    : null
  return { version: VERSION, cells, groups, camera, iso: raw.iso === true }
}

function load(owner) {
  try { return hydrate(JSON.parse(localStorage.getItem(layoutKey(owner)) || 'null')) } catch { return emptyLayout() }
}

let pushTimer = 0
let pushFailed = false
export const palaceSyncState = () => ({ pushed: !pushFailed })

/** 布局变更后去抖上云；失败只记状态，不打断摆房间。 */
function queuePush(layout, owner) {
  const payload = {
    layout: {
      cells: Object.values(layout.cells).filter((c) => Number.isInteger(c.col) && Number.isInteger(c.row)),
      groups: layout.groups,
      camera: layout.camera,
      iso: layout.iso,
    },
  }
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    api('/api/palace/layout', { method: 'PUT', body: payload }).catch(() => { pushFailed = true })
  }, 1200)
}

/** 打开知栖时与云端对齐：远端更新且本地没摆过东西就套用，避免覆盖用户刚摆好的房间。 */
export async function pullPalaceLayout(owner = getOwnerScope()) {
  try {
    const remote = await api('/api/palace/layout')
    const cells = Array.isArray(remote?.layout?.cells) ? remote.layout.cells : []
    if (!cells.length) return null
    const local = load(owner)
    const localCount = Object.keys(local.cells || {}).length
    if (localCount && localCount >= cells.length) return null
    return hydrate(remote.layout)
  } catch {
    return null
  }
}

function persist(layout, owner) {
  try {
    const cells = Object.values(layout.cells)
      .filter(c => Number.isInteger(c.col) && Number.isInteger(c.row))
      .map(({ id, itemId, kind, col, row, parentId }) => ({ id, itemId, kind, col, row, parentId }))
    localStorage.setItem(layoutKey(owner), JSON.stringify({ version: VERSION, cells, groups: layout.groups, camera: layout.camera, iso: layout.iso }))
  } catch { /* quota / privacy mode */ }
  queuePush(layout, owner)
}

const keyOfTile = (col, row) => `${col},${row}`

export function nextFreeRoot(cells) {
  const occupied = new Set()
  for (const cell of Object.values(cells)) {
    if (cell.parentId === null && Number.isInteger(cell.col) && Number.isInteger(cell.row)) occupied.add(keyOfTile(cell.col, cell.row))
  }
  const columns = 4
  for (let i = 0; ; i += 1) {
    const col = i % columns, row = Math.floor(i / columns)
    if (!occupied.has(keyOfTile(col, row))) return { col, row }
  }
}

function nextFreeChild(cells, parentId) {
  const occupied = new Set()
  for (const cell of Object.values(cells)) {
    if (cell.parentId === parentId && Number.isInteger(cell.col) && Number.isInteger(cell.row)) occupied.add(keyOfTile(cell.col, cell.row))
  }
  for (let i = 0; ; i += 1) {
    const col = i % 2, row = Math.floor(i / 2)
    if (!occupied.has(keyOfTile(col, row))) return { col, row }
  }
}

/** 让存储的布局跟上当前数据：新增的笔记 / 课程自动补格子，删掉的笔记移除；已有位置永不重排。 */
function ensureLayout(layout, model) {
  const modelById = new Map(model.cells.map(cell => [cell.id, cell]))
  const cells = { ...layout.cells }
  const groups = { ...layout.groups }
  let changed = false

  // 1. 清掉已经不存在的笔记 / 课程（用户自己合并的分组保留，等用户自己删）
  for (const cell of Object.values(cells)) {
    const isCustomGroup = cell.kind === 'group' && cell.id.startsWith('group:') && groups[cell.id] !== undefined
    if (!modelById.has(cell.id) && !isCustomGroup) {
      delete cells[cell.id]
      changed = true
    }
  }
  for (const id of Object.keys(groups)) {
    if (!cells[id] && !modelById.has(id)) {
      delete groups[id]
      changed = true
    }
  }

  // 2. 补上模型里新增的格子
  for (const cell of model.cells) {
    const current = cells[cell.id]
    if (!current) {
      cells[cell.id] = {
        id: cell.id,
        itemId: cell.itemId,
        kind: cell.kind,
        col: NaN,
        row: NaN,
        parentId: cell.parentId ?? null,
      }
      changed = true
      continue
    }
    if (current.itemId !== cell.itemId || current.kind !== cell.kind) {
      cells[cell.id] = { ...current, itemId: cell.itemId, kind: cell.kind }
      changed = true
    }
    if (groups[cell.id] === undefined && cell.kind === 'group') {
      groups[cell.id] = { id: cell.id, title: cell.title }
      changed = true
    }
  }

  // 3. 父分组必须还在，且必须是分组
  for (const cell of Object.values(cells)) {
    if (cell.parentId === null) continue
    const parent = cells[cell.parentId]
    if (!parent || parent.kind !== 'group' || parent.parentId !== null) {
      cells[cell.id] = { ...cell, parentId: null }
      changed = true
    }
  }
  // 分组本身只能在最外层
  for (const cell of Object.values(cells)) {
    if (cell.kind === 'group' && cell.parentId !== null) {
      cells[cell.id] = { ...cell, parentId: null }
      changed = true
    }
  }

  // 4. 给新格子找空位：先外层，再组内
  const pending = Object.values(cells).filter(cell => !Number.isInteger(cell.col) || !Number.isInteger(cell.row))
  for (const cell of pending.filter(c => c.parentId === null)) {
    const pos = nextFreeRoot(cells)
    cells[cell.id] = { ...cell, ...pos }
    changed = true
  }
  const parents = [...new Set(pending.filter(c => c.parentId !== null).map(c => c.parentId))]
  for (const parentId of parents) {
    for (const cell of pending.filter(c => c.parentId === parentId)) {
      const pos = nextFreeChild(cells, parentId)
      cells[cell.id] = { ...cell, ...pos }
      changed = true
    }
  }

  return changed ? { ...layout, cells, groups } : layout
}

export function usePalaceLayout(model) {
  const [owner, setOwner] = useState(() => getOwnerScope())
  const [layout, setLayout] = useState(() => load(getOwnerScope()))

  useEffect(() => onOwnerScopeChange((next) => {
    setOwner(next)
    setLayout(load(next))
  }), [])

  useEffect(() => {
    setLayout(prev => ensureLayout(prev, model))
  }, [model, owner])

  const timer = useRef(0)
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => persist(layout, owner), 260)
    return () => clearTimeout(timer.current)
  }, [layout, owner])

  // 第一次进入时拉一次云端布局：换设备或清缓存后不至于对着空房间。
  const pulledRef = useRef(false)
  useEffect(() => {
    if (pulledRef.current) return
    pulledRef.current = true
    let cancelled = false
    pullPalaceLayout(owner).then((remote) => {
      if (cancelled || !remote) return
      setLayout((current) => (Object.keys(current.cells || {}).length ? current : remote))
    }).catch(() => {})
    return () => { cancelled = true }
  }, [owner])

  return [layout, setLayout]
}