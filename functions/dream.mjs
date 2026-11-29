// 梦境联想：从相距较远、位于不同文件夹的两个概念出发，生成「如果把它们放在一起会怎样」的
// 可检验假设。取样是确定性的（同一天同一知识库得到同一组），生成最多调用一次模型；
// 没有模型时使用规则模板。输出永远不是事实，只是待验证的种子。
// 纯函数模块：云端与本地共用，不直接读写存储。

export const DREAM_VERSION = 1
export const DREAM_HYPOTHESES = 3
const MAX_NOTES = 140
const MAX_DEPTH = 7

function text(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function baseName(rel) {
  const parts = String(rel || '').split('/')
  return parts[parts.length - 1].replace(/\.md$/i, '')
}

function dirName(rel) {
  const index = String(rel || '').lastIndexOf('/')
  return index < 0 ? '' : String(rel).slice(0, index)
}

function keyOf(value) {
  return String(value || '').trim().toLowerCase().replace(/\\/g, '/').replace(/\.md$/i, '')
}

function localDateKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function seedToInt(seed) {
  const value = String(seed || localDateKey())
  let hash = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed) {
  let state = seed >>> 0
  return function next() {
    state = (state + 0x6D2B79F5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function normalizeDreamNotes(input) {
  const list = Array.isArray(input) ? input : []
  const seen = new Set()
  const notes = []
  for (const note of list) {
    const path = String(note?.path || '').replace(/\\/g, '/').trim()
    if (!path || seen.has(path) || path.split('/').some((part) => part.startsWith('.'))) continue
    seen.add(path)
    notes.push({
      path,
      title: text(note?.title || note?.name || baseName(path), 120) || baseName(path),
      folder: text(note?.folder == null ? dirName(path) : note.folder, 120),
      tags: (Array.isArray(note?.tags) ? note.tags : []).map((tag) => text(tag, 40)).filter(Boolean).slice(0, 8),
      links: (Array.isArray(note?.links) ? note.links : [])
        .map((link) => ({ target: text(link?.target, 160), resolvedPath: text(link?.resolvedPath, 300) }))
        .filter((link) => link.target || link.resolvedPath),
      excerpt: text(note?.body || note?.content || note?.excerpt || '', 200),
    })
  }
  notes.sort((a, b) => a.path.localeCompare(b.path, 'zh'))
  return notes
}

function buildGraph(notes) {
  const byPath = new Map()
  const byAlias = new Map()
  for (const note of notes) {
    byPath.set(keyOf(note.path), note)
    const nameKey = keyOf(baseName(note.path))
    if (nameKey && !byAlias.has(nameKey)) byAlias.set(nameKey, [])
    if (nameKey) byAlias.get(nameKey).push(note)
    const titleKey = keyOf(note.title)
    if (titleKey && !byAlias.has(titleKey)) byAlias.set(titleKey, [])
    if (titleKey) byAlias.get(titleKey).push(note)
  }
  const resolve = (link) => {
    if (link.resolvedPath && byPath.has(keyOf(link.resolvedPath))) return byPath.get(keyOf(link.resolvedPath))
    const target = keyOf(link.target)
    if (!target) return null
    if (byPath.has(target)) return byPath.get(target)
    const hits = byAlias.get(target)
    return hits && hits.length === 1 ? hits[0] : null
  }
  const adjacency = new Map(notes.map((note) => [note.path, new Set()]))
  for (const note of notes) {
    for (const link of note.links) {
      const target = resolve(link)
      if (!target || target.path === note.path) continue
      adjacency.get(note.path)?.add(target.path)
      adjacency.get(target.path)?.add(note.path)
    }
  }
  return { adjacency, resolve }
}

export function dreamDistance(adjacency, start, goal, maxDepth = MAX_DEPTH) {
  if (start === goal) return 0
  if (!adjacency.has(start) || !adjacency.has(goal)) return null
  const queue = [[start, 0]]
  const seen = new Set([start])
  while (queue.length) {
    const [current, depth] = queue.shift()
    if (depth >= maxDepth) continue
    for (const next of adjacency.get(current) || []) {
      if (next === goal) return depth + 1
      if (!seen.has(next)) {
        seen.add(next)
        queue.push([next, depth + 1])
      }
    }
  }
  return null
}

function shuffle(list, rng) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

function pairPublic(note) {
  return {
    path: note.path,
    title: note.title,
    folder: note.folder,
    tags: note.tags.slice(0, 5),
    excerpt: note.excerpt,
  }
}

/**
 * 确定性取样：同一 seed + 同一知识库 → 同一组候选。
 * 优先距离 ≥ minDistance 且不同文件夹；不足时依次放宽到 2、1。
 */
export function pickDreamPairs(input, { count = DREAM_HYPOTHESES, seed = '', minDistance = 3 } = {}) {
  const notes = normalizeDreamNotes(input)
  if (notes.length < 2) return []
  const rng = mulberry32(seedToInt(seed || localDateKey()))
  const pool = shuffle(notes, rng).slice(0, MAX_NOTES)
  const { adjacency } = buildGraph(pool)
  const wanted = Math.max(1, Math.min(DREAM_HYPOTHESES, Number(count) || DREAM_HYPOTHESES))

  for (const threshold of [minDistance]) {
    const candidates = []
    for (let i = 0; i < pool.length; i += 1) {
      for (let j = i + 1; j < pool.length; j += 1) {
        const a = pool[i]
        const b = pool[j]
        if (a.folder === b.folder) continue
        const distance = dreamDistance(adjacency, a.path, b.path)
        if (distance !== null && distance < threshold) continue
        candidates.push({ a, b, distance })
      }
    }
    if (!candidates.length) continue
    const shuffled = shuffle(candidates, mulberry32(seedToInt(`${seed || localDateKey()}|${threshold}`)))
    const chosen = []
    const used = new Set()
    for (const pair of shuffled) {
      if (used.has(pair.a.path) || used.has(pair.b.path)) continue
      chosen.push(pair)
      used.add(pair.a.path)
      used.add(pair.b.path)
      if (chosen.length >= wanted) break
    }
    if (chosen.length) {
      return chosen.map((pair) => ({
        a: pairPublic(pair.a),
        b: pairPublic(pair.b),
        distance: Number.isFinite(pair.distance) ? pair.distance : null,
        connected: Number.isFinite(pair.distance),
        key: `${pair.a.path}|${pair.b.path}`,
      }))
    }
  }
  return []
}

const FALLBACK_ANGLES = [
  {
    title: (a, b) => `${a} × ${b}：机制迁移`,
    text: (a, b) => `如果把「${a}」里的核心机制直接搬到「${b}」的场景，哪些假设会保留，哪些会立刻失效？`,
    experiment: (a, b) => `分别写下「${a}」和「${b}」的一条核心假设；只改一个条件，做一次最小对照，看结论是否还成立。`,
    query: (a, b) => `"${a}" "${b}" 交叉 研究`,
  },
  {
    title: (a, b) => `${a} × ${b}：反直觉的共同点`,
    text: (a, b) => `「${a}」和「${b}」各自最反直觉的一点，会不会是同一个错误的两面？`,
    experiment: (a, b) => `各找「${a}」与「${b}」中的一个反例，检查它们是否指向同一种边界条件。`,
    query: (a, b) => `"${a}" "${b}" 反例 边界`,
  },
  {
    title: (a, b) => `${a} × ${b}：方法借用`,
    text: (a, b) => `如果把「${a}」的方法当成检验「${b}」的实验设计，最先被推翻的假设是什么？`,
    experiment: (a, b) => `从「${a}」借一个可观察指标，为「${b}」设计一次 15 分钟内能跑完的小实验或检索。`,
    query: (a, b) => `"${a}" method "${b}" application`,
  },
]

export function dreamFallbackHypotheses(pairs, limit = DREAM_HYPOTHESES) {
  if (!Array.isArray(pairs) || !pairs.length) return []
  const out = []
  for (let i = 0; i < Math.max(1, Math.min(DREAM_HYPOTHESES, Number(limit) || DREAM_HYPOTHESES)); i += 1) {
    const pair = pairs[i % pairs.length]
    const angle = FALLBACK_ANGLES[i % FALLBACK_ANGLES.length]
    const a = pair.a.title
    const b = pair.b.title
    out.push({
      id: `dream_${i + 1}`,
      pairIndex: i % pairs.length,
      title: text(angle.title(a, b), 120),
      text: text(angle.text(a, b), 600),
      experiment: text(angle.experiment(a, b), 400),
      query: text(angle.query(a, b), 200),
      sources: [pair.a, pair.b].map((note) => ({ path: note.path, title: note.title })),
      confidence: 'low',
      angle: i % FALLBACK_ANGLES.length,
    })
  }
  return out
}

export function buildDreamPrompt(pairs) {
  const system = [
    '你是联想型研究伙伴，任务是把两个相距很远的笔记概念放在一起，提出可检验的新问题。',
    '硬规则：',
    '- 只依据下面给出的笔记标题、标签与短摘要；不得编造笔记里没有的内容。',
    '- 每条假设都必须能被检索或一个小实验证伪，写清验证方法。',
    '- 不要声称假设已经成立；语气是「如果……会怎样」。',
    '- 只输出严格 JSON，不要输出 JSON 以外的文字。',
  ].join('\n')
  const blocks = pairs.map((pair, index) => [
    `### 组合 ${index}`,
    `A：${pair.a.title}（${pair.a.path}）`,
    `A 标签：${pair.a.tags.join('、') || '无'}；A 摘要：${pair.a.excerpt || '（无）'}`,
    `B：${pair.b.title}（${pair.b.path}）`,
    `B 标签：${pair.b.tags.join('、') || '无'}；B 摘要：${pair.b.excerpt || '（无）'}`,
    pair.distance == null ? '图谱距离：暂无直接连接' : `图谱距离：${pair.distance}`,
  ].join('\n')).join('\n\n')
  const user = [
    blocks,
    '',
    `请给出最多 ${DREAM_HYPOTHESES} 条假设，输出：`,
    '{"hypotheses":[{"pairIndex":0,"title":"不超过 24 字","text":"如果把它们放在一起会怎样，1–3 句","experiment":"可在 15 分钟内完成的小实验或核验步骤","query":"建议的检索式","confidence":"low|medium"}]}',
    'pairIndex 必须是上面组合的编号；同一条假设的 sources 会由服务端按 pairIndex 绑定，不需要你输出。',
  ].join('\n')
  return { system, messages: [{ role: 'user', content: user }] }
}

function extractJson(value) {
  const source = String(value || '')
  const start = source.indexOf('{')
  if (start < 0) return null
  for (let end = source.lastIndexOf('}'); end > start; end = source.lastIndexOf('}', end - 1)) {
    const slice = source.slice(start, end + 1)
    try { return JSON.parse(slice) } catch { /* keep shrinking */ }
    if (end < 0) break
  }
  return null
}

export function normalizeDreamHypotheses(input, pairs, limit = DREAM_HYPOTHESES) {
  const raw = Array.isArray(input) ? input : Array.isArray(input?.hypotheses) ? input.hypotheses : []
  if (!Array.isArray(pairs) || !pairs.length) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const pairIndex = Math.max(0, Math.min(pairs.length - 1, Math.round(Number(item.pairIndex) || 0)))
    const pair = pairs[pairIndex]
    const body = text(item.text || item.hypothesis, 600)
    if (!body || seen.has(body)) continue
    seen.add(body)
    out.push({
      id: `dream_h_${out.length + 1}`,
      pairIndex,
      title: text(item.title || `${pair.a.title} × ${pair.b.title}`, 120),
      text: body,
      experiment: text(item.experiment || item.test, 400)
        || `从「${pair.a.title}」与「${pair.b.title}」各取一条核心假设，只改一个条件做最小对照，看结论是否仍然成立。`,
      query: text(item.query || item.searchQuery, 200)
        || `"${pair.a.title}" "${pair.b.title}" 交叉 研究`,
      sources: [pair.a, pair.b].map((note) => ({ path: note.path, title: note.title })),
      confidence: item.confidence === 'medium' ? 'medium' : 'low',
    })
    if (out.length >= limit) break
  }
  return out
}

/**
 * 生成梦境联想。
 * callModel: async ({system, messages, temperature, maxTokens}) => string
 */

/** 用户手动选择两个概念：构造一个 pair，交给 runDream 生成假设。 */
export function buildDreamPair(aKey, bKey, notes) {
  const list = normalizeDreamNotes(notes)
  const pick = (key) => {
    const needle = String(key || '').trim().toLowerCase()
    if (!needle) return null
    return list.find((note) => String(note.title || '').toLowerCase() === needle)
      || list.find((note) => String(note.path || '').toLowerCase() === needle)
      || list.find((note) => String(note.path || '').toLowerCase().endsWith(`/${needle}.md`))
      || list.find((note) => String(note.title || '').toLowerCase().includes(needle))
      || null
  }
  const a = pick(aKey)
  const b = pick(bKey)
  if (!a || !b || a.path === b.path) return null
  return { a: pairPublic(a), b: pairPublic(b), distance: null, connected: false, key: `${a.path}|${b.path}` }
}

export async function runDream({ notes, seed = '', pairs = null, callModel = null, limit = DREAM_HYPOTHESES } = {}) {
  const picked = Array.isArray(pairs) && pairs.length ? pairs : pickDreamPairs(notes, { count: limit, seed })
  if (!picked.length) {
    return {
      pairs: [],
      hypotheses: [],
      fallback: false,
      reason: '笔记太少，或所有笔记都在同一文件夹、彼此距离过近。先写几篇不同主题的笔记再来。',
      generatedAt: new Date().toISOString(),
      seed: String(seed || localDateKey()),
    }
  }
  let fallbackReason = ''
  if (typeof callModel === 'function') {
    try {
      const prompt = buildDreamPrompt(picked)
      const raw = String(await callModel({ ...prompt, temperature: 0.7, maxTokens: 1100 }) || '')
      const normalized = normalizeDreamHypotheses(extractJson(raw), picked, limit)
      if (normalized.length) {
        return {
          pairs: picked,
          hypotheses: normalized,
          fallback: false,
          generatedAt: new Date().toISOString(),
          seed: String(seed || localDateKey()),
          reason: '',
        }
      }
      fallbackReason = '模型输出不是可用的结构化假设，已改用规则模板。'
    } catch (error) {
      fallbackReason = `模型调用失败（${String(error?.message || error).slice(0, 120)}），已改用规则模板。`
    }
  } else {
    fallbackReason = '未配置模型，使用规则模板生成。'
  }
  return {
    pairs: picked,
    hypotheses: dreamFallbackHypotheses(picked, limit),
    fallback: true,
    reason: fallbackReason,
    generatedAt: new Date().toISOString(),
    seed: String(seed || localDateKey()),
  }
}