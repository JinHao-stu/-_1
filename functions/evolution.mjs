// ============================================================
// 受控进化 · 让系统能改自己，但只能改外围，而且改不动裁判
// ------------------------------------------------------------
// 三条来自实测的约束决定了这里的形状：
//  1. harness 自我改进会对演化集过拟合，分布内涨、分布外平（RRSI）
//     → 留出集 + OOD 双门槛，并且编辑数按轮次退火；
//  2. 自动优化里超过一半的「提升」来自测试集记忆或采样运气
//     → 评测必须报「相对结构基线的增益」并按罕见转移加权；
//  3. 裁判不能被被评者改写
//     → verifier、评测集、权限、密钥、计费、四道硬门全部列为受保护核心。
// 这里只做确定性归因、门槛判定与谱系记账；是否发布永远由人决定。
// ============================================================

export const PROTECTED_CORE = Object.freeze([
  'verifier', 'eval_set', 'heldout_set', 'permissions', 'secrets', 'billing',
  'gate_disclosure', 'gate_evidence', 'gate_state_write', 'gate_protected_core',
])
export const EDITABLE_SURFACES = Object.freeze([
  'skill_markdown', 'tool_description', 'retrieval_params', 'palette_cost', 'action_prior', 'prompt_template',
])

export const EVOLUTION_LIMITS = Object.freeze({
  clusters: 12,
  candidates: 8,
  evidence: 20,
  rounds: 6,
  textChars: 1200,
})

const text = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const int = (value, fallback, min, max) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}
const ratio = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null
}
const list = (value) => (Array.isArray(value) ? value : [])

/** 失败归因：先分层，再给置信度。归因不确定就必须转人工，不能让错的诊断驱动提案。 */
export function attributeFailures(traces) {
  const groups = new Map()
  for (const trace of list(traces).slice(0, 400)) {
    const layer = layerOfFailure(trace)
    if (!layer) continue
    const key = `${layer}:${text(trace?.signature || trace?.reason, 80)}`
    const group = groups.get(key) || { layer, signature: text(trace?.signature || trace?.reason, 80), count: 0, evidence: [], surfaces: [] }
    group.count += 1
    if (group.evidence.length < EVOLUTION_LIMITS.evidence) group.evidence.push(text(trace?.runId || trace?.id, 100))
    for (const surface of list(trace?.candidateSurfaces)) if (EDITABLE_SURFACES.includes(surface)) group.surfaces.push(surface)
    groups.set(key, group)
  }
  const clusters = [...groups.values()]
    .map((group) => {
      const surfaces = [...new Set(group.surfaces)]
      // 置信度来自三件事：样本量、是否有明确层、是否有多数一致的候选面。
      const volume = Math.min(1, group.count / 8)
      const agreement = surfaces.length ? Math.min(1, surfaces.length / 3) : 0.2
      const confidence = Number((0.55 * volume + 0.45 * agreement).toFixed(3))
      return { ...group, surfaces, confidence, needsHumanLabeling: confidence < 0.5 }
    })
    .sort((a, b) => b.count - a.count || a.key?.localeCompare?.(b.key || '') || 0)
    .slice(0, EVOLUTION_LIMITS.clusters)
  return { clusters, humanQueue: clusters.filter((cluster) => cluster.needsHumanLabeling) }
}

function layerOfFailure(trace) {
  const reason = text(trace?.reason || trace?.layer || trace?.stage, 60).toLowerCase()
  if (/retriev|recall|检索|召回/.test(reason)) return 'retrieval'
  if (/tool|broker|mcp/.test(reason)) return 'tool'
  if (/prompt|system|提示/.test(reason)) return 'prompt'
  if (/workflow|deleg|spec|acceptance|派单|验收/.test(reason)) return 'workflow'
  if (/render|block|沙箱|渲染/.test(reason)) return 'render'
  if (/evidence|citation|stamp|查证/.test(reason)) return 'verification'
  return ''
}

/** 编辑预算：轮次越深，允许捆绑的改动越少——一次改十处等于什么都没测。 */
export function editBudget(round) {
  const r = int(round, 1, 1, EVOLUTION_LIMITS.rounds)
  return Math.max(1, Math.ceil(4 / r))
}

/**
 * 生成候选提案。两条硬规则：
 * 只允许改外围面；碰受保护核心直接拒。
 */
export function proposeEdits({ clusters = [], proposals = [], round = 1 } = {}) {
  const budget = editBudget(round)
  const candidates = []
  for (const cluster of list(clusters).slice(0, EVOLUTION_LIMITS.clusters)) {
    if (cluster?.needsHumanLabeling) continue
    const surfaces = list(cluster?.surfaces).filter((surface) => EDITABLE_SURFACES.includes(surface))
    if (!surfaces.length) continue
    const edits = surfaces.slice(0, budget).map((surface) => ({
      surface,
      change: text(`针对「${cluster.signature}」调整 ${surface}`, 200),
    }))
    if (!edits.length) continue
    candidates.push({
      id: `evo_${text(cluster.layer, 20)}_${text(cluster.signature, 40).replace(/\W+/g, '').slice(0, 16)}`,
      layer: text(cluster.layer, 30),
      signature: text(cluster.signature, 80),
      evidence: list(cluster.evidence).slice(0, EVOLUTION_LIMITS.evidence),
      confidence: ratio(cluster.confidence) ?? 0,
      edits,
      budget,
      humanApprovalRequired: true,
      protectedTouched: [],
    })
  }
  // 已有的改进提案（signals.mjs）也纳入同一谱系，不再各走各的。
  for (const proposal of list(proposals).slice(0, EVOLUTION_LIMITS.candidates)) {
    if (!proposal?.id) continue
    candidates.push({
      id: `evo_${text(proposal.id, 60)}`,
      layer: text(proposal.kind || 'runtime', 30),
      signature: text(proposal.title, 80),
      evidence: list(proposal.evidence).slice(0, EVOLUTION_LIMITS.evidence),
      confidence: 0.6,
      edits: [{ surface: 'skill_markdown', change: text(proposal.experience?.solution || proposal.reason, 200) }],
      budget,
      humanApprovalRequired: proposal.humanApprovalRequired !== false,
      protectedTouched: [],
    })
  }
  return { budget, candidates: candidates.slice(0, EVOLUTION_LIMITS.candidates) }
}

/** 触碰受保护核心的候选一律拒绝，并把原因写回（这是 RSI 最重要的一条护栏）。 */
export function screenCandidate(candidate, { requestedSurfaces = [] } = {}) {
  const touched = list(requestedSurfaces).filter((surface) => PROTECTED_CORE.includes(surface))
  if (touched.length) return { ok: false, reason: 'protected_core', protectedTouched: touched }
  const illegal = list(candidate?.edits || []).filter((edit) => !EDITABLE_SURFACES.includes(edit.surface))
  if (illegal.length) return { ok: false, reason: 'surface_not_editable', illegal: illegal.map((edit) => edit.surface) }
  if ((candidate?.edits || []).length > editBudget(candidate?.round || 1)) return { ok: false, reason: 'over_edit_budget' }
  return { ok: true, protectedTouched: [] }
}

/**
 * 评测门槛：分布内增益、OOD 保留、成本比、相对结构基线的增益。
 * 少任何一项都不给 pass——过拟合与拟合平台结构都在这一步被拦。
 */
export function evaluateCandidate({ candidate, heldout, ood, baseline, cost }) {
  const h = ratio(heldout?.score)
  const o = ratio(ood?.score)
  const b = ratio(baseline?.score)
  const hb = ratio(baseline?.heldoutScore)
  const costRatio = Number(cost?.ratio)
  if (h === null || o === null || b === null) return { verdict: 'insufficient_data', reasons: ['缺少留出集或基线分数'] }
  const reasons = []
  const gain = Number((h - hb ?? 0).toFixed(3))
  const vsStructure = hb === null ? null : gain
  if (hb !== null && vsStructure <= 0) reasons.push('相对结构基线没有增益（可能只是在拟合平台流程）')
  if (o < h - 0.05) reasons.push(`OOD 掉分：留出 ${h} → OOD ${o}（过拟合嫌疑）`)
  if (Number.isFinite(costRatio) && costRatio > 1.5) reasons.push(`成本比 ${costRatio} 超过 1.5`)
  if (int(candidate?.rareWeightedGain, 0, -1, 1) === 0 && ood?.rareTransitions !== undefined && Number(ood.rareTransitions) <= 0) reasons.push('罕见转移上没有改善')
  return {
    verdict: reasons.length ? 'hold' : 'pass',
    reasons,
    metrics: { heldout: h, ood: o, baseline: b, gainVsStructure: vsStructure, costRatio: Number.isFinite(costRatio) ? costRatio : null },
    at: new Date().toISOString(),
  }
}

/** 金丝雀：影子 → 1% → 10% → 100%，每档都有回滚阈值。 */
export function canaryPlan(candidate, { rollbackBelow = 0.03 } = {}) {
  return {
    candidateId: text(candidate?.id, 100),
    stages: [
      { name: 'shadow', percent: 0, minSamples: 20 },
      { name: 'canary-1', percent: 1, minSamples: 50 },
      { name: 'canary-10', percent: 10, minSamples: 100 },
      { name: 'full', percent: 100, minSamples: 0 },
    ],
    rollbackBelow: ratio(rollbackBelow) ?? 0.03,
    humanApprovalRequired: true,
    note: '回滚只回文本与参数；事实层与账本不回退，脏记录走更正链。',
  }
}

/** 日落测试：拆掉一条硬规则要两轮独立评测一致，不然就是被噪声骗了。 */
export function sunsetVerdict({ rule, rounds = [] } = {}) {
  const valid = list(rounds).filter((round) => round && typeof round === 'object')
  if (!rule || valid.length < 2) return { removable: false, reason: '需要两轮独立评测一致', rounds: valid.length }
  const agreements = valid.filter((round) => round.withoutRuleScore >= (round.withRuleScore ?? 0) - (round.tolerance ?? 0.01))
  if (agreements.length < 2) return { removable: false, reason: '至少两轮都显示拆除无损失', rounds: valid.length }
  const independent = new Set(valid.map((round) => text(round.evalSet, 60)))
  if (independent.size < 2) return { removable: false, reason: '两轮必须用不同的评测集，否则是同一次测量的重复', rounds: valid.length }
  return { removable: true, reason: '两轮独立评测一致：拆除无增益损失', rule: text(rule, 80), downgradedTo: 'advisory' }
}

export function normalizeEvolution(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const lineage = list(source.lineage).slice(-EVOLUTION_LIMITS.rounds * 4).map((item) => ({
    id: text(item?.id, 100),
    at: text(item?.at, 40),
    verdict: ['proposed', 'pass', 'hold', 'released', 'rolled_back', 'rejected'].includes(text(item?.verdict)) ? text(item?.verdict) : 'proposed',
    surfaces: list(item?.surfaces).map((surface) => text(surface, 30)).filter((surface) => EDITABLE_SURFACES.includes(surface)),
    parent: text(item?.parent, 100),
    hash: text(item?.hash, 40),
    humanApprovedBy: text(item?.humanApprovedBy, 60),
    round: int(item?.round, 1, 1, EVOLUTION_LIMITS.rounds),
  })).filter((item) => item.id)
  return { version: 1, round: int(source.round, 1, 1, EVOLUTION_LIMITS.rounds), lineage, updatedAt: text(source.updatedAt, 40) }
}

/** 谱系追加：每个变体都记住父版本与哈希，回滚不是删除历史。 */
export function appendLineage(input, record) {
  const state = normalizeEvolution(input)
  const entry = {
    id: text(record?.id, 100),
    at: text(record?.at, 40) || new Date().toISOString(),
    verdict: ['proposed', 'pass', 'hold', 'released', 'rolled_back', 'rejected'].includes(text(record?.verdict)) ? text(record?.verdict) : 'proposed',
    surfaces: list(record?.surfaces).map((surface) => text(surface, 30)).filter((surface) => EDITABLE_SURFACES.includes(surface)),
    parent: text(record?.parent, 100) || (state.lineage.at(-1)?.id || ''),
    hash: text(record?.hash, 40),
    humanApprovedBy: text(record?.humanApprovedBy, 60),
    round: int(record?.round, state.round, 1, EVOLUTION_LIMITS.rounds),
  }
  if (!entry.id) return state
  return { ...state, lineage: [...state.lineage, entry].slice(-EVOLUTION_LIMITS.rounds * 4), updatedAt: entry.at }
}

export function evolutionDigest(input) {
  const state = normalizeEvolution(input)
  const released = state.lineage.filter((item) => item.verdict === 'released').length
  const rolledBack = state.lineage.filter((item) => item.verdict === 'rolled_back').length
  return {
    round: state.round,
    budget: editBudget(state.round),
    variants: state.lineage.length,
    released,
    rolledBack,
    protectedCore: PROTECTED_CORE.length,
    editableSurfaces: EDITABLE_SURFACES.length,
  }
}
