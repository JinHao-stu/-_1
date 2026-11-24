import { application } from '../functions/routes.mjs'
import { pickSpeakers, parseToolCall, executeTool, parseRouting, routingKeys, leadMember, buildRoutingPrompt } from '../functions/teamchat.mjs'
import { normalizeTeam } from '../functions/teams.mjs'
import { matchIntent, parseAction, runIntentKey } from '../app/src/lib/intents.js'
import { buildPath } from '../functions/signals.mjs'

class Query {
  constructor(rows) {
    this.rows = rows
    this.table = ''
    this.op = 'select'
    this.filters = []
    this.payload = null
    this.limitN = Infinity
  }

  from(table) { this.table = table; return this }
  select() { this.op = 'select'; return this }
  eq(key, value) { this.filters.push([key, value]); return this }
  limit(n) { this.limitN = n; return this }
  insert(row) { this.op = 'insert'; this.payload = row; return this }
  insertIfAbsent(row) { this.op = 'insertIfAbsent'; this.payload = row; return this }
  update(patch) { this.op = 'update'; this.payload = patch; return this }

  run() {
    const match = (row) => this.filters.every(([k, v]) => row[k] === v)
    const primaryKeys = {
      coisle_docs: ['owner_id', 'doc_key'],
      coisle_api_usage: ['owner_id', 'period'],
    }
    const pk = primaryKeys[this.table]
    if (!pk) return { data: null, error: { code: 'unknown_table' } }
    if (this.op === 'select') {
      return { data: this.rows.filter(match).slice(0, this.limitN).map((r) => ({ ...r })), error: null }
    }
    if (this.op === 'insert' || this.op === 'insertIfAbsent') {
      const row = this.payload
      const exists = this.rows.some((r) => pk.every((key) => r[key] === row[key]))
      if (exists) {
        return this.op === 'insertIfAbsent'
          ? { data: [], error: null }
          : { data: null, error: { code: 'duplicate' } }
      }
      this.rows.push({ ...row })
      return { data: [row], error: null }
    }
    if (this.op === 'update') {
      const updated = []
      for (const row of this.rows) {
        if (!match(row)) continue
        Object.assign(row, this.payload)
        updated.push({ ...row })
      }
      return { data: updated, error: null }
    }
    return { data: null, error: { code: 'unsupported' } }
  }

  then(resolve, reject) {
    try { resolve(this.run()) } catch (error) { reject(error) }
  }
}

const rows = []
const db = { from: (table) => new Query(rows).from(table) }
const envMap = {}
const handle = application({
  db,
  requireUser: (ctx) => {
    if (!ctx.user) throw new Error('login_required')
    return ctx.user
  },
  BackendError: class BackendError extends Error {},
  getEnv: (name) => envMap[name],
})

function ctx(path, { method = 'GET', body, user } = {}) {
  const request = new Request(`https://example.test/functions/v1/app${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { request, user }
}

const results = []
async function check(name, path, opts, expectStatus, verify) {
  const response = await handle(ctx(path, opts))
  let data = null
  try { data = await response.clone().json() } catch { data = null }
  const ok = response.status === expectStatus && (!verify || verify(data))
  results.push({ name, status: response.status, expected: expectStatus, ok, data: ok ? undefined : data })
  return data
}

async function chatRaw(user, body = {}) {
  const response = await handle(ctx('/api/chat', { user, method: 'POST', body }))
  return { status: response.status, text: await response.text() }
}

await check('health', '/api/health', {}, 200, (d) => d.cloud === true)
await check('auth required', '/api/vault', {}, 401, (d) => d.code === 'login_required')
const user = { id: 'u1', name: 'Test', picture: '' }
await check('me', '/api/me', { user }, 200, (d) => d.user.id === 'u1')
await check('config', '/api/config', { user }, 200, (d) => d.cloud && Array.isArray(d.profiles))
await check('save config', '/api/config', { user, method: 'PUT', body: { profiles: [{ id: 'p1', name: 'Mine', type: 'openai', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test-1234', model: 'gpt-4o-mini' }], prefs: { temperature: 0.4 } } }, 200, (d) => d.profiles[0].apiKey.includes('••') && d.profiles[0].hasKey)
await check('vault seeded', '/api/vault', { user }, 200, (d) => d.notes.length >= 5 && d.stats.notes === d.notes.length)
await check('note create', '/api/vault/note', { user, method: 'POST', body: { title: '云端测试', folder: '测试', content: '# 云端测试\n\n链接 [[主页]]' } }, 200, (d) => d.path === '测试/云端测试.md')
await check('note update', '/api/vault/note', { user, method: 'PUT', body: { path: '测试/云端测试.md', content: '# 更新\n\n[[双链]]' } }, 200, (d) => d.path === '测试/云端测试.md')
await check('vault links', '/api/vault', { user }, 200, (d) => d.notes.some((n) => n.path === '测试/云端测试.md' && n.links.some((l) => l.target === '双链')))
await check('note read', '/api/vault/note?path=' + encodeURIComponent('测试/云端测试.md'), { user }, 200, (d) => d.content.includes('更新'))
await check('note delete', '/api/vault/note', { user, method: 'DELETE', body: { path: '测试/云端测试.md' } }, 200, (d) => d.trashed === true)
await check('cards', '/api/cards', { user }, 200, (d) => d.cards.length > 0 && d.stats.total === d.cards.length)
await check('cards review', '/api/cards/review', { user, method: 'POST', body: { id: 'seed_1', grade: 3 } }, 200, (d) => d.card.srs.reps === 1)
await check('experiences', '/api/experiences', { user }, 200, (d) => d.cards.length === 2)
await check('experience create', '/api/experiences', { user, method: 'POST', body: { title: '测试经验', solution: '先验证再发布' } }, 200, (d) => d.status === 'candidate')
await check('skills create', '/api/skills', { user, method: 'POST', body: { name: '测试技能', instructions: '做一件事' } }, 200, (d) => d.id)
await check('skills list', '/api/skills', { user }, 200, (d) => d.skills.length === 1)
await check('plugins', '/api/plugins', { user }, 200, (d) => Array.isArray(d.plugins))
await check('conversations empty', '/api/conversations', { user }, 200, (d) => d.conversations.length === 0)
await check('save conversation', '/api/conversations/c1', { user, method: 'PUT', body: { title: '会话', messages: [{ role: 'user', content: 'hi' }] } }, 200, (d) => d.id === 'c1')
await check('memory add', '/api/memory', { user, method: 'POST', body: { text: '一条记忆' } }, 200, (d) => d.id)
await check('runs add', '/api/runs', { user, method: 'POST', body: { question: '为什么' } }, 200, (d) => d.id)
await check('chat no profile', '/api/chat', { user: { id: 'u3', name: 'New' }, method: 'POST', body: {} }, 400, (d) => d.code === 'NO_PROFILE')
await check('agent no profile', '/api/agent', { user: { id: 'u3', name: 'New' }, method: 'POST', body: { message: 'hi' } }, 400, (d) => d.code === 'NO_PROFILE')

// chat with site default but unreachable upstream must return an error event, not crash
envMap.COISLE_DEFAULT_API_KEY = 'sk-site'
envMap.COISLE_DEFAULT_MODEL = 'gpt-4o-mini'
envMap.COISLE_DEFAULT_BASE_URL = 'http://127.0.0.1:9/v1'
await check('config sees site profile', '/api/config', { user: { id: 'u2' } }, 200, (d) => d.profiles.some((p) => p.id === 'site-default'))
await check('agent empty message', '/api/agent', { user: { id: 'u2' }, method: 'POST', body: { message: '  ' } }, 400, (d) => d.code === 'NO_MESSAGE')

await check('site policy defaults', '/api/admin/site/policy', { user }, 200, (d) => d.policy?.enabled === true && d.policy?.limits?.dailyRequests > 0)
await check('site policy pause', '/api/admin/site/policy', { user, method: 'PUT', body: { enabled: false } }, 200, (d) => d.policy?.enabled === false)
await check('site chat blocked when paused', '/api/chat', { user: { id: 'u2' }, method: 'POST', body: {} }, 403, (d) => d.code === 'site_api_disabled')
await check('site policy resume', '/api/admin/site/policy', {
  user,
  method: 'PUT',
  body: { enabled: true, ownerBypass: true, limits: { dailyRequests: 1, dailyTokens: 0, monthlyTokens: 0 } },
}, 200, (d) => d.policy?.enabled === true && d.policy?.limits?.dailyRequests === 1)

const firstSiteChat = await chatRaw({ id: 'u2' })
results.push({
  name: 'site chat first request',
  status: firstSiteChat.status,
  expected: 200,
  ok: firstSiteChat.status === 200 && firstSiteChat.text.includes('"type":"error"'),
  data: firstSiteChat.status === 200 ? undefined : firstSiteChat.text.slice(0, 300),
})
await check('site chat quota exceeded', '/api/chat', { user: { id: 'u2' }, method: 'POST', body: {} }, 429, (d) => d.code === 'quota_exceeded' && Boolean(d.resetAt))
const ownerChat = await chatRaw(user, { profileId: 'site-default' })
results.push({
  name: 'site owner bypass',
  status: ownerChat.status,
  expected: 200,
  ok: ownerChat.status === 200 && ownerChat.text.includes('"type":"error"'),
  data: ownerChat.status === 200 ? undefined : ownerChat.text.slice(0, 300),
})
await check('admin site usage', '/api/admin/site', { user }, 200, (d) => d.usage?.daily?.requests >= 2 && d.usage?.top?.length >= 1)

await check('plan seeded', '/api/plan', { user }, 200, (d) => Array.isArray(d.courses) && Array.isArray(d.assignments) && d.today?.date)
await check('plan save', '/api/plan', {
  user,
  method: 'PUT',
  body: {
    plan: {
      courses: [{ name: '高数', weekday: 1, start: '08:00', end: '09:40', location: 'A101' }],
      assignments: [{ title: '实验报告', course: '高数', due: '2026-12-01' }],
    },
  },
}, 200, (d) => d.courses[0]?.name === '高数' && d.assignments[0]?.status === 'todo')
await check('plan import', '/api/plan/import', {
  user,
  method: 'POST',
  body: { items: [{ kind: 'todo', text: '复习线代' }, { kind: 'assignment', title: '读书笔记', course: '高数', due: '2026-12-03' }] },
}, 200, (d) => d.imported?.todos === 1 && d.todos.some((t) => t.text === '复习线代'))
await check('signals contract', '/api/signals', { user }, 200, (d) => d && Array.isArray(d.signals) && Array.isArray(d.path?.steps) && d.path?.summary && typeof d.path.summary.due === 'number')
await check('canvas seeded', '/api/canvas', { user }, 200, (d) => Array.isArray(d.nodes) && d.nodes.length === 0)
await check('canvas save', '/api/canvas', {
  user,
  method: 'PUT',
  body: {
    canvas: {
      nodes: [
        { id: 'n1', kind: 'note', title: '线代笔记', x: 12.6, y: -8, path: '数学/线代.md' },
        { id: 'n2', kind: 'card', title: '秩的定义', x: 300, y: 40, cardId: 'c1' },
      ],
      edges: [{ id: 'e1', from: 'n1', to: 'n2' }, { id: 'e2', from: 'n1', to: 'missing' }],
      view: { x: 10, y: 20, zoom: 1.2 },
    },
  },
}, 200, (d) => d.nodes.length === 2 && d.nodes[0].x === 13 && d.edges.length === 1 && d.edges[0].from === 'n1' && d.view.zoom === 1.2)
await check('canvas persists', '/api/canvas', { user }, 200, (d) => d.nodes.length === 2 && d.edges.length === 1 && d.nodes[1].kind === 'card')
await check('workflows seeded', '/api/workflows', { user }, 200, (d) => Array.isArray(d.workflows) && d.workflows.length >= 3)
await check('workflow save', '/api/workflows', {
  user,
  method: 'PUT',
  body: {
    workflows: [{
      name: '自定义精读',
      desc: '测试用',
      steps: [{ kind: 'read', title: '通读', prompt: '先通读全文' }, { kind: 'note', title: '记笔记', prompt: '写出三条要点' }],
    }],
  },
}, 200, (d) => d.workflows.length === 1 && d.workflows[0].steps.length === 2 && d.workflows[0].steps[0].kind === 'read')
await check('workflow persists', '/api/workflows', { user }, 200, (d) => d.workflows.length === 1 && d.workflows[0].name === '自定义精读')
await check('mcp empty', '/api/mcp', { user }, 200, (d) => Array.isArray(d.servers) && d.servers.length === 0)
const mcpImport = await check('mcp import claude config', '/api/mcp/import', {
  user,
  method: 'POST',
  body: {
    config: {
      mcpServers: {
        fs: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/notes'], env: { TOKEN: 'secret-value' } },
        remote: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer abc' } },
      },
    },
  },
}, 200, (d) => d.imported === 2 && d.servers.length === 2 && d.servers.every((s) => s.env === undefined && s.headers === undefined))
const mcpId = mcpImport?.servers?.find((s) => s.name === 'fs')?.id
await check('mcp secrets masked', '/api/mcp', { user }, 200, (d) => d.servers.find((s) => s.name === 'fs')?.envKeys?.includes('TOKEN') && d.servers.find((s) => s.name === 'fs')?.hasSecrets === true)
await check('mcp toggle', `/api/mcp/${encodeURIComponent(mcpId || '')}`, { user, method: 'PATCH', body: { enabled: false } }, 200, (d) => d.enabled === false)
await check('mcp duplicate skipped', '/api/mcp/import', { user, method: 'POST', body: { config: { mcpServers: { fs: { command: 'npx' } } } } }, 400, (d) => String(d.error || d.message || '').includes('已存在'))
await check('mcp delete', `/api/mcp/${encodeURIComponent(mcpId || '')}`, { user, method: 'DELETE' }, 200, (d) => d.deleted === true)
const other = { id: 'u2', name: 'Other' }
const communityPost = await check('community publish', '/api/community/publish', {
  user,
  method: 'POST',
  body: { card: { title: '社区跨用户测试', domain: '测试', solution: '换个人也能看到就算通过' }, authorName: '测试作者' },
}, 200, (d) => d.created === true && Boolean(d.post?.id) && Boolean(d.post?.authorMark) && d.post.authorId === undefined)
const communityPostId = communityPost?.post?.id || ''
await check('community visible to other user', '/api/community?sort=new', { user: other }, 200, (d) => d.posts.some((p) => p.id === communityPostId && p.mine === false && p.author === '测试作者'))
await check('community self vote blocked', `/api/community/${encodeURIComponent(communityPostId)}/vote`, { user, method: 'POST', body: { helpful: true } }, 400)
await check('community vote by other', `/api/community/${encodeURIComponent(communityPostId)}/vote`, { user: other, method: 'POST', body: { helpful: true } }, 200, (d) => d.helpful === 1 && d.myVote === 1)
await check('community import by other', `/api/community/${encodeURIComponent(communityPostId)}/import`, { user: other, method: 'POST' }, 200, (d) => d.added === 1 && d.cards.some((c) => c.title === '社区跨用户测试'))
await check('community stats', '/api/community', { user: other }, 200, (d) => d.stats.posts >= 1 && d.stats.helpful >= 1 && d.stats.imports >= 1)
await check('community delete forbidden', `/api/community/${encodeURIComponent(communityPostId)}`, { user: other, method: 'DELETE' }, 403)
await check('community delete by author', `/api/community/${encodeURIComponent(communityPostId)}`, { user, method: 'DELETE' }, 200, (d) => d.deleted === true)
await check('community empty after delete', '/api/community', { user: other }, 200, (d) => d.posts.every((p) => p.id !== communityPostId))
const teamsForChat = await check('teams for chat', '/api/teams', { user }, 200, (d) => d.teams.length > 0)
const chatTeamId = teamsForChat?.teams?.[0]?.id || ''
await check('team chat empty', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user }, 200, (d) => Array.isArray(d.chat?.messages) && d.chat.messages.length === 0)
await check('team chat empty message rejected', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user, method: 'POST', body: { message: '' } }, 400, (d) => d.code === 'NO_MESSAGE')
await check('team chat clear', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user, method: 'DELETE' }, 200, (d) => d.chat.messages.length === 0)
const mentionSpeakers = pickSpeakers({ members: [{ name: '甲', role: 'a' }, { name: '乙', role: 'b' }, { name: '丙', role: 'c' }] }, '@乙 你怎么看')
results.push({ name: 'teamchat mention routing', status: 200, expected: 200, ok: mentionSpeakers.length === 1 && mentionSpeakers[0].name === '乙' })
const toolCall = parseToolCall('TOOL_CALL: search_knowledge | 罗尔定理')
const toolResult = executeTool(toolCall, { experiences: [{ title: '罗尔定理', solution: '闭连开导端等值' }] })
results.push({ name: 'teamchat tool retrieval', status: 200, expected: 200, ok: toolCall?.query === '罗尔定理' && toolResult.hits === 1 })
const i1 = matchIntent('新建笔记：梯度下降')
const i2 = matchIntent('搜索笔记：罗尔')
const i3 = matchIntent('记个待办：读论文')
const i4 = matchIntent('打开伴学计划')
results.push({
  name: 'assistant intent control',
  status: 200,
  expected: 200,
  ok: i1?.target === 'vault' && i1?.payload?.create === '梯度下降'
    && i2?.payload?.q === '罗尔' && i2?.payload?.search === true
    && i3?.target === 'plan' && i3?.payload?.text === '读论文'
    && i4?.target === 'plan',
})
results.push({ name: 'assistant intent no false positive', status: 200, expected: 200, ok: matchIntent('今天还剩什么？') === null })
const act = parseAction('ACTION: add_todo | 写周报\n已经放进待办。')
const actRun = runIntentKey(act?.key, act?.arg)
results.push({ name: 'assistant llm action protocol', status: 200, expected: 200, ok: act?.key === 'add_todo' && actRun?.payload?.text === '写周报' && actRun?.target === 'plan' })
await check('teams presets', '/api/teams', { user }, 200, (d) => d.presets?.length >= 3)
const createdTeam = await check('team create', '/api/teams', {
  user,
  method: 'POST',
  body: { name: '测试团', goal: '验证协作', members: [{ name: '甲', role: '分析', instructions: '只做分析' }] },
}, 200, (d) => d.team?.name === '测试团' && d.team.members.length === 1)
const teamId = createdTeam?.team?.id
await check('team patch', `/api/teams/${encodeURIComponent(teamId || '')}`, {
  user,
  method: 'PATCH',
  body: { goal: '更新后的目标' },
}, 200, (d) => d.team?.goal === '更新后的目标')
await check('team run needs task', '/api/teams/run', {
  user,
  method: 'POST',
  body: { teamId, task: '   ' },
}, 400, (d) => d.code === 'NO_TASK')
await check('team delete', `/api/teams/${encodeURIComponent(teamId || '')}`, { user, method: 'DELETE' }, 200, (d) => d.deleted === true)

await check('social init', '/api/social', { user }, 200, (d) => d.stars === 0 && d.starred === false)
await check('social star', '/api/social/star', { user, method: 'POST', body: {} }, 200, (d) => d.starred === true && d.stars === 1 && Boolean(d.ticket))
await check('social cross-device count', '/api/social', { user: { id: 'u5' } }, 200, (d) => d.stars === 1 && d.starred === false)
await check('social unstar', '/api/social/star', { user, method: 'POST', body: {} }, 200, (d) => d.starred === false && d.stars === 0 && Boolean(d.ticket))
await check('social rating invalid', '/api/social/rating', { user, method: 'POST', body: { value: 9 } }, 400, (d) => d.code === 'BAD_RATING')
await check('social rating', '/api/social/rating', { user, method: 'POST', body: { value: 4 } }, 200, (d) => d.rating?.mine === 4 && d.rating.count === 1 && d.rating.average === 4)
await check('social rating update', '/api/social/rating', { user, method: 'POST', body: { value: 5 } }, 200, (d) => d.rating?.mine === 5 && d.rating.count === 1 && d.rating.average === 5)
await check('donate get', '/api/social/donate', { user }, 200, (d) => d.donate?.enabled === false)
await check('donate bad qr', '/api/social/donate', {
  user,
  method: 'PUT',
  body: { enabled: true, qr: 'javascript:alert(1)' },
}, 400, (d) => d.code === 'BAD_QR')
await check('donate save', '/api/social/donate', {
  user,
  method: 'PUT',
  body: { enabled: true, title: '咖啡', qr: 'https://example.com/qr.png' },
}, 200, (d) => d.donate?.enabled === true && d.donate.qr.includes('example.com'))

// openbot 式专家团调度：点名、@everyone、lead 路由 JSON、主 agent 回落与团队约定
{
  const members = [
    { id: 'a', name: '甲', role: 'r1', instructions: 'x' },
    { id: 'b', name: '乙', role: 'r2', instructions: 'y' },
    { id: 'c', name: '丙', role: 'r3', instructions: 'z' },
  ]
  const team = { name: 'T', members, leadAgentId: 'b', instructions: '只讲证据分层。' }
  const everyone = pickSpeakers(team, '@everyone 你们都说说')
  results.push({ name: 'teamchat everyone mention', status: 200, expected: 200, ok: everyone.length === 3 })
  const chained = pickSpeakers(team, '@甲 和 @丙 怎么看')
  results.push({ name: 'teamchat chained mentions', status: 200, expected: 200, ok: chained.length === 2 && chained[0].id === 'a' })
  results.push({ name: 'teamchat no mention needs routing', status: 200, expected: 200, ok: pickSpeakers(team, '随便聊聊').length === 0 })
  const keys = routingKeys(team)
  const routed = parseRouting('好的：{"agents":["m3","m1"]}', team, keys)
  results.push({ name: 'teamchat routing json parse', status: 200, expected: 200, ok: routed.length === 2 && routed[0].id === 'c' })
  results.push({ name: 'teamchat routing idle', status: 200, expected: 200, ok: parseRouting('{"idle":true}', team, keys).length === 0 })
  results.push({ name: 'teamchat routing garbage fails open', status: 200, expected: 200, ok: parseRouting('我不确定', team, keys) === null && leadMember(team).id === 'b' })
  results.push({ name: 'teamchat lead fallback', status: 200, expected: 200, ok: leadMember({ members, leadAgentId: '' }).id === 'a' })
  const prompt = buildRoutingPrompt(team, { history: [], message: 'hi', keys })
  results.push({ name: 'teamchat routing prompt opaque keys', status: 200, expected: 200, ok: prompt.includes('m1=甲') && prompt.includes('只讲证据分层') && !prompt.includes('"id":"a"') })
  const norm = normalizeTeam({ name: 'N', members, leadAgentId: 'ghost', instructions: 'x'.repeat(5000) })
  results.push({ name: 'team norm lead fallback + instructions cap', status: 200, expected: 200, ok: norm.leadAgentId === 'a' && norm.instructions.length === 2000 })
}

// 自适应路径：到期/薄弱/转化/新材料四类步骤由真实闪卡与笔记状态推出
{
  const now = new Date('2026-11-24T10:00:00Z')
  const dueCardPath = buildPath({
    cards: [
      { id: 'a', tags: ['高数'], notePath: '数学/极限.md', srs: { due: '2026-11-20', lapses: 3, reps: 5 } },
      { id: 'b', tags: ['高数'], notePath: '数学/极限.md', srs: { due: '2026-11-30', lapses: 2, reps: 4 } },
    ],
    notes: [{ path: '化学/键.md', title: '化学键', mtime: '2026-11-23T00:00:00Z' }],
  }, now)
  const review = dueCardPath.steps.find((s) => s.kind === 'review')
  const teach = dueCardPath.steps.find((s) => s.kind === 'teach')
  const consolidate = dueCardPath.steps.find((s) => s.kind === 'consolidate')
  results.push({
    name: 'adaptive path review + teach + consolidate',
    status: 200,
    expected: 200,
    ok: review?.action?.payload?.topic === '高数'
      && review?.action?.view === 'cards'
      && teach?.topic === '高数'
      && teach?.action?.view === 'chat'
      && consolidate?.action?.payload?.generateFor === '化学/键.md'
      && consolidate?.action?.view === 'cards',
  })
  results.push({
    name: 'adaptive path mastery floors at zero',
    status: 200,
    expected: 200,
    ok: dueCardPath.topics.every((t) => t.mastery >= 0 && t.mastery <= 1) && dueCardPath.summary.due === 1,
  })
  const calmPath = buildPath({
    cards: [{ id: 'c', tags: ['物理'], srs: { due: '2026-12-30', lapses: 0, reps: 6 } }],
    notes: [],
  }, now)
  results.push({ name: 'adaptive path no due means no review step', status: 200, expected: 200, ok: !calmPath.steps.some((s) => s.kind === 'review') && calmPath.summary.mastered === 1 })
  const bootstrap = buildPath({ cards: [], notes: [] }, now)
  results.push({ name: 'adaptive path bootstrap on empty library', status: 200, expected: 200, ok: bootstrap.steps.length === 1 && bootstrap.steps[0].kind === 'bootstrap' && bootstrap.steps[0].action.view === 'vault' })
}

let failed = 0
for (const r of results) {
  if (!r.ok) failed += 1
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} (${r.status}/${r.expected})${r.ok ? '' : ' ' + JSON.stringify(r.data).slice(0, 500)}`)
}
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
