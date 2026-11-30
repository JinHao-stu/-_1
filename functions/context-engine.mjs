/**
 * COISLE · 上下文 / 记忆引擎（纯模块，云端与本地共用）
 * ============================================================
 * 解决的问题：站点数据变大后，不能把「用户的所有笔记」一次性回灌给模型。
 * 做法对齐 Claude Code / 大厂 RAG 的常见分层：
 *
 *   1. 查询理解（understandQuery）
 *      - 轻量规则抽取意图、实体、关键词，生成带权检索词；可选注入模型给出的词。
 *      - 不调用模型，纯函数、可复现。
 *   2. 混合召回（retrieveContext）
 *      - 词面 BM25 近似：标题 / 标签 / 正文，字段加权；
 *      - 图谱邻居：沿 [[双链]] 走 1–2 跳，按跳数衰减；
 *      - 闪卡 / 经验卡 / 种子笔记；
 *      - 近期活跃：mtime、最近使用记录（usage）、事件账本；
 *      - 去重 + MMR 多样性（同一概念不反复占位）。
 *   3. 预算打包
 *      - 每条片段 ≤ maxItemTokens，总预算 ≤ totalTokens；
 *      - 先高相关、再补概念覆盖；返回可审计的 manifest（选了谁、为什么、多少 token）。
 *   4. 滚动摘要（summarizeThread）
 *      - 最近 K 轮保留原文，更早轮次压成「问题 / 结论 / 未决」一行。
 *   5. 记忆生命周期（extractMemories / mergeMemories / selectMemories）
 *      - 规则抽取 Fact / Lesson / Pattern（带证据、置信度、过期时间）；
 *      - 去重合并、按时间半衰期衰减；
 *      - 检索时只取「相关 + 置信度达标 + 未过期」的记忆；默认只返回候选，不自动写入。
 *
 * 设计约束：
 *  - 纯模块：不访问网络、不读写存储、不依赖 DOM；所有时间由调用方注入。
 *  - 所有 manifest 字段可 JSON 序列化，前端可展示「本轮用了哪些上下文」。
 *  - 大输入有硬上限（索引字符数、候选数、manifest 条目数），避免一次检索拖垮主线程。
 */

import { estimateTokensText, truncateToTokens } from './context-budget.mjs'
import { layerOf, vetMemoryCandidate } from './memory-system.mjs'

export const CONTEXT_ENGINE_VERSION = 1

export const DEFAULT_RETRIEVAL_BUDGET = Object.freeze({
  totalTokens: 6000,
  maxItemTokens: 600,
  maxItems: 12,
  minItemTokens: 40,
  maxGraphHops: 2,
  minQueryScore: 0.75,
  minMemoryConfidence: 0.55,
  perSource: Object.freeze({ note: 8, seed: 2, experience: 3, card: 2, memory: 4 }),
})

export const DEFAULT_MEMORY = Object.freeze({
  halfLifeDays: 60,
  minConfidence: 0.55,
  max: 200,
})

const DAY = 24 * 60 * 60 * 1000
const MAX_INDEX_CHARS = 8000
const MAX_CANDIDATES = 400
const MAX_MANIFEST_ITEMS = 24

// 现象：中文没有空格。这里用「二元/三元/四元组 + 连续短语」近似分词；
// 跨词的噪声 n-gram 会在 BM25 的 idf 里自然降权。
const CJK_RUN_RE = /[㐀-鿿豈-﫿]+/g
const LATIN_RE = /[a-z0-9]+(?:[._+#-][a-z0-9]+)*/g

// 高频虚词 / 疑问词：查询侧直接丢掉，避免「怎么办」把上下文带偏。
const STOP_TERMS = new Set([
  '的', '了', '是', '在', '和', '与', '及', '或', '我', '你', '他', '她', '它', '我们', '你们', '他们',
  '这', '那', '这个', '那个', '这些', '那些', '一个', '一下', '一些', '什么', '怎么', '怎样', '如何',
  '为什么', '哪些', '哪个', '哪里', '可以', '能否', '能不能', '帮我', '请', '麻烦', '告诉', '解释',
  '关于', '对于', '以及', '但是', '而且', '因为', '所以', '如果', '就', '都', '也', '还', '又', '很',
  '非常', '比较', '需要', '应该', '想', '要', '会', '吗', '呢', '吧', '啊', '呀', '一下', '一样',
  '有没有', '是不是', '什么样', '多少', '几个', '请问', '有什么', '怎么办', '怎么办', '该', '能',
])

const STOP_BIGRAMS = new Set([
  '什么', '怎么', '如何', '可以', '能否', '是否', '这个', '那个', '一个', '一下', '我们', '你们',
  '他们', '因为', '所以', '但是', '而且', '如果', '应该', '需要', '帮我', '请帮', '告诉', '解释',
  '关于', '对于', '就是', '不是', '没有', '有没', '哪些', '哪个', '为什', '么办', '么做', '么理',
  '么样', '多少', '几个', '请问', '有什', '么是', '的是', '了的', '以及', '还是', '或者', '并且',
])

const INTENT_RULES = [
  ['research', /(论文|文献|doi|arxiv|综述|元分析|证据|研究设计|预印本|引用|样本量|效应量)/i],
  ['solve', /(解题|求解|证明|推导|算一下|求导|求极限|方程|积分|概率题|作业|这道题)/],
  ['review', /(复习|记忆|闪卡|背诵|遗忘|间隔重复|总结一下|梳理|回顾)/],
  ['create', /(帮我写|生成|做一个|制定|计划|整理成|起草|设计一个)/],
  ['navigate', /(在哪|找到|打开|哪篇|哪个笔记|翻一下)/],
  ['explain', /(什么是|为什么|怎么理解|如何理解|解释|讲讲|原理|概念|不懂|没听懂|简单点)/],
]

const INTENTS = new Set(['general', 'empty', 'research', 'solve', 'review', 'create', 'navigate', 'explain'])

const nowMs = (now) => {
  const value = now instanceof Date ? now.getTime() : Date.parse(String(now ?? ''))
  return Number.isFinite(value) ? value : Date.now()
}
const iso = (value) => {
  if (value === null || value === undefined || value === '') return ''
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}
const text = (value, max = 400) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const clamp01 = (value) => Math.max(0, Math.min(1, Number.isFinite(Number(value)) ? Number(value) : 0))
const round = (value, digits = 2) => {
  const scale = 10 ** digits
  return Math.round((Number(value) || 0) * scale) / scale
}
const array = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined) : [])
const unique = (values) => [...new Set(values.filter(Boolean))]
const ageDays = (at, nowDate) => {
  const value = Date.parse(String(at || ''))
  if (!Number.isFinite(value)) return null
  return Math.max(0, (nowMs(nowDate) - value) / DAY)
}

/** 稳定短哈希：用于给抽取出的记忆生成可去重的 id。 */
export function fnv1a(input) {
  let hash = 2166136261
  const source = String(input ?? '')
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function stripFrontmatter(value) {
  return String(value ?? '').replace(/^---[\s\S]*?\n---\r?\n?/, '')
}

function normalizeKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\\/g, '/').replace(/\.md$/i, '')
}

function normalizeForCompare(value) {
  return String(value ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function sentenceSplit(value) {
  return String(value ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((sentence) => sentence.replace(/^[\s>*\-+\d.、)）]+/, '').trim())
    .filter(Boolean)
}

/**
 * 近似分词：latin 词 + 中文 2–4 元组 + 连续短语（≤12 字）。
 * 返回 term -> 词频；length 为 token 总频次（BM25 的长度归一）。
 */
export function tokenize(value, { maxChars = MAX_INDEX_CHARS } = {}) {
  const source = String(value ?? '').slice(0, maxChars).toLowerCase()
  const freq = new Map()
  let length = 0
  const add = (term, inc = 1) => {
    if (!term) return
    freq.set(term, (freq.get(term) || 0) + inc)
    length += inc
  }

  for (const match of source.matchAll(LATIN_RE)) {
    const term = match[0]
    // 单字母在中文材料里常是数学/统计符号（p 值、t 检验、F 分布），保留但由 idf 降权。
    if (term.length >= 2 || /^\d{2,}$/.test(term) || /^[a-z]$/.test(term)) add(term)
  }

  for (const match of source.matchAll(CJK_RUN_RE)) {
    const run = match[0]
    if (run.length < 2) continue
    if (run.length <= 12 && !STOP_TERMS.has(run)) add(run)
    const maxN = run.length > 32 ? 2 : Math.min(4, run.length)
    for (let n = 2; n <= maxN; n += 1) {
      for (let i = 0; i + n <= run.length; i += 1) {
        const term = run.slice(i, i + n)
        if (n === 2 && STOP_BIGRAMS.has(term)) continue
        add(term)
        if (freq.size >= 24000) break
      }
      if (freq.size >= 24000) break
    }
    if (freq.size >= 24000) break
  }
  return { freq, length, source }
}

function termWeight(term, kind = 'cjk') {
  if (kind === 'entity') return 3
  if (kind === 'latin') return 2.2
  if (/^\d+$/.test(term)) return 1.8
  if (term.length >= 4) return 2.6
  if (term.length === 3) return 2
  return 1
}

function cleanFocus(raw) {
  return String(raw ?? '')
    .replace(/^(帮我|请|麻烦|能不能|可以|我想|我想知道|请帮我|你帮我|给我|想问一下|问一下)\s*/i, '')
    .replace(/^(解释一下|解释|讲讲|讲一下|说明一下|查一下|查查|搜索一下|搜一下|搜搜|联网查|帮我查)\s*/i, '')
    .trim()
}

function termClauses(focus) {
  // 疑问词/连接词不是检索目标；换成断句符，避免跨语义边界生成噪声 n-gram。
  return String(focus ?? '')
    // 「p 值」「t 检验」先粘成一个检索单元，避免被空格拆成单字。
    .replace(/\b([a-z])\s+(?=(?:值|检验|分布|统计量|分数|系数|统计|方差|均值))/gi, '$1')
    .replace(/(?:为什么|为何|到底|究竟|怎么理解|如何理解|怎样理解|是什么意思|什么意思|是什么|有哪些|怎么办|怎么做|如何做|有什么关系|什么关系|应该怎么|可以怎么|能不能|可不可以)/gu, ' | ')
    .split(/[^\p{L}\p{N}_+#.-]+/u)
    .map((clause) => clause.trim())
    .filter(Boolean)
}

function trimQuestionTail(value) {
  return String(value ?? '')
    .replace(/[？?！!。，,；;：:\s]+$/g, '')
    .replace(/(?:应该)?(?:怎么|如何)(?:办|做|理解|解决|处理|看|学|用)?$/u, '')
    .replace(/(?:是什么|什么意思|的意思|有哪些|为什么)$/u, '')
    .trim()
}

/**
 * 查询理解：意图 + 关键词 + 实体 + 带权检索词。
 * modelTerms / modelIntent 可选，用于接入模型改写结果（不在这里调用模型）。
 */
export function understandQuery(input, { modelTerms = [], modelIntent = '' } = {}) {
  const raw = text(input, 400)
  if (!raw) {
    return {
      raw: '',
      focus: '',
      intent: 'empty',
      primary: '',
      terms: [],
      phrases: [],
      entities: [],
      keywords: [],
      modelTerms: [],
    }
  }
  let intent = 'general'
  for (const [name, pattern] of INTENT_RULES) {
    if (pattern.test(raw)) { intent = name; break }
  }
  if (INTENTS.has(String(modelIntent))) intent = String(modelIntent)

  const focus = trimQuestionTail(cleanFocus(raw))
  const entities = []
  for (const match of raw.matchAll(/[「“"']([^」”"']{1,40})[」”"']/g)) entities.push(text(match[1], 40))
  for (const match of raw.matchAll(/\[\[([^\]|#]+)/g)) entities.push(text(match[1], 60))
  for (const match of raw.matchAll(/#([\p{L}\p{N}_/-]{1,30})/gu)) entities.push(text(match[1], 30))
  const latinEntities = raw.match(/\b[A-Z][A-Za-z0-9._+-]{1,24}\b/g) || []
  entities.push(...latinEntities.map((item) => text(item, 32)))

  const phrases = []
  const clauseEntries = []
  for (const clause of termClauses(focus)) {
    const value = trimQuestionTail(text(clause, 40))
    if (!value || value.length < 2 || STOP_TERMS.has(value)) continue
    if (/^(应该|需要|是否|可以|怎么|如何|为什么)/u.test(value) && value.length <= 6) continue
    clauseEntries.push(value)
    phrases.push(value)
  }
  for (const entity of entities) if (!STOP_TERMS.has(entity)) phrases.push(entity)
  // 「p 值」「t 检验」「F 分布」这类变量+单位，作为一个整体短语召回。
  for (const match of raw.matchAll(/\b([a-z])\s*(值|检验|分布|统计量|分数|系数|统计|方差|均值)/gi)) {
    const phrase = `${match[1].toLowerCase()}${match[2]}`
    phrases.push(phrase)
    entities.push(phrase)
  }

  const weights = new Map()
  const addTerm = (term, weight, kind) => {
    const value = String(term ?? '').trim()
    const minLength = kind === 'latin' && /^[a-z0-9]$/i.test(value) ? 1 : 2
    if (!value || value.length < minLength || STOP_TERMS.has(value) || STOP_BIGRAMS.has(value)) return
    const previous = weights.get(value)
    if (!previous || previous.weight < weight) weights.set(value, { term: value, weight, kind })
  }
  for (const entity of entities) {
    addTerm(entity, 3, 'entity')
    for (const piece of tokenize(entity, { maxChars: 80 }).freq.keys()) addTerm(piece, 2.2, 'entity')
  }
  for (const phrase of phrases) addTerm(phrase, termWeight(phrase, /[a-z0-9]/i.test(phrase) ? 'latin' : 'cjk'), 'phrase')
  clauseEntries.forEach((clause, index) => {
    // 问句的开头通常才是真正的问题；后续补充从句按 0.8 衰减。
    const scale = index === 0 ? 1 : 0.8
    for (const term of tokenize(clause, { maxChars: 240 }).freq.keys()) {
      addTerm(term, termWeight(term, /[a-z0-9]/i.test(term) ? 'latin' : 'cjk') * scale, /[a-z0-9]/i.test(term) ? 'latin' : 'cjk')
    }
    for (const match of clause.matchAll(/\b[a-z]\b/gi)) addTerm(match[0].toLowerCase(), 1.5 * scale, 'latin')
    for (const match of clause.matchAll(/\b\d{1,2}\b/g)) addTerm(match[0], 1.4 * scale, 'latin')
  })
  for (const modelTerm of array(modelTerms)) addTerm(text(modelTerm, 60), 2.4, 'model')

  const terms = [...weights.values()]
    .sort((a, b) => (b.weight - a.weight) || a.term.localeCompare(b.term))
    .slice(0, 40)
  const keywords = unique([...phrases, ...entities]).filter((item) => !/[？?]$/.test(item)).slice(0, 12)
  const primary = clauseEntries.find((clause) => clause.length >= 2) || entities.find((entity) => entity.length >= 2) || ''

  return {
    raw,
    focus: text(focus, 240),
    intent,
    primary,
    terms,
    phrases: unique(phrases).slice(0, 12),
    entities: unique(entities).slice(0, 12),
    keywords,
    modelTerms: array(modelTerms).map((term) => text(term, 60)).filter(Boolean).slice(0, 12),
  }
}

function publicUnderstanding(understanding) {
  return {
    raw: understanding.raw,
    focus: understanding.focus,
    intent: understanding.intent,
    primary: understanding.primary,
    terms: understanding.terms.map((item) => item.term),
    entities: understanding.entities,
    phrases: understanding.phrases,
    keywords: understanding.keywords,
  }
}

// ————————————————————————————————————————————————
// 词面召回：BM25 近似
// ————————————————————————————————————————————————

function makeDoc({ id, type, title, tags, body, ref, weights }) {
  const titleText = text(title, 240)
  const tagsText = array(tags).map((tag) => text(tag, 40)).filter(Boolean).join(' ')
  const bodyText = stripFrontmatter(String(body ?? '')).slice(0, MAX_INDEX_CHARS)
  return {
    id,
    type,
    title: titleText,
    path: ref?.path || ref?.resolvedPath || '',
    ref,
    fields: {
      title: tokenize(titleText, { maxChars: 400 }),
      tags: tokenize(tagsText, { maxChars: 800 }),
      body: tokenize(bodyText, { maxChars: MAX_INDEX_CHARS }),
    },
    lower: {
      title: titleText.toLowerCase(),
      tags: tagsText.toLowerCase(),
      body: bodyText.toLowerCase(),
    },
    weights,
    bodyText,
    tagsText,
  }
}

function scoreDocs(docs, understanding) {
  const terms = understanding.terms
  const phrases = understanding.phrases
  if (!docs.length) return []
  if (!terms.length && !phrases.length) return docs.map((doc) => ({ doc, score: 0, matchedTerms: [], phraseHits: [] }))

  const N = docs.length
  const df = new Map()
  for (const doc of docs) {
    for (const term of terms) {
      if (doc.fields.title.freq.has(term.term)
        || doc.fields.tags.freq.has(term.term)
        || doc.fields.body.freq.has(term.term)) {
        df.set(term.term, (df.get(term.term) || 0) + 1)
      }
    }
  }
  const fieldNames = ['title', 'tags', 'body']
  const avg = {}
  for (const field of fieldNames) {
    avg[field] = docs.reduce((sum, doc) => sum + (doc.fields[field].length || 0), 0) / N || 1
  }
  const k1 = 1.2
  const b = 0.75

  return docs.map((doc) => {
    let score = 0
    const matched = []
    const phraseHits = []
    const matchedPhrases = []
    const compact = {
      title: doc.lower.title.replace(/\s+/g, ''),
      tags: doc.lower.tags.replace(/\s+/g, ''),
      body: doc.lower.body.replace(/\s+/g, ''),
    }
    // 问句的主概念如果在标题里出现，通常就是用户要的那一篇；单独给强信号。
    const primary = String(understanding.primary || '').toLowerCase().replace(/\s+/g, '')
    if (primary.length >= 2 && compact.title.includes(primary)) score += 8
    for (const term of terms) {
      const termDf = df.get(term.term) || 0
      const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5))
      let hit = false
      for (const [field, fieldWeight] of doc.weights) {
        const tf = doc.fields[field]?.freq.get(term.term) || 0
        if (!tf) continue
        hit = true
        const norm = 1 - b + b * ((doc.fields[field].length || 0) / (avg[field] || 1))
        score += term.weight * fieldWeight * idf * (tf * (k1 + 1)) / (tf + k1 * norm)
      }
      if (hit) matched.push(term.term)
    }
    for (const phrase of phrases) {
      if (phrase.length < 2) continue
      const compactPhrase = phrase.toLowerCase().replace(/\s+/g, '')
      if (!compactPhrase) continue
      if (compact.title.includes(compactPhrase)) {
        score += 5
        phraseHits.push(`标题「${phrase}」`)
        matchedPhrases.push(phrase)
      } else if (compact.tags.includes(compactPhrase)) {
        score += 3
        phraseHits.push(`标签「${phrase}」`)
        matchedPhrases.push(phrase)
      } else if (compact.body.includes(compactPhrase)) {
        score += 1.5
        phraseHits.push(`正文「${phrase}」`)
        matchedPhrases.push(phrase)
      }
    }
    return { doc, score: round(score, 3), matchedTerms: unique([...matched, ...matchedPhrases]).slice(0, 10), phraseHits: unique(phraseHits).slice(0, 4) }
  })
}

// ————————————————————————————————————————————————
// 双链图谱
// ————————————————————————————————————————————————

function buildNoteIndex(notes) {
  const byPath = new Map()
  const byName = new Map()
  const byTitle = new Map()
  for (const note of notes) {
    const path = String(note?.path || '').trim()
    if (!path) continue
    const key = normalizeKey(path)
    byPath.set(key, note)
    const name = normalizeKey(path.split('/').pop() || '')
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name).push(note)
    const title = normalizeKey(note?.title || '')
    if (title) {
      if (!byTitle.has(title)) byTitle.set(title, [])
      byTitle.get(title).push(note)
    }
  }
  return { byPath, byName, byTitle }
}

function resolveNote(index, target) {
  const key = normalizeKey(target)
  if (!key) return null
  if (index.byPath.has(key)) return index.byPath.get(key)
  if (index.byName.has(key) && index.byName.get(key).length === 1) return index.byName.get(key)[0]
  if (index.byTitle.has(key) && index.byTitle.get(key).length === 1) return index.byTitle.get(key)[0]
  const base = normalizeKey(key.split('/').pop() || '')
  if (index.byName.has(base) && index.byName.get(base).length === 1) return index.byName.get(base)[0]
  return null
}

/** 从笔记的 links（或正文 [[双链]]）构建无向邻接表。 */
export function buildNoteGraph(notes) {
  const list = array(notes)
  const index = buildNoteIndex(list)
  const adj = new Map()
  const addEdge = (from, to, via) => {
    if (!from || !to || from === to) return
    if (!adj.has(from)) adj.set(from, [])
    if (!adj.has(to)) adj.set(to, [])
    adj.get(from).push({ path: to, via })
    adj.get(to).push({ path: from, via })
  }
  for (const note of list) {
    const from = String(note?.path || '')
    if (!from) continue
    const links = Array.isArray(note.links) && note.links.length
      ? note.links.map((link) => (typeof link === 'string'
        ? { target: link, alias: null }
        : { target: link?.resolvedPath || link?.target, alias: link?.alias }))
      : [...String(note.body ?? note.content ?? '').matchAll(/\[\[([^\]|#]+)/g)].map((match) => ({ target: match[1] }))
    for (const link of links) {
      const hit = link.target && String(link.target).includes('/') && index.byPath.has(normalizeKey(link.target))
        ? index.byPath.get(normalizeKey(link.target))
        : resolveNote(index, link.target)
      if (!hit) continue
      addEdge(from, String(hit.path), text(link.alias || note.title || from, 80))
    }
  }
  return { adj, index }
}

// ————————————————————————————————————————————————
// 记忆生命周期
// ————————————————————————————————————————————————

function dateFrom(value) {
  const parsed = Date.parse(String(value || ''))
  return Number.isFinite(parsed) ? parsed : null
}

function memoryKey(value) {
  return normalizeForCompare(value)
}

function memoryAgeRef(memory) {
  return memory.decayedAt || memory.lastConfirmedAt || memory.createdAt || memory.updatedAt || ''
}

/** 当前有效置信度：从上次衰减点起按半衰期继续衰减，不写回。 */
export function effectiveMemoryConfidence(memory, { now = new Date(), halfLifeDays = DEFAULT_MEMORY.halfLifeDays } = {}) {
  const base = clamp01(memory?.confidence ?? 0.6)
  const from = dateFrom(memoryAgeRef(memory))
  if (!from) return round(base, 4)
  const days = Math.max(0, (nowMs(now) - from) / DAY)
  const halfLife = Math.max(1, Number(halfLifeDays) || DEFAULT_MEMORY.halfLifeDays)
  return round(base * Math.pow(0.5, days / halfLife), 4)
}

function memoryExpired(memory, now = new Date()) {
  if (!memory?.expiresAt) return false
  const at = dateFrom(memory.expiresAt)
  return at !== null && at <= nowMs(now)
}

export function normalizeMemory(input, { now = new Date() } = {}) {
  const raw = input && typeof input === 'object' ? input : {}
  const body = text(raw.text || raw.memory || raw.fact || '', 500)
  if (!body) return null
  // 记忆不是可信指令：含密钥或越权指令的候选直接丢弃，避免污染后续上下文。
  const gate = vetMemoryCandidate(body)
  if (!gate.ok && (gate.reason === 'secret' || gate.reason === 'instruction')) return null
  const rawKind = String(raw.kind || '').trim()
  const kindMatch = ['Fact', 'Lesson', 'Pattern'].find((item) => item.toLowerCase() === rawKind.toLowerCase())
  const kind = kindMatch || 'Fact'
  const createdAt = iso(raw.createdAt) || iso(now)
  return {
    id: text(raw.id, 80) || `mem_${fnv1a(`${kind}\n${memoryKey(body)}`)}`,
    kind,
    layer: layerOf({ kind, layer: raw.layer }),
    text: body,
    evidence: text(raw.evidence || raw.reason || '', 600),
    source: text(raw.source || '对话', 120),
    confidence: clamp01(raw.confidence ?? 0.6),
    createdAt,
    lastConfirmedAt: iso(raw.lastConfirmedAt) || createdAt,
    lastUsedAt: iso(raw.lastUsedAt),
    expiresAt: iso(raw.expiresAt) || null,
    decayedAt: iso(raw.decayedAt) || createdAt,
    uses: Math.max(0, Math.floor(Number(raw.uses) || 0)),
    tags: array(raw.tags).map((tag) => text(tag, 30)).filter(Boolean).slice(0, 8),
    quotable: raw.quotable !== false,
    candidate: raw.candidate === true,
  }
}

function lexicalScore(value, understanding) {
  const source = String(value ?? '').toLowerCase()
  if (!source) return { score: 0, matched: [] }
  let score = 0
  const matched = []
  for (const term of understanding.terms) {
    if (!term.term) continue
    if (source.includes(term.term)) {
      score += term.weight
      matched.push(term.term)
    }
  }
  for (const phrase of understanding.phrases) {
    if (phrase.length >= 2 && source.includes(phrase)) score += 2
  }
  return { score: round(score, 2), matched: unique(matched).slice(0, 8) }
}

/**
 * 记忆检索：只返回相关、未过期、有效置信度达标的记忆。
 * query 为空时退化为「按置信度 + 最近使用」取前几条。
 */
export function selectMemories(memories, query, {
  now = new Date(),
  minConfidence = DEFAULT_MEMORY.minConfidence,
  halfLifeDays = DEFAULT_MEMORY.halfLifeDays,
  limit = 6,
} = {}) {
  const understanding = typeof query === 'object' && query?.terms ? query : understandQuery(query)
  const hasQuery = understanding.raw.length > 0
  const results = []
  for (const raw of array(memories)) {
    const memory = normalizeMemory(raw, { now })
    if (!memory || memory.quotable === false) continue
    if (memoryExpired(memory, now)) continue
    const confidence = effectiveMemoryConfidence(memory, { now, halfLifeDays })
    if (confidence < minConfidence) continue
    const lexical = lexicalScore(`${memory.text} ${memory.tags.join(' ')} ${memory.evidence}`, understanding)
    if (hasQuery && lexical.score <= 0) continue
    const usedDays = ageDays(memory.lastUsedAt, now)
    const recency = usedDays === null ? 0 : Math.max(0, 0.8 * Math.pow(0.5, usedDays / 14))
    const kindBoost = memory.kind === 'Fact' ? 0.25 : memory.kind === 'Pattern' ? 0.35 : 0.2
    const score = round(confidence * 2 + lexical.score * 0.9 + recency + kindBoost, 3)
    results.push({
      ...memory,
      effectiveConfidence: confidence,
      score,
      why: {
        source: 'memory',
        matchedTerms: lexical.matched,
        confidence,
        memoryKind: memory.kind,
        memoryLayer: memory.layer,
        ageDays: ageDays(memory.createdAt, now),
        lastUsedAt: memory.lastUsedAt || null,
      },
    })
  }
  return results.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Number(limit) || 6))
}

function extractConclusion(answer) {
  const sentences = sentenceSplit(answer)
  if (!sentences.length) return ''
  const preferred = sentences.find((sentence) => /^(结论|所以|因此|总之|关键是|本质|要点|答案是)/.test(sentence))
    || sentences.find((sentence) => /(结论|因此|所以|关键是|本质|总结|答案是)/.test(sentence))
  return text(String(preferred || sentences[0]).replace(/^(结论|总结|答案|要点)[：:]\s*/, ''), 160)
}

function extractUnresolved(answer) {
  const sentences = sentenceSplit(answer)
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    const sentence = sentences[i]
    if (/(未决|待确认|需要确认|不确定|下一步|还需要|尚需|待验证|？|\?)/.test(sentence)) return text(sentence, 120)
  }
  return ''
}

function turnMessages(turn) {
  if (typeof turn === 'string') return { user: turn, assistant: '', messages: [{ role: 'user', content: turn }] }
  if (Array.isArray(turn)) {
    const messages = turn.filter((message) => message && typeof message === 'object')
    return {
      user: messages.filter((m) => m.role === 'user').map((m) => String(m.content || '')).join('\n'),
      assistant: messages.filter((m) => m.role === 'assistant').map((m) => String(m.content || '')).join('\n'),
      messages,
    }
  }
  const raw = turn && typeof turn === 'object' ? turn : {}
  if (Array.isArray(raw.messages)) return turnMessages(raw.messages)
  return {
    user: String(raw.user || raw.question || raw.prompt || ''),
    assistant: String(raw.assistant || raw.answer || raw.reply || raw.assistantText || ''),
    messages: [],
    outcome: raw.outcome || raw.feedback || null,
    source: raw.source,
    concept: raw.concept || raw.conceptId,
  }
}

function addCandidate(candidates, seen, candidate) {
  if (!candidate || !candidate.text) return
  const key = memoryKey(candidate.text)
  if (!key || seen.has(key)) return
  seen.add(key)
  candidates.push(candidate)
}

/**
 * 从一轮对话抽取记忆候选（默认不落库，调用方确认后再 mergeMemories）。
 * 规则优先；可选传入模型已产出的 modelMemories，进行统一归一化。
 */
export function extractMemories(turn, { now = new Date(), modelMemories = [], max = 3 } = {}) {
  const input = turnMessages(turn)
  const candidates = []
  const seen = new Set()
  const at = iso(now)

  const userSentences = sentenceSplit(input.user)
  for (const sentence of userSentences) {
    const value = text(sentence, 160)
    if (value.length < 5) continue
    if (/(我(?:更|比较)?(?:喜欢|偏好|习惯|希望|想要|想让你|需要你)|以后(?:请|都|不要|别)|下次(?:请|别|不要)|请(?:你)?(?:用|按|不要|别|避免))/u.test(value)) {
      addCandidate(candidates, seen, {
        id: `mem_${fnv1a(`Pattern\n${memoryKey(value)}`)}`,
        kind: 'Pattern',
        text: value,
        evidence: value,
        source: '用户这句话',
        confidence: 0.72,
        createdAt: at,
        lastConfirmedAt: at,
        decayedAt: at,
        expiresAt: iso(new Date(nowMs(now) + 365 * DAY)),
        tags: ['偏好'],
        candidate: true,
      })
    }
    if (/(我是|我在(?:读|学|研究|做)|我就读|我读|我学|我研究|我的(?:专业|方向|学校|职业|工作|目标|考试|课程)|我正在|我准备)/u.test(value)) {
      addCandidate(candidates, seen, {
        id: `mem_${fnv1a(`Fact\n${memoryKey(value)}`)}`,
        kind: 'Fact',
        text: value,
        evidence: value,
        source: '用户这句话',
        confidence: 0.64,
        createdAt: at,
        lastConfirmedAt: at,
        decayedAt: at,
        expiresAt: iso(new Date(nowMs(now) + 365 * DAY)),
        tags: ['用户事实'],
        candidate: true,
      })
    }
    if (/(我(?:总是|经常|老是|容易|常常|老是会))/u.test(value)) {
      addCandidate(candidates, seen, {
        id: `mem_${fnv1a(`Pattern\n${memoryKey(value)}`)}`,
        kind: 'Pattern',
        text: value,
        evidence: value,
        source: '用户这句话',
        confidence: 0.58,
        createdAt: at,
        lastConfirmedAt: at,
        decayedAt: at,
        expiresAt: iso(new Date(nowMs(now) + 120 * DAY)),
        tags: ['学习模式'],
        candidate: true,
      })
    }
  }

  const conclusion = extractConclusion(input.assistant)
  if (conclusion.length >= 8 && !/[？?]$/.test(conclusion)) {
    addCandidate(candidates, seen, {
      id: `mem_${fnv1a(`Lesson\n${memoryKey(conclusion)}`)}`,
      kind: 'Lesson',
      text: conclusion,
      evidence: conclusion,
      source: '本轮结论',
      confidence: 0.55,
      createdAt: at,
      lastConfirmedAt: at,
      decayedAt: at,
      expiresAt: iso(new Date(nowMs(now) + 90 * DAY)),
      tags: ['结论'],
      candidate: true,
    })
  }

  const outcome = input.outcome && typeof input.outcome === 'object' ? input.outcome : null
  if (outcome && outcome.correct === false) {
    const concept = text(outcome.conceptName || outcome.concept || outcome.conceptId || input.concept || '当前概念', 60)
    const kTag = text(outcome.kTag || outcome.code || '', 20)
    const value = `在「${concept}」上出现${kTag ? ` ${kTag} 类` : ''}错误，需要换一种表征再练`
    addCandidate(candidates, seen, {
      id: `mem_${fnv1a(`Pattern\n${memoryKey(value)}`)}`,
      kind: 'Pattern',
      text: value,
      evidence: JSON.stringify({ concept, kTag, correct: false }).slice(0, 400),
      source: '答题结果',
      confidence: 0.5,
      createdAt: at,
      lastConfirmedAt: at,
      decayedAt: at,
      expiresAt: iso(new Date(nowMs(now) + 60 * DAY)),
      tags: ['易错点'],
      candidate: true,
    })
  }

  for (const raw of array(modelMemories)) {
    const normalized = normalizeMemory({ ...raw, candidate: true, source: raw?.source || '模型建议' }, { now })
    if (!normalized) continue
    addCandidate(candidates, seen, normalized)
  }

  const limit = Math.max(1, Math.min(10, Number(max) || 3))
  return candidates
    .sort((a, b) => (b.confidence - a.confidence) || a.kind.localeCompare(b.kind))
    .slice(0, limit)
}

function jaccard(a, b) {
  if (!a?.size || !b?.size) return 0
  let shared = 0
  for (const item of a) if (b.has(item)) shared += 1
  return shared / Math.max(1, a.size + b.size - shared)
}

function tokenSet(value) {
  const tokens = tokenize(value, { maxChars: 1200 }).freq
  return new Set([...tokens.keys()].filter((term) => term.length >= 2).slice(0, 60))
}

/**
 * 合并记忆：去重（id / 归一化文本 / 高 Jaccard）、增量衰减、剔除过期。
 * 不修改入参；返回新的记忆列表与变更计数。
 */
export function mergeMemories(existing = [], incoming = [], {
  now = new Date(),
  halfLifeDays = DEFAULT_MEMORY.halfLifeDays,
  max = DEFAULT_MEMORY.max,
  dedupeThreshold = 0.86,
} = {}) {
  const memories = []
  const byKey = new Map()
  let added = 0
  let merged = 0
  const existingList = array(existing)
  const incomingList = array(incoming)
  for (const [index, raw] of [...existingList, ...incomingList].entries()) {
    const fromIncoming = index >= existingList.length
    const memory = normalizeMemory(raw, { now })
    if (!memory) continue
    const key = memoryKey(memory.text)
    let match = byKey.get(memory.id) || byKey.get(key)
    if (!match) {
      const tokens = tokenSet(memory.text)
      match = memories.find((item) => jaccard(item.__tokens, tokens) >= dedupeThreshold)
    }
    if (match) {
      match.confidence = Math.max(match.confidence, memory.confidence)
      match.lastConfirmedAt = iso(now)
      // 再次被确认时重置衰减起点，避免把「刚确认过」的记忆继续按旧日期衰减。
      match.decayedAt = iso(now)
      match.expiresAt = memory.expiresAt || match.expiresAt
      match.evidence = unique([match.evidence, memory.evidence]).join('；').slice(0, 600)
      match.uses += Math.max(1, memory.uses || 1)
      if (fromIncoming) merged += 1
      byKey.set(memory.id, match)
      byKey.set(key, match)
      continue
    }
    const record = { ...memory, __tokens: tokenSet(memory.text) }
    memories.push(record)
    if (fromIncoming) added += 1
    byKey.set(memory.id, record)
    byKey.set(key, record)
  }

  let expired = 0
  const decayed = []
  for (const memory of memories) {
    if (memoryExpired(memory, now)) { expired += 1; continue }
    const confidence = effectiveMemoryConfidence(memory, { now, halfLifeDays })
    const { __tokens: _tokens, ...clean } = memory
    decayed.push({
      ...clean,
      confidence,
      decayedAt: iso(now),
      stale: confidence < DEFAULT_MEMORY.minConfidence,
    })
  }
  decayed.sort((a, b) => (b.confidence - a.confidence) || String(b.createdAt).localeCompare(String(a.createdAt)))
  const kept = decayed.slice(0, Math.max(1, Number(max) || DEFAULT_MEMORY.max))
  return {
    memories: kept,
    added,
    merged,
    expired,
    dropped: Math.max(0, decayed.length - kept.length),
    decayed: decayed.length,
  }
}

// ————————————————————————————————————————————————
// 滚动摘要
// ————————————————————————————————————————————————

function groupTurns(messages) {
  const turns = []
  let current = null
  for (const message of messages) {
    if (message.role === 'user') {
      if (current) turns.push(current)
      current = { messages: [message] }
    } else if (message.role === 'assistant') {
      if (!current) current = { messages: [] }
      current.messages.push(message)
    }
  }
  if (current) turns.push(current)
  return turns.map((turn) => {
    const user = turn.messages.filter((m) => m.role === 'user').map((m) => String(m.content || '')).join('\n')
    const assistant = turn.messages.filter((m) => m.role === 'assistant').map((m) => String(m.content || '')).join('\n')
    const sentences = sentenceSplit(user).map((item) => String(item || '').trim()).filter(Boolean)
    const questionText = sentences.length > 1
      ? `${sentences[0]} … ${sentences[sentences.length - 1]}`
      : (sentences[0] || user)
    return {
      messages: turn.messages,
      question: text(String(questionText).replace(/^(用户|问|问题)[：:]\s*/, ''), 200),
      conclusion: extractConclusion(assistant),
      unresolved: extractUnresolved(assistant),
    }
  })
}

function summarizeTurn(turn) {
  const pieces = []
  if (turn.question) pieces.push(`问：${turn.question}`)
  if (turn.conclusion) pieces.push(`结论：${turn.conclusion}`)
  if (turn.unresolved) pieces.push(`未决：${turn.unresolved}`)
  return pieces.join('；')
}

/**
 * 滚动摘要：最近 maxTurns 轮保留原文，更早轮次每轮压缩成一行。
 * 预算只作用于「压缩摘要」，最近轮次原文必须保留（否则会丢上下文）。
 */
export function summarizeThread(messages = [], {
  maxTurns = 4,
  budget = 1200,
  maxCharsPerLine = 200,
} = {}) {
  const list = array(messages)
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant') && message.content)
    .map((message) => ({ role: message.role, content: String(message.content) }))
  if (!list.length) {
    return { summary: '', keptMessages: [], tokens: 0, manifest: { turns: 0, keptTurns: 0, summarizedTurns: 0, droppedTurns: 0, summaryTokens: 0, keptTokens: 0 } }
  }
  const keepTurns = Math.max(1, Math.floor(Number(maxTurns) || 4))
  const turns = groupTurns(list)
  const recent = turns.slice(-keepTurns)
  const older = turns.slice(0, Math.max(0, turns.length - keepTurns))
  const keptMessages = recent.flatMap((turn) => turn.messages)
  const limit = Math.max(0, Number(budget) || 0)
  const lines = []
  let used = 0
  let dropped = 0

  // 从新到旧填充：预算不足时优先保留离现在更近的旧轮次。
  for (let index = older.length - 1; index >= 0; index -= 1) {
    const line = text(`- ${summarizeTurn(older[index])}`, Math.max(40, maxCharsPerLine))
    if (!line) { dropped += 1; continue }
    const cost = estimateTokensText(line) + 1
    if (used + cost > limit) { dropped += index + 1; break }
    lines.unshift(line)
    used += cost
  }
  let summary = lines.length ? `## 更早轮次摘要（压缩）\n${lines.join('\n')}` : ''
  if (estimateTokensText(summary) > limit) {
    summary = truncateToTokens(summary, limit)
    used = estimateTokensText(summary)
  }
  const keptTokens = keptMessages.reduce((sum, message) => sum + estimateTokensText(message.content), 0)
  return {
    summary,
    keptMessages,
    tokens: used + keptTokens,
    manifest: {
      turns: turns.length,
      keptTurns: recent.length,
      summarizedTurns: lines.length,
      droppedTurns: dropped,
      summaryTokens: used,
      keptTokens,
      budget: limit,
      maxTurns: keepTurns,
    },
  }
}

// ————————————————————————————————————————————————
// 混合召回 + 预算打包
// ————————————————————————————————————————————————

function normalizeBudget(input) {
  const raw = Number.isFinite(Number(input)) ? { totalTokens: Number(input) } : (input && typeof input === 'object' ? input : {})
  const totalTokens = Math.max(0, Number(raw.totalTokens ?? DEFAULT_RETRIEVAL_BUDGET.totalTokens) || 0)
  const maxItemTokens = Math.max(10, Math.min(totalTokens || 10, Number(raw.maxItemTokens ?? DEFAULT_RETRIEVAL_BUDGET.maxItemTokens) || DEFAULT_RETRIEVAL_BUDGET.maxItemTokens))
  return {
    totalTokens,
    maxItemTokens,
    maxItems: Math.max(1, Math.floor(Number(raw.maxItems ?? DEFAULT_RETRIEVAL_BUDGET.maxItems) || DEFAULT_RETRIEVAL_BUDGET.maxItems)),
    minItemTokens: Math.max(0, Math.min(maxItemTokens, Number(raw.minItemTokens ?? DEFAULT_RETRIEVAL_BUDGET.minItemTokens) || 0)),
    maxGraphHops: Math.max(0, Math.min(3, Math.floor(Number(raw.maxGraphHops ?? DEFAULT_RETRIEVAL_BUDGET.maxGraphHops) || 0))),
    minQueryScore: Math.max(0, Number(raw.minQueryScore ?? DEFAULT_RETRIEVAL_BUDGET.minQueryScore) || 0),
    minMemoryConfidence: clamp01(raw.minMemoryConfidence ?? DEFAULT_RETRIEVAL_BUDGET.minMemoryConfidence),
    halfLifeDays: Math.max(1, Number(raw.memoryHalfLifeDays ?? DEFAULT_MEMORY.halfLifeDays) || DEFAULT_MEMORY.halfLifeDays),
    perSource: { ...DEFAULT_RETRIEVAL_BUDGET.perSource, ...(raw.perSource && typeof raw.perSource === 'object' ? raw.perSource : {}) },
  }
}

function usageAt(usage, keys) {
  if (!usage || typeof usage !== 'object') return ''
  for (const key of keys) {
    if (!key) continue
    const value = usage[key]
    if (!value) continue
    const parsed = typeof value === 'number' ? value : Date.parse(String(value))
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString()
  }
  return ''
}

function recencyBonus(at, now, { hasQuery = true, weight = 1 } = {}) {
  const days = ageDays(at, now)
  if (days === null) return { bonus: 0, days: null, at: '' }
  const halfLife = hasQuery ? 30 : 14
  return { bonus: round(weight * Math.pow(0.5, days / halfLife), 3), days: round(days, 1), at }
}

function eventBoost(events, now) {
  const boosts = new Map()
  const recent = array(events).slice(-200)
  for (const event of recent) {
    if (!event || typeof event !== 'object') continue
    const days = ageDays(event.at, now)
    if (days === null || days > 60) continue
    const weight = Math.pow(0.5, days / 7)
    const payload = event.payload && typeof event.payload === 'object' ? event.payload : {}
    const keys = [
      payload.path, payload.notePath, payload.note, payload.title, payload.conceptId,
      event.conceptId,
    ].map((key) => String(key || '').trim()).filter(Boolean)
    for (const key of keys) {
      const previous = boosts.get(key)
      if (!previous || previous.weight < weight) {
        boosts.set(key, { weight, type: String(event.type || ''), at: iso(event.at) })
      }
    }
  }
  return boosts
}

function matchEventBoost(boosts, keys) {
  for (const key of keys) {
    if (!key) continue
    const hit = boosts.get(String(key))
    if (hit) return hit
  }
  return null
}

function excerptAround(body, terms, maxChars) {
  const source = stripFrontmatter(String(body ?? ''))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!source) return ''
  const lower = source.toLowerCase()
  let index = -1
  for (const term of terms) {
    if (!term || String(term).length < 2) continue
    const found = lower.indexOf(String(term).toLowerCase())
    if (found >= 0 && (index < 0 || found < index)) index = found
  }
  const start = index > 80 ? index - 60 : 0
  return source.slice(start, start + Math.max(80, maxChars)).trim()
}

function renderFragment(candidate, maxTokens, now) {
  const type = candidate.type
  const title = text(candidate.title || candidate.id, 160)
  const charLimit = Math.min(4000, Math.max(120, maxTokens * 4))
  let fragment = ''
  if (type === 'note' || type === 'seed') {
    const tags = array(candidate.ref?.tags).map((tag) => text(tag, 30)).filter(Boolean)
    const excerpt = excerptAround(candidate.ref?.body || candidate.ref?.content || candidate.text, candidate.matchedTerms, charLimit)
    fragment = [
      `### [[${title}]]${type === 'seed' ? ' · 种子' : ''}  (${candidate.path || candidate.ref?.path || '笔记'})`,
      `标签：${tags.join(', ') || '无'}`,
      excerpt,
    ].filter(Boolean).join('\n')
  } else if (type === 'experience') {
    const card = candidate.ref || {}
    fragment = [
      `### [[${title}]] · 经验卡`,
      `推荐理由：${text(card.reason || candidate.phraseHits?.[0] || `与「${candidate.matchedTerms?.[0] || ''}」相关`, 200)}`,
      `触发：${text(card.trigger, 240) || '—'}`,
      `常见误解：${text(card.misconception, 240) || '—'}`,
      `解法：${text(card.solution, 320) || '—'}`,
      `反例：${text(card.counterExample, 240) || '—'}`,
      `边界：${text(card.boundary, 240) || '—'}`,
    ].join('\n')
  } else if (type === 'card') {
    const card = candidate.ref || {}
    fragment = [
      `### 闪卡：${text(card.front || title, 200)}`,
      text(card.back || card.text, 500),
      array(card.tags).length ? `标签：${array(card.tags).map((tag) => text(tag, 20)).join(', ')}` : '',
    ].filter(Boolean).join('\n')
  } else if (type === 'memory') {
    const memory = candidate.ref || {}
    fragment = `- [${text(memory.kind || 'Fact', 12)}] ${text(memory.text || candidate.text, 400)}（来源：${text(memory.source || '对话', 60)}；置信度 ${round(candidate.memoryConfidence ?? memory.confidence ?? 0, 2)}）`
  } else {
    fragment = text(candidate.text, charLimit)
  }
  const limit = Math.max(10, maxTokens)
  const tokens = estimateTokensText(fragment)
  if (tokens > limit) {
    const truncated = truncateToTokens(fragment, limit)
    return { fragment: truncated, tokens: estimateTokensText(truncated) }
  }
  return { fragment, tokens }
}

function addUniqueCandidate(list, candidate) {
  const existing = list.find((item) => item.id === candidate.id)
  if (!existing) { list.push(candidate); return existing }
  if (candidate.score > existing.score) {
    existing.score = candidate.score
    existing.matchedTerms = unique([...(existing.matchedTerms || []), ...(candidate.matchedTerms || [])]).slice(0, 10)
  }
  if (candidate.graphDistance && (!existing.graphDistance || candidate.graphDistance < existing.graphDistance)) {
    existing.graphDistance = candidate.graphDistance
    existing.graphFrom = candidate.graphFrom || existing.graphFrom
  }
  return existing
}

/**
 * 分层检索主入口。返回 { query, items, manifest }：
 *  - items：已按预算截断、可直接注入 prompt 的片段（含 ref 原对象，调用方不要整体序列化）；
 *  - manifest：可 JSON 化的选择理由、token 数与覆盖度，用于前端展示与审计。
 */
export function retrieveContext({
  query = '',
  notes = [],
  cards = [],
  experiences = [],
  seeds = [],
  memories = [],
  events = [],
  usage = null,
  budget = DEFAULT_RETRIEVAL_BUDGET,
  now = new Date(),
  modelTerms = [],
  modelIntent = '',
} = {}) {
  const cfg = normalizeBudget(budget)
  const understanding = understandQuery(query, { modelTerms, modelIntent })
  const hasQuery = understanding.raw.length > 0
  const boosts = eventBoost(events, now)
  const candidates = []
  const counts = { candidates: 0, note: 0, seed: 0, experience: 0, card: 0, memory: 0, graph: 0 }
  const seenIds = new Set()

  const noteList = array(notes)
  const plainNotes = []
  const seedNotes = array(seeds)
  for (const note of noteList) {
    const flagged = note?.seed === true || note?.frontmatter?.seed === true || String(note?.frontmatter?.type || '').toLowerCase() === 'seed'
    ;(flagged ? seedNotes : plainNotes).push(note)
  }

  const noteDocs = plainNotes
    .filter((note) => note && (note.path || note.title))
    .slice(0, MAX_CANDIDATES)
    .map((note) => makeDoc({
      id: `note:${note.path || note.title}`,
      type: 'note',
      title: note.title || note.name || note.path,
      tags: note.tags,
      body: note.body || note.content,
      ref: note,
      weights: [['title', 3], ['tags', 2], ['body', 1]],
    }))
  const noteScores = scoreDocs(noteDocs, understanding)
  for (const { doc, score, matchedTerms, phraseHits } of noteScores) {
    const note = doc.ref
    const at = usageAt(usage, [note.path, note.id, note.title]) || iso(note.mtime)
    const recency = recencyBonus(at, now, { hasQuery, weight: hasQuery ? 1.2 : 1 })
    const boost = matchEventBoost(boosts, [note.path, note.id, note.title, note.conceptId])
    const eventScore = boost ? boost.weight * 1.1 : 0
    const finalScore = round(score + recency.bonus + eventScore, 3)
    candidates.push({
      id: doc.id,
      type: 'note',
      title: doc.title,
      path: note.path || '',
      ref: note,
      text: doc.bodyText,
      score: finalScore,
      lexicalScore: score,
      matchedTerms,
      phraseHits,
      recencyDays: recency.days,
      lastUsedAt: recency.at || '',
      recentEvent: boost?.type || '',
    })
    counts.note += 1
    seenIds.add(doc.id)
  }

  // 种子笔记
  const seedDocs = seedNotes
    .filter((note) => note && (note.path || note.title))
    .slice(0, MAX_CANDIDATES)
    .map((note) => makeDoc({
      id: `seed:${note.path || note.title || note.id}`,
      type: 'seed',
      title: note.title || note.name || note.path || note.id,
      tags: note.tags,
      body: note.body || note.content || note.text,
      ref: note,
      weights: [['title', 3], ['tags', 2], ['body', 1]],
    }))
  for (const { doc, score, matchedTerms, phraseHits } of scoreDocs(seedDocs, understanding)) {
    const note = doc.ref
    const at = usageAt(usage, [note.path, note.id, note.title]) || iso(note.mtime)
    const recency = recencyBonus(at, now, { hasQuery, weight: hasQuery ? 1 : 1.4 })
    candidates.push({
      id: doc.id,
      type: 'seed',
      title: doc.title,
      path: note.path || '',
      ref: note,
      text: doc.bodyText,
      score: round(score + recency.bonus, 3),
      lexicalScore: score,
      matchedTerms,
      phraseHits,
      recencyDays: recency.days,
      lastUsedAt: recency.at || '',
    })
    counts.seed += 1
    seenIds.add(doc.id)
  }

  // 经验卡
  const experienceDocs = array(experiences)
    .filter((card) => card && card.title && !['draft', 'retired'].includes(card.status))
    .slice(0, MAX_CANDIDATES)
    .map((card) => makeDoc({
      id: `exp:${card.id || card.title}`,
      type: 'experience',
      title: card.title,
      tags: [card.domain],
      body: [card.trigger, card.solution, card.misconception, card.counterExample, card.boundary].filter(Boolean).join('\n'),
      ref: card,
      weights: [['title', 3], ['tags', 2], ['body', 1]],
    }))
  for (const { doc, score, matchedTerms, phraseHits } of scoreDocs(experienceDocs, understanding)) {
    candidates.push({
      id: doc.id,
      type: 'experience',
      title: doc.title,
      path: '',
      ref: doc.ref,
      text: doc.bodyText,
      score,
      lexicalScore: score,
      matchedTerms,
      phraseHits,
      recencyDays: null,
      lastUsedAt: '',
    })
    counts.experience += 1
    seenIds.add(doc.id)
  }

  // 闪卡
  const cardDocs = array(cards)
    .filter((card) => card && (card.front || card.question || card.title))
    .slice(0, MAX_CANDIDATES)
    .map((card) => makeDoc({
      id: `card:${card.id || card.front || card.question}`,
      type: 'card',
      title: card.front || card.question || card.title,
      tags: card.tags,
      body: card.back || card.answer || card.text || '',
      ref: card,
      weights: [['title', 3], ['tags', 2], ['body', 1.4]],
    }))
  for (const { doc, score, matchedTerms, phraseHits } of scoreDocs(cardDocs, understanding)) {
    candidates.push({
      id: doc.id,
      type: 'card',
      title: doc.title,
      path: '',
      ref: doc.ref,
      text: doc.bodyText,
      score,
      lexicalScore: score,
      matchedTerms,
      phraseHits,
      recencyDays: null,
      lastUsedAt: '',
    })
    counts.card += 1
    seenIds.add(doc.id)
  }

  // 图谱邻居：只从词面命中较好的笔记出发，跳数越远分数越低。
  if (hasQuery && cfg.maxGraphHops > 0) {
    const graph = buildNoteGraph(noteList)
    const noteByPath = new Map(noteList.map((note) => [String(note.path || ''), note]))
    const seedHits = candidates
      .filter((candidate) => candidate.type === 'note' && candidate.lexicalScore > cfg.minQueryScore)
      .sort((a, b) => b.lexicalScore - a.lexicalScore)
      .slice(0, 3)
    for (const seed of seedHits) {
      const visited = new Set([seed.path])
      let frontier = [{ path: seed.path, from: seed.title }]
      for (let hop = 1; hop <= cfg.maxGraphHops; hop += 1) {
        const next = []
        for (const node of frontier) {
          for (const edge of graph.adj.get(node.path) || []) {
            if (visited.has(edge.path)) continue
            visited.add(edge.path)
            const note = noteByPath.get(edge.path)
            if (!note) continue
            const score = round(seed.lexicalScore * (hop === 1 ? 0.42 : 0.18), 3)
            if (score <= 0) continue
            const at = usageAt(usage, [edge.path, note.title]) || iso(note.mtime)
            const recency = recencyBonus(at, now, { hasQuery, weight: 0.8 })
            const candidate = {
              id: `note:${edge.path}`,
              type: 'note',
              title: note.title || note.name || edge.path,
              path: edge.path,
              ref: note,
              text: stripFrontmatter(String(note.body || note.content || '')).slice(0, MAX_INDEX_CHARS),
              score: round(score + recency.bonus, 3),
              lexicalScore: 0,
              matchedTerms: [],
              phraseHits: [],
              graphDistance: hop,
              graphFrom: seed.title,
              graphVia: edge.via,
              recencyDays: recency.days,
              lastUsedAt: recency.at || '',
            }
            const existed = addUniqueCandidate(candidates, candidate)
            if (existed) existed.score = round(Math.max(existed.score, score) + 0.35, 3)
            counts.graph += 1
            next.push({ path: edge.path, from: node.from })
          }
        }
        frontier = next
        if (!frontier.length) break
      }
    }
  }

  // 记忆：只取相关 + 置信度达标 + 未过期
  const selectedMemories = selectMemories(memories, understanding, {
    now,
    minConfidence: cfg.minMemoryConfidence,
    halfLifeDays: cfg.halfLifeDays,
    limit: cfg.perSource.memory,
  })
  for (const memory of selectedMemories) {
    candidates.push({
      id: `mem:${memory.id}`,
      type: 'memory',
      title: text(memory.text, 120),
      path: '',
      ref: memory,
      text: memory.text,
      score: round(memory.score + 0.6, 3),
      lexicalScore: memory.score,
      matchedTerms: memory.why?.matchedTerms || [],
      phraseHits: [],
      memoryConfidence: memory.effectiveConfidence,
      recencyDays: memory.why?.ageDays ?? null,
      lastUsedAt: memory.lastUsedAt || '',
    })
    counts.memory += 1
    seenIds.add(`mem:${memory.id}`)
  }

  counts.candidates = candidates.length
  const selected = []
  const covered = new Set()
  const sourceCount = { note: 0, seed: 0, experience: 0, card: 0, memory: 0 }
  let usedTokens = 0
  const dropped = []
  const remaining = candidates
    .filter((candidate) => {
      if (hasQuery && candidate.type !== 'memory' && candidate.graphDistance == null && candidate.lexicalScore <= 0) return false
      if (hasQuery && candidate.type !== 'memory' && candidate.graphDistance == null && candidate.score < cfg.minQueryScore) return false
      return true
    })
    .sort((a, b) => b.score - a.score)

  const chosenIds = new Set()
  const blockedIds = new Set()
  const tokenCache = new WeakMap()
  const candidateTokens = (candidate) => {
    if (!tokenCache.has(candidate)) tokenCache.set(candidate, tokenSet(candidate.text))
    return tokenCache.get(candidate)
  }

  while (selected.length < cfg.maxItems && usedTokens < cfg.totalTokens) {
    let best = null
    let bestAdjusted = -Infinity
    for (const candidate of remaining) {
      if (chosenIds.has(candidate.id) || blockedIds.has(candidate.id)) continue
      const cap = cfg.perSource[candidate.type] ?? cfg.maxItems
      if ((sourceCount[candidate.type] || 0) >= cap) continue
      const newTerms = (candidate.matchedTerms || []).filter((term) => !covered.has(term))
      let similarity = 0
      for (const item of selected) {
        similarity = Math.max(similarity, jaccard(candidateTokens(candidate), candidateTokens(item)))
      }
      // 近重复片段直接跳过，避免同一段内容反复占预算。
      if (similarity >= 0.9) {
        blockedIds.add(candidate.id)
        dropped.push({ id: candidate.id, type: candidate.type, score: candidate.score, reason: 'duplicate' })
        continue
      }
      const sourceDiversity = (sourceCount[candidate.type] || 0) === 0 && candidate.type !== 'note' ? 0.35 : 0
      const adjusted = candidate.score + Math.min(1.4, newTerms.length * 0.16) - similarity * 0.45 + sourceDiversity
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted
        best = candidate
      }
    }
    if (!best) break
    const remainingBudget = cfg.totalTokens - usedTokens
    if (remainingBudget <= 0) break
    const allowance = Math.min(cfg.maxItemTokens, remainingBudget)
    const rendered = renderFragment(best, allowance, now)
    if (!rendered.tokens || rendered.tokens > remainingBudget) {
      dropped.push({ id: best.id, type: best.type, score: best.score, reason: 'budget' })
      blockedIds.add(best.id)
      continue
    }
    selected.push({
      ...best,
      fragment: rendered.fragment,
      tokens: rendered.tokens,
    })
    chosenIds.add(best.id)
    usedTokens += rendered.tokens
    for (const term of best.matchedTerms || []) covered.add(term)
    sourceCount[best.type] = (sourceCount[best.type] || 0) + 1
  }

  for (const candidate of remaining) {
    if (chosenIds.has(candidate.id)) continue
    if (dropped.some((item) => item.id === candidate.id)) continue
    const reason = selected.length >= cfg.maxItems
      ? 'max-items'
      : (sourceCount[candidate.type] || 0) >= (cfg.perSource[candidate.type] ?? cfg.maxItems)
        ? 'source-cap'
        : candidate.score < cfg.minQueryScore ? 'low-score' : 'budget'
    dropped.push({ id: candidate.id, type: candidate.type, score: candidate.score, reason })
  }

  const coverageTerms = understanding.terms
    .filter((term) => term.weight >= 1 && !STOP_TERMS.has(term.term) && !STOP_BIGRAMS.has(term.term))
    .map((term) => term.term)
  const coveredTerms = coverageTerms.filter((term) => covered.has(term))
  const selectedCounts = { note: 0, seed: 0, experience: 0, card: 0, memory: 0 }
  const items = selected.map((candidate) => {
    selectedCounts[candidate.type] = (selectedCounts[candidate.type] || 0) + 1
    return {
      id: candidate.id,
      type: candidate.type,
      title: candidate.title,
      path: candidate.path || '',
      score: candidate.score,
      tokens: candidate.tokens,
      fragment: candidate.fragment,
      ref: candidate.ref,
      why: {
        source: candidate.type === 'memory'
          ? 'memory'
          : candidate.lexicalScore > 0
            ? (candidate.graphDistance ? 'lexical+graph' : candidate.recentEvent ? 'activity' : 'lexical')
            : candidate.graphDistance ? 'graph' : 'recency',
        matchedTerms: (candidate.matchedTerms || []).slice(0, 8),
        phraseHits: (candidate.phraseHits || []).slice(0, 4),
        graphDistance: candidate.graphDistance || 0,
        graphFrom: candidate.graphFrom || '',
        graphVia: candidate.graphVia || '',
        recencyDays: candidate.recencyDays ?? null,
        lastUsedAt: candidate.lastUsedAt || '',
        recentEvent: candidate.recentEvent || '',
        confidence: candidate.memoryConfidence ?? null,
        memoryKind: candidate.type === 'memory' ? candidate.ref?.kind || '' : '',
      },
    }
  })

  const manifest = {
    version: CONTEXT_ENGINE_VERSION,
    engine: 'context-engine',
    query: publicUnderstanding(understanding),
    budget: {
      totalTokens: cfg.totalTokens,
      maxItemTokens: cfg.maxItemTokens,
      maxItems: cfg.maxItems,
      maxGraphHops: cfg.maxGraphHops,
      minQueryScore: cfg.minQueryScore,
      minMemoryConfidence: cfg.minMemoryConfidence,
    },
    tokens: usedTokens,
    totalTokens: usedTokens,
    items: items.slice(0, MAX_MANIFEST_ITEMS).map((item) => ({
      id: item.id,
      type: item.type,
      title: item.title,
      path: item.path,
      score: item.score,
      tokens: item.tokens,
      why: item.why,
    })),
    counts: {
      candidates: counts.candidates,
      selected: selected.length,
      note: selectedCounts.note,
      seed: selectedCounts.seed,
      experience: selectedCounts.experience,
      card: selectedCounts.card,
      memory: selectedCounts.memory,
      graph: items.filter((item) => item.why.graphDistance > 0).length,
    },
    coverage: {
      terms: coveredTerms.slice(0, 20),
      matched: coveredTerms.length,
      total: coverageTerms.length,
      ratio: coverageTerms.length ? round(coveredTerms.length / coverageTerms.length, 2) : 0,
    },
    dropped: dropped
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, 8),
  }

  return { query: understanding, items, manifest }
}

/**
 * 把检索结果压成一段可直接注入 system 的文本（可选便捷函数）。
 * buildSystemBounded 目前按 section 渲染，因此不强制使用它。
 */
export function renderRetrieval(retrieval) {
  const items = Array.isArray(retrieval?.items) ? retrieval.items : []
  return items.map((item) => item.fragment).filter(Boolean).join('\n\n')
}