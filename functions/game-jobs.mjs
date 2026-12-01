/**
 * 现场生成任务（game / lab 的分片生成）
 * ------------------------------------------------------------
 * 存在的理由：云端单次请求被网关卡在 60 秒内，一次调用写不出好游戏。
 * 这里把生成拆成多个小步骤，每步一个请求，状态落库，客户端按步推进——
 * 用户可以选择「愿意等多一点换更好的成品」，而不是被迫接受 2000 token 的薄版本。
 *
 * 纯函数模块：不碰 db、不碰模型，路由负责注入 callStep。
 */

export const GAME_JOB_VERSION = 1
export const GAME_JOB_LIMITS = Object.freeze({
  maxJobs: 40,
  maxTopic: 600,
  maxSpec: 4000,
  maxHtml: 200000,
  maxNotes: 1200,
})

export const GAME_TIERS = Object.freeze({
  fast: { label: '快速', steps: ['code'], eta: '约 25 秒', budget: 2000 },
  standard: { label: '标准', steps: ['spec', 'code', 'check'], eta: '约 1–2 分钟', budget: 3200 },
  rich: { label: '精做', steps: ['spec', 'palette', 'code', 'check', 'polish'], eta: '约 3–5 分钟', budget: 5200 },
})

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const multiline = (value, max) => String(value ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
  .trim()
  .slice(0, max)

export function tierSteps(tier) {
  return GAME_TIERS[GAME_TIERS[tier] ? tier : 'standard'].steps
}

/** 归一化单个任务：旧数据缺字段一律给默认值，绝不因为结构变化就丢掉用户的任务。 */
export function normalizeJob(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = text(raw.id, 40)
  if (!id) return null
  const tier = GAME_TIERS[raw.tier] ? raw.tier : 'standard'
  const kind = raw.kind === 'lab' ? 'lab' : 'game'
  const steps = tierSteps(tier)
  const status = ['queued', 'running', 'done', 'failed'].includes(raw.status) ? raw.status : 'queued'
  return {
    id,
    kind,
    tier,
    topic: text(raw.topic, GAME_JOB_LIMITS.maxTopic),
    conceptId: text(raw.conceptId, 80),
    conceptName: text(raw.conceptName, 160),
    status,
    step: text(raw.step, 20),
    stepsDone: (Array.isArray(raw.stepsDone) ? raw.stepsDone : []).filter((item) => steps.includes(item)),
    spec: multiline(raw.spec, GAME_JOB_LIMITS.maxSpec),
    palette: multiline(raw.palette, 1200),
    html: multiline(raw.html, GAME_JOB_LIMITS.maxHtml),
    notes: multiline(raw.notes, GAME_JOB_LIMITS.maxNotes),
    error: text(raw.error, 300),
    attempts: Math.max(0, Math.trunc(Number(raw.attempts) || 0)),
    createdAt: text(raw.createdAt, 40),
    updatedAt: text(raw.updatedAt, 40),
  }
}

export function normalizeJobsDoc(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const jobs = (Array.isArray(source.jobs) ? source.jobs : [])
    .map(normalizeJob)
    .filter(Boolean)
    .slice(-GAME_JOB_LIMITS.maxJobs)
  return { version: GAME_JOB_VERSION, jobs }
}

export function createJob({ id, kind = 'game', tier = 'standard', topic = '', concept = null, now = new Date() } = {}) {
  const job = normalizeJob({
    id: text(id, 40),
    kind,
    tier: GAME_TIERS[tier] ? tier : 'standard',
    topic: text(topic, GAME_JOB_LIMITS.maxTopic),
    conceptId: concept?.id || '',
    conceptName: concept?.name || '',
    status: 'queued',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  })
  return job
}

/** 下一个待执行的步骤；全部做完返回 null。 */
export function nextStep(job) {
  if (!job) return null
  if (job.status === 'done' || job.status === 'failed') return null
  return tierSteps(job.tier).find((step) => !job.stepsDone.includes(step)) || null
}

export function jobProgress(job) {
  if (!job) return 0
  const steps = tierSteps(job.tier)
  if (job.status === 'done') return 100
  const done = steps.filter((step) => job.stepsDone.includes(step)).length
  return Math.round((done / steps.length) * 100)
}

/**
 * 执行一步后写回结果。callStep 由路由注入（每步一次模型调用，控制在网关预算内）。
 * 失败不整单报废：check 步失败时保留已有 HTML 直接交付，其余步骤失败标 failed 并留下原因。
 */
export async function advanceJob(job, { run, now = new Date() } = {}) {
  const step = nextStep(job)
  if (!step) return { ...job, status: job.status === 'failed' ? 'failed' : 'done', updatedAt: now.toISOString() }
  const next = { ...job, status: 'running', step, error: '', updatedAt: now.toISOString() }
  try {
    const result = await run(step, next) || {}
    if (typeof result.spec === 'string') next.spec = multiline(result.spec, GAME_JOB_LIMITS.maxSpec)
    if (typeof result.palette === 'string') next.palette = multiline(result.palette, 1200)
    if (typeof result.html === 'string' && result.html.trim()) next.html = multiline(result.html, GAME_JOB_LIMITS.maxHtml)
    if (typeof result.notes === 'string') next.notes = multiline(result.notes, GAME_JOB_LIMITS.maxNotes)
    next.stepsDone = [...new Set([...next.stepsDone, step])]
    next.attempts = next.attempts + 1
    next.step = ''
    const remaining = nextStep(next)
    next.status = remaining ? 'running' : 'done'
    next.updatedAt = now.toISOString()
    return next
  } catch (error) {
    const message = text(error?.message || error, 300)
    const failed = { ...next, status: 'failed', step: '', error: message, attempts: next.attempts + 1, updatedAt: now.toISOString() }
    // 已经写出 HTML 时，检查步骤失败也要能交付：否则用户等了更久反而什么都没有。
    if ((step === 'check' || step === 'polish') && next.html) {
      failed.status = 'done'
      failed.notes = multiline(`${next.notes}\n自检未通过（${message}），交付上一版。`.trim(), GAME_JOB_LIMITS.maxNotes)
      failed.error = ''
    }
    return failed
  }
}

/** 任务列表写入：保留最近 maxJobs 个，进行中的任务永远不被裁掉。 */
export function upsertJob(doc, job) {
  const normalized = normalizeJobsDoc(doc)
  const rest = normalized.jobs.filter((item) => item.id !== job.id && ['queued', 'running'].includes(item.status))
  const withJob = [job, ...rest].slice(0, GAME_JOB_LIMITS.maxJobs)
  return { version: GAME_JOB_VERSION, jobs: withJob }
}
