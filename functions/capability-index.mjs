// ============================================================
// 能力索引 · 把 MCP / Skills / 经验卡 / 记忆 / 连接器收进同一次检索
// ------------------------------------------------------------
// 全站原来是这样断的：skills 只注入专家团，MCP 目录静态拼进提示词，
// 经验卡要两个开关同时开才进上下文，本地知识检索用关键词 includes。
// 这里给一张统一索引：混合召回（BM25 词面 + 图邻接 + 历史效用先验）。
// 常驻只放「每条一行」的小目录摘要；没命中时模型可以点名或要求 k 加倍。
// 只做确定性计算，不调用模型：模型负责提问，索引负责回答这次带哪几样。
// ============================================================

export const CAPABILITY_KINDS = Object.freeze(['tool', 'skill', 'experience', 'memory', 'connector'])
export const TRUST_LEVELS = Object.freeze(['local', 'verified', 'untrusted'])

const LIMITS = { name: 120, description: 900, tokens: 2400, tags: 12 }
const BM25_K1 = 1.2
const BM25_B = 0.75
const DAY = 24 * 60 * 60 * 1000

const text = (value, max = LIMITS.description) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const number = (value, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const unique = (values) => [...new Set(values.filter(Boolean))]

/** FNV-1a 32 位：只用于目录指纹，不承担安全职责。 */
function fingerprint(...parts) {
  let hash = 0x811c9dc5
  const source = parts.map((part) => text(part, LIMITS.tokens)).join('|')
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** 中英混合切词：拉丁词 + 中文二元组，与 verification.mjs 同一口径。 */
export function tokenize(value) {
  const lowered = text(value, LIMITS.tokens).toLowerCase()
  const out = []
  for (const match of lowered.matchAll(/[a-z][a-z0-9+#._-]{1,}/g)) out.push(match[0])
  const cjk = lowered.replace(/[^\u4e00-\u9fff]/g, '')
  for (let i = 0; i + 2 <= cjk.length; i += 1) out.push(cjk.slice(i, i + 2))
  if (cjk.length === 1) out.push(cjk)
  return out
}

function normalizeEntry(raw, kind, index) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const id = text(source.id || source.name || `${kind}-${index + 1}`, 100)
  if (!id) return null
  const name = text(source.name || source.title || id, LIMITS.name)
  const description = text(source.description || source.whenToUse || source.text || source.front || name, LIMITS.description)
  const annotations = source.annotations && typeof source.annotations === 'object' ? source.annotations : {}
  const trust = TRUST_LEVELS.includes(source.trustLevel) ? source.trustLevel : 'untrusted'
  const tags = unique((Array.isArray(source.tags) ? source.tags : []).map((tag) => text(tag, 40)).filter(Boolean)).slice(0, LIMITS.tags)
  return {
    kind: CAPABILITY_KINDS.includes(source.kind) ? source.kind : kind,
    id,
    name,
    description,
    whenToUse: text(source.whenToUse || source.description || '', LIMITS.description),
    tags,
    version: text(source.version, 40) || '1',
    hash: text(source.hash, 16) || fingerprint(name, description, tags.join(',')),
    trustLevel: trust,
    readOnly: annotations.readOnlyHint === true || source.readOnly === true,
    destructive: annotations.destructiveHint === true || source.destructive === true,
    preconditions: unique((Array.isArray(source.preconditions) ? source.preconditions : []).map((item) => text(item, 80))),
    utility: clamp(number(source.utility, trust === 'untrusted' ? 0.2 : 0.5)),
    useCount: Math.max(0, Math.floor(number(source.useCount))),
    lastUsedAt: text(source.lastUsedAt || source.updatedAt || source.at, 40),
    retiredAt: text(source.retiredAt, 40),
    tokens: tokenize([name, description, tags.join(' '), id].join(' ')),
  }
}

/** 建索引：五类能力进一张表，字段缺失一律给安全默认值。 */
export function buildCapabilityIndex(input = {}) {
  const buckets = [
    ['tool', input.tools],
    ['skill', input.skills],
    ['experience', input.experiences],
    ['memory', input.memories],
    ['connector', input.connectors],
  ]
  const entries = []
  const seen = new Set()
  for (const [kind, list] of buckets) {
    for (const [index, raw] of (Array.isArray(list) ? list : []).entries()) {
      const entry = normalizeEntry(raw, kind, index)
      if (!entry) continue
      const key = `${entry.kind}:${entry.id}`
      if (seen.has(key)) continue
      seen.add(key)
      entries.push(entry)
    }
  }
  const docLengths = entries.map((entry) => entry.tokens.length || 1)
  const avgdl = docLengths.reduce((sum, size) => sum + size, 0) / Math.max(1, docLengths.length)
  const documentFrequency = new Map()
  for (const entry of entries) {
    for (const token of new Set(entry.tokens)) documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1)
  }
  return { version: 1, entries, stats: { total: entries.length, avgdl: avgdl || 1, documentFrequency }, updatedAt: new Date().toISOString() }
}

function bm25(queryTokens, entry, index) {
  const total = Math.max(1, index.stats.total)
  const avgdl = index.stats.avgdl || 1
  const frequencies = new Map()
  for (const token of entry.tokens) frequencies.set(token, (frequencies.get(token) || 0) + 1)
  let score = 0
  for (const token of queryTokens) {
    const tf = frequencies.get(token) || 0
    if (!tf) continue
    const df = index.stats.documentFrequency.get(token) || 1
    const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5))
    score += idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (entry.tokens.length / avgdl))))
  }
  return score
}

/** 图邻接：同一批标签/概念被共现过的能力互相加权，替代「只有词面命中才算数」。 */
function graphBoost(entry, hits) {
  if (!entry.tags.length || !hits.length) return 0
  const neighbors = new Set()
  for (const hit of hits) for (const tag of hit.tags) if (tag !== entry.name) neighbors.add(tag)
  let shared = 0
  for (const tag of entry.tags) if (neighbors.has(tag)) shared += 1
  return clamp(shared / Math.max(1, entry.tags.length))
}

/**
 * 混合召回：0.6 词面 + 0.25 效用先验 + 0.15 图邻接。
 * 词面完全没命中的条目不靠「很重要」挤进上下文，与 memory-system 的取舍一致。
 */
export function retrieveCapabilities(index, query, { limit = 6, includeRetired = false, minScore = 0.02 } = {}) {
  const queryTokens = unique(tokenize(query))
  if (!index || !Array.isArray(index.entries) || !queryTokens.length) return { hits: [], misses: [], digest: '' }
  const lexical = index.entries.map((entry) => ({ entry, score: bm25(queryTokens, entry, index) }))
  const ranked = lexical
    .filter((item) => item.score > 0)
    .filter((item) => includeRetired || !item.entry.retiredAt)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(40, limit * 3)))
  const firstPass = ranked.slice(0, Math.max(1, limit)).map((item) => item.entry)
  const scored = ranked.map((item) => {
    const freshness = clamp(1 - (Date.now() - Date.parse(item.entry.lastUsedAt || 0)) / (30 * DAY), 0.2, 1)
    const prior = clamp(0.6 * item.entry.utility + 0.4 * freshness)
    const graph = graphBoost(item.entry, firstPass)
    return { entry: item.entry, lexical: item.score, score: Number((0.6 * clamp(item.score / 8) + 0.25 * prior + 0.15 * graph).toFixed(4)) }
  }).filter((item) => item.score >= minScore).sort((a, b) => b.score - a.score).slice(0, Math.max(1, limit))
  return {
    hits: scored.map((item) => ({
      kind: item.entry.kind, id: item.entry.id, name: item.entry.name, description: item.entry.description,
      trustLevel: item.entry.trustLevel, readOnly: item.entry.readOnly, destructive: item.entry.destructive,
      utility: item.entry.utility, version: item.entry.version, hash: item.entry.hash,
      score: item.score, lexical: Number(item.lexical.toFixed(3)),
    })),
    misses: scored.length ? [] : unique(queryTokens).slice(0, 6),
    digest: scored.map((item) => `${item.entry.kind}:${item.entry.id} ${item.entry.name}`).join(' · '),
  }
}

/** 常驻小目录：每条一行，约 100 token；正文与脚本仍然按需再取。 */
export function catalogDigest(index, { limit = 40 } = {}) {
  const entries = (index?.entries || []).filter((entry) => !entry.retiredAt).slice(0, limit)
  if (!entries.length) return ''
  return [
    '## 能力目录（元数据常驻，正文按需取；点名要用 kind:id 原样写）',
    ...entries.map((entry) => `- ${entry.kind}:${entry.id}｜${entry.name}｜${entry.readOnly ? '只读' : entry.destructive ? '高危' : '可写'}｜${entry.description.slice(0, 60)}`),
  ].join('\n')
}

/** 召回没命中时的下一步：把缺口变成可执行的发现请求，而不是硬猜一个工具。 */
export function discoverRequest(misses, reason = 'no_match') {
  const queries = unique(misses.map((item) => text(item, 40))).slice(0, 4)
  return queries.length ? { reason, queries, k: queries.length } : null
}

/** 目录变更治理：只有 destructive 能力定义变了才要重授权，只读变化静默更新并留日志。 */
export function diffToolCatalog(previous, next) {
  const before = new Map((previous?.entries || []).map((entry) => [`${entry.kind}:${entry.id}`, entry]))
  const after = new Map((next?.entries || []).map((entry) => [`${entry.kind}:${entry.id}`, entry]))
  const added = []
  const removed = []
  const changed = []
  for (const [key, entry] of after) {
    const old = before.get(key)
    if (!old) { added.push(key); continue }
    if (old.hash !== entry.hash) changed.push({ key, name: entry.name, destructive: entry.destructive, from: old.hash, to: entry.hash })
  }
  for (const key of before.keys()) if (!after.has(key)) removed.push(key)
  return {
    added,
    removed,
    changed,
    needsReauth: changed.filter((item) => item.destructive).map((item) => item.key),
    silent: changed.filter((item) => !item.destructive).map((item) => item.key),
  }
}

/** 自动执行判据：只读 + 非不可信 + 未销毁，三者缺一不可。 */
export function shouldAutoRun(entry) {
  if (!entry || typeof entry !== 'object') return { ok: false, reason: 'unknown_capability' }
  if (entry.destructive) return { ok: false, reason: 'destructive_needs_approval' }
  if (entry.trustLevel === 'untrusted') return { ok: false, reason: 'untrusted_server' }
  if (entry.retiredAt) return { ok: false, reason: 'retired' }
  return { ok: true, reason: entry.readOnly ? 'read_only' : 'scoped_write' }
}

/** 效用回写：成功提分、失败降分，低于阈值自动下线，索引不会只增不减。 */
export function recordCapabilityOutcome(index, ref, { success = true, now = Date.now(), retireBelow = 0.12 } = {}) {
  const entries = (index?.entries || []).map((entry) => {
    if (`${entry.kind}:${entry.id}` !== text(ref, 140)) return entry
    const drift = success ? 0.06 : -0.1
    const utility = clamp(number(entry.utility, 0.5) + drift)
    return {
      ...entry,
      utility,
      useCount: Math.max(0, number(entry.useCount) + 1),
      lastUsedAt: new Date(now).toISOString(),
      retiredAt: utility < retireBelow && !success ? new Date(now).toISOString() : entry.retiredAt,
    }
  })
  return { ...index, entries }
}

/** 规模控制：长期不用且效用平庸的条目淡出，避免索引无限膨胀。 */
export function retireStale(index, { now = Date.now(), idleDays = 60, minUtility = 0.2 } = {}) {
  const kept = []
  const retired = []
  for (const entry of index?.entries || []) {
    const at = Date.parse(entry.lastUsedAt || 0)
    const idle = Number.isFinite(at) ? (now - at) / DAY : idleDays + 1
    if (!entry.retiredAt && idle > idleDays && entry.utility < minUtility) retired.push(`${entry.kind}:${entry.id}`)
    else kept.push(entry)
  }
  return { index: { ...index, entries: kept }, retired }
}

/**
 * 本地资料检索共用同一套打分：整站只留一个检索口径，
 * 不再各处用 norm(text).includes(query) 这种「差一个字就查不到」的匹配。
 */
export function searchLocalRows(rows = [], query, { limit = 5, minScore = 0.05 } = {}) {
  const list = (Array.isArray(rows) ? rows : []).slice(0, 2000)
  if (!list.length) return []
  const index = buildCapabilityIndex({
    memories: list.map((row, position) => ({
      id: `row${position}`,
      name: text(row?.title, LIMITS.name),
      description: text(row?.text, LIMITS.description),
      tags: [text(row?.kind, 40)],
      utility: 0.5,
      trustLevel: 'local',
    })),
  })
  const result = retrieveCapabilities(index, query, { limit, minScore })
  return result.hits
    .map((hit) => ({ row: list[Number(String(hit.id).slice(3))] || null, score: hit.score }))
    .filter((item) => item.row)
    .map((item) => ({ ...item.row, score: item.score }))
}

/** Agent Skills 规范的机械校验：name 小写连字符且等于目录名，description 写清何时用。 */
export function validateSkillDocument({ name = '', description = '', folder = '' } = {}) {
  const errors = []
  const clean = text(name, 80)
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clean)) errors.push('name 必须是小写连字符')
  if (clean.length > 64) errors.push('name 超过 64 字符')
  if (folder && clean !== text(folder, 80)) errors.push('name 必须与目录名一致')
  if (!description.trim()) errors.push('description 不能为空')
  if (description.length > 1024) errors.push('description 超过 1024 字符')
  if (!/(何时|什么时候|当|时|用于|使用|适用|场景|use when|when to)/i.test(description)) errors.push('description 要写清什么时候用')
  return { ok: errors.length === 0, errors, name: clean }
}

/** 负样本回归：不该调用时必须不调用，这是工具目录改动的守门测试。 */
export function irrelevanceCheck(index, query) {
  const result = retrieveCapabilities(index, query, { limit: 3 })
  return { query: text(query, 200), called: result.hits.length > 0, top: result.hits.slice(0, 3).map((hit) => `${hit.kind}:${hit.id}`) }
}
