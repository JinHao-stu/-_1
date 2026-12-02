/**
 * Serializable DeepTutor-style concept mastery.
 * Persistence is deliberately caller-owned: pass the returned document back to
 * buildPath/recordMasteryAttempt after saving it with the rest of the user state.
 */
export const DEFAULT_EXAM_GOAL = 0.8
export const MIN_MASTERY_ATTEMPTS = 3
const DAY = 24 * 60 * 60 * 1000
const HISTORY_LIMIT = 200

const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const text = (value) => String(value ?? '').trim()
const count = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
}
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const round = (value) => Math.round(value * 10000) / 10000
const iso = (value, fallback = '') => {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback
}
const examGoalOf = (value) => {
  if (value === null || value === undefined || text(value) === '') return DEFAULT_EXAM_GOAL
  const goal = Number(value)
  return Number.isFinite(goal) ? clamp(goal) : DEFAULT_EXAM_GOAL
}

function masteryOf(record, now) {
  // Beta(1, 1) avoids claiming certainty from one answer. Retention decays
  // exponentially (120-day half-life), so old success cannot fast-forward forever.
  // 与 functions/mastery.mjs 保持一致：卡片自评是弱证据，只按 0.35 权重计入。
  const history = Array.isArray(record.history) ? record.history : []
  const cardCount = history.filter((entry) => entry.surface === 'card').length
  const cardCorrect = history.filter((entry) => entry.surface === 'card' && entry.correct).length
  const adjustedAttempts = Math.max(0, record.attempts - cardCount * 0.65)
  const adjustedCorrect = Math.max(0, record.correctCount - cardCorrect * 0.65)
  const posterior = (adjustedCorrect + 1) / (adjustedAttempts + 2)
  const last = Date.parse(record.lastAttemptAt)
  const age = Number.isFinite(last) ? Math.max(0, (now.getTime() - last) / DAY) : 0
  const retention = Math.exp(-age * Math.LN2 / 120)
  return round(clamp(posterior * (0.75 + 0.25 * retention)))
}

const flag = (value) => value === true
const rate = (list) => (list.length ? round(list.filter((entry) => entry.correct).length / list.length) : null)

const ATTEMPT_SURFACES = new Set(['lesson', 'quiz', 'card', 'probe', 'chat', 'sim', 'game', 'video'])
const DELAY_MIN_HOURS = 20

/**
 * 与 functions/plan.mjs 的 normalizeAttemptMeta 同构：离线记录也要做同样的降级，
 * 否则本地模式可以刷出云端不允许的 transfer/delayed 证据。
 */
export function normalizeAttemptMeta(payload = {}, concept = null, now = new Date()) {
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

/** 与云端同构的四账本分面；离线时也能显示真实分面而不是空白。 */
function facetsOf(history) {
  const quiz = history.filter((entry) => entry.surface !== 'card')
  const transfer = history.filter((entry) => entry.transfer)
  const delayed = history.filter((entry) => entry.delayed)
  return {
    immediate: rate(quiz.filter((entry) => !entry.hintUsed && !entry.transfer)),
    hintDependency: history.length ? round(history.filter((entry) => entry.hintUsed).length / history.length) : null,
    transfer: rate(transfer),
    retention: rate(delayed),
  }
}

export function normalizeMastery(input, now = new Date()) {
  const source = object(input)
  const rawConcepts = Array.isArray(source.concepts)
    ? source.concepts
    : Object.entries(object(source.concepts))
      .filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
      .map(([id, value]) => ({ ...value, id: value.id || id }))
  const seen = new Set()
  const concepts = []

  for (const raw of rawConcepts) {
    const value = object(raw)
    const id = text(value.id || value.name)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const history = (Array.isArray(value.history) ? value.history : [])
      .map((entry) => {
        const item = object(entry)
        const at = iso(item.at)
        return at ? {
          at,
          correct: item.correct === true,
          surface: text(item.surface).slice(0, 40),
          hintUsed: flag(item.hintUsed),
          transfer: flag(item.transfer),
          delayed: flag(item.delayed),
        } : null
      })
      .filter(Boolean)
      .slice(-HISTORY_LIMIT)
    const attempts = Math.max(count(value.attempts), history.length)
    const correctCount = Math.min(attempts, Math.max(count(value.correctCount), history.filter((entry) => entry.correct).length))
    const record = {
      id,
      name: text(value.name) || id,
      prerequisites: [...new Set((Array.isArray(value.prerequisites) ? value.prerequisites : []).map(text).filter(Boolean))],
      attempts,
      correctCount,
      mastery: 0,
      examGoal: examGoalOf(value.examGoal),
      examDueDate: iso(value.examDueDate).slice(0, 10),
      ...(text(value.subject) ? { subject: text(value.subject).slice(0, 120) } : {}),
      ...(text(value.examName) ? { examName: text(value.examName).slice(0, 160) } : {}),
      lastAttemptAt: iso(value.lastAttemptAt, history.at(-1)?.at || ''),
      history,
      updatedAt: iso(value.updatedAt),
    }
    record.mastery = masteryOf(record, now)
    record.facets = facetsOf(history)
    concepts.push(record)
  }

  const ids = new Set(concepts.map((concept) => concept.id))
  const byName = new Map(concepts.map((concept) => [concept.name, concept.id]))
  for (const concept of concepts) {
    concept.prerequisites = [...new Set(concept.prerequisites.map((ref) => ids.has(ref) ? ref : byName.get(ref) || ref))]
  }

  return { version: 1, concepts, updatedAt: iso(source.updatedAt) }
}

export function findCardReviewConcept(input, card, conceptId = '') {
  const state = normalizeMastery(input)
  const explicit = text(conceptId)
  const topic = text(card?.tags?.find(Boolean) || String(card?.notePath || '').split('/').pop()?.replace(/\.md$/i, ''))
  return explicit
    ? state.concepts.find((concept) => concept.id === explicit || concept.name === explicit)
    : state.concepts.find((concept) => concept.id === topic || concept.name === topic)
}

export function recordMasteryAttempt(input, conceptId, attempt = {}, now = new Date()) {
  const state = normalizeMastery(input, now)
  const id = text(conceptId)
  const index = state.concepts.findIndex((concept) => concept.id === id || concept.name === id)
  if (index < 0) return state

  attempt = object(attempt)
  const at = iso(attempt.at, iso(now))
  const correct = attempt.correct === true
  const previous = state.concepts[index]
  const history = [...previous.history, {
    at,
    correct,
    surface: text(attempt.surface).slice(0, 40),
    hintUsed: flag(attempt.hintUsed),
    transfer: flag(attempt.transfer),
    delayed: flag(attempt.delayed),
  }].slice(-HISTORY_LIMIT)
  const record = {
    ...previous,
    attempts: previous.attempts + 1,
    correctCount: Math.min(previous.attempts + 1, previous.correctCount + Number(correct)),
    lastAttemptAt: at,
    history,
    updatedAt: at,
  }
  record.mastery = masteryOf(record, now)
  record.facets = facetsOf(history)
  state.concepts[index] = record
  state.updatedAt = at
  return state
}

export function updateMasteryConcept(input, conceptId, patch = {}, now = new Date()) {
  const state = normalizeMastery(input, now)
  const ref = text(conceptId)
  const target = state.concepts.find((concept) => concept.id === ref || concept.name === ref)
  if (!target) throw new Error('要编辑的概念不存在')
  patch = object(patch)
  const name = patch.name === undefined ? target.name : text(patch.name)
  if (!name) throw new Error('概念名称不能为空')
  if (state.concepts.some((concept) => concept.id !== target.id && concept.name === name)) {
    throw new Error('概念名称重名')
  }

  const byName = new Map(state.concepts.map((concept) => [concept.name, concept.id]))
  const ids = new Set(state.concepts.map((concept) => concept.id))
  const prerequisites = patch.prerequisites === undefined
    ? [...target.prerequisites]
    : [...new Set((Array.isArray(patch.prerequisites) ? patch.prerequisites : []).map((value) => {
      const item = text(value)
      return ids.has(item) ? item : byName.get(item) || item
    }))]
  if (prerequisites.includes(target.id)) throw new Error('概念不能把自己设为前置知识')
  const missing = prerequisites.find((id) => !ids.has(id))
  if (missing) throw new Error(`前置概念不存在：${missing}`)

  const concepts = state.concepts.map((concept) => {
    const referencesRenamed = concept.prerequisites.map((id) => id === target.id || id === target.name ? target.id : id)
    if (concept.id !== target.id) return { ...concept, prerequisites: [...new Set(referencesRenamed)] }
    return {
      ...concept,
      name,
      prerequisites,
      examGoal: patch.examGoal === undefined ? concept.examGoal : examGoalOf(patch.examGoal),
      examDueDate: patch.examDueDate === undefined ? concept.examDueDate : iso(patch.examDueDate).slice(0, 10),
      ...(patch.subject === undefined ? {} : text(patch.subject) ? { subject: text(patch.subject).slice(0, 120) } : { subject: undefined }),
      ...(patch.examName === undefined ? {} : text(patch.examName) ? { examName: text(patch.examName).slice(0, 160) } : { examName: undefined }),
    }
  })
  const byId = new Map(concepts.map((concept) => [concept.id, concept]))
  const reachesTarget = (id, seen = new Set()) => {
    if (id === target.id) return true
    if (seen.has(id)) return false
    seen.add(id)
    return (byId.get(id)?.prerequisites || []).some((dependency) => reachesTarget(dependency, seen))
  }
  if (prerequisites.some((id) => reachesTarget(id))) throw new Error('前置关系会形成循环')

  return normalizeMastery({ ...state, concepts, updatedAt: iso(now) }, now)
}

function lessonSourceMatches(item, concept) {
  const tags = (Array.isArray(item.tags) ? item.tags : []).map(text).filter(Boolean)
  const path = text(item.notePath || item.path)
  const title = text(item.title || item.name)
  const body = text(item.content || item.body)
  const subject = text(concept.subject)
  const name = text(concept.name)
  if (subject) {
    const scoped = tags.includes(subject) || path.includes(subject)
    if (!scoped) return false
  }
  return !name || tags.includes(name) || path.includes(name) || title.includes(name) || body.includes(name)
}

/** Build a bounded, explicitly routed context for one automatic lesson. */
export function buildMasteryLessonContext(input, conceptId, { notes = [], cards = [], courses = [] } = {}, now = new Date()) {
  const path = buildMasteryPath(input, now)
  const ref = text(conceptId)
  const concept = path.concepts.find((item) => item.id === ref || item.name === ref)
  if (!concept) throw new Error('学习概念不存在')
  if (!concept.unlocked) throw new Error(`先掌握前置知识：${concept.blockedBy.join('、')}`)

  const byId = new Map(path.concepts.map((item) => [item.id, item]))
  const prerequisites = []
  const seen = new Set()
  const queue = concept.prerequisites.map((id) => ({ id, depth: 1 }))
  while (queue.length) {
    const next = queue.shift()
    if (!next || seen.has(next.id)) continue
    seen.add(next.id)
    const item = byId.get(next.id)
    if (!item) continue
    prerequisites.push({ ...item, depth: next.depth })
    for (const id of item.prerequisites) queue.push({ id, depth: next.depth + 1 })
  }

  const scopedConcepts = [concept, ...prerequisites]
  const sources = (Array.isArray(notes) ? notes : [])
    .filter((note) => scopedConcepts.some((item) => lessonSourceMatches(note, item)))
    .slice(0, 4)
    .map((note) => ({
      path: text(note.path).slice(0, 300),
      title: text(note.title || note.name || note.path).slice(0, 160),
      subject: text(note.tags?.[0]) || text(note.path).split('/')[0] || concept.subject || '',
      excerpt: text(note.content || note.body).replace(/^---[\s\S]*?---\n?/, '').slice(0, 900),
    }))
    .filter((source) => source.path || source.excerpt)
  const routedCards = (Array.isArray(cards) ? cards : [])
    .map((card) => ({
      card,
      concept: scopedConcepts.find((item) => lessonSourceMatches(card, item)),
    }))
    .filter((entry) => entry.concept && entry.card?.id)
    .slice(0, 8)
    .map(({ card, concept: target }) => ({
      id: text(card.id),
      conceptId: target.id,
      front: text(card.front).slice(0, 1000),
      back: text(card.back).slice(0, 1400),
      tags: (Array.isArray(card.tags) ? card.tags : []).map(text).filter(Boolean).slice(0, 6),
      notePath: text(card.notePath).slice(0, 300),
    }))
  const relevantCourses = (Array.isArray(courses) ? courses : [])
    .filter((course) => !concept.subject || text(course.name).includes(concept.subject) || scopedConcepts.some((item) => text(course.name).includes(item.name)))
    .slice(0, 4)
    .map((course) => ({ name: text(course.name).slice(0, 120), teacher: text(course.teacher).slice(0, 80) }))

  return {
    concept,
    prerequisites,
    sources,
    cards: routedCards,
    courses: relevantCourses,
    subjects: [...new Set(scopedConcepts.map((item) => item.subject).filter(Boolean))],
  }
}

export function buildMasteryPath(input, now = new Date()) {
  const state = normalizeMastery(input, now)
  const concepts = state.concepts.map((concept) => {
    // 与 functions/mastery.mjs 同步：跨天证据才算掌握，避免一天内刷够次数就快进。
    const days = new Set((concept.history || []).map((entry) => String(entry.at || '').slice(0, 10)).filter(Boolean))
    const mastered = concept.attempts >= MIN_MASTERY_ATTEMPTS && concept.mastery >= concept.examGoal && (days.size === 0 || days.size >= 2)
    return { ...concept, mastered, unlocked: false, blockedBy: [] }
  })
  const annotated = new Map(concepts.map((concept) => [concept.id, concept]))
  const dependents = new Map(concepts.map((concept) => [concept.id, []]))
  const indegree = new Map(concepts.map((concept) => [concept.id, 0]))

  for (const concept of concepts) {
    for (const prerequisite of concept.prerequisites) {
      if (!annotated.has(prerequisite)) continue
      dependents.get(prerequisite).push(concept.id)
      indegree.set(concept.id, indegree.get(concept.id) + 1)
    }
  }

  const dueRank = (concept) => {
    const due = Date.parse(concept.examDueDate)
    return Number.isFinite(due) ? due : Infinity
  }
  const queue = concepts.filter((concept) => indegree.get(concept.id) === 0)
    .sort((a, b) => dueRank(a) - dueRank(b) || a.mastery - b.mastery || a.id.localeCompare(b.id))
  const ordered = []
  const queued = new Set(queue.map((concept) => concept.id))

  while (queue.length) {
    const concept = queue.shift()
    ordered.push(concept)
    for (const id of dependents.get(concept.id)) {
      indegree.set(id, indegree.get(id) - 1)
      if (indegree.get(id) === 0 && !queued.has(id)) {
        queued.add(id)
        queue.push(annotated.get(id))
      }
    }
    queue.sort((a, b) => dueRank(a) - dueRank(b) || a.mastery - b.mastery || a.id.localeCompare(b.id))
  }
  // Cycles must not hang planning or accidentally unlock one another.
  ordered.push(...concepts.filter((concept) => !queued.has(concept.id)))

  const steps = []
  const fastForwarded = []
  for (const concept of ordered) {
    const blockers = concept.prerequisites.filter((id) => {
      const prerequisite = annotated.get(id)
      return !prerequisite?.mastered || !prerequisite.unlocked
    })
    concept.blockedBy = blockers
    concept.unlocked = blockers.length === 0
    if (!concept.unlocked) continue
    if (concept.mastered) {
      fastForwarded.push(concept.id)
      continue
    }

    const weak = concept.attempts > 0 && concept.mastery < 0.6
    const practiceCount = weak ? 5 : 2
    const estimatedMinutes = weak ? 15 : concept.attempts ? 5 : 8
    const kind = concept.attempts ? (weak ? 'teach' : 'review') : 'teach'
    steps.push({
      id: `mastery-${concept.id}`,
      kind,
      conceptId: concept.id,
      topic: concept.name,
      title: weak
        ? `回头讲透「${concept.name}」，再做 ${practiceCount} 道验证题`
        : concept.attempts
          ? `用 ${practiceCount} 道题验证「${concept.name}」`
          : `先学透「${concept.name}」，再做 ${practiceCount} 道迁移题`,
      why: weak
        ? `当前掌握度 ${concept.mastery}，先补概念缺口再增量练习，避免在错误理解上重复刷题。`
        : `掌握度 ${concept.mastery} / 目标 ${concept.examGoal}；用主动回忆检验是否真的能迁移。`,
      prerequisites: concept.prerequisites,
      mastery: concept.mastery,
      examGoal: concept.examGoal,
      examDueDate: concept.examDueDate,
      subject: concept.subject || '',
      examName: concept.examName || '',
      practiceCount,
      estimatedMinutes,
      action: {
        label: weak ? '开始针对性学习' : concept.attempts ? '开始自动验证' : '开始自动学习',
        view: 'mastery',
        payload: { lessonSession: true, conceptId: concept.id, topic: concept.name },
      },
    })
  }

  return {
    at: iso(now),
    concepts: ordered,
    steps,
    fastForwarded,
    summary: {
      concepts: concepts.length,
      mastered: fastForwarded.length,
      unlocked: concepts.filter((concept) => concept.unlocked).length,
      locked: concepts.filter((concept) => !concept.unlocked).length,
      weak: concepts.filter((concept) => !concept.mastered && concept.attempts > 0 && concept.mastery < 0.6).length,
      fastForwarded: fastForwarded.length,
    },
  }
}
