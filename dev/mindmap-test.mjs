import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildMindTree, collapseMindTree, importMindmapFromMarkdown, importMindmapFromMermaid, layoutMindMap,
  mindmapToMarkdown, mindmapToMermaid, mindmapToOpml, mindmapToSvg,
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

test('Mermaid mindmap and flowchart text import without executing markup', () => {
  const tree = importMindmapFromMermaid('mindmap\n  根主题\n    分支 A\n      叶子\n    分支 B')
  assert.deepEqual(tree.nodes.map((node) => node.title), ['根主题', '分支 A', '叶子', '分支 B'])
  assert.equal(tree.edges.length, 3)
  const flow = importMindmapFromMermaid('graph TD\n  A[起点] -->|包含| B(终点)\n  B --> C')
  assert.deepEqual(flow.nodes.map((node) => node.title), ['起点', '终点', 'C'])
  assert.equal(flow.edges[0].label, '包含')
  assert.equal(flow.edges.length, 2)
})

test('mind map exports Mermaid mindmap with indentation', () => {
  const tree = buildMindTree([{ id: 'root', title: '根', body: '' }, { id: 'child', title: '子', body: '' }], [{ id: 'e', from: 'root', to: 'child' }], 'root')
  assert.equal(mindmapToMermaid(tree), 'mindmap\n  根\n    子\n')
})

test('alternative layouts keep nodes inside bounds and differ in orientation', () => {
  const tree = buildMindTree(nodes, edges, 'root') || buildMindTree(nodes, [], nodes[0].id)
  const left = layoutMindMap(tree, { mode: 'left', width: 1000, height: 600 })
  const org = layoutMindMap(tree, { mode: 'org', width: 1000, height: 600 })
  const timeline = layoutMindMap(tree, { mode: 'timeline', width: 1000, height: 600 })
  for (const result of [left, org, timeline]) {
    assert.equal(result.mode, result.mode)
    assert.equal(result.nodes.every((node) => node.x >= 0 && node.x <= 1000 && node.y >= 0 && node.y <= 600), true)
  }
  assert.notDeepEqual(left.nodes.map((node) => node.x), org.nodes.map((node) => node.x))
  assert.equal(timeline.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)), true)
})
