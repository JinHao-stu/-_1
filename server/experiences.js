'use strict'

// 经验卡本地存储：捕获 → 候选 → 发布/退休，全部基于本机真实反馈。
// 没有账号体系，因此不伪造任何跨用户数字；导入卡一律回到 candidate 重新验证。

const { readJSONStrict, writeJSON } = require('./store')

const FILE = 'experiences.json'
const PROTOCOL = 'coisle.experience-pack/v1'
const DEFAULT_LICENSE = 'CC BY-SA 4.0'
const LOCAL_AUTHOR = '本地用户'
const STATUSES = new Set(['draft', 'candidate', 'published', 'retired', 'seed'])

function nowISO() {
  return new Date().toISOString()
}

function uid(prefix = 'exp') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function str(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max)
}

function num(value) {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
}

function seedCards() {
  const at = nowISO()
  return [
    {
      id: 'seed_exp_pvalue',
      title: 'p 值不是「原假设为真」的概率',
      domain: '统计推断',
      trigger: '看到 p 值，直接把它当成原假设成立的概率',
      misconception: 'p = 0.03 ⇒ 原假设只有 3% 的可能性为真',
      solution: '把 p 值读成条件概率：在原假设为真的前提下，出现当前或更极端结果的概率。先问「数据有多反常」，再谈显著。',
      counterExample: '抛 10 次硬币出现 9 次正面，p≈0.02——但这不说明「硬币公平」只有 2% 的概率为真。',
      boundary: '仅适用于频率学派框架；贝叶斯后验概率是另一套语言，不能混用。',
      author: 'COISLE 种子库',
      license: DEFAULT_LICENSE,
      source: '官方种子',
      status: 'seed',
      version: 1,
      validations: 0,
      positiveFeedback: 0,
      importedFrom: null,
      createdAt: at,
      updatedAt: at,
    },
    {
      id: 'seed_exp_rolle',
      title: '罗尔定理：先验三条件，再动笔',
      domain: '考研数学',
      trigger: '见到「存在 ξ 使 f′(ξ)=0」就直接求导',
      misconception: '忽略闭区间连续、开区间可导、端点等值三个前提',
      solution: '口诀「闭连开导端等值」：三条件逐条打勾，再构造辅助函数。',
      counterExample: 'f(x)=x 在 [0,1] 上端点不等值：罗尔定理不适用，但拉格朗日中值定理可用。',
      boundary: '仅适用于闭区间场景；开区间需广义罗尔并另加条件。',
      author: 'COISLE 种子库',
      license: DEFAULT_LICENSE,
      source: '官方种子',
      status: 'seed',
      version: 1,
      validations: 0,
      positiveFeedback: 0,
      importedFrom: null,
      createdAt: at,
      updatedAt: at,
    },
  ]
}

function normalizeCard(raw) {
  const at = nowISO()
  const status = STATUSES.has(raw?.status) ? raw.status : 'candidate'
  return {
    id: str(raw?.id, 80) || uid(),
    title: str(raw?.title, 300),
    domain: str(raw?.domain, 80),
    trigger: str(raw?.trigger, 2000),
    misconception: str(raw?.misconception, 2000),
    solution: str(raw?.solution, 4000),
    counterExample: str(raw?.counterExample, 2000),
    boundary: str(raw?.boundary, 2000),
    author: str(raw?.author, 160) || LOCAL_AUTHOR,
    license: str(raw?.license, 120) || DEFAULT_LICENSE,
    source: str(raw?.source, 80) || '本地',
    status,
    version: Math.max(1, num(raw?.version) || 1),
    validations: num(raw?.validations),
    positiveFeedback: num(raw?.positiveFeedback),
    importedFrom: raw?.importedFrom ? str(raw.importedFrom, 300) : null,
    createdAt: raw?.createdAt || at,
    updatedAt: raw?.updatedAt || at,
  }
}

function load() {
  let data = readJSONStrict(FILE)
  if (!data) {
    data = { cards: seedCards() }
    writeJSON(FILE, data)
  }
  if (!Array.isArray(data.cards)) data.cards = []
  data.cards = data.cards.map(normalizeCard)
  return data
}

function save(data) {
  writeJSON(FILE, data)
}

function list() {
  return load().cards
}

function create(input = {}) {
  const title = str(input.title, 300)
  const solution = str(input.solution, 4000)
  if (!title) throw new Error('经验卡标题不能为空')
  if (!solution) throw new Error('经验卡解法不能为空')
  const data = load()
  const at = nowISO()
  const card = normalizeCard({
    id: uid(),
    title,
    domain: input.domain,
    trigger: input.trigger,
    misconception: input.misconception,
    solution,
    counterExample: input.counterExample,
    boundary: input.boundary,
    author: input.author || LOCAL_AUTHOR,
    license: input.license || DEFAULT_LICENSE,
    source: '本地',
    // 新卡先进入候选池；只有真实反馈达到门槛才发布
    status: input.status === 'draft' ? 'draft' : 'candidate',
    version: 1,
    validations: 0,
    positiveFeedback: 0,
    importedFrom: null,
    createdAt: at,
    updatedAt: at,
  })
  data.cards.unshift(card)
  save(data)
  return card
}

const CONTENT_FIELDS = [
  ['title', 300], ['domain', 80], ['trigger', 2000], ['misconception', 2000],
  ['solution', 4000], ['counterExample', 2000], ['boundary', 2000], ['license', 120],
]

function update(id, patch = {}) {
  const data = load()
  const card = data.cards.find((c) => c.id === id)
  if (!card) throw new Error('经验卡不存在')
  if (card.status === 'seed') throw new Error('官方种子卡不可编辑')
  for (const [field, max] of CONTENT_FIELDS) {
    if (patch[field] !== undefined) {
      const next = str(patch[field], max)
      if ((field === 'title' || field === 'solution') && !next) throw new Error(`${field === 'title' ? '标题' : '解法'}不能为空`)
      card[field] = next
    }
  }
  // 允许手动在 draft / candidate / published / retired 之间流转，但不允许伪造 seed
  if (patch.status !== undefined && patch.status !== 'seed' && STATUSES.has(patch.status)) {
    card.status = patch.status
  }
  card.version = Math.max(1, num(card.version) || 1) + 1
  card.updatedAt = nowISO()
  save(data)
  return card
}

function remove(id) {
  const data = load()
  const card = data.cards.find((c) => c.id === id)
  if (!card) throw new Error('经验卡不存在')
  if (card.status === 'seed') throw new Error('官方种子卡不可删除')
  data.cards = data.cards.filter((c) => c.id !== id)
  save(data)
  return { deleted: true }
}

function feedback(id, helpful) {
  const data = load()
  const card = data.cards.find((c) => c.id === id)
  if (!card) throw new Error('经验卡不存在')
  const help = Boolean(helpful)
  card.validations = num(card.validations) + 1
  if (help) card.positiveFeedback = num(card.positiveFeedback) + 1

  const ratio = card.validations > 0 ? card.positiveFeedback / card.validations : 0
  if (card.status !== 'seed' && card.status !== 'draft' && card.validations >= 3) {
    if (ratio >= 0.6) card.status = 'published'
    else if (ratio < 0.4) card.status = 'retired'
    // 0.4–0.6 之间保持原状态，继续收集反馈
  }
  card.updatedAt = nowISO()
  save(data)
  return card
}

function normalizeKeyPart(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[\p{P}\p{S}]/gu, '')
}

function dedupeKey(title, solution) {
  return `${normalizeKeyPart(title)}|${normalizeKeyPart(solution)}`
}

function importPack(payload = {}) {
  const pack = payload && payload.pack ? payload.pack : payload
  if (!pack || typeof pack !== 'object') throw new Error('导入包为空或格式不正确')
  if (pack.protocol !== PROTOCOL) throw new Error(`不支持的导入协议：需要 ${PROTOCOL}`)
  const incoming = Array.isArray(pack.cards) ? pack.cards : []
  if (!incoming.length) return { added: 0, skipped: 0 }

  const data = load()
  const seen = new Set(data.cards.map((c) => dedupeKey(c.title, c.solution)))
  const at = nowISO()
  const origin = [str(pack.author, 160) || '未知作者', str(pack.exportedAt, 80) || '未知时间'].join(' · ')
  let added = 0
  let skipped = 0

  for (const raw of incoming) {
    const title = str(raw?.title, 300)
    const solution = str(raw?.solution, 4000)
    if (!title || !solution) {
      skipped += 1
      continue
    }
    const key = dedupeKey(title, solution)
    if (seen.has(key)) {
      skipped += 1
      continue
    }
    seen.add(key)
    const card = normalizeCard({
      id: uid('imp'),
      title,
      domain: raw?.domain,
      trigger: raw?.trigger,
      misconception: raw?.misconception,
      solution,
      counterExample: raw?.counterExample,
      boundary: raw?.boundary,
      author: raw?.author || '未知作者',
      license: raw?.license || DEFAULT_LICENSE,
      source: 'imported',
      // 导入不等于可信：回到候选池，用本机反馈重新验证
      status: 'candidate',
      version: 1,
      validations: 0,
      positiveFeedback: 0,
      importedFrom: origin,
      createdAt: at,
      updatedAt: at,
    })
    data.cards.unshift(card)
    added += 1
  }

  if (added > 0) save(data)
  return { added, skipped }
}

function exportPack() {
  const data = load()
  const cards = data.cards
    .filter((c) => ['published', 'seed', 'candidate'].includes(c.status))
    .map((c) => ({
      id: c.id,
      title: c.title,
      domain: c.domain,
      trigger: c.trigger,
      misconception: c.misconception,
      solution: c.solution,
      counterExample: c.counterExample,
      boundary: c.boundary,
      author: c.author,
      license: c.license,
      source: c.source,
      status: c.status,
      version: c.version,
      validations: c.validations,
      positiveFeedback: c.positiveFeedback,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }))
  return {
    protocol: PROTOCOL,
    version: 1,
    exportedAt: nowISO(),
    author: 'local-user',
    cards,
  }
}

function desensitize(input) {
  let text = String(input == null ? '' : input)
  const removed = { emails: 0, phones: 0, ids: 0 }

  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, () => {
    removed.emails += 1
    return '[邮箱]'
  })
  text = text.replace(/(?<!\d)(?:\d{17}[\dXx]|\d{15}|\d{16,19})(?!\d)/g, () => {
    removed.ids += 1
    return '[证件号]'
  })
  text = text.replace(/(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g, () => {
    removed.phones += 1
    return '[手机号]'
  })
  text = text.replace(/(?<!\d)0\d{2,3}[- ]?\d{7,8}(?!\d)/g, () => {
    removed.phones += 1
    return '[座机号]'
  })

  return {
    text,
    removed,
    note: '基础脱敏仅覆盖邮箱、手机号与 15–19 位证件类长数字；姓名、地址、机构等请自行检查。',
  }
}

module.exports = {
  FILE,
  PROTOCOL,
  load,
  list,
  create,
  update,
  remove,
  feedback,
  importPack,
  exportPack,
  desensitize,
}