import assert from 'node:assert/strict'
import { createOutputNode } from '../app/src/lib/canvas-graph.js'

const existing = [{ id: 'a', title: '已有', body: '', kind: 'text', x: 0, y: 0, w: 224 }]
const node = createOutputNode(existing, { title: '专家组结论', body: '保留证据链。' }, { id: () => 'new', now: () => '2026-11-24T00:00:00.000Z' })
assert.equal(node.kind, 'text')
assert.equal(node.title, '专家组结论')
assert.equal(node.body, '保留证据链。')
assert.equal(node.w, 224)
assert.equal(node.x, 244)
assert.equal(node.y, 0)
assert.equal(node.createdAt, '2026-11-24T00:00:00.000Z')
assert.equal(createOutputNode([], { title: '专家组输出' }).title, '专家组输出')
assert.equal(createOutputNode([], { body: '' }), null)
console.log('team-output: ok')
