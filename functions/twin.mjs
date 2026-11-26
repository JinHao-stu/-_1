/**
 * COISLE v6 · Learner Twin（学习者镜像）
 * ------------------------------------------------------------
 * 由事件确定性归约出来的「他此刻会什么」：
 *  - 每个概念一个 BKT-lite 掌握度（4 参数，可解释）；
 *  - K1–K8 误解计数；
 *  - 校准（自评信心 vs 实际正确，Brier）；
 *  - 目标与偏好（只能由用户/计划显式写入）。
 * 约束：
 *  - Agent 不得直接改掌握度，只能提交事件。
 *  - 读取时衰减，存储值不衰减；所有函数注入 now，保证可复现。
 *  - 闪卡自评只记练习次数，不进入 BKT（避免把「看得顺」当掌握）。
 */

export const TWIN_VERSION = 1
export const BKT_DEFAULTS = Object.freeze({ pL0: 0.15, pT: 0.2, pG: 0.15, pS: 0.1 })
export const DECAY_HALF_LIFE_DAYS = 120
export const CALIBRATION_MIN_N = 20
export const MISCONCEPTION_CODES = Object.freeze(['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8'])
export const MAX_CONCEPTS = 200
export const MAX_SAMPLES = 200

const DAY = 24 * 60 * 60 * 1000
const clamp01 = (value) => Math.max(0, Math.min(1, Number.isFinite(Number(value)) ? Number(value) : 0))
const text = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const iso = (value, fallback = '') => {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback
}
const round = (value) => Math.round(value * 10000) / 10000

export function emptyTwin() {
  return {
    version: TWIN_VERSION,
    updatedAt: '',
    reducedThroughSeq: 0,
    concepts: {},
    misconceptions: {},
    calibration: { samples: [], updatedAt: '' },
    goals: { statement: '', examGoal: 0.8, examName: '', examDueDate: '', weeklyMinutes: 0, source: 'user' },
    preferences: { pace: 'normal', depth: 'intuition', format: [], tone: '', studyMethods: [], source: 'user' },
  }
}

export function bktObserve(pKnown, correct, params = BKT_DEFAULTS) {
  const p = clamp01(pKnown)
  const { pT, pG, pS } = params
  const given = correct
    ? (p * (1 - pS)) / Math.max(1e-9, p * (1 - pS) + (1 - p) * pG)
    : (p * pS) / Math.max(1e-9, p * pS + (1 - p) * (1 - pG))
  return round(clamp01(given + (1 - given) * pT))
}

export function bktDecay(pKnown, lastAt, now = new Date(), params = BKT_DEFAULTS) {
  const last = Date.parse(String(lastAt || ''))
  if (!Number.isFinite(last)) return clamp01(pKnown)
  const ageDays = Math.max(0, (now.getTime() - last) / DAY)
  const keep = Math.pow(0.5, ageDays / DECAY_HALF_LIFE_DAYS)
  return round(clamp01(params.pL0 + (clamp01(pKnown) - params.pL0) * keep))
}

function normalizeConcept(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const misconceptions = {}
  for (const [code, value] of Object.entries(raw.misconceptions || {})) {
    if (MISCONCEPTION_CODES.includes(code)) misconceptions[code] = Math.max(0, Math.floor(Number(value) || 0))
  }
  return {
    pKnown: clamp01(raw.pKnown ?? BKT_DEFAULTS.pL0),
    lastAt: iso(raw.lastAt),
    lastPracticedAt: iso(raw.lastPracticedAt),
    evidence: Math.max(0, Math.floor(Number(raw.evidence) || 0)),
    selfReviews: Math.max(0, Math.floor(Number(raw.selfReviews) || 0)),
    misconceptions,
    dismissed: Array.isArray(raw.dismissed) ? [...new Set(raw.dismissed.filter((code) => MISCONCEPTION_CODES.includes(code)))] : [],
  }
}

export function normalizeTwin(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const base = emptyTwin()
  const concepts = {}
  for (const [id, value] of Object.entries(raw.concepts || {})) {
    const key = text(id, 160)
    if (!key || Object.keys(concepts).length >= MAX_CONCEPTS) continue
    concepts[key] = normalizeConcept(value)
  }
  const misconceptions = {}
  for (const [code, value] of Object.entries(raw.misconceptions || {})) {
    if (!MISCONCEPTION_CODES.includes(code)) continue
    const item = value && typeof value === 'object' ? value : {}
    misconceptions[code] = {
      count: Math.max(0, Math.floor(Number(item.count) || 0)),
      lastAt: iso(item.lastAt),
      conceptIds: Array.isArray(item.conceptIds) ? [...new Set(item.conceptIds.map((id) => text(id, 160)).filter(Boolean))].slice(0, 50) : [],
    }
  }
  const samples = (Array.isArray(raw.calibration?.samples) ? raw.calibration.samples : [])
    .map((sample) => {
      const confidence = Number(sample?.confidence)
      if (!Number.isFinite(confidence)) return null
      return { confidence: clamp01(confidence), correct: sample?.correct === true, at: iso(sample?.at) }
    })
    .filter(Boolean)
    .slice(-MAX_SAMPLES)
  const goals = raw.goals && typeof raw.goals === 'object' ? raw.goals : {}
  const prefs = raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : {}
  return {
    ...base,
    updatedAt: iso(raw.updatedAt),
    reducedThroughSeq: Math.max(0, Math.floor(Number(raw.reducedThroughSeq) || 0)),
    concepts,
    misconceptions,
    calibration: { samples, updatedAt: iso(raw.calibration?.updatedAt) },
    goals: {
      statement: text(goals.statement, 500),
      examGoal: Number.isFinite(Number(goals.examGoal)) ? clamp01(goals.examGoal) : 0.8,
      examName: text(goals.examName, 160),
      examDueDate: text(goals.examDueDate, 20),
      weeklyMinutes: Math.max(0, Math.floor(Number(goals.weeklyMinutes) || 0)),
      source: goals.source === 'plan' ? 'plan' : 'user',
    },
    preferences: {
      pace: ['slow', 'normal', 'fast'].includes(prefs.pace) ? prefs.pace : 'normal',
      depth: ['intuition', 'derivation', 'visual'].includes(prefs.depth) ? prefs.depth : 'intuition',
      format: Array.isArray(prefs.format) ? prefs.format.map((item) => text(item, 30)).filter(Boolean).slice(0, 6) : [],
      tone: text(prefs.tone, 60),
      studyMethods: Array.isArray(prefs.studyMethods) ? prefs.studyMethods.map((item) => text(item, 40)).filter(Boolean).slice(0, 12) : [],
      source: prefs.source === 'behavior' ? 'behavior' : 'user',
    },
  }
}

function ensureConcept(twin, conceptId) {
  const id = text(conceptId, 160)
  if (!id) return null
  if (!twin.concepts[id]) {
    if (Object.keys(twin.concepts).length >= MAX_CONCEPTS) return null
    twin.concepts[id] = normalizeConcept({})
  }
  return twin.concepts[id]
}

function observeAnswer(twin, event) {
  const concept = ensureConcept(twin, event.conceptId)
  if (!concept) return
  const correct = event.payload?.correct === true
  concept.pKnown = bktObserve(concept.pKnown, correct)
  concept.evidence += 1
  concept.lastAt = event.at
  const confidence = Number(event.payload?.confidence)
  if (Number.isFinite(confidence)) {
    twin.calibration.samples.push({ confidence: clamp01(confidence), correct, at: event.at })
    if (twin.calibration.samples.length > MAX_SAMPLES) twin.calibration.samples = twin.calibration.samples.slice(-MAX_SAMPLES)
    twin.calibration.updatedAt = event.at
  }
  const code = text(event.payload?.kTag, 8).toUpperCase()
  if (!correct && MISCONCEPTION_CODES.includes(code)) {
    concept.misconceptions[code] = (concept.misconceptions[code] || 0) + 1
    const entry = twin.misconceptions[code] || { count: 0, lastAt: '', conceptIds: [] }
    entry.count += 1
    entry.lastAt = event.at
    if (!entry.conceptIds.includes(event.conceptId)) entry.conceptIds = [...entry.conceptIds, event.conceptId].slice(0, 50)
    twin.misconceptions[code] = entry
  }
}

/**
 * 事件归约。只处理 seq > reducedThroughSeq 的事件；重复调用结果一致。
 * @returns {{twin:object, applied:number, reducedThroughSeq:number}}
 */
export function reduceTwin(input, events = [], { now = new Date() } = {}) {
  const twin = normalizeTwin(input)
  const list = (Array.isArray(events) ? events : [])
    .filter((event) => Number(event?.seq) > twin.reducedThroughSeq)
    .sort((a, b) => Number(a.seq) - Number(b.seq))
  let applied = 0
  for (const event of list) {
    const type = String(event?.type || '')
    if (type === 'answer.graded' || type === 'quiz.answered') observeAnswer(twin, event)
    else if (type === 'card.reviewed') {
      const concept = ensureConcept(twin, event.conceptId)
      if (concept) {
        concept.selfReviews += 1
        concept.lastPracticedAt = event.at
      }
    }
    twin.reducedThroughSeq = Math.max(twin.reducedThroughSeq, Number(event.seq) || 0)
    applied += 1
  }
  twin.updatedAt = applied ? iso(now) : twin.updatedAt
  return { twin, applied, reducedThroughSeq: twin.reducedThroughSeq }
}

/** 旧数据回填：plan.mastery（Beta 后验）→ Twin 概念（BKT 起点）。 */
export function deriveTwinFromLegacy({ mastery = null, config = null, now = new Date(), reducedThroughSeq = 0 } = {}) {
  const twin = emptyTwin()
  const concepts = Array.isArray(mastery?.concepts) ? mastery.concepts : []
  for (const concept of concepts) {
    const id = text(concept?.id || concept?.name, 160)
    if (!id) continue
    const attempts = Math.max(0, Number(concept.attempts) || 0)
    const correct = Math.max(0, Number(concept.correctCount) || 0)
    if (!attempts) continue
    twin.concepts[id] = normalizeConcept({
      pKnown: clamp01((correct + 1) / (attempts + 2)),
      lastAt: iso(concept.lastAttemptAt || concept.updatedAt),
      evidence: attempts,
    })
  }
  const prefs = config?.prefs || {}
  twin.preferences = {
    ...twin.preferences,
    pace: prefs.pace || twin.preferences.pace,
    depth: prefs.explainStyle && prefs.explainStyle !== 'auto' ? prefs.explainStyle : twin.preferences.depth,
    studyMethods: Array.isArray(prefs.studyMethods) ? prefs.studyMethods.slice(0, 12) : [],
    source: 'behavior',
  }
  twin.updatedAt = iso(now)
  // 旧 mastery 已经包含了这些事件的结果；把归约指针推到当前末尾，避免重复计数。
  twin.reducedThroughSeq = Math.max(0, Math.floor(Number(reducedThroughSeq) || 0))
  return twin
}

export function calibrationOf(twinInput) {
  const twin = normalizeTwin(twinInput)
  const samples = twin.calibration.samples
  const n = samples.length
  if (!n) return { status: 'empty', n: 0 }
  const meanConfidence = samples.reduce((sum, sample) => sum + sample.confidence, 0) / n
  const accuracy = samples.filter((sample) => sample.correct).length / n
  const brier = samples.reduce((sum, sample) => sum + Math.pow(sample.confidence - (sample.correct ? 1 : 0), 2), 0) / n
  return {
    status: n < CALIBRATION_MIN_N ? 'insufficient' : 'ok',
    n,
    meanConfidence: round(meanConfidence),
    accuracy: round(accuracy),
    gap: round(meanConfidence - accuracy),
    brier: round(brier),
  }
}

/** 读取时应用衰减；不写回存储。 */
export function publicTwin(twinInput, { now = new Date() } = {}) {
  const twin = normalizeTwin(twinInput)
  const concepts = {}
  for (const [id, concept] of Object.entries(twin.concepts)) {
    const pKnown = bktDecay(concept.pKnown, concept.lastAt, now)
    concepts[id] = { ...concept, pKnown, decayed: pKnown !== concept.pKnown }
  }
  return {
    ...twin,
    concepts,
    calibration: { samples: twin.calibration.samples.slice(-CALIBRATION_MIN_N * 2), summary: calibrationOf(twin) },
  }
}

/** 只允许改目标、偏好与「否认某条误解」。 */
export function patchTwin(input, patch = {}, { now = new Date() } = {}) {
  const twin = normalizeTwin(input)
  const body = patch && typeof patch === 'object' ? patch : {}
  if (body.goals && typeof body.goals === 'object') {
    twin.goals = normalizeTwin({ ...twin, goals: { ...twin.goals, ...body.goals } }).goals
  }
  if (body.preferences && typeof body.preferences === 'object') {
    twin.preferences = normalizeTwin({ ...twin, preferences: { ...twin.preferences, ...body.preferences } }).preferences
  }
  if (body.dismissMisconception) {
    const code = text(body.dismissMisconception, 8).toUpperCase()
    if (MISCONCEPTION_CODES.includes(code)) {
      for (const concept of Object.values(twin.concepts)) {
        if (!concept.dismissed.includes(code)) concept.dismissed.push(code)
      }
      twin.misconceptions[code] = { count: 0, lastAt: iso(now), conceptIds: [] }
    }
  }
  twin.updatedAt = iso(now)
  return twin
}