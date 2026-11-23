'use strict'

const fs = require('fs')
const { readJSONStrict, writeJSON } = require('./store')
const { SEED_CARDS } = require('./seed')

const FILE = 'cards.json'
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

function freshSRS(now = Date.now()) {
  return { ease: 2.5, interval: 0, due: new Date(now).toISOString(), reps: 0, lapses: 0, lastGrade: null, lastReviewed: null }
}

function load() {
  let data = readJSONStrict(FILE)
  if (!data) {
    const at = nowISO()
    data = {
      cards: SEED_CARDS.map((c, i) => ({
        id: `seed_${i + 1}`,
        front: c.front,
        back: c.back,
        notePath: c.notePath || '',
        tags: c.tags || [],
        source: 'seed',
        createdAt: at,
        updatedAt: at,
        srs: freshSRS(),
      })),
      reviews: [],
    }
    writeJSON(FILE, data)
  }
  if (!Array.isArray(data.cards)) data.cards = []
  if (!Array.isArray(data.reviews)) data.reviews = []
  return data
}

function save(data) {
  // 只保留最近 5000 条复习记录，避免文件无限增长
  if (data.reviews.length > 5000) data.reviews = data.reviews.slice(-5000)
  writeJSON(FILE, data)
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

function addCards(list, source) {
  const data = load()
  const added = []
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw?.front || !raw?.back) continue
    // 同笔记下重复正面不重复添加
    const exists = data.cards.some((c) => c.front.trim() === String(raw.front).trim() && c.notePath === String(raw.notePath || ''))
    if (exists) continue
    const card = normalizeCard(raw, source)
    data.cards.push(card)
    added.push(card)
  }
  save(data)
  return { added, data }
}

function updateCard(id, patch) {
  const data = load()
  const card = data.cards.find((c) => c.id === id)
  if (!card) throw new Error('卡片不存在')
  if (patch.front != null) card.front = String(patch.front).trim()
  if (patch.back != null) card.back = String(patch.back).trim()
  if (patch.notePath != null) card.notePath = String(patch.notePath)
  if (Array.isArray(patch.tags)) card.tags = patch.tags.map(String).filter(Boolean)
  card.updatedAt = nowISO()
  save(data)
  return card
}

function deleteCard(id) {
  const data = load()
  const before = data.cards.length
  data.cards = data.cards.filter((c) => c.id !== id)
  save(data)
  return { deleted: before !== data.cards.length }
}

function reviewCard(id, gradeValue) {
  const grade = Math.max(0, Math.min(3, Number(gradeValue) || 0))
  const data = load()
  const card = data.cards.find((c) => c.id === id)
  if (!card) throw new Error('卡片不存在')
  const srs = { ...freshSRS(), ...(card.srs || {}) }
  const now = Date.now()

  if (grade === 0) {
    srs.interval = 0
    srs.ease = Math.max(1.3, srs.ease - 0.2)
    srs.lapses += 1
    srs.due = new Date(now + 10 * 60 * 1000).toISOString()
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
    srs.due = new Date(now + srs.interval * DAY).toISOString()
  }
  srs.reps += 1
  srs.lastGrade = grade
  srs.lastReviewed = new Date(now).toISOString()
  card.srs = srs
  card.updatedAt = new Date(now).toISOString()
  data.reviews.push({ id: `r_${now.toString(36)}`, cardId: id, grade, at: card.updatedAt, interval: srs.interval, ease: Number(srs.ease.toFixed(2)) })
  save(data)
  return card
}

function stats(data) {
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
    const d = new Date(today.getTime() - i * DAY)
    days[localDayKey(d)] = 0
  }
  for (const r of reviews) {
    const key = localDayKey(new Date(r.at))
    if (key in days) days[key] += 1
  }
  return { total: cards.length, due, reviewedToday, addedThisWeek, retention, heatmap: days }
}

function loadPublic() {
  const data = load()
  return { cards: data.cards, reviews: data.reviews.slice(-800), stats: stats(data) }
}

module.exports = { load, save, loadPublic, addCards, updateCard, deleteCard, reviewCard, stats, freshSRS }