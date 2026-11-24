import test from 'node:test'
import assert from 'node:assert/strict'
globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' } }
const { createWorkflowExecutor, saveWorkflowReport } = await import('../app/src/lib/workflow-executor.js')

const note = { title: '极限相关笔记', path: 'note.md', body: '极限定义与 ε-δ 论证、已有概念与适用条件', tags: ['数学'] }

function context(overrides = {}) {
  return {
    activeProfile: { id: 'p1', model: 'test-model' },
    canChat: true,
    config: { prefs: { temperature: 0.2, maxTokens: 1000 } },
    notes: [note],
    memory: [],
    skills: [],
    plugins: [],
    experiences: [],
    cards: { items: [] },
    ...overrides,
  }
}

test('search step returns only retrieved records and labels their evidence level', async () => {
  const records = [
    { title: '真实论文', abstract: '公开摘要', snapshotId: 'snap-1', evidenceLevel: 'L2', doi: '10.1/example' },
    { title: '仅元数据', snapshotId: 'snap-1', evidenceLevel: 'L1' },
  ]
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ snapshotId: 'snap-1', results: records }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
  try {
    const execute = createWorkflowExecutor(context())
    const output = await execute({ step: { kind: 'search', prompt: '真实主题' }, previous: [] })
    assert.equal(output.items.length, 2)
    assert.match(output.text, /L2/)
    assert.match(output.text, /L1/)
    assert.match(output.text, /不等于全文/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('model step receives real prior output and local context without inventing a conversation', async () => {
  const originalFetch = globalThis.fetch
  let request = null
  globalThis.fetch = async (_url, options) => {
    request = JSON.parse(options.body)
    return new Response([
      'data: {"type":"delta","text":"真实模型输出"}\n\n',
      'data: {"type":"done","chars":6}\n\n',
    ].join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  try {
    const execute = createWorkflowExecutor(context())
    const output = await execute({
      step: { id: 'read', kind: 'read', title: '极限定义精读', prompt: '解释 ε-δ 机制' },
      previous: [{ kind: 'search', text: '前序真实文献输出', items: [] }],
    })
    assert.equal(output.text, '真实模型输出')
    assert.match(request.messages[0].content, /前序真实文献输出/)
    assert.match(request.messages[0].content, /解释 ε-δ 机制/)
    assert.match(request.system, /极限相关笔记/)
    assert.match(request.system, /ε-δ/)
    assert.equal(request.profileId, 'p1')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('long model streams keep live output and stored text within the workflow bound', async () => {
  const originalFetch = globalThis.fetch
  const content = 'x'.repeat(13000)
  const liveLengths = []
  let live = ''
  globalThis.fetch = async () => new Response(`data: ${JSON.stringify({ type: 'delta', text: content })}\n\n`, {
    status: 200, headers: { 'content-type': 'text/event-stream' },
  })
  try {
    const execute = createWorkflowExecutor(context(), {
      onLiveOutput: ({ text, delta }) => {
        live = text || live + (delta || '')
        liveLengths.push(live.length)
      },
    })
    const output = await execute({ step: { id: 'long', kind: 'ask', title: '长输出', prompt: '详细推演' }, previous: [] })
    assert.equal(output.text.length, 12000)
    assert.ok(liveLengths.length > 0)
    assert.ok(liveLengths.every((length) => length <= 12000), `live lengths: ${liveLengths.join(',')}`)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('note step saves the actual generated content and returns its durable reference', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('data: {"type":"delta","text":"# 实际笔记\\n\\n有依据的内容"}\n\n', {
    status: 200, headers: { 'content-type': 'text/event-stream' },
  })
  const saves = []
  try {
    const execute = createWorkflowExecutor(context({
      createNote: async (input) => { saves.push(input); return { path: '工作流产出/实际笔记.md' } },
    }))
    const output = await execute({ step: { kind: 'note', title: '概念整理', prompt: '整理前序内容' }, previous: [{ kind: 'ask', text: '前序推导' }] })
    assert.equal(saves.length, 1)
    assert.equal(saves[0].content, '# 实际笔记\n\n有依据的内容')
    assert.equal(output.ref, '工作流产出/实际笔记.md')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('cards step persists only normalized model-produced cards', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    json: { cards: [
      { front: '有效问题', back: '有效答案', tags: ['工作流'] },
      { front: '', back: '应丢弃' },
    ] },
  }), { status: 200, headers: { 'content-type': 'application/json' } })
  const additions = []
  try {
    const execute = createWorkflowExecutor(context({
      addCards: async (cards, source) => { additions.push({ cards, source }); return { added: [{ id: 'card-1' }] } },
    }))
    const output = await execute({ step: { kind: 'cards', title: '制卡', prompt: '生成闪卡' }, previous: [{ kind: 'note', text: '材料' }] })
    assert.deepEqual(additions, [{ cards: [{ front: '有效问题', back: '有效答案', tags: ['工作流'] }], source: 'workflow' }])
    assert.equal(output.ref, 'card-1')
    assert.match(output.text, /已保存 1 张闪卡/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('stopping a cards step forwards cancellation through the JSON model request', async () => {
  const originalFetch = globalThis.fetch
  const controller = new AbortController()
  let requestSignal = null
  globalThis.fetch = async (_url, options) => {
    requestSignal = options?.signal
    throw new DOMException('Aborted', 'AbortError')
  }
  try {
    const execute = createWorkflowExecutor(context())
    await assert.rejects(
      execute({
        step: { id: 'cards-stop', kind: 'cards', title: '停止制卡', prompt: '生成闪卡' },
        previous: [{ kind: 'note', text: '材料' }],
        signal: controller.signal,
      }),
      (error) => error?.name === 'AbortError',
    )
    assert.equal(requestSignal, controller.signal)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('completed or stopped runs become durable reports with actual partial output', async () => {
  const notes = []
  const runs = []
  const workflow = { id: 'wf-report', name: '可回溯研究', steps: [{ id: 's1', kind: 'ask', prompt: '推演' }] }
  const run = {
    runId: 'workflow-run-1', startedAt: '2026-11-24T00:00:00.000Z', finishedAt: '2026-11-24T00:01:00.000Z', status: 'completed',
    results: [{ id: 's1', kind: 'ask', title: '推演', index: 0, status: 'succeeded', error: '', output: { kind: 'ask', text: '实际推演结果' } }],
  }
  const saved = await saveWorkflowReport({
    workflow, run,
    context: {
      createNote: async (input) => { notes.push(input); return { path: '工作流产出/可回溯研究.md' } },
      logRun: async (input) => { runs.push(input) },
    },
  })
  assert.equal(notes[0].folder, '工作流产出')
  assert.match(saved.content, /实际推演结果/)
  assert.equal(runs[0].source, 'workflow')
  assert.equal(runs[0].meta.reportPath, '工作流产出/可回溯研究.md')
  assert.equal(runs[0].answer, saved.content)
})

test('empty literature response fails rather than allowing fabricated downstream analysis', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ snapshotId: 'snap-empty', results: [] }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
  try {
    const execute = createWorkflowExecutor(context())
    await assert.rejects(
      execute({ step: { kind: 'search', prompt: '不存在主题' }, previous: [] }),
      /没有返回可用文献/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})
