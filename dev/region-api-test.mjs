import assert from 'node:assert/strict'
import test from 'node:test'
import { handleRegionApi, normalizeRegionConfig, publicRegionConfig, regionEventHeartbeat, regionEventHello, REGION_DOC_KEYS } from '../functions/region-api.mjs'

/** 用内存文档库与假模型跑一遍自治区接口：不碰网络，只验证行为契约。 */
function createHarness(initial = {}) {
  const docs = { ...initial }
  const calls = []
  const deps = {
    user: { id: 'u1', name: '共屿用户' },
    readDoc: async (key) => docs[key] || null,
    writeDoc: async (key, value) => { docs[key] = value; return value },
    json: (value) => ({ status: 200, body: value }),
    fail: (status, message, code) => ({ status, body: { error: message, code } }),
    searchParams: new URLSearchParams(),
    callModel: async ({ system, messages, maxTokens }) => {
      calls.push({ system, messages, maxTokens })
      return `回答：${messages.at(-1).content}`
    },
  }
  return { deps, docs, calls, call: (path, method = 'GET', body = {}) => handleRegionApi({ ...deps, path, method, body }) }
}

test('region config keeps its own key server-side and never returns it', async () => {
  const { deps, docs } = createHarness()
  const written = await handleRegionApi({ ...deps, path: '/region/api/config', method: 'PUT', body: { provider: 'openai', baseUrl: 'https://api.x/v1', model: 'own', apiKey: 'reg-secret-1' } })
  assert.equal(written.body.hasKey, true)
  assert.equal(written.body.apiKey, null)
  assert.equal(JSON.stringify(written.body).includes('reg-secret-1'), false)
  assert.equal(docs[REGION_DOC_KEYS.config].apiKey, 'reg-secret-1', '明文只存在服务端文档里')

  const read = await handleRegionApi({ ...deps, path: '/region/api/config', method: 'GET' })
  assert.equal(read.body.provider, 'openai')
  assert.equal(JSON.stringify(read.body).includes('reg-secret-1'), false)

  const cleared = await handleRegionApi({ ...deps, path: '/region/api/config', method: 'PUT', body: { apiKey: '' } })
  assert.equal(cleared.body.hasKey, false)
  assert.equal(normalizeRegionConfig({ provider: 'nonsense' }).provider, 'coisle')
  assert.equal(publicRegionConfig(null).provider, 'coisle')
})

test('a region bot answers through the injected model and the thread persists', async () => {
  const api = createHarness()
  const created = await api.call('/region/api/bots', 'POST', { name: '证据审查员', role: '只看证据' })
  const botId = created.body.bot.id
  const replied = await api.call(`/region/api/bots/${botId}/messages`, 'POST', { text: '这段推导可靠吗？' })
  assert.equal(replied.body.engine, 'coisle')
  assert.equal(replied.body.messages.length, 2)
  assert.match(replied.body.messages[1].text, /这段推导可靠吗/)
  assert.match(api.calls[0].system, /证据审查员/, 'bot 的角色设定进入 system')
  const memory = api.docs[REGION_DOC_KEYS.memory]
  assert.equal(memory.threads[botId].length, 2, '线程落在自治区自己的文档里')

  const empty = await api.call(`/region/api/bots/${botId}/messages`, 'POST', { text: '   ' })
  assert.equal(empty.status, 400)
})

test('a region group turn speaks as each member and stays bounded', async () => {
  const api = createHarness()
  const bots = []
  for (const name of ['甲', '乙', '丙', '丁']) {
    const created = await api.call('/region/api/bots', 'POST', { name })
    bots.push(created.body.bot.id)
  }
  const group = await api.call('/region/api/groups', 'POST', { title: '攻坚组', members: bots })
  const turn = await api.call(`/region/api/groups/${group.body.group.id}/messages`, 'POST', { text: '各给一句建议' })
  assert.equal(turn.body.messages.length, 4, '用户 1 条 + 最多 3 位成员')
  assert.equal(turn.body.roster.length, 3, '成员数封顶，留在云端时间预算内')
  assert.ok(api.calls.every((call) => /攻坚组/.test(call.system)))

  const queue = await api.call(`/region/api/groups/${group.body.group.id}/queue`, 'POST', { text: '排队' })
  assert.equal(queue.body.unavailable, true, '没有常驻队列时如实说明')
})

test('region environment and stubs are honest about the sandbox', async () => {
  const api = createHarness()
  const env = await api.call('/region/.well-known/openmausbot/environment')
  assert.equal(env.body.product, 'coisle-region')
  assert.equal(env.body.capabilities.harnessEngines, false)
  const unknown = await api.call('/region/api/whatever')
  assert.equal(unknown.body.unavailable, true)
  const noLogin = await handleRegionApi({ ...api.deps, user: null, path: '/region/api/bots', method: 'GET' })
  assert.equal(noLogin.status, 401)
  const started = await api.call('/region/api/bots/bot_missing/start', 'POST', {})
  assert.equal(started.status, 404)
})

test('region health separates a dead function from a missing bundle', async () => {
  const api = createHarness()
  const health = await api.call('/region/api/health')
  assert.equal(health.body.ok, true)
  assert.equal(health.body.bridge, 'coisle.region.v1')
  assert.equal(health.body.manifest, '/region/region-manifest.json', '产物指纹由静态清单给出，函数只证明函数活着')
  assert.match(health.body.version, /^\d+\.\d+\.\d+$/)
  assert.equal(health.body.capabilities.localWorkspace, false)
})

test('the region reads real site capabilities instead of a copy', async () => {
  const api = createHarness()
  api.deps.site = {
    listNotes: async () => [{ path: '资料/a.md', title: '讲义 A', updated: '2026-12-01' }],
    learnerState: async () => ({ prompt: '概念 2 个；弱项 1 个', counts: { concepts: 2, weak: 1, errors: 3 } }),
    webSearch: async () => [{ title: '证据一', url: 'https://example.org/1', snippet: '摘要' }],
    createNote: async ({ title }) => ({ path: `自治区/${title}.md` }),
  }
  const notes = await handleRegionApi({ ...api.deps, path: '/region/api/site/notes', method: 'GET' })
  assert.equal(notes.body.notes[0].path, '资料/a.md')
  const learner = await handleRegionApi({ ...api.deps, path: '/region/api/site/learner', method: 'GET' })
  assert.equal(learner.body.counts.concepts, 2)
  const search = await handleRegionApi({ ...api.deps, path: '/region/api/site/search', method: 'POST', body: { query: '中心极限定理' } })
  assert.equal(search.body.results[0].url, 'https://example.org/1')
  const saved = await handleRegionApi({ ...api.deps, path: '/region/api/site/artifact', method: 'POST', body: { title: '结论', content: '正文' } })
  assert.match(saved.body.note.path, /自治区/)
  const empty = await handleRegionApi({ ...api.deps, path: '/region/api/site/search', method: 'POST', body: {} })
  assert.equal(empty.status, 400)
  const offline = await handleRegionApi({ ...api.deps, site: undefined, path: '/region/api/site/notes', method: 'GET' })
  assert.equal(offline.body.unavailable, true, '桥没接上时如实说明，不返回假数据')
})

// 实时帧的契约：本地 SSE 与云端轮询共用同一份 kind 定义，界面认的只有它。
test('实时帧契约：hello 建立连接、heartbeat 只保活', () => {
  const hello = regionEventHello(0)
  assert.equal(hello.kind, 'resumed')
  assert.equal(hello.resumed, true)
  assert.equal(hello.cursor, 'cursor:0')
  const beat = regionEventHeartbeat(7, '2026-12-02T10:00:00.000Z')
  assert.equal(beat.kind, 'heartbeat')
  assert.equal(beat.cursor, 'cursor:7')
  assert.equal(beat.at, '2026-12-02T10:00:00.000Z')
  for (const junk of [undefined, null, 'x', NaN]) {
    const frame = regionEventHeartbeat(junk)
    assert.equal(frame.cursor, 'cursor:0')
    assert.ok(Number.isNaN(Date.parse(frame.at)) === false)
  }
})

// 云端撑不起长连接：事件接口必须回一份合法的 event-stream，让 EventSource 的重连本身就是轮询回退。
test('事件接口在无长连接时回合法 event-stream', async () => {
  const h = createHarness()
  let captured = null
  const respond = (status, headers, body) => { captured = { status, headers, body }; return { responded: true } }
  const out = await handleRegionApi({ ...h.deps, respond, path: '/region/api/events', method: 'GET', body: {}, searchParams: new URLSearchParams({ since: 'cursor:7' }) })
  assert.equal(out.responded, true)
  assert.equal(captured.status, 200)
  assert.equal(captured.headers['content-type'], 'text/event-stream; charset=utf-8')
  assert.equal(captured.headers['x-accel-buffering'], 'no')
  assert.ok(captured.body.startsWith('retry: '), '首行必须是 retry，浏览器才按它重连')
  const frames = captured.body.split('\n\n').filter((chunk) => chunk.startsWith('data: ')).map((chunk) => JSON.parse(chunk.slice(6)))
  assert.equal(frames[0].kind, 'resumed')
  assert.equal(frames[0].cursor, 'cursor:7')
  assert.equal(frames[1].kind, 'heartbeat')
  assert.equal(frames[1].cursor, 'cursor:8', '游标必须往前走，否则客户端会重放同一段')
  // 没有 respond 的老调用方（纯测试/本地 JSON 路径）仍然拿到可解析的 JSON，不破坏兼容。
  const legacy = await handleRegionApi({ ...h.deps, path: '/region/api/events', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.ok(Array.isArray(legacy.body?.frames), '无 respond 时回落 JSON 轮询响应')
  assert.equal(legacy.body.mode, 'polling')
})
