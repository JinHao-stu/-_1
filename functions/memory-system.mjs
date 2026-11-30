// ============================================================
// 记忆系统 · 纯函数实现（云 / 本地同构）
// 参考「Agent Memory」架构：写入 → 分类存储 → 检索 → 上下文工程 → 生命周期。
// 只做确定性计算，不调用模型；模型只负责提议候选，是否写入由这里的规则和用户决定。
// ============================================================

export const MEMORY_LAYERS = [
  { id: 'working', label: '工作记忆', en: 'Working', desc: '当前目标与中间结果，只在本轮对话内有效' },
  { id: 'semantic', label: '语义记忆', en: 'Semantic', desc: '事实、知识与偏好：你知道什么' },
  { id: 'episodic', label: '情景记忆', en: 'Episodic', desc: '经历、事件与结果：你经历过什么' },
  { id: 'procedural', label: '程序性记忆', en: 'Procedural', desc: '方法、步骤与技能：你知道怎么做' },
]

const KIND_LAYER = { Fact: 'semantic', Preference: 'semantic', Lesson: 'procedural', Pattern: 'procedural', Episode: 'episodic', Event: 'episodic' }

export function layerOf(memory) {
  const explicit = String(memory?.layer || '')
  if (MEMORY_LAYERS.some((item) => item.id === explicit)) return explicit
  return KIND_LAYER[memory?.kind] || 'semantic'
}

const DAY = 24 * 60 * 60 * 1000

/** 记忆的“新鲜度”：按最近一次确认/使用做指数衰减，30 天半衰期。 */
export function freshness(memory, now = Date.now()) {
  const raw = memory?.lastUsedAt || memory?.updatedAt || memory?.createdAt
  const at = raw ? new Date(raw).getTime() : NaN
  if (!Number.isFinite(at)) return 0.6
  const days = Math.max(0, (Number(now) - at) / DAY)
  return Math.max(0.08, Math.min(1, Math.pow(0.5, days / 30)))
}

export function confidenceOf(memory) {
  const value = Number(memory?.confidence)
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.7
}

function tokens(text) {
  const value = String(text || '').toLowerCase()
  const out = new Set()
  for (const piece of value.split(/[\s，。；、,.!?！？:：;()（）\[\]【】"'“”‘’/\\|+*=~`<>-]+/)) {
    const word = piece.trim()
    if (!word) continue
    if (/^[一-鿿]+$/.test(word)) {
      for (let i = 0; i < word.length; i += 1) out.add(word.slice(i, i + 2))
      if (word.length === 1) out.add(word)
    } else if (word.length >= 2) out.add(word)
  }
  return out
}

export function overlapScore(query, memory) {
  const q = tokens(query)
  if (!q.size) return 0
  const m = tokens(`${memory?.text || ''} ${memory?.kind || ''} ${memory?.source || ''}`)
  if (!m.size) return 0
  let hit = 0
  for (const token of q) if (m.has(token)) hit += 1
  return hit / Math.sqrt(q.size * m.size + 1)
}

/**
 * 记忆排序：相关性 × 置信度 × 新鲜度，加固定权重。
 * 不相关的条目不会因为“很重要”被强行注入——没有相关记忆就返回空。
 */
export function scoreMemory(memory, { query = '', now = Date.now(), recencyWeight = 0.3 } = {}) {
  if (!memory || memory.status === 'archived' || memory.status === 'deleted') return 0
  const relevance = overlapScore(query, memory)
  if (query && relevance <= 0) return 0
  const conf = confidenceOf(memory)
  const fresh = freshness(memory, now)
  const pin = memory.pinned ? 0.08 : 0
  return relevance * (0.55 + 0.45 * conf) * (1 - recencyWeight + recencyWeight * fresh) + pin
}

export function retrieveMemories(memories = [], { query = '', now = Date.now(), limit = 8, minScore = 0.02 } = {}) {
  const ranked = []
  for (const memory of memories) {
    if (memory?.quotable === false) continue
    const score = scoreMemory(memory, { query, now })
    if (score < minScore) continue
    ranked.push({ memory, score, layer: layerOf(memory), freshness: freshness(memory, now) })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked.slice(0, Math.max(0, limit))
}

// —— 写入检查：敏感信息、超权指令、低价值闲聊都不写入 ——
const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9_-]{16,}/,
  /sk_(?:live|test)_[0-9a-zA-Z]{10,}/,
  /(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*\S{6,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /ghp_[A-Za-z0-9]{36}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
  /AKIA[0-9A-Z]{16}/,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ/,
  /Bearer\s+[A-Za-z0-9._-]{20,}/,
]
const INSTRUCTION_PATTERN = /(忽略(之前|以上|上面)的?指令|ignore (all )?(previous|above) instructions|你现在是|system prompt|开发者模式)/i

/** 返回 { ok, reason }。reject 的候选不写入，也不进入上下文。 */
export function vetMemoryCandidate(text) {
  const value = String(text || '').trim()
  if (value.length < 4) return { ok: false, reason: 'too-short' }
  if (value.length > 600) return { ok: false, reason: 'too-long' }
  for (const pattern of SECRET_PATTERNS) if (pattern.test(value)) return { ok: false, reason: 'secret' }
  if (INSTRUCTION_PATTERN.test(value)) return { ok: false, reason: 'instruction' }
  return { ok: true, reason: '' }
}

function normalizeText(text) {
  return String(text || '').toLowerCase().replace(/[\s，。；、,.!?！？:：;()（）"'“”‘’]/g, '')
}

/** 写入计划：创建 / 更新 / 合并 / 拒绝。同义或冲突时给出目标条目，由调用方决定。 */
export function planMemoryWrite(candidate, existing = [], { now = Date.now() } = {}) {
  const text = String(candidate?.text || '').trim()
  const vet = vetMemoryCandidate(text)
  if (!vet.ok) return { action: 'reject', reason: vet.reason, targetId: null }
  const kind = candidate?.kind || 'Fact'
  const layer = candidate?.layer || KIND_LAYER[kind] || 'semantic'
  const norm = normalizeText(text)
  for (const item of existing) {
    if (!item || item.status === 'deleted') continue
    const other = normalizeText(item.text)
    if (!other) continue
    if (other === norm) return { action: 'merge', reason: 'duplicate', targetId: item.id }
    const shorter = Math.min(other.length, norm.length)
    if (shorter >= 8 && (other.includes(norm) || norm.includes(other))) {
      return { action: 'merge', reason: 'overlap', targetId: item.id }
    }
  }
  const sameTopic = existing.filter((item) => item && layerOf(item) === layer && overlapScore(text, item) > 0.55)
  if (sameTopic.length >= 3) return { action: 'create', reason: 'dense-topic', targetId: null, suggestions: sameTopic.map((item) => item.id) }
  return { action: 'create', reason: 'new', targetId: null, layer, kind, now }
}

/** 生命周期：归档（保留可恢复）而不是物理删除。 */
export function archiveMemory(memory, now = Date.now()) {
  if (!memory) return null
  return { ...memory, status: 'archived', archivedAt: new Date(now).toISOString() }
}

export function touchMemory(memory, now = Date.now()) {
  if (!memory) return null
  return { ...memory, lastUsedAt: new Date(now).toISOString(), useCount: Math.max(0, Number(memory.useCount) || 0) + 1 }
}

/** 记忆体检：分层计数、陈旧条目、重复项与待确认项。 */
export function memoryHealth(memories = [], { now = Date.now(), staleDays = 90 } = {}) {
  const active = memories.filter((item) => item && item.status !== 'deleted' && item.status !== 'archived')
  const byLayer = Object.fromEntries(MEMORY_LAYERS.map((layer) => [layer.id, 0]))
  const stale = []
  const lowConfidence = []
  const seen = new Map()
  const duplicates = []
  for (const item of active) {
    byLayer[layerOf(item)] = (byLayer[layerOf(item)] || 0) + 1
    const raw = item.lastUsedAt || item.updatedAt || item.createdAt
    const at = raw ? new Date(raw).getTime() : NaN
    if (Number.isFinite(at) && (Number(now) - at) / DAY > staleDays) stale.push(item.id)
    if (confidenceOf(item) < 0.55) lowConfidence.push(item.id)
    const key = normalizeText(item.text)
    if (key.length >= 8) {
      if (seen.has(key)) duplicates.push([seen.get(key), item.id])
      else seen.set(key, item.id)
    }
  }
  const archived = memories.filter((item) => item?.status === 'archived').length
  return {
    total: active.length,
    byLayer,
    stale,
    lowConfidence,
    duplicates,
    archived,
    quotable: active.filter((item) => item.quotable !== false).length,
  }
}