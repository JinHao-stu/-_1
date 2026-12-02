// ============================================================
// 统一学习观测 · 每个呈现面写回事实层的同一个入口
// ------------------------------------------------------------
// v7 要求「每个面两条边」：投影进来 + 观测写回。导图 / 宫殿 / 阅读 / 房间 /
// 活动表现各自有落账路径，但画布协作、梦境与种子、工作流编排这三个面以前
// 只改自己的文档，事实层里什么也没留下，能力索引、巡检与离线评测无从引用。
// 这里把它们收成同一种观测，规则只有三条：
//   1. surface 白名单：只认图里那 14 个面，其它面名一律拒收——否则前端随手造的
//      别名（"Canvas"/"draw"）会把同一份统计切成好几份。
//   2. 概念绑定决定证据强度：没有 conceptId 的观测只能算参与度（engagement），
//      绝不进掌握度。评测侧 buildCases 也按同一口径跳过无概念记录。
//   3. 只有结果型 kind（answer / attempt / completion）且带明确布尔对错判定，
//      才有资格进账本；记账本身仍交给 plan.mjs 的 applyMasteryAttempt，
//      本模块只搬运字段，不另写一套降级与校验规则。
// 纯函数、不读时钟、不用随机数：同一份输入两次归一化逐字节相同，可安全重放。
// 任何异常都在模块内部吞掉并返回安全结构——事实层的入口不能把请求打崩。
// ============================================================

export const OBSERVATION_SURFACES = Object.freeze([
  'chat', 'lesson', 'quiz', 'card', 'probe', 'sim', 'game', 'video',
  'canvas', 'dream', 'workflow', 'mindmap', 'palace', 'reader',
])

// kind 分两档：结果型（可能进掌握度）与交互型（只算参与度）。
export const OBSERVATION_KINDS = Object.freeze([
  'answer', 'attempt', 'completion',
  'adopt', 'discard', 'reject', 'link', 'run', 'engage',
])

export const MASTERY_OBSERVATION_KINDS = Object.freeze(['answer', 'attempt', 'completion'])

export const OBSERVATION_LIMITS = Object.freeze({
  items: 400,
  readItems: 800,
  conceptId: 100,
  note: 240,
  refs: 12,
  refChars: 120,
  requestId: 100,
  id: 100,
  surface: 20,
  kind: 20,
  at: 40,
  recent: 50,
})

const EPOCH_ISO = '1970-01-01T00:00:00.000Z'
const ITEM_KINDS = ['immediate', 'transfer', 'delayed']

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function isoOf(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : ''
  const raw = text(value, OBSERVATION_LIMITS.at)
  if (!raw) return ''
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : ''
}

/** FNV-1a 双种子拼成 16 位十六进制：只做稳定指纹，不承担安全职责。 */
function fnv1a(source, seed) {
  let hash = seed >>> 0
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

function fingerprint(parts) {
  const source = parts.join('\u0001')
  return `${fnv1a(source, 0x811c9dc5).toString(16).padStart(8, '0')}${fnv1a(source, 0x01000193).toString(16).padStart(8, '0')}`
}

/** refs 接受数组或逗号分隔字符串（旧数据里两者都出现过），去重后截断。 */
function refsOf(value) {
  const list = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(/[,;\n]/) : (isRecord(value) ? Object.values(value) : []))
  const out = []
  const seen = new Set()
  for (const item of list) {
    const ref = text(item, OBSERVATION_LIMITS.refChars)
    if (!ref || seen.has(ref)) continue
    seen.add(ref)
    out.push(ref)
    if (out.length >= OBSERVATION_LIMITS.refs) break
  }
  return out
}

function dedupeKeyOf(item) {
  return item.requestId ? `${item.surface}:${item.requestId}` : item.id
}

function emptyObservations() {
  return { version: 1, items: [], updatedAt: '', truncated: 0 }
}

/**
 * 单条观测的防御式归一化：缺字段给安全默认值，脏字段降级为参与度。
 * 返回 null 表示「根本不是个观测」，调用方据此跳过而不是抛错。
 */
export function normalizeObservation(raw, fallbackAt = '') {
  try {
    if (!isRecord(raw)) return null
    const surface = OBSERVATION_SURFACES.includes(text(raw.surface, OBSERVATION_LIMITS.surface))
      ? text(raw.surface, OBSERVATION_LIMITS.surface)
      : ''
    const kind = OBSERVATION_KINDS.includes(text(raw.kind, OBSERVATION_LIMITS.kind))
      ? text(raw.kind, OBSERVATION_LIMITS.kind)
      : 'engage'
    const conceptId = text(raw.conceptId, OBSERVATION_LIMITS.conceptId)
    const correct = typeof raw.correct === 'boolean' ? raw.correct : null
    const note = text(raw.note, OBSERVATION_LIMITS.note)
    const refs = refsOf(raw.refs)
    const requestId = text(raw.requestId, OBSERVATION_LIMITS.requestId)
    const at = isoOf(raw.at) || isoOf(fallbackAt) || EPOCH_ISO
    const counted = MASTERY_OBSERVATION_KINDS.includes(kind) && Boolean(conceptId) && correct !== null
    const reason = counted
      ? ''
      : (!conceptId
        ? '没有绑定概念，只记参与度'
        : (!MASTERY_OBSERVATION_KINDS.includes(kind)
          ? `${kind} 属于交互行为，不是对错证据`
          : '缺少对错判定，只记参与度'))
    const id = text(raw.id, OBSERVATION_LIMITS.id)
      || `obs_${fingerprint([surface, kind, conceptId, String(correct), at, requestId, note, refs.join('\u0002')])}`
    return {
      id,
      at,
      surface,
      kind,
      conceptId,
      correct,
      note,
      refs,
      requestId,
      countsForMastery: counted,
      evidence: counted ? 'mastery' : 'engagement',
      reason,
    }
  } catch {
    return null
  }
}

/** 归一化观测文档：接受空、裸数组、{items}、{observations} 四种历史形态。 */
export function normalizeObservations(input) {
  try {
    const source = Array.isArray(input) ? { items: input } : (isRecord(input) ? input : {})
    const list = Array.isArray(source.items) ? source.items : (Array.isArray(source.observations) ? source.observations : [])
    const seen = new Set()
    const items = []
    for (const raw of list.slice(-OBSERVATION_LIMITS.readItems)) {
      const item = normalizeObservation(raw, source.updatedAt)
      if (!item) continue
      const key = dedupeKeyOf(item)
      if (seen.has(key)) continue
      seen.add(key)
      items.push(item)
    }
    const truncated = Math.max(0, Math.floor(Number(source.truncated) || 0) + Math.max(0, items.length - OBSERVATION_LIMITS.items))
    const kept = items.slice(-OBSERVATION_LIMITS.items)
    const newest = kept.reduce((max, item) => (item.at > max ? item.at : max), '')
    const stamp = isoOf(source.updatedAt)
    return {
      version: 1,
      items: kept,
      updatedAt: stamp && stamp >= newest ? stamp : newest,
      truncated,
    }
  } catch {
    return emptyObservations()
  }
}

/**
 * 追加一条观测。返回新状态与判定，不修改入参。
 * 幂等：同 surface + requestId（或同指纹 id）只记一次。
 */
export function recordObservation(state, observation = null) {
  const rejected = (reason, item = null, duplicate = false) => ({
    state: normalizeObservations(state),
    observation: item,
    recorded: false,
    duplicate,
    countsForMastery: false,
    reason,
  })
  try {
    const current = normalizeObservations(state)
    const next = normalizeObservation(observation, current.updatedAt)
    if (!next) return rejected('观测内容不完整')
    if (!next.surface) return rejected('未知呈现面，已拒收', next)
    const key = dedupeKeyOf(next)
    if (current.items.some((item) => dedupeKeyOf(item) === key)) {
      return rejected('同一请求已经记过', next, true)
    }
    const merged = [...current.items, next]
    const dropped = Math.max(0, merged.length - OBSERVATION_LIMITS.items)
    return {
      state: {
        version: 1,
        items: merged.slice(-OBSERVATION_LIMITS.items),
        updatedAt: next.at > current.updatedAt ? next.at : current.updatedAt,
        truncated: current.truncated + dropped,
      },
      observation: next,
      recorded: true,
      duplicate: false,
      countsForMastery: next.countsForMastery,
      reason: next.reason,
    }
  } catch {
    return { state: emptyObservations(), observation: null, recorded: false, duplicate: false, countsForMastery: false, reason: '观测写入异常，已安全降级' }
  }
}

/**
 * 结果型观测转 applyMasteryAttempt 的入参：只搬运字段，校验与降级仍归 plan.mjs。
 * requestId 加 obs- 前缀，与测验 / 卡片 / 活动那几条写账路径的命名空间隔开，
 * 同一 requestId 重放不会二次计入 attemptIds。
 */
export function attemptPayloadFrom(observation, source = {}) {
  try {
    if (!observation || !observation.countsForMastery) return null
    const raw = isRecord(source) ? source : {}
    const meta = isRecord(raw.meta) ? raw.meta : {}
    const declared = text(meta.itemKind ?? raw.itemKind, 20)
    // requestId 兜底用内容指纹（去掉 obs_ 前缀），保证同一份观测重放只记一次。
    const seed = text(observation.requestId, OBSERVATION_LIMITS.requestId)
      || text(observation.id, OBSERVATION_LIMITS.id).replace(/^obs[-_]/, '')
    return {
      conceptId: observation.conceptId,
      correct: observation.correct === true,
      requestId: `obs-${seed}`.slice(0, 100),
      itemRef: text(raw.itemRef ?? raw.quizId, 60),
      optionId: text(raw.optionId, 24),
      answer: text(raw.answer, 120),
      episodeId: text(raw.episodeId ?? meta.episodeId, 100),
      hintUsed: raw.hintUsed === true || meta.hintUsed === true,
      meta: {
        ...meta,
        surface: observation.surface,
        itemKind: ITEM_KINDS.includes(declared) ? declared : 'immediate',
      },
    }
  } catch {
    return null
  }
}

/**
 * 事件上的概念归因：只有真进掌握度的观测才允许在事件顶层挂 conceptId。
 * 离线评测（evaluation.mjs 的 buildCases）按「事件有概念 = 一条对错案例」取样，
 * 参与度观测挂着概念 id 就会被当成一次答错，把留出集污染成假的负样本。
 * 云端与本地路由都走这里，避免两套实现漂移。
 */
export function ledgerConceptId(observation) {
  try {
    return observation && observation.countsForMastery === true ? text(observation.conceptId, OBSERVATION_LIMITS.conceptId) : ''
  } catch {
    return ''
  }
}

const sortedCounts = (map) => Object.fromEntries(Object.entries(map).sort((a, b) => (a[0] < b[0] ? -1 : 1)))

/** 给能力索引 / 巡检 / 前端摘要用的读数：不含正文，只有计数与最近时间。 */
export function observationDigest(input) {
  const blank = {
    version: 1, total: 0, masteryEvidence: 0, engagementOnly: 0, concepts: 0,
    surfaces: 0, bySurface: {}, byKind: {}, lastAt: '', updatedAt: '', truncated: 0, capped: false, bytes: 0,
  }
  try {
    const state = normalizeObservations(input)
    const bySurface = {}
    const byKind = {}
    const concepts = new Set()
    let mastery = 0
    for (const item of state.items) {
      const surface = item.surface || 'unknown'
      bySurface[surface] = (bySurface[surface] || 0) + 1
      byKind[item.kind] = (byKind[item.kind] || 0) + 1
      if (item.countsForMastery) mastery += 1
      if (item.conceptId) concepts.add(item.conceptId)
    }
    return {
      version: 1,
      total: state.items.length,
      masteryEvidence: mastery,
      engagementOnly: state.items.length - mastery,
      concepts: concepts.size,
      surfaces: Object.keys(bySurface).length,
      bySurface: sortedCounts(bySurface),
      byKind: sortedCounts(byKind),
      lastAt: state.items.length ? state.items[state.items.length - 1].at : '',
      updatedAt: state.updatedAt,
      truncated: state.truncated,
      capped: state.items.length >= OBSERVATION_LIMITS.items,
      bytes: JSON.stringify(state).length,
    }
  } catch {
    return blank
  }
}

/** 最近若干条观测（巡检与能力索引按面取证据用），缺省上限 OBSERVATION_LIMITS.recent。 */
export function recentObservations(input, limit = OBSERVATION_LIMITS.recent) {
  try {
    const state = normalizeObservations(input)
    const size = Math.max(1, Math.min(OBSERVATION_LIMITS.recent, Number(limit) || OBSERVATION_LIMITS.recent))
    return state.items.slice(-size)
  } catch {
    return []
  }
}
