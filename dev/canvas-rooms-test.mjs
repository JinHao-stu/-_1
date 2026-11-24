import test from 'node:test'
import assert from 'node:assert/strict'

import * as canvas from '../app/src/lib/canvas-graph.js'
import * as serverCanvas from '../functions/canvas.mjs'
import { normalizeCanvas as normalizeRuntimeCanvas } from '../app/src/lib/runtime-data.js'

const normalizers = [
  ['frontend persistence', canvas.normalizeCanvasDocument],
  ['server persistence', serverCanvas.normalizeCanvas],
  ['runtime/cloud boundary', normalizeRuntimeCanvas],
]
const legacy = () => ({
  version: 1,
  nodes: [{ id: 'a', kind: 'note', title: '甲', body: '原文', x: 10, y: 20 }],
  edges: [],
  view: { x: 30, y: 40, zoom: 1.2 },
})
const room = (patch = {}) => ({
  id: 'room_lab', name: '实验室', view: { x: 120, y: 240, zoom: 0.8 }, createdAt: '2026-01-01T00:00:00.000Z', ...patch,
})
const portalNode = (patch = {}) => ({
  id: 'portal_out', kind: 'portal', title: '去实验室', body: '显式导航，不推断空间记忆。',
  roomId: 'room_lab', targetRoomId: 'room_field', portalPairId: 'portal_pair_1', portal: true,
  x: 0, y: 0, w: 224, ...patch,
})

for (const [label, normalize] of normalizers) {
  await test(`${label}: old canvases remain an ungrouped overview with their original view`, () => {
    const restored = normalize(legacy())
    assert.equal(restored.version, 2)
    assert.deepEqual(restored.rooms, [])
    assert.equal(restored.activeRoomId, null)
    assert.equal(restored.nodes[0].roomId, null)
    assert.deepEqual(restored.view, { x: 30, y: 40, zoom: 1.2 })
    assert.equal(restored.nodes[0].body, '原文')
    assert.deepEqual(normalize(restored), restored, 'normalization must be idempotent')
  })

  await test(`${label}: named rooms and their independent views survive a save/load round trip`, () => {
    const restored = normalize({
      ...legacy(),
      rooms: [room(), room({ id: 'room_field', name: '田野', view: { x: -200, y: 80, zoom: 1.4 } })],
      activeRoomId: 'room_field',
    })
    assert.deepEqual(restored.rooms.map(({ id, name, view }) => ({ id, name, view })), [
      { id: 'room_lab', name: '实验室', view: { x: 120, y: 240, zoom: 0.8 } },
      { id: 'room_field', name: '田野', view: { x: -200, y: 80, zoom: 1.4 } },
    ])
    assert.equal(restored.activeRoomId, 'room_field')
    assert.deepEqual(restored.view, { x: -200, y: 80, zoom: 1.4 })
  })

  await test(`${label}: rooms, overview, active view, and reciprocal portals survive a full save/load round trip`, () => {
    const saved = {
      version: 2,
      rooms: [
        room(),
        room({ id: 'room_field', name: '田野', view: { x: -200, y: 80, zoom: 1.4 } }),
      ],
      activeRoomId: 'room_field',
      overviewView: { x: 910, y: 620, zoom: 1.6 },
      view: { x: -200, y: 80, zoom: 1.4 },
      nodes: [
        {
          id: 'note_lab', kind: 'note', title: '实验记录', body: '保留正文', path: '实验室/记录.md', cardId: '',
          x: 10, y: 20, w: 224, tone: 'cool', createdAt: '2026-01-01T00:00:00.000Z', links: [], roomId: 'room_lab',
        },
        portalNode(),
        portalNode({ id: 'portal_back', title: '返回实验室', roomId: 'room_field', targetRoomId: 'room_lab' }),
      ],
      edges: [{
        id: 'portal_edge', from: 'portal_out', to: 'portal_back', label: '传送门', type: 'portal',
        note: '显式导航', manual: true, auto: false, bidirectional: true, portal: true,
      }],
    }
    const restored = normalize(JSON.parse(JSON.stringify(saved)))
    assert.equal(restored.version, 2)
    assert.deepEqual(restored.rooms, saved.rooms)
    assert.equal(restored.activeRoomId, 'room_field')
    assert.deepEqual(restored.overviewView, { x: 910, y: 620, zoom: 1.6 })
    assert.deepEqual(restored.view, { x: -200, y: 80, zoom: 1.4 })
    assert.deepEqual(restored.nodes.filter((node) => node.kind === 'portal').map((node) => ({
      id: node.id, roomId: node.roomId, targetRoomId: node.targetRoomId, portalPairId: node.portalPairId, portal: node.portal,
    })), [
      { id: 'portal_out', roomId: 'room_lab', targetRoomId: 'room_field', portalPairId: 'portal_pair_1', portal: true },
      { id: 'portal_back', roomId: 'room_field', targetRoomId: 'room_lab', portalPairId: 'portal_pair_1', portal: true },
    ])
    assert.deepEqual(restored.edges.map((edge) => [edge.id, edge.from, edge.to, edge.type, edge.portal]), [
      ['portal_edge', 'portal_out', 'portal_back', 'portal', true],
      ['portal_edge_reverse', 'portal_back', 'portal_out', 'portal', true],
    ])
    assert.deepEqual(normalize(JSON.parse(JSON.stringify(restored))), restored, 'a second cloud round trip must be lossless')
  })

  await test(`${label}: invalid or duplicate room IDs and dangling active-room references are discarded safely`, () => {
    const restored = normalize({
      ...legacy(),
      rooms: [room(), room(), room({ id: 'bad id', name: '无效' }), room({ id: 'room_blank', name: '   ' })],
      activeRoomId: 'missing',
      nodes: [{ ...legacy().nodes[0], roomId: 'missing' }],
    })
    assert.deepEqual(restored.rooms.map((item) => item.id), ['room_lab'])
    assert.equal(restored.activeRoomId, null)
    assert.equal(restored.nodes[0].roomId, null)
    assert.equal(restored.nodes.length, 1, 'repairing membership must not delete user content')
  })

  await test(`${label}: a broken portal target degrades to a normal node instead of losing its text`, () => {
    const restored = normalize({
      ...legacy(),
      rooms: [room()],
      nodes: [portalNode({ targetRoomId: 'missing' })],
    })
    assert.equal(restored.nodes.length, 1)
    assert.equal(restored.nodes[0].kind, 'text')
    assert.equal(restored.nodes[0].portal, false)
    assert.equal(restored.nodes[0].body, portalNode().body)
  })

  await test(`${label}: incomplete or non-reciprocal portal pairs degrade both endpoints without deleting content`, () => {
    const pair = normalize({
      ...legacy(),
      rooms: [room(), room({ id: 'room_field', name: '田野' })],
      nodes: [
        portalNode(),
        portalNode({ id: 'portal_back', roomId: 'room_lab', targetRoomId: 'room_lab' }),
      ],
    })
    assert.equal(pair.nodes.length, 2)
    assert.ok(pair.nodes.every((node) => node.kind === 'text' && node.portal === false))
    assert.equal(pair.nodes[0].body, portalNode().body)

    const orphan = normalize({ ...legacy(), rooms: [room(), room({ id: 'room_field', name: '田野' })], nodes: [portalNode()] })
    assert.equal(orphan.nodes[0].kind, 'text')
    assert.equal(orphan.nodes[0].title, '去实验室')
  })

  await test(`${label}: portal relations remain complete when ordinary edges fill the 1200-edge budget`, () => {
    const nodes = Array.from({ length: 50 }, (_, index) => ({ id: `n${index}`, title: `节点 ${index}` }))
    const edges = []
    for (let from = 0; from < nodes.length; from += 1) {
      for (let to = from + 1; to < nodes.length; to += 1) {
        edges.push({ id: `e_${from}_${to}`, from: `n${from}`, to: `n${to}`, bidirectional: false })
      }
    }
    const restored = normalize({
      nodes: [...nodes, portalNode(), portalNode({ id: 'portal_back', title: '返回实验室', roomId: 'room_field', targetRoomId: 'room_lab' })],
      rooms: [room(), room({ id: 'room_field', name: '田野' })],
      edges: [...edges, {
        id: 'portal_edge', from: 'portal_out', to: 'portal_back', label: '传送门', type: 'portal',
        portal: true, manual: true, auto: false, bidirectional: true,
      }],
    })
    const portalEdges = restored.edges.filter((edge) => edge.type === 'portal')
    assert.equal(portalEdges.length, 2)
    assert.deepEqual(portalEdges.map((edge) => [edge.from, edge.to]), [
      ['portal_out', 'portal_back'], ['portal_back', 'portal_out'],
    ])
    assert.ok(portalEdges.every((edge) => edge.bidirectional && edge.portal))
    assert.ok(restored.edges.length <= 1200)
  })
}

await test('room creation validates names and IDs and enforces a bounded room count', () => {
  assert.equal(typeof canvas.createCanvasRoom, 'function')
  let sequence = 0
  const createId = () => `room_${++sequence}`
  let result = canvas.createCanvasRoom(legacy(), { name: '   ', createId })
  assert.equal(result.doc.nodes.length, 1)
  assert.equal(result.doc.rooms.length, 0)
  assert.ok(result.error)

  result = canvas.createCanvasRoom(legacy(), { name: '实验室', id: 'bad id', createId })
  assert.equal(result.doc.rooms.length, 0)
  assert.ok(result.error)

  result = canvas.createCanvasRoom(legacy(), { name: '实验室', createId })
  assert.equal(result.error, null)
  assert.equal(result.doc.rooms[0].name, '实验室')
  assert.equal(result.doc.rooms[0].id, 'room_1')
  assert.equal(result.doc.activeRoomId, 'room_1')
  assert.equal(legacy().nodes.length, 1)

  const duplicate = canvas.createCanvasRoom(result.doc, { name: '实验室', createId })
  assert.equal(duplicate.doc.rooms.length, 1)
  assert.ok(duplicate.error)

  let crowded = legacy()
  for (let index = 0; index < 40; index += 1) crowded = canvas.createCanvasRoom(crowded, { name: `房间 ${index}`, createId }).doc
  const overflow = canvas.createCanvasRoom(crowded, { name: '超额', createId })
  assert.equal(overflow.doc.rooms.length, 40)
  assert.ok(overflow.error)
})

await test('overview pan and zoom persist when leaving and returning from a room', () => {
  assert.equal(typeof canvas.openCanvasRoom, 'function')
  let doc = canvas.createCanvasRoom(legacy(), { name: '实验室', id: 'room_lab', createId: () => 'unused' }).doc
  doc = canvas.openCanvasRoom(doc, null).doc
  doc.view = { x: 90, y: 100, zoom: 1.6 }
  doc = canvas.normalizeCanvasDocument(doc)
  assert.deepEqual(doc.overviewView, { x: 90, y: 100, zoom: 1.6 })
  doc = canvas.openCanvasRoom(doc, 'room_lab').doc
  doc = canvas.openCanvasRoom(doc, null).doc
  assert.deepEqual(doc.view, { x: 90, y: 100, zoom: 1.6 })
})

await test('room membership is bounded and moving a node never deletes it or another room', () => {
  assert.equal(typeof canvas.assignCanvasNodeRoom, 'function')
  let doc = canvas.createCanvasRoom(legacy(), { name: '实验室', id: 'room_lab', createId: () => 'unused' }).doc
  doc = canvas.createCanvasRoom(doc, { name: '田野', id: 'room_field', createId: () => 'unused' }).doc
  const moved = canvas.assignCanvasNodeRoom(doc, 'a', 'room_field')
  assert.equal(moved.error, null)
  assert.equal(moved.doc.nodes[0].roomId, 'room_field')
  assert.equal(moved.doc.rooms.length, 2)
  assert.equal(moved.doc.nodes.length, 1)

  const invalid = canvas.assignCanvasNodeRoom(moved.doc, 'a', 'missing')
  assert.equal(invalid.doc.nodes[0].roomId, 'room_field')
  assert.ok(invalid.error)

  doc = {
    ...doc,
    nodes: [
      { id: 'n0', kind: 'text', title: '待移动', roomId: 'room_field' },
      ...Array.from({ length: 120 }, (_, index) => ({ id: `n${index + 1}`, kind: 'text', title: `节点 ${index + 1}`, roomId: 'room_lab' })),
    ],
  }
  const overflow = canvas.assignCanvasNodeRoom(doc, 'n0', 'room_lab')
  assert.equal(overflow.doc.nodes.find((node) => node.id === 'n0').roomId, 'room_field')
  assert.ok(overflow.error)
})

await test('portal navigation switches rooms, restores each saved view, and preserves the source membership', () => {
  assert.equal(typeof canvas.createCanvasPortal, 'function')
  assert.equal(typeof canvas.navigateCanvasPortal, 'function')
  assert.equal(typeof canvas.canvasRoomNodes, 'function')
  let sequence = 0
  const createId = () => `generated_${++sequence}`
  let doc = legacy()
  doc = canvas.createCanvasRoom(doc, { name: '实验室', id: 'room_lab', createId }).doc
  doc = canvas.createCanvasRoom(doc, { name: '田野', id: 'room_field', createId }).doc
  doc = canvas.openCanvasRoom(doc, 'room_lab').doc
  doc.view = { x: 111, y: 222, zoom: 0.7 }

  const created = canvas.createCanvasPortal(doc, { targetRoomId: 'room_field', label: '去田野', x: 50, y: 60, createId })
  assert.equal(created.error, null)
  doc = created.doc
  const source = doc.nodes.find((node) => node.kind === 'portal' && node.roomId === 'room_lab')
  const destination = doc.nodes.find((node) => node.kind === 'portal' && node.roomId === 'room_field')
  assert.ok(source && destination)
  assert.equal(source.targetRoomId, 'room_field')
  assert.equal(destination.targetRoomId, 'room_lab')
  assert.equal(source.portalPairId, destination.portalPairId)
  assert.equal(doc.edges.filter((edge) => edge.type === 'portal').length, 2)
  assert.equal(doc.nodes.find((node) => node.id === 'a').roomId, null)
  assert.equal(doc.rooms.find((item) => item.id === 'room_lab').view.x, 111)

  doc.view = { x: 222, y: 333, zoom: 0.9 }
  const entered = canvas.navigateCanvasPortal(doc, source.id)
  assert.equal(entered.error, null)
  assert.equal(entered.doc.activeRoomId, 'room_field')
  assert.deepEqual(entered.doc.view, { x: 0, y: 0, zoom: 1 })
  assert.deepEqual(canvas.canvasRoomNodes(entered.doc).map((node) => node.id), [destination.id])
  assert.equal(entered.doc.nodes.find((node) => node.id === source.id).roomId, 'room_lab')

  entered.doc.rooms = entered.doc.rooms.map((item) => item.id === 'room_field' ? { ...item, view: { x: 333, y: 444, zoom: 1.3 } } : item)
  const returned = canvas.navigateCanvasPortal(entered.doc, destination.id)
  assert.equal(returned.doc.activeRoomId, 'room_lab')
  assert.deepEqual(returned.doc.view, { x: 222, y: 333, zoom: 0.9 })
  assert.deepEqual(canvas.canvasRoomNodes(returned.doc).map((node) => node.id), [source.id])
})

await test('portal creation rejects self/dangling targets and removing either endpoint removes only the explicit pair', () => {
  assert.equal(typeof canvas.removeCanvasNode, 'function')
  const createId = (() => { let index = 0; return () => `id_${++index}` })()
  let doc = canvas.createCanvasRoom(legacy(), { name: '实验室', id: 'room_lab', createId }).doc
  doc = canvas.createCanvasRoom(doc, { name: '田野', id: 'room_field', createId }).doc
  doc = canvas.openCanvasRoom(doc, 'room_lab').doc
  const invalid = canvas.createCanvasPortal(doc, { targetRoomId: 'room_lab', createId })
  assert.equal(invalid.doc.nodes.length, 1)
  assert.ok(invalid.error)
  const missing = canvas.createCanvasPortal(doc, { targetRoomId: 'missing', createId })
  assert.equal(missing.doc.nodes.length, 1)
  assert.ok(missing.error)

  const created = canvas.createCanvasPortal(doc, { targetRoomId: 'room_field', createId })
  const source = created.doc.nodes.find((node) => node.roomId === 'room_lab' && node.kind === 'portal')
  const removed = canvas.removeCanvasNode(created.doc, source.id)
  assert.equal(removed.error, null)
  assert.equal(removed.doc.nodes.length, 1)
  assert.equal(removed.doc.nodes[0].id, 'a')
  assert.equal(removed.doc.edges.length, 0)
  assert.equal(removed.doc.rooms.length, 2)
  assert.equal(removed.doc.activeRoomId, 'room_lab')
})

await test('portal creation avoids collisions with an existing portal pair ID', () => {
  let sequence = 0
  const createId = () => `generated_${++sequence}`
  let doc = canvas.createCanvasRoom(legacy(), { name: '实验室', id: 'room_lab', createId }).doc
  doc = canvas.createCanvasRoom(doc, { name: '田野', id: 'room_field', createId }).doc
  doc = canvas.openCanvasRoom(doc, 'room_lab').doc
  doc = canvas.createCanvasPortal(doc, { targetRoomId: 'room_field', createId }).doc
  doc = {
    ...doc,
    nodes: doc.nodes.map((node) => node.kind === 'portal' ? { ...node, portalPairId: 'collision_pair' } : node),
  }
  const created = canvas.createCanvasPortal(doc, { targetRoomId: 'room_field', label: '第二次进入', createId: () => 'collision' })
  assert.equal(created.error, null)
  const source = created.doc.nodes.find((node) => node.title === '第二次进入')
  const destination = created.doc.nodes.find((node) => node.roomId === 'room_field' && node.kind === 'portal' && node.portalPairId === source.portalPairId)
  assert.ok(source && destination)
  assert.equal(source.kind, 'portal')
  assert.equal(destination.kind, 'portal')
  assert.equal(source.portalPairId, destination.portalPairId)
  assert.notEqual(source.portalPairId, 'collision_pair')
})

await test('portals stay separate from lexical suggestions and automatic note relations', () => {
  let sequence = 0
  const createId = () => `generated_${++sequence}`
  let doc = canvas.createCanvasRoom(legacy(), { name: '实验室', id: 'room_lab', createId }).doc
  doc = canvas.createCanvasRoom(doc, { name: '田野', id: 'room_field', createId }).doc
  doc = canvas.openCanvasRoom(doc, 'room_lab').doc
  doc = canvas.createCanvasPortal(doc, { targetRoomId: 'room_field', label: '去田野', createId }).doc
  const source = doc.nodes.find((node) => node.kind === 'portal' && node.roomId === 'room_lab')
  const body = '实验室观察 [[去田野]]。'
  doc = { ...doc, nodes: [...doc.nodes, { id: 'observation', kind: 'text', title: '观察记录', body, roomId: 'room_lab' }] }

  assert.ok(canvas.proposeCanvasConnections(doc.nodes, doc.edges).every((proposal) => proposal.from !== source.id && proposal.to !== source.id))
  const automatic = canvas.syncBidirectionalEdges(doc.edges, doc.nodes)
  assert.ok(automatic.filter((edge) => edge.type !== 'portal').every((edge) => edge.from !== source.id && edge.to !== source.id))

  const approved = canvas.approveCanvasProposals(doc.nodes, doc.edges, [{
    id: 'stale_portal_suggestion', from: 'observation', to: source.id, kind: 'wikilink',
    confidence: 0.99, reason: '过期建议', sharedTerms: [],
    provenance: [{ nodeId: 'observation', nodeTitle: '观察记录', source: '画布节点：observation', field: 'wikilink', term: '去田野', start: 0, end: body.length, snippet: body }],
  }])
  assert.deepEqual(approved.approved, [])
  assert.deepEqual(approved.skipped, ['stale_portal_suggestion'])
  assert.equal(approved.edges, doc.edges)
})
