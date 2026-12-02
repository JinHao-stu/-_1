/**
 * COISLE v7 · 组装层（assembly）—— 自包含纯函数模块
 * ------------------------------------------------------------
 * 职责：主链「Lead 委派 worker → 收回论断—证据包 → 合成终稿 → 独立查证盖戳」中
 *   合成终稿这一步的确定性组装：
 *   - 证据分级（L0 摘要 / L1 span / L2 段落窗口 / L3 全文）与预算内裁剪（fitEvidence）；
 *   - 按节生成引用白名单（buildWritingPlan），未登记 evidenceId 直接拒；
 *   - 从文本确定性抽取事实原子（extractFactAtoms）；
 *   - 引用守恒校验（verifyCitationConservation）：合成稿里新冒出来的原子若无查证戳，
 *     一律降级为「推论」（markInference），不许冒充已证实事实；
 *   - 多来源冲突并列合并（mergeConflicts）：不平均、不投票、不去弱留强；
 *   - 总装（assemble）：缺证显式标 unverified，unsupported 非空即阻断交付。
 * 要堵住的三个漏洞：
 *   1) worker 只回传摘要：L0 与截断证据不得作为一条主张的唯一支撑
 *      （isSoleSupportEligible），截断必须记 truncatedAt，让下游看得见信息丢失；
 *   2) 事实校验逃逸：每条原子单独过戳 ≠ 拼出来的段落过戳。拼接会产生新推论、
 *      新数字组合，所以终稿必须重新抽原子、与盖戳原子逐一对账；
 *   3) 伪共识：同一主张多来源不一致时静默平均就是造假共识。冲突只能并列展示；
 *      去重按 evidenceId 而不是文本相似度——措辞不同但同源不算互相印证。
 * 不做的事：不发网络请求、不读写文件、不调模型、不写事件账本、无模块级可变状态。
 *   所有输入按不可信处理：先防御式归一化再计算，长度上限见本文件常量；
 *   任何畸形输入降级为确定性的保守结果，绝不向调用方抛未捕获异常。
 */

/* ------------------------------ 常量 ------------------------------ */

export const EVIDENCE_TIERS = Object.freeze(['L0', 'L1', 'L2', 'L3'])
/** L2 段落窗口默认字数：够放一段完整语境，又不至于把全文塞进预算。 */
export const DEFAULT_WINDOW_CHARS = 900
export const MAX_EXCERPT_CHARS = 20000
export const MAX_SECTION_TEXT = 20000
export const MAX_BUDGET_CHARS = 100000
export const MAX_SECTIONS = 64
export const MAX_EVIDENCE_ITEMS = 128
export const MAX_STAMPED_ATOMS = 512
export const MAX_CLAIMS = 256
export const MAX_FACT_ATOMS = 256
/** 各 tier 被完整承载所需的最低预算字数（低于它只能选更省的 tier）。 */
export const TIER_MIN_BUDGET = Object.freeze({ L0: 0, L1: 160, L2: DEFAULT_WINDOW_CHARS, L3: DEFAULT_WINDOW_CHARS })

/* --------------------------- 归一化工具 --------------------------- */

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const int = (value, fallback) => {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) ? n : fallback
}
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
// 非标量输入统一压成数组：单值包一层，对象/垃圾不崩。
const list = (value) => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value])
/** 原子对账用的稳定 key：小写、去空白，不做语义归一（语义归一会引入不确定性）。 */
export const factKey = (kind, raw) => `${kind}:${String(raw ?? '').toLowerCase().replace(/\s+/g, '').slice(0, 300)}`
const splitSentences = (body) => body
  .split(/(?<=[。！？!?])|(?<=[.!?])(?=\s)|\n+/u)
  .map((s) => s.trim())
  .filter((s) => s.length >= 2)
  .slice(0, 512)

/* --------------------------- 证据 tier 选择 --------------------------- */

/**
 * 确定性选 tier：预算能装下哪级就用哪级。
 * mustQuote 时禁选 L0——纯摘要复述正是漏洞 1 的源头，宁可超预算也给出最短 span。
 * fullTextChars 未知（0）时 L3 不可选：全文只能「按需」，不能默认拉。
 */
export function pickEvidenceTier({ budgetChars, mustQuote = false, fullTextChars = 0 } = {}) {
  const b = clamp(int(budgetChars, 0), 0, MAX_BUDGET_CHARS)
  const full = clamp(int(fullTextChars, 0), 0, MAX_EXCERPT_CHARS)
  if (full > 0 && b >= TIER_MIN_BUDGET.L3 && b >= full) return 'L3'
  if (b >= DEFAULT_WINDOW_CHARS) return 'L2'
  if (b >= TIER_MIN_BUDGET.L1) return 'L1'
  return mustQuote === true ? 'L1' : 'L0'
}

function normalizeEvidenceItem(raw, index) {
  const item = raw && typeof raw === 'object' ? raw : { summary: raw }
  return {
    id: text(item.id ?? item.evidenceId, 100) || `ev${index + 1}`,
    summary: text(item.summary ?? item.abstract, 400),
    span: text(item.span ?? item.spanText ?? item.quote, 1200),
    window: text(item.window ?? item.paragraph ?? item.excerpt, MAX_EXCERPT_CHARS),
    fullText: text(item.fullText ?? item.text, MAX_EXCERPT_CHARS),
    claim: text(item.claim ?? item.statement, 500),
    value: text(item.value ?? '', 200),
  }
}

/** 证据列表 → id 索引；重复登记以第一条为准（先到先得，结果可复现）。 */
export function normalizeEvidence(input) {
  const out = new Map()
  list(input).slice(0, MAX_EVIDENCE_ITEMS).forEach((raw, index) => {
    const item = normalizeEvidenceItem(raw, index)
    if (!out.has(item.id)) out.set(item.id, item)
  })
  return out
}

/** 被截断或只有 L0 摘要的证据，不得作为一条主张的唯一支撑（漏洞 1 的硬规则）。 */
export function isSoleSupportEligible(support) {
  if (!support || typeof support !== 'object') return false
  const id = text(support.id, 100)
  if (!id) return false
  if (support.truncatedAt !== null && support.truncatedAt !== undefined) return false
  if (support.tier === 'L0') return false
  return true
}

/** 按预算把一条证据裁成 excerpt；截断时记 truncatedAt（截断点字符下标）。 */
export function fitEvidence(rawEvidence, { budgetChars, mustQuote = false } = {}) {
  const item = normalizeEvidenceItem(rawEvidence, 0)
  const fullTextChars = item.fullText.length
  const tier = pickEvidenceTier({ budgetChars, mustQuote, fullTextChars })
  const sourceFor = {
    L0: item.summary || item.span || item.window || item.fullText,
    L1: item.span || item.window || item.fullText,
    L2: item.window || item.fullText || item.span,
    L3: item.fullText || item.window,
  }[tier] || ''
  const cap = clamp(int(budgetChars, 0), 0, MAX_EXCERPT_CHARS)
  const excerpt = sourceFor.slice(0, cap)
  return {
    id: item.id,
    tier,
    excerpt,
    truncatedAt: sourceFor.length > excerpt.length ? excerpt.length : null,
    sourceChars: sourceFor.length,
  }
}

/* --------------------------- 写作计划 --------------------------- */

/** 接受 Set / Map / 数组 / 数组里的标量或对象，取出已登记 id 集合。 */
function registeredIds(index) {
  if (index instanceof Set) return index
  if (index instanceof Map) return new Set(index.keys())
  return new Set(
    list(index)
      .map((item) => (item && typeof item === 'object' ? text(item.id ?? item.evidenceId, 100) : text(item, 100)))
      .filter(Boolean),
  )
}

/**
 * 节 → 该节允许引用的 evidenceId 白名单。
 * 只放行已登记 id：未登记的引用在计划层就拒掉，不留到正文里靠模型圆场。
 */
export function buildWritingPlan(sections, evidenceIndex) {
  try {
    const registered = registeredIds(evidenceIndex)
    const used = new Set()
    const plan = list(sections).slice(0, MAX_SECTIONS).map((raw, index) => {
      const section = raw && typeof raw === 'object' ? raw : { title: raw }
      let id = text(section.id ?? section.sectionId, 100) || `s${index + 1}`
      while (used.has(id)) id = `${id}_` // 撞号顺延，保证块 id 唯一且可复现
      used.add(id)
      const wanted = [...new Set(list(section.evidenceIds ?? section.evidence)
        .map((item) => (item && typeof item === 'object' ? text(item.id ?? item.evidenceId, 100) : text(item, 100)))
        .filter(Boolean))]
      return {
        id,
        title: text(section.title, 200),
        allowed: wanted.filter((eid) => registered.has(eid)),
        rejected: wanted.filter((eid) => !registered.has(eid)),
      }
    })
    const unknownRefs = plan.flatMap((p) => p.rejected.map((eid) => ({ sectionId: p.id, evidenceId: eid })))
    return { ok: unknownRefs.length === 0, plan, unknownRefs }
  } catch {
    return { ok: false, plan: [], unknownRefs: [{ sectionId: '', evidenceId: '', reason: 'PLAN_INPUT_UNREADABLE' }] }
  }
}

/* --------------------------- 事实原子抽取 --------------------------- */

// 顺序即优先级：同起点同长度时排前的 pattern 胜出（如 percent 吞掉 number）。
// 数字类 pattern 前面加 (?<![A-Za-z0-9_.]) 负向断言：
// 否则引用标记 [e1]、DOI 片段里的碎片数字会被当成事实原子，制造假降级。
const ATOM_PATTERNS = [
  ['url', /https?:\/\/[^\s，。；、）)】」』\]]+/gi],
  ['doi', /\b10\.\d{4,9}\/[^\s，。；、）)】」』\]]+/g],
  ['citation', /[「『“]([^」』”\n]{4,160})[」』”]/g],
  ['year', /(?:1[89]|2[0-1])\d{2}(?=\s*年)/g],
  ['percent', /(?<![A-Za-z0-9_.])\d+(?:\.\d+)?\s*(?:%|个百分点)/g],
  ['equation', /[A-Za-z]\w{0,15}\s*=\s*[^\s,，。；;！!？?]{1,40}/g],
  ['comparison', /(?:高于|低于|超过|少于|多于|优于|劣于|大于|小于|增长|下降|上升|降低|提升|减少|达到|约|大约|接近)\s*(?:了|至|到)?\s*(?<![A-Za-z0-9_.])-?\d+(?:\.\d+)?\s*(?:%|个百分点|倍|万|亿|元|人|次|天|年|米)?/g],
  ['conclusion', /(?:因此|所以|由此可见|综上所述|结果表明|数据显示|这意味着)[^。！？\n]{2,80}/g],
  ['number', /(?<![A-Za-z0-9_.])-?\d+(?:\.\d+)?/g],
]

/**
 * 确定性抽取事实原子：按首次出现位置排序、按 key 去重、区间重叠取更长者优先。
 * 同一输入永远同一输出——这是与查证戳对账的前提，不能用模型来「理解」。
 */
export function extractFactAtoms(input) {
  try {
    const body = text(input, MAX_SECTION_TEXT)
    if (!body) return []
    const found = []
    for (let priority = 0; priority < ATOM_PATTERNS.length; priority += 1) {
      const [kind, re] = ATOM_PATTERNS[priority]
      // 每个 pattern 单独扫一遍，避免联合正则的分支顺序陷阱。
      const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
      let m
      while ((m = global.exec(body)) !== null && found.length < 600) {
        if (!m[0]) { global.lastIndex += 1; continue }
        found.push({ kind, raw: m[0].trim(), start: m.index, end: m.index + m[0].length, priority })
      }
    }
    found.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.priority - b.priority)
    const accepted = []
    const seen = new Set()
    const atoms = []
    for (const f of found) {
      if (accepted.some((s) => f.start < s.end && s.start < f.end)) continue
      const key = factKey(f.kind, f.raw)
      accepted.push(f) // 即便 key 重复也占住区间，防止后面的 number 从重叠处漏进来
      if (seen.has(key)) continue
      seen.add(key)
      atoms.push({ kind: f.kind, text: f.raw, key })
      if (atoms.length >= MAX_FACT_ATOMS) break
    }
    return atoms
  } catch {
    return []
  }
}

/* --------------------------- 引用守恒 --------------------------- */

export function markInference(sentence) {
  const s = text(sentence, 600)
  if (!s) return '（推论）'
  if (/^[（(【\[]?\s*(推论|待证|inference)/i.test(s)) return s // 已标过就不重复加，保证幂等
  return `（推论）${s}`
}

function supportsFromStamp(raw) {
  const out = []
  for (const s of list(raw.evidence).slice(0, 32)) {
    const item = s && typeof s === 'object' ? s : { id: s }
    const id = text(item.id ?? item.evidenceId, 100)
    if (!id) continue
    const truncatedRaw = item.truncatedAt
    const truncatedAt = truncatedRaw === null || truncatedRaw === undefined || truncatedRaw === '' || !Number.isFinite(Number(truncatedRaw))
      ? null
      : Math.max(0, Math.floor(Number(truncatedRaw)))
    out.push({ id, tier: EVIDENCE_TIERS.includes(item.tier) ? item.tier : '', truncatedAt })
  }
  for (const id of list(raw.evidenceIds).slice(0, 32)) {
    const t = text(id, 100)
    if (t) out.push({ id: t, tier: '', truncatedAt: null })
  }
  return out
}

/** 查证戳列表 → key 索引；戳文本里没有可抽原子时退化为整句 key 匹配。 */
export function normalizeStampedAtoms(input) {
  const map = new Map()
  list(input).slice(0, MAX_STAMPED_ATOMS).forEach((raw) => {
    const item = raw && typeof raw === 'object' ? raw : { text: raw }
    const statement = text(item.text ?? item.atom ?? item.stamped ?? item.claim, 1000)
    if (!statement) return
    const explicitKey = text(item.key, 300)
    const keys = explicitKey ? [explicitKey] : extractFactAtoms(statement).map((a) => a.key)
    const finalKeys = keys.length ? keys : [factKey('statement', statement)]
    const supports = supportsFromStamp(item)
    for (const key of finalKeys) {
      if (!map.has(key)) map.set(key, { key, supports: [] })
      map.get(key).supports.push(...supports)
    }
  })
  return map
}

/**
 * 引用守恒：对草稿重新抽原子，与盖戳原子对账（堵事实校验逃逸）。
 * - 无戳新原子 → downgraded（合成时拼出来的推论，不算已证实事实）；
 * - 有戳但唯一支撑是截断/L0 证据 → downgraded（漏洞 1）；
 * - 方括号引用了解释未登记 id → unsupported（阻断交付）。
 * evidenceIndex 传入时才做引用 id 对账；方括号 token 一律按引用 id 处理。
 */
export function verifyCitationConservation({ draft, stampedAtoms, evidenceIndex } = {}) {
  try {
    const body = text(draft, MAX_SECTION_TEXT)
    const stamps = normalizeStampedAtoms(stampedAtoms)
    const registered = evidenceIndex === undefined || evidenceIndex === null ? null : registeredIds(evidenceIndex)
    const sentences = splitSentences(body)
    const supported = []
    const downgraded = []
    const unsupported = []
    const seenAtom = new Set()
    const seenCitation = new Set()
    for (const sentence of sentences) {
      for (const atom of extractFactAtoms(sentence)) {
        if (seenAtom.has(atom.key)) continue
        seenAtom.add(atom.key)
        const stamp = stamps.get(atom.key)
        if (!stamp) {
          downgraded.push({ kind: atom.kind, atom: atom.text, key: atom.key, reason: 'unstamped-atom', sentence, marked: markInference(sentence) })
        } else if (!stamp.supports.some(isSoleSupportEligible)) {
          downgraded.push({ kind: atom.kind, atom: atom.text, key: atom.key, reason: 'ineligible-sole-support', sentence, marked: markInference(sentence) })
        } else {
          supported.push({ kind: atom.kind, atom: atom.text, key: atom.key, sentence, evidenceIds: [...new Set(stamp.supports.map((s) => s.id))] })
        }
      }
      for (const m of sentence.matchAll(/\[([A-Za-z][A-Za-z0-9_-]{0,63})\]/g)) {
        const citation = m[1]
        const cKey = `${citation}@${sentence}`
        if (seenCitation.has(cKey)) continue
        seenCitation.add(cKey)
        if (registered && !registered.has(citation)) {
          unsupported.push({ citation, sentence, reason: 'unregistered-citation' })
        }
      }
    }
    const capped = (arr) => arr.slice(0, MAX_FACT_ATOMS)
    const sDown = capped(downgraded)
    const sUnsup = capped(unsupported)
    return {
      ok: sUnsup.length === 0 && sDown.length === 0,
      supported: capped(supported),
      unsupported: sUnsup,
      downgraded: sDown,
      sentences,
    }
  } catch {
    return { ok: false, supported: [], unsupported: [], downgraded: [], sentences: [], error: 'VERIFY_INPUT_UNREADABLE' }
  }
}

/* --------------------------- 冲突合并 --------------------------- */

const normValue = (value) => String(value ?? '').toLowerCase().replace(/\s+/g, '').slice(0, 200)

/**
 * 同一主张多来源不一致 → 并列保留（conflicting + resolution:'side-by-side'）。
 * 刻意不平均、不投票、不选边：伪共识比挂出来的分歧更危险。
 * 组内去重按 evidenceId：同一证据的不同措辞只是一份支撑，不是两份。
 */
export function mergeConflicts(claims) {
  try {
    const groups = new Map()
    for (const raw of list(claims).slice(0, MAX_CLAIMS)) {
      const item = raw && typeof raw === 'object' ? raw : { claim: raw }
      const claim = text(item.claim ?? item.statement ?? item.subject, 300)
      if (!claim) continue
      const key = factKey('claim', claim)
      if (!groups.has(key)) groups.set(key, { claim, variants: [], evidenceSeen: new Set() })
      const group = groups.get(key)
      const evidenceId = text(item.evidenceId ?? item.sourceId, 100) || 'unknown'
      if (group.evidenceSeen.has(evidenceId)) continue
      group.evidenceSeen.add(evidenceId)
      group.variants.push({
        evidenceId,
        value: text(item.value, 200),
        statement: text(item.statement ?? item.claim, 500),
        source: text(item.source ?? item.url, 200),
      })
    }
    const merged = [...groups.values()].map((g) => {
      const distinctValues = [...new Set(g.variants.map((v) => normValue(v.value || v.statement)).filter(Boolean))]
      const conflicting = distinctValues.length > 1
      return {
        claim: g.claim,
        variants: g.variants,
        distinctValues,
        conflicting,
        resolution: conflicting ? 'side-by-side' : 'single',
      }
    })
    const conflicts = merged.filter((m) => m.conflicting)
    return { ok: true, merged, conflicts, conflictCount: conflicts.length, averaged: false }
  } catch {
    return { ok: false, merged: [], conflicts: [], conflictCount: 0, averaged: false, error: 'MERGE_INPUT_UNREADABLE' }
  }
}

/* --------------------------- 总装 --------------------------- */

function emptyStats(budgetChars) {
  return {
    sections: 0, atoms: 0, supported: 0, downgraded: 0, unsupported: 0,
    conflicts: 0, registeredEvidence: 0, usedEvidence: 0, truncatedEvidence: 0,
    chars: 0, budgetChars, withinBudget: true, tiers: { L0: 0, L1: 0, L2: 0, L3: 0 },
  }
}

function assembleInner({ sections, evidence, stamps, budget }) {
  const evidenceIndex = normalizeEvidence(evidence)
  const budgetChars = clamp(int(budget && typeof budget === 'object' ? budget.chars : budget, DEFAULT_WINDOW_CHARS * 3), 1, MAX_BUDGET_CHARS)
  const mustQuote = budget && typeof budget === 'object' ? budget.mustQuote === true : false
  const { plan, unknownRefs } = buildWritingPlan(sections, evidenceIndex)

  // 预算按「本节用到的证据」分摊，至少给 L1 的门槛，避免除零和 tier 抖动。
  const usedIds = [...new Set(plan.flatMap((p) => p.allowed))]
  const perEvidenceBudget = clamp(Math.floor(budgetChars / Math.max(1, usedIds.length)), 1, MAX_EXCERPT_CHARS)
  const fits = new Map()
  for (const id of usedIds) {
    const fit = fitEvidence(evidenceIndex.get(id), { budgetChars: perEvidenceBudget, mustQuote })
    fits.set(id, fit)
  }
  const truncated = [...fits.values()].filter((f) => f.truncatedAt !== null).map((f) => ({ id: f.id, tier: f.tier, truncatedAt: f.truncatedAt, sourceChars: f.sourceChars }))

  const claims = [
    ...list(sections).flatMap((raw) => (raw && typeof raw === 'object' ? list(raw.claims) : [])),
    ...[...evidenceIndex.values()].filter((e) => e.claim).map((e) => ({ claim: e.claim, value: e.value, evidenceId: e.id })),
  ]
  const conflicts = mergeConflicts(claims)

  const blocks = []
  const unsupported = unknownRefs.map((u) => ({ sectionId: u.sectionId, citation: u.evidenceId, reason: 'unregistered-evidence-ref' }))
  const stats = emptyStats(budgetChars)
  stats.registeredEvidence = evidenceIndex.size
  stats.usedEvidence = usedIds.length
  stats.truncatedEvidence = truncated.length
  stats.conflicts = conflicts.conflictCount
  for (const fit of fits.values()) if (stats.tiers[fit.tier] !== undefined) stats.tiers[fit.tier] += 1

  list(sections).slice(0, MAX_SECTIONS).forEach((raw, index) => {
    const section = raw && typeof raw === 'object' ? raw : {}
    const entry = plan[Math.min(index, plan.length - 1)] || { id: `s${index + 1}`, title: '', allowed: [], rejected: [] }
    const draft = text(
      section.draft ?? section.text ?? list(section.findings).map((f) => text(f, 600)).join('。'),
      MAX_SECTION_TEXT,
    )
    // 引用对账只用本节白名单：引了别的节登记的证据，也算越界引用。
    const check = verifyCitationConservation({ draft, stampedAtoms: stamps, evidenceIndex: new Set(entry.allowed) })
    const downgradedKeys = new Set(check.downgraded.map((d) => d.sentence))
    const markedText = check.sentences.map((s) => (downgradedKeys.has(s) ? markInference(s) : s)).join('')
    const cited = [...new Set(check.unsupported.map((u) => u.citation))]
      .concat([...draft.matchAll(/\[([A-Za-z][A-Za-z0-9_-]{0,63})\]/g)].map((m) => m[1]).filter((id) => entry.allowed.includes(id)))
    for (const u of check.unsupported) unsupported.push({ sectionId: entry.id, citation: u.citation, sentence: u.sentence, reason: u.reason })
    stats.atoms += check.supported.length + check.downgraded.length
    stats.supported += check.supported.length
    stats.downgraded += check.downgraded.length
    stats.chars += markedText.length
    blocks.push({
      sectionId: entry.id,
      title: entry.title,
      text: draft,
      markedText,
      evidenceIds: [...new Set(cited)],
      allowedEvidenceIds: entry.allowed,
      unverified: check.downgraded.map((d) => ({ atom: d.atom, reason: d.reason })),
      // 缺证不冒充已证：有越界/未登记引用即 unverified 且阻断交付。
      status: check.unsupported.length ? 'blocked' : check.downgraded.length ? 'with-inferences' : draft ? 'verified' : 'empty',
    })
  })

  stats.sections = blocks.length
  stats.unsupported = unsupported.length
  stats.withinBudget = stats.chars <= budgetChars
  return {
    ok: unsupported.length === 0,
    canDeliver: unsupported.length === 0,
    blocks,
    unsupported: unsupported.slice(0, MAX_FACT_ATOMS),
    conflicts: { merged: conflicts.merged, conflicts: conflicts.conflicts, conflictCount: conflicts.conflictCount },
    truncated,
    stats,
    note: unsupported.length
      ? '存在未登记的引用：已阻断交付，补证据或删主张，不许硬发。'
      : conflicts.conflictCount
        ? `有 ${conflicts.conflictCount} 条主张多来源不一致：并列保留，未做平均。`
        : '',
  }
}

/** 总装入口：对任何畸形输入都不抛异常，返回同一形状的保守结果。 */
export function assemble({ sections, evidence, stamps, budget } = {}) {
  try {
    return assembleInner({ sections, evidence, stamps, budget })
  } catch (error) {
    return {
      ok: false,
      canDeliver: false,
      blocks: [],
      unsupported: [{ citation: '', reason: 'ASSEMBLE_INPUT_UNREADABLE', detail: String(error?.message ?? error).slice(0, 160) }],
      conflicts: { merged: [], conflicts: [], conflictCount: 0 },
      truncated: [],
      stats: emptyStats(DEFAULT_WINDOW_CHARS),
      note: '输入无法归一化，未生成交付稿。',
    }
  }
}
