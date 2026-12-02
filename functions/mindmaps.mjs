// ============================================================
// 导图与画布的文档存储 · 把「孤岛状态」从 localStorage 里搬出来
// ------------------------------------------------------------
// 以前导图、Excalidraw 场景、自由画布都只存在浏览器本地：换设备就没了，
// 清缓存就崩，而且全站的事实层看不到学习者的图。这里把它们收进文档存储：
//   - 目录（mindmap_library）：只放 id / 标题 / 更新时间 / 根节点摘要，很小；
//   - 正文（mindmap_docs）：每份图一个条目，带字节上限与逐份裁剪。
// 上限是硬约束：文档存储不是对象存储，超限必须明确拒绝并告诉前端原因，
// 而不是静默丢数据。旧数据由前端一次性上传迁移，服务端不猜历史。
// ============================================================

export const MINDMAP_LIMITS = Object.freeze({
  library: 60,
  docs: 40,
  docBytes: 260_000,
  totalBytes: 1_800_000,
  titleChars: 120,
  idChars: 60,
})

const text = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max)
const idOf = (value) => text(value, MINDMAP_LIMITS.idChars).replace(/[^\w.-]/g, '_')
const iso = (value) => {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString()
}
const bytesOf = (value) => {
  try { return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8') } catch { return Number.POSITIVE_INFINITY }
}

function normalizeEntry(raw, fallbackId) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const id = idOf(source.id || fallbackId)
  if (!id) return null
  const root = source.root && typeof source.root === 'object' ? source.root : null
  return {
    id,
    title: text(source.title || source.name || '未命名导图', MINDMAP_LIMITS.titleChars),
    kind: ['mindmap', 'excalidraw', 'free', 'mermaid'].includes(text(source.kind)) ? text(source.kind) : 'mindmap',
    updatedAt: iso(source.updatedAt || source.updated || source.createdAt),
    nodes: Math.max(0, Math.floor(Number(root?.nodes?.length ?? source.nodes) || 0)),
    rootTitle: text(root?.title || source.rootTitle, 80),
    bytes: Math.max(0, Math.floor(Number(source.bytes) || 0)),
  }
}

export function normalizeMindmapLibrary(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const list = Array.isArray(source.items) ? source.items : (Array.isArray(source.library) ? source.library : [])
  const seen = new Set()
  const items = list
    .map((item, index) => normalizeEntry(item, `legacy_${index}`))
    .filter((item) => item && !seen.has(item.id) && (seen.add(item.id) || true))
    .slice(0, MINDMAP_LIMITS.library)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return { version: 1, items, updatedAt: iso(source.updatedAt), revision: Math.max(0, Math.floor(Number(source.revision) || 0)) }
}

export function normalizeMindmapDocs(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const raw = source.docs && typeof source.docs === 'object' && !Array.isArray(source.docs) ? source.docs : {}
  const docs = {}
  for (const [key, value] of Object.entries(raw)) {
    const id = idOf(key)
    if (!id || !value || typeof value !== 'object') continue
    docs[id] = { ...value, id }
  }
  return { version: 1, docs, updatedAt: iso(source.updatedAt), revision: Math.max(0, Math.floor(Number(source.revision) || 0)) }
}

/** 目录 upsert：只改元数据，不碰正文。 */
export function upsertLibrary(input, entry) {
  const library = normalizeMindmapLibrary(input)
  const next = normalizeEntry(entry, entry?.id)
  if (!next) return { library, changed: false, error: 'BAD_ENTRY' }
  const without = library.items.filter((item) => item.id !== next.id)
  const items = [next, ...without].slice(0, MINDMAP_LIMITS.library)
  return {
    library: { ...library, items, updatedAt: next.updatedAt, revision: library.revision + 1 },
    changed: true,
    dropped: library.items.length + 1 > MINDMAP_LIMITS.library ? items[MINDMAP_LIMITS.library - 1].id : '',
  }
}

export function removeLibraryEntry(input, id) {
  const library = normalizeMindmapLibrary(input)
  const target = idOf(id)
  const items = library.items.filter((item) => item.id !== target)
  return { ...library, items, updatedAt: iso(new Date()), revision: library.revision + 1, removed: items.length !== library.items.length }
}

/**
 * 正文写入：单份超限直接拒（返回 TOO_LARGE），总量超限按最旧淘汰。
 * 淘汰是可见的：返回 evicted 列表，前端要告诉用户，不能静默丢。
 */
export function putDoc(input, id, body) {
  const store = normalizeMindmapDocs(input)
  const key = idOf(id)
  if (!key) return { store, ok: false, error: 'BAD_ID' }
  const clean = body && typeof body === 'object' && !Array.isArray(body) ? { ...body, id: key } : null
  if (!clean) return { store, ok: false, error: 'BAD_BODY' }
  const bytes = bytesOf(clean)
  if (!Number.isFinite(bytes) || bytes > MINDMAP_LIMITS.docBytes) {
    return { store, ok: false, error: 'TOO_LARGE', bytes, limit: MINDMAP_LIMITS.docBytes }
  }
  const docs = { ...store.docs }
  docs[key] = clean
  let ids = Object.keys(docs)
  const sizeOf = (list) => list.reduce((sum, docId) => sum + bytesOf(docs[docId]), 0)
  const evicted = []
  if (ids.length > MINDMAP_LIMITS.docs) {
    const byNewest = ids.sort((a, b) => String(docs[b].updatedAt || '').localeCompare(String(docs[a].updatedAt || '')))
    for (const drop of byNewest.slice(MINDMAP_LIMITS.docs)) { delete docs[drop]; evicted.push(drop) }
    ids = Object.keys(docs)
  }
  // 字节上限：先淘汰最旧的，仍然超限就整笔拒绝，避免写坏整个文档。
  while (sizeOf(ids) > MINDMAP_LIMITS.totalBytes && ids.length > 1) {
    const oldest = ids.sort((a, b) => String(docs[a].updatedAt || '').localeCompare(String(docs[b].updatedAt || ''))[0] || a)[0]
    delete docs[oldest]
    evicted.push(oldest)
    ids = Object.keys(docs)
  }
  if (sizeOf(ids) > MINDMAP_LIMITS.totalBytes) {
    return { store, ok: false, error: 'STORE_FULL', bytes: sizeOf(ids), limit: MINDMAP_LIMITS.totalBytes }
  }
  return {
    store: { ...store, docs, updatedAt: iso(new Date()), revision: store.revision + 1 },
    ok: true,
    evicted: [...new Set(evicted)],
    bytes,
    totalBytes: sizeOf(ids),
  }
}

export function deleteDoc(input, id) {
  const store = normalizeMindmapDocs(input)
  const key = idOf(id)
  if (!store.docs[key]) return { ...store, removed: false }
  const docs = { ...store.docs }
  delete docs[key]
  return { ...store, docs, updatedAt: iso(new Date()), revision: store.revision + 1, removed: true }
}

export function mindmapDigest(libraryInput, docsInput) {
  const library = normalizeMindmapLibrary(libraryInput)
  const store = normalizeMindmapDocs(docsInput)
  const ids = Object.keys(store.docs)
  return {
    library: library.items.length,
    docs: ids.length,
    bytes: ids.reduce((sum, id) => sum + bytesOf(store.docs[id]), 0),
    kinds: library.items.reduce((acc, item) => { acc[item.kind] = (acc[item.kind] || 0) + 1; return acc }, {}),
    updatedAt: library.updatedAt,
  }
}

/** 批量 upsert：前端保存目录时一次传全部条目，避免 N 次往返。 */
export function upsertLibraryBatch(input, entries) {
  let library = normalizeMindmapLibrary(input)
  const touched = []
  for (const entry of (Array.isArray(entries) ? entries : []).slice(0, MINDMAP_LIMITS.library)) {
    const result = upsertLibrary(library, entry)
    if (result.changed) { library = result.library; touched.push(result.library.items[0]?.id || '') }
  }
  return { library, touched: touched.filter(Boolean) }
}
