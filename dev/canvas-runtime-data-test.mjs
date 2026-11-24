import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeCanvas, normalizeOfflineState } from '../app/src/lib/runtime-data.js'

const emptyCanvas = () => ({
  version: 2,
  nodes: [],
  edges: [],
  rooms: [],
  activeRoomId: null,
  overviewView: { x: 0, y: 0, zoom: 1 },
  view: { x: 0, y: 0, zoom: 1 },
})

test('runtime canvas normalization emits the complete shared version-2 schema for legacy and malformed input', () => {
  assert.deepEqual(normalizeCanvas(null), emptyCanvas())
  const legacy = normalizeCanvas({
    version: 1,
    nodes: [null, { id: 'n1', title: '节点', content: '旧正文', x: 'bad', y: 12 }],
    edges: 'bad',
    view: { x: 30, y: 40, zoom: 1.2 },
  })
  assert.equal(legacy.version, 2)
  assert.deepEqual(legacy.rooms, [])
  assert.equal(legacy.activeRoomId, null)
  assert.deepEqual(legacy.overviewView, { x: 30, y: 40, zoom: 1.2 })
  assert.deepEqual(legacy.view, { x: 30, y: 40, zoom: 1.2 })
  assert.equal(legacy.nodes.length, 1)
  assert.equal(legacy.nodes[0].body, '旧正文')
  assert.equal(legacy.nodes[0].roomId, null)
  assert.deepEqual(normalizeCanvas(legacy), legacy)
})

test('runtime canvas normalization bounds collections and retains only safe version-2 fields', () => {
  const longNodeId = 'x'.repeat(100)
  const rooms = Array.from({ length: 45 }, (_, index) => ({
    id: `room_${index}`, name: `房间 ${index}`, view: { x: index, y: -index, zoom: 2 }, createdAt: 'created', unsafe: { value: true },
  }))
  const nodes = Array.from({ length: 605 }, (_, index) => ({
    id: `n${index}`, kind: 'text', title: `节点 ${index}`, body: '正文', x: index, y: -index, w: 224, tone: 'cool',
    createdAt: '2026-01-01T00:00:00.000Z', roomId: null, unsafe: { value: true },
  }))
  nodes[0] = {
    ...nodes[0],
    id: longNodeId,
    title: '标'.repeat(200),
    body: '文'.repeat(300001),
    path: 'p'.repeat(500),
    cardId: 'c'.repeat(150),
    x: 99999,
    y: -99999,
    w: 999,
    createdAt: 't'.repeat(100),
    links: Array.from({ length: 505 }, (_, index) => ({
      id: `link_${index}`, target: '目标'.repeat(200), resolvedPath: '路径'.repeat(200), unsafe: true,
    })),
  }
  const restored = normalizeCanvas({
    rooms,
    nodes,
    edges: Array.from({ length: 1300 }, (_, index) => ({
      id: `e${index}`, from: longNodeId, to: 'n1', label: '关系', type: 'related', note: '注解', unsafe: true,
    })),
    activeRoomId: 'room_44',
    overviewView: { x: 99999, y: -99999, zoom: 99 },
    view: { x: -99999, y: 99999, zoom: 0 },
    unsafe: { value: true },
  })

  assert.equal(restored.version, 2)
  assert.equal(restored.rooms.length, 40)
  assert.equal(restored.nodes.length, 600)
  assert.ok(restored.edges.length <= 1200)
  assert.equal(restored.activeRoomId, null, 'a room beyond the bounded collection cannot be active')
  assert.deepEqual(restored.overviewView, { x: 20000, y: -20000, zoom: 2.5 })
  assert.deepEqual(restored.view, { x: -20000, y: 20000, zoom: 0.25 })
  assert.ok(!('unsafe' in restored))

  const node = restored.nodes[0]
  assert.equal(node.id.length, 64)
  assert.equal(node.title.length, 160)
  assert.equal(node.body.length, 300000)
  assert.equal(node.path.length, 400)
  assert.equal(node.cardId.length, 120)
  assert.equal(node.createdAt.length, 40)
  assert.equal(node.x, 8000)
  assert.equal(node.y, -8000)
  assert.equal(node.w, 380)
  assert.equal(node.links.length, 500)
  assert.equal(node.links[0].target.length, 400)
  assert.equal(node.links[0].resolvedPath.length, 400)
  assert.ok(!('unsafe' in node))
  assert.ok(!('unsafe' in node.links[0]))
  assert.ok(restored.rooms.every((room) => !('unsafe' in room)))
  assert.ok(restored.edges.every((edge) => !('unsafe' in edge)))
})

test('new offline workspaces use a complete version-2 canvas while supplied legacy defaults remain backward compatible', () => {
  assert.deepEqual(normalizeOfflineState(null).canvas, emptyCanvas())
  const supplied = { version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } }
  assert.equal(normalizeOfflineState(null, { canvas: supplied }).canvas, supplied)
  const restored = normalizeOfflineState({ canvas: { rooms: [{ id: 'room_lab', name: '实验室' }], activeRoomId: 'room_lab' } })
  assert.equal(restored.canvas.version, 2)
  assert.equal(restored.canvas.activeRoomId, 'room_lab')
  assert.deepEqual(restored.canvas.rooms[0].view, { x: 0, y: 0, zoom: 1 })
})
