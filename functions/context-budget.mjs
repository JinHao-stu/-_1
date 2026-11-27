/**
 * COISLE v6 · 上下文预算
 * ------------------------------------------------------------
 * 目标：把「该带什么进上下文」从口头纪律变成可审计的配额。
 * 规则：
 *  - 系统提示按优先级分段；低优先级的先丢，mustKeep 永不丢。
 *  - 历史只保留最近若干轮；至少保留 minTurns 轮。
 *  - 返回 manifest（used/dropped/truncated/tokens），随请求带给界面。
 *  - 只做截断/丢弃，不重排，保证 prompt 前缀稳定。
 */

export const DEFAULT_CONTEXT_BUDGET = Object.freeze({
  systemTokens: 12000,
  historyTokens: 12000,
  totalTokens: 24000,
  minTurns: 2,
})

// v2：manifest 可以挂载 context-engine 的检索说明（items / why / coverage）。
// 旧字段保持不变，旧调用方无需改动。
export const CONTEXT_MANIFEST_VERSION = 2

const CJK = /[㐀-鿿　-〿＀-￯]/

export function estimateTokensText(value) {
  const text = String(value ?? '')
  if (!text) return 0
  let cjk = 0
  let rest = ''
  for (const char of text) {
    if (CJK.test(char)) cjk += 1
    else rest += char
  }
  const latin = Math.ceil(rest.replace(/\s+/g, '').length / 4)
  return cjk + latin
}

function truncateToTokens(text, limit) {
  const source = String(text ?? '')
  if (limit <= 0) return ''
  let tokens = 0
  let out = ''
  for (const char of source) {
    const cost = CJK.test(char) ? 1 : 1 / 4
    if (tokens + cost > limit) break
    out += char
    tokens += cost
  }
  return out
}

export { truncateToTokens }

/** 只保留可 JSON 化的检索说明字段，避免把正文/原始对象带进 manifest。 */
function sanitizeContextManifest(context) {
  if (!context || typeof context !== 'object') return null
  const pick = (value) => (value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value)
  return {
    version: Number(context.version) || 1,
    engine: String(context.engine || 'context-engine').slice(0, 40),
    query: context.query && typeof context.query === 'object' ? pick(context.query) : null,
    budget: context.budget && typeof context.budget === 'object' ? pick(context.budget) : null,
    tokens: Number(context.tokens) || 0,
    totalTokens: Number(context.totalTokens ?? context.tokens) || 0,
    items: Array.isArray(context.items) ? pick(context.items.slice(0, 32)) : [],
    counts: context.counts && typeof context.counts === 'object' ? pick(context.counts) : null,
    coverage: context.coverage && typeof context.coverage === 'object' ? pick(context.coverage) : null,
    dropped: Array.isArray(context.dropped) ? pick(context.dropped.slice(0, 16)) : [],
  }
}

/** 把新版上下文 manifest 附加到预算 manifest 上；不覆盖旧字段。 */
export function attachContextManifest(manifest, context) {
  const base = manifest && typeof manifest === 'object' ? { ...manifest } : {}
  const safe = sanitizeContextManifest(context)
  return {
    ...base,
    version: CONTEXT_MANIFEST_VERSION,
    totalTokens: Number(base.totalTokens ?? base.tokens) || 0,
    context: safe,
  }
}

/**
 * @param {{sections:Array<{id:string,text:string,priority?:number,mustKeep?:boolean,maxTokens?:number}>, limitTokens?:number, context?:object}} input
 */
export function assembleSystem({ sections = [], limitTokens = DEFAULT_CONTEXT_BUDGET.systemTokens, context = null } = {}) {
  const normalized = (Array.isArray(sections) ? sections : [])
    .filter((section) => section && section.text)
    .map((section, index) => ({
      id: String(section.id || `s${index + 1}`),
      text: String(section.text),
      priority: Number.isFinite(Number(section.priority)) ? Number(section.priority) : 5,
      mustKeep: section.mustKeep === true,
      maxTokens: Number.isFinite(Number(section.maxTokens)) ? Number(section.maxTokens) : null,
    }))
    .sort((a, b) => a.priority - b.priority)

  let used = 0
  const kept = []
  const dropped = []
  const truncated = []
  for (const section of normalized) {
    let text = section.text
    let tokens = estimateTokensText(text)
    if (section.maxTokens && tokens > section.maxTokens) {
      text = truncateToTokens(text, section.maxTokens)
      tokens = estimateTokensText(text)
      truncated.push(section.id)
    }
    if (!section.mustKeep && used + tokens > limitTokens) {
      dropped.push(section.id)
      continue
    }
    kept.push({ id: section.id, text, tokens })
    used += tokens
  }
  return {
    system: kept.map((section) => section.text).join('\n\n'),
    manifest: attachContextManifest({
      limitTokens,
      tokens: used,
      overflow: used > limitTokens,
      kept: kept.map((section) => ({ id: section.id, tokens: section.tokens })),
      dropped,
      truncated,
    }, context),
  }
}

/** 只保留最近的消息；按整轮（user+assistant）丢弃，至少保留 minTurns 轮。 */
export function trimHistory(messages = [], { limitTokens = DEFAULT_CONTEXT_BUDGET.historyTokens, minTurns = DEFAULT_CONTEXT_BUDGET.minTurns } = {}) {
  const list = (Array.isArray(messages) ? messages : []).filter((message) => message && typeof message === 'object')
  const costs = list.map((message) => estimateTokensText(message.content))
  let total = costs.reduce((sum, cost) => sum + cost, 0)
  let start = 0
  const minMessages = Math.max(1, Number(minTurns) * 2)
  while (start < list.length - minMessages && total > limitTokens) {
    total -= costs[start]
    start += 1
  }
  const kept = list.slice(start)
  return {
    messages: kept,
    manifest: {
      limitTokens,
      tokens: total,
      dropped: start,
      keptMessages: kept.length,
    },
  }
}

export function applyContextBudget({ sections = [], messages = [], limit = DEFAULT_CONTEXT_BUDGET, context = null } = {}) {
  const system = assembleSystem({ sections, limitTokens: limit.systemTokens, context })
  const history = trimHistory(messages, { limitTokens: limit.historyTokens, minTurns: limit.minTurns })
  return {
    system: system.system,
    messages: history.messages,
    manifest: {
      ...system.manifest,
      system: system.manifest,
      history: history.manifest,
      totalTokens: system.manifest.tokens + history.manifest.tokens,
      context: system.manifest.context,
      version: CONTEXT_MANIFEST_VERSION,
    },
  }
}
