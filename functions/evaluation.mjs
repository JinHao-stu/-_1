// ============================================================
// 离线评测台 · 留出集、OOD、结构基线与 Judge 校准
// ------------------------------------------------------------
// 为什么必须有它：进化闭环里最危险的不是改坏，而是「自证变好了」。
// 实测研究给的教训很具体——自动优化里相当一部分提升来自记住评测集，
// 而日志里的下一步主要由平台流程本身决定，个性化只带来极小的排序增益。
// 所以这里规定三件事：
//   1. 留出集按提案证据之外的案例算，提案没见过它们；
//   2. OOD 用「分布真的不同」来切（面 / 概念 / 题类不在提案证据里出现过），
//      不是随机换一批同分布样本；
//   3. 增益一律相对结构基线算：基线就是「照平台原来的选择走」，
//      打平基线就等于没进步，哪怕绝对分数看着很高。
// 局限必须写清楚：这是回放式离线评测，只能评日志里被记录过的选择，
// 所以每条结论都带 coverage（可反事实覆盖比例），覆盖不足就标 insufficient。
// ============================================================

export const EVAL_LIMITS = Object.freeze({
  cases: 4000,
  concepts: 800,
  labels: 600,
  actions: 24,
})

export const EVAL_ACTIONS = Object.freeze(['explain', 'ask', 'quiz', 'retrieve', 'research', 'simulate', 'note', 'plan', 'rest', 'soothe', 'offer_break', 'offer_music'])

const TEXT = (value, max = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const num = (value, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value))

function hash32(text) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/** 案例签名：面 + 题类 + 概念，用来判分布是否真的不同。 */
function signatureOf(case_) {
  return `${case_.surface}|${case_.itemKind}|${case_.conceptBucket}`
}

/**
 * 从事件流里抽可评测的案例。
 * 只认 `learning.observation` / `answer.graded` 里带概念与结果的记录，
 * 其它事件不参与打分（避免把噪音当成学习证据）。
 */
export function buildCases(events, { now = Date.now() } = {}) {
  const list = Array.isArray(events?.events) ? events.events : (Array.isArray(events) ? events : [])
  const cases = []
  for (const event of list.slice(-EVAL_LIMITS.cases)) {
    const type = TEXT(event?.type, 40)
    if (type !== 'learning.observation' && type !== 'answer.graded') continue
    const payload = event?.payload && typeof event.payload === 'object' ? event.payload : {}
    const conceptId = TEXT(event?.conceptId || payload?.conceptId, 100)
    if (!conceptId) continue
    const meta = payload?.meta && typeof payload.meta === 'object' ? payload.meta : {}
    const surface = TEXT(meta.surface || payload.surface || 'quiz', 20)
    const itemKind = ['immediate', 'transfer', 'delayed'].includes(TEXT(meta.itemKind, 20)) ? meta.itemKind : 'immediate'
    const correct = payload?.correct === true || meta?.correct === true
    const at = TEXT(event?.at, 40)
    const recordedAt = Date.parse(at)
    // 概念分桶：只取名字里的字母数字，避免同一概念因大小写或空格被拆成两桶。
    const conceptBucket = conceptId.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '').slice(0, 40) || 'unknown'
    const state = {
      hintUsed: meta.hintUsed === true,
      streak: num(payload.streak ?? meta.streak),
      mastery: clamp(num(meta.mastery ?? payload.mastery, 0)),
    }
    cases.push({
      id: TEXT(event?.id || `${at}:${conceptId}:${type}`, 100),
      at: Number.isFinite(recordedAt) ? recordedAt : 0,
      surface,
      itemKind,
      conceptBucket,
      state,
      correct,
      signature: `${surface}|${itemKind}|${conceptBucket}`,
      chosen: TEXT(meta.chosenAction || payload.chosenAction || '', 20),
      downgraded: Array.isArray(payload.downgraded) ? payload.downgraded.length : 0,
    })
  }
  return cases
}

/**
 * 切三份：held-out（提案证据窗口之外）、OOD（分布不同）、in-distribution。
 * 划分只用确定性规则与稳定哈希，同一输入永远同一划分。
 */
export function splitEvalSets(cases, { proposalEvidence = [], seed = 'coisle-eval-v1' } = {}) {
  const evidenceSignatures = new Set(proposalEvidence.map((item) => TEXT(item?.signature ?? item, 120)))
  const evidenceIds = new Set(proposalEvidence.map((item) => TEXT(item?.id ?? item, 100)))
  const heldout = []
  const ood = []
  const inDist = []
  for (const item of cases) {
    // 留出 = 提案证据实际用过的案例之外；按 id 判，不按签名判。
    if (evidenceIds.has(item.id)) { inDist.push(item); continue }
    heldout.push(item)
    // OOD 的判据是「分布真的没在提案证据里出现过」，不是随机换一批同分布样本。
    if (!evidenceSignatures.has(item.signature)) ood.push(item)
  }
  const rareThreshold = Math.max(2, Math.ceil(cases.length / 50))
  const frequency = new Map()
  for (const item of cases) frequency.set(item.signature, (frequency.get(item.signature) || 0) + 1)
  const rare = new Set(cases.filter((item) => (frequency.get(item.signature) || 0) <= rareThreshold).map((item) => item.id))
  return { heldout, ood, inDist, rare, seed: TEXT(seed, 60), frequency }
}

/** 策略：动作先验 + 检索参数。decide 是纯函数，可回放、可比较。 */
export function decideAction(case_, policy = {}) {
  const prior = policy.actionPrior && typeof policy.actionPrior === 'object' ? policy.actionPrior : {}
  const candidates = EVAL_ACTIONS.map((action) => {
    const weight = num(prior[action], 0)
    let affinity = weight
    // 受助后仍答错、且掌握度低：先补概念缺口，继续刷题只会在错理解上重复。
    if (action === 'explain') {
      if (case_.state.hintUsed && !case_.correct) affinity += case_.state.mastery < 0.45 ? 0.35 : 0.1
      else if (case_.state.hintUsed) affinity += 0.2
    }
    if (!case_.correct && (action === 'quiz' || action === 'ask')) affinity += 0.15
    if (case_.itemKind === 'delayed' && action === 'retrieve') affinity += 0.25
    if (case_.state.mastery > 0.7 && action === 'explain') affinity -= 0.25
    if (case_.state.mastery > 0.7 && action === 'quiz') affinity += 0.2
    return { action, score: Number(affinity.toFixed(4)) }
  }).sort((a, b) => b.score - a.score || a.action.localeCompare(b.action))
  return candidates[0].action
}

/**
 * 结构基线：照平台原来的选择走（日志里记的 chosenAction；缺省按该签名下的众数动作）。
 * 个性化必须赢过它才算进步——否则只是在拟合平台流程。
 */
export function structureBaseline(cases) {
  const mode = new Map()
  for (const item of cases) {
    if (!item.chosen) continue
    const key = item.signature
    const bucket = mode.get(key) || new Map()
    bucket.set(item.chosen, (bucket.get(item.chosen) || 0) + 1)
    mode.set(key, bucket)
  }
  const majority = new Map()
  for (const [key, bucket] of mode) {
    majority.set(key, [...bucket.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0])
  }
  return {
    labelOf(item) {
      if (item.chosen) return item.chosen
      return majority.get(item.signature) || 'explain'
    },
    coverage: cases.length ? Number((cases.filter((item) => item.chosen || majority.has(item.signature)).length / cases.length).toFixed(3)) : 0,
  }
}

function scoreBy(cases, labelOf, rare) {
  let hit = 0
  let seen = 0
  let total = 0
  let rareHit = 0
  let rareTotal = 0
  for (const item of cases) {
    const label = labelOf(item)
    if (!label) continue
    seen += 1
    // 反事实只能评「日志里恰好也选了这个动作」的案例；
    // 准确率必须在这个子集上算，否则不可比的案例会把分数稀释成 0.5。
    if (item.chosen !== label) continue
    total += 1
    hit += item.correct ? 1 : 0
    if (rare.has(item.id)) {
      rareTotal += 1
      rareHit += item.correct ? 1 : 0
    }
  }
  return {
    matched: seen,
    evaluable: total,
    accuracy: total ? Number((hit / total).toFixed(4)) : null,
    rareAccuracy: rareTotal ? Number((rareHit / rareTotal).toFixed(4)) : null,
    rareTotal,
  }
}

/**
 * 一次离线评测：留出、OOD、结构基线、罕见转移加权与覆盖度。
 * 结论交给 evolution.mjs 的 evaluateCandidate 判 pass / hold。
 */
export function runOfflineEvaluation({ cases, policy = {}, proposalEvidence = [], rare, now = Date.now() }) {
  const list = Array.isArray(cases) ? cases : buildCases(cases, { now })
  const split = splitEvalSets(list, { proposalEvidence })
  const baseline = structureBaseline(list)
  const policyLabel = (item) => decideAction(item, policy)
  const heldout = scoreBy(split.heldout, policyLabel, split.rare)
  const baseHeldout = scoreBy(split.heldout, baseline.labelOf, split.rare)
  const ood = scoreBy(split.ood, policyLabel, split.rare)
  const baseOod = scoreBy(split.ood, baseline.labelOf, split.rare)
  const coverage = list.length ? Number((heldout.matched / list.length).toFixed(3)) : 0
  const insufficient = heldout.matched < 12 || ood.matched < 6 || coverage < 0.15
  return {
    at: new Date(now).toISOString(),
    counts: { cases: list.length, heldout: split.heldout.length, ood: split.ood.length, inDist: split.inDist.length },
    heldout: { policy: heldout.accuracy, baseline: baseHeldout.accuracy, matched: heldout.matched },
    ood: { policy: ood.accuracy, baseline: baseOod.accuracy, matched: ood.matched, retention: ood.accuracy === null || baseOod.accuracy === null ? null : Number((ood.accuracy - (heldout.accuracy ?? 0)).toFixed(4)) },
    gainVsStructure: heldout.accuracy !== null && baseHeldout.accuracy !== null ? Number((heldout.accuracy - baseHeldout.accuracy).toFixed(4)) : null,
    rareWeightedGain: heldout.rareAccuracy !== null && baseHeldout.rareAccuracy !== null ? Number((heldout.rareAccuracy - baseHeldout.rareAccuracy).toFixed(4)) : null,
    rareCases: heldout.rareTotal,
    coverage,
    baselineCoverage: baseline.coverage,
    insufficient,
    note: insufficient
      ? '反事实覆盖不足：日志里没选过这个动作的案例无法评测，结论只能算候选，不能当发布依据'
      : '回放式离线评测：只评被记录过的选择，仍有分布偏移风险',
  }
}

/** Judge 校准：自动裁判与人工标注的一致率与误差，防 reward hacking。 */
export function judgeCalibration({ labels = [], judge = [] } = {}) {
  const pairs = []
  for (let index = 0; index < Math.min(labels.length, judge.length, EVAL_LIMITS.labels); index += 1) {
    const human = labels[index]
    const machine = judge[index]
    if (!human || !machine) continue
    pairs.push({ human: human.verdict, machine: machine.verdict, humanScore: clamp(num(human.score)), machineScore: clamp(num(machine.score)) })
  }
  if (!pairs.length) return { ok: false, reason: '没有可比对的标注', agreement: null, brier: null, n: 0 }
  const agree = pairs.filter((pair) => pair.human === pair.machine).length / pairs.length
  const brier = pairs.reduce((sum, pair) => sum + (pair.humanScore - pair.machineScore) ** 2, 0) / pairs.length
  const falsePositive = pairs.filter((pair) => pair.machine === 'supported' && pair.human !== 'supported').length
  const falseNegative = pairs.filter((pair) => machineRejected(pair) && pair.human === 'supported').length
  return {
    ok: agree >= 0.8 && brier <= 0.08,
    agreement: Number(agree.toFixed(3)),
    brier: Number(brier.toFixed(4)),
    n: pairs.length,
    falsePositive,
    falseNegative,
    reason: agree >= 0.8 && brier <= 0.08 ? '裁判与人工标注一致，可用作自动门槛' : '裁判未校准：只能人工判，不能让自动分数驱动发布',
  }
}

function machineRejected(pair) {
  return pair.machine !== 'supported' && pair.humanScore >= 0.6
}

/** 供巡检与提案界面直接读的一行摘要。 */
export function evaluationDigest(report) {
  if (!report || typeof report !== 'object') return { ok: false, reason: '没有评测结果' }
  return {
    gainVsStructure: report.gainVsStructure,
    oodRetention: report.ood?.retention,
    coverage: report.coverage,
    insufficient: report.insufficient === true,
    cases: report.counts?.cases ?? 0,
  }
}
