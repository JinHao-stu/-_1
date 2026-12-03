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
  normalizeThreadsDoc,
  threadPage,
  regionCursorSeq,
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
  const bot = created.body.bot
  // 上游把 bot 当"带会话的行"渲染：没有 threadId 就点不开会话
  assert.ok(bot.threadId, '新建 bot 必须带确定性 threadId')
  assert.equal(bot.threadId, `thread_${bot.id}`, 'threadId 由 id 推导，刷新不能换线程')
  assert.deepEqual(bot.messages, [], 'POST 回执也要能被 botAdded 直接吃下')

  const replied = await api.call(`/region/api/bots/${bot.id}/messages`, 'POST', { text: '这段推导可靠吗？', sendId: 's-1' })
  assert.equal(replied.body.engine, 'coisle')
  // 上游 store.tsx:2346 只认 `{message, threadId}`；回 messages 等于界面收下响应却什么都不显示
  assert.equal(typeof replied.body.message?.id, 'string', '回执必须是单条 WireMessage')
  assert.equal(replied.body.message.role, 'bot')
  assert.equal(replied.body.message.kind, 'text')
  assert.equal(replied.body.threadId, bot.threadId)
  assert.match(replied.body.message.text, /这段推导可靠吗/)
  assert.equal(typeof replied.body.message.at, 'number', '上游 Message.at 是毫秒数，不是 ISO 串')
  assert.match(api.calls[0].system, /证据审查员/, 'bot 的角色设定进入 system')

  const threads = api.docs[REGION_DOC_KEYS.threads]
  assert.equal(threads.threads[bot.threadId].length, 2, '一问一答落在同一条线程里')
  assert.deepEqual(threads.threads[bot.threadId].map((item) => item.role), ['user', 'bot'])
  assert.ok(threads.threads[bot.threadId].every((item) => Number(item.seq) > 0), '每条消息带游标 seq')

  const listed = await handleRegionApi({ ...api.deps, path: '/region/api/bots', method: 'GET', searchParams: new URLSearchParams({ messages: '20', tail: '20' }) })
  const row = listed.body.bots.find((item) => item.id === bot.id)
  assert.equal(row.messages.length, 2, '快照必须带会话尾，否则界面以为这条会话是空的')
  assert.equal(row.hasMore, false)
  assert.equal(row.title, '证据审查员', 'WireBot.title 缺失会让列表行显示为空')
  assert.ok(['green', 'blue', 'red', 'orange', 'purple', 'cyan', 'pink', 'yellow', 'teal', 'coral', 'silver', 'chrome'].includes(row.color), 'color 必须是上游 MAUS_COLORS 之一')
  assert.equal(row.avatarUrl, null, '上游要求 avatarUrl 恒在（无头像时为 null）')
  assert.equal(row.unread, false, 'Bot.unread 是非可选字段')
  // 上游组件直接读 bot.modelSelection.instanceId：缺一个就会 "Cannot read properties of undefined
  // (reading 'instanceId')" → 整个界面变成「此页面出错了」，且只在列表非空时发作
  assert.equal(row.modelSelection.instanceId, 'coisle')
  assert.equal(typeof row.modelSelection.model, 'string')
  const instances = await handleRegionApi({ ...api.deps, path: '/region/api/instances', method: 'GET', searchParams: new URLSearchParams() })
  assert.ok(Array.isArray(instances.body.instances), '空形状表的载荷不能再套一层 json()，否则前端只拿到 {}')
  assert.equal(instances.body.instances[0].instanceId, row.modelSelection.instanceId, 'bot 指向的引擎必须在清单里')

  const page = await handleRegionApi({ ...api.deps, path: `/region/api/threads/${bot.threadId}/messages`, method: 'GET', searchParams: new URLSearchParams({ limit: '1' }) })
  assert.equal(page.body.messages.length, 1, '整页接口按 limit 取尾')
  assert.equal(page.body.hasMore, true, '更早的还有，hasMore=start>0')
  assert.equal(page.body.activeLeafId, threads.threads[bot.threadId][1].id)

  const empty = await api.call(`/region/api/bots/${bot.id}/messages`, 'POST', { text: '   ' })
  assert.equal(empty.status, 400)
})

// 机器人不回话的真正落点：事件流以前只发 hello+ping，一帧消息都不投。
test('事件流按 seq 补投新消息，且游标用消息自己的 seq', async () => {
  const api = createHarness()
  const bot = (await api.call('/region/api/bots', 'POST', { name: '接线员' })).body.bot
  await api.call(`/region/api/bots/${bot.id}/messages`, 'POST', { text: '第一条' })
  const seq = api.docs[REGION_DOC_KEYS.threads].seq
  let captured = null
  const respond = (status, headers, body) => { captured = { status, headers, body }; return { responded: true } }
  await handleRegionApi({ ...api.deps, respond, path: '/region/api/events', method: 'GET', body: {}, searchParams: new URLSearchParams({ since: 'id-0' }) })
  const frames = captured.body.split('\n\n')
    .map((block) => block.split('\n').find((line) => line.startsWith('data: ')))
    .filter(Boolean).map((line) => JSON.parse(line.slice(6)))
  const replyRow = api.docs[REGION_DOC_KEYS.threads].threads[bot.threadId][1]
  const message = frames.find((frame) => frame.kind === 'message' && frame.message?.id === replyRow.id)
  assert.ok(message, '游标之后的新消息必须补投，否则界面永远等不到回复')
  assert.equal(message.threadId, bot.threadId)
  assert.equal(message.message.seq, seq)
  // 同一条消息已在 POST 回执里给过：上游 store.tsx:1199 按 id 去重，补投不会重复显示
  assert.ok(captured.body.includes(`id: id-${seq}`), 'SSE id 必须就是 seq，客户端回传的 since 才与文档同源')
  assert.equal(frames.length, 4, 'hello + 一问一答两帧 + ping')
  assert.equal(frames[0].resumed, true, '带 since 的重连不能再触发快照')

  // 游标必须**幂等**：同一份文档读两次，seq 不能自己往前走。
  // 以前 normalizeThreadsDoc 每次读都重编号，游标越追越远，补投永远为空——症状正是"发出去没反应"。
  const again = normalizeThreadsDoc(api.docs[REGION_DOC_KEYS.threads])
  assert.equal(again.seq, seq, '重复读取不能让 seq 增长')
  assert.deepEqual(again.threads[bot.threadId].map((item) => item.seq), [1, 2])
  let second = null
  await handleRegionApi({ ...api.deps, respond: (s, h, b) => { second = b; return {} }, path: '/region/api/events', method: 'GET', body: {}, searchParams: new URLSearchParams({ since: `id-${seq}` }) })
  const secondFrames = second.split('\n\n').map((b) => b.split('\n').find((l) => l.startsWith('data: '))).filter(Boolean).map((l) => JSON.parse(l.slice(6)))
  assert.equal(secondFrames.length, 2, '游标到末尾后只剩 hello+ping，不重放历史')
  assert.equal(secondFrames[0].cursor, `id-${seq}`)
})

test('region 会话回执是上游认的 session 记录，不是自创的 signedIn', async () => {
  const api = createHarness()
  const session = await api.call('/region/api/auth/session')
  // 上游 src/lib/session.ts:76 只认 kind:"session" + 字符串 id，否则退化成 loopback（"这台机器不是主人"）
  assert.equal(session.body.kind, 'session')
  assert.equal(session.body.id, 'u1')
  assert.ok(session.body.scopes.includes('admin') && session.body.scopes.includes('client'))
  assert.equal(typeof session.body.expiresAt, 'number')
})

// SkillsLibrarySkillWire（wire.ts:932）字段是确定的；少给一个键不是报错，
// 而是面板安静地什么都不显示——正是本轮反复踩到的那一类。
test('技能库按 wire 契约给全字段，内容来自共屿技能库', async () => {
  const h = createHarness()
  h.deps.site = {
    listSkills: async () => [
      { name: '方差分析', description: '多组均值比较', kind: 'stats', enabled: true, license: 'MIT', createdAt: '2026-12-01T00:00:00.000Z' },
      { name: '', description: '无名条目应被丢掉' },
    ],
  }
  const out = await handleRegionApi({ ...h.deps, path: '/region/api/skills-library', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.equal(out.body.skills.length, 1, '没有名字的条目不能混进列表')
  const row = out.body.skills[0]
  assert.equal(row.name, '方差分析')
  assert.equal(row.description, '多组均值比较')
  assert.equal(row.enabled, true)
  assert.equal(row.everyBot, false)
  assert.equal(row.version, null)
  assert.ok(Array.isArray(row.tags) && row.tags.includes('coisle'))
  assert.ok(Array.isArray(row.assignedBots) && Array.isArray(row.warnings))
  assert.equal(typeof row.importedAt, 'string')
})

test('normalizeThreadsDoc 能读没有 seq 的旧文档（向后兼容红线）', () => {
  const legacy = normalizeThreadsDoc({ threads: { thread_a: [{ id: 'm1', role: 'bot', text: '旧消息', at: 5 }] } })
  assert.equal(legacy.threads.thread_a[0].seq, 1, '旧数据按顺序补 seq，读旧文档不能崩')
  assert.equal(legacy.seq, 1)
  assert.equal(normalizeThreadsDoc(null).seq, 0)
  assert.equal(threadPage([], 10).activeLeafId, null)
  assert.equal(regionCursorSeq(''), null, '没有游标 = 首次连接')
  assert.equal(regionCursorSeq('id-12'), 12)
  assert.equal(regionCursorSeq('cursor:9'), 9)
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
  // id 就是消息游标 seq：无增量时 hello 与 ping 同序号是**正确**的，
  // 硬要 ping 更大只会逼出一个文档里不存在的 seq，下次 since 就对不上。
  assert.match(frames[1].cursor, /^id-\d+$/, '游标必须是 id-<seq> 形状')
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

// place-chat.ts:157 见 resumed!==true 就重读整份快照，而它每 3 秒重连一次：
// 判活端点以前恒发 resumed:false，沙箱因此无休止重读快照，超时与"network error"被催出来。
test('判活流重连时必须给 resumed:true', async () => {
  const h = createHarness()
  let captured = null
  const respond = (status, headers, body) => { captured = { status, headers, body }; return { responded: true } }
  await handleRegionApi({ ...h.deps, respond, path: '/region/api/places/cloud/events', method: 'GET', body: {}, searchParams: new URLSearchParams({ since: 'id-7' }) })
  const frame = JSON.parse(captured.body.split('\n\n').map((b) => b.split('\n').find((l) => l.startsWith('data: '))).filter(Boolean)[0].slice(6))
  assert.equal(frame.kind, 'hello')
  assert.equal(frame.resumed, true, '带游标的重连不能再触发整份快照重读')

  captured = null
  await handleRegionApi({ ...h.deps, respond, path: '/region/api/places/cloud/events', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  const firstFrame = JSON.parse(captured.body.split('\n\n').map((b) => b.split('\n').find((l) => l.startsWith('data: '))).filter(Boolean)[0].slice(6))
  assert.equal(firstFrame.resumed, false, '没有游标时必须 false，好把界面从空状态拉起来')

  captured = null
  await handleRegionApi({ ...h.deps, respond, path: '/region/api/places/cloud/events', method: 'GET', body: {}, searchParams: new URLSearchParams({ since: 'id-0' }) })
  const zeroFrame = JSON.parse(captured.body.split('\n\n').map((b) => b.split('\n').find((l) => l.startsWith('data: '))).filter(Boolean)[0].slice(6))
  assert.equal(zeroFrame.resumed, false, '零游标等于一条都没消费过，仍按首读处理')
})

test('团队文件与收件箱按上游契约回形状，不再让面板崩或空转', async () => {
  const h = createHarness()
  h.deps.site = {
    listNotes: async () => [{ path: '资料/极限定理.md', title: '极限定理', updated: '2026-12-01T00:00:00.000Z' }],
    readNote: async ({ path }) => (path === '资料/极限定理.md' ? { title: '极限定理', updated: '2026-12-01T00:00:00.000Z', content: '中心极限定理：样本均值趋于正态。' } : null),
  }
  const files = await handleRegionApi({ ...h.deps, path: '/region/api/team-files', method: 'GET', body: {}, searchParams: new URLSearchParams({ path: '' }) })
  // TeamFilesPage.tsx:170 直接读 listing.entries.length：给 {files:[]} 就是 TypeError
  assert.ok(Array.isArray(files.body.entries), 'entries 必须是数组（TeamFilesListing 契约）')
  assert.equal(files.body.entries[0].kind, 'folder', '根目录先列文件夹，站内笔记的目录树要能下钻')
  assert.equal(files.body.entries[0].path, '资料')
  assert.equal(typeof files.body.admin, 'boolean')
  assert.ok(files.body.cap > 0 && files.body.uploadMax > 0)

  const drilled = await handleRegionApi({ ...h.deps, path: '/region/api/team-files', method: 'GET', body: {}, searchParams: new URLSearchParams({ path: '资料' }) })
  assert.equal(drilled.body.entries.length, 1)
  assert.equal(drilled.body.entries[0].kind, 'file')
  assert.equal(drilled.body.entries[0].name, '极限定理.md')
  assert.equal(drilled.body.entries[0].path, '资料/极限定理.md')
  assert.equal(typeof drilled.body.entries[0].modifiedAt, 'number')

  let fileOut = null
  const respondFile = (status, headers, bodyText) => { fileOut = { status, headers, body: bodyText }; return { responded: true } }
  await handleRegionApi({ ...h.deps, respond: respondFile, path: '/region/api/team-files/file', method: 'GET', body: {}, searchParams: new URLSearchParams({ path: '资料/极限定理.md' }) })
  // 上游把 fileUrl 直接喂给文本预览（TeamFilesPage.tsx:29 + previewKind），所以必须是文件本身
  assert.equal(fileOut.status, 200)
  assert.match(fileOut.headers['content-type'], /text\/markdown/)
  assert.equal(fileOut.body, '中心极限定理：样本均值趋于正态。')

  const missing = await handleRegionApi({ ...h.deps, path: '/region/api/team-files/file', method: 'GET', body: {}, searchParams: new URLSearchParams({ path: '没有这份.md' }) })
  assert.equal(missing.status, 404, '读不到要如实 404，不能回空内容假装成功')

  const inbox = await handleRegionApi({ ...h.deps, path: '/region/api/inbox', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.ok(Array.isArray(inbox.body.rows), 'inbox.ts:66 用 Array.isArray(view.rows) 判定，给 items 会永久空转')

  const usage = await handleRegionApi({ ...h.deps, path: '/region/api/usage', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.equal(usage.body.groupBy, 'user')
  assert.ok(Array.isArray(usage.body.groups), 'UsageSection 会 map groups，缺键即崩')

  const themes = await handleRegionApi({ ...h.deps, path: '/region/api/themes/history', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.ok(Array.isArray(themes.body.items))

  const config = await handleRegionApi({ ...h.deps, path: '/region/api/config', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  // 多个面板以 config.team 存在为开关；没有它它们不是报错，而是根本不出现
  assert.equal(config.body.team.name, '共屿自治区')
  assert.equal(config.body.fleet.available, false, '沙箱没有常驻机器，要如实 false')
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
    '/region/api/themes', '/region/api/sidebar-sections', '/region/api/announcements', '/region/api/notifications',
    '/region/api/instances', '/region/api/cli-candidates',
  ]
  for (const path of paths) {
    const out = await handleRegionApi({ ...h.deps, path, method: 'GET', body: {}, searchParams: new URLSearchParams() })
    assert.ok(out && typeof out === 'object', `${path} 必须有响应对象，不能是 undefined`)
    assert.equal(out.status, 200, `${path} 应走 json() 得到 200`)
    assert.ok(out.body && typeof out.body === 'object', `${path} 的响应体必须是对象`)
    assert.ok(!('ok' in out.body && out.body.unavailable === true), `${path} 已实现，不该落到 unavailable 兜底`)
    // 表里的项只能放载荷：以前 5 个端点在项内又套了一层 json()，
    // 外层再包一次后云端拿到 JSON.stringify(Response) = {}，客户端什么都读不到。
    assert.ok(!(out.body.status === 200 && 'body' in out.body), `${path} 被双重包装，客户端只会看到嵌套信封`)
  }
})

// 上游 snapshotArrays 会逐个校验必需数组：少一个键就整块水合失败并无限重试，
// 界面上却没有任何可见错误——这正是"很多功能点不动"的成因，必须按契约上锁。
test('必需数组键位：routines 要带 runs，webhooks 要带 attempts 与 ingress 对象', async () => {
  const h = createHarness()
  const routines = await handleRegionApi({ ...h.deps, path: '/region/api/routines', method: 'GET', body: {}, searchParams: new URLSearchParams({ since: String(Date.now()) }) })
  assert.ok(Array.isArray(routines.body.routines), 'routines 必须是数组')
  assert.ok(Array.isArray(routines.body.runs), 'runs 缺失会让 snapshotArrays 抛 Invalid snapshot: runs is not a list')

  const webhooks = await handleRegionApi({ ...h.deps, path: '/region/api/webhooks', method: 'GET', body: {}, searchParams: new URLSearchParams() })
  assert.ok(Array.isArray(webhooks.body.webhooks))
  assert.ok(Array.isArray(webhooks.body.attempts), 'attempts 缺省会走 ?? [] 但面板仍需要形状一致')
  assert.equal(typeof webhooks.body.ingress, 'object')
  assert.equal(typeof webhooks.body.ingress.available, 'boolean', 'WebhookIngressStatus 是对象不是数组')
  assert.equal(webhooks.body.ingress.available, false, '没有常驻接收端必须如实说 false')
})
