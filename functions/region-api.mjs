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
  threads: 'region_threads',
})

/** 上游 shared/wire.ts 的 MausColor 全集；给错值吉祥物会渲染成无色，界面看着像坏了。 */
export const REGION_MAUS_COLORS = Object.freeze(['green', 'blue', 'red', 'orange', 'purple', 'cyan', 'pink', 'yellow', 'teal', 'coral', 'silver', 'chrome'])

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
export const REGION_STREAM_RETRY_MS = 3000
const EMBED_POLL_RETRY_MS = REGION_STREAM_RETRY_MS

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
  /*
   * 上游好几块面板把 `state.config.team` 当作"这个部署有没有团队"的开关
   * （TeamFilesPage.tsx:155 读 config?.team?.name，use-room-work、VaultSettings 同理）。
   * 我们以前不给这个字段，于是那些面板不是报错、而是**静默不出现**——
   * 这就是"我没看到其他组件发挥作用"的一部分。
   * fleet 明确给 available:false：沙箱里没有常驻机器，得让它显示"没有"而不是"未知"。
   */
  return {
    ...next,
    hasKey: Boolean(config?.apiKey),
    apiKey: null,
    team: { id: 'coisle', name: '共屿自治区' },
    cloudHome: false,
    fleet: { available: false },
    onboarding: { completedAt: new Date(next.updatedAt || Date.now()).getTime() },
  }
}

/*
 * 上游把 bot 当成"带会话的行"来渲染（src/state/chat-snapshot.ts 直接读 bot.messages，
 * 点开时按 bot.threadId 拉整页）。以前的返回里没有 threadId，也没有 messages，
 * 于是机器人列表看着有名字、点进去永远是一片空——这就是"自治区里机器人用不了"的第一层。
 * threadId 必须由 id **确定性推导**：给随机值等于每次刷新换一条线程，历史当场消失。
 */
export function normalizeBot(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = text(raw.name, 80)
  if (!name) return null
  const botId = text(raw.id, 60) || id('bot')
  const threadId = text(raw.threadId, 60) || `thread_${botId}`
  return {
    id: botId,
    threadId,
    mainThreadId: text(raw.mainThreadId, 60) || threadId,
    name,
    title: text(raw.title, 120) || name,
    description: text(raw.description, 300) || text(raw.role, 300),
    role: text(raw.role, 160),
    model: text(raw.model, 120),
    engine: 'coisle',
    status: ['idle', 'running', 'paused', 'error'].includes(raw.status) ? raw.status : 'idle',
    soul: text(raw.soul, 4000),
    color: REGION_MAUS_COLORS.includes(raw.color) ? raw.color : 'blue',
    notifications: Boolean(raw.notifications),
    // 上游把这两项当非可选字段直接读（unread 参与未读点渲染）。给缺省值，不给 undefined。
    unread: Boolean(raw.unread),
    /*
     * modelSelection 是**必填**：上游组件写的是 `bot.modelSelection.instanceId`，
     * 少了它只要列表里出现一个机器人，整个界面就抛 "Cannot read properties of undefined
     * (reading 'instanceId')" → 表现为「此页面出错了」。
     * instanceId 必须与 /region/api/instances 里那一台对得上，否则引擎状态栏找不着它。
     */
    modelSelection: { instanceId: 'coisle', model: text(raw.model, 120) || 'coisle' },
    avatarUrl: typeof raw.avatarUrl === 'string' && raw.avatarUrl ? text(raw.avatarUrl, 400) : null,
    tasks: [],
    createdAt: text(raw.createdAt, 40) || new Date().toISOString(),
    updatedAt: text(raw.updatedAt, 40) || new Date().toISOString(),
  }
}

/** 上游 WireMessage：id / role("bot"|"user") / kind / text / **at 是毫秒数**（store.tsx 的 `at: number`）。
 * 以前这里回的是 `{author, text, at: ISO 字符串}`——字段名是编的、时间类型也不对，界面排不出顺序。 */
export function wireMessage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const body = String(raw.text ?? '').slice(0, 20000)
  if (!body.trim()) return null
  const at = Number(raw.at)
  return {
    id: text(raw.id, 60) || id('msg'),
    role: raw.role === 'user' ? 'user' : 'bot',
    kind: 'text',
    text: body,
    at: Number.isFinite(at) && at > 0 ? Math.round(at) : Date.now(),
    ...(raw.sendId ? { sendId: text(raw.sendId, 60) } : {}),
    ...(raw.seq !== undefined ? { seq: Number(raw.seq) || 0 } : {}),
  }
}

/** 会话分页，语义与上游 server/thread-history.ts:15 一致：正序取尾，hasMore=start>0，activeLeafId=最后一条。 */
export function threadPage(messages, limit = 50, before = '') {
  const list = Array.isArray(messages) ? messages.filter(Boolean) : []
  const size = Math.max(1, Math.min(200, Number(limit) || 50))
  const end = before ? list.findIndex((item) => item.id === before) : -1
  const stop = end >= 0 ? end : list.length
  const start = Math.max(0, stop - size)
  return {
    messages: list.slice(start, stop),
    hasMore: start > 0,
    activeLeafId: list.length ? list[list.length - 1].id : null,
  }
}

/** 线程文档：`{threads: {threadId: WireMessage[]}}`，正序、每条带全局 seq。seq 是实时流补投帧的唯一游标。 */
export function normalizeThreadsDoc(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const threads = {}
  let seq = Number(source.seq) || 0
  for (const [key, list] of Object.entries(source.threads && typeof source.threads === 'object' ? source.threads : {})) {
    const threadId = text(key, 60)
    if (!threadId) continue
    // 已经带 seq 的消息必须**保留原值**：重新编号会让游标每读一次就往前跑，
    // 客户端下次 since 回来时永远大于所有 seq，补投直接变空——表现为"消息发出去了但界面不动"。
    // 旧数据没有 seq（仓库红线：读旧文档不能崩）才按出现顺序补号。
    threads[threadId] = (Array.isArray(list) ? list : []).map((item) => {
      const message = wireMessage(item)
      if (!message) return null
      const held = Number(message.seq)
      if (Number.isFinite(held) && held > 0) {
        if (held > seq) seq = held
        return { ...message, seq: held }
      }
      seq += 1
      return { ...message, seq }
    }).filter(Boolean).slice(-400)
  }
  return { version: 1, seq, threads }
}

/** 把游标 `id-12` / `cursor:12` / `12` 统一成数字；没有游标返回 null（=首次连接）。 */
export function regionCursorSeq(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  const matched = /(\d+)\s*$/.exec(raw)
  return matched ? Number(matched[1]) : null
}

/** 取 seq 大于游标的消息帧（跨线程，按 seq 正序），用于 event-stream 补投。 */
export function regionPendingFrames(threadsDoc, since, limit = 20) {
  const cursor = Number(since) || 0
  const rows = []
  for (const [threadId, list] of Object.entries(threadsDoc?.threads || {})) {
    for (const message of Array.isArray(list) ? list : []) {
      if (Number(message?.seq) > cursor) rows.push({ threadId, message })
    }
  }
  rows.sort((a, b) => (a.message.seq || 0) - (b.message.seq || 0))
  return rows.slice(0, Math.max(0, Math.min(50, Number(limit) || 20)))
}

/**
 * 一次事件流要写出的全部帧（含游标），本地 SSE 与云端整包共用同一份构造：
 * 两边帧内容不同就会出现"本地能收到回复、云上收不到"这种只在部署形态里复现的分裂。
 * resumed 只在没有游标的首连时为 false（那一次需要重读快照）。
 */
export function regionStreamPlan(threadsDoc, since) {
  const head = Number(threadsDoc?.seq) || 0
  const firstLook = since === null || since === undefined
  const pending = firstLook ? [] : regionPendingFrames(threadsDoc, since)
  const newest = pending.length ? Math.max(head, ...pending.map((row) => Number(row.message.seq) || 0)) : head
  return {
    head,
    frames: [
      { seq: head, frame: { ...regionHelloFrame(head), resumed: !firstLook } },
      ...pending.map((row) => ({ seq: Number(row.message.seq) || head, frame: { kind: 'message', threadId: row.threadId, message: row.message } })),
      { seq: newest, frame: regionPingFrame(newest) },
    ],
  }
}

/** 单帧的 event-stream 文本：id 行就是 seq，EventSource 会把它当 lastEventId 回传成 since。 */
export function regionFrameText(seq, frame) {
  const at = Number(seq) || 0
  return `id: id-${at}\ndata: ${JSON.stringify({ ...frame, cursor: `id-${at}` })}\n\n`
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
  const { path, method, body, user, readDoc, writeDoc, json, fail, respond, searchParams, callModel, site, regionDisabled = false } = deps
  /*
   * 站长封禁闸。它必须在**服务端**拦，而不是只把导航栏藏起来：
   * 自治区的界面是静态产物，任何人拿到 /region/index.html 都能直接打开，
   * 只在前端隐藏入口等于没关。410 是"这里以前有、现在站长撤了"，
   * 注入产物里的宿主脚本认出它就会把整块界面换成关停提示。
   */
  if (regionDisabled) return fail(410, '站长已关闭自治区', 'REGION_DISABLED')
  if (!user) return fail(401, '需要登录后使用自治区', 'login_required')

  const regionBots = async () => {
    const doc = await readDoc(REGION_DOC_KEYS.bots).catch(() => null)
    return (Array.isArray(doc?.bots) ? doc.bots : []).map(normalizeBot).filter(Boolean)
  }
  const threadsDoc = async () => normalizeThreadsDoc(await readDoc(REGION_DOC_KEYS.threads).catch(() => null))

  /** 追加消息并盖上全局递增 seq：seq 是 event-stream 补投帧的唯一游标，不能靠时间戳（同毫秒会撞）。 */
  async function appendThread(threadId, messages) {
    const doc = await threadsDoc()
    const base = Number(doc.seq) || 0
    const at = Date.now()
    const stamped = messages.map((item, index) => ({ ...item, seq: base + index + 1, at: item.at || at + index }))
    doc.seq = base + stamped.length
    doc.threads = { ...doc.threads, [threadId]: [...(doc.threads[threadId] || []), ...stamped].slice(-400) }
    await writeDoc(REGION_DOC_KEYS.threads, doc)
    return stamped
  }

  /** 快照行：每个 bot 带上会话尾，正在打开的那条给整页——上游靠这两个字段决定能否进入对话。 */
  async function snapshotRows(bots) {
    const want = Number(searchParams?.get('messages'))
    const tail = Number(searchParams?.get('tail')) || 20
    const opened = new Set(text(searchParams?.get('open'), 600).split(',').filter(Boolean))
    const doc = await threadsDoc()
    return bots.map((bot) => {
      const list = doc.threads[bot.threadId] || []
      const size = opened.has(bot.threadId) || opened.has(bot.id) ? Math.max(Number.isFinite(want) ? want : tail, 50) : (Number.isFinite(want) && want >= 0 ? want || tail : tail)
      if (size <= 0) return { ...bot, messages: [], hasMore: false }
      const page = threadPage(list, size)
      return { ...bot, messages: page.messages, hasMore: page.hasMore, ...(page.activeLeafId ? { activeLeafId: page.activeLeafId } : {}) }
    })
  }

  async function snapshotGroups() {
    const doc = await readDoc(REGION_DOC_KEYS.groups).catch(() => null)
    const groups = (Array.isArray(doc?.groups) ? doc.groups : []).map(normalizeGroup).filter(Boolean)
    const threads = await threadsDoc()
    return groups.map((group) => {
      const threadId = `thread_${group.id}`
      const page = threadPage(threads.threads[threadId] || [], 20)
      return { ...group, threadId, messages: page.messages, hasMore: page.hasMore }
    })
  }

  /** 让共屿模型运行时替自治区回话：角色、人设与本地历史一起进 system/messages。 */
  async function askModel(bot, threadId, prompt, sendId) {
    const memory = await readDoc(REGION_DOC_KEYS.memory).catch(() => null)
    const key = bot?.id || threadId
    const history = (Array.isArray(memory?.threads?.[key]) ? memory.threads[key] : []).slice(-12)
    const name = bot?.name || '自治区助手'
    /*
     * 模型不可达必须变成**一条看得见的回复**，而不是让异常冒出去：
     * 以前网络错误直接抛出，界面收到一个 500，用户那边就是"消息发出去石沉大海"。
     * 顺带把未处理拒绝挡住（一次失败会带走整个 worker 的其它请求）。
     */
    let answer = ''
    let failure = ''
    try {
      answer = text(await callModel({
        system: `你是自治区里的「${name}」。${bot?.role || ''}\n${bot?.soul || ''}\n只说你被赋予的角色该说的话；不确定就说不确定，不要编造。用与提问者相同的语言回答。`.slice(0, 4000),
        messages: [
          ...history.map((item) => ({ role: item.author === key || item.role === 'bot' ? 'assistant' : 'user', content: String(item.text || '') })),
          { role: 'user', content: prompt },
        ],
        maxTokens: 900,
      }) || '', 8000)
    } catch (error) {
      failure = text(error?.message || error, 200)
    }
    const at = Date.now()
    const rows = [
      wireMessage({ id: id('msg'), role: 'user', text: prompt, at, ...(sendId ? { sendId: text(sendId, 60) } : {}) }),
      wireMessage({ id: id('msg'), role: 'bot', text: answer || `（没有拿到回复${failure ? `：${failure}` : ''}。这轮不算你的问题，重试或换一个模型档位。）`, at: at + 1 }),
    ].filter(Boolean)
    const [, reply] = await appendThread(threadId, rows)
    return reply
  }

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
    /*
     * 上游 src/lib/session.ts:76 只认 `{kind:"session", id: string}`；
     * 以前的 `{signedIn:true,...}` 落不进这个分支，被当成 loopback（"这台机器不是主人"），
     * 云上因此一直显示「正在连接你的机器人…」。这里给出真会话：作用域给到 admin+client，
     * 会话 id 跟随共屿登录人，有效期给 24 小时。
     */
    const now = Date.now()
    return json({
      kind: 'session',
      id: text(user.id, 60) || 'coisle-owner',
      label: text(user.name || user.handle || '共屿站长', 80),
      email: text(user.email, 160),
      scopes: ['admin', 'client'],
      expiresAt: now + 24 * 3600 * 1000,
      reactor: `p_${text(user.id, 40) || 'owner'}`,
      pairing: false,
    })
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
    const since = text(searchParams?.get('since') || deps.lastEventId || body?.since || '0', 40)
    const cursor = Number(String(since).replace(/^id-/, '')) || 0
    /*
     * place-chat.ts:157 见到 `resumed !== true` 就重读一遍完整快照，而它每 3 秒重连一次
     * （FIRST_TRIES=3、RETRY_MS=[1,2,5,15]）。这条判活以前**永远**发 resumed:false，
     * 于是沙箱在无休止地重读快照——超时与"network error"类提示就是这么被催出来的。
     * 带游标回来的就是重连，必须给 resumed:true。
     */
    // 首次连接上游根本不带 since（place-chat.ts:138 只在有游标时才拼 &since），
    // 而零游标表示"一条帧都没消费过"——这两种都必须 resumed:false 才会触发首读。
    const rawCursor = String(searchParams?.get('since') || deps.lastEventId || body?.since || '').trim()
    const firstLook = !rawCursor || cursor === 0
    const hello = { ...regionHelloFrame(cursor), resumed: !firstLook }
    if (typeof respond === 'function') {
      return respond(200, regionStreamHeaders(), regionStreamFrames(cursor, [hello]).text)
    }
    // 没有流式能力的调用方（老测试、纯 JSON 客户端）仍然拿到可解析的整包
    return json({ frames: [hello], cursor: `id-${cursor + 1}`, mode: 'polling', capabilities: { streaming: false, reason: '该宿主未提供流式响应；界面按重连式读取' } })
  }

  if (path === '/region/api/events') {
    /*
     * 这一条是"机器人不回话"的真正落点。上游 store.tsx:1199 写得很清楚：
     * POST 的回执与 SSE 帧会赛跑，同一个 message.id 第二次到达时会被丢掉——
     * 所以把新消息按 seq 补投进 event-stream 是安全的（不会重复显示），
     * 而以前这里只有 hello+ping、**一帧消息都不投**，界面永远等不到回复。
     * 游标必须用消息自己的 seq 当 SSE id：以前统一 +1 自增，客户端回传的 since
     * 与文档里的 seq 不同源，重连时要么漏帧要么整段重放。
     */
    /*
     * EventSource 重连时把游标放在 **Last-Event-ID 请求头**里，不是 query 参数。
     * 以前只读 ?since，于是每一次自动重连都被当成"首次连接"（resumed:false），
     * 上游就会每 3 秒重读一遍完整快照——把主站接口打爆，也正是"自治区一开就卡"的样子。
     */
    const since = regionCursorSeq(searchParams?.get('since') || deps.lastEventId || searchParams?.get('lastEventId') || body?.since)
    const doc = await threadsDoc()
    const plan = regionStreamPlan(doc, since)
    const streamText = `retry: ${EMBED_POLL_RETRY_MS}\n\n` + plan.frames.map((item) => regionFrameText(item.seq, item.frame)).join('')
    if (typeof respond === 'function') {
      return respond(200, { ...regionStreamHeaders(), 'x-coisle-realtime': 'reconnect-polling' }, streamText)
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(20000, Number(searchParams?.get('waitMs')) || 1200)))
    return json({
      frames: plan.frames.map((item) => ({ ...item.frame, cursor: `id-${item.seq}` })),
      cursor: `id-${plan.head}`,
      mode: 'polling',
      capabilities: { streaming: false, reason: '该宿主未提供流式响应；界面按重连式读取' },
    })
  }

  if (path === '/region/api/bots') {
    const doc = await readDoc(REGION_DOC_KEYS.bots).catch(() => null)
    const bots = (Array.isArray(doc?.bots) ? doc.bots : []).map(normalizeBot).filter(Boolean)
    if (method === 'GET') return json({ bots: await snapshotRows(bots), groups: await snapshotGroups(), sections: [] })
    if (method === 'POST') {
      const bot = normalizeBot({ ...body, id: id('bot') })
      if (!bot) return fail(400, '机器人需要名字', 'NO_NAME')
      await writeDoc(REGION_DOC_KEYS.bots, { version: 1, bots: [...bots, bot] })
      return json({ bot: { ...bot, messages: [], hasMore: false }, paused: false })
    }
    return fail(405, '方法不允许')
  }

  /*
   * 会话整页：上游 chat-snapshot.ts:30 在点开短会话时会打这个接口。
   * 以前根本没有它，返回的是 catch-all 的 `{unavailable:true}`，界面拿不到 messages，
   * 于是"有机器人但打不开对话"。分页语义对齐上游 server/thread-history.ts:15。
   */
  const threadMatch = path.match(/^\/region\/api\/threads\/([^/]+)\/messages$/)
  if (threadMatch && method === 'GET') {
    const threadsDoc = normalizeThreadsDoc(await readDoc(REGION_DOC_KEYS.threads).catch(() => null))
    const threadId = decodeURIComponent(threadMatch[1])
    return json(threadPage(threadsDoc.threads[threadId] || [], searchParams?.get('limit') || 50, searchParams?.get('before') || ''))
  }
  if (threadMatch && method === 'POST') {
    const threadId = decodeURIComponent(threadMatch[1])
    const prompt = text(body?.text || body?.content, 8000)
    if (!prompt) return fail(400, '说点什么再发送', 'NO_MESSAGE')
    if (typeof callModel !== 'function') return fail(400, '尚未配置可用模型', 'NO_PROFILE')
    const bot = (await regionBots()).find((item) => item.threadId === threadId) || null
    const answer = await askModel(bot, threadId, prompt, body?.sendId)
    return json({ message: answer, threadId })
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
      /*
       * 上游 store.tsx:2346 只认这一种回执：`{message, threadId}` → dispatch messageAdded。
       * 以前回的是 `{messages:[{author,...}]}`，字段名对不上，界面收下响应却没有任何一条消息进状态，
       * 表现就是"发出去石沉大海"。threadId 也必须回，否则它不知道往哪条会话上挂。
       */
      const reply = await askModel(bot, bot.threadId, prompt, body?.sendId)
      return json({ message: reply, threadId: bot.threadId, engine: 'coisle' })
    }
    if (sub === 'read' || sub === 'interrupt') return json({ ok: true })
    // 需要子进程的操作在沙箱里明确拒绝，而不是假装成功
    return json({ ok: false, unavailable: true, reason: '自治区跑在浏览器沙箱的边缘函数里，不能启动本地引擎进程；对话执行已接共屿模型运行时，工程级执行请走桌面端或外部 agent 服务。' })
  }

  if (path === '/region/api/groups') {
    if (method === 'GET') return json({ groups: await snapshotGroups() })
    const doc = await readDoc(REGION_DOC_KEYS.groups).catch(() => null)
    const groups = (Array.isArray(doc?.groups) ? doc.groups : []).map(normalizeGroup).filter(Boolean)
    if (method === 'POST') {
      const group = normalizeGroup({ ...body, id: id('grp') })
      if (!group) return fail(400, '团队需要标题', 'NO_TITLE')
      await writeDoc(REGION_DOC_KEYS.groups, { version: 1, groups: [...groups, group] })
      return json({ group: { ...group, threadId: `thread_${group.id}`, messages: [], hasMore: false } })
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
    if (tail === '/messages' && method === 'GET') {
      const doc = await threadsDoc()
      return json(threadPage(doc.threads[`thread_${group.id}`] || [], searchParams?.get('limit') || 50, searchParams?.get('before') || ''))
    }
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
      const at = Date.now()
      const rows = [wireMessage({ id: id('msg'), role: 'user', text: prompt, at })]
      for (const member of roster) {
        let answer = ''
        let failure = ''
        try {
          answer = text(await callModel({
            system: `你是自治区团队「${group.title}」里的「${member.name}」。${member.role || ''}\n只从你的职责出发说 3 句以内，允许指出别人的漏洞；不确定就说不确定。用与提问者相同的语言回答。`.slice(0, 3000),
            messages: rows.slice(-8).map((item) => ({ role: item.role === 'user' ? 'user' : 'assistant', content: item.text })),
            maxTokens: 420,
          }) || '', 3000)
        } catch (error) {
          failure = text(error?.message || error, 160)
        }
        const line = answer || `（${member.name} 这一轮没跑通${failure ? `：${failure}` : ''}）`
        rows.push(wireMessage({ id: id('msg'), role: 'bot', text: line, at: at + rows.length }))
      }
      // 落到同一条会话线程里，实时流才投得出这一轮（以前只写 memory，事件流看不见）
      const saved = await appendThread(`thread_${group.id}`, rows.filter(Boolean))
      const memory = await readDoc(REGION_DOC_KEYS.memory).catch(() => null)
      const threads = { ...(memory?.threads || {}) }
      threads[group.id] = [...(Array.isArray(threads[group.id]) ? threads[group.id] : []), ...rows].slice(-200)
      await writeDoc(REGION_DOC_KEYS.memory, { ...(memory || {}), threads, updatedAt: new Date().toISOString() })
      return json({ messages: saved, threadId: `thread_${group.id}`, engine: 'coisle', roster: roster.map((item) => item.name) })
    }
    return json({ ok: false, unavailable: true, reason: '尚未配置可用模型，团队回合无法执行。' })
  }

  /*
   * 团队文件：上游 TeamFilesPage 直接读 `listing.entries.length`（TeamFilesPage.tsx:170），
   * 我们以前回 `{files:[]}` → entries 是 undefined → 点开就 TypeError。
   * 契约是 TeamFilesListing {path,entries,used,cap,uploadMax,admin}（shared/team-files.ts:20），
   * 内容接共屿真实笔记库，不是再造一个平行世界。
   */
  if (path === '/region/api/team-files') {
    const folder = text(searchParams?.get('path'), 200)
    const notes = site && typeof site.listNotes === 'function' ? await site.listNotes().catch(() => []) : []
    const prefix = folder ? folder.replace(/\/+$/, '') + '/' : ''
    const files = []
    const folders = new Set()
    for (const note of (Array.isArray(notes) ? notes : [])) {
      const rel = String(note.path || '')
      if (!rel.startsWith(prefix)) continue
      const rest = rel.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash >= 0) { folders.add(prefix + rest.slice(0, slash)); continue }
      files.push({
        name: text(rest || note.title || '未命名', 120),
        path: text(rel, 200),
        kind: 'file',
        size: Number(note.size) || String(note.content || '').length,
        modifiedAt: Date.parse(note.updated || '') || Date.now(),
        canDelete: true,
        mine: true,
      })
    }
    const entries = [
      ...[...folders].sort().map((path) => ({ name: path.split('/').filter(Boolean).pop(), path, kind: 'folder', size: 0, modifiedAt: 0, canDelete: false, mine: false })),
      ...files.sort((a, b) => b.modifiedAt - a.modifiedAt),
    ].slice(0, 300)
    return json({ path: folder, entries, used: files.length, cap: 300, uploadMax: 2 * 1024 * 1024, admin: true })
  }

  /*
   * 站内文件进自治区：契约来自上游 TeamFilesPage.tsx:29
   *   fileUrl = `${BASE}/file?path=…[&download=1]`，文件夹点击后按 ?path= 重新列目录（:137）。
   * 内容就是共屿笔记库本身——自治区不再维护一份平行文件世界。
   */
  if (path === '/region/api/team-files/file') {
    const target = text(searchParams?.get('path'), 200)
    if (!target) return fail(400, '先说明要打开哪个文件', 'NO_PATH')
    if (!site || typeof site.readNote !== 'function') return fail(404, '自治区未接上站点笔记库', 'NO_SITE_BRIDGE')
    const note = await site.readNote({ path: target }).catch(() => null)
    if (!note) return fail(404, '这份笔记不存在', 'NOT_FOUND')
    // 上游把这个 URL 直接喂给文本/图片预览（previewKind），所以回**文件本身**而不是 JSON 信封，
    // 否则预览区会显示一串花括号。
    const body = String(note.content || '')
    const headers = { 'content-type': 'text/markdown; charset=utf-8' }
    if (searchParams?.get('download')) headers['content-disposition'] = `attachment; filename="${encodeURIComponent(text(note.title, 120) || 'note.md')}"`
    if (typeof respond === 'function') return respond(200, headers, body)
    return json({ path: target, content: body, title: text(note.title, 160), updated: note.updated || '' })
  }

  // 上游要的是 rows（inbox.ts:66 用 Array.isArray(view.rows) 判定）；给 items 会让收件箱永久空转
  if (path === '/region/api/inbox') return json({ rows: [], anchor: null, botId: null })

  // 用量面板要 groupBy/groups（UsageSection.tsx:40），给它 {usage:{...}} 会让它 map undefined
  if (path === '/region/api/usage') return json({ groupBy: 'user', groups: [], caps: null })

  // 主题历史面板读 items.length；缺键即崩
  if (path === '/region/api/themes/history') return json({ items: [] })

  /*
   * 技能库：上游真正打的是 /api/skills-library（SkillsSection.tsx:67），不是 /api/skills。
   * 字段按 wire.ts:932 SkillsLibrarySkillWire 逐个给齐——这一轮的教训就是别再少给键，
   * 少一个键不是报错，是面板安静地什么都不显示。内容接共屿自己的技能库。
   */
  if (path === '/region/api/skills-library') {
    const skills = site && typeof site.listSkills === 'function' ? await site.listSkills().catch(() => []) : []
    return json({
      skills: (Array.isArray(skills) ? skills : []).slice(0, 60).map((item) => ({
        name: text(item.name, 60),
        description: text(item.description, 200),
        source: text(item.source, 40),
        enabled: item.enabled !== false,
        everyBot: false,
        tags: [text(item.kind, 40), 'coisle'].filter(Boolean),
        version: null,
        importedAt: text(item.createdAt, 40) || new Date().toISOString(),
        license: text(item.license, 80),
        warnings: [],
        assignedBots: [],
      })).filter((item) => item.name),
    })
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
    // 引擎清单：bot 的 modelSelection.instanceId 指向这一台，返回空表会让引擎状态栏无处可查。
    // 这里如实说明它是"共屿站点模型"，不是本地 CLI 引擎。
    '/region/api/instances': () => ({
      instances: [{
        instanceId: 'coisle',
        driverKind: 'api',
        displayName: '共屿模型',
        models: { default: 'coisle', options: [{ id: 'coisle', label: '共屿站点模型' }] },
        snapshot: { state: 'available', authenticated: true },
      }],
    }),
    '/region/api/cli-candidates': () => ({ candidates: [], unavailable: true }),
    // 表里只能放**载荷**：外层已经 json() 过一次，项内再套一次会让云端拿到
    // JSON.stringify(Response) = {}，客户端读不到任何字段（主题/公告/通知全废就是这么来的）。
    '/region/api/themes': () => ({ themes: [], active: 'coisle' }),
    '/region/api/sidebar-sections': () => ({ sections: [] }),
    '/region/api/announcements': () => ({ announcements: [] }),
    '/region/api/notifications': () => ({ notifications: [] }),
    '/region/api/files': () => emptyList('files'),
    '/region/api/skills': () => emptyList('skills'),
    '/region/api/mcp/servers': () => emptyList('servers'),
    '/region/api/connectors': () => emptyList('connectors'),
    /*
     * 上游用 snapshotArrays(answer, "routines", "runs") 逐个校验必需数组，
     * 少一个键就抛 `Invalid snapshot: runs is not a list`，整个水合被打回无限重试——
     * 云上实测 console 里连刷 6 条同样的 warn，界面上却什么都不显示。
     */
    '/region/api/routines': () => ({ routines: [], runs: [] }),
    '/region/api/webhooks': () => ({
      webhooks: [],
      attempts: [],
      // WebhookIngressStatus 是对象，不是数组：给错形状会连带这块面板崩
      ingress: { available: false, baseUrl: '', error: '共屿自治区没有常驻接收端，webhook 入口未开放' },
    }),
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
