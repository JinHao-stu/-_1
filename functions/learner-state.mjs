/**
 * LearnerState：只读投影。
 * 不改任何现有存储；把 plan.mastery / twin / coach / events 合成一份所有入口都能读的状态。
 */
const text = (value, max = 300) => String(value ?? '').trim().slice(0, max)
const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback)

export function buildLearnerState({ plan = null, twin = null, coach = null, events = [], now = Date.now() } = {}) {
  const concepts = (Array.isArray(plan?.mastery?.concepts) ? plan.mastery.concepts : []).map((concept) => ({
    id: text(concept.id, 120),
    name: text(concept.name, 160) || text(concept.id, 120),
    mastery: Math.max(0, Math.min(1, num(concept.mastery, 0))),
    attempts: Math.max(0, Math.trunc(num(concept.attempts, 0))),
    examGoal: Math.max(0, Math.min(1, num(concept.examGoal, 0.8))),
    examDueDate: text(concept.examDueDate, 10),
    facets: concept.facets && typeof concept.facets === 'object' ? concept.facets : null,
    prerequisites: Array.isArray(concept.prerequisites) ? concept.prerequisites.map((id) => text(id, 120)).filter(Boolean) : [],
  })).filter((concept) => concept.id)
  const weak = concepts.filter((concept) => concept.attempts >= 2 && concept.mastery < 0.6)
  const dueSoon = concepts
    .filter((concept) => concept.examDueDate && concept.mastery < concept.examGoal)
    .sort((a, b) => a.examDueDate.localeCompare(b.examDueDate))
    .slice(0, 6)
  const recentErrors = (Array.isArray(events) ? events : [])
    .filter((event) => event?.type === 'answer.graded' && event?.payload?.correct === false)
    .slice(-10)
    .map((event) => ({
      conceptId: text(event.conceptId || event.payload?.conceptId, 120),
      at: text(event.at, 40),
      surface: text(event.payload?.surface, 40),
    }))
  const coachAction = coach?.today?.action || coach?.today?.steps?.[0] || null
  return {
    version: 1,
    concepts,
    weak: weak.map((concept) => concept.id),
    dueSoon,
    recentErrors,
    motivation: weak.length >= 2 ? 'needs_support' : 'steady',
    coach: coachAction ? { title: text(coachAction.title || coachAction.label, 160), kind: text(coachAction.kind, 40) } : null,
    twin: twin && typeof twin === 'object' ? {
      pace: text(twin.pace, 40),
      calibration: num(twin.calibration, 0),
      mastery: num(twin.mastery, 0),
    } : null,
    counts: {
      concepts: concepts.length,
      weak: weak.length,
      dueSoon: dueSoon.length,
      errors: recentErrors.length,
      events: Array.isArray(events) ? events.length : 0,
    },
    updatedAt: new Date(now).toISOString(),
  }
}

/**
 * 给模型/决策器用的紧凑文本；不塞原始事件。
 * 同时兼容两种入参：学情投影（concepts/weak/counts）与导演读到的跨轮状态（evidence/recentErrors）。
 */
export function learnerStatePrompt(state) {
  if (!state || typeof state !== 'object') return ''
  const concepts = Array.isArray(state.concepts) ? state.concepts : []
  const weakIds = Array.isArray(state.weak) ? state.weak : []
  const counts = state.counts && typeof state.counts === 'object' ? state.counts : {}
  const lines = []
  if (counts.concepts !== undefined || counts.weak !== undefined || counts.errors !== undefined) {
    lines.push(`概念 ${counts.concepts || 0} 个；弱项 ${counts.weak || 0} 个；近期错误 ${counts.errors || 0} 次。`)
  }
  for (const concept of concepts.filter((item) => weakIds.includes(item.id)).slice(0, 4)) {
    lines.push(`- ${concept.name}：掌握度 ${Math.round(concept.mastery * 100)}%，作答 ${concept.attempts} 次`)
  }
  const evidence = Array.isArray(state.evidence) ? state.evidence : []
  for (const item of evidence.slice(0, 4)) lines.push(`- ${text(item, 80)}`)
  const recentErrors = Math.max(0, Math.trunc(num(state.recentErrors, 0)))
  if (recentErrors && counts.errors === undefined) lines.push(`- 连续答错 ${recentErrors} 次`)
  if (!lines.length) return '暂无学情信号：还没有作答记录或近期情绪线索。'
  return lines.join('\n').slice(0, 1200)
}
