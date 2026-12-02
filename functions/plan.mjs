import { findCardReviewConcept, normalizeMastery, recordMasteryAttempt, updateMasteryConcept } from './mastery.mjs'
import { normalizeDisclosure, recordDisclosure, shouldWithhold } from './disclosure.mjs'
import { misconceptionDigest, normalizeMisconceptions, promote, proposeCandidate, remedyFor, reopen, resolve, violationsFor } from './misconception.mjs'

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

function str(value, max = 200) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max)
}

function idOf(raw, prefix, index = 0) {
  const id = str(raw?.id, 80)
  if (id) return id
  return `${prefix}_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`
}

function timeOf(value, fallback = '') {
  const m = String(value || '').match(/^(\d{1,2}):(\d{2})/)
  if (!m) return fallback
  const h = Math.min(23, Math.max(0, Number(m[1])))
  const min = Math.min(59, Math.max(0, Number(m[2])))
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

function dateOf(value) {
  if (!value) return ''
  const raw = String(value).trim()
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

function localDateKey(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function weekdayIndex(now = new Date()) {
  return ((now.getDay() + 6) % 7) + 1
}

function revisionOf(plan) {
  const revision = Number(plan?.revision)
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0
}

function advancePlan(input, now = new Date()) {
  const plan = normalizePlan(input, now)
  return { ...plan, revision: revisionOf(plan) + 1, updatedAt: now.toISOString() }
}

function sourceUrlOf(value) {
  const url = str(value, 600)
  return url ? { sourceUrl: url } : {}
}

export function normalizePlan(input) {
  const src = input && typeof input === 'object' ? input : {}
  const courses = (Array.isArray(src.courses) ? src.courses : []).slice(0, 80).map((c, i) => {
    const weekday = Math.min(7, Math.max(1, Math.round(Number(c?.weekday)) || 1))
    const start = timeOf(c?.start, '08:00')
    const end = timeOf(c?.end, '09:40')
    return {
      id: idOf(c, 'course', i),
      name: str(c?.name, 80) || '未命名课程',
      teacher: str(c?.teacher, 60),
      location: str(c?.location, 60),
      weekday,
      start,
      end: end <= start ? start : end,
      weeks: str(c?.weeks, 60),
      color: str(c?.color, 20),
    }
  })
  const assignments = (Array.isArray(src.assignments) ? src.assignments : []).slice(0, 300).map((a, i) => ({
    id: idOf(a, 'assignment', i),
    title: str(a?.title, 160) || '未命名作业',
    course: str(a?.course, 80),
    due: dateOf(a?.due),
    status: ['todo', 'doing', 'done'].includes(a?.status) ? a.status : 'todo',
    note: str(a?.note, 600),
    ...sourceUrlOf(a?.sourceUrl),
    createdAt: str(a?.createdAt, 40) || new Date().toISOString(),
  }))
  const todos = (Array.isArray(src.todos) ? src.todos : []).slice(0, 400).map((t, i) => ({
    id: idOf(t, 'todo', i),
    text: str(t?.text, 300),
    done: Boolean(t?.done),
    due: dateOf(t?.due),
    ...sourceUrlOf(t?.sourceUrl),
    createdAt: str(t?.createdAt, 40) || new Date().toISOString(),
  })).filter((t) => t.text)
  const checkins = (Array.isArray(src.checkins) ? src.checkins : []).slice(0, 200).map((c, i) => ({
    id: idOf(c, 'checkin', i),
    at: str(c?.at, 40) || new Date().toISOString(),
    mood: ['focused', 'steady', 'tired', 'stuck'].includes(c?.mood) ? c.mood : 'steady',
    note: str(c?.note, 400),
  }))
  const ids = (value) => [...new Set((Array.isArray(value) ? value : []).map((id) => str(id, 100)).filter(Boolean))].slice(-500)
  return {
    version: 1,
    revision: revisionOf(src),
    courses,
    assignments,
    todos,
    checkins,
    mastery: normalizeMastery(src.mastery),
    disclosure: normalizeDisclosure(src.disclosure),
    misconceptions: normalizeMisconceptions(src.misconceptions),
    cardReviewIds: ids(src.cardReviewIds),
    attemptIds: ids(src.attemptIds),
    updatedAt: new Date().toISOString(),
  }
}

const ATTEMPT_SURFACES = new Set(['lesson', 'quiz', 'card', 'probe', 'chat', 'sim', 'game', 'video'])
const DELAY_MIN_HOURS = 20

/**
 * 四账本的证据必须自己站得住：客户端可以声明「这是迁移题 / 这是延迟重测」，
 * 但没有题类标记或时间上说不通的，一律降级并留原因。否则 hintDependency、
 * transfer、retention 三列会被刷成好看的空壳，后面的调度与奖励信号全建在沙上。
 */
export function normalizeAttemptMeta(payload, concept, now = new Date()) {
  const meta = payload?.meta && typeof payload.meta === 'object' ? payload.meta : {}
  const read = (key) => (payload?.[key] !== undefined ? payload[key] : meta[key])
  const surface = ATTEMPT_SURFACES.has(String(read('surface') || '')) ? String(read('surface')) : 'quiz'
  const itemKind = ['immediate', 'transfer', 'delayed'].includes(String(read('itemKind') || '')) ? String(read('itemKind')) : 'immediate'
  const hintUsed = read('hintUsed') === true
  const downgrades = []

  const transfer = itemKind === 'transfer' && surface !== 'card'
  if (read('transfer') === true && !transfer) downgrades.push({ field: 'transfer', reason: '缺少迁移题标记或来自自评卡片' })

  let delayed = false
  if (itemKind === 'delayed' && surface !== 'card') {
    const issuedAt = Date.parse(String(read('itemIssuedAt') || ''))
    const hours = Number.isFinite(issuedAt) ? (now.getTime() - issuedAt) / 3600000 : NaN
    if (!Number.isFinite(hours) || hours < DELAY_MIN_HOURS) downgrades.push({ field: 'delayed', reason: `出题时间不足 ${DELAY_MIN_HOURS} 小时` })
    else if (!concept?.attempts) downgrades.push({ field: 'delayed', reason: '该概念还没有历史尝试，谈不上延迟保持' })
    else delayed = true
  } else if (read('delayed') === true) {
    downgrades.push({ field: 'delayed', reason: '缺少延迟重测题标记或来自自评卡片' })
  }

  return { meta: { surface, itemKind, hintUsed, transfer, delayed }, downgrades }
}

/**
 * G-状态写：答对不等于状态更新正确。这里做一次纯结构自验，
 * 任何一条不变量不满足就整笔拒绝写入，而不是把可疑数据沉进账本。
 */
function verifyStateUpdate(before, after, observation) {
  const issues = []
  const previous = (before?.concepts || []).find((item) => item.id === observation.conceptId)
  const current = (after?.concepts || []).find((item) => item.id === observation.conceptId)
  if (!current) return { ok: false, issues: ['concept_missing'] }
  if (previous && current.attempts !== previous.attempts + 1) issues.push('attempts_not_monotonic')
  if (previous && Math.abs(current.correctCount - previous.correctCount) > 1) issues.push('correct_count_jump')
  if (current.correctCount > current.attempts) issues.push('correct_exceeds_attempts')
  if (previous && current.history.length !== previous.history.length + 1) issues.push('history_length_jump')
  const last = current.history[current.history.length - 1]
  if (!last || last.correct !== observation.correct) issues.push('observation_not_recorded')
  if (last && observation.hintUsed === true && last.hintUsed !== true) issues.push('hint_flag_lost')
  if (last && observation.transfer === true && last.transfer !== true) issues.push('transfer_flag_lost')
  if (last && observation.delayed === true && last.delayed !== true) issues.push('delayed_flag_lost')
  if (!(Number.isFinite(current.mastery) && current.mastery >= 0 && current.mastery <= 1)) issues.push('mastery_out_of_range')
  const hinted = current.history.filter((item) => item.hintUsed).length
  const expected = current.history.length ? Math.round((hinted / current.history.length) * 10000) / 10000 : null
  if (expected !== null && current.facets && Math.abs(current.facets.hintDependency - expected) > 0.001) issues.push('facet_mismatch')
  return { ok: issues.length === 0, issues }
}

export function applyMasteryAttempt(input, payload = {}, now = new Date()) {
  const plan = normalizePlan(input, now)
  const supplied = str(payload?.requestId, 100).replace(/[^a-zA-Z0-9_-]/g, '')
  const requestId = supplied || `ma_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  if (plan.attemptIds.includes(requestId)) {
    return { plan, recorded: false, duplicate: true }
  }
  const concept = plan.mastery.concepts.find((item) => item.id === payload?.conceptId || item.name === payload?.conceptId)
  if (!concept) return { plan, recorded: false, duplicate: false }
  const { meta, downgrades } = normalizeAttemptMeta(payload, concept, now)
  const nextMastery = recordMasteryAttempt(plan.mastery, concept.id, { correct: payload.correct === true, at: now, ...meta }, now)
  const stateCheck = verifyStateUpdate(plan.mastery, nextMastery, {
    conceptId: concept.id,
    correct: payload.correct === true,
    hintUsed: meta.hintUsed,
    transfer: meta.transfer,
    delayed: meta.delayed,
  })
  if (!stateCheck.ok) {
    return { plan, recorded: false, duplicate: false, stateRejected: stateCheck.issues, metaApplied: meta, downgrades }
  }
  // 误解账本：判题模型只能提议候选，晋级要规则签名或第二次独立观测，
  // 消解要迁移题 + 延迟重测两类证据。账本的输入因此不再是模型随口一说。
  let misconceptions = normalizeMisconceptions(plan.misconceptions)
  const observation = {
    requestId,
    conceptId: concept.id,
    correct: payload.correct === true,
    quizId: str(payload.itemRef || payload.quizId, 60),
    optionId: str(payload.optionId, 24),
    answer: str(payload.answer, 120),
    itemKind: meta.itemKind,
    at: now.toISOString(),
  }
  const signature = observation.optionId
    ? { kind: 'option', optionIds: [observation.optionId] }
    : (observation.answer ? { kind: 'answer', answer: observation.answer } : { kind: 'none' })
  if (signature.kind !== 'none') {
    const proposed = proposeCandidate(misconceptions, {
      conceptId: concept.id,
      label: str(payload.errorLabel || payload.misconception, 80) || (observation.optionId ? `错选 ${observation.optionId}` : '答错'),
      source: observation.optionId ? 'rule' : 'model',
      signature,
      constraints: Array.isArray(payload.constraints) ? payload.constraints : [],
      evidence: [observation],
    }, now)
    misconceptions = proposed.state
    if (payload.correct !== true) {
      misconceptions = promote(misconceptions, { candidateId: proposed.item?.id, observation, now }).state
    } else {
      misconceptions = resolve(misconceptions, {
        misconceptionId: proposed.item?.id,
        evidence: { transfer: payload.transferEvidence, delayed: payload.delayedEvidence },
        now,
      }).state
    }
  }
  const violations = violationsFor(misconceptions, { conceptId: concept.id, answers: [observation] })
  const remedy = remedyFor(violations, { concept: concept.name })
  // 受助作答与「说出去的解法要素」一起进披露账本：跨轮累计才拦得住分次泄答。
  const revealed = str(payload.revealed || payload.meta?.revealed || '', 4000)
  const disclosure = meta.hintUsed || revealed
    ? recordDisclosure(plan.disclosure, {
      episodeId: str(payload.episodeId || payload.meta?.episodeId || '', 100),
      conceptId: concept.id,
      text: revealed || (meta.hintUsed ? '提示：' + str(payload.hintText || payload.meta?.hintText || '', 600) : ''),
      source: meta.surface,
      at: now,
    })
    : plan.disclosure
  const withhold = shouldWithhold(disclosure, {
    episodeId: str(payload.episodeId || payload.meta?.episodeId || '', 100) || concept.id,
    conceptId: concept.id,
  })
  return {
    plan: {
      ...advancePlan(plan, now),
      mastery: nextMastery,
      disclosure,
      misconceptions,
      attemptIds: [...plan.attemptIds, requestId].slice(-500),
    },
    recorded: true,
    duplicate: false,
    metaApplied: meta,
    downgrades,
    stateCheck,
    violations,
    remedy,
    misconceptionDigest: misconceptionDigest(misconceptions, now),
    disclosure: { ratio: withhold.ratio, revealed: withhold.revealed, expected: withhold.expected, turns: withhold.turns, withhold: withhold.blocked, reason: withhold.reason },
  }
}

export function applyCardReviewMastery(input, card, grade, conceptId = '', now = new Date()) {
  const plan = normalizePlan(input, now)
  const concept = findCardReviewConcept(plan.mastery, card, conceptId)
  if (!concept) return { plan, recorded: false }
  return {
    plan: {
      ...advancePlan(plan, now),
      mastery: recordMasteryAttempt(plan.mastery, concept.id, { correct: Number(grade) >= 2, at: now, surface: 'card' }, now),
    },
    recorded: true,
  }
}

export function mergeMasteryEdit(input, incomingMastery = {}, now = new Date()) {
  const plan = normalizePlan(input, now)
  const incoming = normalizeMastery(incomingMastery, now)
  const byId = new Map(incoming.concepts.map((concept) => [concept.id, concept]))
  const concepts = []

  for (const current of plan.mastery.concepts) {
    const edit = byId.get(current.id)
    if (!edit) continue
    byId.delete(current.id)
    let updated
    try {
      updated = updateMasteryConcept({ ...plan.mastery, concepts: [current] }, current.id, {
        name: edit.name,
        prerequisites: edit.prerequisites,
        examGoal: edit.examGoal,
        examDueDate: edit.examDueDate,
      }, now)
    } catch {
      // Preserve the current evidence if a concurrent edit made these metadata invalid.
      updated = { concepts: [current] }
    }
    concepts.push({ ...updated.concepts[0], attempts: current.attempts, correctCount: current.correctCount, history: current.history, lastAttemptAt: current.lastAttemptAt })
  }
  concepts.push(...byId.values().map((concept) => ({ ...concept, attempts: 0, correctCount: 0, history: [], lastAttemptAt: '', updatedAt: '' })))
  const mastery = normalizeMastery({ ...plan.mastery, concepts, updatedAt: now.toISOString() }, now)
  return { ...advancePlan(plan, now), mastery }
}

export function seedPlan() {
  return normalizePlan({})
}

export function publicPlan(doc, now = new Date()) {
  const plan = normalizePlan(doc)
  const todayKey = localDateKey(now)
  const wd = weekdayIndex(now)
  const todayCourses = plan.courses
    .filter((c) => c.weekday === wd)
    .sort((a, b) => a.start.localeCompare(b.start))
  const dueAssignments = plan.assignments
    .filter((a) => a.status !== 'done' && a.due)
    .sort((a, b) => a.due.localeCompare(b.due))
  const dueCards = plan.todos.filter((t) => !t.done)
  const overdue = dueAssignments.filter((a) => a.due < todayKey)
  const todayDue = dueAssignments.filter((a) => a.due === todayKey)
  const upcoming = dueAssignments.filter((a) => a.due > todayKey).slice(0, 12)
  return {
    ...plan,
    today: {
      date: todayKey,
      weekday: wd,
      weekdayLabel: WEEKDAY_LABELS[wd - 1],
      courses: todayCourses,
      assignments: todayDue,
      overdue: overdue.map((a) => ({ id: a.id, title: a.title, course: a.course, due: a.due })),
      todos: dueCards.slice(0, 30),
      progress: {
        assignmentsDone: plan.assignments.filter((a) => a.status === 'done').length,
        assignmentsTotal: plan.assignments.length,
        todosDone: plan.todos.filter((t) => t.done).length,
        todosTotal: plan.todos.length,
      },
    },
    upcoming,
    weekdayLabels: WEEKDAY_LABELS,
  }
}

export function importPlanItems(plan, rawItems = []) {
  let doc = normalizePlan(plan)
  let courses = 0
  let assignments = 0
  let todos = 0
  const same = (entry, item, key) => {
    if (entry.id === item.id) return true
    if (key === 'todo') return entry.text === item.text && String(entry.due || '') === String(item.due || '')
    if (key === 'assignment') return entry.title === item.title && String(entry.due || '') === String(item.due || '')
    return entry.name === item.name
  }
  const upsert = (list, item, key) => {
    if (!item) return false
    const index = list.findIndex((entry) => same(entry, item, key))
    if (index >= 0) {
      list[index] = { ...list[index], ...item, id: list[index].id, createdAt: list[index].createdAt || item.createdAt }
      return false
    }
    list.push(item)
    return true
  }
  for (const item of (Array.isArray(rawItems) ? rawItems : []).slice(0, 120)) {
    const kind = String(item?.kind || '').toLowerCase()
    if (kind === 'course') {
      if (upsert(doc.courses, normalizePlan({ courses: [item] }).courses[0], 'course')) courses += 1
    } else if (kind === 'assignment') {
      if (upsert(doc.assignments, normalizePlan({ assignments: [item] }).assignments[0], 'assignment')) assignments += 1
    } else if (kind === 'todo') {
      if (upsert(doc.todos, normalizePlan({ todos: [item] }).todos[0], 'todo')) todos += 1
    }
  }
  doc = advancePlan({ ...doc, updatedAt: new Date().toISOString() })
  return { doc, imported: { courses, assignments, todos } }
}

export { WEEKDAY_LABELS, localDateKey, weekdayIndex }