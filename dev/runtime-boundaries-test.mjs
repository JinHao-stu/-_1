import test from 'node:test'
import assert from 'node:assert/strict'

// api.js reads browser location at module initialization. The API boundary itself
// remains the real implementation; only fetch and location are supplied by Node.
globalThis.window = {
  location: { protocol: 'https:', hostname: 'coisle.test', pathname: '/', search: '' },
}

const apiModule = await import('../app/src/lib/api.js')
const ai = await import('../app/src/lib/ai.js')
const { api, ApiError } = apiModule

function jsonResponse(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'application/json' } })
}

const validQuiz = {
  type: 'quiz',
  question: 'p 值表示什么？',
  options: [
    { text: '原假设为真的概率', correct: false, feedback: '这是常见误解。' },
    { text: '原假设下观察到当前或更极端数据的概率', correct: true, feedback: '定义正确。' },
  ],
  kTag: 'K3 · 概念理解困难',
  explain: 'p 值描述数据与原假设的关系。',
}

const validFlashcard = { front: 'p 值的定义是什么？', back: '原假设下当前或更极端数据出现的概率。', tags: ['统计'] }

await test('malformed successful JSON rejects with ApiError instead of raw success', async () => {
  globalThis.fetch = async () => jsonResponse('<html>gateway error</html>')
  await assert.rejects(api('/api/test'), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 200)
    assert.equal(error.code, 'malformed_json')
    return true
  })
})

await test('malformed error JSON retains HTTP failure semantics', async () => {
  globalThis.fetch = async () => jsonResponse('{not-json', 502)
  await assert.rejects(api('/api/test'), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 502)
    assert.match(error.message, /502/)
    return true
  })
})

await test('valid successful JSON is returned unchanged', async () => {
  globalThis.fetch = async () => jsonResponse('{"cards":[{"front":"问题","back":"答案"}]}')
  assert.deepEqual(await api('/api/test'), { cards: [{ front: '问题', back: '答案' }] })
})

await test('flashcard normalization accepts only complete string entries', () => {
  const input = [
    validFlashcard,
    null,
    { front: { text: 'bad' }, back: '答案' },
    { front: '问题', back: 42 },
    { front: '   ', back: '答案' },
    { front: '问题', back: '答案', tags: { label: 'bad' } },
    { front: ' 问题 ', back: ' 答案 ', tags: [' 统计 ', 3, ''] },
  ]
  assert.deepEqual(ai.normalizeFlashcards({ cards: input }), [
    validFlashcard,
    { front: '问题', back: '答案', tags: ['统计'] },
  ])
  assert.deepEqual(ai.normalizeFlashcards({ cards: 'not-an-array' }), [])
})

await test('quiz normalization enforces one boolean answer and render-safe fields', () => {
  const normalized = ai.normalizeQuizzes({ cards: [
    validQuiz,
    { ...validQuiz, question: { text: 'bad' } },
    { ...validQuiz, options: validQuiz.options.map((o) => ({ ...o, correct: false })) },
    { ...validQuiz, options: validQuiz.options.map((o) => ({ ...o, correct: true })) },
    { ...validQuiz, options: validQuiz.options.map((o, i) => ({ ...o, correct: i === 0 ? 'true' : false })) },
    { ...validQuiz, options: [{ text: 'A', correct: true }] },
    { ...validQuiz, options: [1, 2, 3, 4, 5] },
    { ...validQuiz, options: [{ text: 'A', correct: true, feedback: { text: 'bad' } }, { text: 'B', correct: false, feedback: '错' }] },
  ] })
  assert.deepEqual(normalized, [validQuiz])
  assert.deepEqual(ai.normalizeQuizzes(validQuiz), [])
})

await test('diagnosis normalization rejects malformed hypotheses and nested quizzes', () => {
  const valid = {
    hypothesis: { code: 'K3', label: '概念理解困难', confidence: 0.62, reason: '把 p 值当作假设概率。' },
    quiz: validQuiz,
  }
  assert.deepEqual(ai.normalizeDiagnosis(valid), valid)
  assert.equal(ai.normalizeDiagnosis({ ...valid, hypothesis: { ...valid.hypothesis, confidence: '0.62' } }), null)
  assert.equal(ai.normalizeDiagnosis({ ...valid, hypothesis: { ...valid.hypothesis, code: 'K9' } }), null)
  assert.equal(ai.normalizeDiagnosis({ ...valid, quiz: { ...validQuiz, options: [] } }), null)
  assert.equal(ai.normalizeDiagnosis({ hypothesis: valid.hypothesis }), null)
})

await test('streaming card parser drops malformed entries without dropping valid siblings', () => {
  const source = '```coisle-cards\n' + JSON.stringify({ cards: [
    null,
    { type: 'quiz', question: { text: 'bad' }, options: [] },
    validQuiz,
    { type: 'flashcards', flashcards: [validFlashcard, { front: {}, back: '答案' }] },
    { type: 'flashcards', flashcards: 'bad' },
  ] }) + '\n```'
  const parsed = ai.parseCardsBlock(`正文\n${source}`)
  assert.equal(parsed.text, '正文')
  assert.deepEqual(parsed.cards, [validQuiz, { type: 'flashcards', flashcards: [validFlashcard] }])
})

await test('generative diagnosis task rejects malformed model JSON', async () => {
  globalThis.fetch = async () => jsonResponse(JSON.stringify({ json: {
    hypothesis: { code: 'K3', label: '概念理解困难', confidence: 'high', reason: '证据' },
    quiz: validQuiz,
  } }))
  await assert.rejects(ai.runJsonTask('diagnose', { question: 'p 值' }), /诊断/)
})

await test('generative flashcard task returns validated entries', async () => {
  globalThis.fetch = async () => jsonResponse(JSON.stringify({ json: { cards: [validFlashcard, { front: {}, back: '坏答案' }] } }))
  assert.deepEqual(await ai.runJsonTask('flashcards', { title: '统计', content: 'p 值' }), [validFlashcard])
})

const loadRuntimeData = () => import('../app/src/lib/runtime-data.js')

await test('malformed persisted state falls back to a complete renderable workspace', async () => {
  const runtime = await loadRuntimeData()
  const defaults = {
    config: { version: 'offline', profiles: [], activeProfileId: null, prefs: { style: 'balanced' } },
    notes: [{ path: '主页.md', title: '主页', tags: ['MOC'], body: '# 主页' }],
    cards: [{ id: 'fb_1', front: '问题', back: '答案', tags: [] }],
    reviews: [], conversations: [], memory: [], skills: [], plugins: [], runs: [], experiences: [],
    plan: { version: 1, courses: [], assignments: [], todos: [], checkins: [] },
    teams: { teams: [], runs: [], presets: [], chats: [] },
    social: null,
    canvas: { version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } },
    workflows: { version: 1, workflows: [] },
    mcp: { version: 1, servers: [] },
  }
  assert.deepEqual(runtime.normalizeOfflineState('{bad-json-shape', defaults), defaults)
  assert.deepEqual(runtime.normalizeOfflineState(null, defaults), defaults)
  const recovered = runtime.normalizeOfflineState({ config: null, notes: 'bad', cards: {}, conversations: 4 }, defaults)
  assert.deepEqual(recovered.config, defaults.config)
  assert.deepEqual(recovered.notes, defaults.notes)
  assert.deepEqual(recovered.cards, defaults.cards)
  assert.deepEqual(recovered.conversations, [])
  assert.deepEqual(recovered.canvas, defaults.canvas)
})

await test('persisted collections discard invalid entries and unsafe display fields', async () => {
  const runtime = await loadRuntimeData()
  const state = runtime.normalizeOfflineState({
    notes: [null, 3, { path: 'a.md', title: { text: 'bad' }, body: {}, tags: ['统计', 4], links: [null, 'bad'] }],
    cards: [null, { id: 'c1', front: {}, back: '答案', tags: 'bad', srs: 'bad' }],
    memory: [null, { id: 'm1', text: {}, source: 4 }],
    teams: { teams: [null, { id: 't1', name: '团队', members: [null, { id: 'm1', name: '专家', instructions: {} }] }], runs: 'bad' },
  }, {})
  assert.deepEqual(state.notes, [{ path: 'a.md', title: '', body: '', tags: ['统计'], links: [] }])
  assert.deepEqual(state.cards, [{ id: 'c1', front: '', back: '答案', tags: [], srs: {} }])
  assert.deepEqual(state.memory, [{ id: 'm1', text: '', source: '' }])
  assert.equal(state.teams.teams.length, 1)
  assert.deepEqual(state.teams.teams[0].members.map((member) => ({
    id: member.id, name: member.name, instructions: member.instructions,
  })), [{ id: 'm1', name: '专家', instructions: '' }])
  assert.deepEqual(state.teams.runs, [])
})

await test('nested card scheduling and display fields cannot inject objects into review UI', async () => {
  const runtime = await loadRuntimeData()
  assert.deepEqual(runtime.normalizeOfflineState({
    cards: [{
      id: 'c1', front: '问', back: '答', source: {}, createdAt: [], updatedAt: 4,
      srs: { reps: {}, due: {}, ease: 'bad', interval: 2, lapses: null, lastGrade: {} },
    }],
  }, {}).cards, [{
    id: 'c1', front: '问', back: '答', source: '', createdAt: '', updatedAt: '',
    tags: [], srs: { reps: 0, due: '', ease: 0, interval: 2, lapses: 0, lastGrade: 0 },
  }])
})

await test('persisted record collections sanitize fields rendered by their views', async () => {
  const runtime = await loadRuntimeData()
  const state = runtime.normalizeOfflineState({
    reviews: [{ id: 'r1', cardId: 'c1', grade: 'bad', at: 3 }],
    skills: [{ id: 's1', name: {}, description: 3, instructions: ['bad'], enabled: 'false' }],
    plugins: [{ id: 'p1', name: {}, instructions: 3, permissions: ['read', 4], enabled: false }],
    runs: [{ id: 'run1', title: {}, steps: [null, { title: 4 }], cards: 'bad' }],
    experiences: [{ id: 'e1', title: {}, solution: 4, validations: '3' }],
  }, {})
  assert.deepEqual(state.reviews, [{ id: 'r1', cardId: 'c1', grade: 0, at: '' }])
  assert.deepEqual(state.skills, [{ id: 's1', name: '', description: '', instructions: '', enabled: true }])
  assert.deepEqual(state.plugins, [{ id: 'p1', name: '', instructions: '', permissions: ['read'], enabled: false }])
  assert.deepEqual(state.runs, [{ id: 'run1', title: '', steps: [{ title: '' }], cards: 0 }])
  assert.deepEqual(state.experiences, [{ id: 'e1', title: '', solution: '', validations: 0 }])
})

await test('API collection envelopes always become filtered arrays', async () => {
  const runtime = await loadRuntimeData()
  const valid = { id: 'm1', text: '记住这一点' }
  assert.deepEqual(runtime.normalizeCollectionPayload({ memory: [valid, null, 3] }, 'memory'), [valid])
  assert.deepEqual(runtime.normalizeCollectionPayload({ memory: { id: 'bad' } }, 'memory'), [])
  assert.deepEqual(runtime.normalizeCollectionPayload(null, 'memory'), [])
  assert.deepEqual(runtime.normalizeCollectionPayload([valid, 'bad'], 'memory'), [valid])
})

await test('API documents normalize nested arrays used directly by views', async () => {
  const runtime = await loadRuntimeData()
  assert.deepEqual(runtime.normalizeVault({ root: {}, notes: [null, { path: 'a.md', title: 'A' }], stats: { notes: 'bad' } }), {
    root: '', notes: [{ path: 'a.md', title: 'A', body: '', tags: [], links: [] }], stats: { notes: 0 },
  })
  assert.deepEqual(runtime.normalizeCardsPayload({ cards: 'bad', items: [null, { id: 'c1', front: '问', back: '答' }], reviews: {}, stats: null }), {
    items: [{ id: 'c1', front: '问', back: '答', tags: [], srs: {} }], reviews: [], stats: {},
  })
  const plan = runtime.normalizePlan({ courses: [null, { id: 'c1', name: '课程' }], assignments: {}, todos: [false], checkins: [], today: { courses: 'bad', assignments: [null] } })
  assert.equal(plan.courses.length, 1)
  assert.deepEqual(plan.assignments, [])
  assert.deepEqual(plan.todos, [])
  assert.deepEqual(plan.today, { courses: [], assignments: [], overdue: [] })
  assert.deepEqual(runtime.normalizeTeams({ teams: [null], runs: {}, presets: 'bad', chats: [null, { teamId: 't1', count: '2' }] }), {
    teams: [], runs: [], presets: [], sources: [], tasks: [],
    chats: [{ teamId: 't1', count: 0, scope: 'group', pinned: false, archived: false }],
  })
  const canvas = runtime.normalizeCanvas({ nodes: [null, { id: 'n1', title: '节点', x: 'bad' }], edges: 'bad', view: null })
  assert.equal(canvas.version, 2)
  assert.deepEqual(canvas.nodes.map((node) => ({ id: node.id, title: node.title, x: node.x, y: node.y })), [
    { id: 'n1', title: '节点', x: 0, y: 0 },
  ])
  assert.deepEqual(canvas.edges, [])
  assert.deepEqual(canvas.rooms, [])
  assert.equal(canvas.activeRoomId, null)
  assert.deepEqual(canvas.overviewView, { x: 0, y: 0, zoom: 1 })
  assert.deepEqual(canvas.view, { x: 0, y: 0, zoom: 1 })
  assert.deepEqual(runtime.normalizeWorkflows({ workflows: [null, { id: 'w1', name: '流程', steps: 'bad' }] }), {
    version: 1, workflows: [{ id: 'w1', name: '流程', steps: [] }],
  })
  assert.deepEqual(runtime.normalizeMcp({ servers: [null, { id: 's1', name: '服务', args: 'bad' }] }), {
    version: 1, servers: [{ id: 's1', name: '服务', url: '', args: [] }],
  })
})

await test('canvas normalization assigns unique IDs when persisted edges collide', async () => {
  const { normalizeCanvasDocument } = await import('../app/src/lib/canvas-graph.js')
  const doc = normalizeCanvasDocument({
    nodes: [
      { id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' },
    ],
    edges: [
      { id: 'same', from: 'a', to: 'b', label: '第一条' },
      { id: 'same', from: 'b', to: 'c', label: '第二条' },
    ],
  })
  assert.equal(doc.edges.length, 2)
  assert.equal(new Set(doc.edges.map((edge) => edge.id)).size, 2)
  assert.deepEqual(doc.edges.map((edge) => edge.label), ['第一条', '第二条'])
})

await test('canvas bidirectional sync assigns distinct IDs to reverse edges', async () => {
  const { syncBidirectionalEdges } = await import('../app/src/lib/canvas-graph.js')
  const nodes = [
    { id: 'a', kind: 'note', title: 'A', body: '关联 [[B]]' },
    { id: 'b', kind: 'note', title: 'B', body: '' },
  ]
  const edges = syncBidirectionalEdges([], nodes)
  assert.equal(edges.length, 2)
  assert.deepEqual(edges.map((edge) => [edge.from, edge.to]), [['a', 'b'], ['b', 'a']])
  assert.equal(new Set(edges.map((edge) => edge.id)).size, 2)
})

await test('cloud gate yields to local recovery for offline, error, and auth fallback states', async () => {
  const runtime = await loadRuntimeData()
  assert.equal(runtime.shouldUseRecoveryWorkspace('offline', false), true)
  assert.equal(runtime.shouldUseRecoveryWorkspace('error', false), true)
  assert.equal(runtime.shouldUseRecoveryWorkspace('offline', true), true)
  assert.equal(runtime.shouldUseRecoveryWorkspace('ready', true), true)
  assert.equal(runtime.shouldUseRecoveryWorkspace('loading', false), false)
  assert.equal(runtime.shouldUseRecoveryWorkspace('ready', false), false)
})

await test('citation card props discard malformed sources and bound evidence levels', async () => {
  const runtime = await loadRuntimeData()
  assert.deepEqual(runtime.normalizeCitations([
    { title: '来源 A', level: 9, verified: true, doi: 10, venue: {}, abstract: [] },
    null,
    { title: {}, level: 'bad' },
    { title: '来源 B', level: -2, verified: 'yes', doi: '10.1/example', venue: '期刊', abstract: '摘要' },
  ]), [
    { title: '来源 A', level: 5, verified: true, doi: '', venue: '', abstract: '' },
    { title: '来源 B', level: 1, verified: false, doi: '10.1/example', venue: '期刊', abstract: '摘要' },
  ])
  assert.deepEqual(runtime.normalizeCitations('bad'), [])
})

await test('chart card props reject broken bars but preserve valid chart data', async () => {
  const runtime = await loadRuntimeData()
  assert.equal(runtime.normalizeChart({ kind: 'bars', labels: ['A'], series: [{ name: '系列', values: {} }] }), null)
  assert.equal(runtime.normalizeChart({ kind: 'bars', labels: 'bad', series: [] }), null)
  assert.deepEqual(runtime.normalizeChart({
    kind: 'bars', title: '图表', subtitle: '副标题', labels: ['A', 'B'],
    series: [{ name: '系列', color: '#123456', values: [1, 'bad'] }, null],
    note: '注脚',
  }), {
    kind: 'bars', title: '图表', subtitle: '副标题', labels: ['A', 'B'],
    series: [{ name: '系列', color: '#123456', values: [1, 0] }], note: '注脚',
  })
  assert.deepEqual(runtime.normalizeChart({ kind: 'curves', title: '曲线' }), {
    kind: 'curves', title: '曲线', subtitle: '',
  })
})

await test('snapshot card props cannot inject non-iterable or object display values', async () => {
  const runtime = await loadRuntimeData()
  assert.deepEqual(runtime.normalizeSnapshot({ nodeIds: ['n1', 3, 'n2'], focusId: {}, caption: { text: 'bad' } }), {
    nodeIds: ['n1', 'n2'], focusId: '', caption: '',
  })
  assert.deepEqual(runtime.normalizeSnapshot(null), { nodeIds: [], focusId: '', caption: '' })
})

await test('runtime boundary contains render failures without replacing siblings', async () => {
  const { default: RuntimeBoundary } = await import('../app/src/components/RuntimeBoundary.js')
  const child = { id: 'healthy-sibling' }
  const boundary = new RuntimeBoundary({ children: child, label: '测验卡', variant: 'card', resetKey: 'quiz-1' })
  assert.equal(boundary.render(), child)
  boundary.state = RuntimeBoundary.getDerivedStateFromError(new Error('bad card'), { resetKey: 'quiz-1' })
  assert.match(boundary.state.error.message, /bad card/)
  const fallback = boundary.render()
  assert.equal(fallback.type, 'div')
  assert.equal(fallback.props.role, 'note')
  assert.match(fallback.props.children, /测验卡/)
  assert.doesNotMatch(fallback.props.children, /bad card/)
})

await test('runtime boundary can recover for new content and uses a view-specific fallback', async () => {
  const { default: RuntimeBoundary } = await import('../app/src/components/RuntimeBoundary.js')
  const failed = { error: new Error('bad view'), resetKey: 'view-1' }
  assert.deepEqual(RuntimeBoundary.getDerivedStateFromProps({ resetKey: 'view-1' }, failed), null)
  assert.deepEqual(RuntimeBoundary.getDerivedStateFromProps({ resetKey: 'view-2' }, failed), {
    error: null, resetKey: 'view-2',
  })
  const boundary = new RuntimeBoundary({ children: null, label: '工作台', variant: 'view', resetKey: 'view-2' })
  boundary.state = failed
  assert.match(boundary.render().props.children.props.children[0].props.children, /工作台/)
})
