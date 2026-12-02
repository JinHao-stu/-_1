/**
 * COISLE v6 · 事件账本（append-only）
 * ------------------------------------------------------------
 * 只记录「已经发生的事实」，不存业务状态。业务状态仍在 plan/cards/teams 等文档里。
 * 设计约束（见方案 5 节）：
 *  - 单条 ≤8KB；不存原始答案、模型推理、笔记正文；只存 id、分数、长度、路径、计数、哈希。
 *  - 最多 2000 条，超出丢弃最旧 25%，记 truncatedBeforeSeq。
 *  - 幂等：id 或 `${type}:${requestId}` 只记一次。
 *  - 哈希链：每条存 prevHash/hash，verifyEvents 可检出篡改。
 *  - 所有时间由调用方注入，保证重放可复现。
 */
import { sha256Hex } from './site-logs.mjs'

export const EVENT_VERSION = 1
export const MAX_EVENTS = 2000
export const MAX_ARCHIVE = 8000
// 归档按条数还不够：每次追加都要整篇重写文档，体积必须封顶。
export const MAX_ARCHIVE_CHARS = 1_000_000
export const MAX_BATCH = 50
export const MAX_EVENT_CHARS = 8000
export const TRUNCATE_RATIO = 0.25

export const EVENT_TYPES = Object.freeze([
  'run.started',
  'context.built',
  'model.requested',
  'model.completed',
  'model.failed',
  'tool.called',
  'artifact.emitted',
  'answer.graded',
  'quiz.answered',
  'card.reviewed',
  'lesson.phase',
  'lesson.completed',
  'diagnosis.hypothesized',
  'assessment.created',
  'committee.reviewed',
  'committee.applied',
  'twin.updated',
  'seed.captured',
  'seed.created',
  'seed.updated',
  'seed.deleted',
  'seed.promoted',
  'project.created',
  'project.updated',
  'project.deleted',
  'review.completed',
  'commitment.updated',
  'commitment.session',
  'scout.proposed',
  'skill.proposed',
  'skill.installed',
  'dream.generated',
  'ui.unknown',
  'stance.taken',
  'move.selected',
  'signal.raised',
  'signal.acted',
  'intervention.dismissed',
  // 证据与查证：结论必须能在事实层被追溯（v7 S2）
  'claim.created',
  'evidence.linked',
  'evidence.rejected',  'evidence.trace_opened',
  'evidence.trace_throttled',
  'verification.stamped',
  'verification.failed',
  // 查证者结构隔离（v7 S13）：会话上出现账本写句柄必须显形成事件，不能静默 500。
  'verifier.write_denied',
  // 单块重生成（v7 S12）：只改排版可沿用旧戳，新增原子/换来源/删事实必须重查。
  'ui.regen.stamps_reused',
  'ui.regen.needs_reverify',
  'ui.regen.blocked',
  // 统一观测写回（v7 每个面两条边的第二条边）：canvas / dream / workflow 三个面
  // 都复用这一条，面名与行为放在 payload.surface / payload.kind 里，不再另造类型。
  'learning.observation',
  'disclosure.blocked',
  'tool.approval.requested',
  'tool.approval.approved',
  'tool.approval.denied',
  'memory.superseded',
  'consolidation.completed',
  // 自治区沙箱可观测：崩溃不再只是白屏
  'region.loaded',
  'region.degraded',
  'embed.policy_denied',
  'embed.surface_released',
  'region.reloaded',
  // 委派主干：拆题、派单、验收、分歧都要能被回放
  'delegation.planned',
  'delegation.dispatched',
  'delegation.incomplete',
  'delegation.divergence',
  'gateway.throttled',
  'assembly.drafted',
  'assembly.downgraded',
  'assembly.blocked',
  'assembly.conflict_recorded',
  'inspection.completed',
  'inspection.proposal.acted',
  'affect.inferred',
  'affect.soothed',
  'affect.declined',
  'fusion.sidequest_created',
  'fusion.argument_judged',
  'fusion.teachback_generated',
  'fusion.question_generated',
  // 受控进化：提案、评测、发布、回滚、日落复核都要能回放
  'evolution.proposed',
  'evolution.evaluated',
  'evolution.released',
  'evolution.rolled_back',
  'evolution.sunset_reviewed',
  // 导图与画布服务端化：每次保存与淘汰都可回放
  'mindmap.saved',
  'mindmap.evicted',
  'learning.activity',
  'reading.synced',
  'evaluation.completed',
])

const ACTORS = new Set(['user', 'agent', 'system'])
const HEX64 = /^[0-9a-f]{64}$/

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const iso = (value, fallback = '') => {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback
}

export function newEventId() {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return `evt_${uuid.replace(/-/g, '').slice(0, 20)}`
  return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

/** 只保留允许入库的标量；对象/数组压成 JSON 字符串并截断。 */
function sanitizePayload(payload) {
  if (payload === null || payload === undefined) return {}
  if (typeof payload !== 'object') return { value: text(payload, 400) }
  const out = {}
  for (const [key, value] of Object.entries(payload)) {
    const name = text(key, 60)
    if (!name) continue
    if (value === null || value === undefined) continue
    if (typeof value === 'string') out[name] = text(value, 1200)
    else if (typeof value === 'number') out[name] = Number.isFinite(value) ? value : null
    else if (typeof value === 'boolean') out[name] = value
    else if (Array.isArray(value)) out[name] = value.slice(0, 20).map((item) => (typeof item === 'string' ? text(item, 200) : Number.isFinite(Number(item)) ? Number(item) : null))
    else out[name] = text(JSON.stringify(value), 800)
  }
  return out
}

function chainPayload(event) {
  return JSON.stringify([event.id, event.seq, event.at, event.type, event.actor, event.runId, event.sessionId, event.conceptId, event.requestId, event.payload])
}

export function emptyEventDoc() {
  return { version: EVENT_VERSION, lastSeq: 0, truncatedBeforeSeq: 0, events: [], archive: [], updatedAt: '' }
}

export function normalizeEvent(input, { seq = 0 } = {}) {
  if (!input || typeof input !== 'object') return null
  const id = text(input.id, 100)
  const type = text(input.type, 60)
  const at = iso(input.at)
  if (!id || !type || !at) return null
  // 未知类型保留（向前兼容），但记录时前端会看到 ui.unknown 之外的原始 type。
  const payload = sanitizePayload(input.payload)
  const event = {
    id,
    seq: Number.isFinite(Number(input.seq)) && Number(input.seq) > 0 ? Math.floor(Number(input.seq)) : seq,
    v: EVENT_VERSION,
    at,
    type,
    actor: ACTORS.has(input.actor) ? input.actor : 'system',
    runId: text(input.runId, 100),
    sessionId: text(input.sessionId, 100),
    conceptId: text(input.conceptId, 160),
    requestId: text(input.requestId, 120),
    payload,
    prevHash: HEX64.test(String(input.prevHash || '')) ? String(input.prevHash) : '',
    hash: HEX64.test(String(input.hash || '')) ? String(input.hash) : '',
  }
  if (chainPayload(event).length > MAX_EVENT_CHARS) {
    event.payload = { truncated: true }
  }
  return event
}

/** 接受空、裸数组、对象三种旧形态；不改写既有事件，只做结构归一。 */
export function normalizeEventDoc(input, { now = new Date() } = {}) {
  const raw = Array.isArray(input) ? { events: input } : (input && typeof input === 'object' ? input : {})
  const list = Array.isArray(raw.events) ? raw.events : []
  const seen = new Set()
  const events = []
  let maxSeq = 0
  for (const item of list) {
    const candidate = item && typeof item === 'object' && !item.id ? { ...item, id: `evt_legacy_${events.length + 1}` } : item
    const event = normalizeEvent(candidate, { seq: events.length + 1 })
    if (!event || seen.has(event.id)) continue
    seen.add(event.id)
    maxSeq = Math.max(maxSeq, event.seq)
    events.push(event)
  }
  events.sort((a, b) => a.seq - b.seq)
  const lastSeq = Math.max(Number(raw.lastSeq) || 0, maxSeq)
  const archiveSeen = new Set()
  const archive = trimArchive((Array.isArray(raw.archive) ? raw.archive : []).slice(-MAX_ARCHIVE).map((item) => {
    const event = normalizeEvent(item, { seq: Number(item?.seq) || 0 })
    if (!event || archiveSeen.has(event.id)) return null
    archiveSeen.add(event.id)
    return event
  }).filter(Boolean))
  return {
    version: EVENT_VERSION,
    lastSeq,
    truncatedBeforeSeq: Math.max(0, Math.floor(Number(raw.truncatedBeforeSeq) || 0)),
    events,
    archive,
    updatedAt: iso(raw.updatedAt, ''),
  }
}

function dedupeKey(event) {
  return event.requestId ? `${event.type}:${event.requestId}` : event.id
}

/** 归档同时按条数和字符数封顶：超出就从最旧的一条开始丢。 */
function trimArchive(archive) {
  const list = archive.slice(-MAX_ARCHIVE)
  let total = 0
  for (const event of list) total += chainPayload(event).length + 160
  while (list.length && total > MAX_ARCHIVE_CHARS) {
    const dropped = list.shift()
    total -= chainPayload(dropped).length + 160
  }
  return list
}

export function verifyEvents(input) {
  const doc = normalizeEventDoc(input)
  let prev = ''
  let brokenAt = ''
  for (const event of doc.events) {
    const expectedPrev = prev
    if (event.prevHash && event.prevHash !== expectedPrev) {
      // 允许从截断点开始：首个事件的 prevHash 指向已丢弃的事件。
      if (event !== doc.events[0]) brokenAt = brokenAt || event.id
    }
    const expected = sha256Hex(`${event.prevHash}\n${chainPayload(event)}`)
    if (event.hash && event.hash !== expected) brokenAt = brokenAt || event.id
    prev = event.hash || expected
  }
  return { ok: !brokenAt, brokenAt, count: doc.events.length }
}

/**
 * 追加事件。返回新文档与统计；不修改入参。
 * @param {object|array} input 旧文档
 * @param {array} incoming 待追加事件
 * @param {{now?: Date}} options
 */
export function appendEvents(input, incoming = [], { now = new Date() } = {}) {
  const doc = normalizeEventDoc(input, { now })
  const incomingList = (Array.isArray(incoming) ? incoming : [incoming]).slice(0, MAX_BATCH)
  const seen = new Set(doc.events.map(dedupeKey))
  const events = doc.events.slice()
  let lastSeq = doc.lastSeq
  let appended = 0
  let skipped = 0

  for (const raw of incomingList) {
    const candidate = raw && typeof raw === 'object' && !raw.id ? { ...raw, id: newEventId() } : raw
    const event = normalizeEvent(candidate, { seq: lastSeq + 1 })
    if (!event) { skipped += 1; continue }
    const key = dedupeKey(event)
    if (seen.has(key)) { skipped += 1; continue }
    seen.add(key)
    lastSeq += 1
    event.seq = lastSeq
    event.prevHash = events.length ? events[events.length - 1].hash || '' : ''
    event.hash = sha256Hex(`${event.prevHash}\n${chainPayload(event)}`)
    events.push(event)
    appended += 1
  }

  let truncated = 0
  let truncatedBeforeSeq = doc.truncatedBeforeSeq
  let archive = doc.archive.slice()
  if (events.length > MAX_EVENTS) {
    const drop = Math.max(1, Math.floor(MAX_EVENTS * TRUNCATE_RATIO))
    truncated = Math.min(drop, events.length - 1)
    const dropped = events.splice(0, truncated)
    archive = trimArchive([...archive, ...dropped])
    truncatedBeforeSeq = dropped[dropped.length - 1]?.seq || truncatedBeforeSeq
  }

  return {
    doc: {
      version: EVENT_VERSION,
      lastSeq,
      truncatedBeforeSeq,
      events,
      archive,
      updatedAt: iso(now),
    },
    appended,
    skipped,
    truncated,
  }
}

export function eventsAfter(input, sinceSeq = 0, limit = 200) {
  const doc = normalizeEventDoc(input)
  const since = Math.max(0, Math.floor(Number(sinceSeq) || 0))
  return [...doc.archive, ...doc.events].filter((event) => event.seq > since).sort((a, b) => a.seq - b.seq).slice(0, Math.max(1, Math.min(500, Number(limit) || 200)))
}

/** 给 UI/读心用的摘要：不返回原始 payload，只返回计数与最近的事件类型。 */
export function summarizeEvents(input, { limit = 20 } = {}) {
  const doc = normalizeEventDoc(input)
  const byType = {}
  for (const event of doc.events) byType[event.type] = (byType[event.type] || 0) + 1
  return {
    total: doc.events.length,
    lastSeq: doc.lastSeq,
    truncatedBeforeSeq: doc.truncatedBeforeSeq,
    byType,
    recent: doc.events.slice(-Math.max(1, Math.min(50, limit))).map((event) => ({ seq: event.seq, at: event.at, type: event.type, actor: event.actor })),
  }
}