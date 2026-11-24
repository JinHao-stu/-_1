import test from 'node:test'
import assert from 'node:assert/strict'

import * as canvas from '../app/src/lib/canvas-graph.js'
import * as serverCanvas from '../functions/canvas.mjs'

const forward = (patch = {}) => ({
  id: 'relation', from: 'a', to: 'b', label: '支持', type: 'evidence', note: '正向出处',
  manual: true, auto: false, bidirectional: true, ...patch,
})
const reverse = (patch = {}) => ({
  id: 'relation_reverse', from: 'b', to: 'a', label: '支持', type: 'evidence', note: '反向出处',
  manual: true, auto: false, bidirectional: true, ...patch,
})
const unrelated = () => ({
  id: 'other', from: 'c', to: 'd', label: '其他', type: 'related', note: '保留',
  manual: true, auto: false, bidirectional: false,
})
const route = (edge) => `${edge.from}->${edge.to}`
const notes = [
  { id: 'a', kind: 'note', title: '甲', body: '关联 [[乙]]' },
  { id: 'b', kind: 'note', title: '乙', body: '' },
]

await test('enabling a one-way edge creates an annotated reverse without stealing an occupied ID', () => {
  assert.equal(typeof canvas.updateCanvasEdge, 'function', 'updateCanvasEdge must be exported')
  const selected = forward({ bidirectional: false })
  const occupied = { ...unrelated(), id: 'relation_reverse' }
  const existing = [selected, occupied]
  const snapshot = structuredClone(existing)

  const updated = canvas.updateCanvasEdge(existing, selected.id, { bidirectional: true, manual: true })

  assert.equal(updated.length, 3)
  assert.deepEqual(updated[0], { ...selected, bidirectional: true })
  assert.deepEqual(updated.find((edge) => edge.id === occupied.id), occupied)
  assert.equal(updated[1].from, 'b')
  assert.equal(updated[1].to, 'a')
  assert.equal(updated[1].label, '支持')
  assert.equal(updated[1].type, 'evidence')
  assert.equal(updated[1].note, '正向出处')
  assert.equal(updated[1].manual, true)
  assert.equal(updated[1].auto, false)
  assert.equal(updated[1].bidirectional, true)
  assert.equal(new Set(updated.map((edge) => edge.id)).size, 3)
  assert.deepEqual(existing, snapshot, 'mutation must not alter the previous document')
})

await test('editing either direction updates both annotations while preserving direction-specific fields', () => {
  assert.equal(typeof canvas.updateCanvasEdge, 'function', 'updateCanvasEdge must be exported')
  const first = forward({ note: '仅正向' })
  const second = reverse({ note: '仅反向', type: 'reference' })
  const existing = [first, second, unrelated()]
  const snapshot = structuredClone(existing)

  const updated = canvas.updateCanvasEdge(existing, second.id, { label: '矛盾', note: '共同证据', manual: true })

  assert.deepEqual(updated, [
    { ...first, label: '矛盾', note: '共同证据' },
    { ...second, label: '矛盾', note: '共同证据' },
    unrelated(),
  ])
  assert.deepEqual(existing, snapshot)
})

await test('unchecking bidirectional from either direction removes only the opposite edge', () => {
  assert.equal(typeof canvas.updateCanvasEdge, 'function', 'updateCanvasEdge must be exported')
  for (const selected of [forward(), reverse()]) {
    const opposite = selected.from === 'a' ? reverse() : forward()
    const updated = canvas.updateCanvasEdge([selected, opposite, unrelated()], selected.id, {
      bidirectional: false, manual: true,
    })
    assert.deepEqual(updated, [{ ...selected, bidirectional: false }, unrelated()])
  }
})

await test('enabling a one-way relation merges an existing opposite edge instead of duplicating it', () => {
  assert.equal(typeof canvas.updateCanvasEdge, 'function', 'updateCanvasEdge must be exported')
  const selected = forward({ bidirectional: false, note: '正向证据' })
  const opposite = reverse({ bidirectional: false, note: '反向证据' })

  const updated = canvas.updateCanvasEdge([selected, opposite], selected.id, {
    bidirectional: true, label: '共识', manual: true,
  })

  assert.deepEqual(updated, [
    { ...selected, bidirectional: true, label: '共识' },
    { ...opposite, bidirectional: true, label: '共识' },
  ])
})

await test('deleting either direction removes the pair only while the selected relation is bidirectional', () => {
  assert.equal(typeof canvas.removeCanvasEdge, 'function', 'removeCanvasEdge must be exported')
  for (const selected of [forward(), reverse()]) {
    const opposite = selected.from === 'a' ? reverse() : forward()
    const existing = [selected, opposite, unrelated()]
    assert.deepEqual(canvas.removeCanvasEdge(existing, selected.id), [unrelated()])
  }

  const oneWay = forward({ bidirectional: false })
  const opposite = reverse({ bidirectional: false })
  assert.deepEqual(canvas.removeCanvasEdge([oneWay, opposite], oneWay.id), [opposite])
  assert.deepEqual(canvas.removeCanvasEdge([oneWay, opposite], opposite.id), [oneWay])
})

await test('mutating an unknown edge ID leaves every edge unchanged', () => {
  assert.equal(typeof canvas.updateCanvasEdge, 'function', 'updateCanvasEdge must be exported')
  assert.equal(typeof canvas.removeCanvasEdge, 'function', 'removeCanvasEdge must be exported')
  const existing = [forward(), reverse(), unrelated()]
  assert.deepEqual(canvas.updateCanvasEdge(existing, 'missing', { bidirectional: false }), existing)
  assert.deepEqual(canvas.removeCanvasEdge(existing, 'missing'), existing)
})

await test('sync preserves each direction annotation and avoids collisions with existing reverse IDs', () => {
  const first = forward({ note: '正向证据' })
  const second = reverse({ id: 'independent_reverse', note: '反向证据' })
  const occupied = { ...unrelated(), id: 'relation_reverse' }

  const synced = canvas.syncBidirectionalEdges([first, second, occupied], [])

  assert.equal(synced.length, 3)
  assert.deepEqual(synced.find((edge) => route(edge) === 'a->b'), first)
  assert.deepEqual(synced.find((edge) => route(edge) === 'b->a'), second)
  assert.deepEqual(synced.find((edge) => edge.id === occupied.id), occupied)
  assert.equal(new Set(synced.map((edge) => edge.id)).size, 3)
})

await test('editing an automatic pair makes both directions manual so sync retains the annotations', () => {
  assert.equal(typeof canvas.updateCanvasEdge, 'function', 'updateCanvasEdge must be exported')
  const automatic = canvas.syncBidirectionalEdges([], notes)
  const updated = canvas.updateCanvasEdge(automatic, 'auto_a_b', { note: '人工核对', manual: true })
  const synced = canvas.syncBidirectionalEdges(updated, notes)

  assert.equal(synced.length, 2)
  assert.ok(synced.every((edge) => edge.manual === true && edge.auto === false && edge.note === '人工核对'))
})

await test('a manual one-way override prevents wikilink sync from recreating the automatic reverse', () => {
  assert.equal(typeof canvas.updateCanvasEdge, 'function', 'updateCanvasEdge must be exported')
  const automatic = canvas.syncBidirectionalEdges([], notes)
  const oneWay = canvas.updateCanvasEdge(automatic, 'auto_a_b_reverse', { bidirectional: false, manual: true })
  const synced = canvas.syncBidirectionalEdges(oneWay, notes)

  assert.equal(synced.length, 1)
  assert.equal(synced[0].from, 'b')
  assert.equal(synced[0].to, 'a')
  assert.equal(synced[0].bidirectional, false)
  assert.equal(synced[0].manual, true)
})

await test('sync does not resurrect a deleted manual relation that has no wikilink', () => {
  assert.equal(typeof canvas.removeCanvasEdge, 'function', 'removeCanvasEdge must be exported')
  const removed = canvas.removeCanvasEdge([forward(), reverse()], 'relation_reverse')
  assert.deepEqual(canvas.syncBidirectionalEdges(removed, notes.map((node) => ({ ...node, body: '' }))), [])
})

await test('deleting an automatic pair allows a legitimate current wikilink to regenerate it', () => {
  assert.equal(typeof canvas.removeCanvasEdge, 'function', 'removeCanvasEdge must be exported')
  const automatic = canvas.syncBidirectionalEdges([], notes)
  const removed = canvas.removeCanvasEdge(automatic, 'auto_a_b')
  const regenerated = canvas.syncBidirectionalEdges(removed, notes)

  assert.equal(regenerated.length, 2)
  assert.deepEqual(regenerated.map(route), ['a->b', 'b->a'])
  assert.ok(regenerated.every((edge) => edge.auto === true && edge.bidirectional === true))
})

await test('removing a stale wikilink drops only its automatic pair', () => {
  const automatic = canvas.syncBidirectionalEdges([], notes)
  const manual = forward({ from: 'b', to: 'c', bidirectional: false })
  const synced = canvas.syncBidirectionalEdges([...automatic, manual], [
    { ...notes[0], body: '已移除链接' }, notes[1], { id: 'c', kind: 'text', title: 'C' },
  ])
  assert.deepEqual(synced, [{ ...manual, manual: true }])
})

await test('sync canonicalizes a legacy pair when only one direction is marked bidirectional', () => {
  const first = forward({ bidirectional: false, note: '正向证据' })
  const second = reverse({ note: '反向证据' })
  const synced = canvas.syncBidirectionalEdges([first, second], [])

  assert.deepEqual(synced, [
    { ...first, bidirectional: true },
    { ...second, bidirectional: true },
  ])
})

await test('frontend persistence normalization repairs a singleton bidirectional relation', () => {
  const restored = canvas.normalizeCanvasDocument({
    nodes: [{ id: 'a', title: '甲' }, { id: 'b', title: '乙' }],
    edges: [forward()],
  })
  assert.equal(restored.edges.length, 2)
  assert.equal(restored.edges[0].id, 'relation')
  assert.equal(restored.edges[1].id, 'relation_reverse')
  assert.deepEqual(restored.edges.map((edge) => [edge.from, edge.to]), [['a', 'b'], ['b', 'a']])
  assert.ok(restored.edges.every((edge) => edge.bidirectional === true))
  assert.equal(restored.edges[1].note, '正向出处')
})

await test('persistence limits keep complete bidirectional pairs at the edge cap', () => {
  const nodes = Array.from({ length: 36 }, (_, index) => ({ id: `n${index}`, title: `节点 ${index}` }))
  const edges = []
  for (let from = 0; from < nodes.length; from += 1) {
    for (let to = from + 1; to < nodes.length; to += 1) {
      edges.push({ id: `pair_${from}_${to}`, from: `n${from}`, to: `n${to}`, bidirectional: true, note: `证据 ${from}-${to}` })
    }
  }
  assert.equal(edges.length, 630)
  for (const normalize of [canvas.normalizeCanvasDocument, serverCanvas.normalizeCanvas]) {
    const restored = normalize({ nodes, edges })
    const routes = new Set(restored.edges.map((edge) => `${edge.from}->${edge.to}`))
    assert.equal(restored.edges.length, 1200)
    assert.ok(restored.edges.every((edge) => edge.bidirectional === true && routes.has(`${edge.to}->${edge.from}`)))
  }
})

await test('server persistence normalization repairs a singleton bidirectional relation', () => {
  const restored = serverCanvas.normalizeCanvas({
    nodes: [{ id: 'a', title: '甲' }, { id: 'b', title: '乙' }],
    edges: [forward()],
  })
  assert.equal(restored.edges.length, 2)
  assert.equal(restored.edges[0].id, 'relation')
  assert.equal(restored.edges[1].id, 'relation_reverse')
  assert.deepEqual(restored.edges.map((edge) => [edge.from, edge.to]), [['a', 'b'], ['b', 'a']])
  assert.ok(restored.edges.every((edge) => edge.bidirectional === true))
  assert.equal(restored.edges[1].note, '正向出处')
})
