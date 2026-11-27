import assert from 'node:assert/strict'
import test from 'node:test'
import { estimateTokensText } from '../functions/context-budget.mjs'
import {
  extractMemories,
  mergeMemories,
  retrieveContext,
  selectMemories,
  summarizeThread,
  understandQuery,
} from '../functions/context-engine.mjs'

const NOW = new Date('2026-06-01T00:00:00.000Z')
const daysAgo = (days) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString()

const notes = [
  {
    path: '统计/假设检验.md',
    title: '假设检验',
    tags: ['统计', '推断'],
    mtime: daysAgo(2),
    body: '假设检验从原假设与备择假设出发，计算 p 值，再结合显著性水平做判断。核心是控制第一类错误，并理解两类错误与功效之间的关系。',
    links: [],
  },
  {
    path: '统计/p 值.md',
    title: 'p 值',
    tags: ['统计'],
    mtime: daysAgo(30),
    body: 'p 值是最容易解释错的概念：它是在原假设成立时，观察到当前或更极端结果的概率，不是原假设为真的概率。',
    links: [{ target: '假设检验', resolvedPath: '统计/假设检验.md' }],
  },
  {
    path: '统计/效应量.md',
    title: '效应量',
    tags: ['统计'],
    mtime: daysAgo(10),
    body: '效应量描述差异的大小；p 值小不等于效应大，样本量很大时微小差异也会显著。',
    links: [],
  },
  {
    path: '机器学习/线性回归.md',
    title: '线性回归',
    tags: ['机器学习'],
    mtime: daysAgo(1),
    body: '线性回归用最小二乘拟合直线，需要检查残差、共线性与异方差。评估指标包括 R 方与均方误差。',
    links: [],
  },
  {
    path: '生活/番茄炒蛋.md',
    title: '番茄炒蛋',
    tags: ['生活'],
    mtime: daysAgo(3),
    body: '先把鸡蛋炒熟盛出，再炒番茄，最后混合。少放糖，保留番茄的酸味。',
    links: [],
  },
]

test('query understanding extracts intent, terms and entities', () => {
  const q = understandQuery('帮我解释一下「假设检验」和 p 值有什么关系？')
  assert.equal(q.intent, 'explain')
  assert.equal(q.raw.length > 0, true)
  const terms = q.terms.map((item) => item.term)
  assert.ok(terms.includes('假设检验'))
  assert.ok(terms.includes('p'))
  assert.ok(q.entities.includes('假设检验'))
  assert.ok(q.terms.every((item) => item.weight > 0))
})

test('hybrid retrieval ranks relevant notes and drops unrelated ones', () => {
  const { items, manifest } = retrieveContext({
    query: 'p 值到底怎么理解？为什么 p 值小不代表效应大？',
    notes,
    now: NOW,
    budget: { totalTokens: 2000, maxItemTokens: 400, maxItems: 6 },
  })
  assert.ok(items.length >= 1)
  assert.equal(items[0].type, 'note')
  assert.ok(/p 值/.test(items[0].title))
  assert.ok(!items.some((item) => /番茄炒蛋/.test(item.title)))
  assert.ok(items.every((item) => item.why.matchedTerms.length > 0 || item.why.graphDistance > 0))
  assert.equal(manifest.engine, 'context-engine')
  assert.ok(manifest.items.length === items.length)
  assert.ok(manifest.coverage.total > 0)
})

test('graph expansion brings in 1–2 hop wikilink neighbors with an explanation', () => {
  const { items, manifest } = retrieveContext({
    query: '假设检验',
    notes: notes.map((note) => (note.title === 'p 值' ? { ...note, body: '这个概念只讲术语本身。' } : note)),
    now: NOW,
    budget: { totalTokens: 3000, maxItemTokens: 400, maxItems: 8, maxGraphHops: 2 },
  })
  const neighbor = items.find((item) => item.title === 'p 值')
  assert.ok(neighbor, 'linked note should be recalled through the graph')
  assert.equal(neighbor.why.source, 'graph')
  assert.equal(neighbor.why.graphDistance, 1)
  assert.equal(neighbor.why.graphFrom, '假设检验')
  assert.ok(manifest.counts.graph >= 1)
})

test('budget packing never exceeds total or per-item token limits', () => {
  const many = Array.from({ length: 30 }, (_, index) => ({
    path: `机器/模型${index}.md`,
    title: `线性回归 ${index}`,
    tags: ['机器学习'],
    body: `线性回归与最小二乘的讨论，第 ${index} 篇。${'回归 残差 共线性 '.repeat(80)}`,
    mtime: daysAgo(index),
    links: [],
  }))
  const budget = { totalTokens: 220, maxItemTokens: 70, maxItems: 20, minItemTokens: 20 }
  const { items, manifest } = retrieveContext({ query: '线性回归 残差', notes: many, now: NOW, budget })
  assert.ok(items.length > 0)
  const total = items.reduce((sum, item) => sum + item.tokens, 0)
  assert.ok(total <= budget.totalTokens, `total ${total} <= ${budget.totalTokens}`)
  assert.ok(items.every((item) => item.tokens <= budget.maxItemTokens))
  assert.equal(manifest.tokens, total)
  assert.ok(manifest.dropped.length > 0)
})

test('empty data and empty query return stable empty results', () => {
  const empty = retrieveContext({ query: '任何问题', now: NOW })
  assert.deepEqual(empty.items, [])
  assert.equal(empty.manifest.tokens, 0)
  assert.equal(empty.manifest.counts.selected, 0)

  const blank = retrieveContext({ query: '', notes: [], now: NOW })
  assert.deepEqual(blank.items, [])
  assert.equal(blank.query.intent, 'empty')

  const summary = summarizeThread([], {})
  assert.equal(summary.summary, '')
  assert.deepEqual(summary.keptMessages, [])
  assert.equal(summary.tokens, 0)

  assert.deepEqual(extractMemories(null), [])
  assert.equal(mergeMemories([], []).memories.length, 0)
})

test('rolling summary keeps recent turns verbatim and compresses older ones', () => {
  const messages = []
  for (let turn = 1; turn <= 6; turn += 1) {
    messages.push({ role: 'user', content: `第 ${turn} 轮问题：什么是概念 ${turn}？` })
    messages.push({
      role: 'assistant',
      content: `结论：概念 ${turn} 的核心是第 ${turn} 条性质。\n${turn === 2 ? '这个点还没确认，需要下一步用例题验证。' : '补充说明。'}`,
    })
  }
  const result = summarizeThread(messages, { maxTurns: 2, budget: 300 })
  assert.equal(result.keptMessages.length, 4)
  assert.equal(result.keptMessages[0].content, '第 5 轮问题：什么是概念 5？')
  assert.ok(result.summary.includes('第 1 轮问题'))
  assert.ok(result.summary.includes('结论'))
  assert.ok(estimateTokensText(result.summary) <= 300)
  assert.equal(result.manifest.keptTurns, 2)
  assert.ok(result.manifest.summarizedTurns >= 1)
})

test('memory extraction returns evidence-backed candidates without writing', () => {
  const turn = {
    user: '我是统计学专业的学生。我喜欢先看具体例子，再看公式。',
    assistant: '结论：p 值不是原假设为真的概率，而是原假设成立时观察到当前或更极端结果的概率。',
    outcome: { correct: false, conceptName: 'p 值', kTag: 'K3' },
  }
  const candidates = extractMemories(turn, { now: NOW, max: 5 })
  assert.ok(candidates.length >= 2)
  assert.ok(candidates.every((memory) => memory.candidate === true))
  assert.ok(candidates.every((memory) => memory.evidence.length > 0))
  assert.ok(candidates.every((memory) => memory.confidence > 0 && memory.confidence <= 1))
  assert.ok(candidates.every((memory) => memory.expiresAt))
  assert.ok(candidates.some((memory) => memory.kind === 'Fact'))
  assert.ok(candidates.some((memory) => memory.kind === 'Pattern'))
  assert.ok(candidates.some((memory) => memory.kind === 'Lesson'))

  const modelCandidates = extractMemories({ user: '', assistant: '' }, {
    now: NOW,
    modelMemories: [{ kind: 'Lesson', text: '先写原假设再算 p 值', confidence: 0.7, evidence: '模型建议' }],
  })
  assert.equal(modelCandidates.length, 1)
  assert.equal(modelCandidates[0].kind, 'Lesson')
})

test('memory merge dedupes, decays by half-life and drops expired entries', () => {
  const old = {
    id: 'm_old',
    kind: 'Fact',
    text: '用户是统计学专业的学生',
    confidence: 0.9,
    createdAt: daysAgo(120),
    lastConfirmedAt: daysAgo(120),
    decayedAt: daysAgo(120),
  }
  const expired = {
    id: 'm_expired',
    kind: 'Lesson',
    text: '这条结论已经过期',
    confidence: 0.9,
    createdAt: daysAgo(10),
    expiresAt: daysAgo(1),
  }
  const duplicate = {
    kind: 'Fact',
    text: '用户是统计学专业的学生！',
    confidence: 0.95,
    createdAt: NOW.toISOString(),
    lastConfirmedAt: NOW.toISOString(),
    decayedAt: NOW.toISOString(),
  }
  const fresh = {
    kind: 'Pattern',
    text: '用户喜欢先看例子再看公式',
    confidence: 0.8,
    createdAt: NOW.toISOString(),
  }
  const result = mergeMemories([old, expired], [duplicate, fresh], { now: NOW, halfLifeDays: 60 })
  assert.equal(result.merged, 1)
  assert.equal(result.expired, 1)
  assert.equal(result.memories.length, 2)
  const merged = result.memories.find((memory) => memory.text.includes('统计学专业'))
  assert.ok(merged)
  assert.ok(merged.confidence >= 0.9)
  assert.ok(result.memories.some((memory) => memory.text.includes('先看例子')))

  const decayed = mergeMemories([{ ...old, id: 'm_decay' }], [], { now: NOW, halfLifeDays: 60 })
  assert.ok(decayed.memories[0].confidence < 0.3)
  assert.equal(decayed.memories[0].stale, true)

  const selected = selectMemories([
    { kind: 'Fact', text: '用户是统计学专业的学生', confidence: 0.9, createdAt: daysAgo(1) },
    { kind: 'Lesson', text: 'p 值不是原假设为真的概率', confidence: 0.8, createdAt: daysAgo(2) },
    { kind: 'Fact', text: '用户喜欢先看例子', confidence: 0.35, createdAt: daysAgo(1) },
  ], 'p 值怎么理解', { now: NOW })
  assert.equal(selected.length, 1)
  assert.ok(selected[0].text.includes('p 值'))
  assert.ok(selected[0].effectiveConfidence >= 0.55)
})

test('recent activity and usage explain why a note was selected', () => {
  const usage = { '统计/效应量.md': daysAgo(0.2) }
  const { items } = retrieveContext({
    query: '',
    notes,
    usage,
    now: NOW,
    budget: { totalTokens: 1200, maxItemTokens: 300, maxItems: 3 },
  })
  assert.ok(items.length > 0)
  assert.equal(items[0].title, '效应量')
  assert.ok(items[0].why.recencyDays !== null)
  assert.ok(items[0].why.recencyDays < 1)
})

test('hybrid recall keeps experiences, cards, seeds and memories with source labels', () => {
  const { items, manifest } = retrieveContext({
    query: '贝叶斯推断里先验怎么选？',
    notes,
    experiences: [{
      id: 'exp-bayes',
      title: '贝叶斯先验的选择',
      domain: '统计',
      trigger: '贝叶斯推断需要先验',
      solution: '优先使用弱信息先验，并做敏感性分析',
      misconception: '先验可以随便选',
      counterExample: '强先验会主导后验',
      boundary: '样本量很大时先验影响变小',
      status: 'published',
    }],
    cards: [{ id: 'card-bayes', front: '贝叶斯公式是什么？', back: '后验正比于似然乘先验。', tags: ['贝叶斯'] }],
    seeds: [{ id: 'seed-bayes', title: '贝叶斯思维', body: '先验、似然、后验是贝叶斯推断的三件套。', tags: ['统计'] }],
    memories: [{ id: 'mem-bayes', kind: 'Lesson', text: '贝叶斯问题先画出先验分布再讨论后验', confidence: 0.9, createdAt: daysAgo(1), source: '本轮结论' }],
    now: NOW,
    budget: { totalTokens: 3000, maxItemTokens: 500, maxItems: 10 },
  })
  const types = new Set(items.map((item) => item.type))
  assert.ok(types.has('note'))
  assert.ok(types.has('experience'))
  assert.ok(types.has('card'))
  assert.ok(types.has('seed'))
  assert.ok(types.has('memory'))
  const memoryItem = items.find((item) => item.type === 'memory')
  assert.equal(memoryItem.why.source, 'memory')
  assert.ok(memoryItem.why.confidence >= 0.55)
  assert.ok(manifest.counts.experience >= 1)
  assert.ok(manifest.counts.card >= 1)
})

test('buildSystemBounded uses the engine when a full note pool is provided', async () => {
  globalThis.window = { location: { search: '', pathname: '/', href: '' }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }
  globalThis.localStorage = globalThis.window.localStorage
  globalThis.document = { documentElement: { style: { setProperty() {} } }, querySelector: () => null, addEventListener() {} }
  const { buildSystemBounded } = await import('../app/src/lib/ai.js')
  const { system, manifest } = buildSystemBounded({
    mode: 'guide',
    query: 'p 值怎么理解',
    notePool: notes,
    retrievalBudget: { totalTokens: 1500, maxItemTokens: 300, maxItems: 4 },
  })
  assert.ok(system.includes('p 值'))
  assert.ok(!system.includes('番茄炒蛋'))
  assert.ok(manifest.context)
  assert.equal(manifest.context.engine, 'context-engine')
  assert.ok(manifest.context.items.length > 0)
  assert.ok(manifest.context.items[0].why)
  assert.ok(manifest.totalTokens <= manifest.limitTokens)
})