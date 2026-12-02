/**
 * 思维导图的文档库：一份导图 = 一个文档，可以新建 / 切换 / 重命名 / 删除 / 并排对照。
 *
 * 存储分两层，避免每次切换都把全部导图（可能带图片）序列化一遍：
 * - `coisle.mindmap.library.v1.<owner>`：目录，只放 id / 名字 / 更新时间 / 根节点；
 * - `coisle.mindmap.doc.v1.<owner>.<id>`：每份导图自己的画布文档（nodes / edges / rooms / view）。
 *
 * 兼容：老的单一导图仍然在服务端 canvas 上；第一次打开时由 MindMapView 把它登记成
 * 「我的导图」，之后切换文档时只把当前文档镜像回 canvas，CanvasView 仍然能打开它。
 */
import { api } from '../../lib/api.js'
import { getOwnerScope, ownerScopedKey } from '../../lib/owner-scope.js'
import { buildMindTree } from '../../lib/mindmap.js'

const LIB_BASE = 'coisle.mindmap.library.v1'
const DOC_BASE = 'coisle.mindmap.doc.v1'
export const MAX_DOCUMENTS = 40

/**
 * 云端同步层：本地 localStorage 仍然是即时缓存（切换文档不能等网络），
 * 但云端是事实源——打开时拉、编辑后排队上传、离线时把待传内容留在本地。
 * 第一次上云时如果云端是空的，就把本地整份导图迁移上去，避免「换了设备就没了」。
 */
const SYNC_BASE = 'coisle.mindmap.sync.v1'
const PUSH_DEBOUNCE_MS = 1200
const PULL_DOC_LIMIT = 12

const pendingDocs = new Map()
const pendingLibrary = new Map()
let pushTimer = null
let syncState = { status: 'idle', queued: 0, lastError: '', lastSyncedAt: '' }
const syncListeners = new Set()

function notifySync() {
  const snapshot = { ...syncState, queued: pendingDocs.size + pendingLibrary.size }
  for (const listener of syncListeners) listener(snapshot)
}

export function subscribeMindmapSync(listener) {
  syncListeners.add(listener)
  listener({ ...syncState, queued: pendingDocs.size + pendingLibrary.size })
  return () => syncListeners.delete(listener)
}

export function mindmapSyncState() {
  return { ...syncState, queued: pendingDocs.size + pendingLibrary.size }
}

function syncKey(owner) {
  return ownerScopedKey(SYNC_BASE)
}

function persistQueues(owner = getOwnerScope()) {
  try {
    localStorage.setItem(syncKey(owner), JSON.stringify({
      docs: [...pendingDocs.entries()].slice(-MAX_DOCUMENTS),
      library: [...pendingLibrary.entries()].slice(-MAX_DOCUMENTS),
    }))
  } catch { /* 隐私模式或配额已满：队列留在内存里，下次再试 */ }
}

function restoreQueues(owner = getOwnerScope()) {
  try {
    const raw = JSON.parse(localStorage.getItem(syncKey(owner)) || 'null')
    if (!raw) return
    for (const [id, body] of Array.isArray(raw.docs) ? raw.docs : []) if (!pendingDocs.has(id)) pendingDocs.set(id, body)
    for (const [id, entry] of Array.isArray(raw.library) ? raw.library : []) if (!pendingLibrary.has(id)) pendingLibrary.set(id, entry)
    notifySync()
  } catch { /* 坏队列直接忽略 */ }
}

export function queueDoc(id, body, owner = getOwnerScope()) {
  if (!id || !isRecord(body)) return
  pendingDocs.set(id, body)
  persistQueues(owner)
  notifySync()
  if (pushTimer) return
  pushTimer = setTimeout(() => {
    pushTimer = null
    flushMindmapQueue(owner).catch(() => { /* 状态已在队列里 */ })
  }, PUSH_DEBOUNCE_MS)
}

export function queueLibraryEntry(entry, owner = getOwnerScope()) {
  if (!entry?.id) return
  pendingLibrary.set(entry.id, { id: entry.id, title: entry.name, kind: 'mindmap', updatedAt: entry.updatedAt, nodes: 0 })
  persistQueues(owner)
  notifySync()
}

/** 把待传内容推上云；任何一次失败都保留队列并标成离线，不假装成功。 */
export async function flushMindmapQueue(owner = getOwnerScope()) {
  if (!pendingDocs.size && !pendingLibrary.size) return { ok: true, sent: 0 }
  let sent = 0
  const docEntries = [...pendingDocs.entries()]
  for (const [id, body] of docEntries) {
    try {
      await api(`/api/mindmap/${encodeURIComponent(id)}`, { method: 'PUT', body: { kind: 'mindmap', body } })
      pendingDocs.delete(id)
      sent += 1
    } catch (error) {
      const message = String(error?.message || error).slice(0, 140)
      // 图片很多的白板场景可能超过单份上限：无限重试只会一直撞墙，
      // 这里明确跳过并说明原因，本地缓存仍然完整，不假装已同步。
      if (/太大|TOO_LARGE/.test(message)) {
        pendingDocs.delete(id)
        syncState = { ...syncState, status: 'skipped', lastError: message }
        persistQueues(owner)
        notifySync()
        continue
      }
      syncState = { ...syncState, status: 'offline', lastError: message }
      persistQueues(owner)
      notifySync()
      return { ok: false, sent, error: message }
    }
  }
  if (pendingLibrary.size) {
    const entries = [...pendingLibrary.values()]
    try {
      await api('/api/mindmaps/library', { method: 'PUT', body: { entries } })
      pendingLibrary.clear()
      sent += 1
    } catch (error) {
      // 目录写入失败：保留队列等下次补传。超大只可能发生在正文，目录条目很小。
      const message = String(error?.message || error).slice(0, 140)
      syncState = { ...syncState, status: 'offline', lastError: message }
      persistQueues(owner)
      notifySync()
      return { ok: false, sent, error: message }
    }
  }
  syncState = { ...syncState, status: 'synced', lastError: '', lastSyncedAt: new Date().toISOString() }
  persistQueues(owner)
  notifySync()
  return { ok: true, sent }
}

/**
 * 打开导图时拉一次云端：
 * - 云端为空而本地有内容：整份迁移上去（一次性，之后以云端为准）；
 * - 云端更新：覆盖本地缓存；本地独有：保留并排队上传。
 */
export async function pullFromCloud(owner = getOwnerScope()) {
  restoreQueues(owner)
  let remote
  try {
    remote = await api('/api/mindmaps')
  } catch (error) {
    syncState = { ...syncState, status: 'offline', lastError: String(error?.message || error).slice(0, 140) }
    notifySync()
    return { ok: false, reason: syncState.lastError }
  }
  const library = loadLibrary(owner)
  const remoteItems = Array.isArray(remote?.library) ? remote.library : []

  if (!remoteItems.length && library.docs.length) {
    for (const doc of library.docs.slice(0, MAX_DOCUMENTS)) {
      const body = loadDocBody(doc.id, owner)
      if (body) queueDoc(doc.id, body, owner)
      queueLibraryEntry(doc, owner)
    }
    const flushed = await flushMindmapQueue(owner)
    return { ok: flushed.ok, migrated: library.docs.length, sent: flushed.sent }
  }

  const remoteById = new Map(remoteItems.map((item) => [text(item.id, 100), item]))
  const mergedDocs = []
  for (const local of library.docs) {
    const remoteEntry = remoteById.get(local.id)
    if (!remoteEntry) {
      mergedDocs.push(local)
      const body = loadDocBody(local.id, owner)
      if (body) queueDoc(local.id, body, owner)
      queueLibraryEntry(local, owner)
      continue
    }
    const remoteAt = Date.parse(text(remoteEntry.updatedAt, 40)) || 0
    const localAt = Date.parse(local.updatedAt) || 0
    if (remoteAt > localAt) {
      try {
        const fetched = await api(`/api/mindmap/${encodeURIComponent(local.id)}`)
        if (fetched?.doc) {
          saveDocBody(local.id, fetched.doc, owner)
          mergedDocs.push({ ...local, name: text(remoteEntry.title, 160) || local.name, updatedAt: text(remoteEntry.updatedAt, 40) || local.updatedAt })
          continue
        }
      } catch { /* 拉不到就保留本地版本，不覆盖用户内容 */ }
    }
    mergedDocs.push(local)
  }
  for (const item of remoteItems.slice(0, PULL_DOC_LIMIT)) {
    if (mergedDocs.some((doc) => doc.id === item.id)) continue
    const id = text(item.id, 100)
    if (!id) continue
    try {
      const fetched = await api(`/api/mindmap/${encodeURIComponent(id)}`)
      if (fetched?.doc) {
        saveDocBody(id, fetched.doc, owner)
        mergedDocs.push({ id, name: text(item.title, 160) || '未命名导图', updatedAt: text(item.updatedAt, 40) || new Date().toISOString(), rootId: '' })
      }
    } catch { /* 云端正文缺失时不建空壳条目 */ }
  }

  const next = normalizeLibrary({ ...library, docs: mergedDocs.slice(0, MAX_DOCUMENTS) })
  saveLibrary(next, owner)
  const flushed = await flushMindmapQueue(owner)
  return { ok: true, docs: next.docs.length, sent: flushed.sent, migrated: 0 }
}

export const libraryKey = () => ownerScopedKey(LIB_BASE)
export const docBodyKey = (id) => ownerScopedKey(`${DOC_BASE}.${String(id || '').replace(/[^\w-]/g, '')}`)

export function newDocId() {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  return `mmd_${random}`.slice(0, 80)
}

const text = (value, max = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export function emptyLibrary() {
  return { version: 1, activeId: '', docs: [], split: { leftId: '', rightId: '' }, links: [] }
}

function normalizeEntry(raw) {
  if (!isRecord(raw)) return null
  const id = text(raw.id, 100)
  if (!id) return null
  return {
    id,
    name: text(raw.name, 160) || '未命名导图',
    updatedAt: text(raw.updatedAt, 40) || new Date(0).toISOString(),
    rootId: text(raw.rootId, 100),
  }
}

function normalizeLink(raw) {
  if (!isRecord(raw) || !isRecord(raw.from) || !isRecord(raw.to)) return null
  const side = (value) => ({
    docId: text(value.docId, 100),
    docName: text(value.docName, 160),
    nodeId: text(value.nodeId, 100),
    nodeTitle: text(value.nodeTitle, 160),
  })
  const from = side(raw.from)
  const to = side(raw.to)
  if (!from.docId || !to.docId || from.docId === to.docId) return null
  return { id: text(raw.id, 100) || `link_${Date.now().toString(36)}`, label: text(raw.label, 80) || '跨导图关联', from, to, createdAt: text(raw.createdAt, 40) || new Date().toISOString() }
}

export function normalizeLibrary(raw) {
  if (!isRecord(raw)) return emptyLibrary()
  const seen = new Set()
  const docs = []
  for (const item of Array.isArray(raw.docs) ? raw.docs : []) {
    const entry = normalizeEntry(item)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    docs.push(entry)
    if (docs.length >= MAX_DOCUMENTS) break
  }
  let activeId = text(raw.activeId, 100)
  if (!docs.some((doc) => doc.id === activeId)) activeId = docs[0]?.id || ''
  const split = isRecord(raw.split) ? raw.split : {}
  let leftId = text(split.leftId, 100)
  let rightId = text(split.rightId, 100)
  if (!docs.some((doc) => doc.id === leftId)) leftId = activeId
  if (!docs.some((doc) => doc.id === rightId) || rightId === leftId) rightId = docs.find((doc) => doc.id !== leftId)?.id || leftId
  const links = (Array.isArray(raw.links) ? raw.links : []).map(normalizeLink)
    .filter((link) => link && docs.some((doc) => doc.id === link.from.docId) && docs.some((doc) => doc.id === link.to.docId))
    .slice(-200)
  return { version: 1, activeId, docs, split: { leftId, rightId }, links }
}

export function loadLibrary(owner = getOwnerScope()) {
  try {
    const raw = localStorage.getItem(`${LIB_BASE}.${owner}`)
    return normalizeLibrary(raw ? JSON.parse(raw) : null)
  } catch {
    return emptyLibrary()
  }
}

export function saveLibrary(library, owner = getOwnerScope()) {
  const next = normalizeLibrary(library)
  try {
    localStorage.setItem(libraryKey(), JSON.stringify(next))
  } catch { /* 配额或隐私模式：本地写不进也仍要尝试上云 */ }
  for (const doc of next.docs) queueLibraryEntry(doc, owner)
}

function normalizeBody(raw) {
  if (!isRecord(raw)) return null
  return {
    nodes: Array.isArray(raw.nodes) ? raw.nodes : [],
    edges: Array.isArray(raw.edges) ? raw.edges : [],
    rooms: Array.isArray(raw.rooms) ? raw.rooms : [],
    activeRoomId: raw.activeRoomId || null,
    view: isRecord(raw.view) ? raw.view : { x: 0, y: 0, zoom: 1 },
  }
}

export function loadDocBody(id, owner = getOwnerScope()) {
  if (!id) return null
  try {
    const raw = localStorage.getItem(`${DOC_BASE}.${owner}.${String(id).replace(/[^\w-]/g, '')}`)
    return normalizeBody(raw ? JSON.parse(raw) : null)
  } catch {
    return null
  }
}

export function saveDocBody(id, body, owner = getOwnerScope()) {
  if (!id || !body) return false
  const clean = normalizeBody(body)
  try {
    // 先写本地缓存：切换与渲染不能等网络。
    localStorage.setItem(docBodyKey(id), JSON.stringify(clean))
  } catch {
    return false
  }
  queueDoc(id, clean, owner)
  return true
}

export function removeDocBody(id, owner = getOwnerScope()) {
  try { localStorage.removeItem(`${DOC_BASE}.${owner}.${String(id).replace(/[^\w-]/g, '')}`) } catch { /* ignore */ }
}


/**
 * 画布场景并入同一份文档目录：Excalidraw 与自由画布各自只有一份场景，
 * 用稳定 id 登记成 mindmap 库里的条目，这样它们和思维导图共用一套
 * 「本地即时缓存 + 云端事实源 + 离线补传」，不再各写各的 localStorage。
 */
export const SCENE_DOC_IDS = Object.freeze({ excalidraw: 'scene_excalidraw', free: 'scene_free' })
// 直接沿用旧的两个键：不迁移就不可能把用户已有的画布弄丢。
const SCENE_KEYS = { excalidraw: 'coisle.mindmap.excalidraw.v2', free: 'coisle.mindmap.free.v1' }

export const sceneCacheKey = (kind, owner = getOwnerScope()) => ownerScopedKey(SCENE_KEYS[kind === 'free' ? 'free' : 'excalidraw'])

export function loadScene(kind, owner = getOwnerScope()) {
  try {
    const raw = JSON.parse(localStorage.getItem(sceneCacheKey(kind, owner)) || 'null')
    return isRecord(raw) ? raw : null
  } catch { return null }
}

export function saveScene(kind, scene, owner = getOwnerScope()) {
  const id = SCENE_DOC_IDS[kind] === SCENE_DOC_IDS.free ? SCENE_DOC_IDS.free : SCENE_DOC_IDS.excalidraw
  const clean = isRecord(scene) ? scene : null
  if (!clean) return false
  try {
    localStorage.setItem(sceneCacheKey(kind, owner), JSON.stringify(clean))
  } catch {
    return false
  }
  queueDoc(id, clean, owner)
  queueLibraryEntry({
    id,
    name: kind === 'free' ? '自由画布' : '白板速写',
    updatedAt: new Date().toISOString(),
  }, owner)
  return true
}

/** 打开画布时拉一次云端：云端更新就覆盖本地缓存，本地独有则排队补传。 */
export async function pullScene(kind, owner = getOwnerScope()) {
  const id = kind === 'free' ? SCENE_DOC_IDS.free : SCENE_DOC_IDS.excalidraw
  const local = loadScene(kind, owner)
  let remote
  try {
    remote = await api(`/api/mindmap/${encodeURIComponent(id)}`)
  } catch {
    if (local) queueDoc(id, local, owner)
    return { ok: false, source: 'local' }
  }
  const remoteBody = remote?.doc
  const remoteAt = Date.parse(text(remoteBody?.updatedAt, 40)) || 0
  const localAt = Date.parse(text(local?.updatedAt, 40)) || 0
  if (remoteBody && remoteAt > localAt) {
    try { localStorage.setItem(sceneCacheKey(kind, owner), JSON.stringify(remoteBody)) } catch { /* 缓存写不进也不影响本次渲染 */ }
    return { ok: true, source: 'cloud', scene: remoteBody }
  }
  if (local && localAt > remoteAt) queueDoc(id, local, owner)
  return { ok: true, source: local ? 'local' : remoteBody ? 'cloud' : 'empty', scene: local || remoteBody || null }
}

export function docDisplayName(doc, fallback = '未命名导图') {
  if (!doc) return fallback
  const rootId = text(doc.rootId || '', 100)
  const tree = buildMindTree(doc.nodes || [], doc.edges || [], rootId)
  return text(tree.root?.title || '', 160) || fallback
}

export function addDocument(library, { id = newDocId(), name, rootId = '', body }) {
  const entry = {
    id,
    name: text(name, 160) || docDisplayName(body) || '未命名导图',
    updatedAt: new Date().toISOString(),
    rootId: text(rootId, 100),
  }
  const docs = [...library.docs.filter((doc) => doc.id !== id), entry].slice(-MAX_DOCUMENTS)
  if (body) saveDocBody(id, body)
  return { ...library, docs, activeId: id }
}

export function renameDocument(library, id, name) {
  const clean = text(name, 160)
  if (!clean) return library
  return {
    ...library,
    docs: library.docs.map((doc) => (doc.id === id ? { ...doc, name: clean, updatedAt: new Date().toISOString() } : doc)),
  }
}

export function touchDocument(library, id, patch = {}) {
  return {
    ...library,
    docs: library.docs.map((doc) => (doc.id === id
      ? { ...doc, ...patch, name: patch.name !== undefined ? text(patch.name, 160) || doc.name : doc.name, updatedAt: new Date().toISOString() }
      : doc)),
  }
}

export function deleteDocument(library, id) {
  const docs = library.docs.filter((doc) => doc.id !== id)
  const nextActive = library.activeId === id ? docs[0]?.id || '' : library.activeId
  const split = {
    leftId: library.split.leftId === id ? nextActive : library.split.leftId,
    rightId: library.split.rightId === id ? (docs.find((doc) => doc.id !== (library.split.leftId === id ? nextActive : library.split.leftId))?.id || '') : library.split.rightId,
  }
  const links = library.links.filter((link) => link.from.docId !== id && link.to.docId !== id)
  removeDocBody(id)
  return { ...library, docs, activeId: nextActive, split, links }
}

export function setSplit(library, leftId, rightId) {
  return { ...library, split: { leftId: leftId || '', rightId: rightId || '' } }
}

/** 文档里当前树的根：优先 registry 里记录的 rootId，其次第一条节点。 */
export function rootIdOf(body, preferred = '') {
  if (!body?.nodes?.length) return ''
  if (preferred && body.nodes.some((node) => node.id === preferred)) return preferred
  const targets = new Set((body.edges || []).map((edge) => edge.to))
  return body.nodes.find((node) => !targets.has(node.id))?.id || body.nodes[0].id
}

export function flattenDocOptions(body, rootId = '') {
  const tree = buildMindTree(body?.nodes || [], body?.edges || [], rootIdOf(body, rootId))
  const rows = []
  const walk = (node, depth) => {
    if (!node) return
    rows.push({ id: node.id, title: node.title, depth, body: node.body })
    node.children.forEach((child) => walk(child, depth + 1))
  }
  walk(tree.root, 0)
  return rows
}

function makeEdge(from, to, label = '跨导图') {
  return {
    id: `cross_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    from,
    to,
    type: 'cross',
    label,
    bidirectional: false,
    manual: true,
    auto: false,
  }
}

/**
 * 在两份导图之间建立关联：
 * 各自在所选节点下挂一个引用节点（带对方文档名与节点标题），并返回一条 relation 记录。
 * 重复关联不会再挂第二个节点，只返回已有记录。
 */
export function crossLinkDocs(left, right, { leftDocId, rightDocId, leftDocName, rightDocName, leftNodeId, rightNodeId }) {
  const leftNode = left?.nodes?.find((node) => node.id === leftNodeId)
  const rightNode = right?.nodes?.find((node) => node.id === rightNodeId)
  if (!leftNode || !rightNode) return null

  const marker = `cross:${rightDocId}:${rightNode.id}`
  const backMarker = `cross:${leftDocId}:${leftNode.id}`
  const existing = left.nodes.find((node) => node.crossRef === marker)
  const existingBack = right.nodes.find((node) => node.crossRef === backMarker)

  const referenceLeft = {
    id: existing?.id || `xref_${Date.now().toString(36)}_l`,
    kind: 'text',
    title: `↔ ${rightNode.title}`.slice(0, 160),
    body: `跨导图关联：${rightDocName || '另一份导图'} / ${rightNode.title}`,
    x: 0,
    y: 0,
    w: 200,
    tone: 'neutral',
    roomId: null,
    color: '',
    free: false,
    crossRef: marker,
    crossDocId: rightDocId,
    crossNodeId: rightNode.id,
  }
  const referenceRight = {
    id: existingBack?.id || `xref_${Date.now().toString(36)}_r`,
    kind: 'text',
    title: `↔ ${leftNode.title}`.slice(0, 160),
    body: `跨导图关联：${leftDocName || '另一份导图'} / ${leftNode.title}`,
    x: 0,
    y: 0,
    w: 200,
    tone: 'neutral',
    roomId: null,
    color: '',
    free: false,
    crossRef: backMarker,
    crossDocId: leftDocId,
    crossNodeId: leftNode.id,
  }

  const nextLeft = existing
    ? left
    : {
      ...left,
      nodes: [...left.nodes, referenceLeft],
      edges: [...left.edges, makeEdge(leftNode.id, referenceLeft.id)],
    }
  const nextRight = existingBack
    ? right
    : {
      ...right,
      nodes: [...right.nodes, referenceRight],
      edges: [...right.edges, makeEdge(rightNode.id, referenceRight.id)],
    }

  return {
    left: nextLeft,
    right: nextRight,
    link: {
      id: `link_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      label: `${leftNode.title} ↔ ${rightNode.title}`.slice(0, 80),
      from: { docId: leftDocId, docName: leftDocName || '', nodeId: leftNode.id, nodeTitle: leftNode.title },
      to: { docId: rightDocId, docName: rightDocName || '', nodeId: rightNode.id, nodeTitle: rightNode.title },
      createdAt: new Date().toISOString(),
    },
  }
}