/**
 * COISLE 共同成长 · 种子 / 项目 / 周检 / 承诺等级
 * ------------------------------------------------------------
 * 纯函数模块：只做归一化、校验与聚合，不直接读写存储。
 * 云端由 routes.mjs 用 readDoc/writeDoc 持久化；本地由 server/index.js
 * 用 store.readJSON/store.writeJSON 持久化，两边共享同一套 JSON 形状。
 */

export const SEED_VERSION = 1
export const SEED_MAX_TEXT = 2000
export const SEED_MAX_ITEMS = 500
export const PROJECT_VERSION = 1
export const PROJECT_MAX_ITEMS = 200
export const PROJECT_DEPTHS = Object.freeze(['skim', 'study', 'research'])
export const PROJECT_STATUSES = Object.freeze(['active', 'paused', 'done'])
export const CLAIM_STATUSES = Object.freeze(['open', 'supported', 'refuted'])
export const COMMITMENT_VERSION = 1
export const COMMITMENT_LEVELS = Object.freeze(['remind', 'commit', 'strict'])
export const DEFAULT_COMMITMENT = 'remind'
export const DEFAULT_FOCUS_MINUTES = 25
export const FOCUS_MINUTES_MIN = 5
export const FOCUS_MINUTES_MAX = 120
export const MAX_COMMITMENT_SESSIONS = 200

const DAY = 24 * 60 * 60 * 1000
const WEEK_DAYS = 7

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const number = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
const iso = (value, fallback = '') => {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback
}
const clamp = (value, min, max, fallback) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}
const localDateKey = (date) => {
  const d = date instanceof Date ? date : new Date(date)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function newGrowthId(prefix = 'g') {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return `${prefix}_${uuid.replace(/-/g, '').slice(0, 16)}`
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function fail(statusCode, message, code) {
  return Object.assign(new Error(message), { statusCode, code })
}

// ---------------------------------------------------------------------------
// 种子（Seed）→ 项目（Project）
// ---------------------------------------------------------------------------

export function normalizeSeed(raw, index = 0) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const content = text(value.text, SEED_MAX_TEXT)
  if (!content) return null
  return {
    id: text(value.id, 80) || `seed_${index + 1}`,
    text: content,
    source: text(value.source, 200),
    concepts: [...new Set((Array.isArray(value.concepts) ? value.concepts : []).map((item) => text(item, 80)).filter(Boolean))].slice(0, 20),
    createdAt: iso(value.createdAt),
    promotedTo: text(value.promotedTo, 500),
    status: value.status === 'archived' ? 'archived' : 'open',
  }
}

export function normalizeSeedsDoc(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .map((item, index) => normalizeSeed(item, index))
    .filter(Boolean)
    .slice(-SEED_MAX_ITEMS)
  return { version: SEED_VERSION, items }
}

export function addSeed(input, payload = {}, now = new Date()) {
  const doc = normalizeSeedsDoc(input)
  const raw = String(payload?.text ?? '')
  const content = text(raw, SEED_MAX_TEXT)
  if (!content) throw fail(400, '种子内容不能为空', 'SEED_EMPTY')
  if (raw.trim().length > SEED_MAX_TEXT) throw fail(400, `种子最多 ${SEED_MAX_TEXT} 字`, 'SEED_TOO_LONG')
  if (doc.items.length >= SEED_MAX_ITEMS) throw fail(400, `种子最多 ${SEED_MAX_ITEMS} 条，先归档或删除一些吧`, 'SEED_LIMIT')
  const seed = {
    id: newGrowthId('seed'),
    text: content,
    source: text(payload?.source, 200),
    concepts: [],
    createdAt: iso(now) || new Date().toISOString(),
    promotedTo: '',
    status: 'open',
  }
  return { doc: { ...doc, items: [seed, ...doc.items].slice(0, SEED_MAX_ITEMS) }, seed }
}

export function patchSeed(input, id, payload = {}) {
  const doc = normalizeSeedsDoc(input)
  const index = doc.items.findIndex((item) => item.id === id)
  if (index < 0) throw fail(404, '种子不存在', 'SEED_NOT_FOUND')
  const current = doc.items[index]
  const next = { ...current }
  if (payload?.text !== undefined) {
    const raw = String(payload.text ?? '')
    const content = text(raw, SEED_MAX_TEXT)
    if (!content) throw fail(400, '种子内容不能为空', 'SEED_EMPTY')
    if (raw.trim().length > SEED_MAX_TEXT) throw fail(400, `种子最多 ${SEED_MAX_TEXT} 字`, 'SEED_TOO_LONG')
    next.text = content
  }
  if (payload?.status !== undefined) {
    if (!['open', 'archived'].includes(payload.status)) throw fail(400, '状态只能是 open 或 archived', 'BAD_SEED_STATUS')
    next.status = payload.status
  }
  if (Array.isArray(payload?.concepts)) {
    next.concepts = [...new Set(payload.concepts.map((item) => text(item, 80)).filter(Boolean))].slice(0, 20)
  }
  const items = [...doc.items]
  items[index] = next
  return { doc: { ...doc, items }, seed: next }
}

export function deleteSeed(input, id) {
  const doc = normalizeSeedsDoc(input)
  const items = doc.items.filter((item) => item.id !== id)
  if (items.length === doc.items.length) throw fail(404, '种子不存在', 'SEED_NOT_FOUND')
  return { doc: { ...doc, items }, deleted: true }
}

/** 转出后回写 promotedTo 并归档；种子本身不删除，保留来路。 */
export function markSeedPromoted(input, id, promotedTo) {
  const doc = normalizeSeedsDoc(input)
  const index = doc.items.findIndex((item) => item.id === id)
  if (index < 0) throw fail(404, '种子不存在', 'SEED_NOT_FOUND')
  const seed = { ...doc.items[index], promotedTo: text(promotedTo, 500), status: 'archived' }
  const items = [...doc.items]
  items[index] = seed
  return { doc: { ...doc, items }, seed }
}

export function seedNotePayload(seed, payload = {}) {
  const title = text(payload?.title, 120) || text(seed.text, 40) || '未命名种子'
  const body = [
    `---`,
    `title: ${title.replace(/[\r\n]/g, ' ')}`,
    `created: ${localDateKey(new Date())}`,
    `tags: []`,
    `source: ${seed.source ? seed.source.replace(/[\r\n]/g, ' ') : '种子'}`,
    `---`,
    '',
    `# ${title}`,
    '',
    seed.text,
    '',
    `> 由种子「${text(seed.text, 40)}」转成。来源：${seed.source || '未标注'}。`,
    '',
  ].join('\n')
  return { title, folder: '种子', content: body }
}

function normalizeClaim(raw, index = 0) {
  const value = typeof raw === 'string' ? { text: raw } : (raw && typeof raw === 'object' ? raw : {})
  const content = text(value.text, 1000)
  if (!content) return null
  return {
    id: text(value.id, 80) || `claim_${index + 1}`,
    text: content,
    status: CLAIM_STATUSES.includes(value.status) ? value.status : 'open',
    createdAt: iso(value.createdAt),
  }
}

function normalizeTask(raw, index = 0) {
  const value = typeof raw === 'string' ? { text: raw } : (raw && typeof raw === 'object' ? raw : {})
  const content = text(value.text, 300)
  if (!content) return null
  return {
    id: text(value.id, 80) || `task_${index + 1}`,
    text: content,
    done: value.done === true,
    createdAt: iso(value.createdAt),
  }
}

function normalizeArtifact(raw) {
  if (typeof raw === 'string') return text(raw, 300)
  const value = raw && typeof raw === 'object' ? raw : {}
  return text(value.title || value.text || value.name, 300)
}

export function normalizeProject(raw, index = 0) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const depth = PROJECT_DEPTHS.includes(value.depth) ? value.depth : 'study'
  const status = PROJECT_STATUSES.includes(value.status) ? value.status : 'active'
  const createdAt = iso(value.createdAt)
  return {
    id: text(value.id, 80) || `project_${index + 1}`,
    title: text(value.title, 200) || '未命名项目',
    question: text(value.question, 2000),
    depth,
    status,
    claims: (Array.isArray(value.claims) ? value.claims : []).map((item, i) => normalizeClaim(item, i)).filter(Boolean).slice(0, 100),
    tasks: (Array.isArray(value.tasks) ? value.tasks : []).map((item, i) => normalizeTask(item, i)).filter(Boolean).slice(0, 200),
    artifacts: (Array.isArray(value.artifacts) ? value.artifacts : []).map(normalizeArtifact).filter(Boolean).slice(0, 100),
    seedId: text(value.seedId, 80),
    createdAt,
    updatedAt: iso(value.updatedAt, createdAt),
  }
}

export function normalizeProjectsDoc(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .map((item, index) => normalizeProject(item, index))
    .filter(Boolean)
    .slice(-PROJECT_MAX_ITEMS)
  return { version: PROJECT_VERSION, items }
}

export function addProject(input, payload = {}, now = new Date()) {
  const doc = normalizeProjectsDoc(input)
  if (doc.items.length >= PROJECT_MAX_ITEMS) throw fail(400, `项目最多 ${PROJECT_MAX_ITEMS} 个，先收尾一些吧`, 'PROJECT_LIMIT')
  const at = iso(now) || new Date().toISOString()
  const project = normalizeProject({
    id: newGrowthId('project'),
    title: payload?.title || '未命名项目',
    question: payload?.question || '',
    depth: payload?.depth,
    status: payload?.status,
    claims: payload?.claims,
    tasks: payload?.tasks,
    artifacts: payload?.artifacts,
    seedId: payload?.seedId || '',
    createdAt: at,
    updatedAt: at,
  })
  return { doc: { ...doc, items: [project, ...doc.items] }, project }
}

export function patchProject(input, id, payload = {}, now = new Date()) {
  const doc = normalizeProjectsDoc(input)
  const index = doc.items.findIndex((item) => item.id === id)
  if (index < 0) throw fail(404, '项目不存在', 'PROJECT_NOT_FOUND')
  const current = doc.items[index]
  const next = { ...current }
  const changed = []
  if (payload?.title !== undefined) {
    next.title = text(payload.title, 200) || '未命名项目'
    changed.push('title')
  }
  if (payload?.question !== undefined) {
    next.question = text(payload.question, 2000)
    changed.push('question')
  }
  if (payload?.depth !== undefined) {
    if (!PROJECT_DEPTHS.includes(payload.depth)) throw fail(400, '深度只能是 skim / study / research', 'BAD_PROJECT_DEPTH')
    next.depth = payload.depth
    changed.push('depth')
  }
  if (payload?.status !== undefined) {
    if (!PROJECT_STATUSES.includes(payload.status)) throw fail(400, '状态只能是 active / paused / done', 'BAD_PROJECT_STATUS')
    next.status = payload.status
    changed.push('status')
  }
  if (payload?.addTask !== undefined) {
    const task = normalizeTask(payload.addTask, next.tasks.length)
    if (!task) throw fail(400, '任务内容不能为空', 'EMPTY_TASK')
    next.tasks = [...next.tasks, { ...task, id: newGrowthId('task') }].slice(0, 200)
    changed.push('tasks')
  }
  if (payload?.addClaim !== undefined) {
    const claim = normalizeClaim(payload.addClaim, next.claims.length)
    if (!claim) throw fail(400, 'claim 内容不能为空', 'EMPTY_CLAIM')
    next.claims = [...next.claims, { ...claim, id: newGrowthId('claim'), createdAt: iso(now) }].slice(0, 100)
    changed.push('claims')
  }
  if (payload?.task && typeof payload.task === 'object' && payload.task.id) {
    const taskId = text(payload.task.id, 80)
    const found = next.tasks.find((item) => item.id === taskId)
    if (!found) throw fail(404, '任务不存在', 'TASK_NOT_FOUND')
    next.tasks = next.tasks.map((item) => {
      if (item.id !== taskId) return item
      return {
        ...item,
        ...(payload.task.text !== undefined ? { text: text(payload.task.text, 300) || item.text } : {}),
        ...(payload.task.done !== undefined ? { done: payload.task.done === true } : {}),
      }
    })
    changed.push('tasks')
  }
  if (payload?.claim && typeof payload.claim === 'object' && payload.claim.id) {
    const claimId = text(payload.claim.id, 80)
    const found = next.claims.find((item) => item.id === claimId)
    if (!found) throw fail(404, 'claim 不存在', 'CLAIM_NOT_FOUND')
    if (payload.claim.status !== undefined && !CLAIM_STATUSES.includes(payload.claim.status)) {
      throw fail(400, 'claim 状态不合法', 'BAD_CLAIM_STATUS')
    }
    next.claims = next.claims.map((item) => {
      if (item.id !== claimId) return item
      return {
        ...item,
        ...(payload.claim.text !== undefined ? { text: text(payload.claim.text, 1000) || item.text } : {}),
        ...(payload.claim.status !== undefined ? { status: payload.claim.status } : {}),
      }
    })
    changed.push('claims')
  }
  if (Array.isArray(payload?.claims)) {
    next.claims = payload.claims.map((item, i) => normalizeClaim(item, i)).filter(Boolean).slice(0, 100)
    changed.push('claims')
  }
  if (Array.isArray(payload?.tasks)) {
    next.tasks = payload.tasks.map((item, i) => normalizeTask(item, i)).filter(Boolean).slice(0, 200)
    changed.push('tasks')
  }
  if (Array.isArray(payload?.artifacts)) {
    next.artifacts = payload.artifacts.map(normalizeArtifact).filter(Boolean).slice(0, 100)
    changed.push('artifacts')
  }
  next.updatedAt = iso(now) || new Date().toISOString()
  const items = [...doc.items]
  items[index] = next
  return { doc: { ...doc, items }, project: next, changed: [...new Set(changed)] }
}

export function deleteProject(input, id) {
  const doc = normalizeProjectsDoc(input)
  const items = doc.items.filter((item) => item.id !== id)
  if (items.length === doc.items.length) throw fail(404, '项目不存在', 'PROJECT_NOT_FOUND')
  return { doc: { ...doc, items }, deleted: true }
}

// ---------------------------------------------------------------------------
// 承诺等级（Commitment）
// ---------------------------------------------------------------------------

export function normalizeCommitmentPrefs(input) {
  const prefs = input && typeof input === 'object' ? (input.prefs && typeof input.prefs === 'object' ? input.prefs : input) : {}
  const level = COMMITMENT_LEVELS.includes(prefs.commitment) ? prefs.commitment : DEFAULT_COMMITMENT
  const focusMinutes = Math.round(clamp(prefs.focusMinutes, FOCUS_MINUTES_MIN, FOCUS_MINUTES_MAX, DEFAULT_FOCUS_MINUTES))
  return { level, focusMinutes }
}

/** 校验 PUT /api/commitment 的请求体；只接受 level / focusMinutes。 */
export function validateCommitmentPatch(payload = {}) {
  const body = payload && typeof payload === 'object' ? payload : {}
  const patch = {}
  if (body.level !== undefined) {
    if (!COMMITMENT_LEVELS.includes(body.level)) {
      throw fail(400, `承诺等级只能是 ${COMMITMENT_LEVELS.join(' / ')}`, 'BAD_COMMITMENT')
    }
    patch.level = body.level
  }
  if (body.focusMinutes !== undefined) {
    const minutes = Number(body.focusMinutes)
    if (!Number.isFinite(minutes) || minutes < FOCUS_MINUTES_MIN || minutes > FOCUS_MINUTES_MAX) {
      throw fail(400, `专注时长需在 ${FOCUS_MINUTES_MIN}–${FOCUS_MINUTES_MAX} 分钟之间`, 'BAD_FOCUS_MINUTES')
    }
    patch.focusMinutes = Math.round(minutes)
  }
  if (!Object.keys(patch).length) throw fail(400, '没有可更新的承诺设置', 'EMPTY_COMMITMENT_PATCH')
  return patch
}

export function normalizeCommitmentDoc(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const sessions = (Array.isArray(raw.sessions) ? raw.sessions : [])
    .slice(-MAX_COMMITMENT_SESSIONS)
    .map((session, index) => {
      const value = session && typeof session === 'object' ? session : {}
      const startedAt = iso(value.startedAt, iso(value.endedAt))
      const endedAt = iso(value.endedAt)
      if (!startedAt && !endedAt) return null
      return {
        id: text(value.id, 80) || `commit_${index + 1}`,
        minutes: Math.round(clamp(value.minutes, 1, FOCUS_MINUTES_MAX, DEFAULT_FOCUS_MINUTES)),
        startedAt,
        endedAt,
        completed: value.completed === true,
      }
    })
    .filter(Boolean)
  return { version: COMMITMENT_VERSION, sessions }
}

export function recordCommitmentSession(input, payload = {}, now = new Date()) {
  const doc = normalizeCommitmentDoc(input)
  const at = iso(now) || new Date().toISOString()
  const session = {
    id: text(payload?.id, 80) || newGrowthId('commit'),
    minutes: Math.round(clamp(payload?.minutes, 1, FOCUS_MINUTES_MAX, DEFAULT_FOCUS_MINUTES)),
    startedAt: iso(payload?.startedAt, at),
    endedAt: iso(payload?.endedAt) || (payload?.completed === true ? at : ''),
    completed: payload?.completed === true,
  }
  const sessions = [...doc.sessions.filter((item) => item.id !== session.id), session].slice(-MAX_COMMITMENT_SESSIONS)
  return { doc: { version: COMMITMENT_VERSION, sessions }, session }
}

export function commitmentToday(sessions, now = new Date()) {
  const today = localDateKey(now)
  const todaySessions = (Array.isArray(sessions) ? sessions : []).filter((session) => localDateKey(session.startedAt || session.endedAt) === today)
  return {
    date: today,
    sessions: todaySessions.length,
    minutes: todaySessions.reduce((sum, session) => sum + number(session.minutes), 0),
  }
}

// ---------------------------------------------------------------------------
// 周检（Weekly Review）
// ---------------------------------------------------------------------------

function collectTags(notes, cards) {
  const counts = new Map()
  const bump = (tag) => {
    const name = text(tag, 60)
    if (!name) return
    counts.set(name, (counts.get(name) || 0) + 1)
  }
  for (const note of Array.isArray(notes) ? notes : []) {
    for (const tag of Array.isArray(note?.tags) ? note.tags : []) bump(tag)
  }
  for (const card of Array.isArray(cards) ? cards : []) {
    for (const tag of Array.isArray(card?.tags) ? card.tags : []) bump(tag)
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh'))
    .slice(0, 5)
}

function sanitizeAction(action) {
  return {
    id: text(action.id, 60),
    title: text(action.title, 120),
    why: text(action.why, 240),
    prompt: text(action.prompt, 400),
    view: text(action.view, 30),
  }
}

export function buildWeeklyReview(input = {}, now = new Date()) {
  const nowDate = now instanceof Date ? now : new Date(now)
  const nowMs = nowDate.getTime()
  const fromMs = nowMs - WEEK_DAYS * DAY
  const fromISO = new Date(fromMs).toISOString()
  const toISO = nowDate.toISOString()
  const inWeek = (value) => {
    const ms = typeof value === 'number' ? value : Date.parse(value)
    return Number.isFinite(ms) && ms >= fromMs && ms <= nowMs
  }

  const notes = Array.isArray(input.notes) ? input.notes : []
  const cards = Array.isArray(input.cards) ? input.cards : []
  const reviews = Array.isArray(input.reviews) ? input.reviews : []
  const plan = input.plan && typeof input.plan === 'object' ? input.plan : {}
  const focusSessions = Array.isArray(input.focusSessions) ? input.focusSessions : []

  const weekNotes = notes.filter((note) => inWeek(note?.mtime instanceof Date ? note.mtime.toISOString() : note?.mtime))
  const weekReviews = reviews.filter((review) => inWeek(review?.at))
  const dueCards = cards.filter((card) => {
    const due = Date.parse(card?.srs?.due)
    return Number.isFinite(due) && due <= nowMs
  })
  const todos = Array.isArray(plan.todos) ? plan.todos : []
  const assignments = Array.isArray(plan.assignments) ? plan.assignments : []
  const todayKey = localDateKey(nowDate)
  const overdue = assignments.filter((assignment) => assignment?.status !== 'done' && assignment?.due && String(assignment.due).slice(0, 10) < todayKey)

  const activeDays = new Set()
  for (const note of weekNotes) {
    const ms = Date.parse(note?.mtime)
    if (Number.isFinite(ms)) activeDays.add(localDateKey(new Date(ms)))
  }
  for (const review of weekReviews) {
    const ms = Date.parse(review?.at)
    if (Number.isFinite(ms)) activeDays.add(localDateKey(new Date(ms)))
  }
  for (const checkin of Array.isArray(plan.checkins) ? plan.checkins : []) {
    if (inWeek(checkin?.at)) activeDays.add(localDateKey(new Date(checkin.at)))
  }
  for (const session of focusSessions) {
    const at = session?.endedAt || session?.startedAt
    if (inWeek(at)) activeDays.add(localDateKey(new Date(at)))
  }

  const recurringTags = collectTags(notes, cards)
  const stats = {
    notesAdded: weekNotes.length,
    reviews: weekReviews.length,
    dueCards: dueCards.length,
    todosDone: todos.filter((todo) => todo?.done === true).length,
    todosTotal: todos.length,
    overdueAssignments: overdue.length,
    recurringTags,
    activeDays: activeDays.size,
  }

  const hasAny = stats.notesAdded > 0 || stats.reviews > 0 || stats.todosTotal > 0 || cards.length > 0 || notes.length > 0
  const highlights = []
  if (hasAny) {
    if (stats.notesAdded || stats.reviews) {
      highlights.push(`近 7 天：新增 ${stats.notesAdded} 篇笔记，完成 ${stats.reviews} 次主动回忆。`)
    }
    if (stats.activeDays >= 2) highlights.push(`有 ${stats.activeDays} 天留下了学习记录，节奏比时长更重要。`)
    if (stats.dueCards > 0) highlights.push(`现在有 ${stats.dueCards} 张闪卡到期，几分钟就能清掉一批。`)
    if (stats.overdueAssignments > 0) highlights.push(`有 ${stats.overdueAssignments} 项作业已过截止日；先做最小的一步就够。`)
    if (recurringTags.length) highlights.push(`「${recurringTags[0].tag}」反复出现（${recurringTags[0].count} 次），也许值得单独整理。`)
  }

  const suggestedActions = []
  if (stats.dueCards > 0) {
    suggestedActions.push(sanitizeAction({
      id: 'review-due',
      title: `先清 ${stats.dueCards} 张到期闪卡`,
      why: '到期卡片是记忆曲线最省力的切入点，不需要额外规划。',
      prompt: '帮我用主动回忆过一遍今天到期的闪卡：一次只问一张，等我回答后再给反馈。',
      view: 'cards',
    }))
  }
  if (stats.overdueAssignments > 0) {
    suggestedActions.push(sanitizeAction({
      id: 'overdue-first-step',
      title: `把逾期作业拆成第一步（${stats.overdueAssignments} 项）`,
      why: '逾期本身不说明什么，卡住往往是因为下一步不够小。',
      prompt: `我有 ${stats.overdueAssignments} 项作业逾期了。请帮我把最紧急的一项拆成今天 15 分钟内能完成的第一步，不要评判我。`,
      view: 'plan',
    }))
  }
  if (stats.notesAdded > 0 && stats.reviews === 0) {
    suggestedActions.push(sanitizeAction({
      id: 'notes-to-cards',
      title: '把本周的笔记变成闪卡',
      why: '写下来不等于记住；挑 2 条做成问答就能开始主动回忆。',
      prompt: '从我这周新增的笔记里挑 2 条最值得记住的内容，帮我改写成闪卡（正面问题、背面答案）。',
      view: 'cards',
    }))
  }
  if (recurringTags.length) {
    suggestedActions.push(sanitizeAction({
      id: 'recurring-tag',
      title: `整理反复出现的「${recurringTags[0].tag}」`,
      why: `它在你的笔记和卡片里出现了 ${recurringTags[0].count} 次，说明它可能是主线。`,
      prompt: `「${recurringTags[0].tag}」在我的记录里反复出现。先别急着总结，帮我提三个能检验我是否真的理解它的问题。`,
      view: 'chat',
    }))
  }
  if (!suggestedActions.length) {
    if (hasAny) {
      suggestedActions.push(sanitizeAction({
        id: 'capture-seed',
        title: '记一条下周想推进的种子',
        why: '这周比较安静也没关系。把脑子里悬着的一件事写下来，下周就不用重新想起来。',
        prompt: '帮我记一条种子：我最近一直想做但还没开始的一件事是……',
        view: 'growth',
      }))
    } else {
      suggestedActions.push(sanitizeAction({
        id: 'start-tiny',
        title: '先记下一条种子',
        why: '这一周还没有留下记录。不用补作业，也不用自责，想到什么写一句就好。',
        prompt: '我想先记下最近在思考的一件事：',
        view: 'growth',
      }))
    }
  }

  return {
    range: { from: fromISO, to: toISO, days: WEEK_DAYS },
    stats,
    highlights: highlights.slice(0, 4),
    suggestedActions: suggestedActions.slice(0, 3),
  }
}