// 与 COISLE 服务通信的最小客户端：本地走 Vite 代理，云端走站点 Function。
// 第三方密钥只保存在服务端，浏览器从不持有。

// 部署包默认就是云端版；本地地址或显式 ?local 走本地服务。
const LOCAL_HOST = /^(localhost|127(?:\.\d+){1,3}|0\.0\.0\.0|\[::1\]|::1)$/i
const localRuntime = window.location.protocol === 'file:' || LOCAL_HOST.test(window.location.hostname)
export const CLOUD = !localRuntime && !new URLSearchParams(window.location.search).has('local')
export const API_BASE = CLOUD ? '/functions/v1/app' : ''
export const apiUrl = (path) => `${API_BASE}${path}`
export function loginUrl(returnPath = window.location.pathname + window.location.search) {
  return `/__qoder_auth/start?return_path=${encodeURIComponent(returnPath)}`
}

export class ApiError extends Error {
  constructor(message, { code, status, resetAt, used, limits, period } = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.resetAt = resetAt
    this.used = used
    this.limits = limits
    this.period = period
  }
}

export async function api(path, { method = 'GET', body, signal, headers = {} } = {}) {
  let res
  try {
    res = await fetch(apiUrl(path), {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError(CLOUD ? '无法连接云端服务，请稍后重试' : '无法连接本地服务（请确认 npm run dev / npm start 正在运行）', { code: 'OFFLINE' })
  }
  const contentType = res.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    if (res.status === 401) throw new ApiError('需要登录 Qoder 后访问云端数据', { code: 'login_required', status: 401 })
    // 网关自己掐断的长生成（纯文本 504）：给出可执行的说明，而不是含糊的「不可用」。
    if (res.status === 504) throw new ApiError('云端单次生成超过 60 秒上限：把任务拆小一点再试一次', { code: 'AI_TIMEOUT', status: 504 })
    throw new ApiError(CLOUD ? `云端返回了非预期响应（${res.status}）：若为 403/401，多为代理或登录态问题，请设 qoder.zone 直连并刷新重试` : '当前为静态预览：未连接本地服务', { code: 'OFFLINE', status: res.status })
  }
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    throw new ApiError(res.ok
      ? '服务返回了无法解析的数据，请稍后重试'
      : `请求失败（${res.status}）：服务返回了无法解析的数据`, {
      code: 'malformed_json',
      status: res.status,
    })
  }
  if (!res.ok) {
    if (data?.code === 'sites_gateway_route_not_found') {
      throw new ApiError(CLOUD ? '云端服务尚未就绪，请稍后重试' : '当前为静态预览：未连接本地服务', { code: 'OFFLINE', status: res.status })
    }
    throw new ApiError(data?.error || data?.message || `请求失败（${res.status}）`, {
      code: data?.code || (res.status === 401 ? 'login_required' : undefined),
      status: res.status,
      resetAt: data?.resetAt,
      used: data?.used,
      limits: data?.limits,
      period: data?.period,
    })
  }
  return data
}

export const getHealth = () => api('/api/health')
const ADMIN_TOKEN_KEY = 'coisle.admin.token'
export const getAdminToken = () => {
  try { return sessionStorage.getItem(ADMIN_TOKEN_KEY) || '' } catch { return '' }
}
export const setAdminToken = (token) => {
  try {
    if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY, token)
    else sessionStorage.removeItem(ADMIN_TOKEN_KEY)
  } catch { /* private mode may block storage */ }
}
const adminHeaders = () => {
  const token = getAdminToken()
  return token ? { 'x-coisle-admin-token': token } : {}
}
const adminApi = (path, options = {}) => api(path, { ...options, headers: { ...adminHeaders(), ...(options.headers || {}) } })

export const getMyUsage = () => api('/api/usage/me')
export const getAdminIdentity = () => api('/api/admin/identity')
export const getAdminUsers = () => adminApi('/api/admin/users')
export const getAdminUser = (ownerId) => adminApi(`/api/admin/users/${encodeURIComponent(ownerId)}`)
export const getAdminUsageSeries = () => adminApi('/api/admin/usage/series')
export const getAdminRestrictions = () => adminApi('/api/admin/restrictions')
export const runAdminDiagnose = () => adminApi('/api/admin/diagnose', { method: 'POST', body: {} })
export const setAdminUserRestriction = (ownerId, patch) => adminApi(`/api/admin/users/${encodeURIComponent(ownerId)}/restriction`, { method: 'PUT', body: patch })
export const getAdminAuth = () => adminApi('/api/admin/auth')
export const loginAdmin = (password, code = '') => api('/api/admin/auth/login', { method: 'POST', body: { password, code } })
export const rotateAdminPassword = (password) => adminApi('/api/admin/auth/password', { method: 'POST', body: { password } })
export const setupAdminTotp = () => adminApi('/api/admin/totp/setup', { method: 'POST' })
export const enableAdminTotp = (code) => adminApi('/api/admin/totp/enable', { method: 'POST', body: { code } })
export const disableAdminTotp = (code) => adminApi('/api/admin/totp/disable', { method: 'POST', body: { code } })
export const getAdminOwners = () => adminApi('/api/admin/owners')
export const addAdminOwner = (payload) => adminApi('/api/admin/owners', { method: 'POST', body: payload })
export const removeAdminOwner = (ownerId) => adminApi(`/api/admin/owners/${encodeURIComponent(ownerId)}`, { method: 'DELETE' })
export const getAdminLogs = ({ level = '', kind = '', limit = 100 } = {}) => {
  const params = new URLSearchParams()
  if (level) params.set('level', level)
  if (kind) params.set('kind', kind)
  params.set('limit', String(limit))
  return adminApi(`/api/admin/logs?${params}`)
}
export const clearAdminCache = () => adminApi('/api/admin/cache/clear', { method: 'POST', body: {} })
export const getAdminSite = () => adminApi('/api/admin/site')
export const saveAdminSite = (payload) => adminApi('/api/admin/site', { method: 'PUT', body: payload })
export const saveAdminSitePolicy = (payload) => adminApi('/api/admin/site/policy', { method: 'PUT', body: payload })
// 自治区封禁：GET 读当前状态，PUT 写。关掉后服务端 /region/api/* 一律 410，前端入口整块消失。
export const getAdminRegion = () => adminApi('/api/admin/region')
export const saveAdminRegion = (payload) => adminApi('/api/admin/region', { method: 'PUT', body: payload })
export const testAdminSite = (payload) => adminApi('/api/admin/site/test', { method: 'POST', body: payload })
export const disableAdminSite = () => adminApi('/api/admin/site', { method: 'DELETE' })
export const getConfig = () => api('/api/config')
export const saveConfigApi = (patch) => api('/api/config', { method: 'PUT', body: patch })
export const testProfile = (payload) => api('/api/config/test', { method: 'POST', body: payload })
export const listProfileModels = (payload) => api('/api/config/models', { method: 'POST', body: payload })

export const getVault = () => api('/api/vault')
export const getNote = (path) => api(`/api/vault/note?path=${encodeURIComponent(path)}`)
export const saveNoteApi = (payload) => api('/api/vault/note', { method: 'PUT', body: payload })
export const createNoteApi = (payload) => api('/api/vault/note', { method: 'POST', body: payload })
export const deleteNoteApi = (payload) => api('/api/vault/note', { method: 'DELETE', body: payload })
export const importNotesApi = (files) => api('/api/vault/import', { method: 'POST', body: { files } })
export const pickFolder = () => api('/api/system/pick-folder', { method: 'POST', body: {} })
export const revealPath = (path) => api('/api/system/reveal', { method: 'POST', body: { path } })

export const getCards = () => api('/api/cards')
export const getSignals = () => api('/api/signals')
export const addCardsApi = (cards, source) => api('/api/cards', { method: 'POST', body: { cards, source } })
export const updateCardApi = (id, patch) => api(`/api/cards/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteCardApi = (id) => api(`/api/cards/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const reviewCardApi = (id, grade, conceptId, requestId) => api('/api/cards/review', { method: 'POST', body: { id, grade, conceptId, requestId } })

export const getExperiences = () => api('/api/experiences')
export const createExperienceApi = (card) => api('/api/experiences', { method: 'POST', body: card })
export const updateExperienceApi = (id, patch) => api(`/api/experiences/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteExperienceApi = (id) => api(`/api/experiences/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const feedbackExperienceApi = (id, helpful) => api(`/api/experiences/${encodeURIComponent(id)}/feedback`, { method: 'POST', body: { helpful } })
export const importExperiencePackApi = (pack) => api('/api/experiences/import', { method: 'POST', body: { pack } })
export const exportExperiencePackApi = () => api('/api/experiences/export')
export const desensitizeExperienceApi = (text) => api('/api/experiences/desensitize', { method: 'POST', body: { text } })

export const getConversations = () => api('/api/conversations')
export const getConversation = (id) => api(`/api/conversations/${encodeURIComponent(id)}`)
export const saveConversationApi = (id, payload) => api(`/api/conversations/${encodeURIComponent(id)}`, { method: 'PUT', body: payload })
export const deleteConversationApi = (id) => api(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const getRuns = () => api('/api/runs')
export const logRunApi = (run) => api('/api/runs', { method: 'POST', body: run })
export const getEvents = (since = 0) => api(`/api/events?since=${encodeURIComponent(since)}`)
export const appendEventsApi = (events) => api('/api/events', { method: 'POST', body: { events } })
export const getTwin = () => api('/api/twin')
export const patchTwinApi = (patch) => api('/api/twin', { method: 'PATCH', body: patch })
export const recomputeTwin = () => api('/api/twin/recompute', { method: 'POST', body: {} })
export const getCoachToday = () => api('/api/coach/today')
export const coachAct = (id) => api(`/api/coach/${encodeURIComponent(id)}/act`, { method: 'POST', body: {} })
export const coachDismiss = (id, reason = '') => api(`/api/coach/${encodeURIComponent(id)}/dismiss`, { method: 'POST', body: { reason } })
export const patchRunApi = (id, patch) => api(`/api/runs/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const clearRunsApi = () => api('/api/runs', { method: 'DELETE' })

export const getSkills = () => api('/api/skills')
export const createSkillApi = (item) => api('/api/skills', { method: 'POST', body: item })
export const updateSkillApi = (id, patch) => api(`/api/skills/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteSkillApi = (id) => api(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' })

// 技能 / 插件市场（云端与本地同构）
export const getMarketCatalog = (refresh = false) => api(`/api/market/catalog${refresh ? '?refresh=1' : ''}`)
export const searchMarket = (kind, q = '') => api(`/api/market/${kind === 'plugin' ? 'plugins' : 'skills'}?q=${encodeURIComponent(q)}`)
export const installMarket = (kind, item) => api(`/api/market/${kind === 'plugin' ? 'plugins' : 'skills'}/install`, {
  method: 'POST',
  body: { url: item?.url || '', repo: item?.repo || '' },
})

export const listPlugins = () => api('/api/plugins')
export const createPlugin = (item) => api('/api/plugins', { method: 'POST', body: item })
export const updatePlugin = (id, patch) => api(`/api/plugins/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deletePlugin = (id) => api(`/api/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const importPlugin = (payload) => api('/api/plugins/import', { method: 'POST', body: payload })
export const learnGithub = (url) => api('/api/learn/github', { method: 'POST', body: { url } })

export const getMemory = () => api('/api/memory')
export const addMemoryApi = (item) => api('/api/memory', { method: 'POST', body: item })
export const updateMemoryApi = (id, patch) => api(`/api/memory/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteMemoryApi = (id) => api(`/api/memory/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const getPlan = () => api('/api/plan')
export const savePlanApi = (plan) => api('/api/plan', { method: 'PUT', body: { plan } })
export const saveMasteryApi = (mastery) => api('/api/plan/mastery', { method: 'POST', body: { mastery } })
export const importPlanApi = (items, baseVersion) => api('/api/plan/import', { method: 'POST', body: baseVersion === undefined ? { items } : { items, baseVersion } })
// meta 是四账本的证据来源：surface / hintUsed / itemKind / itemIssuedAt。
// 服务端会校验并可能降级，缺了它三列永远是空的。
export const recordMasteryApi = (conceptId, correct, requestId, meta = {}) => api('/api/mastery/attempt', { method: 'POST', body: { conceptId, correct, requestId, meta } })

export const getCanvas = () => api('/api/canvas')
export const saveCanvasApi = (canvas) => api('/api/canvas', { method: 'PUT', body: { canvas } })
export const getWorkflows = () => api('/api/workflows')
export const saveWorkflowsApi = (workflows) => api('/api/workflows', { method: 'PUT', body: { workflows } })
export const getMcp = () => api('/api/mcp')
export const importMcpApi = (config) => api('/api/mcp/import', { method: 'POST', body: { config } })
export const updateMcpApi = (id, patch) => api(`/api/mcp/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteMcpApi = (id) => api(`/api/mcp/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const testMcpConnection = (id, options = {}) => api(`/api/mcp/${encodeURIComponent(id)}/test`, { method: 'POST', body: {}, signal: options.signal })
export const listMcpTools = (id, options = {}) => api(`/api/mcp/${encodeURIComponent(id)}/tools`, { method: 'POST', body: {}, signal: options.signal })
export const callMcpTool = (id, payload, options = {}) => api(`/api/mcp/${encodeURIComponent(id)}/call`, { method: 'POST', body: payload, signal: options.signal })
export const getCommunity = ({ q = '', sort = 'top' } = {}) => api(`/api/community?sort=${encodeURIComponent(sort)}${q ? `&q=${encodeURIComponent(q)}` : ''}`)
export const publishCommunityApi = (payload) => api('/api/community/publish', { method: 'POST', body: payload })
export const voteCommunityApi = (id, helpful) => api(`/api/community/${encodeURIComponent(id)}/vote`, { method: 'POST', body: { helpful } })
export const importCommunityApi = (id) => api(`/api/community/${encodeURIComponent(id)}/import`, { method: 'POST', body: {} })
export const deleteCommunityApi = (id) => api(`/api/community/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const getTeams = () => api('/api/teams')
export const saveTeamApi = (team) => api('/api/teams', { method: 'POST', body: team })
export const updateTeamApi = (id, patch) => api(`/api/teams/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteTeamApi = (id) => api(`/api/teams/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const runTeamApi = (payload, { signal } = {}) => api('/api/teams/run', { method: 'POST', body: payload, signal })
export const getTeamChat = (id, memberId = '') => api(`/api/teams/${encodeURIComponent(id)}/chat${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`)
export const patchTeamChatMeta = (id, memberId = '', payload) => api(`/api/teams/${encodeURIComponent(id)}/chat${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`, { method: 'PATCH', body: payload })
export const sendTeamChat = (id, payload, { signal } = {}) => api(`/api/teams/${encodeURIComponent(id)}/chat`, { method: 'POST', body: payload, signal })

export async function streamTeamChat(id, payload, { signal, onEvent } = {}) {
  let res
  try {
    res = await fetch(apiUrl(`/api/teams/${encodeURIComponent(id)}/chat/stream`), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
      signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError('无法连接群聊流式服务', { code: 'OFFLINE' })
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(text || `群聊失败（${res.status}）`, { status: res.status, code: res.status === 404 ? 'STREAM_UNSUPPORTED' : undefined })
  }
  if (!String(res.headers.get('content-type') || '').includes('text/event-stream') || !res.body) {
    throw new ApiError('服务端未启用流式群聊', { code: 'STREAM_UNSUPPORTED', status: res.status })
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let final = null
  const handleBlock = (block) => {
    let event = 'message'
    const dataLines = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    if (!dataLines.length) return
    let data = null
    try { data = JSON.parse(dataLines.join('\n')) } catch { return }
    if (event === 'error') throw new ApiError(data?.message || '群聊流式失败', { code: data?.code || 'TEAM_STREAM_FAILED' })
    if (event === 'done') final = data
    else onEvent?.(event, data)
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index = buffer.indexOf('\n\n')
      while (index >= 0) {
        const block = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (block.trim()) handleBlock(block)
        index = buffer.indexOf('\n\n')
      }
    }
    if (buffer.trim()) handleBlock(buffer)
  } finally {
    try { reader.releaseLock() } catch { /* ignore */ }
  }
  if (!final) throw new ApiError('流式群聊没有返回最终结果', { code: 'STREAM_INCOMPLETE' })
  return final
}
export const clearTeamChat = (id, memberId = '') => api(`/api/teams/${encodeURIComponent(id)}/chat${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`, { method: 'DELETE' })
export const getTeamTasks = (id) => api(`/api/teams/${encodeURIComponent(id)}/tasks`)
export const getTeamApps = (id) => api(`/api/teams/${encodeURIComponent(id)}/apps`)
export const teamBrowserApi = (id, payload, options = {}) => api(`/api/teams/${encodeURIComponent(id)}/browser`, { method: 'POST', body: payload, signal: options.signal })
export const addTeamTaskApi = (id, payload) => api(`/api/teams/${encodeURIComponent(id)}/tasks`, { method: 'POST', body: payload })
export const patchTeamTaskApi = (id, taskId, payload) => api(`/api/teams/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', body: payload })
export const deleteTeamTaskApi = (id, taskId) => api(`/api/teams/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' })
export const readUrlApi = (url) => api('/api/reader', { method: 'POST', body: { url } })

// 联网 / 技能发现 / 梦境联想
export const webSearchApi = (payload) => api('/api/web/search', { method: 'POST', body: payload })
export const webReadApi = (payload) => api('/api/web/read', { method: 'POST', body: payload })
export const wikiApi = (payload) => api('/api/wiki', { method: 'POST', body: payload })
export const discoverSkillsApi = (payload) => api('/api/skills/discover', { method: 'POST', body: payload })
export const dreamApi = (payload) => api('/api/dream', { method: 'POST', body: payload })
// 内置浏览器伴看：全局 AI 的工具链入口（非流式；流式优先走 streamChat）。
export const askAgentApi = (payload, options = {}) => api('/api/agent', { method: 'POST', body: payload, signal: options.signal })
export const getTeamSources = (id) => api(`/api/teams/${encodeURIComponent(id)}/sources`)
export const addTeamSourceApi = (id, payload) => api(`/api/teams/${encodeURIComponent(id)}/sources`, { method: 'POST', body: payload })
export const getTeamSourceApi = (id, sourceId) => api(`/api/teams/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}`)
export const deleteTeamSourceApi = (id, sourceId) => api(`/api/teams/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' })

export const getSocial = () => api('/api/social')
export const toggleStarApi = () => api('/api/social/star', { method: 'POST', body: {} })
export const rateSocialApi = (value) => api('/api/social/rating', { method: 'POST', body: { value } })
export const saveDonateApi = (payload) => api('/api/social/donate', { method: 'PUT', body: payload })

export const recordFocusSession = (payload) => api('/api/focus/session', { method: 'POST', body: payload })

// 共同成长：种子 → 项目 / 周检 / 承诺等级
export const getSeeds = () => api('/api/seeds')
export const createSeedApi = (payload) => api('/api/seeds', { method: 'POST', body: payload })
export const patchSeedApi = (id, patch) => api(`/api/seeds/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteSeedApi = (id) => api(`/api/seeds/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const promoteSeedApi = (id, payload) => api(`/api/seeds/${encodeURIComponent(id)}/promote`, { method: 'POST', body: payload })
export const getProjects = () => api('/api/projects')
export const createProjectApi = (payload) => api('/api/projects', { method: 'POST', body: payload })
export const patchProjectApi = (id, patch) => api(`/api/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteProjectApi = (id) => api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const getWeeklyReview = () => api('/api/review/weekly')
export const getCommitment = () => api('/api/commitment')
export const saveCommitmentApi = (payload) => api('/api/commitment', { method: 'PUT', body: payload })
export const recordCommitmentSessionApi = (payload) => api('/api/commitment/session', { method: 'POST', body: payload })
export const getPendingAssessment = () => api('/api/assessment/pending')
export const getAssessmentDue = () => api('/api/assessment/due')
export const createAssessment = (payload) => api('/api/assessment/create', { method: 'POST', body: payload })
export const answerAssessment = (payload) => api('/api/assessment/answer', { method: 'POST', body: payload })
export const checkEvidence = (urls, claims = []) => api('/api/evidence/check', { method: 'POST', body: { urls, claims } })
export const verifyAdversarial = (claim, sources, options = {}) => api('/api/verify/adversarial', { method: 'POST', body: { claim, sources, ...options } })
export const getTextbooks = () => api('/api/textbook')
export const ingestTextbook = (payload) => api('/api/textbook/ingest', { method: 'POST', body: payload })
export const getTextbookChapter = (bookId, chapterId) => api(`/api/textbook/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(chapterId)}`)
export const deleteTextbook = (bookId) => api(`/api/textbook/${encodeURIComponent(bookId)}`, { method: 'DELETE' })
export const getJson = ({ signal, ...payload }) => api('/api/ai/json', { method: 'POST', body: payload, signal })
export const synthesizeBoundResearch = ({ signal, ...payload }) => api('/api/research/summarize', { method: 'POST', body: payload, signal })
export const extractFileApi = (payload) => api('/api/extract', { method: 'POST', body: payload })
export const transcribeAudio = (payload) => api('/api/transcribe', { method: 'POST', body: payload })

// 流式对话：解析 SSE；返回 meta 与服务端 done 事件。
export async function streamChat(payload, { onMeta, onDelta, signal } = {}) {
  let res
  try {
    res = await fetch(apiUrl('/api/chat'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError(CLOUD ? '连不上云端服务：请求没有完成。请检查代理/VPN 是否拦截了 *.qoder.zone（设为直连即可），或刷新页面重新登录。' : '无法连接本地服务（请确认服务正在运行）', { code: 'OFFLINE' })
  }
  if (!res.ok) {
    const text = await res.text()
    let data = null
    try { data = JSON.parse(text) } catch { /* ignore */ }
    throw new ApiError(data?.error || (res.status === 401 ? '需要登录 Qoder' : `请求失败（${res.status}）`), {
      code: data?.code || (res.status === 401 ? 'login_required' : undefined),
      status: res.status,
      resetAt: data?.resetAt,
      used: data?.used,
      limits: data?.limits,
      period: data?.period,
    })
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let meta = null
  let done = null
  try {
    while (true) {
      const { value, done: end } = await reader.read()
      if (end) break
      buffer += decoder.decode(value, { stream: true })
      let idx
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (!line.startsWith('data:')) continue
        let event
        try { event = JSON.parse(line.slice(5).trim()) } catch { continue }
        if (event.type === 'meta') { meta = event; onMeta?.(event) }
        else if (event.type === 'delta') onDelta?.(event.text || '')
        else if (event.type === 'done') done = event
        else if (event.type === 'error') throw new ApiError(event.message || '模型调用失败', { code: 'UPSTREAM' })
        else if (event.type === 'aborted') return { meta, done: null, aborted: true }
      }
    }
  } catch (error) {
    // 代理或 VPN 半路掐断 SSE 时，浏览器只抛一句笼统的 "network error"，用户看不出所以然。
    if (error?.name === 'AbortError' || error instanceof ApiError) throw error
    throw new ApiError(CLOUD
      ? '回答中断：浏览器与云端之间的连接被切断。最常见原因是代理/VPN 拦截了 *.qoder.zone —— 把 qoder.zone 设为直连（或临时关闭代理）后重试。'
      : '回答中断：本地服务断开了连接，请确认服务仍在运行后重试。', { code: 'STREAM_INTERRUPTED' })
  }
  return { meta, done }
}