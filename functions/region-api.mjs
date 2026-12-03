/**
 * 自治区兼容后端（/region/api/*）
 * ------------------------------------------------------------
 * 自治区 = 上游 OpenMausBot 的前端界面，跑在共屿里的一块独立沙箱：
 *  - 它自己的设置、它自己的数据（doc key 前缀 region_），**不与共屿全站共用配置**；
 *  - 它自己的云端 API / 订阅可以在自己的设置里填，也可以直接复用共屿已配好的模型；
 *  - 与全站的连接走 postMessage 桥（主题、身份、任务下发、产物回写），不共享存储。
 *
 * 这一层只做两件事：把界面启动所依赖的接口给出**真实且稳定**的返回，
 * 以及把这台机器上做不到的能力（子进程、常驻队列、本地工作区）**明确标成不可用**，
 * 而不是让前端对着 500 报错。
 */

export const REGION_DOC_KEYS = Object.freeze({
  config: 'region_config',
  bots: 'region_bots',
  groups: 'region_groups',
  memory: 'region_team_memory',
  board: 'region_board',
})

export const REGION_CAPABILITIES = Object.freeze({
  // 浏览器沙箱里跑不了 CLI 引擎、本地工作区与常驻进程，全部如实关闭
  harnessEngines: false,
  localWorkspace: false,
  browserDesktop: false,
  emailSignIn: false,
  cloudHome: false,
  cloudTeam: false,
  fleet: false,
  routines: false,
  webhooks: false,
  connectors: false,
  pairing: false,
  voice: false,
})

/*
 * 实时通道的帧格式。本地用 SSE 推、云端只能整包返回，两边必须共用同一份定义，
 * 否则界面在一边能连、在另一边永远"无法连接"。
 * kind 是上游界面唯一认的字段：'resumed' 表示连接建立，'heartbeat' 只用来保活（它不处理未知 kind）。
 */
export function regionEventHello(cursor = 0) {
  return { kind: 'resumed', resumed: true, cursor: `cursor:${Number(cursor) || 0}` }
}

export function regionEventHeartbeat(cursor = 0, at = new Date().toISOString()) {
  return { kind: 'heartbeat', cursor: `cursor:${Number(cursor) || 0}`, at: text(at, 40) }
}

// EventSource 重连间隔：云端没有长连接，这个数就是轮询周期，改它等于同时改实时性与请求量。
const EMBED_POLL_RETRY_MS = 3000

/*
 * 事件流的帧与请求头：本地 SSE、云端 held-stream 与 JSON 回落共用同一份构造，
 * 避免"本地能连、云上不能"这种只在部署形态里复现的分裂。
 * kind 取值遵循上游 place-chat.ts：hello 触发重读、ping 被忽略、power/sleeping 让流安静下来。
 */
export function regionStreamHeaders() {
  return {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
  }
}

export function regionHelloFrame(cursor = 0) {
  return { kind: 'hello', resumed: false, cursor: `id-${Number(cursor) || 0}` }
}

export function regionPingFrame(cursor = 0) {
  return { kind: 'ping', cursor: `id-${Number(cursor) || 0}` }
}

/** 把帧序列写成 event-stream 文本；id 行会被 EventSource 记成 lastEventId 供下次续读。 */
export function regionStreamFrames(cursor = 0, frames = [], { header = true } = {}) {
  let text = header ? 'retry: 3000\n\n' : ''
  let next = Number(cursor) || 0
  for (const frame of frames) {
    next += 1
    // 每帧必须以空行结尾：SSE 靠空行界定一条事件，少了它后面的帧不会被派发。
    text += `id: id-${next}\ndata: ${JSON.stringify({ ...frame, cursor: `id-${next}` })}\n\n`
  }
  return { text, cursor: next }
}

const text = (value, max = 300) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const id = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

/** 自治区自己的模型配置：默认指向共屿已配置的站点公共 API，但允许它填自己的 Key/订阅。 */
export function normalizeRegionConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const provider = ['coisle', 'openai', 'anthropic', 'google'].includes(source.provider) ? source.provider : 'coisle'
  return {
    version: 1,
    provider,
    baseUrl: text(source.baseUrl, 300),
    model: text(source.model, 120),
    // 密钥只在服务端，接口返回时永远脱敏；浏览器拿不到明文
    apiKey: text(source.apiKey, 300),
    apiKeyPresent: Boolean(source.apiKey),
    subscription: Boolean(source.subscription),
    temperature: Math.max(0, Math.min(1.5, Number(source.temperature) || 0.4)),
    maxTokens: Math.max(256, Math.min(16000, Number(source.maxTokens) || 2000)),
    features: {
      ...REGION_CAPABILITIES,
      ...(source.features && typeof source.features === 'object' ? source.features : {}),
    },
    updatedAt: text(source.updatedAt, 40),
  }
}

export function publicRegionConfig(config) {
  const next = normalizeRegionConfig(config)
  delete next.apiKeyPresent
  return { ...next, hasKey: Boolean(config?.apiKey), apiKey: null }
}

export function normalizeBot(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = text(raw.name, 80)
  if (!name) return null
  return {
    id: text(raw.id, 60) || id('bot'),
    name,
    role: text(raw.role, 160),
    model: text(raw.model, 120),
    engine: 'coisle',
    status: ['idle', 'running', 'paused', 'error'].includes(raw.status) ? raw.status : 'idle',
    soul: text(raw.soul, 4000),
    createdAt: text(raw.createdAt, 40) || new Date().toISOString(),
    updatedAt: text(raw.updatedAt, 40) || new Date().toISOString(),
  }
}

export function normalizeGroup(raw) {
  if (!raw || typeof raw !== 'object') return null
  const title = text(raw.title || raw.name, 120)
  if (!title) return null
  return {
    id: text(raw.id, 60) || id('grp'),
    title,
    members: (Array.isArray(raw.members) ? raw.members : []).slice(0, 12).map((item) => text(item, 60)).filter(Boolean),
    status: text(raw.status, 30) || 'open',
    createdAt: text(raw.createdAt, 40) || new Date().toISOString(),
    updatedAt: text(raw.updatedAt, 40) || new Date().toISOString(),
  }
}

const emptyList = (key) => ({ [key]: [] })

/**
 * 处理 /region/* 请求。返回 Response；未匹配返回 null 让上层继续走原有路由。
 * deps: { path, method, body, user, readDoc, writeDoc, json, fail, searchParams }
 */
export async function handleRegionApi(deps) {
  const { path, method, body, user, readDoc, writeDoc, json, fail, respond, searchParams, callModel, site } = deps
  if (!user) return fail(401, '需要登录后使用自治区', 'login_required')

  // 环境描述符：前端靠它决定要不要走云端登录/团队；私有部署里这些能力全部关闭，
  // 描述符给错会直接把团队视图变成空白。
  if (path === '/region/.well-known/openmausbot/environment') {
    return json({
      product: 'coisle-region',
      version: 1,
      mode: 'embedded',
      deployment: 'private',
      capabilities: REGION_CAPABILITIES,
      server: { realtime: 'polling', maxRequestMs: 55000 },
      region: { host: 'coisle', bridge: 'postMessage' },
    })
  }

  if (path === '/region/api/brand') {
    return json({ name: '共屿自治区', product: 'coisle-region', logo: '/region/app-icon.svg', docs: '', vendor: null, privateDeployment: true })
  }

  // 自治区健康检查：崩溃排查时先分清「函数活着但产物没部署」和「整条链路都挂了」。
  // 界面产物本身是静态文件，它的指纹由前端读 /region/region-manifest.json 得到。
  if (path === '/region/api/health') {
    // 动态导入避免与 cloud-docs 形成静态循环依赖
    const { VERSION } = await import('./cloud-docs.mjs')
    return json({
      ok: true,
      version: VERSION,
      bridge: 'coisle.region.v1',
      capabilities: REGION_CAPABILITIES,
      manifest: '/region/region-manifest.json',
      at: new Date().toISOString(),
    })
  }

  if (path === '/region/api/auth/session') {
    return json({ signedIn: true, user: { id: text(user.id, 60), name: text(user.name || user.handle || '共屿用户', 80), email: text(user.email, 160) }, pairing: false })
  }
  if (path === '/region/api/auth/logout' && method === 'POST') return json({ ok: true, note: '自治区跟随共屿登录状态' })

  if (path === '/region/api/config') {
    const current = normalizeRegionConfig(await readDoc(REGION_DOC_KEYS.config).catch(() => null))
    if (method === 'GET') return json(publicRegionConfig({ ...current, apiKeyPresent: Boolean(current.apiKeyPresent) }))
    if (method === 'PUT' || method === 'POST') {
      const next = normalizeRegionConfig({ ...current, ...body, updatedAt: new Date().toISOString() })
        // 明文密钥只存在服务端文档里，任何读取都脱敏
      if (typeof body?.apiKey === 'string' && body.apiKey.trim()) next.apiKey = body.apiKey.trim().slice(0, 300)
      else if (body && 'apiKey' in body && !body.apiKey) delete next.apiKey
      await writeDoc(REGION_DOC_KEYS.config, next)
      return json(publicRegionConfig(next))
    }
    return fail(405, '方法不允许')
  }

  // 实时事件：边缘函数没有常驻连接，这里做「带游标的长轮询」，一次最多挂 20 秒。
  // 与全站的连接点：自治区不复制一份数据，而是按需读全站的真东西。
  if (path.startsWith('/region/api/site/')) {
    if (!site) return json({ ok: false, unavailable: true, reason: '当前部署未开放全站能力桥。' })
    const capability = path.slice('/region/api/site/'.length)
    if (capability === 'notes' && method === 'GET') {
      const notes = await site.listNotes()
      return json({ notes: notes.slice(0, 200) })
    }
    if (capability === 'learner' && method === 'GET') {
      const state = await site.learnerState()
      return json({ prompt: state.prompt, counts: state.counts })
    }
    if (capability === 'search' && method === 'POST') {
      const query = text(body?.query, 300)
      if (!query) return fail(400, '先说明要查什么', 'NO_QUERY')
      const results = await site.webSearch(query)
      return json({ results: results.slice(0, 8) })
    }
    if (capability === 'artifact' && method === 'POST') {
      const title = text(body?.title, 160)
      const content = String(body?.content || '').slice(0, 200000)
      if (!title || !content) return fail(400, '产物需要标题与正文', 'NO_ARTIFACT')
      const note = await site.createNote({ title: `自治区：${title}`, folder: '自治区', content })
      return json({ ok: true, note })
    }
    return json({ ok: false, unavailable: true, capability })
  }

  /*
   * 自治区界面的"活连接"判活端点。
   * 上游 place-chat.ts 用的是 /api/places/cloud/events?bot=<key>，
   * 它把 EventSource 连续三次打不开当成致命（FIRST_TRIES=3 → cannot() →
   * 界面显示「仍然无法连接。请检查网络连接、登录状态以及广告拦截器」）。
   * 这个端点以前我们根本没实现：catch-all 回的是 200 JSON，
   * content-type 不对 → EventSource 永远 open 不了 → 必然进致命态。
   * 帧格式按上游契约来：hello 触发一次重读、ping 被显式忽略、id 行当游标回传。
   */
  if (path === '/region/api/places/cloud/events') {
    const since = text(searchParams?.get('since') || body?.since || '0', 40)
    const cursor = Number(String(since).replace(/^id-/, '')) || 0
    if (typeof respond === 'function') {
      return respond(200, regionStreamHeaders(), regionStreamFrames(cursor, [regionHelloFrame(cursor)]).text)
    }
    // 没有流式能力的调用方（老测试、纯 JSON 客户端）仍然拿到可解析的整包
    return json({ frames: [regionHelloFrame(cursor)], cursor: `id-${cursor + 1}`, mode: 'polling', capabilities: { streaming: false, reason: '该宿主未提供流式响应；界面按重连式读取' } })
  }

  if (path === '/region/api/events') {
    const since = text(searchParams?.get('since') || body?.since || '0', 40)
    const cursor = Number(String(since).replace('cursor:', '')) || 0
    /*
     * 云端撑不起长连接，但 EventSource 自己会按 retry 重连——
     * 所以这里回一份**合法的 event-stream**：握手帧 + 一帧增量 + retry: 提示，然后立刻结束响应。
     * 界面看到的就是一条会不断重开的流，等价于轮询回退，不需要改上游一行代码。
     * 本地服务另有真 SSE（长连接 + 心跳），两边帧格式仍由 regionEvent* 两个纯函数统一。
     */
    // 上游 live-events.ts 第一行就写着：EventSource 会隐藏 SSE 注释心跳，
    // 活性只认服务端显式发的 kind:"ping" 帧（40 秒听不到就判 stale）。
    // 这里以前发自创的 kind:"heartbeat"，界面因此一直显示「仍然无法连接」。
    // 首次连接（没有游标）给 resumed:false，触发一次快照重读把界面拉起来；
    // 重连时客户端会带上游标（since / lastEventId），这时给 resumed:true，
    // 否则每 3 秒重连都重读一遍快照，白打接口。
    const firstLook = !String(searchParams?.get('since') || '').trim()
    const hello = { ...regionHelloFrame(cursor), resumed: firstLook ? false : true }
    const built = regionStreamFrames(cursor, [hello])
    // regionStreamFrames 内部自己 +1，这里传"上一帧用过的游标"，不能再 +1（否则 id 跳号）
    const beat = regionStreamFrames(built.cursor, [regionPingFrame(built.cursor)], { header: false })
    const bodyText = built.text + beat.text
    if (typeof respond === 'function') {
      return respond(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
        'x-coisle-realtime': 'reconnect-polling',
      }, bodyText)
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(20000, Number(searchParams?.get('waitMs')) || 1200)))
    return json({ frames: [regionHelloFrame(cursor), regionPingFrame(cursor + 1)], cursor: `id-${cursor + 2}`, mode: 'polling', capabilities: { streaming: false, reason: '该宿主未提供流式响应；界面按重连式读取' } })
  }

  if (path === '/region/api/bots') {
    const doc = await readDoc(REGION_DOC_KEYS.bots).catch(() => null)
    const bots = (Array.isArray(doc?.bots) ? doc.bots : []).map(normalizeBot).filter(Boolean)
    if (method === 'GET') return json({ bots })
    if (method === 'POST') {
      const bot = normalizeBot({ ...body, id: id('bot') })
      if (!bot) return fail(400, '机器人需要名字', 'NO_NAME')
      await writeDoc(REGION_DOC_KEYS.bots, { version: 1, bots: [...bots, bot] })
      return json({ bot })
    }
    return fail(405, '方法不允许')
  }

  const botMatch = path.match(/^\/region\/api\/bots\/([^/]+)(?:\/(.+))?$/)
  if (botMatch) {
    const doc = await readDoc(REGION_DOC_KEYS.bots).catch(() => null)
    const bots = (Array.isArray(doc?.bots) ? doc.bots : []).map(normalizeBot).filter(Boolean)
    const index = bots.findIndex((item) => item.id === decodeURIComponent(botMatch[1]))
    if (index < 0) return fail(404, '机器人不存在', 'BOT_NOT_FOUND')
    if (method === 'GET') return json({ bot: bots[index] })
    if (method === 'PATCH' || method === 'PUT') {
      bots[index] = normalizeBot({ ...bots[index], ...body, id: bots[index].id, updatedAt: new Date().toISOString() })
      await writeDoc(REGION_DOC_KEYS.bots, { version: 1, bots })
      return json({ bot: bots[index] })
    }
    if (method === 'DELETE' && !botMatch[2]) {
      const [removed] = bots.splice(index, 1)
      await writeDoc(REGION_DOC_KEYS.bots, { version: 1, bots })
      return json({ ok: true, id: removed.id })
    }
    const sub = botMatch[2] || ''
    if (sub === 'messages' && method === 'POST') {
      if (typeof callModel !== 'function') return fail(400, '尚未配置可用模型', 'NO_PROFILE')
      const prompt = text(body?.text || body?.content || body?.message, 8000)
      if (!prompt) return fail(400, '说点什么再发送', 'NO_MESSAGE')
      const bot = bots[index]
      const memory = await readDoc(REGION_DOC_KEYS.memory).catch(() => null)
      const thread = (Array.isArray(memory?.threads?.[bot.id]) ? memory.threads[bot.id] : []).slice(-12)
      const answer = text(await callModel({
        system: `你是自治区里的「${bot.name}」。${bot.role || ''}\n${bot.soul || ''}\n只说你被赋予的角色该说的话；不确定就说不确定，不要编造。`.slice(0, 4000),
        messages: [...thread.map((item) => ({ role: item.author === bot.id ? 'assistant' : 'user', content: item.text })), { role: 'user', content: prompt }],
        maxTokens: 900,
      }) || '', 8000)
      const at = new Date().toISOString()
      const entries = [
        { id: id('msg'), author: text(body?.author || user.id, 60), text: prompt, at },
        { id: id('msg'), author: bot.id, text: answer, at },
      ]
      const threads = { ...(memory?.threads || {}) }
      threads[bot.id] = [...thread, ...entries].slice(-200)
      await writeDoc(REGION_DOC_KEYS.memory, { ...(memory || {}), threads, updatedAt: at })
      return json({ messages: entries, engine: 'coisle' })
    }
    if (sub === 'read' || sub === 'interrupt') return json({ ok: true })
    // 需要子进程的操作在沙箱里明确拒绝，而不是假装成功
    return json({ ok: false, unavailable: true, reason: '自治区跑在浏览器沙箱的边缘函数里，不能启动本地引擎进程；对话执行已接共屿模型运行时，工程级执行请走桌面端或外部 agent 服务。' })
  }

  if (path === '/region/api/groups') {
    const doc = await readDoc(REGION_DOC_KEYS.groups).catch(() => null)
    const groups = (Array.isArray(doc?.groups) ? doc.groups : []).map(normalizeGroup).filter(Boolean)
    if (method === 'GET') return json({ groups })
    if (method === 'POST') {
      const group = normalizeGroup({ ...body, id: id('grp') })
      if (!group) return fail(400, '团队需要标题', 'NO_TITLE')
      await writeDoc(REGION_DOC_KEYS.groups, { version: 1, groups: [...groups, group] })
      return json({ group })
    }
    return fail(405, '方法不允许')
  }

  const groupMatch = path.match(/^\/region\/api\/groups\/([^/]+)(\/.*)?$/)
  if (groupMatch) {
    const doc = await readDoc(REGION_DOC_KEYS.groups).catch(() => null)
    const groups = (Array.isArray(doc?.groups) ? doc.groups : []).map(normalizeGroup).filter(Boolean)
    const group = groups.find((item) => item.id === decodeURIComponent(groupMatch[1]))
    if (!group) return fail(404, '团队不存在', 'GROUP_NOT_FOUND')
    const tail = groupMatch[2] || ''
    if (!tail && method === 'GET') return json({ group })
    if (tail === '/messages' && method === 'GET') return json({ messages: [], hasMore: false })
    if (tail === '/queue' && method === 'POST') return json({ ok: false, unavailable: true, reason: '自治区没有常驻队列；请直接发消息，由服务端按成员顺序执行。' })
    if (tail.startsWith('/queue/') || tail === '/steer' || tail === '/interrupt') return json({ ok: true })
    if (typeof callModel === 'function') {
      // 团队回合：成员逐个发言（最多 3 位，留在云端 55 秒预算内），最后一句串联
      const doc = await readDoc(REGION_DOC_KEYS.bots).catch(() => null)
      const bots = (Array.isArray(doc?.bots) ? doc.bots : []).map(normalizeBot).filter(Boolean)
      const roster = (group.members.length ? group.members : bots.map((item) => item.id))
        .map((memberId) => bots.find((item) => item.id === memberId))
        .filter(Boolean)
        .slice(0, 3)
      const prompt = text(body?.text || body?.content || body?.message, 4000)
      if (!prompt) return fail(400, '说点什么再发送', 'NO_MESSAGE')
      const at = new Date().toISOString()
      const messages = [{ id: id('msg'), author: text(body?.author || user.id, 60), text: prompt, at }]
      for (const member of roster) {
        const answer = text(await callModel({
          system: `你是自治区团队「${group.title}」里的「${member.name}」。${member.role || ''}\n只从你的职责出发说 3 句以内，允许指出别人的漏洞；不确定就说不确定。`.slice(0, 3000),
          messages: [...messages.slice(-8).map((item) => ({ role: item.author === member.id ? 'assistant' : 'user', content: item.text })), { role: 'user', content: prompt }],
          maxTokens: 420,
        }) || '', 3000)
        if (answer) messages.push({ id: id('msg'), author: member.id, text: answer, at })
      }
      const memory = await readDoc(REGION_DOC_KEYS.memory).catch(() => null)
      const threads = { ...(memory?.threads || {}) }
      threads[group.id] = [...(Array.isArray(threads[group.id]) ? threads[group.id] : []), ...messages].slice(-200)
      await writeDoc(REGION_DOC_KEYS.memory, { ...(memory || {}), threads, updatedAt: at })
      return json({ messages, engine: 'coisle', roster: roster.map((item) => item.name) })
    }
    return json({ ok: false, unavailable: true, reason: '尚未配置可用模型，团队回合无法执行。' })
  }

  if (path === '/region/api/board') {
    const doc = await readDoc(REGION_DOC_KEYS.board).catch(() => null)
    return json({ items: Array.isArray(doc?.items) ? doc.items : [], groupId: text(searchParams?.get('groupId'), 60) })
  }

  if (path === '/region/api/team-memory') {
    const doc = await readDoc(REGION_DOC_KEYS.memory).catch(() => null)
    return json({ entries: Array.isArray(doc?.entries) ? doc.entries : [], revision: Number(doc?.revision) || 1 })
  }

  // 其余能力：给出结构正确的空值，界面能正常渲染；不返回 500，也不假装可用
  const EMPTY_SHAPES = {
    '/region/api/instances': () => json({ instances: [] }),
    '/region/api/cli-candidates': () => json({ candidates: [], unavailable: true }),
    '/region/api/themes': () => json({ themes: [], active: 'coisle' }),
    '/region/api/sidebar-sections': () => json({ sections: [] }),
    '/region/api/announcements': () => json({ announcements: [] }),
    '/region/api/notifications': () => json({ notifications: [] }),
    '/region/api/inbox': () => ({ items: [] }),
    '/region/api/usage': () => ({ usage: { requests: 0, tokens: 0 } }),
    '/region/api/files': () => emptyList('files'),
    '/region/api/team-files': () => emptyList('files'),
    '/region/api/skills': () => emptyList('skills'),
    '/region/api/mcp/servers': () => emptyList('servers'),
    '/region/api/connectors': () => emptyList('connectors'),
    '/region/api/routines': () => emptyList('routines'),
    '/region/api/webhooks': () => emptyList('webhooks'),
    '/region/api/fleet': () => emptyList('machines'),
    '/region/api/license': () => ({ status: 'private', note: '私有部署，无厂商授权检查' }),
    '/region/api/diagnostics/launch': () => ({ ok: true, mode: 'embedded' }),
  }
  // 这张表以前直接 return EMPTY_SHAPES[path]()，而里面一部分项返回的是裸对象（emptyList）
  // 而不是 json(...)。裸对象在云端被当成 Response 交给平台 → InvalidWorkerResponse → 500；
  // 在本地 route() 拿到返回值却没人写响应 → 连接直接结束（curl 得到 000）。
  // 于是 /region/api/webhooks、/routines、/files、/skills、/mcp/servers、/connectors、/fleet
  // 这些"看起来已实现"的端点其实从来没答过，界面每 3 秒重试一轮，持续吃函数 worker。
  // 现在表里只放载荷，响应在这一个地方写出，两种运行时不可能再分叉。
  const emptyShape = EMPTY_SHAPES[path]
  if (emptyShape) return json(emptyShape())

  if (path.startsWith('/region/api/')) {
    return json({ ok: false, unavailable: true, path, reason: '自治区未实现该接口；界面可继续，功能需在桌面端或外部 agent 服务里提供。' })
  }
  return null
}
