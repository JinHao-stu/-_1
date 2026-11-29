import { normalizeMastery } from './mastery.js'

// Dependency-free guards for JSON crossing into React state. Invalid entries are
// discarded and known display fields never retain object/array values.
export const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const records = (value) => Array.isArray(value) ? value.filter(isRecord) : []

const text = (value) => typeof value === 'string' ? value : ''
const number = (value, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback
const strings = (value) => Array.isArray(value)
  ? value.filter((item) => typeof item === 'string' && item.trim()).slice(0, 100)
  : []

const copyTextFields = (raw, fields) => {
  const out = { ...raw }
  for (const field of fields) if (field in raw) out[field] = text(raw[field])
  return out
}

export function normalizeCollectionPayload(payload, key) {
  if (Array.isArray(payload)) return records(payload)
  return records(isRecord(payload) ? payload[key] : null)
}

export function normalizeConfig(input, base = {}) {
  const raw = { ...(isRecord(base) ? base : {}), ...(isRecord(input) ? input : {}) }
  const prefs = { ...(isRecord(base?.prefs) ? base.prefs : {}), ...(isRecord(raw.prefs) ? raw.prefs : {}) }
  return {
    ...copyTextFields(raw, ['version', 'activeProfileId', 'vaultPath', 'dataDir', 'vaultRoot', 'versionLabel']),
    profiles: records(raw.profiles).map((profile) => copyTextFields(profile, ['id', 'name', 'model', 'baseUrl', 'type', 'apiKey'])),
    prefs,
  }
}

export function normalizeNote(raw) {
  if (!isRecord(raw) || !text(raw.path).trim()) return null
  return {
    ...copyTextFields(raw, ['path', 'name', 'title', 'folder', 'content']),
    body: text(raw.body),
    tags: strings(raw.tags),
    links: records(raw.links).map((link) => copyTextFields(link, ['target', 'path', 'resolvedPath'])),
  }
}

export function normalizeVault(input) {
  const raw = isRecord(input) ? input : {}
  return {
    root: text(raw.root),
    notes: records(raw.notes).map(normalizeNote).filter(Boolean),
    stats: isRecord(raw.stats)
      ? Object.fromEntries(Object.entries(raw.stats).map(([key, value]) => [key, key === 'heatmap' && isRecord(value) ? value : number(value)]))
      : {},
  }
}

export function normalizeCard(raw) {
  if (!isRecord(raw)) return null
  return {
    ...copyTextFields(raw, ['source', 'createdAt', 'updatedAt']),
    id: text(raw.id),
    front: text(raw.front),
    back: text(raw.back),
    ...('notePath' in raw ? { notePath: text(raw.notePath) } : {}),
    tags: strings(raw.tags),
    srs: isRecord(raw.srs) ? {
      reps: number(raw.srs.reps),
      due: text(raw.srs.due),
      ease: number(raw.srs.ease),
      interval: number(raw.srs.interval),
      lapses: number(raw.srs.lapses),
      lastGrade: number(raw.srs.lastGrade),
    } : {},
  }
}

export function normalizeCardsPayload(input) {
  const raw = isRecord(input) ? input : {}
  const items = Array.isArray(raw.cards) ? raw.cards : raw.items
  return {
    items: records(items).map(normalizeCard).filter(Boolean),
    reviews: records(raw.reviews).map(normalizeReview).filter(Boolean),
    stats: isRecord(raw.stats)
      ? Object.fromEntries(Object.entries(raw.stats).map(([key, value]) => [key, key === 'heatmap' && isRecord(value) ? value : number(value)]))
      : {},
  }
}

export function normalizeReview(raw) {
  if (!isRecord(raw)) return null
  return { ...raw, id: text(raw.id), cardId: text(raw.cardId), grade: number(raw.grade), at: text(raw.at) }
}

export function normalizeMemory(raw) {
  if (!isRecord(raw)) return null
  return {
    ...copyTextFields(raw, ['id', 'kind', 'layer', 'text', 'source', 'evidence', 'createdAt', 'updatedAt', 'lastUsedAt', 'archivedAt', 'status', 'teamId', 'memberId']),
    ...('confidence' in raw ? { confidence: number(raw.confidence) } : {}),
    ...('useCount' in raw ? { useCount: number(raw.useCount) } : {}),
    ...('pinned' in raw ? { pinned: raw.pinned === true } : {}),
    ...('quotable' in raw ? { quotable: raw.quotable !== false } : {}),
    ...('shared' in raw ? { shared: raw.shared === true } : {}),
  }
}

export function normalizeSkill(raw) {
  if (!isRecord(raw)) return null
  return {
    ...copyTextFields(raw, ['id', 'name', 'description', 'instructions', 'source', 'createdAt', 'updatedAt']),
    enabled: raw.enabled !== false,
  }
}

export function normalizePlugin(raw) {
  if (!isRecord(raw)) return null
  return {
    ...copyTextFields(raw, ['id', 'name', 'description', 'author', 'version', 'type', 'instructions', 'source', 'createdAt', 'updatedAt']),
    permissions: strings(raw.permissions),
    enabled: raw.enabled !== false,
  }
}

export function normalizeRun(raw) {
  if (!isRecord(raw)) return null
  return {
    ...copyTextFields(raw, ['id', 'title', 'question', 'mode', 'model', 'profile', 'provider', 'status', 'startedAt', 'endedAt', 'createdAt']),
    steps: records(raw.steps).map((step) => copyTextFields(step, ['type', 'code', 'label', 'title', 'detail'])),
    cards: number(raw.cards),
    ...('links' in raw ? { links: number(raw.links) } : {}),
  }
}

export function normalizeExperience(raw) {
  if (!isRecord(raw)) return null
  return {
    ...copyTextFields(raw, ['id', 'title', 'domain', 'trigger', 'misconception', 'solution', 'counterExample', 'boundary', 'author', 'license', 'source', 'status', 'importedFrom', 'createdAt', 'updatedAt']),
    ...('version' in raw ? { version: number(raw.version, 1) } : {}),
    validations: number(raw.validations),
    ...('positiveFeedback' in raw ? { positiveFeedback: number(raw.positiveFeedback) } : {}),
  }
}

const planItem = (raw) => copyTextFields(raw, ['id', 'name', 'title', 'text', 'course', 'due', 'start', 'end', 'location', 'teacher', 'note', 'mood', 'sourceUrl'])

export function normalizePlan(input) {
  const raw = isRecord(input) ? input : {}
  const out = {
    ...raw,
    courses: records(raw.courses).map(planItem),
    assignments: records(raw.assignments).map(planItem),
    todos: records(raw.todos).map(planItem),
    checkins: records(raw.checkins).map(planItem),
    mastery: normalizeMastery(raw.mastery),
  }
  if (isRecord(raw.today)) {
    out.today = {
      ...raw.today,
      courses: records(raw.today.courses).map(planItem),
      assignments: records(raw.today.assignments).map(planItem),
      overdue: records(raw.today.overdue).map(planItem),
    }
  }
  return out
}

const member = (raw) => ({
  ...raw,
  id: text(raw.id),
  name: text(raw.name),
  instructions: text(raw.instructions),
  profileId: text(raw.profileId),
  ...('role' in raw ? { role: text(raw.role) } : {}),
  skillIds: strings(raw.skillIds).slice(0, 8),
  pluginIds: strings(raw.pluginIds).slice(0, 8),
  mcpServerIds: strings(raw.mcpServerIds).slice(0, 8),
  browser: raw.browser !== false,
  memorySharing: raw.memorySharing === 'team' ? 'team' : 'private',
})

const team = (raw) => ({
  ...copyTextFields(raw, ['id', 'name', 'goal', 'instructions', 'leadAgentId', 'preset', 'createdAt', 'updatedAt']),
  ...(Array.isArray(raw.skillIds) ? { skillIds: raw.skillIds.map((id) => text(id)).filter(Boolean).slice(0, 50) } : {}),
  supervisor: isRecord(raw.supervisor) ? {
    enabled: raw.supervisor.enabled !== false,
    name: text(raw.supervisor.name) || '大总管',
    instructions: text(raw.supervisor.instructions),
    profileId: text(raw.supervisor.profileId),
  } : { enabled: true, name: '大总管', instructions: '', profileId: '' },
  members: records(raw.members).map(member),
})

const teamRun = (raw) => {
  const out = copyTextFields(raw, ['id', 'teamId', 'teamName', 'task', 'status', 'at', 'synthesis'])
  if ('agentOutputs' in raw) {
    out.agentOutputs = records(raw.agentOutputs).map((output) => copyTextFields(output, ['name', 'role', 'output', 'error']))
  }
  return out
}

const chatSummary = (raw) => ({
  ...copyTextFields(raw, ['teamId', 'memberId', 'title', 'updatedAt']),
  scope: raw.scope === 'member' || raw.memberId ? 'member' : 'group',
  pinned: raw.pinned === true,
  archived: raw.archived === true,
  count: number(raw.count),
  ...(isRecord(raw.last) ? { last: copyTextFields(raw.last, ['name', 'content']) } : {}),
  ...('unread' in raw ? { unread: number(raw.unread) } : {}),
})

export function normalizeTeams(input) {
  const raw = isRecord(input) ? input : {}
  return {
    teams: records(raw.teams).map(team),
    runs: records(raw.runs).map(teamRun),
    tasks: records(raw.tasks).map((task) => copyTextFields(task, ['id', 'teamId', 'memberId', 'text', 'status', 'note', 'createdAt', 'updatedAt'])),
    sources: records(raw.sources).map((source) => copyTextFields(source, ['id', 'teamId', 'memberId', 'url', 'title', 'createdAt'])),
    presets: records(raw.presets).map((preset) => ({ ...copyTextFields(preset, ['key', 'name', 'goal', 'instructions']), members: records(preset.members).map(member) })),
    chats: records(raw.chats).map(chatSummary),
  }
}

const CANVAS_VERSION = 2
const CANVAS_ROOM_LIMIT = 40
const CANVAS_ROOM_NODE_LIMIT = 120
const CANVAS_KINDS = new Set(['note', 'card', 'text', 'portal'])
const CANVAS_TONES = new Set(['neutral', 'accent', 'warm', 'cool'])
const CANVAS_EDGE_TYPES = new Set(['reference', 'supports', 'contradicts', 'prerequisite', 'related', 'evidence', 'custom', 'portal'])
const CANVAS_ROOM_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const canvasClamp = (value, fallback, min, max) => {
  const parsed = Number(value)
  const chosen = Number.isFinite(parsed) ? parsed : fallback
  return Math.min(max, Math.max(min, chosen))
}

const canvasView = (raw) => {
  const view = isRecord(raw) ? raw : {}
  return {
    x: canvasClamp(view.x, 0, -20000, 20000),
    y: canvasClamp(view.y, 0, -20000, 20000),
    zoom: canvasClamp(view.zoom, 1, 0.25, 2.5),
  }
}

function canvasId(value, prefix, index) {
  const id = text(value).trim().slice(0, 64)
  return id || `${prefix}_${index}_${Date.now().toString(36)}`
}

function normalizeCanvasRoom(raw) {
  if (!isRecord(raw)) return null
  const id = text(raw.id).trim()
  const name = text(raw.name).trim().slice(0, 60)
  if (!CANVAS_ROOM_ID.test(id) || !name) return null
  return { id, name, view: canvasView(raw.view), createdAt: text(raw.createdAt).slice(0, 40) }
}

function safeCanvasImage(raw) {
  const value = text(raw).trim()
  if (!value) return ''
  if (/^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);/iu.test(value)) return value.slice(0, 2_200_000)
  if (/^https?:\/\//iu.test(value)) return value.slice(0, 2000)
  return ''
}

function safeCanvasAttachment(raw) {
  if (!isRecord(raw)) return null
  const name = text(raw.name || raw.title).trim().slice(0, 160)
  if (!name) return null
  return {
    name,
    type: text(raw.type || raw.mime).slice(0, 80),
    size: Math.max(0, Math.min(50 * 1024 * 1024, Number(raw.size) || 0)),
    text: text(raw.text ?? raw.content).slice(0, 60000),
  }
}

function normalizeCanvasNode(raw, index, roomIds, roomCounts) {
  if (!isRecord(raw)) return null
  const title = text(raw.title).trim().slice(0, 160)
  if (!title) return null
  const requestedRoom = text(raw.roomId)
  let roomId = roomIds.has(requestedRoom) ? requestedRoom : null
  if (roomId && (roomCounts.get(roomId) || 0) >= CANVAS_ROOM_NODE_LIMIT) roomId = null
  if (roomId) roomCounts.set(roomId, (roomCounts.get(roomId) || 0) + 1)
  const kind = CANVAS_KINDS.has(raw.kind) ? raw.kind : 'note'
  const node = {
    id: canvasId(raw.id, 'node', index),
    kind,
    title,
    body: text(raw.body ?? raw.content).slice(0, 300000),
    // 节点配图：加载时也要保留，否则一刷新就没了（dataURL 限制长度防撑爆）
    image: String(raw.image || '').slice(0, 400000),
    links: records(raw.links).slice(0, 500).map((link, linkIndex) => ({
      id: text(link?.id || `link_${index}_${linkIndex}`).slice(0, 120),
      target: text(link?.target).slice(0, 400),
      resolvedPath: text(link?.resolvedPath).slice(0, 400),
    })).filter((link) => link.target || link.resolvedPath),
    path: text(raw.path).slice(0, 400),
    cardId: text(raw.cardId).slice(0, 120),
    x: Math.round(canvasClamp(raw.x, 0, -8000, 8000)),
    y: Math.round(canvasClamp(raw.y, 0, -8000, 8000)),
    w: canvasClamp(raw.w, 224, 168, 380),
    tone: CANVAS_TONES.has(raw.tone) ? raw.tone : 'neutral',
    // 思维导图复用 canvas 文档时的可选字段：只在存在时写入，旧文档序列化结果保持不变。
    ...(raw.free === true ? { free: true } : {}),
    ...(text(raw.color) ? { color: text(raw.color).slice(0, 24) } : {}),
    ...(safeCanvasImage(raw.image) ? { image: safeCanvasImage(raw.image) } : {}),
    ...(safeCanvasAttachment(raw.attachment) ? { attachment: safeCanvasAttachment(raw.attachment) } : {}),
    createdAt: text(raw.createdAt || new Date().toISOString()).slice(0, 40),
    roomId,
    portal: false,
    targetRoomId: kind === 'portal' ? raw.targetRoomId : null,
    portalPairId: kind === 'portal' ? text(raw.portalPairId) : null,
  }
  if (kind === 'portal') {
    const target = node.targetRoomId
    const validTarget = target === null || roomIds.has(text(target))
    if (!validTarget || (roomId === null && target === null) || text(target) === roomId) node.kind = 'text'
    else {
      node.portal = true
      node.targetRoomId = target === null ? null : text(target)
      node.portalPairId = text(node.portalPairId || `portal_${node.id}`).slice(0, 64)
    }
  }
  return node
}

function normalizeCanvasEdge(raw, ids, nodeById, index) {
  if (!isRecord(raw)) return null
  const from = text(raw.from)
  const to = text(raw.to)
  if (!ids.has(from) || !ids.has(to) || from === to) return null
  const a = nodeById.get(from)
  const b = nodeById.get(to)
  const portal = raw.type === 'portal' && a?.kind === 'portal' && b?.kind === 'portal' && a.portalPairId === b.portalPairId
  const requestedType = text(portal ? 'portal' : raw.type || 'related').slice(0, 40)
  return {
    id: canvasId(raw.id, 'edge', index),
    from,
    to,
    label: text(raw.label).trim().slice(0, 120),
    type: CANVAS_EDGE_TYPES.has(requestedType) ? requestedType : 'custom',
    note: text(raw.note).slice(0, 2000),
    manual: raw.manual === true,
    auto: raw.auto === true,
    bidirectional: portal || raw.bidirectional === true,
    portal,
  }
}

function canonicalizeCanvasEdges(edges, limit = Infinity) {
  const byDirection = new Map(edges.map((edge) => [`${edge.from}->${edge.to}`, edge]))
  const output = []
  const visited = new Set()
  const usedIds = new Set(edges.map((edge) => edge.id))
  const ordered = [...byDirection.values()].sort((left, right) => Number(right.type === 'portal') - Number(left.type === 'portal'))
  for (const edge of ordered) {
    const key = `${edge.from}->${edge.to}`
    if (visited.has(key)) continue
    const opposite = byDirection.get(`${edge.to}->${edge.from}`)
    visited.add(key)
    visited.add(`${edge.to}->${edge.from}`)
    const bidirectional = edge.type === 'portal' || edge.bidirectional === true || opposite?.bidirectional === true
    const first = { ...edge, bidirectional, ...(edge.type === 'portal' ? { portal: true } : {}) }
    const group = opposite ? [first, { ...opposite, bidirectional }] : [first]
    if (!opposite && bidirectional) {
      const base = `${edge.id}_reverse`.slice(0, 58)
      let id = base
      let suffix = 2
      while (usedIds.has(id)) id = `${base}_${suffix++}`
      usedIds.add(id)
      group.push({ ...first, id, from: edge.to, to: edge.from })
    }
    if (output.length + group.length <= limit) output.push(...group)
  }
  return output
}

export function normalizeCanvas(input) {
  const raw = isRecord(input) ? input : {}
  const rooms = []
  const roomIds = new Set()
  for (const item of records(raw.rooms).slice(0, CANVAS_ROOM_LIMIT)) {
    const room = normalizeCanvasRoom(item)
    if (!room || roomIds.has(room.id)) continue
    roomIds.add(room.id)
    rooms.push(room)
  }
  const nodes = []
  const nodeIds = new Set()
  const roomCounts = new Map()
  for (const [index, item] of records(raw.nodes).slice(0, 600).entries()) {
    const node = normalizeCanvasNode(item, index, roomIds, roomCounts)
    if (!node || nodeIds.has(node.id)) continue
    nodeIds.add(node.id)
    nodes.push(node)
  }
  const portalPairs = new Map()
  for (const node of nodes) {
    if (node.kind !== 'portal') continue
    if (!portalPairs.has(node.portalPairId)) portalPairs.set(node.portalPairId, [])
    portalPairs.get(node.portalPairId).push(node)
  }
  for (const pair of portalPairs.values()) {
    const valid = pair.length === 2
      && pair[0].roomId !== pair[1].roomId
      && pair[0].targetRoomId === pair[1].roomId
      && pair[1].targetRoomId === pair[0].roomId
    if (valid) continue
    for (const node of pair) {
      node.kind = 'text'
      node.portal = false
      node.targetRoomId = null
      node.portalPairId = null
    }
  }
  const edges = []
  const edgeKeys = new Set()
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  for (const [index, item] of records(raw.edges).entries()) {
    const edge = normalizeCanvasEdge(item, nodeIds, nodeById, index)
    if (!edge) continue
    const key = `${edge.from}->${edge.to}`
    if (edgeKeys.has(key)) continue
    edgeKeys.add(key)
    edges.push(edge)
  }
  const requestedActiveRoomId = text(raw.activeRoomId)
  const activeRoomId = roomIds.has(requestedActiveRoomId) ? requestedActiveRoomId : null
  const overviewView = canvasView(requestedActiveRoomId ? (raw.overviewView || raw.view) : raw.view)
  return {
    version: CANVAS_VERSION,
    nodes,
    edges: canonicalizeCanvasEdges(edges, 1200),
    rooms,
    activeRoomId,
    overviewView,
    view: rooms.find((room) => room.id === activeRoomId)?.view || canvasView(raw.view),
  }
}

export function normalizeWorkflows(input) {
  const raw = isRecord(input) ? input : {}
  return {
    version: 1,
    workflows: records(raw.workflows).map((flow) => ({
      ...copyTextFields(flow, ['id', 'name', 'desc', 'createdAt', 'updatedAt']),
      steps: records(flow.steps).map((step) => copyTextFields(step, ['id', 'kind', 'title', 'prompt'])),
    })),
  }
}

const mcpUrl = (value) => {
  const raw = text(value)
  try {
    const parsed = new URL(raw)
    if (!parsed.username && !parsed.password) return raw
    parsed.username = ''
    parsed.password = ''
    return parsed.toString()
  } catch {
    return raw
  }
}

export function normalizeMcp(input) {
  const raw = isRecord(input) ? input : {}
  return {
    version: 1,
    servers: records(raw.servers).map((server) => ({
      ...copyTextFields(server, ['id', 'name', 'transport', 'command']),
      url: mcpUrl(server.url),
      args: strings(server.args),
      ...('enabled' in server ? { enabled: server.enabled !== false } : {}),
    })),
  }
}

export function normalizeSocial(input) {
  const raw = isRecord(input) ? input : {}
  const rating = isRecord(raw.rating) ? raw.rating : {}
  const donate = isRecord(raw.donate) ? raw.donate : {}
  return {
    ...raw,
    stars: number(raw.stars),
    starred: raw.starred === true,
    ticket: text(raw.ticket),
    rating: { average: number(rating.average), count: number(rating.count), mine: number(rating.mine) },
    donate: { enabled: donate.enabled === true, title: text(donate.title), note: text(donate.note), qr: text(donate.qr) },
  }
}

const boundedSignalText = (value, max) => text(value).slice(0, max)

function normalizeImprovement(raw) {
  const experience = isRecord(raw.experience) ? raw.experience : {}
  return {
    id: boundedSignalText(raw.id, 180),
    kind: boundedSignalText(raw.kind, 40),
    title: boundedSignalText(raw.title, 300),
    reason: boundedSignalText(raw.reason, 1000),
    observedAt: boundedSignalText(raw.observedAt, 40),
    humanApprovalRequired: raw.humanApprovalRequired === true,
    evidence: records(raw.evidence).slice(0, 5).map((item) => ({
      type: boundedSignalText(item.type, 40),
      runId: boundedSignalText(item.runId, 100),
      category: boundedSignalText(item.category, 80),
      at: boundedSignalText(item.at, 40),
      conceptId: boundedSignalText(item.conceptId, 120),
      conceptName: boundedSignalText(item.conceptName, 300),
      attempts: Math.max(0, Math.floor(number(item.attempts))),
      correctCount: Math.max(0, Math.floor(number(item.correctCount))),
      mastery: Math.max(0, Math.min(1, number(item.mastery))),
      prerequisites: strings(item.prerequisites).slice(0, 50),
      lastAttemptAt: boundedSignalText(item.lastAttemptAt, 40),
    })),
    experience: {
      title: boundedSignalText(experience.title, 300),
      domain: boundedSignalText(experience.domain, 80),
      trigger: boundedSignalText(experience.trigger, 2000),
      misconception: boundedSignalText(experience.misconception, 2000),
      solution: boundedSignalText(experience.solution, 4000),
      counterExample: boundedSignalText(experience.counterExample, 2000),
      boundary: boundedSignalText(experience.boundary, 2000),
      source: boundedSignalText(experience.source, 80),
      status: ['draft', 'candidate'].includes(experience.status) ? experience.status : 'candidate',
    },
  }
}

export function normalizeSignals(input) {
  const raw = isRecord(input) ? input : {}
  return {
    ...raw,
    signals: records(raw.signals).map((signal) => ({
      ...copyTextFields(signal, ['id', 'kind', 'severity', 'title', 'why']),
      ...(isRecord(signal.action) ? { action: { ...signal.action, view: text(signal.action.view) } } : {}),
    })),
    improvements: records(raw.improvements).slice(0, 10).map(normalizeImprovement),
  }
}

const EMPTY_OFFLINE = {
  config: { version: 'offline', profiles: [], activeProfileId: null, prefs: {} },
  notes: [], cards: [], reviews: [], conversations: [], memory: [], skills: [], plugins: [], runs: [], experiences: [],
  plan: { version: 1, courses: [], assignments: [], todos: [], checkins: [] },
  teams: { teams: [], runs: [], presets: [], chats: [] },
  social: null,
  canvas: {
    version: CANVAS_VERSION, nodes: [], edges: [], rooms: [], activeRoomId: null,
    overviewView: { x: 0, y: 0, zoom: 1 }, view: { x: 0, y: 0, zoom: 1 },
  },
  workflows: { version: 1, workflows: [] },
  mcp: { version: 1, servers: [] },
}

export function normalizeOfflineState(saved, defaults = {}) {
  const base = { ...EMPTY_OFFLINE, ...(isRecord(defaults) ? defaults : {}) }
  if (!isRecord(saved)) return base
  const arrayKeys = ['notes', 'cards', 'reviews', 'conversations', 'memory', 'skills', 'plugins', 'runs', 'experiences']
  const out = {}
  out.config = isRecord(saved.config) ? normalizeConfig(saved.config, base.config) : base.config
  for (const key of arrayKeys) {
    if (saved[key] === undefined || !Array.isArray(saved[key])) out[key] = base[key]
    else out[key] = records(saved[key])
  }
  if (Array.isArray(saved.notes)) out.notes = out.notes.map(normalizeNote).filter(Boolean)
  if (Array.isArray(saved.cards)) out.cards = out.cards.map(normalizeCard).filter(Boolean)
  if (Array.isArray(saved.reviews)) out.reviews = out.reviews.map(normalizeReview)
  if (Array.isArray(saved.memory)) out.memory = out.memory.map(normalizeMemory)
  if (Array.isArray(saved.skills)) out.skills = out.skills.map(normalizeSkill)
  if (Array.isArray(saved.plugins)) out.plugins = out.plugins.map(normalizePlugin)
  if (Array.isArray(saved.runs)) out.runs = out.runs.map(normalizeRun)
  if (Array.isArray(saved.experiences)) out.experiences = out.experiences.map(normalizeExperience)
  out.plan = isRecord(saved.plan) ? normalizePlan(saved.plan) : base.plan
  out.teams = isRecord(saved.teams) ? normalizeTeams(saved.teams) : base.teams
  out.social = saved.social === undefined ? base.social : isRecord(saved.social) ? normalizeSocial(saved.social) : base.social
  out.canvas = isRecord(saved.canvas) ? normalizeCanvas(saved.canvas) : base.canvas
  out.workflows = isRecord(saved.workflows) ? normalizeWorkflows(saved.workflows) : base.workflows
  out.mcp = isRecord(saved.mcp) ? normalizeMcp(saved.mcp) : base.mcp
  return out
}

export function normalizeCitations(input) {
  return records(input).filter((item) => text(item.title).trim()).map((item) => ({
    title: text(item.title),
    level: Math.max(1, Math.min(5, Math.round(number(item.level, 1)))),
    verified: item.verified === true,
    doi: text(item.doi),
    venue: text(item.venue),
    abstract: text(item.abstract),
  }))
}

export function normalizeChart(input) {
  if (!isRecord(input)) return null
  const kind = input.kind === 'bars' ? 'bars' : 'curves'
  const chart = { kind, title: text(input.title), subtitle: text(input.subtitle) }
  if (kind === 'curves') {
    if ('note' in input) chart.note = text(input.note)
    return chart
  }
  if (!Array.isArray(input.labels) || !input.labels.length || !input.labels.every((label) => typeof label === 'string')) return null
  if (!Array.isArray(input.series) || !input.series.length) return null
  const series = []
  for (const item of input.series) {
    if (!isRecord(item)) continue
    if (!text(item.name).trim() || !Array.isArray(item.values)) return null
    series.push({
      name: text(item.name),
      color: text(item.color),
      values: input.labels.map((_, index) => number(item.values[index])),
    })
  }
  if (!series.length) return null
  chart.labels = [...input.labels]
  chart.series = series
  if ('note' in input) chart.note = text(input.note)
  return chart
}

export function normalizeSnapshot(input) {
  const raw = isRecord(input) ? input : {}
  return {
    nodeIds: strings(raw.nodeIds),
    focusId: text(raw.focusId),
    caption: text(raw.caption),
  }
}

export function shouldUseRecoveryWorkspace(status, needsLogin) {
  return status === 'offline' || status === 'error' || needsLogin === true
}
