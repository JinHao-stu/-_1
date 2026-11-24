import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildMindTree, collapseMindTree, importMindmapFromMarkdown, layoutMindMap,
  mindmapToMarkdown, mindmapToOpml, mindmapToSvg,
} from '../app/src/lib/mindmap.js'

const nodes = [
  { id: 'root', title: '中心主题', body: '' },
  { id: 'a', title: '分支 A', body: '甲' },
  { id: 'b', title: '分支 B', body: '乙' },
  { id: 'a1', title: '子节点 A1', body: '' },
]
const edges = [
  { id: 'e1', from: 'root', to: 'a', type: 'related' },
  { id: 'e2', from: 'a', to: 'a1', type: 'prerequisite' },
  { id: 'e3', from: 'root', to: 'b', type: 'related' },
]

test('mind map builds a deterministic spanning tree and preserves cross links', () => {
  const tree = buildMindTree(nodes, edges, 'root')
  assert.equal(tree.root.id, 'root')
  assert.deepEqual(tree.root.children.map((node) => node.id), ['a', 'b'])
  assert.deepEqual(tree.root.children[0].children.map((node) => node.id), ['a1'])
  assert.deepEqual(tree.crossLinks, [])
})

test('mind map collapse hides descendants and layout keeps branches separated', () => {
  const tree = collapseMindTree(buildMindTree(nodes, edges, 'root'), new Set(['a']))
  const layout = layoutMindMap(tree, { mode: 'radial', width: 1200, height: 800 })
  const positions = Object.fromEntries(layout.nodes.map((node) => [node.id, node]))
  assert.equal(positions.a1.visible, false)
  assert.ok(Math.hypot(positions.a.x - positions.b.x, positions.a.y - positions.b.y) > 80)
  assert.ok(layout.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)))
})

test('Markdown headings import into a bounded mind map hierarchy', () => {
  const imported = importMindmapFromMarkdown([
    '# 机器学习',
    '## 监督学习',
    '### 分类',
    '## 无监督学习',
    '### 聚类',
    '正文不应成为节点',
  ].join('\n'), { maxNodes: 50 })
  assert.deepEqual(imported.nodes.map((node) => node.title), ['机器学习', '监督学习', '分类', '无监督学习', '聚类'])
  assert.equal(imported.edges.length, 4)
})

test('mind map exports preserve hierarchy and escape user text', () => {
  const tree = buildMindTree([{ id: 'root', title: '<root>', body: '' }, { id: 'child', title: 'A & B', body: '' }], [{ id: 'e', from: 'root', to: 'child' }], 'root')
  assert.equal(mindmapToMarkdown(tree), '# <root>\n\n## A & B\n')
  assert.match(mindmapToOpml(tree), /<outline text="&lt;root&gt;"/)
  assert.match(mindmapToOpml(tree), /<outline text="A &amp; B"/)
  const svg = mindmapToSvg(layoutMindMap(tree, { mode: 'radial', width: 800, height: 600 }))
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  assert.match(svg, /&lt;root&gt;/)
})
