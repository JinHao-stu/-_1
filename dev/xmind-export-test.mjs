import assert from 'node:assert/strict'
import test from 'node:test'
import { mindmapToXmind, parseXmindFile } from '../app/src/lib/xmind.js'

const tree = {
  root: {
    id: 'root', title: '我的知识库',
    children: [
      { id: 'a', title: '统计推断', body: '假设检验与 p 值', children: [{ id: 'a1', title: 'p 值' }] },
      { id: 'b', title: '学习方法', children: [{ id: 'b1', title: '费曼技巧' }] },
    ],
  },
}

test('mindmapToXmind produces a readable XMind zip', async () => {
  const bytes = mindmapToXmind(tree)
  assert.ok(bytes instanceof Uint8Array)
  // ZIP local header signature
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04])
  const file = { size: bytes.byteLength, arrayBuffer: async () => bytes.buffer }
  const graph = await parseXmindFile(file)
  const titles = graph.nodes.map((node) => node.title)
  assert.ok(titles.includes('我的知识库'))
  assert.ok(titles.includes('统计推断'))
  assert.ok(titles.includes('p 值'))
  assert.ok(titles.includes('费曼技巧'))
  assert.equal(graph.edges.length, graph.nodes.length - 1)
})

test('empty tree is rejected', () => {
  assert.throws(() => mindmapToXmind({ root: null }))
})