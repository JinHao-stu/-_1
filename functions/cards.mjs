import { fromLegacy, nextInterval, nextState } from './fsrs.mjs'

import { SEED_CARDS } from './seed.mjs'

const DAY = 24 * 60 * 60 * 1000

function nowISO() {
  return new Date().toISOString()
}

function localDayKey(d) {
  const date = d instanceof Date ? d : new Date(d)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function freshSRS(now = Date.now()) {
  return { ease: 2.5, interval: 0, due: new Date(now).toISOString(), reps: 0, lapses: 0, lastGrade: null, lastReviewed: null }
}

function normalizeCard(input, source = 'manual') {
  const at = nowISO()
  return {
    id: input.id || `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    front: String(input.front || '').trim().slice(0, 4000),
    back: String(input.back || '').trim().slice(0, 8000),
    notePath: String(input.notePath || '').trim(),
    tags: Array.isArray(input.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) : [],
    source: input.source || source,
    createdAt: input.createdAt || at,
    updatedAt: at,
    srs: input.srs || freshSRS(),
  }
}

export function ensureCards(doc) {
  const data = doc && typeof doc === 'object' ? doc : {}
  if (!Array.isArray(data.cards) || !data.cards.length) {
    if (!Array.isArray(data.cards)) {
      const at = nowISO()
      data.cards = SEED_CARDS.map((c, i) => ({
        id: `seed_${i + 1}`,
        front: c.front,
        back: c.back,
        notePath: c.notePath || '',
        tags: c.tags || [],
        source: 'seed',
        createdAt: at,
        updatedAt: at,
        srs: freshSRS(),
      }))
    }
  }
  if (!Array.isArray(data.reviews)) data.reviews = []
  return data
}

export function stats(data) {
  const now = Date.now()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const weekAgo = now - 7 * DAY
  const monthAgo = now - 30 * DAY
  const cards = data?.cards || []
  const reviews = data?.reviews || []
  const due = cards.filter((c) => new Date(c.srs?.due || 0).getTime() <= now).length
  const reviewedToday = reviews.filter((r) => new Date(r.at).getTime() >= today.getTime()).length
  const addedThisWeek = cards.filter((c) => new Date(c.updatedAt || c.createdAt).getTime() >= weekAgo).length
  const recent = reviews.filter((r) => new Date(r.at).getTime() >= monthAgo)
  const retention = recent.length ? recent.filter((r) => Number(r.grade) >= 2).length / recent.length : null
  const days = {}
  for (let i = 83; i >= 0; i -= 1) {
    days[localDayKey(new Date(today.getTime() - i * DAY))] = 0
  }
  for (const r of reviews) {
    const key = localDayKey(new Date(r.at))
    if (key in days) days[key] += 1
  }
  return { total: cards.length, due, reviewedToday, addedThisWeek, retention, heatmap: days }
}

export function publicCards(doc) {
  const data = ensureCards(doc)
  if (data.reviews.length > 5000) data.reviews = data.reviews.slice(-5000)
  return { cards: data.cards, reviews: data.reviews.slice(-800), stats: stats(data) }
}

export function addCards(doc, list, source) {
  const data = ensureCards(doc)
  const added = []
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw?.front || !raw?.back) continue
    const exists = data.cards.some((c) => c.front.trim() === String(raw.front).trim() && c.notePath === String(raw.notePath || ''))
    if (exists) continue
    const card = normalizeCard(raw, source)
    data.cards.push(card)
    added.push(card)
  }
  return { added, data }
}

export function updateCard(doc, id, patch) {
  const data = ensureCards(doc)
  const card = data.cards.find((c) => c.id === id)
  if (!card) throw Object.assign(new Error('卡片不存在'), { statusCode: 404 })
  if (patch.front != null) card.front = String(patch.front).trim()
  if (patch.back != null) card.back = String(patch.back).trim()
  if (patch.notePath != null) card.notePath = String(patch.notePath)
  if (Array.isArray(patch.tags)) card.tags = patch.tags.map(String).filter(Boolean)
  card.updatedAt = nowISO()
  return card
}

export function deleteCard(doc, id) {
  const data = ensureCards(doc)
  const before = data.cards.length
  data.cards = data.cards.filter((c) => c.id !== id)
  return { deleted: before !== data.cards.length }
}

export function reviewCard(doc, id, gradeValue, requestId = '', now = new Date()) {
  const grade = Math.max(0, Math.min(3, Number(gradeValue) || 0))
  const data = ensureCards(doc)
  const card = data.cards.find((c) => c.id === id)
  if (!card) throw Object.assign(new Error('卡片不存在'), { statusCode: 404 })
  const request = String(requestId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)
  const srs = { ...freshSRS(), ...(card.srs || {}) }
  const at = now instanceof Date ? now : new Date(now)
  const timestamp = at.getTime()
  if (grade === 0) {
    srs.interval = 0
    srs.ease = Math.max(1.3, srs.ease - 0.2)
    srs.lapses += 1
    srs.due = new Date(timestamp + 10 * 60 * 1000).toISOString()
  } else {
    if (grade === 1) {
      srs.interval = srs.interval ? Math.max(1, Math.round(srs.interval * 1.2)) : 1
      srs.ease = Math.max(1.3, srs.ease - 0.05)
    } else if (grade === 2) {
      srs.interval = srs.interval ? Math.max(1, Math.round(srs.interval * srs.ease)) : 2
    } else {
      srs.interval = srs.interval ? Math.max(2, Math.round(srs.interval * srs.ease * 1.3)) : 4
      srs.ease = Math.min(3.0, srs.ease + 0.1)
    }
    srs.due = new Date(timestamp + srs.interval * DAY).toISOString()
  }
  // FSRS-6 的 DSR 状态：评分映射 Again/Hard/Good/Easy，到期由目标留存率反推。
  // SM-2 的 interval/ease/due 继续保留，旧客户端与旧数据不受影响。
  const fsrsRating = grade === 0 ? 1 : grade === 1 ? 2 : grade === 2 ? 3 : 4
  const previousFsrs = srs.fsrs && typeof srs.fsrs === 'object' ? srs.fsrs : fromLegacy({ card: srs })
  const elapsedDays = srs.lastReviewed ? Math.max(0, (timestamp - Date.parse(srs.lastReviewed)) / DAY) : 0
  const nextFsrs = nextState({ card: { srs, fsrs: previousFsrs }, rating: fsrsRating, elapsedDays, now: at })
  srs.fsrs = nextFsrs
  const fsrsInterval = nextInterval({ state: nextFsrs, desiredRetention: nextFsrs.desiredRetention ?? 0.9, now: at })
  srs.interval = Math.max(grade === 0 ? 0 : 1, fsrsInterval)
  srs.due = new Date(timestamp + (srs.interval ? srs.interval * DAY : 10 * 60 * 1000)).toISOString()
  srs.reps += 1
  srs.lastGrade = grade
  srs.lastReviewed = at.toISOString()
  card.srs = srs
  card.updatedAt = at.toISOString()
  const review = { id: request ? `r_${request}` : `r_${timestamp.toString(36)}`, cardId: id, grade, at: card.updatedAt, interval: srs.interval, ease: Number(srs.ease.toFixed(2)) }
  if (request) review.requestId = request
  data.reviews.push(review)
  return card
}
