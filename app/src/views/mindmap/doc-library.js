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
import { getOwnerScope, ownerScopedKey } from '../../lib/owner-scope.js'
import { buildMindTree } from '../../lib/mindmap.js'

const LIB_BASE = 'coisle.mindmap.library.v1'
const DOC_BASE = 'coisle.mindmap.doc.v1'
export const MAX_DOCUMENTS = 40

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
  try {
    localStorage.setItem(`${LIB_BASE}.${owner}`, JSON.stringify(normalizeLibrary(library)))
  } catch { /* quota / privacy mode */ }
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
  try {
    localStorage.setItem(`${DOC_BASE}.${owner}.${String(id).replace(/[^\w-]/g, '')}`, JSON.stringify(normalizeBody(body)))
    return true
  } catch {
    return false
  }
}

export function removeDocBody(id, owner = getOwnerScope()) {
  try { localStorage.removeItem(`${DOC_BASE}.${owner}.${String(id).replace(/[^\w-]/g, '')}`) } catch { /* ignore */ }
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