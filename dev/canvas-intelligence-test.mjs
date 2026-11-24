import test from 'node:test'
import assert from 'node:assert/strict'

import * as canvas from '../app/src/lib/canvas-graph.js'

const { approveCanvasProposals, normalizeCanvasDocument, proposeCanvasConnections } = canvas

const node = (id, title, body, extra = {}) => ({ id, title, body, kind: 'text', ...extra })
const route = (edge) => `${edge.from}->${edge.to}`
const sharedNodes = () => [
  node('a', '能量笔记', 'Photosynthesis converts light energy into chemical energy inside chloroplasts.'),
  node('b', '叶绿体笔记', 'The photosynthesis pathway depends on chlorophyll and light.'),
]

test('unrelated, empty, title-only, and generic/stopword-only bodies produce no proposals', () => {
  assert.equal(typeof proposeCanvasConnections, 'function', 'proposeCanvasConnections must be exported')
  const candidates = [
    node('a', '相同标题', '火山岩形成与玄武岩矿物结晶。'),
    node('b', '相同标题', '诗歌意象与韵律节奏。'),
  ]
  assert.deepEqual(proposeCanvasConnections(candidates, []), [])

  const generic = [
    node('a', '一般说明', '这是一些关于学习和研究的一般内容，我们需要使用方法来分析问题。'),
    node('b', '另一说明', '关于学习研究的一般内容，我们可以使用方法来分析问题。'),
    node('c', 'Generic notes', 'This is a general note about research and learning. We need a method to analyze the problem.'),
    node('d', 'More notes', 'This is another general note about research and learning. We can use a method to analyze the problem.'),
    node('e', '相同标题', '只有标题相同，正文没有共同实义词。'),
    node('f', '相同标题', '这两个正文讨论完全不同的领域。'),
    node('g', '空正文', ''),
    node('h', '也是空正文', ''),
  ]
  assert.deepEqual(proposeCanvasConnections(generic, []), [])
  assert.deepEqual(proposeCanvasConnections(null, null), [])
})

test('shared meaningful body terms yield deterministic scored proposals with real provenance', () => {
  assert.equal(typeof proposeCanvasConnections, 'function', 'proposeCanvasConnections must be exported')
  const nodes = sharedNodes()
  const snapshot = structuredClone(nodes)

  const proposals = proposeCanvasConnections(nodes, [])

  assert.equal(proposals.length, 1)
  const proposal = proposals[0]
  assert.equal(proposal.from, 'a')
  assert.equal(proposal.to, 'b')
  assert.equal(proposal.kind, 'shared-term')
  assert.ok(proposal.sharedTerms.includes('photosynthesis'))
  assert.ok(proposal.confidence > 0 && proposal.confidence <= 1)
  assert.ok(proposal.score > 0 && proposal.score <= 100)
  assert.match(proposal.reason, /photosynthesis/)
  assert.doesNotMatch(proposal.reason, /语义|验证|verified/i)
  assert.equal(proposal.provenance.length, 2)
  assert.deepEqual(proposal.provenance.map((item) => item.nodeId), ['a', 'b'])
  for (const evidence of proposal.provenance) {
    const source = nodes.find((item) => item.id === evidence.nodeId)
    assert.equal(evidence.source, `画布节点：${source.id}`)
    assert.ok(source.body.includes(evidence.snippet), 'snippet must be copied from the actual body')
    assert.equal(source.body.slice(evidence.start, evidence.end), evidence.snippet)
    assert.ok(evidence.snippet.toLowerCase().includes(evidence.term.toLowerCase()))
    assert.equal(evidence.field, 'term')
  }
  assert.deepEqual(proposeCanvasConnections(nodes, []), proposals)
  assert.deepEqual(nodes, snapshot, 'proposal generation must not mutate nodes')
})

test('Chinese shared terms must be meaningful rather than single characters or function words', () => {
  const nodes = [
    node('a', '细胞', '线粒体通过氧化磷酸化产生能量。'),
    node('b', '代谢', '氧化磷酸化与线粒体的能量代谢有关。'),
    node('c', '结构', '线粒体具有双层膜结构。'),
    node('d', '语文', '这句话与线粒体没有关系。'),
  ]
  const proposals = proposeCanvasConnections(nodes, [])
  assert.ok(proposals.some((item) => item.from === 'a' && item.to === 'b'))
  assert.ok(proposals.every((item) => !item.sharedTerms.includes('与')))
  assert.ok(proposals.every((item) => !item.sharedTerms.includes('通过')))
  assert.ok(proposals.every((item) => item.provenance.every((evidence) => (
    nodes.find((source) => source.id === evidence.nodeId).body.includes(evidence.snippet)
  ))))
})

test('an explicit wikilink resolves aliases and paths and cites the source body', () => {
  const nodes = [
    node('a', '入口', '先阅读 [[folder/B#章节|别名]]，再补充反例。', { kind: 'note', path: 'A.md' }),
    node('b', 'B', '', { kind: 'note', path: 'folder/B.md' }),
    node('self', '自指', '这里引用 [[自指]]，不应形成自环。'),
  ]
  const proposals = proposeCanvasConnections(nodes, [])
  assert.equal(proposals.length, 1)
  const proposal = proposals[0]
  assert.equal(route(proposal), 'a->b')
  assert.equal(proposal.kind, 'wikilink')
  assert.match(proposal.reason, /\[\[folder\/B/)
  assert.ok(proposal.confidence >= 0.9)
  assert.equal(proposal.provenance.length, 1)
  assert.equal(proposal.provenance[0].nodeId, 'a')
  assert.equal(proposal.provenance[0].source, 'A.md')
  assert.match(proposal.provenance[0].snippet, /\[\[folder\/B/)
  assert.equal(nodes[0].body.slice(proposal.provenance[0].start, proposal.provenance[0].end), proposal.provenance[0].snippet)
})

test('existing pairs in either direction and self-links are never proposed twice', () => {
  const nodes = sharedNodes()
  for (const existing of [
    [{ id: 'one', from: 'a', to: 'b' }],
    [{ id: 'one', from: 'b', to: 'a' }],
  ]) {
    assert.deepEqual(proposeCanvasConnections(nodes, existing), [])
  }
  const self = [node('a', '自指', 'Photosynthesis also appears in [[自指]].')]
  assert.deepEqual(proposeCanvasConnections(self, []), [])
  assert.deepEqual(proposeCanvasConnections([nodes[0], nodes[0]], []), [])
})

test('proposal results are capped and ties have a stable order', () => {
  const nodes = Array.from({ length: 7 }, (_, index) => node(
    `n${index}`,
    `节点 ${index}`,
    `Photosynthesis requires light in context ${index}.`,
  ))
  const proposals = proposeCanvasConnections(nodes, [], { maxResults: 4 })
  assert.equal(proposals.length, 4)
  assert.deepEqual(proposals.map((item) => `${item.from}->${item.to}`), [
    'n0->n1', 'n0->n2', 'n0->n3', 'n0->n4',
  ])
  assert.equal(new Set(proposals.map((item) => `${item.from}->${item.to}`)).size, 4)
  assert.ok(proposals.every((item) => item.from !== item.to))
})

test('approval creates only selected manual bidirectional edges with reason and provenance', () => {
  assert.equal(typeof approveCanvasProposals, 'function', 'approveCanvasProposals must be exported')
  const nodes = sharedNodes()
  const existing = [{ id: 'keep', from: 'x', to: 'y', label: '保留', manual: true }]
  const proposals = proposeCanvasConnections(nodes, existing)
  const snapshot = structuredClone({ nodes, existing, proposals })

  const result = approveCanvasProposals(nodes, existing, proposals, {
    createId: (() => { let next = 0; return () => `approved_${++next}` })(),
  })

  assert.equal(result.edges.length, 3)
  assert.deepEqual(result.edges[0], existing[0])
  assert.deepEqual(result.approved, [proposals[0].id])
  assert.deepEqual(result.skipped, [])
  const [forward, reverse] = result.edges.slice(1)
  assert.equal(route(forward), 'a->b')
  assert.equal(route(reverse), 'b->a')
  for (const edge of [forward, reverse]) {
    assert.equal(edge.manual, true)
    assert.equal(edge.auto, false)
    assert.equal(edge.bidirectional, true)
    assert.equal(edge.reason, proposals[0].reason)
    assert.deepEqual(edge.provenance, proposals[0].provenance)
    assert.match(edge.note, /photosynthesis/)
    assert.match(edge.note, /证据/)
  }
  assert.deepEqual({ nodes, existing, proposals }, snapshot, 'approval must not mutate its inputs')

  const repeated = approveCanvasProposals(nodes, result.edges, proposals, { createId: () => 'unused' })
  assert.equal(repeated.edges, result.edges, 'an already approved pair must leave edges unchanged')
  assert.deepEqual(repeated.approved, [])
  assert.deepEqual(repeated.skipped, [proposals[0].id])
})

test('rejecting every proposal leaves the canvas unchanged while a subset can be approved', () => {
  assert.equal(typeof approveCanvasProposals, 'function', 'approveCanvasProposals must be exported')
  const nodes = sharedNodes()
  const existing = [{ id: 'keep', from: 'x', to: 'y', manual: true }]
  const proposals = proposeCanvasConnections(nodes, existing)
  const rejected = approveCanvasProposals(nodes, existing, [])
  assert.equal(rejected.edges, existing)
  assert.deepEqual(rejected.approved, [])
  assert.deepEqual(rejected.skipped, [])

  const kept = proposals.slice(0, 1)
  const ignored = proposals.slice(1)
  const accepted = approveCanvasProposals(nodes, existing, kept, { createId: () => 'new_edge' })
  assert.equal(accepted.edges.length, existing.length + 2)
  assert.ok(accepted.edges.every((edge) => !ignored.some((proposal) => route(edge) === route(proposal))))
})

test('approval skips deleted endpoints, duplicate suggestions, ID collisions, and stale evidence', () => {
  assert.equal(typeof approveCanvasProposals, 'function', 'approveCanvasProposals must be exported')
  const nodes = sharedNodes()
  const proposal = proposeCanvasConnections(nodes, [])[0]
  const stale = { ...proposal, provenance: proposal.provenance.map((item) => ({ ...item, snippet: '不在原文中的证据' })) }
  const missing = { ...proposal, id: 'missing-endpoint', from: 'gone', to: 'b' }
  const occupied = { id: 'new_edge', from: 'x', to: 'y', manual: true }
  const existing = [occupied]
  let nextId = 0
  const result = approveCanvasProposals(nodes, existing, [proposal, proposal, stale, missing], {
    createId: () => (++nextId === 1 ? 'new_edge' : `new_edge_${nextId}`),
  })
  assert.equal(result.edges.length, 3)
  assert.deepEqual(result.approved, [proposal.id])
  assert.equal(result.skipped.length, 3)
  assert.equal(new Set(result.edges.map((edge) => edge.id)).size, 3)
  assert.equal(result.edges[1].id, 'new_edge_2', 'a colliding approved ID must be renamed')
  assert.deepEqual(existing, [occupied])
  assert.ok(result.edges.slice(1).every((edge) => edge.provenance.every((item) => (
    nodes.find((source) => source.id === item.nodeId).body.includes(item.snippet)
  ))))
})

test('approval rejects real snippets that do not actually support the proposed relation', () => {
  const nodes = [
    node('a', 'A', 'Photosynthesis converts light energy. See [[C]].'),
    node('b', 'B', 'Chlorophyll absorbs light energy.'),
    node('c', 'C', '另一个目标。'),
  ]
  const snippetFor = (source, term) => {
    const start = source.body.indexOf(term)
    return { nodeId: source.id, nodeTitle: source.title, source: `画布节点：${source.id}`, field: 'term', term, start, end: start + term.length, snippet: source.body.slice(start, start + term.length) }
  }
  const forgedTerms = {
    id: 'forged-terms', from: 'a', to: 'b', kind: 'shared-term', confidence: 0.8, score: 80,
    reason: '声称共享实义词', sharedTerms: ['photosynthesis', 'chlorophyll'],
    provenance: [snippetFor(nodes[0], 'Photosynthesis'), snippetFor(nodes[1], 'Chlorophyll')],
  }
  const linkStart = nodes[0].body.indexOf('[[C]]')
  const forgedLink = {
    id: 'forged-link', from: 'a', to: 'b', kind: 'wikilink', confidence: 0.98, score: 98,
    reason: '声称双链指向 B', sharedTerms: [],
    provenance: [{
      nodeId: 'a', nodeTitle: 'A', source: '画布节点：a', field: 'wikilink', term: 'C',
      start: linkStart, end: linkStart + 5, snippet: '[[C]]',
    }],
  }
  const rejected = approveCanvasProposals(nodes, [], [forgedTerms, forgedLink], { createId: () => 'forged_edge' })
  assert.deepEqual(rejected.edges, [])
  assert.deepEqual(rejected.approved, [])
  assert.deepEqual(rejected.skipped, ['forged-terms', 'forged-link'])

  const genuine = proposeCanvasConnections(nodes, []).find((proposal) => proposal.kind === 'shared-term')
  const accepted = approveCanvasProposals(nodes, [], [genuine], { createId: () => 'genuine_edge' })
  assert.equal(accepted.edges.length, 2)
})

test('approved evidence and manual annotations survive document normalization and note sync', async () => {
  const { normalizeCanvas } = await import('../app/src/lib/runtime-data.js')
  const nodes = sharedNodes()
  const proposals = proposeCanvasConnections(nodes, [])
  const approved = approveCanvasProposals(nodes, [], proposals, { createId: () => 'manual_relation' })
  const normalized = normalizeCanvasDocument({ nodes, edges: approved.edges })
  assert.equal(normalized.edges.length, 2)
  for (const edge of normalized.edges) {
    assert.equal(edge.manual, true)
    assert.equal(edge.auto, false)
    assert.equal(edge.bidirectional, true)
    assert.equal(edge.reason, proposals[0].reason)
    assert.deepEqual(edge.provenance, proposals[0].provenance)
    assert.match(edge.note, /证据/)
    assert.ok(edge.note.includes(edge.reason))
    for (const evidence of edge.provenance) assert.ok(edge.note.includes(evidence.snippet))
  }
  // Runtime/cloud normalization intentionally retains the established edge schema.
  // The complete evidence must therefore also live in the durable note field.
  for (const edge of normalizeCanvas(normalized).edges) {
    assert.equal(edge.manual, true)
    assert.equal(edge.bidirectional, true)
    assert.ok(edge.note.includes(proposals[0].reason))
    for (const evidence of proposals[0].provenance) assert.ok(edge.note.includes(evidence.snippet))
  }
})
