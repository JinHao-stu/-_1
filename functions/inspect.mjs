// ============================================================
// COISLE v7 · AI 巡检诊断器（owner 专属）
// ------------------------------------------------------------
// 定位：站长（owner）定期问一句「这个站点现在健康吗、链路真的闭合吗」，
// 本模块把已注入的证据（事件账本、站点日志、四账本计划、运行记录、产物、
// 主张、能力索引、配置）过一遍确定性检查，输出 findings + score + proposals。
//
// 三条硬原则（为什么绝不自动修复）：
//  1. 教育产品里自动改代码 / 改密钥 / 改站点策略是不可接受的：一次误改会
//     静默地改变「学生看到的答案」，而答案错误没有回滚键。修复必须人批准。
//  2. 巡检只消费证据、不生产副作用：不发请求、不写文档、不改配置。
//     输入完全由调用方注入（routes / server / dev 脚本），保证同一输入
//     永远得到同一输出，可回放、可写进测试。
//  3. 每条 proposal 固定 humanApprovalRequired: true，与 signals.mjs 的
//     改进提案同一契约，前端审批链不用区分来源。
//
// 红线：所有 normalize 都能读缺字段的旧数据（事件可能是裸数组、runs 可能
// 没有 tier、facets 可能整列不存在），任何畸形输入都不抛异常。
// ============================================================

import { normalizeEventDoc, verifyEvents } from './events.mjs'
import { normalizeSiteLogs, verifySiteLogs } from './site-logs.mjs'
import { normalizeMastery } from './mastery.mjs'
import { buildImprovementProposals } from './signals.mjs'
import { resolveTurnBudget, BUDGET_TIERS } from './supervisor.mjs'

/** 固定严重度枚举：从低到高。排序用 SEVERITY_RANK，不要在别处再写一套。 */
export const SEVERITY = Object.freeze(['info', 'low', 'medium', 'high', 'critical'])
export const SEVERITY_RANK = Object.freeze(SEVERITY.reduce((map, level, index) => ({ ...map, [level]: index }), {}))
/** 四类检查，finding.category 只能取这四个值。 */
export const CATEGORIES = Object.freeze(['health', 'integrity', 'cost', 'linkage'])
export const INSPECT_VERSION = 1

export const DEFAULT_THRESHOLDS = Object.freeze({
  minSamples: 5,            // 样本不足只报 info，不制造告警噪音
  timeoutRate: 0.3,         // 模型超时占请求比
  casConflictRate: 0.05,    // CAS 写冲突比（usage/events 文档写重试）
  duplicateRequestRate: 0.02, // 重复 requestId 命中率：幂等层在漏
  tokensPerTurn: 15000,     // 单回合平均 token 上限
  deepTierShare: 0.4,       // deep+max 档占比上限
  degradedRate: 0.25,       // 降级/兜底回合占比上限
  facetsNullRate: 0.5,      // 四账本 facets 全空的概念占比上限
  unverifiedClaimRate: 0.3, // 无查证戳主张占比上限
  artifactStaleDays: 7,     // 产物写了没人读超过 N 天才算孤立
  maxEvidenceIds: 5,        // 每条 finding 携带的证据 id 上限
})

const SEVERITY_LABELS = { critical: '严重', high: '高', medium: '中', low: '低', info: '提示' }
const CATEGORY_LABELS = { health: '健康', integrity: '一致性', cost: '成本与扇出', linkage: '链路完整性' }

const text = (value, max = 300) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const num = (value, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}
const asList = (value, key = '') => {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') {
    const inner = key ? value[key] : undefined
    if (Array.isArray(inner)) return inner
    const firstArray = Object.values(value).find((item) => Array.isArray(item))
    if (Array.isArray(firstArray)) return firstArray
  }
  return []
}
const ratio = (part, total) => (total > 0 ? Math.round((part / total) * 10000) / 10000 : 0)
const isoAt = (value, fallback = '') => {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback
}
const daysOld = (at, now) => {
  const t = Date.parse(String(at || ''))
  if (!Number.isFinite(t)) return Infinity
  return (now.getTime() - t) / 86_400_000
}

const TIMEOUT_PATTERN = /\b408\b|timeout|timed out|超时|aborted|AbortError/i
const CONFLICT_PATTERN = /conflict|冲突|write_failed|events_write/i
const FALLBACK_PATTERN = /fallback|兜底|内置|builtin|built-in|seed[-_ ]example|示例课|占位/i

// ------------------------------------------------------------
// 归一化：一切输入都可能缺失、畸形或是旧形态，先归一再检查。
// ------------------------------------------------------------

function normalizeRuns(input) {
  return asList(input, 'runs').filter((run) => run && typeof run === 'object').slice(0, 500).map((raw, index) => {
    const usage = raw.usage && typeof raw.usage === 'object' ? raw.usage : {}
    const tokens = [raw.tokens, raw.totalTokens, usage.tokens, num(usage.promptTokens) + num(usage.completionTokens)]
      .map((v) => num(v, NaN)).find((v) => Number.isFinite(v) && v > 0)
    const tier = BUDGET_TIERS.includes(raw.budgetTier) ? raw.budgetTier : (BUDGET_TIERS.includes(raw.tier) ? raw.tier : '')
    return {
      id: text(raw.id || `run_${index}`, 100),
      kind: text(raw.kind, 60),
      status: text(raw.status, 40),
      at: isoAt(raw.at || raw.createdAt, ''),
      tier,
      fanout: Number.isFinite(Number(raw.fanout)) ? Math.max(0, Math.floor(Number(raw.fanout))) : null,
      tokens: Number.isFinite(tokens) ? Math.max(0, Math.floor(tokens)) : null,
      degraded: raw.degraded === true || raw.fallback === true || text(raw.meta?.source, 40) === 'fallback'
        || FALLBACK_PATTERN.test(text(raw.meta?.source, 40)),
      errorText: text(raw.error || raw.message || (Array.isArray(raw.steps) ? raw.steps.filter((s) => s?.type === 'error').map((s) => s?.message).join('\n') : ''), 600),
    }
  })
}

function normalizeArtifacts(input) {
  return asList(input, 'artifacts').filter((a) => a && typeof a === 'object').slice(0, 1000).map((raw, index) => ({
    id: text(raw.id || `artifact_${index}`, 180),
    kind: text(raw.kind, 40) || 'note',
    title: text(raw.title, 180),
    source: text(raw.source || raw.payload?.source, 120),
    at: isoAt(raw.at || raw.createdAt || raw.updatedAt, ''),
  })).filter((artifact) => artifact.id)
}

function normalizeClaims(input) {
  return asList(input, 'claims').filter((c) => c && typeof c === 'object').slice(0, 1000).map((raw, index) => ({
    id: text(raw.id || raw.claimId || `claim_${index}`, 120),
    // 一条主张算「有查证戳」：显式戳 / verdict / 挂过证据 id。任一即可，向后兼容。
    stamped: raw.stamped === true || Boolean(text(raw.stampedAt, 40)) || Boolean(text(raw.verifiedAt, 40))
      || Boolean(text(raw.verification?.verdict, 40)) || asList(raw.evidenceIds, '').length > 0 || asList(raw.evidence, '').length > 0,
  }))
}

function normalizeCapabilities(input) {
  const entries = asList(input?.entries ?? input, 'entries')
  return entries.filter((e) => e && typeof e === 'object').slice(0, 2000).map((raw, index) => ({
    kind: text(raw.kind, 40) || 'tool',
    id: text(raw.id || `cap_${index}`, 100),
    name: text(raw.name, 120),
    retiredAt: text(raw.retiredAt, 40),
    trustLevel: text(raw.trustLevel, 40),
    destructive: raw.destructive === true,
  }))
}

function normalizeConfig(input) {
  const source = input && typeof input === 'object' ? input : {}
  const profiles = asList(source.profiles, '').filter((p) => p && typeof p === 'object').map((p) => ({
    id: text(p.id, 100),
    name: text(p.name || p.label, 120),
    type: text(p.type, 40) || 'openai',
    baseUrl: text(p.baseUrl, 600),
    model: text(p.model, 160),
    hasKey: Boolean(p.apiKey) || p.hasKey === true,
  }))
  const modules = asList(source.modules, '').filter((m) => m && typeof m === 'object').map((m) => ({
    name: text(m.name || m.module || m.id, 120),
    // 孤岛判定：仍走 localStorage 的模块。接受三种历史写法。
    localStorage: m.localStorage === true || m.usesLocalStorage === true || text(m.storage, 40).toLowerCase() === 'localstorage',
  }))
  const thresholds = source.inspection && typeof source.inspection === 'object' ? source.inspection : {}
  const merged = { ...DEFAULT_THRESHOLDS }
  for (const key of Object.keys(DEFAULT_THRESHOLDS)) {
    if (Number.isFinite(Number(thresholds[key]))) merged[key] = Math.max(0, Number(thresholds[key]))
  }
  return {
    profiles,
    activeProfileId: text(source.activeProfileId, 100),
    siteMax: BUDGET_TIERS.includes(source.siteMax) ? source.siteMax : 'max',
    modules,
    thresholds: merged,
  }
}

/**
 * 归一化巡检输入：任何字段缺失/为 null/是旧裸数组形态都要能读。
 * 返回一份冻结形状的快照，runInspection 只消费这份快照。
 */
export function normalizeInspection(input = {}) {
  const source = input && typeof input === 'object' ? input : {}
  const now = source.now instanceof Date && Number.isFinite(source.now.getTime())
    ? new Date(source.now.getTime())
    : (Number.isFinite(Date.parse(String(source.now ?? ''))) ? new Date(source.now) : new Date())
  const eventDoc = normalizeEventDoc(source.events ?? [])
  const config = normalizeConfig(source.config)
  return {
    eventDoc,
    events: [...eventDoc.archive, ...eventDoc.events],
    siteLogDoc: normalizeSiteLogs(source.siteLogs ?? source.logs ?? {}),
    mastery: normalizeMastery(source.plan?.mastery ?? source.plan?.concepts ?? source.mastery ?? source.plan ?? {}, now),
    runs: normalizeRuns(source.runs),
    artifacts: normalizeArtifacts(source.artifacts),
    claims: normalizeClaims(source.claims),
    capabilities: normalizeCapabilities(source.capabilities),
    config,
    now,
  }
}

// ------------------------------------------------------------
// finding / proposal 构造器
// ------------------------------------------------------------

function finding({ id, category, severity, title, detail, metric = {}, evidence = [] }) {
  if (!SEVERITY.includes(severity)) severity = 'low'
  if (!CATEGORIES.includes(category)) category = 'health'
  return {
    id: text(id, 120),
    category,
    severity,
    title: text(title, 200),
    detail: text(detail, 600),
    metric: metric && typeof metric === 'object' && !Array.isArray(metric)
      ? Object.fromEntries(Object.entries(metric).slice(0, 12).map(([k, v]) => [text(k, 40), typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10000) / 10000 : text(v, 120)]))
      : {},
    evidence: evidence.map((item) => text(item, 120)).filter(Boolean).slice(0, DEFAULT_THRESHOLDS.maxEvidenceIds),
  }
}

/** finding → 提案：一律要人审批。自动修复在教育产品里等于未经同意改学生看到的答案。 */
function toProposal(item, now) {
  return {
    id: `improvement-inspect-${item.id}`,
    kind: 'inspection',
    title: item.title,
    reason: item.detail,
    evidence: [{ type: 'inspection-finding', findingId: item.id, category: item.category, severity: item.severity, ...item.metric }],
    observedAt: now.toISOString(),
    humanApprovalRequired: true,
  }
}

// ------------------------------------------------------------
// 四类检查（全部确定性、纯函数）
// ------------------------------------------------------------

function isProfileUsable(profile) {
  if (!profile.baseUrl || !profile.model) return false
  if (profile.type === 'ollama') return true
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(profile.baseUrl)) return true
  return profile.hasKey
}

function checkHealth(snapshot) {
  const findings = []
  const { config, events, runs, now } = snapshot
  const recent = events.filter((e) => daysOld(e.at, now) <= 14)

  // 1a. provider 配置可用性
  if (!config.profiles.length) {
    findings.push(finding({
      id: 'health.provider-missing', category: 'health', severity: 'medium',
      title: '站点没有任何模型配置（profile）',
      detail: '所有 profile 为空：非站长用户与站点默认调用都会直接失败。请在站长面板配置至少一个可用模型。',
      metric: { profiles: 0 },
    }))
  } else {
    const usable = config.profiles.filter(isProfileUsable)
    if (!usable.length) {
      findings.push(finding({
        id: 'health.provider-missing', category: 'health', severity: 'critical',
        title: '全部 profile 都不可用',
        detail: `${config.profiles.length} 个 profile 均缺 baseUrl/model 或没有 API Key，模型调用会整体失败。`,
        metric: { profiles: config.profiles.length, usable: 0 },
        evidence: config.profiles.map((p) => p.id || p.name),
      }))
    } else if (config.activeProfileId && !config.profiles.some((p) => p.id === config.activeProfileId)) {
      findings.push(finding({
        id: 'health.provider-active-orphan', category: 'health', severity: 'low',
        title: 'activeProfileId 指向不存在的 profile',
        detail: `activeProfileId=${config.activeProfileId} 不在列表里，会回落到第一个 profile，行为与站长预期可能不一致。`,
        metric: { activeProfileId: config.activeProfileId },
      }))
    }
  }

  // 1b. 超时率
  const requested = recent.filter((e) => e.type === 'model.requested' || e.type === 'model.completed' || e.type === 'model.failed').length
  const failedTimeout = recent.filter((e) => e.type === 'model.failed'
    && TIMEOUT_PATTERN.test(`${text(e.payload?.reason)} ${text(e.payload?.message)} ${text(e.payload?.error)}`)).length
  const runTimeouts = runs.filter((r) => r.status === 'failed' && TIMEOUT_PATTERN.test(r.errorText)).length
  const timeoutHits = failedTimeout + runTimeouts
  const timeoutRate = ratio(timeoutHits, Math.max(1, requested || runs.length))
  const samples = requested || runs.length
  if (samples < config.thresholds.minSamples) {
    if (timeoutHits) findings.push(finding({
      id: 'health.timeout-rate', category: 'health', severity: 'info',
      title: '出现超时样本，但量不足以判异常',
      detail: `样本 ${samples} 条，超时 ${timeoutHits} 次；低于最小样本量 ${config.thresholds.minSamples}，仅提示不告警。`,
      metric: { samples, timeoutHits, rate: timeoutRate },
    }))
  } else if (timeoutRate >= config.thresholds.timeoutRate) {
    findings.push(finding({
      id: 'health.timeout-rate', category: 'health', severity: 'high',
      title: `模型调用超时率 ${(timeoutRate * 100).toFixed(1)}% 异常`,
      detail: `近 14 天 ${samples} 次调用中 ${timeoutHits} 次超时（阈值 ${(config.thresholds.timeoutRate * 100).toFixed(0)}%）。建议巡检上游供应商状态与超时配置，不要盲目加重试。`,
      metric: { samples, timeoutHits, rate: timeoutRate },
      evidence: recent.filter((e) => e.type === 'model.failed').slice(0, 8).map((e) => e.id),
    }))
  }
  return findings
}

function checkIntegrity(snapshot) {
  const findings = []
  const { eventDoc, events, siteLogDoc, config, runs, now } = snapshot
  const recent = events.filter((e) => daysOld(e.at, now) <= 14)

  // 2a. 事件哈希链断链
  const eventChain = verifyEvents(eventDoc)
  if (!eventChain.ok) {
    findings.push(finding({
      id: 'integrity.event-chain', category: 'integrity', severity: 'critical',
      title: '事件账本哈希链断裂',
      detail: `verifyEvents 报告断链位置 ${eventChain.brokenAt || '未知'}。事件账本是回放与审批的依据，断链意味着篡改或截断 bug，先封存现场再排查写入方。`,
      metric: { count: eventChain.count, brokenAt: eventChain.brokenAt },
      evidence: [eventChain.brokenAt],
    }))
  }

  // 2b. 站点日志断链
  const logChain = verifySiteLogs(siteLogDoc)
  if (!logChain.ok) {
    findings.push(finding({
      id: 'integrity.sitelog-chain', category: 'integrity', severity: 'high',
      title: '站点日志哈希链断裂',
      detail: `站点日志在 ${logChain.brokenAt || '未知'} 处校验失败，管理审计线索不再可信。`,
      metric: { count: siteLogDoc.events.length, brokenAt: logChain.brokenAt },
      evidence: [logChain.brokenAt],
    }))
  }

  // 2c. CAS 冲突率：站点日志与运行记录里的写冲突信号
  const logWrites = siteLogDoc.events.length
  const logConflicts = siteLogDoc.events.filter((l) => CONFLICT_PATTERN.test(`${text(l.kind)} ${text(l.message)}`)).length
  const runConflicts = runs.filter((r) => /conflict/i.test(r.status)).length
  const conflictTotal = logConflicts + runConflicts
  const casRate = ratio(conflictTotal, Math.max(1, logWrites))
  if (logWrites >= config.thresholds.minSamples && casRate >= config.thresholds.casConflictRate) {
    findings.push(finding({
      id: 'integrity.cas-conflict', category: 'integrity', severity: 'high',
      title: `CAS 写冲突率 ${(casRate * 100).toFixed(1)}%`,
      detail: `站点日志 ${logWrites} 条中 ${logConflicts} 条、运行记录 ${runConflicts} 条报写冲突。多端并发写同一文档在超阈值，重试风暴会放大；先看写入方是否绕过了 CAS 层。`,
      metric: { logWrites, logConflicts, runConflicts, rate: casRate },
    }))
  }

  // 2d. 重复 requestId 命中率：幂等键在漏
  const withRequestId = recent.filter((e) => e.requestId)
  const seen = new Set()
  const dupKeys = new Set()
  for (const e of withRequestId) {
    const key = `${e.type}:${e.requestId}`
    if (seen.has(key)) dupKeys.add(key)
    seen.add(key)
  }
  const dupRate = ratio(dupKeys.size, Math.max(1, withRequestId.length))
  if (withRequestId.length >= config.thresholds.minSamples && dupRate >= config.thresholds.duplicateRequestRate) {
    findings.push(finding({
      id: 'integrity.duplicate-request', category: 'integrity', severity: 'medium',
      title: `重复 requestId 命中率 ${(dupRate * 100).toFixed(1)}%`,
      detail: `同一 type:requestId 被记账 ${dupKeys.size} 次。幂等层没拦住重复执行，token 消耗与账本都会虚增。`,
      metric: { withRequestId: withRequestId.length, duplicateKeys: dupKeys.size, rate: dupRate },
      evidence: [...dupKeys].slice(0, 8),
    }))
  }
  return findings
}

function checkCost(snapshot) {
  const findings = []
  const { runs, config, now } = snapshot
  const recent = runs.filter((r) => daysOld(r.at, now) <= 14)
  const minSamples = config.thresholds.minSamples
  const t = config.thresholds

  // 3a. 每回合 token
  const tokenRuns = recent.filter((r) => r.tokens !== null && r.tokens > 0)
  const avgTokens = tokenRuns.length ? Math.round(tokenRuns.reduce((sum, r) => sum + r.tokens, 0) / tokenRuns.length) : 0
  if (tokenRuns.length >= minSamples && avgTokens > t.tokensPerTurn) {
    findings.push(finding({
      id: 'cost.tokens-per-turn', category: 'cost', severity: 'medium',
      title: `单回合平均 ${avgTokens} token，超预算 ${(t.tokensPerTurn)}`,
      detail: '近 14 天回合平均 token 异常偏高。常见原因是上下文没做预算裁剪或委派轮次没收敛；先定位最贵的几个 run，再决定是否收紧 context-budget。',
      metric: { samples: tokenRuns.length, avgTokens },
      evidence: tokenRuns.slice().sort((a, b) => b.tokens - a.tokens).slice(0, 5).map((r) => r.id),
    }))
  }

  // 3b. 扇出与预算档不符（supervisor.enforceFanout 的上限口径）
  const overFanout = recent.filter((r) => {
    if (!r.tier || r.fanout === null) return false
    return r.fanout > resolveTurnBudget(r.tier, { siteMax: config.siteMax }).fanout
  })
  if (overFanout.length) {
    findings.push(finding({
      id: 'cost.fanout-over-budget', category: 'cost', severity: 'high',
      title: `${overFanout.length} 个回合扇出数超出所选预算档`,
      detail: 'enforceFanout 的档位上限被绕过（可能是旧链路没走 supervisor）。档位是用户对成本的承诺，超出即违约。',
      metric: { overFanout: overFanout.length, tiers: [...new Set(overFanout.map((r) => r.tier))].join(',') },
      evidence: overFanout.slice(0, 5).map((r) => r.id),
    }))
  }

  // 3c. 极深档占比
  const tiered = recent.filter((r) => r.tier)
  const deepShare = ratio(tiered.filter((r) => r.tier === 'deep' || r.tier === 'max').length, Math.max(1, tiered.length))
  if (tiered.length >= minSamples && deepShare > t.deepTierShare) {
    findings.push(finding({
      id: 'cost.deep-tier-share', category: 'cost', severity: 'medium',
      title: `deep/max 档占比 ${(deepShare * 100).toFixed(0)}% 偏高`,
      detail: '大量回合走极深档：要么默认档位配置漂移，要么路由没有按任务复杂度降档。成本会成倍上升。',
      metric: { tiered: tiered.length, deepShare },
    }))
  }

  // 3d. 降级率
  const degraded = recent.filter((r) => r.degraded).length
  const degradedRate = ratio(degraded, Math.max(1, recent.length))
  if (recent.length >= minSamples && degradedRate > t.degradedRate) {
    findings.push(finding({
      id: 'cost.degraded-rate', category: 'cost', severity: 'medium',
      title: `降级/兜底回合占比 ${(degradedRate * 100).toFixed(0)}%`,
      detail: '超过四分之一的回合走了降级路径。用户在拿「假装有答案」的内容学习，要么修上游，要么把降级如实暴露给用户。',
      metric: { recent: recent.length, degraded, rate: degradedRate },
      evidence: recent.filter((r) => r.degraded).slice(0, 5).map((r) => r.id),
    }))
  }
  return findings
}

function checkLinkage(snapshot) {
  const findings = []
  const { events, artifacts, claims, capabilities, config, now } = snapshot
  const recent = events.filter((e) => daysOld(e.at, now) <= 14)
  const t = config.thresholds

  // 4a. 四账本空列率：facets 全 null 的概念占比
  const concepts = snapshot.mastery.concepts
  const withHistory = concepts.filter((c) => c.attempts > 0)
  const facetsEmpty = concepts.filter((c) => {
    const facets = c.facets
    return !facets || Object.values(facets).every((v) => v === null || v === undefined)
  })
  const emptyRate = ratio(facetsEmpty.length, Math.max(1, concepts.length))
  if (concepts.length >= t.minSamples && emptyRate > t.facetsNullRate) {
    findings.push(finding({
      id: 'linkage.facets-empty', category: 'linkage', severity: 'medium',
      title: `四账本空列率 ${(emptyRate * 100).toFixed(0)}%`,
      detail: '多数概念的 facets（即时正确/提示依赖/迁移/延迟保持）全为 null：账本只剩一个总分，自适应调度和考核门都退化。多半是作答没有带 surface/itemKind 元数据，先修采集端而不是补数字。',
      metric: { concepts: concepts.length, empty: facetsEmpty.length, withHistory: withHistory.length, rate: emptyRate },
      evidence: facetsEmpty.slice(0, 5).map((c) => c.id),
    }))
  }

  // 4b. 无查证戳的主张数：claims 文档 + 事件账本双口径
  const unstampedFromDoc = claims.filter((c) => !c.stamped)
  const claimEvents = new Map()
  for (const e of recent) {
    if (e.type === 'claim.created') claimEvents.set(text(e.payload?.claimId || e.requestId || e.id, 120), e)
  }
  const stampedRefs = new Set()
  for (const e of recent) {
    if (e.type === 'verification.stamped' || e.type === 'evidence.linked') {
      const ref = text(e.payload?.claimId || e.requestId || '', 120)
      if (ref) stampedRefs.add(ref)
    }
  }
  const unstampedFromEvents = [...claimEvents.keys()].filter((id) => !stampedRefs.has(id))
  const claimTotal = claims.length || claimEvents.size
  const unstampedTotal = claims.length ? unstampedFromDoc.length : unstampedFromEvents.length
  const unstampedRate = ratio(unstampedTotal, Math.max(1, claimTotal))
  if (claimTotal >= t.minSamples && unstampedRate > t.unverifiedClaimRate) {
    findings.push(finding({
      id: 'linkage.unverified-claims', category: 'linkage', severity: 'high',
      title: `${unstampedTotal} 条主张没有查证戳（占比 ${(unstampedRate * 100).toFixed(0)}%）`,
      detail: 'G-证据硬门在漏：结论没有可回溯的 verification.stamped / evidence.linked 就流到了用户面前。查一下是哪条链路绕过了 handleEvidenceClaims。',
      metric: { claims: claimTotal, unstamped: unstampedTotal, rate: unstampedRate },
      evidence: (claims.length ? unstampedFromDoc.map((c) => c.id) : unstampedFromEvents).slice(0, 5),
    }))
  }

  // 4c. 孤立产物：写了没人读
  const referenced = new Set()
  for (const e of recent) {
    for (const value of Object.values(e.payload || {})) {
      const items = Array.isArray(value) ? value : [value]
      for (const item of items) {
        const token = text(item, 200)
        if (token) referenced.add(token)
      }
    }
  }
  for (const cap of capabilities) referenced.add(cap.id)
  const orphan = artifacts.filter((a) => !referenced.has(a.id) && daysOld(a.at, now) > t.artifactStaleDays)
  if (orphan.length) {
    findings.push(finding({
      id: 'linkage.orphan-artifacts', category: 'linkage', severity: 'low',
      title: `${orphan.length} 个孤立产物（写入后 ${t.artifactStaleDays} 天无人引用）`,
      detail: '产物发出去后没有进任何事件/主张/能力引用链，可能是生成后即弃的失败产出，检查对应触发路径是否还值得保留。',
      metric: { artifacts: artifacts.length, orphan: orphan.length },
      evidence: orphan.slice(0, 5).map((a) => a.id),
    }))
  }

  // 4d. 孤岛状态残留：仍走 localStorage 的模块
  const islands = config.modules.filter((m) => m.localStorage)
  if (islands.length) {
    findings.push(finding({
      id: 'linkage.localstorage-islands', category: 'linkage', severity: 'medium',
      title: `${islands.length} 个模块仍走 localStorage`,
      detail: '这些状态没有进服务端文档账本，换设备/清缓存即丢失，且巡检与回放都看不见它们。按模块迁移到文档存储，不要偷偷搬运用户数据。',
      metric: { modules: config.modules.length, islands: islands.length },
      evidence: islands.slice(0, 5).map((m) => m.name),
    }))
  }

  // 4e. 内置/兜底内容残留扫描（v6.17.0 已删纯生成兜底，这里防回潮）
  const residue = []
  for (const e of recent) {
    const blob = `${text(e.payload?.source, 40)} ${text(e.payload?.fallback)} ${e.type === 'lesson.phase' ? text(e.payload?.reason, 40) : ''}`
    if (e.payload?.source === 'fallback' || e.payload?.fallback === true || FALLBACK_PATTERN.test(blob)) residue.push(`evt:${e.id}`)
  }
  for (const a of artifacts) if (FALLBACK_PATTERN.test(a.source) || FALLBACK_PATTERN.test(a.title)) residue.push(`artifact:${a.id}`)
  for (const c of capabilities) if (FALLBACK_PATTERN.test(`${c.id} ${c.name}`)) residue.push(`cap:${c.kind}:${c.id}`)
  if (residue.length) {
    findings.push(finding({
      id: 'linkage.fallback-residue', category: 'linkage', severity: 'medium',
      title: `检出 ${residue.length} 处内置/兜底内容残留`,
      detail: 'v6.17.0 已改为纯生成，兜底假课与内置填充不应再出现。残留会让「答案」来路不可追溯，需要定位是哪条旧链路还在产出这类内容。',
      metric: { residue: residue.length },
      evidence: residue.slice(0, 5),
    }))
  }
  return findings
}

// ------------------------------------------------------------
// 汇总
// ------------------------------------------------------------

const SEVERITY_PENALTY = { critical: 35, high: 15, medium: 7, low: 3, info: 0 }

/** severity 排序稳定：等级 → 类别 → id，任何两次相同输入顺序一致。 */
export function sortFindings(findings) {
  return findings.slice().sort((a, b) =>
    (SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    || String(a.category).localeCompare(String(b.category))
    || String(a.id).localeCompare(String(b.id)))
}

/** 给 UI 的短文案：一句总数 + 每类一行，超标的类别排前面。 */
export function summarize(findings) {
  const list = Array.isArray(findings) ? findings.filter((f) => f && typeof f === 'object') : []
  if (!list.length) return { headline: '巡检通过：未发现需要站长处理的问题。', lines: [], counts: {} }
  const worst = sortFindings(list)[0]
  const byCategory = new Map()
  for (const f of list) {
    const cur = byCategory.get(f.category) || { count: 0, worst: 'info' }
    cur.count += 1
    if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[cur.worst]) cur.worst = f.severity
    byCategory.set(f.category, cur)
  }
  const lines = [...byCategory.entries()]
    .sort((a, b) => SEVERITY_RANK[b[1].worst] - SEVERITY_RANK[a[1].worst] || b[1].count - a[1].count)
    .map(([category, cur]) => `${CATEGORY_LABELS[category] || category}：${cur.count} 项，最高 ${SEVERITY_LABELS[cur.worst] || cur.worst}`)
  const counts = Object.fromEntries(SEVERITY.map((s) => [s, list.filter((f) => f.severity === s).length]))
  return {
    headline: `发现 ${list.length} 项问题，最严重：${worst.title}`,
    worstSeverity: worst.severity,
    lines,
    counts,
  }
}

/**
 * 主入口。所有输入由调用方注入；本函数不发消息、不写文档、不抛异常。
 * @returns {{findings: array, score: number, proposals: array, at: string}}
 */
export function runInspection(input = {}) {
  let snapshot
  try {
    snapshot = normalizeInspection(input)
  } catch {
    // normalize 都兜不住时（理论上不应发生），返回空报告而不是炸掉调用方。
    const at = new Date().toISOString()
    return { findings: [], score: 0, proposals: [], at, error: 'inspection_normalize_failed' }
  }
  const checks = [checkHealth, checkIntegrity, checkCost, checkLinkage]
  const findings = []
  for (const [index, check] of checks.entries()) {
    try {
      findings.push(...(check(snapshot) || []))
    } catch {
      findings.push(finding({
        id: `inspection.check-${CATEGORIES[index]}`, category: CATEGORIES[index], severity: 'low',
        title: `${CATEGORY_LABELS[CATEGORIES[index]]}检查内部失败`,
        detail: '该类别检查抛出异常，已按诊断隔离处理；通常是输入结构比旧数据还畸形，需要看调用方注入了什么。',
      }))
    }
  }
  const ordered = sortFindings(findings)

  let score = 100
  for (const f of ordered) score -= SEVERITY_PENALTY[f.severity] ?? 0
  score = Math.max(0, Math.min(100, Math.round(score)))

  // 提案 = 巡检发现（>= medium 才值得占审批带宽）+ 复用 signals 的既有改进提案。
  const proposals = ordered.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium).map((f) => toProposal(f, snapshot.now))
  try {
    const reusable = buildImprovementProposals({ runs: input?.runs, mastery: snapshot.mastery }, snapshot.now)
    for (const p of (Array.isArray(reusable) ? reusable : [])) {
      if (!p || proposals.some((item) => item.id === p.id)) continue
      proposals.push({ ...p, humanApprovalRequired: true })
    }
  } catch { /* 复用失败不影响巡检本身 */ }

  return {
    findings: ordered,
    score,
    proposals,
    at: snapshot.now.toISOString(),
    meta: { version: INSPECT_VERSION, events: snapshot.events.length, runs: snapshot.runs.length, artifacts: snapshot.artifacts.length },
  }
}
