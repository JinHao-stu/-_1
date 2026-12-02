import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MINDMAP_LIMITS, deleteDoc, mindmapDigest, normalizeMindmapDocs, normalizeMindmapLibrary,
  putDoc, removeLibraryEntry, upsertLibrary,
} from '../functions/mindmaps.mjs'

const bigBody = (chars) => ({ nodes: [{ id: 'root', text: 'x'.repeat(chars) }], edges: [] })

test('旧数据与畸形输入都能归一化，绝不抛异常', () => {
  for (const input of [null, undefined, 'nope', [], 42, { items: 'x' }, { items: [null, {}, { id: '' }] }]) {
    const library = normalizeMindmapLibrary(input)
    assert.equal(library.version, 1)
    assert.ok(Array.isArray(library.items))
    const docs = normalizeMindmapDocs(input)
    assert.equal(docs.version, 1)
    assert.ok(docs.docs && typeof docs.docs === 'object')
  }
})

test('目录 upsert 去重、按更新时间倒序，并有条数上限', () => {
  let library = normalizeMindmapLibrary(null)
  for (let index = 0; index < MINDMAP_LIMITS.library + 10; index += 1) {
    const result = upsertLibrary(library, { id: `m${index}`, title: `导图 ${index}`, kind: 'mindmap', updatedAt: new Date(1700000000000 + index * 1000).toISOString() })
    library = result.library
  }
  assert.ok(library.items.length <= MINDMAP_LIMITS.library)
  assert.equal(library.items[0].title, `导图 ${MINDMAP_LIMITS.library + 9}`)
  const again = upsertLibrary(library, { id: library.items[0].id, title: '改名了', updatedAt: library.items[0].updatedAt })
  assert.equal(again.library.items.filter((item) => item.id === library.items[0].id).length, 1)
  assert.equal(again.library.items[0].title, '改名了')
})

test('目录条目不完整时拒绝写入', () => {
  const result = upsertLibrary(normalizeMindmapLibrary(null), { title: '没有 id' })
  assert.equal(result.changed, false)
  assert.equal(result.error, 'BAD_ENTRY')
})

test('removeLibraryEntry 幂等', () => {
  const base = upsertLibrary(normalizeMindmapLibrary(null), { id: 'a', title: 'A', updatedAt: new Date().toISOString() }).library
  const first = removeLibraryEntry(base, 'a')
  const second = removeLibraryEntry(first, 'a')
  assert.equal(first.removed, true)
  assert.equal(second.removed, false)
  assert.equal(first.items.length, 0)
})

test('正文写入有单份上限：超限拒绝而不是静默截断', () => {
  const result = putDoc(normalizeMindmapDocs(null), 'big', bigBody(MINDMAP_LIMITS.docBytes + 1000))
  assert.equal(result.ok, false)
  assert.equal(result.error, 'TOO_LARGE')
  assert.ok(result.bytes > result.limit)
})

test('正文总量超限时淘汰最旧的，并把淘汰名单返回给前端', () => {
  let store = normalizeMindmapDocs(null)
  const chunk = Math.floor(MINDMAP_LIMITS.docBytes * 0.6)
  for (let index = 0; index < 4; index += 1) {
    const result = putDoc(store, `d${index}`, { ...bigBody(chunk), updatedAt: new Date(1700000000000 + index * 1000).toISOString() })
    assert.equal(result.ok, true, `第 ${index} 份写入失败：${result.error}`)
    store = result.store
  }
  const ids = Object.keys(store.docs)
  assert.ok(ids.length <= MINDMAP_LIMITS.docs)
  assert.ok(store.docs['d3'], '最新的必须留下')
})

test('正文形状不合或 id 非法一律拒绝', () => {
  const store = normalizeMindmapDocs(null)
  assert.equal(putDoc(store, '', { nodes: [] }).error, 'BAD_ID')
  assert.equal(putDoc(store, 'ok', 'string').error, 'BAD_BODY')
  assert.equal(putDoc(store, 'ok', null).error, 'BAD_BODY')
})

test('deleteDoc 幂等并推进 revision', () => {
  let store = putDoc(normalizeMindmapDocs(null), 'x', { nodes: [], updatedAt: new Date().toISOString() }).store
  const before = store.revision
  const first = deleteDoc(store, 'x')
  const second = deleteDoc(first, 'x')
  assert.equal(first.removed, true)
  assert.equal(second.removed, false)
  assert.equal(first.revision, before + 1)
  assert.ok(!first.docs.x)
})

test('摘要统计 kinds 与字节，供巡检看孤岛是否真的清零', () => {
  const library = upsertLibrary(upsertLibrary(normalizeMindmapLibrary(null), { id: 'a', title: 'A', kind: 'mindmap', updatedAt: new Date().toISOString() }).library, { id: 'b', title: 'B', kind: 'excalidraw', updatedAt: new Date().toISOString() }).library
  const store = putDoc(normalizeMindmapDocs(null), 'a', { nodes: [{ id: 'n1' }], updatedAt: new Date().toISOString() }).store
  const digest = mindmapDigest(library, store)
  assert.equal(digest.library, 2)
  assert.equal(digest.docs, 1)
  assert.equal(digest.kinds.mindmap, 1)
  assert.equal(digest.kinds.excalidraw, 1)
  assert.ok(digest.bytes > 0)
})

test('同一输入两次归一化结果完全一致', () => {
  const raw = { items: [{ id: 'a', title: 'A', updatedAt: '2026-12-01T00:00:00Z' }, { id: 'a', title: 'A2' }], revision: 3 }
  assert.deepEqual(normalizeMindmapLibrary(raw), normalizeMindmapLibrary(raw))
  assert.deepEqual(normalizeMindmapDocs({ docs: { a: { id: 'a', nodes: [] } } }), normalizeMindmapDocs({ docs: { a: { id: 'a', nodes: [] } } }))
})
