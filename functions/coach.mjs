/**
 * COISLE v6 · 今日教练（Coach）
 * ------------------------------------------------------------
 * 决策层：把 signals 的候选信号收敛成「今天最多两件值得打断你的事」。
 *
 * 可解释评分：收益 × 紧迫 × 把握 − 打扰成本，再乘忽略降权。
 * 策略：
 *  - 每天最多 2 条主动建议（按本地自然日统计已展示的不同动作）；
 *  - 同一 target 24 小时内不重复出现；
 *  - 被忽略 2 次及以上按 0.6^n 降权（下限 0.2）；
 *  - 23:00–07:00 静默，不主动推。
 *
 * 所有函数注入 now，便于重放与测试；buildToday 是纯函数，
 * 展示/接受/忽略由调用方写入干预账本（recordIntervention/updateIntervention）。
 */
import { dueCards } from './signals.mjs'
import { buildMasteryPath } from './mastery.mjs'

export const COACH_VERSION = 1
export const DAILY_LIMIT = 2
export const COOLDOWN_MS = 24 * 60 * 60 * 1000
export const DISMISS_PENALTY = 0.6
export const MIN_DISMISS_PENALTY = 0.2
export const QUIET_START_HOUR = 23
export const QUIET_END_HOUR = 7
export const MAX_INTERVENTIONS = 500
export const WEEKLY_REVIEW_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000

const DAY = 24 * 60 * 60 * 1000
const STATUSES = new Set(['shown', 'accepted', 'dismissed', 'postponed'])

// 把握：这个信号背后的证据有多硬。
const KIND_CONFIDENCE = Object.freeze({
  review: 0.95,
  deadline: 0.95,
  consolidate: 0.75,
  reteach: 0.75,
  resume: 0.6,
  'weekly-review': 0.65,
})
const CONFIDENCE_REASON = Object.freeze({
  review: '闪卡到期时间由 SRS 精确记录',
  deadline: '截止日来自学习计划',
  consolidate: '笔记与闪卡缺口的直接比对',
  reteach: '来自反复遗忘或低掌握度记录',
  resume: '依据最近活动时间推断',
  'weekly-review': '周期性复盘建议，不涉及时限',
})

// 打扰成本：切换上下文与心理阻力的固定折扣。
const KIND_COST = Object.freeze({
  review: 0.16,
  deadline: 0.22,
  consolidate: 0.12,
  reteach: 0.18,
  resume: 0.07,
  'weekly-review': 0.08,
})
const COST_REASON = Object.freeze({
  review: '需要进入卡片复习视图',
  deadline: '任务提醒天然带压力',
  consolidate: '一次轻量的出卡操作',
  reteach: '需要一段完整讲解',
  resume: '低门槛，五分钟可完成',
  'weekly-review': '一次结构化复盘',
})

const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const text = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const clamp01 = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0
}
const round4 = (value) => Math.round(value * 10000) / 10000
const iso = (value, fallback = '') => {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback
}
const localDateKey = (date) => {
  const d = date instanceof Date ? date : new Date(date)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function normalizeStatus(value, fallback = 'shown') {
  const status = text(value, 20)
  return STATUSES.has(status) ? status : fallback
}

function newInterventionId() {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return `iv_${uuid.replace(/-/g, '').slice(0, 20)}`
  return `iv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

function sanitizePayload(input) {
  const raw = object(input)
  const out = {}
  for (const [key, value] of Object.entries(raw)) {
    const name = text(key, 60)
    if (!name || value === undefined) continue
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[name] = typeof value === 'string' ? text(value, 800) : value
    } else {
      out[name] = text(JSON.stringify(value), 800)
    }
  }
  return JSON.stringify(out).length <= 4000 ? out : { truncated: true }
}

export function emptyCoach() {
  return {
    version: COACH_VERSION,
    interventions: [],
    lastShownAt: {},
    dismissCounts: {},
    updatedAt: '',
  }
}

function normalizeIntervention(input) {
  const raw = object(input)
  const id = text(raw.id, 100) || newInterventionId()
  const actionId = text(raw.actionId || raw.action_id || raw.id, 160)
  const target = text(raw.target, 300)
  if (!actionId && !target) return null
  const status = normalizeStatus(raw.status)
  const at = iso(raw.at, '')
  const shownAt = iso(raw.shownAt || (status === 'shown' ? raw.at : ''), '')
  const expectedGain = raw.expectedGain === undefined ? 0 : round4(clamp01(raw.expectedGain))
  const urgency = raw.urgency === undefined ? 0 : round4(clamp01(raw.urgency))
  const scoreValue = Number(raw.score)
  return {
    id,
    actionId: actionId || id,
    kind: text(raw.kind, 60),
    target,
    title: text(raw.title, 200),
    why: text(raw.why, 400),
    status,
    reason: text(raw.reason, 300),
    at,
    shownAt,
    updatedAt: iso(raw.updatedAt || raw.at, ''),
    score: Number.isFinite(scoreValue) ? round4(scoreValue) : 0,
    expectedGain,
    urgency,
    payload: sanitizePayload(raw.payload),
  }
}

/** 旧数据缺失、裸数组或对象三种形态都收敛成稳定结构；干预账本最多 500 条。 */
export function normalizeCoach(input) {
  const raw = Array.isArray(input) ? { interventions: input } : object(input)
  const interventions = (Array.isArray(raw.interventions) ? raw.interventions : [])
    .slice(-MAX_INTERVENTIONS)
    .map(normalizeIntervention)
    .filter(Boolean)
  const lastShownAt = {}
  for (const [target, value] of Object.entries(object(raw.lastShownAt))) {
    const key = text(target, 300)
    const at = iso(value, '')
    if (key && at) lastShownAt[key] = at
  }
  const dismissCounts = {}
  for (const [target, value] of Object.entries(object(raw.dismissCounts))) {
    const key = text(target, 300)
    const count = Math.max(0, Math.floor(Number(value) || 0))
    if (key && count > 0) dismissCounts[key] = count
  }
  return {
    version: COACH_VERSION,
    interventions,
    lastShownAt,
    dismissCounts,
    updatedAt: iso(raw.updatedAt, ''),
  }
}

function eventForIntervention(intervention) {
  if (!intervention) return null
  const type = intervention.status === 'shown'
    ? 'signal.raised'
    : intervention.status === 'dismissed'
      ? 'intervention.dismissed'
      : 'signal.acted'
  return {
    type,
    at: intervention.status === 'shown' ? intervention.at : (intervention.updatedAt || intervention.at),
    actor: intervention.status === 'shown' ? 'system' : 'user',
    requestId: `coach:${intervention.id}`,
    payload: {
      actionId: intervention.actionId,
      kind: intervention.kind,
      target: intervention.target,
      status: intervention.status,
      score: intervention.score,
      expectedGain: intervention.expectedGain,
      urgency: intervention.urgency,
      ...(intervention.reason ? { reason: intervention.reason } : {}),
    },
  }
}

/**
 * 追加一条干预账本记录。
 * 展示/接受/忽略/推迟都会刷新该 target 的 lastShownAt，从而触发 24h 冷却。
 */
export function recordIntervention(input, entry = {}, now = new Date()) {
  const doc = normalizeCoach(input)
  const at = iso(entry?.at) || iso(now)
  const status = normalizeStatus(entry?.status)
  const intervention = normalizeIntervention({
    ...entry,
    id: text(entry?.id, 100) || newInterventionId(),
    status,
    at,
    shownAt: status === 'shown' ? at : iso(entry?.shownAt || entry?.at, ''),
    updatedAt: at,
  })
  if (!intervention) return { doc, intervention: null, event: null }
  doc.interventions = [...doc.interventions, intervention].slice(-MAX_INTERVENTIONS)
  if (intervention.target) {
    doc.lastShownAt[intervention.target] = at
    if (status === 'dismissed') {
      doc.dismissCounts[intervention.target] = (doc.dismissCounts[intervention.target] || 0) + 1
    }
  }
  doc.updatedAt = at
  return { doc, intervention, event: eventForIntervention(intervention) }
}

/** 按干预 id（或 actionId）更新状态；忽略状态只在首次进入 dismissed 时计数。 */
export function updateIntervention(input, idOrActionId, patch = {}, now = new Date()) {
  const doc = normalizeCoach(input)
  const key = text(idOrActionId, 160)
  let index = -1
  for (let i = doc.interventions.length - 1; i >= 0; i -= 1) {
    if (doc.interventions[i].id === key) { index = i; break }
  }
  if (index < 0) {
    for (let i = doc.interventions.length - 1; i >= 0; i -= 1) {
      if (doc.interventions[i].actionId === key) { index = i; break }
    }
  }
  if (index < 0) return { doc, intervention: null, updated: false, event: null }

  const prev = doc.interventions[index]
  const body = object(patch)
  const at = iso(now)
  const status = body.status === undefined ? prev.status : normalizeStatus(body.status, prev.status)
  const intervention = normalizeIntervention({
    ...prev,
    ...body,
    id: prev.id,
    actionId: prev.actionId,
    target: prev.target,
    status,
    at: prev.at,
    shownAt: prev.shownAt,
    updatedAt: at,
  })
  doc.interventions[index] = intervention
  if (intervention.target) {
    if (status !== 'shown') doc.lastShownAt[intervention.target] = at
    if (status === 'dismissed' && prev.status !== 'dismissed') {
      doc.dismissCounts[intervention.target] = (doc.dismissCounts[intervention.target] || 0) + 1
    }
  }
  doc.updatedAt = at
  return { doc, intervention, updated: true, event: eventForIntervention(intervention) }
}

export function isQuietHour(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now)
  const hour = date.getHours()
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR
}

/** 当天用户真正回应过（接受/忽略/推迟）的动作；用于每日 2 条预算。 */
export function engagedActionIdsToday(input, now = new Date()) {
  const doc = normalizeCoach(input)
  const today = localDateKey(now)
  const ids = new Set()
  for (const intervention of doc.interventions) {
    if (intervention.status === 'shown') continue
    const at = Date.parse(intervention.updatedAt || intervention.at || '')
    if (!Number.isFinite(at)) continue
    if (localDateKey(new Date(at)) === today) ids.add(intervention.actionId)
  }
  return ids
}

/** 当天已经主动展示过的不同动作 id（保留给推送/审计使用，不再计入预算）。 */
export function shownActionIdsToday(input, now = new Date()) {
  const doc = normalizeCoach(input)
  const today = localDateKey(now)
  const ids = new Set()
  for (const intervention of doc.interventions) {
    const shownAt = intervention.shownAt || (intervention.status === 'shown' ? intervention.at : '')
    const ms = Date.parse(shownAt)
    if (!Number.isFinite(ms)) continue
    if (localDateKey(new Date(ms)) === today) ids.add(intervention.actionId)
  }
  return ids
}

function inCooldown(doc, target, now) {
  const key = text(target, 300)
  if (!key) return false
  const then = Date.parse(doc.lastShownAt[key] || '')
  if (!Number.isFinite(then)) return false
  return now.getTime() - then < COOLDOWN_MS
}

function noteTime(note) {
  const direct = note?.updatedAt || note?.createdAt
  if (direct) return String(direct)
  const ms = Number(note?.mtime)
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : ''
}

function daysBetween(then, now) {
  const t = Date.parse(String(then || ''))
  if (!Number.isFinite(t)) return Infinity
  return (now.getTime() - t) / DAY
}

function lastActivityTime(state, notes, now) {
  const conversations = Array.isArray(state.conversations) ? state.conversations : []
  const runs = Array.isArray(state.runs) ? state.runs : []
  const cards = Array.isArray(state.cards) ? state.cards : []
  return [
    ...notes.map(noteTime),
    ...cards.map((card) => card?.srs?.lastReviewed || card?.updatedAt),
    ...conversations.map((c) => c?.updatedAt || c?.at),
    ...runs.map((r) => r?.at),
  ].filter(Boolean).sort().slice(-1)[0] || ''
}

function daysSinceActivity(state, notes, now) {
  const flag = Number(state?.signals?.flags?.daysSinceActivity)
  if (Number.isFinite(flag)) return Math.max(0, flag)
  const days = daysBetween(lastActivityTime(state, notes, now), now)
  return Number.isFinite(days) ? Math.floor(days) : 0
}

function topicOfCard(card) {
  const tag = (Array.isArray(card?.tags) ? card.tags : []).find(Boolean)
  if (tag) return String(tag)
  const path = String(card?.notePath || '')
  const base = path.split('/').pop() || ''
  return base.replace(/\.md$/i, '') || '未分类'
}

function noteTitle(note) {
  const raw = note?.title || note?.name || String(note?.path || '').split('/').pop() || ''
  return String(raw).replace(/\.md$/i, '') || '未命名笔记'
}

/**
 * 把六类候选统一成动作对象：
 * {id, kind, title, why, target, payload, expectedGain, urgency}
 * kind ∈ review | reteach | consolidate | deadline | resume | weekly-review
 */
export function candidates(state = {}, now = new Date()) {
  const safe = object(state)
  const plan = object(safe.plan)
  const cards = Array.isArray(safe.cards) ? safe.cards : (Array.isArray(safe.plan?.cards) ? safe.plan.cards : [])
  const notes = Array.isArray(safe.notes)
    ? safe.notes
    : (Array.isArray(safe.vault?.notes) ? safe.vault.notes : [])
  const coach = normalizeCoach(safe.coach)
  const list = []

  const due = dueCards(cards, now)
  if (due.length) {
    list.push({
      id: 'coach-review-due',
      kind: 'review',
      title: `${due.length} 张闪卡到期了`,
      why: '到期点就是遗忘临界点；现在清掉收益最高，再学新内容才接得住。',
      target: 'cards:due',
      payload: { view: 'cards', label: '开始复习', review: true },
      expectedGain: round4(Math.max(0.45, Math.min(0.9, 0.45 + due.length * 0.05))),
      urgency: due.length >= 8 ? 0.95 : due.length >= 3 ? 0.75 : 0.6,
    })
  }

  const masteryPath = buildMasteryPath(safe.mastery ?? plan.mastery, now)
  const weakConcept = masteryPath.concepts
    .filter((concept) => concept.unlocked && !concept.mastered && concept.attempts > 0 && concept.mastery < 0.6)
    .sort((a, b) => a.mastery - b.mastery || b.attempts - a.attempts || a.id.localeCompare(b.id))[0]
  if (weakConcept) {
    const examDue = Date.parse(weakConcept.examDueDate)
    let urgency = 0.55
    if (Number.isFinite(examDue)) {
      const daysLeft = (examDue - now.getTime()) / DAY
      urgency = daysLeft <= 7 ? 0.9 : daysLeft <= 30 ? 0.7 : 0.55
    }
    list.push({
      id: `coach-reteach-${encodeURIComponent(weakConcept.id)}`,
      kind: 'reteach',
      title: `回头讲透「${weakConcept.name}」`,
      why: `已作答 ${weakConcept.attempts} 次、答对 ${weakConcept.correctCount} 次，掌握度 ${Math.round(weakConcept.mastery * 100)}%，低于 60%；继续刷题前先补概念缺口。`,
      target: `concept:${weakConcept.name}`,
      payload: {
        view: 'mastery',
        label: '开始针对性学习',
        lessonSession: true,
        conceptId: weakConcept.id,
        topic: weakConcept.name,
      },
      expectedGain: round4(Math.max(0.2, Math.min(0.8, weakConcept.examGoal - weakConcept.mastery))),
      urgency,
    })
  } else {
    const lapsed = cards.filter((card) => Number(card?.srs?.lapses || 0) >= 2)
    if (lapsed.length >= 2) {
      const groups = new Map()
      for (const card of lapsed) {
        const topic = topicOfCard(card)
        groups.set(topic, (groups.get(topic) || 0) + 1)
      }
      const [topic, count] = [...groups.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
      list.push({
        id: `coach-reteach-${encodeURIComponent(topic)}`,
        kind: 'reteach',
        title: `回头讲透「${topic}」`,
        why: `这里累计 ${count} 张卡反复遗忘，说明不是记性问题，而是概念链有缺口；先讲清再刷。`,
        target: `concept:${topic}`,
        payload: {
          view: 'chat',
          label: '针对性讲解',
          prompt: `我在「${topic}」上反复遗忘。请先用一个最小例子诊断我卡在哪一层，再补上缺失的那一步，最后给我一道迁移题。`,
        },
        expectedGain: 0.6,
        urgency: 0.6,
      })
    }
  }

  const cardPaths = new Set(cards.map((card) => String(card?.notePath || '')))
  const recentNote = notes
    .filter((note) => note?.path && !cardPaths.has(String(note.path)))
    .sort((a, b) => noteTime(b).localeCompare(noteTime(a)))
    .find((note) => daysBetween(noteTime(note), now) <= 7)
  if (recentNote) {
    const title = noteTitle(recentNote)
    const ageDays = daysBetween(noteTime(recentNote), now)
    list.push({
      id: `coach-consolidate-${encodeURIComponent(String(recentNote.path))}`,
      kind: 'consolidate',
      title: `把「${title}」变成 3 张最小卡`,
      why: '刚读完的材料是留存率最高的转化点；主动出题比再读一遍有效得多。',
      target: `note:${recentNote.path}`,
      payload: { view: 'vault', label: '生成闪卡', generateCards: recentNote.path },
      expectedGain: 0.55,
      urgency: ageDays <= 1 ? 0.85 : ageDays <= 3 ? 0.72 : 0.6,
    })
  }

  const todayKey = localDateKey(now)
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const overdue = (Array.isArray(plan.assignments) ? plan.assignments : [])
    .filter((assignment) => assignment?.status !== 'done' && assignment?.due && String(assignment.due).slice(0, 10) < todayKey)
    .sort((a, b) => String(a.due).localeCompare(String(b.due)))
    .slice(0, 3)
  for (const assignment of overdue) {
    const dueDay = String(assignment.due).slice(0, 10)
    const dueAt = Date.parse(`${dueDay}T00:00:00`)
    const daysOverdue = Number.isFinite(dueAt) ? Math.max(1, Math.round((todayStart - dueAt) / DAY)) : 1
    list.push({
      id: `coach-deadline-${encodeURIComponent(String(assignment.id || assignment.title || dueDay))}`,
      kind: 'deadline',
      title: `作业「${assignment.title || '未命名作业'}」已逾期 ${daysOverdue} 天`,
      why: `截止日是 ${dueDay}。先把它拆成今天能完成的一步，比继续拖延更省心力。`,
      target: `assignment:${assignment.id || assignment.title || dueDay}`,
      payload: {
        view: 'plan',
        label: '去伴学计划',
        focus: 'assignments',
        assignmentId: assignment.id || '',
      },
      expectedGain: 0.75,
      urgency: round4(Math.max(0.65, Math.min(1, 0.65 + daysOverdue * 0.08))),
    })
  }

  const idleDays = daysSinceActivity(safe, notes, now)
  if (idleDays >= 3 && (due.length || overdue.length)) {
    list.push({
      id: 'coach-resume-study',
      kind: 'resume',
      title: `已经 ${idleDays} 天没有新动作了`,
      why: '不用从头开始：先做一次 5 分钟的复习，把上次的线索接回来。',
      target: 'resume:study',
      payload: { view: 'chat', label: '接着上次', resume: true },
      expectedGain: 0.4,
      urgency: round4(Math.max(0.45, Math.min(0.85, 0.45 + idleDays * 0.05))),
    })
  }

  const hasMaterial = cards.length > 0 || notes.length > 0
  const weeklyTimes = coach.interventions
    .filter((intervention) => intervention.kind === 'weekly-review')
    .map((intervention) => Date.parse(intervention.at))
    .filter(Number.isFinite)
  const lastWeekly = weeklyTimes.length ? Math.max(...weeklyTimes) : 0
  const weeklyGap = lastWeekly ? now.getTime() - lastWeekly : Infinity
  if (hasMaterial && weeklyGap >= WEEKLY_REVIEW_INTERVAL_MS) {
    const gapDays = Number.isFinite(weeklyGap) ? weeklyGap / DAY : 7
    list.push({
      id: 'coach-review-weekly',
      kind: 'weekly-review',
      title: '做一次本周学习周检',
      why: '把这一周的到期、薄弱点和未成卡材料放在一起看，决定下周只推进哪一条主线。',
      target: 'review:weekly',
      payload: {
        view: 'chat',
        label: '开始周检',
        prompt: '帮我做一次本周学习周检：按到期复习、反复遗忘的概念、还没变成闪卡的笔记和逾期作业各列一条，然后只给出下周最关键的一条主线。',
      },
      expectedGain: 0.45,
      urgency: round4(Math.max(0.4, Math.min(0.8, 0.4 + gapDays / 70))),
    })
  }

  return list
}

/**
 * 可解释评分：收益 × 紧迫 × 把握 − 打扰成本，再乘忽略降权。
 * @returns {{score:number, reasons:string[], parts:object}}
 */
export function score(candidate, state = {}) {
  const item = object(candidate)
  const gain = clamp01(item.expectedGain)
  const urgency = clamp01(item.urgency)
  const kind = text(item.kind, 60)
  let confidence = KIND_CONFIDENCE[kind] ?? 0.6
  const conceptId = text(item.payload?.conceptId, 160)
  const twinConcept = conceptId ? state?.twin?.concepts?.[conceptId] : null
  const twinEvidence = Math.max(0, Math.floor(Number(twinConcept?.evidence) || 0))
  if (kind === 'reteach' && twinEvidence > 0) {
    // 学习者镜像里的作答证据越多，判断「薄弱」的把握越高。
    confidence = round4(Math.max(0.5, Math.min(0.9, 0.55 + twinEvidence * 0.05)))
  }
  const cost = KIND_COST[kind] ?? 0.15
  const target = text(item.target, 300)
  const dismissCount = Math.max(0, Math.floor(Number(state?.coach?.dismissCounts?.[target]) || 0))
  const penalty = Math.max(MIN_DISMISS_PENALTY, Math.pow(DISMISS_PENALTY, dismissCount))
  const raw = round4(gain * urgency * confidence - cost)
  const value = round4(raw * penalty)

  const confidenceReason = kind === 'reteach' && twinEvidence > 0
    ? `学习者镜像中已有 ${twinEvidence} 次作答证据`
    : CONFIDENCE_REASON[kind] || '依据有限，按保守值估计'
  const reasons = [
    `预计收益 ${gain.toFixed(2)}：${item.kind === 'deadline' ? '先止损，避免逾期继续累积' : '直接作用于当前最薄弱的一环'}`,
    `紧迫度 ${urgency.toFixed(2)}：${urgency >= 0.8 ? '时间窗口很窄' : urgency >= 0.6 ? '值得今天处理' : '可以平稳安排'}`,
    `把握 ${confidence.toFixed(2)}：${confidenceReason}`,
    `打扰成本 ${cost.toFixed(2)}：${COST_REASON[kind] || '一次常规切换'}`,
  ]
  if (dismissCount > 0) {
    reasons.push(`该目标已被忽略 ${dismissCount} 次，降权到 ${Math.round(penalty * 100)}%`)
  }
  reasons.push(`得分 = (${gain.toFixed(2)} × ${urgency.toFixed(2)} × ${confidence.toFixed(2)} − ${cost.toFixed(2)}) × ${penalty.toFixed(2)} = ${value.toFixed(2)}`)
  return { score: value, reasons, parts: { gain, urgency, confidence, cost, penalty, raw } }
}

/**
 * 今日建议。纯函数：只读取 coach 账本，不写入。
 * 返回 {primary, alternatives, budget:{used,limit}, quiet}。
 * primary + alternatives 合计不超过当日剩余预算（最多 2 条）。
 */
export function buildToday(state = {}, now = new Date()) {
  const safe = object(state)
  const doc = normalizeCoach(safe.coach)
  const quiet = isQuietHour(now)
  const used = engagedActionIdsToday(doc, now).size
  const remaining = Math.max(0, DAILY_LIMIT - used)
  const scope = { ...safe, coach: doc }
  const ranked = candidates(scope, now)
    .map((candidate) => ({ ...candidate, ...score(candidate, scope) }))
    .filter((candidate) => !inCooldown(doc, candidate.target, now))
    .sort((a, b) => b.score - a.score || b.urgency - a.urgency || a.id.localeCompare(b.id))
  const selected = quiet || remaining <= 0 ? [] : ranked.slice(0, remaining)
  return {
    at: iso(now),
    primary: selected[0] || null,
    alternatives: selected.slice(1),
    budget: { used, limit: DAILY_LIMIT },
    quiet,
  }
}