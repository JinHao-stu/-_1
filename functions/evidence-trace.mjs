/**
 * COISLE v7 · S19/W14 —— 证据抽屉的后端：点一条论断，看它凭什么、查过没有、当时怎么定的。
 * ------------------------------------------------------------
 * 全部纯函数：零网络、零 IO、脏输入不抛、同输入同输出（可进 dev/*-test.mjs 门禁）。
 *
 * 为什么要单独一个模块而不是前端直接翻事件流：
 *  - 事件流是按时间排的原始记录，论断是按内容聚的；两边对不上就会画出"看起来有证据"的空链。
 *  - 戳的原文（来源正文）本来就不落账本，这里只做「有没有、过没过、谁签的」的对账。
 *  - 限流必须和判定同处一套确定性代码里，云端与本地才可能同构（红线：functions/ 唯一实现）。
 *
 * 三条不撒谎的规矩：
 *  1. 没有戳就说没有，不拿"有来源"冒充"已查证"；
 *  2. 被截断的证据（truncatedAt）与 L0/L1 独撑要显式标 ineligibleSupport；
 *  3. 决策回放只列真实落账的事件，缺环节就报 missingSteps，不补一个听起来合理的故事。
 */

import { EVIDENCE_TIERS, factKey } from './assembly.mjs'
import { normalizeVerifierStamp, verifyStampSignature } from './verifier.mjs'

const str = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const list = (value) => (Array.isArray(value) ? value : [])

export const TRACE_LIMITS = Object.freeze({
  claim: 800,
  sources: 12,
  stamps: 24,
  events: 400,
  replay: 24,
  windowHours: 72,
  rateMax: 20,
  rateWindowMs: 60000,
})

/** 与论断相关的事件类型（写死白名单：抽屉只展示能追溯到落账动作的东西）。 */
const REPLAY_TYPES = Object.freeze([
  'claim.created',
  'evidence.linked',
  'evidence.rejected',
  'verification.stamped',
  'verification.failed',
  'verifier.write_denied',
  'assembly.drafted',
  'assembly.blocked',
  'assembly.downgraded',
  'assembly.conflict_recorded',
  'ui.regen.stamps_reused',
  'ui.regen.needs_reverify',
  'ui.regen.blocked',
  'delegation.dispatched',
  'delegation.return_judged',
  'delegation.rejected',
  'learning.observation',
  'disclosure.blocked',
  'evaluation.completed',
  'inspection.flagged',
])

/* --------------------------- 来源 --------------------------- */

function sourceRow(raw) {
  if (!isRecord(raw)) return null
  const url = str(raw.url, 600)
  // 戳里的来源用 level 记层级，事件里用 tier：两种都要读得出来，否则一律掉到 L2 就看不出弱证据了。
  const tier = [raw.tier, raw.level, raw.evidenceLevel].find((value) => EVIDENCE_TIERS.includes(value)) || ''
  const truncatedAt = Number(raw.truncatedAt) || 0
  const row = {
    id: str(raw.id || raw.sourceId, 100) || (url ? `src_${factKey('url', url).slice(0, 24)}` : ''),
    title: str(raw.title || raw.name || url, 200),
    url,
    tier: tier || 'L2',
    declaredTier: tier || '',
    truncated: truncatedAt > 0,
    truncatedAt: truncatedAt || null,
    chars: Number(raw.chars) || 0,
    kind: str(raw.kind, 40),
  }
  if (!row.id && !row.url && !row.title) return null
  return row
}

function collectSources({ events = [], docs = [], blockEvidence = [], stampRows = [] }) {
  const byId = new Map()
  const add = (raw, origin) => {
    const row = sourceRow({ ...raw, origin })
    if (!row || (!row.url && !row.title)) return
    // 同一条来源在戳里叫 s2、在事件里叫 e2：按 URL 去重，否则抽屉会把一份材料列成两条撑场面。
    const key = row.url || row.id || row.title
    const previous = byId.get(key)
    // 同一来源在多份文档里重复出现时，保留最强的一次声明（层级 + 是否有正文）。
    if (previous && (previous.chars >= row.chars && previous.tier <= row.tier)) return
    byId.set(key, row)
  }
  // 戳里落的来源只有 id/url/层级/字数（正文按设计不入账），但抽屉必须能列出它们。
  for (const stamp of list(stampRows)) for (const raw of list(stamp.sources)) add(raw, 'stamp')
  for (const event of events) {
    if (!isRecord(event)) continue
    const payload = isRecord(event.payload) ? event.payload : {}
    for (const raw of list(payload.sources)) add(raw, event.type)
    for (const raw of list(payload.evidence)) add({ url: typeof raw === 'string' ? '' : raw?.url, title: typeof raw === 'string' ? raw : raw?.title || raw?.id, id: typeof raw === 'string' ? '' : raw?.id }, event.type)
    if (event.type === 'evidence.linked' && (payload.url || payload.title)) {
      add({ id: payload.evidenceId, url: payload.url, title: payload.title, tier: payload.tier, truncatedAt: payload.truncatedAt, chars: payload.chars }, event.type)
    }
  }
  for (const doc of docs) {
    if (!isRecord(doc)) continue
    for (const raw of list(doc.sources)) add(raw, 'doc')
    for (const item of list(doc.claims)) for (const raw of list(item?.evidence)) add(raw, 'claim')
  }
  for (const raw of list(blockEvidence)) {
    if (typeof raw === 'string') add({ title: raw }, 'block')
    else add(raw, 'block')
  }
  return [...byId.values()].slice(0, TRACE_LIMITS.sources)
}

/* --------------------------- 戳 --------------------------- */

function collectStamps({ messages = [], events = [], inline = [], claim, claimId, now }) {
  // 只认三种硬连接：显式 claimId、同一 claimKey、同一论断原文。
  // 不去猜 clm_xxx：戳的 claimId 由 verifier 自己的哈希算，这里再造一个只会假匹配。
  const wanted = new Set([str(claimId, 100)].filter(Boolean))
  const claimKey = claim ? factKey('claim', claim) : ''
  const out = []
  const seen = new Set()
  const push = (raw, origin) => {
    if (!isRecord(raw)) return
    // 没有签名值的记录只是事件摘要，不是戳：抽屉只展示能被验签的戳，摘要走决策回放。
    if (!raw.signature || !str(raw.signature.value, 128)) return
    // 先对**原始行**验签再归一：normalizeVerifierStamp 会补默认字段，
    // 拿归一后的对象算指纹会把合法戳判成篡改（假告警比漏报更糟）。
    const signature = verifyStampSignature(raw)
    const stamp = normalizeVerifierStamp(raw)
    if (!stamp) return
    const matches = wanted.has(stamp.claimId)
      || (claimKey && stamp.claimKey === claimKey)
      || (claim && str(stamp.claim, TRACE_LIMITS.claim) === str(claim, TRACE_LIMITS.claim))
    if (!matches) return
    const row = {
      id: stamp.id,
      at: stamp.at,
      verdict: stamp.verdict,
      pass: stamp.pass === true,
      failClosed: stamp.failClosed === true,
      reason: str(stamp.reason, 160),
      claim: str(stamp.claim, TRACE_LIMITS.claim),
      claimId: stamp.claimId,
      model: str(stamp.model?.model || stamp.model?.id || stamp.model?.name, 60),
      modelTier: str(stamp.modelTier, 20),
      versions: {
        verifier: str(stamp.versions?.verifier, 40),
        prompt: str(stamp.versions?.prompt, 40),
        rules: str(stamp.versions?.rules, 40),
        validator: str(stamp.versions?.validator, 60),
      },
      sources: list(stamp.sources).map((item) => ({ id: str(item.id, 100), url: str(item.url, 600), level: str(item.level, 4), tier: str(item.tier, 4), truncated: Number(item.truncatedAt) > 0 })),
      atoms: list(stamp.atoms).map((item) => ({ key: str(item.key, 80), kind: str(item.kind, 20), text: str(item.text, 60) })),
      rounds: list(stamp.rounds).map((item) => ({ round: Number(item.round) || 0, name: str(item.name, 40), status: str(item.status, 12), detail: str(item.detail, 120) })),
      signatureOk: signature.ok === true,
      signatureReason: signature.ok ? '' : str(signature.reason, 80),
      origin,
      ageMs: Math.max(0, (Number(new Date(stamp.at).getTime()) || now) - now),
    }
    if (seen.has(row.id)) return
    seen.add(row.id)
    out.push(row)
  }
  for (const message of list(messages)) {
    if (!isRecord(message)) continue
    for (const raw of list(message.meta?.stamps)) push(raw, 'message')
    for (const doc of list(message.ui)) for (const raw of list(doc?.meta?.stamps)) push(raw, 'document')
  }
  for (const raw of list(inline)) push(raw, 'request')
  for (const event of list(events)) {
    if (!isRecord(event) || event.type !== 'verification.stamped') continue
    const payload = isRecord(event.payload) ? event.payload : {}
    push(payload.stamp || payload, 'event')
  }
  out.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return out.slice(0, TRACE_LIMITS.stamps)
}

/**
 * 同一份文档里**别的论断**的戳。它们不能给本句背书，但必须说出来：
 * 「这一句压根没查过」和「查过、核的是另一句」是两件事，
 * 混成一句"还没有查证戳"会把用户推向重复复核，也会让站长把覆盖率读错。
 */
function collectAdjacentStamps({ messages = [], inline = [], claim, claimId, limit = 6 }) {
  const mine = new Set([str(claimId, 100), claim ? factKey('claim', claim) : ''].filter(Boolean))
  const rows = [...list(inline)]
  for (const message of list(messages)) {
    rows.push(...list(message?.meta?.stamps))
    for (const doc of list(message?.ui)) rows.push(...list(doc?.meta?.stamps))
  }
  const out = []
  const seen = new Set()
  for (const raw of rows) {
    if (!isRecord(raw) || !raw.signature || !str(raw.signature.value, 128)) continue
    const normalized = normalizeVerifierStamp(raw)
    if (!normalized || !normalized.id || seen.has(normalized.id)) continue
    const isMine = mine.has(str(normalized.claimId, 100))
      || mine.has(str(normalized.claimKey, 120))
      || (claim && str(normalized.claim, TRACE_LIMITS.claim) === str(claim, TRACE_LIMITS.claim))
    if (isMine) continue
    seen.add(normalized.id)
    out.push({
      id: normalized.id,
      claim: str(normalized.claim, TRACE_LIMITS.claim),
      verdict: normalized.verdict,
      pass: normalized.pass === true,
      at: normalized.at,
      signatureOk: verifyStampSignature(raw).ok === true,
    })
    if (out.length >= limit) break
  }
  return out
}

/* --------------------------- 决策回放 --------------------------- */

const STEP_LABELS = {
  'claim.created': '提出论断',
  'evidence.linked': '挂上来源',
  'evidence.rejected': '拒掉一条证据',
  'verification.stamped': '三轮对抗核验盖戳',
  'verification.failed': '核验未通过（仍留了记录）',
  'verifier.write_denied': '查证会话被塞写句柄，已拦截',
  'assembly.drafted': '组装成稿',
  'assembly.blocked': '组装被拦：证据不够',
  'assembly.downgraded': '组装降级',
  'assembly.conflict_recorded': '冲突并置保留',
  'ui.regen.stamps_reused': '重生成沿用旧戳（只改排版）',
  'ui.regen.needs_reverify': '重生成需要重查',
  'ui.regen.blocked': '重生成删掉了事实',
  'delegation.dispatched': '派单给并行 worker',
  'delegation.return_judged': '验收 worker 回件',
  'delegation.rejected': 'spec 在扇出前被拦',
  'learning.observation': '学习者侧观测',
  'disclosure.blocked': '泄答拦截',
  'evaluation.completed': '离线评测完成',
  'inspection.flagged': '站长巡检标记',
}

/**
 * 从事件流里挑出与这条论断/这一节内容有关的动作，按时间正序排成可回放的一列。
 * 关联方式只认三种硬线索：同一 claimId/claimKey、同一 conceptId、同一 conversationId。
 * 认不出来的一律不进回放——宁可少列，也不给一条听起来合理的假链路。
 */
function decisionReplay({ events = [], claim, claimId, conceptId = '', conversationId = '', now = Date.now() }) {
  const wantedClaim = new Set([str(claimId, 100)].filter(Boolean))
  const claimKey = claim ? factKey('claim', claim) : ''
  const windowStart = now - TRACE_LIMITS.windowHours * 3600000
  const rows = []
  for (const event of list(events)) {
    if (!isRecord(event) || !REPLAY_TYPES.includes(event.type)) continue
    const at = Date.parse(String(event.at || event.createdAt || '')) || 0
    if (at && at < windowStart) continue
    const payload = isRecord(event.payload) ? event.payload : {}
    const related = wantedClaim.has(str(payload.claimId, 100))
      || (claimKey && str(payload.claimKey, 120) === claimKey)
      || (claim && str(payload.claim, TRACE_LIMITS.claim) === str(claim, TRACE_LIMITS.claim))
      || (conceptId && str(event.conceptId || payload.conceptId, 100) === conceptId)
      || (conversationId && str(payload.conversationId || event.conversationId, 100) === conversationId)
    if (event.type === 'learning.observation' && !conceptId) continue
    if (!related) continue
    rows.push({
      at: at ? new Date(at).toISOString() : '',
      actor: str(event.actor || payload.actor || 'system', 20),
      type: event.type,
      what: STEP_LABELS[event.type] || event.type,
      why: replayWhy(event.type, payload),
      detail: replayDetail(event.type, payload),
    })
  }
  rows.sort((a, b) => String(a.at).localeCompare(String(b.at)))
  return rows.slice(-TRACE_LIMITS.replay)
}

function replayWhy(type, payload) {
  if (type === 'verification.stamped') return payload.pass === true || payload.verdict === 'supported' ? '三轮都过，才允许当作已证实交付' : `裁决为 ${str(payload.verdict, 24) || '未通过'}，按未证实处理`
  if (type === 'assembly.blocked') return str(payload.reason || '证据不足', 160)
  if (type === 'assembly.downgraded') return str(payload.reason || '降级为待验证草稿', 160)
  if (type === 'ui.regen.needs_reverify') return str(payload.note || '新增了事实原子', 160)
  if (type === 'ui.regen.blocked') return str(payload.note || '删掉了旧事实，需确认不是删不利证据', 160)
  if (type === 'delegation.rejected') return str(payload.reason || 'spec 不合格', 160)
  if (type === 'disclosure.blocked') return '本节已泄答，先拦答案再讲'
  if (type === 'learning.observation') return str(payload.reason || '证据记账', 160)
  return ''
}

function replayDetail(type, payload) {
  if (type === 'verification.stamped') {
    return `来源 ${list(payload.sources).length || payload.sources || 0} · 原子 ${list(payload.atoms).length || payload.atoms || 0} · 模型 ${str(payload.model || '', 40) || '未记名'}`
  }
  if (type === 'assembly.drafted') return str(payload.sections ? `${payload.sections} 节` : payload.note || '', 160)
  if (type === 'ui.regen.stamps_reused') return str(`沿用 ${payload.reusable || 0} 块 / 待重查 ${payload.mustReverify || 0} 块`, 160)
  if (type === 'delegation.return_judged') return str(`通过 ${payload.accepted || 0} · 拒收 ${payload.rejected || 0}`, 160)
  return ''
}

/* --------------------------- 限流 --------------------------- */

/**
 * 固定窗口计数：状态由调用方存（事件文档/网关文档），本函数只算不存，方便双运行时同构。
 * 超限不返回错误码把人挡在门外，而是给出可解释的降级：remaining=0 + retryAfterMs + reason。
 */
export function rateLimit(state, { now = Date.now(), max = TRACE_LIMITS.rateMax, windowMs = TRACE_LIMITS.rateWindowMs } = {}) {
  const raw = isRecord(state) ? state : {}
  const windowStart = Number(raw.windowStart) || 0
  const fresh = !windowStart || now - windowStart >= windowMs
  const next = {
    windowStart: fresh ? now : windowStart,
    count: fresh ? 0 : Math.max(0, Number(raw.count) || 0),
    deniedTotal: Math.max(0, Number(raw.deniedTotal) || 0),
  }
  const allowed = next.count < max
  if (allowed) next.count += 1
  else next.deniedTotal += 1
  return {
    state: next,
    allowed,
    used: next.count,
    max,
    remaining: Math.max(0, max - next.count),
    retryAfterMs: allowed ? 0 : Math.max(0, next.windowStart + windowMs - now),
    reason: allowed ? '' : `证据查询限速：每分钟 ${max} 次，请 ${Math.ceil((next.windowStart + windowMs - now) / 1000)} 秒后再来（已记录第 ${next.deniedTotal} 次超限）`,
    windowStart: next.windowStart,
  }
}

/* --------------------------- 主入口 --------------------------- */

/**
 * 一条论断的证据链与决策回放。入参全部是已经落账的东西，本函数不联网、不调模型。
 */
export function traceEvidence(input = {}) {
  const src = isRecord(input) ? input : {}
  const now = Number(src.now) || Date.now()
  const claim = str(src.claim, TRACE_LIMITS.claim)
  const claimId = str(src.claimId, 100)
  const conceptId = str(src.conceptId, 100)
  const conversationId = str(src.conversationId, 100)
  const events = list(src.events)
  const messages = list(src.messages)
  const docs = list(src.docs)

  const claimKey = claim ? factKey('claim', claim) : ''
  // 先收戳：戳里也带着它当时引用的来源 id/url，来源清单要合并进来才算完整。
  const stamps = collectStamps({ messages, events, inline: list(src.stamps), claim, claimId, now })
  const sources = collectSources({ events, docs, blockEvidence: list(src.blockEvidence), stampRows: stamps })
  const replay = decisionReplay({ events, claim, claimId, conceptId, conversationId, now })

  const latest = stamps[0] || null
  const stamped = stamps.some((item) => item.pass && item.signatureOk)
  const brokenChain = stamps.filter((item) => !item.signatureOk).map((item) => item.id)
  const weakOnly = sources.length > 0 && sources.every((item) => item.truncated || item.tier === 'L0' || item.tier === 'L1')
  const eligibleSources = sources.filter((item) => !item.truncated && item.tier !== 'L0' && item.tier !== 'L1')
  const verdict = !claim && !claimId
    ? 'no_claim'
    : brokenChain.length
      ? 'signature_broken'
      : stamped
        ? 'verified'
        : stamps.length
          ? 'verified_failed'
          : sources.length
            ? 'sources_only'
            : 'no_evidence'

  // 本句没戳时，才去看同文档有没有"核的是别句"的戳——两种空缺必须分开说。
  const adjacentStamps = stamps.length ? [] : collectAdjacentStamps({ messages, inline: list(src.stamps), claim, claimId })
  const missingSteps = []
  if (!claim && !claimId) missingSteps.push('没有传入论断，无法定位这条链路')
  if (!stamps.length && adjacentStamps.length) {
    missingSteps.push(`本句没有查证戳；同一份文档里有 ${adjacentStamps.length} 条戳，但核的是别的句子——不能拿来给这一句背书`)
  } else if (!stamps.length) {
    missingSteps.push('这条论断还没有查证戳：有来源不等于已核实')
  }
  if (!replay.length) missingSteps.push('决策回放为空：这段时间内没有与该论断/该概念对得上的落账动作')
  if (!sources.length) missingSteps.push('没有任何可点开的来源')

  const trace = {
    version: 1,
    claim,
    claimId: claimId || (claim ? claimKey : ''),
    claimKey,
    conceptId,
    conversationId,
    at: new Date(now).toISOString(),
    sources,
    stamps,
    replay,
    verdict,
    verified: stamped,
    eligibleSources: eligibleSources.length,
    ineligibleSupport: sources.length > 0 && eligibleSources.length === 0,
    weakOnly,
    latestStamp: latest ? latest.id : '',
    latestVerdict: latest ? latest.verdict : '',
    signatureBroken: brokenChain,
    adjacentStamps,
    missingSteps,
    note: explainTrace({
      claim,
      sources,
      stamps,
      replay,
      missingSteps,
      eligibleSources: eligibleSources.length,
      signatureBroken: brokenChain,
      stamped,
      verified: stamped,
    }),
  }
  return trace
}

/** 给人看的一句话（抽屉顶部与事件 payload 共用）。 */
export function explainTrace(trace = {}) {
  const t = isRecord(trace) ? trace : {}
  const sources = list(t.sources).length
  const stamps = list(t.stamps)
  const passed = stamps.filter((item) => item.pass === true && item.signatureOk !== false).length
  const failed = stamps.length - passed
  const replayCount = list(t.replay).length
  if (!t.claim && !t.claimId) return '先选中一句论断，我再去翻它挂过哪些来源、盖过哪些戳。'
  if (stamps.length && list(t.signatureBroken).length) return `有 ${list(t.signatureBroken).length} 条戳的签名链对不上，这条链路不可信，先修接线再重新盖戳。`
  if (passed) return `这条论断被 ${stamps.length} 次核验盖过戳、${passed} 次通过，挂了 ${sources} 个来源，${replayCount} 步决策可回放。`
  if (failed) return `查过 ${failed} 次都没过：按未证实处理，只能当假设讲。`
  if (sources && t.eligibleSources === 0) return `只有 ${sources} 个来源，且都是摘要或被截断的证据，不能当作唯一支撑。`
  if (sources) return `挂了 ${sources} 个来源，但还没有查证戳：现在只能说"有出处"，不能说"已核实"。`
  return '既没有来源也没有查证戳，这一格应当只作为待查问题列出。'
}

/** 抽屉/巡检用的计数摘要（不返回正文，避免把材料本身再抄一份进事件）。 */
export function traceDigest(trace = {}) {
  const t = isRecord(trace) ? trace : {}
  const stamps = list(t.stamps)
  return {
    version: 1,
    verdict: str(t.verdict, 32),
    sources: list(t.sources).length,
    eligibleSources: Number(t.eligibleSources) || 0,
    ineligibleSupport: t.ineligibleSupport === true,
    stamps: stamps.length,
    passed: stamps.filter((item) => item.pass === true).length,
    failClosed: stamps.filter((item) => item.failClosed === true).length,
    signatureBroken: list(t.signatureBroken).length,
    replay: list(t.replay).length,
    missingSteps: list(t.missingSteps).length,
    verified: t.verified === true,
  }
}

/* --------------------------- 交付前自动盖戳（S19 收尾） --------------------------- */

/**
 * 从组装入参里挑出「该查但还没查」的论断：
 *  - 已有 pass 且签名自洽的戳 → 跳过（幂等，不重复盖）；
 *  - 没有任何带正文的来源 → 不派活，标进 skipped：没有正文就没法核验，谎报只会污染账本。
 * 返回 { pending: [{ claim, claimId, sources }], skipped: [{ claim, reason }] }，纯函数不执行核验。
 */
export function autoVerifyPlan(input = {}) {
  const src = isRecord(input) ? input : {}
  const now = Number(src.now) || Date.now()
  const cap = Math.max(1, Math.min(8, Number(src.cap) || 6))
  const evidenceRows = list(src.evidence).map((raw, index) => {
    if (!isRecord(raw)) return null
    const text0 = str(raw.fullText || raw.window || raw.span || raw.summary || raw.snippet || raw.text, 4000)
    if (!text0) return null
    return {
      id: str(raw.id || raw.evidenceId, 100) || `ev${index + 1}`,
      title: str(raw.title || raw.name || raw.source || `证据 ${index + 1}`, 200),
      url: str(raw.url, 600),
      level: [raw.tier, raw.level, raw.evidenceLevel].find((value) => ['L0', 'L1', 'L2', 'L3'].includes(value)) || 'L2',
      snippet: text0,
      chars: text0.length,
      claims: [str(raw.claim || raw.statement, 500)].filter(Boolean),
    }
  }).filter(Boolean)

  const rows = list(src.sections).flatMap((section) => (isRecord(section) ? list(section.claims) : []))
    .map((raw) => (typeof raw === 'string' ? { text: raw, evidence: [] } : raw))
    .filter((item) => item && str(item.text || item.claim || item.statement, 800))
    .slice(0, TRACE_LIMITS.stamps)

  const stampedOk = new Set(list(src.stamps).filter((item) => isRecord(item) && item.pass === true).map((item) => str(item.claimId, 100)))
  const byClaimKey = new Map()
  for (const row of evidenceRows) {
    for (const claim of row.claims) {
      const key = factKey('claim', claim)
      if (!byClaimKey.has(key)) byClaimKey.set(key, [])
      byClaimKey.get(key).push(row)
    }
  }

  const pending = []
  const skipped = []
  const seen = new Set()
  for (const item of rows) {
    const claim = str(item.text || item.claim || item.statement, TRACE_LIMITS.claim)
    const claimId = str(item.claimId, 100)
    if (!claim || seen.has(claim)) continue
    seen.add(claim)
    if (claimId && stampedOk.has(claimId)) continue
    if (stampedOk.has(`clm_${shortHashOf(claim)}`)) continue
    const cited = new Set(list(item.evidence || item.evidenceIds).map((id) => str(id, 100)))
    const linked = cited.size
      ? evidenceRows.filter((row) => cited.has(row.id))
      : (byClaimKey.get(factKey('claim', claim)) || [])
    if (!linked.length) {
      skipped.push({ claim: claim.slice(0, 120), reason: 'no_source_text' })
      continue
    }
    if (pending.length >= cap) {
      skipped.push({ claim: claim.slice(0, 120), reason: 'over_cap' })
      continue
    }
    pending.push({
      claim,
      claimId,
      sources: linked.slice(0, TRACE_LIMITS.sources).map((row) => ({
        id: row.id, title: row.title, url: row.url, level: row.level, tier: row.level, snippet: row.snippet, chars: row.chars,
      })),
    })
  }
  return { pending, skipped, at: new Date(now).toISOString() }
}

function shortHashOf(value) {
  let h = 0x811c9dc5
  const text = String(value || '')
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0').slice(0, 12)
}

/**
 * 把 autoVerifyPlan 挑出来的论断真的过一遍三轮对抗核验并盖戳。
 * runVerification 由调用方注入（两条运行时都传 verification.adversarialVerify），
 * 本函数不 import 核验器，避免"查证的实现"和"何时查证"耦在一起。
 * 任何一条失败都只进 failures，不影响其余论断，也不抛——组装不能因为查证失败而整体失败。
 */
export async function runAutoVerify(input = {}, { runVerification } = {}) {
  const plan = autoVerifyPlan(input)
  const stamps = []
  const failures = []
  if (typeof runVerification !== 'function') {
    return { ...plan, stamps, failures: plan.pending.map((item) => ({ claim: item.claim.slice(0, 120), reason: 'no_verifier' })) }
  }
  const { createVerifierContext, evidencePackageFrom, verifyClaimPackage } = await import('./verifier.mjs')
  for (const item of plan.pending) {
    try {
      const session = createVerifierContext({ modelTier: input.modelTier || 'standard', now: plan.at })
      const pkg = evidencePackageFrom({ claim: item.claim, claimId: item.claimId || undefined, sources: item.sources, rounds: 3 })
      const out = await verifyClaimPackage(session, pkg, {
        // 戳里不落正文，但核验必须读到文本：用规划侧的来源副本喂工具。
        runVerification: async (claim, options) => runVerification(claim, { sources: item.sources, rounds: options.rounds }),
      })
      if (out.stamp) stamps.push({ ...out.stamp, evidence: out.stamp.sources.map((row) => row.id).filter(Boolean) })
      else failures.push({ claim: item.claim.slice(0, 120), reason: str(out.reason || out.verdict, 80) })
    } catch (error) {
      failures.push({ claim: item.claim.slice(0, 120), reason: str(error?.code || error?.message || 'VERIFY_FAILED', 80) })
    }
  }
  return { ...plan, stamps, failures }
}
