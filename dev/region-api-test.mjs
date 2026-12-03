import assert from 'node:assert/strict'
import test from 'node:test'
import {
  handleRegionApi,
  normalizeRegionConfig,
  publicRegionConfig,
  regionEventHeartbeat,
  regionEventHello,
  regionPingFrame,
  regionStreamFrames,
  regionStreamHeaders,
  regionHelloFrame,
  REGION_DOC_KEYS,
} from '../functions/region-api.mjs'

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
  const frames = captured.body.split('\n\n').map((block) => block.split('\n').find((line) => line.startsWith('data: '))).filter(Boolean).map((line) => JSON.parse(line.slice(6)))
  // 上游 live-events.ts 对 hello 有硬性要求：resumed 必须是布尔、cursor 必须是字符串，
  // 否则整帧被丢弃；resumed:false 会触发一次快照重读，把界面从空状态拉起来。
  assert.equal(frames[0].kind, 'hello')
  // 带着 since 来的是重连：resumed 必须为 true，否则每 3 秒重连都会重读一遍快照
  assert.equal(frames[0].resumed, true)
  assert.equal(typeof frames[0].cursor, 'string')
  // 心跳必须是 kind:"ping"：EventSource 会隐藏 SSE 注释心跳，活性只认这一帧。
  // 以前发自创的 heartbeat，上游当它是未知业务帧，40 秒听不到 ping 就判 stale，
  // 界面因此一直显示「仍然无法连接。请检查网络连接、登录状态以及广告拦截器」。
  assert.equal(frames[1].kind, 'ping')
  assert.ok(Number(frames[1].cursor.replace('id-', '')) > Number(frames[0].cursor.replace('id-', '')), '游标必须往前走，否则客户端会重放同一段')
  assert.ok(/id: id-\d+/.test(captured.body), '必须带 id 行，EventSource 用它记 lastEventId 续读')
  // 没有 respond 的老调用方（纯测试/本地 JSON 路径）仍然拿到可解析的 JSON，不破坏兼容。
  const legacy = await handleRegionApi({ ...h.deps, path: '/region/api/events', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.ok(Array.isArray(legacy.body?.frames), '无 respond 时回落 JSON 轮询响应')
  assert.equal(legacy.body.mode, 'polling')
})


// 判活端点：上游 place-chat 用它决定"连接是否活着"，缺它 = 界面必然进致命态。
test('判活端点回合法 event-stream 与契约帧', async () => {
  const h = createHarness()
  let captured = null
  const respond = (status, headers, body) => { captured = { status, headers, body }; return { responded: true } }
  const out = await handleRegionApi({ ...h.deps, respond, path: '/region/api/places/cloud/events', method: 'GET', body: {}, searchParams: new URLSearchParams({ bot: 'b1' }) })
  assert.equal(out.responded, true)
  assert.equal(captured.status, 200)
  assert.equal(captured.headers['content-type'], 'text/event-stream; charset=utf-8')
  assert.ok(captured.body.startsWith('retry: '), '首行必须是 retry，EventSource 才有节奏')
  assert.ok(/id: id-1\n/.test(captured.body), '必须带 id 行，客户端用它当 since 续读')
  const frame = JSON.parse(captured.body.split('\n\n').map((b) => b.split('\n').find((l) => l.startsWith('data: '))).filter(Boolean)[0].slice(6))
  assert.equal(frame.kind, 'hello')
  assert.equal(frame.resumed, false, 'resumed:false 才会触发一次重读，把界面从空状态拉起来')
})

test('判活端点在没有流式能力时回落 JSON', async () => {
  const h = createHarness()
  const out = await handleRegionApi({ ...h.deps, path: '/region/api/places/cloud/events', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.equal(out.body.mode, 'polling')
  assert.equal(out.body.capabilities.streaming, false)
  assert.ok(Array.isArray(out.body.frames) && out.body.frames[0].kind === 'hello')
})

test('心跳帧用契约里被显式忽略的 ping，不自创 kind', () => {
  const beat = regionStreamFrames(4, [regionPingFrame(4)], { header: false })
  assert.ok(!beat.text.startsWith('retry'), '续帧不该重复 retry 头')
  assert.match(beat.text, /"kind":"ping"/)
  assert.equal(beat.cursor, 5)
  assert.equal(regionStreamHeaders()['content-type'], 'text/event-stream; charset=utf-8')
  assert.equal(regionHelloFrame(2).cursor, 'id-2')
})

test('判活端点没有登录时不放行', async () => {
  const h = createHarness()
  const out = await handleRegionApi({ ...h.deps, user: undefined, path: '/region/api/places/cloud/events', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.equal(out.status, 401)
})


test('首次连接才用 resumed:false 触发一次快照重读', async () => {
  const h = createHarness()
  let captured = null
  const respond = (status, headers, body) => { captured = { body }; return { responded: true } }
  await handleRegionApi({ ...h.deps, respond, path: '/region/api/events', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  const first = JSON.parse(captured.body.split('\n\n').map((b) => b.split('\n').find((l) => l.startsWith('data: '))).filter(Boolean)[0].slice(6))
  assert.equal(first.kind, 'hello')
  assert.equal(first.resumed, false, '没有游标时应触发快照')
})


// 曾经 7 个端点"看起来实现了"却从来没答过：emptyList 返回裸对象而不是 json(...)，
// 云端把它当 Response → InvalidWorkerResponse 500，本地拿到返回值却没人写响应 → 连接直接结束。
test('空形状端点必须真的答，而不是返回一个裸对象', async () => {
  const h = createHarness()
  const paths = [
    '/region/api/webhooks', '/region/api/routines', '/region/api/files', '/region/api/team-files',
    '/region/api/skills', '/region/api/mcp/servers', '/region/api/connectors', '/region/api/fleet',
    '/region/api/license', '/region/api/inbox', '/region/api/usage', '/region/api/diagnostics/launch',
  ]
  for (const path of paths) {
    const out = await handleRegionApi({ ...h.deps, path, method: 'GET', body: {}, searchParams: new URLSearchParams() })
    assert.ok(out && typeof out === 'object', `${path} 必须有响应对象，不能是 undefined`)
    assert.equal(out.status, 200, `${path} 应走 json() 得到 200`)
    assert.ok(out.body && typeof out.body === 'object', `${path} 的响应体必须是对象`)
    assert.ok(!('ok' in out.body && out.body.unavailable === true), `${path} 已实现，不该落到 unavailable 兜底`)
  }
})
