/**
 * 误解账本（misconception ledger）· 自包含纯函数模块
 * ------------------------------------------------
 * 研究结论落进代码的两条硬约束：
 * 1. 账本的**计算**是确定性的，但账本的**输入观测**可能来自 LLM，是幻觉。
 *    因此模型只能「提议」候选（candidate），晋级必须有规则确认（错误签名命中）
 *    或第二次独立观测（不同 requestId、不同题目、时间间隔 > 阈值），二者其一。
 * 2. 误解不是删除对象：resolved 之后再次犯同一个错误签名要 reopen 回 active，
 *    历史（observations / history）全部保留，供巡检与归因回溯。
 *
 * 状态机：candidate → active → resolved →（reopen）→ active
 * teacher 来源例外：教师是人在环的独立验证者，不存在幻觉风险，一次确认即证据，
 * 可直接 active；模型（model）与规则（rule）来源一律先进 candidate。
 *
 * 反馈走「约束式」路线：violationsFor 用本次作答现算违反的约束集合，
 * remedyFor 再经可审计映射表把约束集合确定性地翻译成补救动作建议，
 * 不套整节课模板、不调用任何模型。
 *
 * 所有函数不修改入参、不抛异常、同输入同输出（上限截断保证）。
 */

// ---------- 上限（红线：文档型存储必须有界） ----------
export const MISCONCEPTION_LIMITS = {
  items: 80,
  observations: 24,
  history: 16,
  constraints: 8,
  answers: 20,
  violations: 24,
  actions: 8,
  label: 160,
  id: 100,
  conceptId: 120,
  answer: 160,
  reason: 300,
}
const L = MISCONCEPTION_LIMITS
/** 第二次观测的独立判定：间隔阈值（10 分钟）*/
export const INDEPENDENT_MIN_GAP_MS = 10 * 60_000
/** resolved 的延迟重测必须晚于迁移题至少 20 小时，对齐 plan.mjs 的 DELAY_MIN_HOURS */
export const RESOLVE_DELAY_MIN_MS = 20 * 60 * 60_000

const STATUSES = new Set(['candidate', 'active', 'resolved'])
const SOURCES = new Set(['model', 'rule', 'teacher'])
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const array = (v) => (Array.isArray(v) ? v : [])
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || L.label)
const iso = (v, fallback = '') => {
  if (v === null || v === undefined || v === '') return fallback
  const d = v instanceof Date ? v : new Date(v)
  return Number.isFinite(d.getTime()) ? d.toISOString() : fallback
}
/** FNV-1a：确定性 id，不引入 Math.random / Date.now，保证同输入同输出 */
const hash = (parts) => {
  let h = 0x811c9dc5
  const s = parts.join('|')
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}
const cmpStr = (a, b) => String(a ?? '').localeCompare(String(b ?? ''))

/**
 * 答案规范化：NFKC、去空白与千分位、统一运算符与正负号、数值取规范十进制。
 * 「６．０」「+6」「6,0（千分位误写）」都会落到同一个签名串。
 */
export function normalizeAnswer(value) {
  let s = String(value ?? '')
  try { s = s.normalize('NFKC') } catch { /* 保留原串 */ }
  s = s.toLowerCase()
    .replace(/[\s,，、]/g, '')
    .replace(/[×x✕]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/^\+/, '')
  const n = Number(s)
  if (s !== '' && Number.isFinite(n)) return String(n)
  return s.slice(0, L.answer)
}

// ---------- 签名 ----------
/** 错误签名：晋级与复现判定全靠它，不靠语义相似度。 */
function normalizeSignature(raw) {
  if (typeof raw === 'string') {
    const p = normalizeAnswer(raw)
    return { kind: p ? 'answer' : 'none', optionIds: [], answer: p }
  }
  const s = object(raw)
  const optionIds = [...new Set(array(s.optionIds ?? s.wrongOptionIds ?? s.optionId).map((o) => text(o, 20)).filter(Boolean))].sort().slice(0, 6)
  const answer = normalizeAnswer(s.answer ?? s.wrongAnswer ?? s.pattern ?? '')
  const kind = optionIds.length ? 'option' : answer ? 'answer' : 'none'
  return { kind, optionIds, answer }
}

// ---------- 观测 ----------
function normalizeObservation(raw) {
  const o = object(raw)
  const at = iso(o.at)
  return {
    at,
    requestId: text(o.requestId, L.id),
    quizId: text(o.quizId, 80),
    conceptId: text(o.conceptId, L.conceptId),
    optionId: text(o.optionId, 20),
    answer: normalizeAnswer(o.answer ?? o.answerText ?? o.text ?? ''),
    correct: o.correct === true,
    surface: text(o.surface, 40),
    itemKind: ['immediate', 'transfer', 'delayed'].includes(String(o.itemKind || '')) ? String(o.itemKind) : '',
  }
}
const observationsOf = (evidence) => {
  const list = Array.isArray(evidence) ? evidence : evidence === undefined || evidence === null ? [] : [evidence]
  return list.map(normalizeObservation).slice(-L.observations)
}

// ---------- 条目 ----------
const LEGACY_STATUS = {
  candidate: 'candidate', proposed: 'candidate', open: 'candidate', suspected: 'candidate',
  active: 'active', confirmed: 'active', confirmed_misconception: 'active', observed: 'active',
  resolved: 'resolved', fixed: 'resolved', remediated: 'resolved', dismissed: 'resolved',
}
function normalizeItem(raw, fallbackConceptId = '') {
  // 旧数据红线：字符串条目、{code,label} 旧码表、{hypothesis,confidence} 蓝图形状都要能读。
  if (typeof raw === 'string') {
    const label = text(raw, L.label)
    if (!label) return null
    return {
      id: `mc_${hash(['legacy', fallbackConceptId, label])}`, conceptId: fallbackConceptId, label,
      status: 'candidate', source: 'model', constraints: [], signature: { kind: 'none', optionIds: [], answer: '' },
      observations: [], hits: 0, createdAt: '', activatedAt: '', lastSeenAt: '', resolvedAt: '',
      reopenCount: 0, resolution: null, history: [],
    }
  }
  const it = object(raw)
  const label = text(it.label ?? it.hypothesis ?? it.name ?? it.title ?? it.text, L.label)
  const conceptId = text(it.conceptId ?? it.topicId ?? fallbackConceptId, L.conceptId)
  if (!label && !conceptId) return null
  const legacyConfirmed = it.confirmed === true || it.confirmedCount > 0
  const rawStatus = String(it.status ?? it.stage ?? '').toLowerCase()
  let status = LEGACY_STATUS[rawStatus] || (legacyConfirmed ? 'active' : 'candidate')
  const source = SOURCES.has(it.source) ? it.source : (it.by === 'teacher' ? 'teacher' : 'model')
  const observations = observationsOf(it.observations ?? it.evidence)
  const lastSeen = observations.at(-1)?.at || ''
  const id = text(it.id ?? it.code ?? it.key, L.id) || `mc_${hash([conceptId, label])}`
  const createdAt = iso(it.createdAt ?? it.firstSeenAt ?? it.detectedAt ?? observations[0]?.at)
  let activatedAt = iso(it.activatedAt ?? (status === 'candidate' ? null : it.activatedAt) ?? (status !== 'candidate' ? (it.activatedAt || it.confirmedAt || it.updatedAt) : null))
  if (status !== 'candidate' && !activatedAt) activatedAt = createdAt || lastSeen || ''
  const constraints = [...new Set(array(it.constraints ?? it.constraintIds).map((c) => text(c, 60).toLowerCase().replace(/[^a-z0-9_\u4e00-\u9fff-]/g, '')).filter(Boolean))].slice(0, L.constraints)
  return {
    id,
    conceptId,
    label: label || id,
    status,
    source,
    constraints,
    signature: normalizeSignature(it.signature ?? it.errorSignature ?? it.pattern),
    observations,
    hits: Math.max(Number.isFinite(Number(it.hits)) ? Math.max(0, Math.floor(Number(it.hits))) : 0, observations.filter((o) => !o.correct).length),
    createdAt,
    activatedAt,
    lastSeenAt: lastSeen,
    resolvedAt: iso(it.resolvedAt).slice(0, 10) ? iso(it.resolvedAt) : '',
    reopenCount: Math.max(0, Math.floor(Number(it.reopenCount) || 0)),
    resolution: object(it.resolution).transferAt || object(it.resolution).delayedAt
      ? { transferAt: iso(object(it.resolution).transferAt), delayedAt: iso(object(it.resolution).delayedAt), transferRequestId: text(object(it.resolution).transferRequestId, L.id), delayedRequestId: text(object(it.resolution).delayedRequestId, L.id) }
      : null,
    history: array(it.history).slice(-L.history).map((h) => {
      const entry = object(h)
      return { from: LEGACY_STATUS[String(entry.from || '').toLowerCase()] || 'candidate', to: LEGACY_STATUS[String(entry.to || '').toLowerCase()] || 'candidate', at: iso(entry.at), reason: text(entry.reason, L.reason) }
    }),
  }
}

/**
 * 读取任意形状的旧账本：{items}、{misconceptions:[...]}、{misconceptions:{code:{...}}}、
 * 裸数组、null、字符串……全部收敛成规范文档 {version, items, updatedAt}，绝不抛。
 */
export function normalizeMisconceptions(input) {
  let rows = []
  let updatedAt = ''
  if (Array.isArray(input)) rows = input
  else if (typeof input === 'string') rows = [input]
  else if (input && typeof input === 'object') {
    const src = input
    updatedAt = iso(src.updatedAt)
    if (Array.isArray(src.items)) rows = src.items
    else if (Array.isArray(src.misconceptions)) rows = src.misconceptions
    else if (src.misconceptions && typeof src.misconceptions === 'object') {
      rows = Object.entries(src.misconceptions).map(([code, value]) => ({ id: code, ...(object(value)) }))
    } else if (Array.isArray(src.hypotheses)) rows = src.hypotheses
  }
  const seen = new Set()
  const items = []
  for (const raw of rows.slice(-L.items)) {
    const item = normalizeItem(raw)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    items.push(item)
  }
  const maxSeen = items.reduce((acc, item) => (item.lastSeenAt > acc ? item.lastSeenAt : acc), '')
  return { version: 1, items, updatedAt: updatedAt || maxSeen }
}

const withItem = (state, id, mutate, now) => {
  const doc = normalizeMisconceptions(state)
  const index = doc.items.findIndex((item) => item.id === id)
  if (index < 0) return { state: doc, changed: false, reason: '误解记录不存在', item: null }
  const item = mutate(doc.items[index], now)
  if (!item) return { state: doc, changed: false, reason: '状态不变', item: doc.items[index] }
  const items = [...doc.items]
  items[index] = item
  return { state: { ...doc, items, updatedAt: iso(now) }, changed: true, reason: '', item }
}

// ---------- 确定性确认器（不许用 LLM） ----------
/**
 * 用错误签名判定「同一误解再次出现」：
 * - wrong_option：选择题落进了登记的错误选项 id；
 * - answer_pattern：规范化后的答案与登记的错误答案形状吻合（数值/表达式）；
 * - same_constraint：同一概念下、作答违反了同一批约束（弱签名兜底）。
 * 答对的观测永远不确认。
 */
export function confirmByRule(input = {}) {
  const candidate = normalizeItem(object(input.candidate))
  const observation = normalizeObservation(input.observation)
  if (!candidate) return { confirmed: false, matchedRule: '', reason: '候选记录无效' }
  if (observation.correct) return { confirmed: false, matchedRule: '', reason: '本次作答正确，不构成误解复现' }
  if (candidate.conceptId && observation.conceptId && candidate.conceptId !== observation.conceptId) {
    return { confirmed: false, matchedRule: '', reason: '观测属于另一个概念，签名不比对' }
  }
  if (candidate.signature.kind === 'option' && observation.optionId && candidate.signature.optionIds.includes(observation.optionId)) {
    return { confirmed: true, matchedRule: 'wrong_option', reason: `错选项 ${observation.optionId} 与登记签名一致` }
  }
  if (candidate.signature.kind === 'answer' && observation.answer && candidate.signature.answer === observation.answer) {
    return { confirmed: true, matchedRule: 'answer_pattern', reason: '规范化答案与登记的错误答案形状一致' }
  }
  const shared = candidate.constraints.filter((c) => array(object(input.observation).constraints).map((x) => text(x, 60).toLowerCase()).includes(c))
  if (shared.length) return { confirmed: true, matchedRule: 'same_constraint', reason: `共同违反约束：${shared.join('、')}` }
  if (candidate.signature.kind === 'none' && !candidate.constraints.length && observation.conceptId === candidate.conceptId) {
    return { confirmed: false, matchedRule: '', reason: '候选没有可判定的错误签名，只能等独立第二次观测' }
  }
  return { confirmed: false, matchedRule: '', reason: '错误签名与候选不匹配' }
}

// ---------- 提议 ----------
/**
 * 提议一条误解。model / rule 来源一律进 candidate（模型输出可能是幻觉，
 * 必须由规则命中或第二次独立观测来确认）；teacher 来源直接 active——
 * 教师是人在环的独立验证者，亲眼看到学生怎么错的，一次确认就是合格证据，
 * 再要求「第二次观测」反而是对人力反馈的浪费。
 */
export function proposeCandidate(state, input = {}, nowArg = null) {
  input = object(input)
  const doc = normalizeMisconceptions(state)
  const now = nowArg instanceof Date ? nowArg : new Date(iso(input.now) || Date.now())
  const conceptId = text(input.conceptId, L.conceptId)
  const label = text(input.label, L.label)
  if (!conceptId && !label) return { state: doc, changed: false, reason: '缺少 conceptId 与 label，无法提议', item: null }
  const source = SOURCES.has(input.source) ? input.source : 'model'
  const signature = normalizeSignature(input.signature)
  const id = text(input.id, L.id) || `mc_${hash([conceptId, label, signature.kind, signature.optionIds.join(','), signature.answer])}`
  const existing = doc.items.find((item) => item.id === id)
  const fresh = observationsOf(input.evidence)
  if (existing) {
    // 同一误解再提议：合并观测与约束，不新增条目，也不越过状态机。
    const merged = [...existing.observations, ...fresh.filter((o) => !existing.observations.some((e) => e.requestId && e.requestId === o.requestId))].slice(-L.observations)
    const items = doc.items.map((item) => item.id === id ? {
      ...item,
      observations: merged,
      hits: item.hits + fresh.filter((o) => !o.correct).length,
      constraints: [...new Set([...item.constraints, ...array(input.constraints).map((c) => text(c, 60).toLowerCase()).filter(Boolean)])].slice(0, L.constraints),
      lastSeenAt: merged.at(-1)?.at || item.lastSeenAt,
    } : item)
    return { state: { ...doc, items, updatedAt: iso(now) }, changed: false, reason: '重复提议，已合并观测', item: items.find((item) => item.id === id) }
  }
  const status = source === 'teacher' ? 'active' : 'candidate'
  const created = iso(now)
  const item = {
    id, conceptId, label: label || id, status, source,
    constraints: [...new Set(array(input.constraints).map((c) => text(c, 60).toLowerCase().replace(/[^a-z0-9_\u4e00-\u9fff-]/g, '')).filter(Boolean))].slice(0, L.constraints),
    signature,
    observations: fresh,
    hits: fresh.filter((o) => !o.correct).length,
    createdAt: created,
    activatedAt: status === 'active' ? created : '',
    lastSeenAt: fresh.at(-1)?.at || created,
    resolvedAt: '',
    reopenCount: 0,
    resolution: null,
    history: status === 'active' ? [{ from: 'candidate', to: 'active', at: created, reason: 'teacher 来源：人在环直接确认' }] : [],
  }
  return { state: { ...doc, items: [...doc.items, item].slice(-L.items), updatedAt: created }, changed: true, reason: '', item }
}

// ---------- 晋级 ----------
const isIndependent = (a, b, minGapMs) => {
  if (!a || !b) return false
  if (!a.requestId || !b.requestId || a.requestId === b.requestId) return false
  if (!a.quizId || !b.quizId || a.quizId === b.quizId) return false
  const t1 = Date.parse(a.at)
  const t2 = Date.parse(b.at)
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return false
  return Math.abs(t2 - t1) >= minGapMs
}

/**
 * candidate → active。条件（缺一不晋）：
 * 1. 必须存在先前的第一次观测（提议时的 evidence 也算）；
 * 2. 新观测必须是第二次：requestId 不同；
 * 3. 晋级理由 = 错误签名被规则命中（confirmByRule）**或** 独立第二次观测
 *    （不同题目 quizId、不同 requestId、间隔 ≥ INDEPENDENT_MIN_GAP_MS 的同概念错误作答）。
 */
export function promote(state, input = {}) {
  input = object(input)
  const doc = normalizeMisconceptions(state)
  const now = input.now instanceof Date ? input.now : new Date(iso(input.now) || Date.now())
  const ref = text(input.candidateId ?? input.misconceptionId, L.id)
  const observation = normalizeObservation(input.observation)
  const index = doc.items.findIndex((item) => item.id === ref || (item.conceptId && item.conceptId === ref))
  if (index < 0) return { state: doc, promoted: false, reason: '候选不存在', item: null }
  const candidate = doc.items[index]
  if (candidate.status !== 'candidate') return { state: doc, promoted: false, reason: `当前状态是 ${candidate.status}，无需晋级`, item: candidate }
  if (observation.correct) return { state: doc, promoted: false, reason: '本次作答正确，记录但不晋级', item: candidate }
  if (candidate.observations.some((o) => o.requestId && o.requestId === observation.requestId)) {
    return { state: doc, promoted: false, reason: '重复观测（requestId 相同），幂等忽略', item: candidate }
  }
  const prior = candidate.observations.filter((o) => !o.requestId || o.requestId !== observation.requestId)
  if (!prior.length) {
    const items = [...doc.items]
    items[index] = { ...candidate, observations: [...candidate.observations, observation].slice(-L.observations), hits: candidate.hits + 1, lastSeenAt: observation.at || iso(now) }
    return { state: { ...doc, items, updatedAt: iso(now) }, promoted: false, reason: '第一次观测，只记录不晋级', item: items[index] }
  }
  const confirmation = confirmByRule({ candidate, observation })
  const independent = isIndependent(observation, prior.at(-1), input.minGapMs ?? INDEPENDENT_MIN_GAP_MS) && (observation.conceptId === candidate.conceptId || !observation.conceptId)
  const items = [...doc.items]
  const observations = [...items[index].observations, observation].slice(-L.observations)
  if (!confirmation.confirmed && !independent) {
    items[index] = { ...items[index], observations, hits: items[index].hits + 1, lastSeenAt: observation.at || items[index].lastSeenAt }
    return { state: { ...doc, items, updatedAt: iso(now) }, promoted: false, reason: '签名未命中且不满足独立第二次观测条件（需不同题目、不同 requestId、间隔足够）', item: items[index] }
  }
  const at = iso(now)
  items[index] = {
    ...items[index],
    status: 'active',
    activatedAt: at,
    observations,
    hits: items[index].hits + 1,
    lastSeenAt: observation.at || at,
    history: [...items[index].history, { from: 'candidate', to: 'active', at, reason: confirmation.confirmed ? `规则命中：${confirmation.matchedRule}（${confirmation.reason}）` : '独立第二次观测确认' }].slice(-L.history),
  }
  return { state: { ...doc, items, updatedAt: at }, promoted: true, reason: confirmation.confirmed ? confirmation.matchedRule : 'independent_observation', item: items[index] }
}

// ---------- 消解 ----------
/**
 * active → resolved。对齐四账本：必须同时有「迁移题答对」和「延迟重测答对」两类证据，
 * 且延迟证据晚于迁移证据 ≥ RESOLVE_DELAY_MIN_MS、两者不是同一次提交。
 * 只有即时题答对，永远解不掉一条误解——那是背题，不是误解消失。
 */
export function resolve(state, input = {}) {
  input = object(input)
  const doc = normalizeMisconceptions(state)
  const now = input.now instanceof Date ? input.now : new Date(iso(input.now) || Date.now())
  const ref = text(input.misconceptionId ?? input.candidateId, L.id)
  const item = doc.items.find((entry) => entry.id === ref || (entry.conceptId && entry.conceptId === ref))
  if (!item) return { state: doc, resolved: false, reason: '误解记录不存在', item: null }
  if (item.status !== 'active') return { state: doc, resolved: false, reason: `当前状态是 ${item.status}，只有 active 可以消解`, item }
  const evidence = object(input.evidence)
  const transfer = normalizeObservation(evidence.transfer ?? evidence.transferItem)
  const delayed = normalizeObservation(evidence.delayed ?? evidence.delayedItem)
  if (transfer.correct !== true || delayed.correct !== true) {
    return { state: doc, resolved: false, reason: '缺少迁移题或延迟重测答对的证据，缺一不给 resolved', item }
  }
  const t1 = Date.parse(transfer.at)
  const t2 = Date.parse(delayed.at)
  if (!Number.isFinite(t1) || !Number.isFinite(t2) || t2 - t1 < RESOLVE_DELAY_MIN_MS) {
    return { state: doc, resolved: false, reason: `延迟重测必须晚于迁移题 ${Math.round(RESOLVE_DELAY_MIN_MS / 3_600_000)} 小时以上，否则只是二次背题`, item }
  }
  if (delayed.quizId && delayed.quizId === transfer.quizId) {
    return { state: doc, resolved: false, reason: '延迟重测与迁移题是同一道题，不构成迁移证据', item }
  }
  if (!transfer.requestId || !delayed.requestId || transfer.requestId === delayed.requestId) {
    return { state: doc, resolved: false, reason: '两类证据必须来自不同提交（requestId 缺失或相同）', item }
  }
  const at = iso(now)
  const result = withItem(doc, item.id, (entry) => ({
    ...entry,
    status: 'resolved',
    resolvedAt: at,
    resolution: { transferAt: transfer.at, delayedAt: delayed.at, transferRequestId: transfer.requestId, delayedRequestId: delayed.requestId },
    history: [...entry.history, { from: 'active', to: 'resolved', at, reason: '迁移题 + 延迟重测双证据齐备' }].slice(-L.history),
  }), now)
  return { ...result, resolved: result.changed }
}

// ---------- 重开 ----------
/**
 * resolved → active。误解消解后再犯同一个错误签名（或同概念错误作答，弱签名兜底），
 * 重新激活而不是删除：observations / history 全部保留，reopenCount 记数，
 * 上一轮的 resolution 归档进 history 供审计。
 */
export function reopen(state, input = {}) {
  input = object(input)
  const doc = normalizeMisconceptions(state)
  const now = input.now instanceof Date ? input.now : new Date(iso(input.now) || Date.now())
  const ref = text(input.misconceptionId ?? input.candidateId, L.id)
  const item = doc.items.find((entry) => entry.id === ref || (entry.conceptId && entry.conceptId === ref))
  if (!item) return { state: doc, reopened: false, reason: '误解记录不存在', item: null }
  if (item.status !== 'resolved') return { state: doc, reopened: false, reason: `当前状态是 ${item.status}，只有 resolved 可以重开`, item }
  const observation = normalizeObservation(input.observation)
  if (observation.correct) return { state: doc, reopened: false, reason: '本次作答正确，无需重开', item }
  if (observation.requestId && item.observations.some((o) => o.requestId === observation.requestId)) {
    return { state: doc, reopened: false, reason: '重复观测（requestId 相同），幂等忽略', item }
  }
  const confirmation = confirmByRule({ candidate: item, observation })
  const sameConcept = !observation.conceptId || observation.conceptId === item.conceptId
  if (!sameConcept) return { state: doc, reopened: false, reason: '观测属于另一个概念', item }
  if (!confirmation.confirmed && item.signature.kind !== 'none') {
    return { state: doc, reopened: false, reason: '错误签名与已消解的误解不一致，另立新候选更稳妥', item }
  }
  const at = iso(now)
  const result = withItem(doc, item.id, (entry) => ({
    ...entry,
    status: 'active',
    activatedAt: at,
    resolvedAt: '',
    resolution: null,
    reopenCount: entry.reopenCount + 1,
    observations: [...entry.observations, observation].slice(-L.observations),
    hits: entry.hits + 1,
    lastSeenAt: observation.at || at,
    history: [
      ...entry.history,
      { from: 'resolved', to: 'active', at, reason: `复现（${confirmation.matchedRule || 'same_concept_error'}），保留 ${entry.observations.length} 条历史观测与上轮消解记录 ${entry.resolution?.resolvedAt || entry.resolvedAt || ''}` },
    ].slice(-L.history),
  }), now)
  return { ...result, reopened: result.changed }
}

// ---------- 约束式反馈 ----------
/**
 * 给定本次作答（错误答案），现算当前 **active** 误解被违反的约束集合。
 * candidate 不参与——没被确认的幻觉不该驱动反馈。
 * 返回按 misconceptionId + 约束排序、去重、有上限的数组。
 */
export function violationsFor(state, input = {}) {
  input = object(input)
  const doc = normalizeMisconceptions(state)
  const conceptId = text(input.conceptId, L.conceptId)
  const answers = (Array.isArray(input.answers) ? input.answers : input.answers ? [input.answers] : [])
    .slice(0, L.answers)
    .map((a) => (typeof a === 'string' || typeof a === 'number' ? { answer: a, correct: false } : object(a)))
    .map(normalizeObservation)
  const violations = []
  for (const item of doc.items) {
    if (item.status !== 'active') continue
    if (conceptId && item.conceptId && item.conceptId !== conceptId) continue
    for (const answer of answers) {
      if (answer.correct) continue
      const confirmation = confirmByRule({ candidate: item, observation: answer })
      if (!confirmation.confirmed) continue
      const constraints = item.constraints.length ? item.constraints : ['unclassified']
      for (const constraint of constraints) {
        violations.push({
          misconceptionId: item.id,
          conceptId: item.conceptId,
          constraint,
          label: item.label,
          matchedRule: confirmation.matchedRule,
          viaRequestId: answer.requestId,
        })
      }
    }
  }
  const unique = new Map()
  for (const v of violations.sort((a, b) => cmpStr(a.misconceptionId, b.misconceptionId) || cmpStr(a.constraint, b.constraint))) {
    const key = `${v.misconceptionId}::${v.constraint}`
    if (!unique.has(key)) unique.set(key, v)
  }
  return [...unique.values()].slice(0, L.violations)
}

// ---------- 补救映射表（可审计，不写死整节课结构） ----------
export const CONSTRAINT_IDS = [
  'sign_direction', 'boundary_ignored', 'unit_mismatch', 'inverse_relation',
  'definition_narrow', 'procedure_order', 'arithmetic_slip', 'overgeneralization',
  'prerequisite_gap', 'condition_missing', 'graph_reading', 'unclassified',
]
export const REMEDY_TABLE = {
  sign_direction: { remedy: 'concrete_example', instruction: '先代入一个具体对象（如 x=-2）把符号走一遍，再看一般式', why: '符号方向错源于抽象式子脱离具体数，具体对象能立刻暴露矛盾' },
  boundary_ignored: { remedy: 'counterexample', instruction: '给一个踩到边界（0、1、端点、开区间）的反例，让学生自己指出错在哪', why: '边界忽略靠反例打破，讲一百遍定义不如一个反例' },
  unit_mismatch: { remedy: 'dimension_check', instruction: '要求先把量纲写在等式两侧，再做代入计算', why: '单位错是量纲失明，先把量纲显式化即可自纠' },
  inverse_relation: { remedy: 'table_contrast', instruction: '列一张「一个量增大→另一个量怎么变」的对照表，让学生填', why: '正反比例混淆需要并排数据打破直觉定势' },
  definition_narrow: { remedy: 'edge_membership', instruction: '给三个「边缘但属于定义」的例子和两个「像但不属于」的例子做分类', why: '定义窄化靠外延成员的归类练习撑开' },
  procedure_order: { remedy: 'numbered_steps_diff', instruction: '把学生的步骤与标准步骤编号并排，定位第一个分叉点', why: '顺序错的关键是找到第一个分叉，不是整段重做' },
  arithmetic_slip: { remedy: 'recompute_slow', instruction: '只重算出错的那一步，禁止重做整题', why: '滑误重做整题会强化流程焦虑，单步重算性价比最高' },
  overgeneralization: { remedy: 'counterexample', instruction: '给一个结论失效的反例，让学生说出适用条件', why: '过度泛化的解药是划出适用范围' },
  prerequisite_gap: { remedy: 'backfill_prerequisite', instruction: '先回到前置概念的最小示例补课，再重做本题', why: '缺口在下层时，在上层反复讲本题无效' },
  condition_missing: { remedy: 'checklist_gate', instruction: '让学生对照前提清单（连续、可导、非零……）逐条打勾后再作答', why: '漏前提用显式清单拦截比口头提醒可靠' },
  graph_reading: { remedy: 'redraw_by_hand', instruction: '让学生徒手重画这张图并标注关键点，再对照原图', why: '读图错源于跳步，重画强制逐点核对' },
  unclassified: { remedy: 'reexplain_teachback', instruction: '让学生把这题的解法讲一遍（teach-back），由讲述定位卡点', why: '签名不足时用讲述暴露真实思路' },
}
const FALLBACK_REMEDY = { remedy: 'reexplain_teachback', instruction: '让学生复述解题思路，由讲述定位卡点', why: '未登记的约束走保守兜底，不猜测病因' }

/** 由违规集合确定性映射到补救动作建议。同一违规集合 → 同一输出，逐条可回溯到映射表。 */
export function remedyFor(violations, input = {}) {
  input = object(input)
  const rows = (Array.isArray(violations) ? violations : violations ? [violations] : []).slice(0, L.violations)
  const concept = object(input.concept)
  const conceptId = text(concept.id ?? concept.conceptId, L.conceptId)
  const conceptName = text(concept.name ?? concept.topic, 80)
  const seen = new Set()
  const actions = []
  for (const row of rows) {
    const constraint = text(object(row).constraint ?? (typeof row === 'string' ? row : ''), 60).toLowerCase()
    if (!constraint || seen.has(constraint)) continue
    seen.add(constraint)
    const entry = REMEDY_TABLE[constraint] || FALLBACK_REMEDY
    actions.push({
      constraint,
      ...entry,
      instruction: text(conceptName ? `${entry.instruction}（针对「${conceptName}」）` : entry.instruction, 500),
      fromTable: Boolean(REMEDY_TABLE[constraint]),
      misconceptionIds: rows.filter((r) => text(object(r).constraint ?? (typeof r === 'string' ? r : ''), 60).toLowerCase() === constraint).map((r) => text(object(r).misconceptionId, L.id)).filter(Boolean).sort(),
    })
  }
  actions.sort((a, b) => cmpStr(a.constraint, b.constraint))
  const list = actions.slice(0, L.actions)
  return {
    conceptId,
    actions: list,
    feedback: list.length
      ? text(`你这次卡在：${list.map((a) => a.constraint).join('、')}。${list[0].instruction}`, 1000)
      : text('没有检测到已知约束违规，先做一次即时验证题。', 1000),
  }
}

// ---------- 巡检摘要 ----------
/** 给站长巡检 / 面板用的统计：状态计数、最频繁 3 条、平均晋级耗时。 */
export function misconceptionDigest(state, now = new Date()) {
  const doc = normalizeMisconceptions(state)
  const byStatus = { candidate: 0, active: 0, resolved: 0 }
  for (const item of doc.items) byStatus[item.status] = (byStatus[item.status] || 0) + 1
  const top = [...doc.items]
    .sort((a, b) => b.hits - a.hits || cmpStr(b.lastSeenAt, a.lastSeenAt) || cmpStr(a.id, b.id))
    .slice(0, 3)
    .map((item) => ({ id: item.id, conceptId: item.conceptId, label: item.label, status: item.status, hits: item.hits }))
  const durations = doc.items
    .filter((item) => item.createdAt && item.activatedAt)
    .map((item) => Date.parse(item.activatedAt) - Date.parse(item.createdAt))
    .filter((ms) => Number.isFinite(ms) && ms >= 0)
  return {
    at: iso(now),
    total: doc.items.length,
    byStatus,
    top,
    avgPromoteHours: durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) / 3_600_000 * 100) / 100 : null,
    reopened: doc.items.filter((item) => item.reopenCount > 0).length,
  }
}
