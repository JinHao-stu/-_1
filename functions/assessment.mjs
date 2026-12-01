const MAX_PROBES = 80
const READ_GRACE_MS = 30 * 60_000
const DEFAULT_TTL_MS = 30 * 60_000
const DEFAULT_COOLDOWN_MS = 12 * 60_000
const DEFAULT_DAILY_CAP = 6

export const ASSESSMENT_CADENCE = { cooldownMs: DEFAULT_COOLDOWN_MS, dailyCap: DEFAULT_DAILY_CAP, timeZone: 'Asia/Shanghai' }

const text = (value, max = 500) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const id = () => `aq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`

function dayKey(at) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ASSESSMENT_CADENCE.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

export function normalizeAssessment(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const seen = new Set()
  const probes = (Array.isArray(raw.probes) ? raw.probes : []).slice(-MAX_PROBES).reduce((out, item) => {
    const quizId = text(item?.quizId, 80)
    const question = text(item?.question, 2000)
    const options = (Array.isArray(item?.options) ? item.options : []).slice(0, 6).map((option, index) => ({
      id: text(option?.id || `o${index + 1}`, 20),
      text: text(option?.text, 1000),
      correct: option?.correct === true,
      feedback: text(option?.feedback, 1000),
    })).filter((option) => option.text)
    if (!quizId || !question || !options.some((option) => option.correct) || seen.has(quizId)) return out
    seen.add(quizId)
    out.push({
      quizId,
      question,
      options,
      explain: text(item?.explain, 4000),
      conceptId: text(item?.conceptId, 120),
      topic: text(item?.topic, 200),
      evidenceRefs: (Array.isArray(item?.evidenceRefs) ? item.evidenceRefs : []).slice(0, 8).map((ref) => text(ref, 300)),
      createdAt: Number.isFinite(Number(item?.createdAt)) ? Number(item.createdAt) : Date.now(),
      expiresAt: Number.isFinite(Number(item?.expiresAt)) ? Number(item.expiresAt) : Date.now() + DEFAULT_TTL_MS,
      timeLimitSec: clampInt(item?.timeLimitSec, 30, 1800, 0),
      deadlineAt: Number.isFinite(Number(item?.deadlineAt)) ? Number(item.deadlineAt) : 0,
      usedAt: Number.isFinite(Number(item?.usedAt)) ? Number(item.usedAt) : 0,
      ...(item?.batchId ? { batchId: text(item.batchId, 80) } : {}),
    })
    return out
  }, [])
  const attempts = (Array.isArray(raw.attempts) ? raw.attempts : []).slice(-200).map((attempt) => ({
    requestId: text(attempt?.requestId, 100),
    quizId: text(attempt?.quizId, 80),
    optionId: text(attempt?.optionId, 20),
    correct: attempt?.correct === true,
    at: text(attempt?.at, 40),
  })).filter((attempt) => attempt.requestId && attempt.quizId)
  const cadence = raw.cadence && typeof raw.cadence === 'object' ? raw.cadence : {}
  return {
    version: 1,
    probes,
    attempts,
    cadence: {
      paused: cadence.paused === true,
      cooldownMs: clampInt(cadence.cooldownMs, 60_000, 6 * 60 * 60_000, DEFAULT_COOLDOWN_MS),
      dailyCap: clampInt(cadence.dailyCap, 0, 30, DEFAULT_DAILY_CAP),
      lastCreatedAt: Number.isFinite(Number(cadence.lastCreatedAt)) ? Number(cadence.lastCreatedAt) : 0,
      dailyPeriod: text(cadence.dailyPeriod, 10),
      dailyCount: clampInt(cadence.dailyCount, 0, 1000, 0),
    },
  }
}

export function publicProbe(probe) {
  const createdAt = Number(probe.createdAt) || 0
  return {
    quizId: probe.quizId,
    question: probe.question,
    topic: probe.topic,
    options: probe.options.map((option) => ({ id: option.id, text: option.text })),
    evidenceRefs: probe.evidenceRefs,
    createdAt,
    ageSec: createdAt ? Math.max(0, Math.floor((Date.now() - createdAt) / 1000)) : 0,
    expiresAt: probe.expiresAt,
    timeLimitSec: probe.timeLimitSec || 0,
    deadlineAt: probe.deadlineAt || 0,
  }
}

export function createAssessmentProbe(input, quiz, { now = () => Date.now(), ttlMs = DEFAULT_TTL_MS, conceptId = '', batchId = '' } = {}) {
  const doc = normalizeAssessment(input)
  const question = text(quiz?.question, 2000)
  const options = (Array.isArray(quiz?.options) ? quiz.options : []).slice(0, 4).map((option, index) => ({
    id: `o${index + 1}`,
    text: text(option?.text, 1000),
    correct: option?.correct === true,
    feedback: text(option?.feedback, 1000),
  })).filter((option) => option.text)
  if (!question || options.length < 2 || options.filter((option) => option.correct).length !== 1) {
    throw Object.assign(new Error('题目必须包含题干、至少两个选项且恰有一个正确答案'), { statusCode: 400, code: 'BAD_ASSESSMENT' })
  }
  const at = now()
  const timeLimitSec = clampInt(quiz?.timeLimitSec, 30, 1800, 0)
  const probe = {
    quizId: id(),
    question,
    options,
    explain: text(quiz?.explain, 4000),
    conceptId: text(conceptId || quiz?.conceptId, 120),
    topic: text(quiz?.topic, 200),
    evidenceRefs: Array.isArray(quiz?.evidenceRefs) ? quiz.evidenceRefs.slice(0, 8).map((ref) => text(ref, 300)) : [],
    createdAt: at,
    expiresAt: at + Math.max(60_000, Math.min(2 * 60 * 60_000, Number(ttlMs) || DEFAULT_TTL_MS)),
    timeLimitSec,
    // 先给用户读完讲解的时间，再开始计时；前端点击「开始作答」后才显示倒计时。
    deadlineAt: timeLimitSec ? at + timeLimitSec * 1000 + READ_GRACE_MS : 0,
    usedAt: 0,
    ...(batchId ? { batchId: text(batchId, 80) } : {}),
  }
  const period = dayKey(at)
  const cadence = {
    ...doc.cadence,
    lastCreatedAt: at,
    dailyPeriod: period,
    dailyCount: doc.cadence.dailyPeriod === period ? doc.cadence.dailyCount + 1 : 1,
  }
  return { doc: normalizeAssessment({ ...doc, probes: [...doc.probes, probe], cadence }), probe: publicProbe(probe) }
}

function dayResetAt(at) {
  const day = dayKey(at)
  return Date.parse(`${day}T00:00:00+08:00`) + 24 * 60 * 60 * 1000
}

function pickEvidence(state, at) {
  const cards = Array.isArray(state?.cards) ? state.cards : []
  const due = cards.find((card) => {
    const dueAt = Date.parse(String(card?.srs?.due || ''))
    return Number.isFinite(dueAt) && dueAt <= at && String(card?.front || '').trim()
  })
  if (due) {
    return {
      reason: 'due_card',
      topic: text(due.tags?.[0] || due.notePath || due.front, 180),
      conceptId: text(due.conceptId, 120),
      evidenceRefs: [`card:${text(due.id || due.front, 120)}`],
      promptSeed: `围绕闪卡「${text(due.front, 200)}」出题，答案必须与这张卡一致。`,
    }
  }
  const concepts = Array.isArray(state?.mastery?.concepts) ? state.mastery.concepts : []
  const weak = concepts
    .filter((concept) => Number(concept.attempts || 0) >= 2 && Number(concept.mastery || 0) < 0.6)
    .sort((a, b) => Number(a.mastery || 0) - Number(b.mastery || 0))[0]
  if (weak) {
    return {
      reason: 'weak_concept',
      topic: text(weak.name, 180),
      conceptId: text(weak.id, 120),
      evidenceRefs: [`concept:${text(weak.id, 120)}`],
      promptSeed: `针对低掌握度概念「${text(weak.name, 180)}」出一道只考一个关键步骤的题。`,
    }
  }
  const literature = Array.isArray(state?.literature) ? state.literature.find((item) => item?.title) : null
  if (literature) {
    return {
      reason: 'literature',
      topic: text(literature.title, 180),
      conceptId: '',
      evidenceRefs: [`literature:${text(literature.snapshotId || '', 60)}:${text(literature.resultId || '', 60)}`].filter((ref) => !ref.endsWith(':')),
      promptSeed: `结论必须来自文献「${text(literature.title, 180)}」${literature.snippet ? `：${text(literature.snippet, 400)}` : ''}；不能使用本地笔记单独作为依据。`,
    }
  }
  const notes = Array.isArray(state?.notes) ? state.notes : []
  const fresh = notes
    .slice()
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0]
  if (fresh) {
    return {
      reason: 'recent_note',
      topic: text(fresh.title || fresh.path, 180),
      conceptId: '',
      evidenceRefs: [`note:${text(fresh.path, 200)}`],
      promptSeed: `围绕笔记「${text(fresh.title || fresh.path, 180)}」的核心定义出一题，干扰项要是常见误解。`,
    }
  }
  return null
}

export function evaluateAssessmentDue(input, state = {}, { now = () => Date.now() } = {}) {
  const doc = normalizeAssessment(input)
  const at = now()
  const cadence = doc.cadence
  if (cadence.paused) return { due: false, reason: 'paused', retryAt: 0 }
  const probe = pendingAssessment(doc, { now: () => at })
  if (probe) return { due: false, reason: 'pending', retryAt: 0, probe }
  if (cadence.lastCreatedAt && at - cadence.lastCreatedAt < cadence.cooldownMs) {
    return { due: false, reason: 'cooldown', retryAt: cadence.lastCreatedAt + cadence.cooldownMs }
  }
  const period = dayKey(at)
  const usedToday = cadence.dailyPeriod === period ? cadence.dailyCount : 0
  if (cadence.dailyCap > 0 && usedToday >= cadence.dailyCap) {
    return { due: false, reason: 'daily_cap', retryAt: dayResetAt(at), usedToday, dailyCap: cadence.dailyCap }
  }
  const evidence = pickEvidence(state, at)
  if (!evidence) return { due: false, reason: 'no_evidence', retryAt: at + cadence.cooldownMs }
  return { due: true, at, usedToday, dailyCap: cadence.dailyCap, ...evidence }
}

export function assessmentCadence(input) {
  const doc = normalizeAssessment(input)
  return { ...doc.cadence }
}

export function pendingAssessment(input, { now = () => Date.now() } = {}) {
  const doc = normalizeAssessment(input)
  const at = now()
  const probe = doc.probes.find((item) => !item.usedAt && item.expiresAt > at && (!item.deadlineAt || item.deadlineAt > at))
  return probe ? publicProbe(probe) : null
}

export function answerAssessment(input, { quizId, optionId, requestId }, { now = () => Date.now() } = {}) {
  const doc = normalizeAssessment(input)
  const rid = text(requestId, 100)
  const qid = text(quizId, 80)
  const oid = text(optionId, 20)
  if (!rid || !qid || !oid) throw Object.assign(new Error('缺少作答标识'), { statusCode: 400, code: 'BAD_ASSESSMENT_ANSWER' })
  const previous = doc.attempts.find((attempt) => attempt.requestId === rid)
  if (previous) {
    const probe = doc.probes.find((item) => item.quizId === previous.quizId)
    const chosen = probe?.options.find((option) => option.id === previous.optionId)
    return {
      doc,
      duplicate: true,
      result: { quizId: previous.quizId, correct: previous.correct, correctOptionId: probe?.options.find((option) => option.correct)?.id || '', feedback: chosen?.feedback || '', explain: probe?.explain || '', conceptId: probe?.conceptId || '' },
    }
  }
  const probe = doc.probes.find((item) => item.quizId === qid)
  const at = now()
  if (!probe) throw Object.assign(new Error('题目不存在或已失效'), { statusCode: 404, code: 'ASSESSMENT_NOT_FOUND' })
  if (probe.usedAt) throw Object.assign(new Error('这道题已经提交过'), { statusCode: 409, code: 'ASSESSMENT_USED' })
  if (probe.deadlineAt && probe.deadlineAt <= at) throw Object.assign(new Error('答题时间已到，这次未计入'), { statusCode: 410, code: 'ASSESSMENT_EXPIRED' })
  if (probe.expiresAt <= at) throw Object.assign(new Error('这道题已经过期'), { statusCode: 410, code: 'ASSESSMENT_EXPIRED' })
  const chosen = probe.options.find((option) => option.id === oid)
  if (!chosen) throw Object.assign(new Error('选项无效'), { statusCode: 400, code: 'BAD_ASSESSMENT_OPTION' })
  const correct = chosen.correct === true
  const nextProbe = { ...probe, usedAt: at }
  const attempt = { requestId: rid, quizId: qid, optionId: oid, correct, at: new Date(at).toISOString() }
  const next = normalizeAssessment({
    ...doc,
    probes: doc.probes.map((item) => item.quizId === qid ? nextProbe : item),
    attempts: [...doc.attempts, attempt],
  })
  return {
    doc: next,
    duplicate: false,
    result: {
      quizId: qid,
      correct,
      correctOptionId: probe.options.find((option) => option.correct)?.id || '',
      feedback: chosen.feedback || '',
      explain: probe.explain,
      conceptId: probe.conceptId,
    },
  }
}