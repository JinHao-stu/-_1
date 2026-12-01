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
    apiKeyPresent: Boolean(source.apiKey) || source.apiKeyPresent === true,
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
  return { ...next, hasKey: Boolean(config?.apiKeyPresent), apiKey: null }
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
  const { path, method, body, user, readDoc, writeDoc, json, fail, searchParams } = deps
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

  if (path === '/region/api/auth/session') {
    return json({ signedIn: true, user: { id: text(user.id, 60), name: text(user.name || user.handle || '共屿用户', 80), email: text(user.email, 160) }, pairing: false })
  }
  if (path === '/region/api/auth/logout' && method === 'POST') return json({ ok: true, note: '自治区跟随共屿登录状态' })

  if (path === '/region/api/config') {
    const current = normalizeRegionConfig(await readDoc(REGION_DOC_KEYS.config).catch(() => null))
    if (method === 'GET') return json(publicRegionConfig({ ...current, apiKeyPresent: Boolean(current.apiKeyPresent) }))
    if (method === 'PUT' || method === 'POST') {
      const next = normalizeRegionConfig({ ...current, ...body, updatedAt: new Date().toISOString() })
      // 明文密钥只在写入时接受，读取永远脱敏
      if (typeof body?.apiKey === 'string' && body.apiKey.trim()) next.apiKeyPresent = true
      else if (body && 'apiKey' in body && !body.apiKey) next.apiKeyPresent = false
      await writeDoc(REGION_DOC_KEYS.config, next)
      return json(publicRegionConfig(next))
    }
    return fail(405, '方法不允许')
  }

  // 实时事件：边缘函数没有常驻连接，这里做「带游标的长轮询」，一次最多挂 20 秒。
  if (path === '/region/api/events') {
    const since = text(searchParams?.get('since') || body?.since || '0', 40)
    const cursor = Number(String(since).replace('cursor:', '')) || 0
    await new Promise((resolve) => setTimeout(resolve, Math.min(20000, Number(searchParams?.get('waitMs')) || 1200)))
    return json({ frames: [], cursor: `cursor:${cursor}`, mode: 'polling', capabilities: { streaming: false, reason: '云端单次请求 60 秒上限，改用轮询' } })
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
    // 需要子进程的操作在沙箱里明确拒绝，而不是假装成功
    return json({ ok: false, unavailable: true, reason: '自治区跑在浏览器沙箱的边缘函数里，不能启动本地引擎进程。工程级执行请走桌面端或外部 agent 服务。' })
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
    if (tail === '/messages' && method === 'POST') {
      // 团队发言在自治区内先落自己的文档；真正的多智能体编排是下一片要接的能力
      const memory = await readDoc(REGION_DOC_KEYS.memory).catch(() => null)
      const list = Array.isArray(memory?.messages) ? memory.messages : []
      const entry = { id: id('msg'), groupId: group.id, author: text(body?.author || user.id, 60), text: text(body?.text || body?.content, 8000), at: new Date().toISOString() }
      await writeDoc(REGION_DOC_KEYS.memory, { ...memory || {}, messages: [...list, entry].slice(-400) })
      return json({ message: entry })
    }
    return json({ ok: false, unavailable: true, reason: '该操作需要常驻队列或本地引擎，当前沙箱不提供。' })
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
    '/region/api/inbox': () => json({ items: [] }),
    '/region/api/usage': () => json({ usage: { requests: 0, tokens: 0 } }),
    '/region/api/files': () => emptyList('files'),
    '/region/api/team-files': () => emptyList('files'),
    '/region/api/skills': () => emptyList('skills'),
    '/region/api/mcp/servers': () => emptyList('servers'),
    '/region/api/connectors': () => emptyList('connectors'),
    '/region/api/routines': () => emptyList('routines'),
    '/region/api/webhooks': () => emptyList('webhooks'),
    '/region/api/fleet': () => emptyList('machines'),
    '/region/api/license': () => json({ status: 'private', note: '私有部署，无厂商授权检查' }),
    '/region/api/diagnostics/launch': () => json({ ok: true, mode: 'embedded' }),
  }
  if (EMPTY_SHAPES[path]) return EMPTY_SHAPES[path]()

  if (path.startsWith('/region/api/')) {
    return json({ ok: false, unavailable: true, path, reason: '自治区未实现该接口；界面可继续，功能需在桌面端或外部 agent 服务里提供。' })
  }
  return null
}
