// ============================================================
// 学习与科研融合 · 纯函数契约层（云端 functions / 本地 server 共用）
// ------------------------------------------------------------
// 职责（全部确定性，不调模型、无网络、无 IO）：
//  1. researchSidequest：讲题讲到可疑结论时，生成一个学生可交的「科研型副线任务」，
//     spec 复用 supervisor 的验收形状（目标 + 验收项 + 边界），按学生年资给证据分级上限；
//  2. judgeArgument：按验收项逐条判定学生提交的「论证」，缺覆盖即判未完成，
//     高风险主题（医药/法律）与过度断言强制转人工复核；
//  3. teachBackFromResearch：把科研产物降档成可懂版本，来源与不确定性必须保留，
//     「有争议」永远不许写成「已定论」；
//  4. gapToQuestion：从弱概念与活跃误解生成可查证、范围有界的研究问题，
//     并用确定性打分排优先级（预算超限降级）；
//  5. evidenceTierForLearners：把已有证据映射成 L0/L1/L2/L3 展示层级，缺证显式 unverified；
//  6. normalizeFusionState：防御式归一化融合账本，能读缺字段旧数据。
//
// 明确不做什么：
//  - 不自动判定学生科研结论「科学正确」。原因：本模块只能确定性检查
//    「论证是否覆盖验收项、来源是否可回溯、表述是否越界」，而命题真伪需要
//    领域知识与同行评议；把文本覆盖度当成正确性，会系统性奖励会抄措辞的学生、
//    惩罚诚实说「没查到」的学生。最高档结论只到 argument_complete（论证完整）。
//  - 不抓取文献（交给 research.mjs）、不做三轮对抗核验（交给 verification.mjs）、
//    不调模型：所有提示词在这里生成，交给调用方的模型运行时执行。
//  - 不读写文档存储：normalizeFusionState 只做输入归一化，持久化归路由层。
// ============================================================

import { inferAcceptanceRefs, resolveTurnBudget, validateSpec } from './supervisor.mjs'

// ---------------------------------------------------------------------------
// 常量与上限（长度上限全部集中在这里，散落的魔法数最容易在改文案时漏掉）
// ---------------------------------------------------------------------------

export const FUSION_LIMITS = Object.freeze({
  concept: 120,
  claim: 1200,
  goal: 600,
  acceptanceItem: 200,
  acceptance: 4,
  boundary: 4,
  boundaryItem: 200,
  argument: 6000,
  refs: 12,
  evidenceIds: 40,
  questions: 8,
  questionText: 300,
  conceptList: 12,
  misconceptions: 12,
  dueItems: 20,
  artifactTitle: 300,
  artifactStatement: 1200,
  sourceList: 10,
  sourceTitle: 300,
  evidenceList: 20,
  evidenceExcerpt: 600,
  stateList: 40,
  prompt: 4000,
})

export const LEARNER_LEVELS = Object.freeze(['beginner', 'intermediate', 'advanced'])
export const TEACHBACK_LEVELS = Object.freeze(['entry', 'advanced', 'expert'])
export const EVIDENCE_TIERS = Object.freeze(['L0', 'L1', 'L2', 'L3', 'unverified'])
export const SIDQUEST_STATUSES = Object.freeze(['offered', 'accepted', 'submitted', 'judged', 'closed', 'dismissed'])
export const ARGUMENT_VERDICTS = Object.freeze(['incomplete', 'argument_complete', 'needs_human_review', 'invalid_task'])
export const ARTIFACT_VERDICTS = Object.freeze(['supported', 'conflicted', 'insufficient_evidence', 'insufficient_provenance', 'unknown'])

// 医药/法律误判的代价由学生与第三方承担，宁可多走一次人工复核
const HIGH_RISK_SIGNALS = Object.freeze([
  { domain: 'medical', re: /(药|处方|剂量|临床|诊疗|主治|疗法|治疗|疫苗|癌症|肿瘤|病变|诊断|副作用|禁忌|medical|drug|dosage|clinical|oncolog)/i },
  { domain: 'legal', re: /(法律|法规|条例|合同|条款|刑|罪|量刑|诉讼|起诉|判决|侵权|合规|违章|律师|legal|law|lawsuit|contract|liability)/i },
])

const LEVEL_ALIASES = Object.freeze({
  beginner: ['beginner', 'low', 'junior', 'freshman', 'underclass', 'novice', '入门', '初级', '低年级', '大一', '大二', '本科低年级', '高中生'],
  intermediate: ['intermediate', 'middle', 'sophomore', 'mid', '进阶', '中级', '大三', '大四', '本科'],
  advanced: ['advanced', 'senior', 'graduate', 'grad', 'phd', 'researcher', '高阶', '专业', '研究生', '博士生', '科研工作者'],
})

const BUDGET_ALIASES = Object.freeze({
  fast: ['fast', 'quick', '快', '快速'],
  standard: ['standard', 'default', 'normal', '标准'],
  deep: ['deep', '深', '深度'],
  max: ['max', 'extreme', '极深'],
})

const TIER_LABELS = Object.freeze({
  L0: '无外部来源（模型记忆/口头断言）',
  L1: '书目元数据（标题/作者/年份/DOI 或链接）',
  L2: '元数据 + 公开摘要',
  L3: '主张与服务端摘要或指定笔记存在文本对应',
  unverified: '缺证据，未核验',
})

// ---------------------------------------------------------------------------
// 基础工具：一切外部输入都当作不可信数据处理，任何形状都不许把函数炸掉
// ---------------------------------------------------------------------------

const text = (value, max = 200) => String(value ?? '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max)

const list = (value) => (Array.isArray(value) ? value : [])
const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
const clamp01 = (value) => Math.max(0, Math.min(1, value))
const round3 = (value) => Math.round(clamp01(value) * 1000) / 1000

const isoOrEmpty = (value) => {
  const t = Date.parse(String(value ?? ''))
  return Number.isFinite(t) ? new Date(t).toISOString() : ''
}

function slug(value, max = 40) {
  return text(value).toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max) || 'x'
}

// 短哈希用字符码累加而不是 crypto：保证任何运行时（浏览器/Deno/Node）结果一致
function shortHash(value) {
  let h = 2166136261
  const s = String(value || '')
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = (h * 16777619) >>> 0
  }
  return h.toString(36).slice(0, 6)
}

function normalizeLearnerLevel(value) {
  const raw = text(value, 60).toLowerCase()
  for (const [level, aliases] of Object.entries(LEVEL_ALIASES)) {
    if (raw && aliases.some((alias) => raw === alias.toLowerCase() || raw.includes(alias.toLowerCase()))) return level
  }
  // 未知年资按最保守档处理：证据限制宁紧勿松
  return 'beginner'
}

function normalizeBudgetTier(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return normalizeBudgetTier(value.tier ?? value.budget ?? value.level)
  const raw = text(value, 40).toLowerCase()
  for (const [tier, aliases] of Object.entries(BUDGET_ALIASES)) {
    if (raw && aliases.some((alias) => raw === alias || raw.includes(alias))) return tier
  }
  return 'standard'
}

function highRiskDomains(...values) {
  const haystack = values.map((value) => String(value || '')).join(' ')
  return HIGH_RISK_SIGNALS.filter((signal) => signal.re.test(haystack)).map((signal) => signal.domain)
}

const dedupeTexts = (values, max, itemMax = 200) => [...new Set(list(values).map((item) => text(item, itemMax)).filter(Boolean))].slice(0, max)

// ---------------------------------------------------------------------------
// 1. researchSidequest · 讲题时顺手布置的科研型任务
// ---------------------------------------------------------------------------

/** 证据分级上限：低年资学生只看元数据与摘要，不裸读原始文献全文。 */
function evidenceCeilingFor(level) {
  if (level === 'beginner') return {
    ceiling: 'L2',
    readingRule: '只看书目元数据（L1）与公开摘要（L2）；不要直接通读原始文献全文，全文片段请在老师陪同下查看。',
    notes: ['摘要之外的数值与因果结论一律标注为「未核验」', '单一来源不足以支撑任何强结论'],
  }
  if (level === 'intermediate') return {
    ceiling: 'L2',
    readingRule: '以 L1/L2 为主；如需全文，只允许开放获取版本，并明确写出你实际读到的部分。',
    notes: ['没读到的正文不得转述为已读', '预印本要标注「未经同行评议」'],
  }
  return {
    ceiling: 'L3',
    readingRule: '可查全文，但引用必须回到可回溯来源（DOI/链接），并区分「文献说了什么」与「你认为意味着什么」。',
    notes: ['区分相关性、因果性与作者自述的局限'],
  }
}

export function sidequestStudentPrompt(sidequest) {
  const task = object(sidequest?.task ?? sidequest?.spec?.tasks?.[0])
  const acceptance = list(task.acceptance).map((item, index) => `  ${index + 1}. ${item}`).join('\n')
  const boundaries = list(task.boundaries).map((item) => `  - ${item}`).join('\n')
  return [
    `【科研副线任务】围绕「${text(sidequest?.concept, 80)}」里的这句话：`,
    `「${text(sidequest?.claim, 300)}」`,
    `${text(task.goal, FUSION_LIMITS.goal)}`,
    '',
    '交付物是一份论证，不是一个答案。验收项：',
    acceptance || '  （无验收项——这份任务本身无效，请让老师重新生成）',
    '',
    '边界：',
    boundaries || '  - 不编造来源',
    '',
    `证据要求（当前档位 ${text(sidequest?.level, 20)}）：${text(sidequest?.evidence?.readingRule, 300)}`,
    '回传格式：{"argument":"你的论证","acceptance_ref":["逐条抄回你做到的验收项"],"evidence_ids":["DOI或链接"],"gaps":["没查到的东西"],"self_check":true}',
    '系统只会判定你的论证是否完整、可回溯，不会替你宣布「科学正确」。',
  ].join('\n').slice(0, FUSION_LIMITS.prompt)
}

/**
 * 生成科研型副线任务。确定性契约 + 提示词，不调模型。
 * spec 形状直接走 supervisor 的 validateSpec：没有验收项的「任务」在这里就造不出来。
 */
export function researchSidequest(input = {}) {
  const src = object(input)
  const concept = text(src.concept, FUSION_LIMITS.concept)
  const claim = text(src.claim, FUSION_LIMITS.claim)
  const errors = []
  if (!concept) errors.push('缺少概念名（concept）')
  if (!claim) errors.push('缺少可疑结论（claim）')
  if (errors.length) return { ok: false, errors, sidequest: null, note: '生成科研型任务需要「概念 + 可疑结论」各一条。' }

  const level = normalizeLearnerLevel(src.learnerLevel)
  const budgetTier = normalizeBudgetTier(src.budget ?? src.budgetTier)
  const budget = resolveTurnBudget(budgetTier)
  const riskDomains = highRiskDomains(concept, claim)
  const evidence = evidenceCeilingFor(level)

  const goal = `针对结论「${claim}」：先用两三句话说出它成立的适用前提，再找出至少两个可回溯来源，`
    + '指出这个结论（或它最常被引用的那篇文献）论证上的一个漏洞、局限或不成立的场景。'
  const acceptance = [
    `复述「${concept}」结论的适用前提与失效场景`,
    '列出至少 2 个可回溯来源（DOI 或链接）并标注 L1/L2 证据级别',
    '指出其中一条论证链的漏洞、样本局限或未声明的前提',
    '写清没查到什么、当前结论仍不确定在哪里',
  ].slice(0, FUSION_LIMITS.acceptance).map((item) => text(item, FUSION_LIMITS.acceptanceItem))
  const boundaries = [
    evidence.readingRule,
    '不要把摘要里的说法直接当成全文结论；没读到的部分要标注',
    '不要给出「已证明」「一定」这类超出证据强度的措辞',
    riskDomains.length ? '本主题涉及高风险领域，最终评价必须由人类老师复核' : '不评价任何临床/法律建议的对错，只评论证质量',
  ].slice(0, FUSION_LIMITS.boundary).map((item) => text(item, FUSION_LIMITS.boundaryItem))

  const id = `sq-${slug(concept, 24)}-${shortHash(`${concept}|${claim}|${level}`)}`
  const spec = validateSpec({
    tasks: [{
      id: 'sq1',
      role: 'learner-researcher',
      goal: text(goal, FUSION_LIMITS.goal),
      acceptance,
      tools: ['search_literature'],
      boundaries,
      dependsOn: [],
      members: [],
      teamId: '',
      outputSchema: 'argument, acceptance_ref[], evidence_ids[], gaps[], self_check',
    }],
  })
  const task = { ...spec.tasks[0], id }
  const sidequest = {
    id,
    concept,
    claim,
    level,
    deliverable: 'argument',
    evidence: { ceiling: evidence.ceiling, readingRule: evidence.readingRule, notes: evidence.notes, tierLabels: { L1: TIER_LABELS.L1, L2: TIER_LABELS.L2 } },
    risk: { highRisk: riskDomains.length > 0, domains: riskDomains, notes: riskDomains.length ? ['高风险领域：系统判定只到论证层面，科学/专业评价必须人工复核'] : [] },
    budget: { tier: budget.tier, fanout: budget.fanout, toolRounds: budget.toolRounds, label: budget.label },
    goal: task.goal,
    task,
    spec: { tasks: [task] },
    validation: { ok: spec.ok, errors: spec.errors, warnings: spec.warnings },
    judgeContract: {
      function: 'judgeArgument',
      verdicts: ARGUMENT_VERDICTS.slice(),
      maxAutoVerdict: 'argument_complete',
      note: '学生交的是论证不是答案；本模块永不输出「scientifically_correct」。',
    },
    status: 'offered',
  }
  return { ok: true, ...sidequest, studentPrompt: sidequestStudentPrompt(sidequest) }
}

// ---------------------------------------------------------------------------
// 2. judgeArgument · 逐验收项判定学生论证
// ---------------------------------------------------------------------------

const OVERCLAIM_RE = /(证明|证实|铁证|确定无疑|绝对是|必然成立|板上钉钉|\bproves?\b|\bdefinitely\b|\bconclusively\b|\bundeniable\b)/i

/**
 * 按验收项逐条判定。口径与 supervisor.judgeReturn 一致：
 * 缺一项覆盖即判未完成；覆盖来自「原样抄回的 acceptance_ref」或「论证正文词面覆盖」。
 */
export function judgeArgument(input = {}) {
  const src = object(input)
  const taskSource = object(src.task)
  const nestedTask = object(taskSource.spec?.tasks?.[0])
  const task = {
    id: text(taskSource.id || nestedTask.id, 60) || 'sq1',
    goal: text(taskSource.goal || nestedTask.goal || taskSource.claim, FUSION_LIMITS.goal),
    acceptance: dedupeTexts(taskSource.acceptance ?? nestedTask.acceptance, FUSION_LIMITS.acceptance, FUSION_LIMITS.acceptanceItem),
    riskDomains: list(taskSource.risk?.domains).map((item) => text(item, 40)),
  }
  if (!task.acceptance.length) {
    return {
      ok: false,
      verdict: 'invalid_task',
      issues: ['no_acceptance_items'],
      items: [],
      missingAcceptance: [],
      requiresHumanReview: false,
      note: '任务本身没有验收项，无法判定；请重新生成副线任务。',
    }
  }

  const submission = object(src.submission)
  const argument = text(submission.argument ?? submission.text ?? submission.essay, FUSION_LIMITS.argument)
  const refs = dedupeTexts(submission.acceptance_ref, FUSION_LIMITS.refs, FUSION_LIMITS.acceptanceItem)
  const evidenceIds = [...new Set(list(submission.evidence_ids ?? submission.evidence)
    .map((item) => text(typeof item === 'object' ? item?.url || item?.doi || item?.title : item, 300))
    .filter(Boolean))].slice(0, FUSION_LIMITS.evidenceIds)
  const gaps = dedupeTexts(submission.gaps, 6)
  const selfCheck = submission.self_check === true

  const textCovered = argument ? inferAcceptanceRefs({ acceptance: task.acceptance }, argument) : []
  const items = task.acceptance.map((acceptance) => {
    const viaRef = refs.some((ref) => ref === acceptance || (acceptance.startsWith(ref.slice(0, 24)) && ref.length >= 12))
    const covered = viaRef || textCovered.includes(acceptance)
    return { acceptance, covered, via: viaRef ? 'acceptance_ref' : textCovered.includes(acceptance) ? 'argument_text' : null }
  })
  const missing = items.filter((item) => !item.covered).map((item) => item.acceptance)

  const overclaim = OVERCLAIM_RE.test(argument) && evidenceIds.length < 2
  const domains = [...new Set([...task.riskDomains, ...highRiskDomains(task.goal, argument)])]
  const reviewReasons = []
  if (domains.length) reviewReasons.push(`高风险主题（${domains.join('、')}）：判定只到论证层面，专业对错必须人工复核`)
  if (overclaim) reviewReasons.push('出现超出证据强度的断言措辞，但可回溯来源不足两条')
  if (submission.concludes_scientifically_correct === true) reviewReasons.push('学生自行宣布「科学正确」，必须由人工复核收口')
  const requiresHumanReview = reviewReasons.length > 0

  const issues = []
  if (!argument) issues.push('no_argument')
  if (missing.length) issues.push('acceptance_unmet')
  if (!evidenceIds.length) issues.push('no_cited_evidence')
  if (!selfCheck) issues.push('no_self_check')

  let verdict = 'argument_complete'
  if (!argument || missing.length) verdict = 'incomplete'
  else if (requiresHumanReview) verdict = 'needs_human_review'

  return {
    ok: true,
    taskId: task.id,
    verdict,
    items,
    missingAcceptance: missing,
    issues,
    evidenceCount: evidenceIds.length,
    gaps,
    selfCheck,
    requiresHumanReview,
    reviewReasons,
    note: verdict === 'incomplete'
      ? '验收项未逐项覆盖，判未完成；补上缺口再来，不需要为格式重写整篇。'
      : verdict === 'needs_human_review'
        ? '论证结构完整，但触发人工复核条件，转交老师，不给自动结论。'
        : '论证覆盖了全部验收项且引用可回溯。注意：这只说明论证完整，不说明结论科学正确。',
  }
}

// ---------------------------------------------------------------------------
// 3. teachBackFromResearch · 科研产物降档成课
// ---------------------------------------------------------------------------

const VERDICT_PHRASES = Object.freeze({
  supported: { label: '多来源一致（仍非定论）', statement: '目前多个独立来源一致，但这仍属可修订的解释，不是定论。' },
  conflicted: { label: '有争议', statement: '现有来源之间存在实质冲突，尚无定论；任何把它讲成「已定论」的版本都是错的。' },
  insufficient_evidence: { label: '证据不足', statement: '现有证据不足以支撑该结论，只能作为待检验的问题来讲。' },
  insufficient_provenance: { label: '来源不可回溯', statement: '来源无法回溯到可核对的记录，讲述时一律标注「待核验」。' },
  unknown: { label: '未核验', statement: '该产物没有校验状态记录，按「未核验」讲述，不得引用为事实。' },
})

const TEACHBACK_TIER_PROFILES = Object.freeze({
  entry: {
    label: '入门',
    keeps: ['一句话结论（必须带着不确定性一起讲）', '来源数量与证据级别', '一个生活化类比'],
    drops: ['效应量与统计细节', '方法学争议', '文献间的引用链'],
    wording: ['禁用「证明」「一定」，改用「目前证据显示……但也可能……」', '类比之后要补一句「类比在哪里失效」'],
    tradeoff: '最好懂，但最容易把「有争议」讲成「有小分歧」——不确定句必须原文保留。',
  },
  advanced: {
    label: '进阶',
    keeps: ['结论及其适用前提', '关键效应量/样本规模', '冲突来源各自说了什么'],
    drops: ['完整推导', '领域内术语的逐条考据'],
    wording: ['区分「研究发现」与「媒体转述」', '数字必须带来源与级别'],
    tradeoff: '信息量与可懂度折中；适合随课讲解，不适合零基础。',
  },
  expert: {
    label: '专业',
    keeps: ['争议点与双方论据', '方法局限', '可复核的证据缺口'],
    drops: ['科普类比（改为注明适用边界）'],
    wording: ['按证据级别引用（L1–L3），未核验主张必须显式标注'],
    tradeoff: '可直接作为进一步研究的入口，但对低年级学生是噪音。',
  },
})

export function teachBackPrompt(contract) {
  const tier = object(object(contract).tier)
  return [
    `把科研产物「${text(contract?.title, 120)}」改写为「${text(tier.label, 20)}」档的讲解稿。`,
    `必须保留：${list(tier.keeps).join('；')}。`,
    `可以舍弃：${list(tier.drops).join('；')}。`,
    `措辞规则：${list(tier.wording).join('；')}。`,
    `当前核验状态：${text(contract?.verdictLabel, 40)}。原始不确定性：${text(contract?.uncertaintyStatement, 300)}`,
    '禁止把「有争议/证据不足」改写成「已定论/科学家已经证明」。产出后逐句自查是否弱化了不确定性。',
  ].join('\n').slice(0, FUSION_LIMITS.prompt)
}

/**
 * 科研产物 → 可懂版本契约。核心红线：不确定性只许换措辞、不许被删；
 * 产物自带的 definitive/settled 类标记与核验状态冲突时，以核验状态为准并记录改写原因。
 */
export function teachBackFromResearch(input = {}) {
  const src = object(input)
  const artifact = object(src.artifact)
  const title = text(artifact.title || artifact.name || artifact.claim, FUSION_LIMITS.artifactTitle)
  if (!title) return { ok: false, reason: '科研产物缺少标题或主张文本，无法生成降档讲解。', teachBack: null }

  const rawVerdict = text(artifact.verdict ?? artifact.status ?? artifact.verification?.verdict, 60).toLowerCase()
  const verdict = ARTIFACT_VERDICTS.includes(rawVerdict) ? rawVerdict : 'unknown'
  const phrase = VERDICT_PHRASES[verdict]

  const levelRaw = text(src.level ?? src.learnerLevel, 40).toLowerCase()
  const level = TEACHBACK_LEVELS.includes(levelRaw)
    ? levelRaw
    : levelRaw === '入门' ? 'entry' : levelRaw === '进阶' ? 'advanced' : levelRaw === '专业' ? 'expert' : 'entry'

  const sources = list(artifact.sources ?? artifact.evidence).slice(0, FUSION_LIMITS.sourceList)
    .map((item) => {
      const entry = typeof item === 'string' ? { url: item, title: text(item, 120) } : object(item)
      const url = text(entry.url || entry.link || (entry.doi ? `https://doi.org/${text(entry.doi, 200)}` : ''), 500)
      const evidenceLevel = ['L1', 'L2', 'L3'].includes(text(entry.evidenceLevel || entry.level, 4)) ? text(entry.evidenceLevel || entry.level, 4) : ''
      return { title: text(entry.title || entry.name || url || '未命名来源', FUSION_LIMITS.sourceTitle), url, evidenceLevel }
    })
    .filter((item) => item.title || item.url)

  const forcedCorrections = []
  const claimsDefinitive = artifact.settled === true || artifact.definitive === true
    || /(已定论|定论|公认|盖棺|proven fact|settled)/i.test(text(artifact.statement, FUSION_LIMITS.artifactStatement))
  if (claimsDefinitive && verdict !== 'supported') {
    forcedCorrections.push({
      field: 'settled',
      reason: `核验状态为「${phrase.label}」，产物却自称定论；讲解稿强制按未定论处理。`,
    })
  }
  if (verdict === 'conflicted') {
    forcedCorrections.push({ field: 'verdictLabel', reason: '有争议状态禁止在任何档位改写为 supported/已定论。' })
  }

  const tier = TEACHBACK_TIER_PROFILES[level]
  const teachBack = {
    id: `tb-${slug(title, 32)}-${shortHash(`${title}|${verdict}|${level}`)}`,
    title,
    level,
    verdict,
    verdictLabel: phrase.label,
    headline: `${title}：${phrase.label}`,
    uncertaintyStatement: phrase.statement,
    settled: false,
    sources,
    mustKeep: ['来源清单（含 DOI/链接与证据级别）', phrase.statement],
    tiers: TEACHBACK_TIER_PROFILES,
    tier,
    forcedCorrections,
    status: 'draft',
  }
  return { ok: true, ...teachBack, prompt: teachBackPrompt(teachBack) }
}

// ---------------------------------------------------------------------------
// 4. gapToQuestion · 弱概念 → 研究问题
// ---------------------------------------------------------------------------

export function gapQuestionPrompt(question) {
  const item = object(question)
  return [
    `研究问题：${text(item.question, 300)}`,
    `范围边界：${text(item.bound, 300)}`,
    `可查证方式：${list(item.checkable).join('；')}`,
    '查证时只用公开可回溯来源，摘要级（L1/L2）即可回答；找不到反例就如实写「未找到」，不要硬造。',
  ].join('\n').slice(0, FUSION_LIMITS.prompt)
}

function toWeakConceptEntries(value) {
  const source = object(value)
  const raw = Array.isArray(value)
    ? value
    : list(source.concepts ?? source.weakConcepts).length
      ? list(source.concepts ?? source.weakConcepts)
      : Object.entries(object(source.concepts)).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => ({ ...v, id: v.id || id }))
  return raw.slice(0, FUSION_LIMITS.conceptList).map((entry) => {
    if (typeof entry === 'string') return { id: text(entry, 80), name: text(entry, 80), mastery: null, attempts: 0, subject: '' }
    const item = object(entry)
    const name = text(item.name || item.concept || item.topic || item.id, 80)
    const masteryRaw = Number(item.mastery ?? item.score)
    return {
      id: text(item.id || name, 80),
      name,
      mastery: Number.isFinite(masteryRaw) ? clamp01(masteryRaw) : null,
      attempts: Math.max(0, Math.floor(Number(item.attempts) || 0)),
      subject: text(item.subject, 60),
    }
  }).filter((entry) => entry.name)
}

/**
 * 弱概念 + 活跃误解 + 到期项 → 有界、可查证的研究问题，确定性打分。
 * 分数只回答「值不值得现在查」：缺口大小、误解活性、到期压力、预算余量，
 * 不代表学术价值；预算超限（fast 档或 budgetUsed>0.8）整体降级。
 */
export function gapToQuestion(input = {}) {
  const src = object(input)
  const concepts = toWeakConceptEntries(src.weakConcepts ?? src.mastery)
  const misconceptions = list(src.misconceptions).slice(0, FUSION_LIMITS.misconceptions).map((item) => {
    if (typeof item === 'string') return { concept: '', description: text(item, 200) }
    const entry = object(item)
    return { concept: text(entry.concept || entry.conceptId || entry.name, 80), description: text(entry.description || entry.misconception || entry.text, 200) }
  }).filter((item) => item.description)
  const dueItems = list(src.dueItems).slice(0, FUSION_LIMITS.dueItems)
    .map((item) => (typeof item === 'string' ? { title: text(item, 120), conceptId: '' } : { title: text(item?.title, 120), conceptId: text(item?.conceptId || item?.concept, 80) }))
    .filter((item) => item.title)

  const tier = normalizeBudgetTier(src.budget ?? src.budgetTier)
  const budget = resolveTurnBudget(tier)
  const usedRaw = Number(src.budgetUsed)
  const budgetUsed = Number.isFinite(usedRaw) ? Math.max(0, Math.min(1.5, usedRaw)) : 0
  const overBudget = tier === 'fast' || budgetUsed > 0.8

  const matchedCount = (concept) => misconceptions.filter((m) => m.concept && (m.concept === concept.id || m.concept === concept.name
    || concept.name.includes(m.concept) || m.description.includes(concept.name))).length
  const dueCount = (concept) => dueItems.filter((d) => d.conceptId === concept.id || d.conceptId === concept.name || d.title.includes(concept.name)).length

  const questions = concepts.slice(0, FUSION_LIMITS.questions).map((concept) => {
    const mis = matchedCount(concept)
    const due = dueCount(concept)
    const masteryGap = concept.mastery == null ? 0.35 : clamp01(0.6 - concept.mastery)
    const raw = 0.25 + masteryGap * 0.6 + Math.min(0.24, mis * 0.12) + Math.min(0.1, due * 0.05) + (concept.attempts > 0 ? 0.05 : 0)
    const score = round3(raw)
    const basePriority = score >= 0.62 ? 'high' : score >= 0.42 ? 'medium' : 'low'
    const demoted = overBudget
    const priority = demoted
      ? (basePriority === 'high' ? 'medium' : basePriority === 'medium' ? 'low' : 'deferred')
      : basePriority
    const scope = concept.subject ? `${concept.subject}·${concept.name}` : concept.name
    const question = {
      id: `gq-${slug(concept.id || concept.name, 24)}-${shortHash(concept.name)}`,
      conceptId: concept.id,
      question: `「${concept.name}」在什么条件下不成立？找一个可查证的边界例子或反面对照。`,
      bound: `范围限定在${scope}的教学级结论，只查 2–3 个 L1/L2 来源，不看付费全文`,
      testable: true,
      checkable: [
        mis ? `针对活跃误解：${misconceptions.find((m) => m.concept === concept.id || m.concept === concept.name || m.description.includes(concept.name))?.description || concept.name}` : '找到一个成立场景与一个失效场景的对照',
        due ? '结合即将到期的复习/考试安排，验证边界情形是否会出现在题目里' : '确认结论在主流教材或综述里如何表述',
      ].slice(0, 3).map((item) => text(item, 200)),
      score,
      priority,
      signals: { masteryGap: round3(masteryGap), misconceptions: mis, dueItems: due, attempts: concept.attempts },
      ...(demoted ? { demotedReason: overBudget ? '当前预算档位或已用预算触发降级' : '' } : {}),
    }
    return question
  })

  questions.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  const fanoutCeiling = Math.max(1, budget.fanout)
  questions.forEach((question, index) => {
    if (question.priority !== 'deferred' && index >= fanoutCeiling * 2 && budget.fanout === 0) {
      question.priority = 'deferred'
      question.demotedReason = 'fast 档不承担并行查证，排队到下一轮'
    }
  })

  return {
    ok: true,
    questions,
    budget: { tier: budget.tier, fanout: budget.fanout, toolRounds: budget.toolRounds, used: budgetUsed, overBudget },
    scoringNote: '分数只表示「现在值不值得查」：掌握度缺口、误解活性、到期压力加权，预算超限整体降一级；不代表问题的学术价值。',
    prompt: questions.length ? gapQuestionPrompt(questions[0]) : '',
  }
}

// ---------------------------------------------------------------------------
// 5. evidenceTierForLearners · 学习结论点开来源
// ---------------------------------------------------------------------------

function tierOfEvidenceItem(raw) {
  if (raw == null || raw === '') return null
  if (typeof raw === 'string') {
    const value = text(raw, 500)
    if (!value) return null
    return /^https?:\/\//i.test(value) || /^doi\.org\//i.test(value)
      ? { tier: 'L1', detail: '仅链接可回溯' , url: value }
      : { tier: 'L0', detail: '无外链的口述来源', url: '' }
  }
  const item = object(raw)
  const url = text(item.url || item.link || (item.doi ? `https://doi.org/${text(item.doi, 200)}` : ''), 500)
  const excerpt = text(item.matchedText || item.excerpt || item.sentence, FUSION_LIMITS.evidenceExcerpt)
  const hasAbstract = Boolean(text(item.abstract, 40)) || text(item.evidenceLevel || item.level, 8) === 'L2'
  const contentVerified = item.supported === true || item.status === 'sufficient'
    || ['public_abstract_text', 'local_note_text'].includes(text(item.validation, 40))
  if (item.unverified === true) return { tier: 'L0', detail: '标记为未核验', url }
  if (contentVerified && (excerpt || text(item.snapshotId, 30))) return { tier: 'L3', detail: '主张与服务端摘要/笔记存在文本对应', url }
  if (hasAbstract) return { tier: 'L2', detail: '有公开摘要可看，摘要不等于全文结论', url }
  if (url) return { tier: 'L1', detail: '仅书目元数据可回溯', url }
  return { tier: 'L0', detail: '没有可回溯来源', url: '' }
}

const TIER_RANK = { unverified: -1, L0: 0, L1: 1, L2: 2, L3: 3 }

/**
 * 已有 evidence → 展示层级。学习侧的每个结论都要能点开来源；
 * 缺证时不猜层级，显式 unverified，前端据此禁用「已核验」样式。
 */
export function evidenceTierForLearners(input = {}) {
  const src = object(input)
  const claim = text(src.claim, FUSION_LIMITS.claim)
  const rawEvidence = Array.isArray(src.evidence) ? src.evidence : src.evidence == null || src.evidence === '' ? [] : [src.evidence]
  const items = rawEvidence.slice(0, FUSION_LIMITS.evidenceList)
    .map(tierOfEvidenceItem)
    .filter(Boolean)
    .map((item) => ({ ...item, label: TIER_LABELS[item.tier] }))

  if (!items.length || items.every((item) => item.tier === 'L0')) {
    return {
      ok: true,
      claim,
      tier: 'unverified',
      label: TIER_LABELS.unverified,
      unverified: true,
      items,
      openable: false,
      note: '没有可回溯的外部来源。展示层必须标「未核验」，不得给这条结论配任何「有出处」的样式。',
    }
  }
  const best = items.reduce((acc, item) => (TIER_RANK[item.tier] > TIER_RANK[acc] ? item.tier : acc), 'L0')
  const openable = items.some((item) => /^https?:\/\//i.test(item.url))
  return {
    ok: true,
    claim,
    tier: best,
    label: TIER_LABELS[best],
    unverified: false,
    items,
    openable,
    note: best === 'L3'
      ? '主张有文本级对应；L3 也不等于全文、因果或统计结论已核验。'
      : `当前最强证据只到 ${best}；引用该结论时保留「${TIER_LABELS[best]}」标注。`,
  }
}

// ---------------------------------------------------------------------------
// 6. normalizeFusionState · 融合账本归一化（可读旧数据，绝不抛异常）
// ---------------------------------------------------------------------------

function normalizeSidequestRecord(raw, index) {
  const item = object(raw)
  const concept = text(item.concept, FUSION_LIMITS.concept)
  const claim = text(item.claim, FUSION_LIMITS.claim)
  const acceptance = dedupeTexts(item.acceptance, FUSION_LIMITS.acceptance, FUSION_LIMITS.acceptanceItem)
  const level = normalizeLearnerLevel(item.level ?? item.learnerLevel)
  const status = SIDQUEST_STATUSES.includes(text(item.status, 20)) ? text(item.status, 20) : 'offered'
  const verdictRaw = text(item.verdict ?? item.judge?.verdict, 30)
  return {
    id: text(item.id, 80) || `sq-${slug(concept || 'legacy', 24)}-${index}`,
    concept,
    claim,
    level,
    acceptance,
    status,
    evidenceCeiling: ['L1', 'L2', 'L3'].includes(text(item.evidenceCeiling ?? item.evidence?.ceiling, 4)) ? text(item.evidenceCeiling ?? item.evidence?.ceiling, 4) : level === 'advanced' ? 'L3' : 'L2',
    highRisk: item.highRisk === true || (Array.isArray(item.risk?.domains) && item.risk.domains.length > 0),
    ...(SIDQUEST_STATUSES.includes(status) && ['submitted', 'judged'].includes(status) && ARGUMENT_VERDICTS.includes(verdictRaw) ? { verdict: verdictRaw } : {}),
    createdAt: isoOrEmpty(item.createdAt ?? item.at),
  }
}

function normalizeTeachBackRecord(raw, index) {
  const item = object(raw)
  const title = text(item.title || item.artifactTitle, FUSION_LIMITS.artifactTitle)
  const levelRaw = text(item.level, 20)
  const level = TEACHBACK_LEVELS.includes(levelRaw) ? levelRaw : 'entry'
  const verdictRaw = text(item.verdict, 40).toLowerCase()
  const verdict = ARTIFACT_VERDICTS.includes(verdictRaw) ? verdictRaw : 'unknown'
  return {
    id: text(item.id, 80) || `tb-${slug(title || 'legacy', 24)}-${index}`,
    title,
    level,
    verdict,
    // 旧数据里可能存过 settled:true，读取时一律按不确定性话术重新把关
    settled: false,
    uncertaintyStatement: text(item.uncertaintyStatement ?? VERDICT_PHRASES[verdict].statement, 400),
    sourceCount: list(item.sources).length,
    createdAt: isoOrEmpty(item.createdAt ?? item.at),
  }
}

function normalizeQuestionRecord(raw, index) {
  const item = object(raw)
  const question = text(item.question ?? item.text ?? item.title, FUSION_LIMITS.questionText)
  const priorityRaw = text(item.priority, 20)
  const priorities = ['high', 'medium', 'low', 'deferred']
  const scoreRaw = Number(item.score)
  // 旧数据没有 score 时按 priority 反推一个保守分数，保证排序可读不崩
  const score = Number.isFinite(scoreRaw) ? round3(scoreRaw) : ({ high: 0.65, medium: 0.45, low: 0.25, deferred: 0.1 }[priorityRaw] ?? 0.2)
  return {
    id: text(item.id, 80) || `gq-${slug(question || 'legacy', 24)}-${index}`,
    conceptId: text(item.conceptId ?? item.concept, 80),
    question,
    bound: text(item.bound, 300),
    testable: item.testable !== false,
    score,
    priority: priorities.includes(priorityRaw) ? priorityRaw : score >= 0.62 ? 'high' : score >= 0.42 ? 'medium' : 'low',
    createdAt: isoOrEmpty(item.createdAt ?? item.at),
  }
}

/** 融合账本归一化：接受数组/半缺字段旧数据，缺字段给保守默认值，永不抛异常。 */
export function normalizeFusionState(input) {
  const src = Array.isArray(input) ? { sidequests: input } : object(input)
  const legacy = object(src.fusion)
  return {
    version: 1,
    sidequests: list(src.sidequests ?? legacy.sidequests).slice(0, FUSION_LIMITS.stateList).map(normalizeSidequestRecord),
    teachBacks: list(src.teachBacks ?? legacy.teachBacks ?? src.researchLessons).slice(0, FUSION_LIMITS.stateList).map(normalizeTeachBackRecord),
    questions: list(src.questions ?? legacy.questions ?? src.researchQuestions).slice(0, FUSION_LIMITS.stateList).map(normalizeQuestionRecord),
    updatedAt: isoOrEmpty(src.updatedAt),
  }
}
