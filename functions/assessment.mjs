const MAX_PROBES = 80
const DEFAULT_TTL_MS = 30 * 60_000

const text = (value, max = 500) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const id = () => `aq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`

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
      usedAt: Number.isFinite(Number(item?.usedAt)) ? Number(item.usedAt) : 0,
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
  return { version: 1, probes, attempts }
}

export function publicProbe(probe) {
  return {
    quizId: probe.quizId,
    question: probe.question,
    topic: probe.topic,
    options: probe.options.map((option) => ({ id: option.id, text: option.text })),
    evidenceRefs: probe.evidenceRefs,
    expiresAt: probe.expiresAt,
  }
}

export function createAssessmentProbe(input, quiz, { now = () => Date.now(), ttlMs = DEFAULT_TTL_MS, conceptId = '' } = {}) {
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
    usedAt: 0,
  }
  return { doc: normalizeAssessment({ ...doc, probes: [...doc.probes, probe] }), probe: publicProbe(probe) }
}

export function pendingAssessment(input, { now = () => Date.now() } = {}) {
  const doc = normalizeAssessment(input)
  const at = now()
  const probe = doc.probes.find((item) => !item.usedAt && item.expiresAt > at)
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