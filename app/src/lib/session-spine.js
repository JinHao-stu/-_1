/**
 * 会话主干：把「一次学习/研究」做成全站共享的对象，而不是每个页面各自死掉。
 * 纯函数 + localStorage，按 owner 隔离；页面只读写这一份状态。
 *
 * 不替代现有对话、课程、闪卡或计划数据，只记录：
 * 这一轮在学什么、走到哪一步、下一步是什么、产物落在哪、有哪些作答证据。
 */
import { getOwnerScope } from './owner-scope.js'

export const SPINE_VERSION = 1
const KEY = 'coisle.sessions.v1'
const ACTIVE = 'coisle.activeSession.v1'
const MAX_SESSIONS = 24

export const STAGES = ['intake', 'diagnose', 'teach', 'interact', 'check', 'adapt', 'consolidate', 'done']
export const STAGE_LABEL = {
  intake: '接住问题',
  diagnose: '诊断先修',
  teach: '讲解',
  interact: '动手实验',
  check: '检查',
  adapt: '换讲法',
  consolidate: '沉淀',
  done: '完成',
}

export const ARTIFACT_LABEL = {
  note: '笔记',
  card: '闪卡',
  plan: '计划',
  mindmap: '导图',
  palace: '知栖',
  team: '专家团',
  quiz: '小测',
}

const nowIso = (now = Date.now()) => new Date(now).toISOString()
const text = (value, max = 400) => String(value ?? '').trim().slice(0, max)
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function makeId(prefix = 'sess') {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  return `${prefix}_${random}`
}

function normalizeAction(raw) {
  if (!isRecord(raw)) return null
  const label = text(raw.label, 80)
  if (!label) return null
  return {
    label,
    view: text(raw.view, 40) || 'chat',
    prompt: text(raw.prompt, 1200),
    payload: isRecord(raw.payload) ? raw.payload : null,
  }
}

function normalizeArtifact(raw) {
  if (!isRecord(raw)) return null
  const kind = Object.keys(ARTIFACT_LABEL).includes(raw.kind) ? raw.kind : 'note'
  const id = text(raw.id, 160)
  if (!id) return null
  return {
    id,
    kind,
    title: text(raw.title, 160) || ARTIFACT_LABEL[kind],
    view: text(raw.view, 40) || 'vault',
    payload: isRecord(raw.payload) ? raw.payload : null,
    version: Math.max(1, Math.trunc(Number(raw.version) || 1)),
    source: text(raw.source, 120) || 'session',
    baseVersion: Math.max(0, Math.trunc(Number(raw.baseVersion) || 0)),
    at: text(raw.at, 40) || nowIso(),
  }
}

function normalizeEvidence(raw) {
  if (!isRecord(raw)) return null
  return {
    id: text(raw.id, 120) || makeId('ev'),
    kind: ['quiz', 'card', 'lesson', 'focus', 'team'].includes(raw.kind) ? raw.kind : 'quiz',
    correct: raw.correct === true ? true : raw.correct === false ? false : null,
    conceptId: text(raw.conceptId, 120),
    at: text(raw.at, 40) || nowIso(),
  }
}

export function normalizeSession(raw) {
  if (!isRecord(raw)) return null
  const stage = STAGES.includes(raw.stage) ? raw.stage : 'intake'
  return {
    id: text(raw.id, 120) || makeId(),
    mode: raw.mode === 'research' ? 'research' : 'learn',
    title: text(raw.title, 160) || '未命名会话',
    goal: text(raw.goal, 1200),
    conceptId: text(raw.conceptId, 120),
    conceptName: text(raw.conceptName, 160),
    stage,
    nextAction: normalizeAction(raw.nextAction),
    conversationId: text(raw.conversationId, 120),
    messageId: text(raw.messageId, 120),
    artifacts: (Array.isArray(raw.artifacts) ? raw.artifacts : []).map(normalizeArtifact).filter(Boolean).slice(-80),
    evidence: (Array.isArray(raw.evidence) ? raw.evidence : []).map(normalizeEvidence).filter(Boolean).slice(-200),
    learner: {
      mastery: Math.max(0, Math.min(1, Number(raw.learner?.mastery) || 0)),
      attempts: Math.max(0, Math.trunc(Number(raw.learner?.attempts) || 0)),
    },
    createdAt: text(raw.createdAt, 40) || nowIso(),
    updatedAt: text(raw.updatedAt, 40) || nowIso(),
    endedAt: text(raw.endedAt, 40),
  }
}

export function emptySpine() {
  return { version: SPINE_VERSION, sessions: [], activeId: '' }
}

export function normalizeSpine(raw) {
  if (!isRecord(raw)) return emptySpine()
  const sessions = (Array.isArray(raw.sessions) ? raw.sessions : []).map(normalizeSession).filter(Boolean).slice(-MAX_SESSIONS)
  const activeId = sessions.some((item) => item.id === raw.activeId) ? String(raw.activeId) : (sessions.at(-1)?.id || '')
  return { version: SPINE_VERSION, sessions, activeId }
}

export function readSpine(owner = getOwnerScope()) {
  try {
    const scoped = localStorage.getItem(`${KEY}.${owner}`)
    if (scoped) return normalizeSpine(JSON.parse(scoped))
    // 兼容未按 owner 分开的早期数据
    return normalizeSpine(JSON.parse(localStorage.getItem(KEY) || 'null'))
  } catch {
    return emptySpine()
  }
}

export function writeSpine(spine, owner = getOwnerScope()) {
  const value = normalizeSpine(spine)
  try {
    localStorage.setItem(`${KEY}.${owner}`, JSON.stringify(value))
    localStorage.setItem(`${ACTIVE}.${owner}`, value.activeId || '')
  } catch { /* quota / privacy mode */ }
  return value
}

export function activeSession(spine) {
  return spine?.sessions?.find((item) => item.id === spine.activeId) || null
}

export function findSession(spine, id) {
  return spine?.sessions?.find((item) => item.id === id) || null
}

export function createSession(seed = {}, now = Date.now()) {
  const iso = nowIso(now)
  return normalizeSession({
    ...seed,
    id: seed.id || makeId(),
    stage: seed.stage || 'intake',
    createdAt: seed.createdAt || iso,
    updatedAt: iso,
  })
}

export function putSession(spine, session, { activate = true } = {}) {
  const next = normalizeSession({ ...session, updatedAt: session.updatedAt || nowIso() })
  if (!next) return normalizeSpine(spine)
  const sessions = [...(spine?.sessions || []).filter((item) => item.id !== next.id), next]
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(-MAX_SESSIONS)
  return normalizeSpine({
    version: SPINE_VERSION,
    sessions,
    activeId: activate ? next.id : (spine?.activeId || next.id),
  })
}

export function startSession(spine, seed = {}, now = Date.now()) {
  const session = createSession(seed, now)
  return { spine: putSession(spine, session), session }
}

/** 同一通对话里的连续追问复用同一个会话；换了对话才新建。 */
export function ensureSession(spine, seed = {}, now = Date.now()) {
  const current = activeSession(spine)
  const conversationId = text(seed.conversationId, 120)
  if (current && !current.endedAt && conversationId && current.conversationId === conversationId) {
    const merged = normalizeSession({
      ...current,
      title: current.title === '未命名会话' && seed.title ? seed.title : (current.title || seed.title),
      goal: seed.goal || current.goal,
      mode: seed.mode || current.mode,
      updatedAt: nowIso(now),
    })
    return { spine: putSession(spine, merged), session: merged, reused: true }
  }
  if (current && !current.endedAt && !conversationId && !current.conversationId) {
    return { spine, session: current, reused: true }
  }
  return { ...startSession(spine, seed, now), reused: false }
}

export function updateSession(spine, id, patch = {}, now = Date.now()) {
  const current = findSession(spine, id)
  if (!current) return { spine: normalizeSpine(spine), session: null }
  const next = normalizeSession({
    ...current,
    ...patch,
    id: current.id,
    artifacts: patch.artifacts ?? current.artifacts,
    evidence: patch.evidence ?? current.evidence,
    learner: { ...current.learner, ...(patch.learner || {}) },
    updatedAt: nowIso(now),
  })
  return { spine: putSession(spine, next), session: next }
}

export function advanceSession(spine, id, stage, patch = {}, now = Date.now()) {
  if (!STAGES.includes(stage)) return updateSession(spine, id, patch, now)
  const current = findSession(spine, id) || {}
  const merged = { ...current, ...patch }
  return updateSession(spine, id, {
    ...patch,
    stage,
    nextAction: patch.nextAction ?? nextActionFor(stage, merged),
  }, now)
}

export function addArtifact(spine, id, artifact, now = Date.now()) {
  const current = findSession(spine, id)
  if (!current) return { spine: normalizeSpine(spine), session: null }
  const item = normalizeArtifact({ ...artifact, at: artifact?.at || nowIso(now) })
  if (!item) return { spine, session: current }
  const previous = current.artifacts.find((entry) => entry.kind === item.kind && entry.id === item.id)
  const nextItem = previous
    ? { ...item, version: Math.max(1, previous.version || 1) + 1, baseVersion: previous.version || 1 }
    : item
  const artifacts = [...current.artifacts.filter((entry) => !(entry.kind === item.kind && entry.id === item.id)), nextItem].slice(-80)
  return updateSession(spine, id, { artifacts }, now)
}

export function recordEvidence(spine, id, evidence, now = Date.now()) {
  const current = findSession(spine, id)
  if (!current) return { spine: normalizeSpine(spine), session: null }
  const item = normalizeEvidence({ ...evidence, at: evidence?.at || nowIso(now) })
  if (!item) return { spine, session: current }
  const evidenceList = [...current.evidence, item].slice(-200)
  const attempts = current.learner.attempts + (item.correct === null ? 0 : 1)
  const mastery = item.correct === null
    ? current.learner.mastery
    : current.learner.mastery + ((item.correct ? 1 : 0) - current.learner.mastery) * 0.22
  return updateSession(spine, id, {
    evidence: evidenceList,
    learner: { attempts, mastery: Math.max(0, Math.min(1, mastery)) },
  }, now)
}

export function endSession(spine, id, now = Date.now()) {
  return updateSession(spine, id, { endedAt: nowIso(now), stage: 'done' }, now)
}

/** 由阶段推导默认下一步；调用方可以覆盖。 */
export function nextActionFor(stage, session = {}) {
  const name = session.conceptName || session.title || '这一轮'
  switch (stage) {
    case 'intake': return { label: '先诊断我会什么', view: 'chat', prompt: `先别急着讲「${name}」。用 2 个问题诊断我的先修与误解，再决定怎么讲。` }
    case 'diagnose': return { label: '开始讲解', view: 'chat', prompt: `根据刚才的诊断，开始讲「${name}」；先给一个具体例子，再给图像或实验。` }
    case 'teach': return { label: '做 2 道检查题', view: 'chat', prompt: `针对「${name}」出 2 道检查题：一题考关键步骤，一题考容易混淆的地方；先不要给答案。` }
    case 'interact': return { label: '检查我学到了什么', view: 'chat', prompt: `我刚动手试过「${name}」。现在给我 2 道检查题，看看我是否真的理解。` }
    case 'check': return { label: '看结果决定补讲或迁移', view: 'chat', prompt: `根据我上一题的作答，决定是换一种讲法，还是进入迁移练习。` }
    case 'adapt': return { label: '再验证一次', view: 'chat', prompt: `换一种讲法后，再给我一道更小的检查题，只考刚才错的那一步。` }
    case 'consolidate': return { label: '去闪卡复习', view: 'cards', prompt: '' }
    case 'done': return { label: '开始新的学习', view: 'chat', prompt: '' }
    default: return null
  }
}