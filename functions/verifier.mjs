/**
 * COISLE v7 · S13 / VER 子图 W6+VA —— 查证者的结构性能力隔离
 * ------------------------------------------------------------
 * 职责（全部确定性、零网络、零 IO、无模块级可变状态）：
 *  1. createVerifierContext：造一个**独立上下文**的查证会话（W6）。
 *     白名单入参，生成者的草稿与推理轨迹一律不收（只记字段名，不记内容）；
 *     会话面上只有「盖戳 / 查证 / 自检」三个方法，没有任何
 *     plan / mastery / cards / vault / artifact 的写句柄。
 *  2. stampEvidence：**唯一写出口**（VA）。返回一条可直接入库的查证戳，
 *     含时间、模型/提示/规则/验证器版本、裁决、来源、轮次、指标、指纹与账本事件副本。
 *     戳的 atoms 用 assembly.factKey 同一口径，所以 assembly.normalizeStampedAtoms
 *     能直接对账——引用守恒不需要在本模块重新实现一遍。
 *  3. assertNoLedgerWrites：结构自检。会话上出现写句柄就抛 VERIFIER_WRITE_DENIED；
 *     任何 stampEvidence 之外的写请求（session.writePlan(...) 之类）同样抛该错误码。
 *     隔离靠 Proxy 拦截 + 私有 WeakMap 状态，不靠「调用方自觉」。
 *  4. verifyClaimPackage：把注入的 runVerification（真实实现是
 *     verification.adversarialVerify 三轮）跑完并自动盖戳；
 *     工具缺失/抛错/返回不可读 → failClosed:true，**查证不可用绝不放行**（V9）。
 *  5. evidencePackageFrom：论断—证据包整理成冻结对象（深拷贝 + 长度上限 + 脏输入安全）。
 *  6. verifierAudit：给站长巡检的自证材料（隔离结论 + 被忽略字段 + 盖戳数 + fail-closed 数）。
 *
 * 明确不做什么：
 *  - 不写事件账本、不碰文档存储：只**返回**可入库的戳与事件副本，落账由 routes 决定；
 *  - 不实现三轮对抗核验、不抓文献、不做原子抽取：分别用 verification.mjs、
 *    research.mjs、assembly.mjs 的既有能力；
 *  - 不调模型：只给出 runAgentTurn 该用的降权参数（verifierRunOptions：allowTools false、
 *    writes evidence-only），模型运行时仍归 agent-runtime.mjs；
 *  - 不做密码学签名：指纹（sha256Hex / FNV-1a）只用于「同输入同输出」与防意外篡改，
 *    没有密钥，不能防伪，别把它当成不可伪造凭证。
 *
 * 红线遵守：密钥不入戳不入日志（profile 只留 id/name/model/type）；未知字段与旧记录
 * 走 normalizeVerifierStamp 给默认值，能读旧数据。
 */

import { sha256Hex } from './site-logs.mjs'
import { EVIDENCE_TIERS, extractFactAtoms, factKey } from './assembly.mjs'

export const VERIFIER_VERSION = '1.0.0'
/** 戳里登记的三层版本号：改提示词/改规则/改验证器都要能追溯。 */
export const VERIFIER_PROMPT_VERSION = 'verifier-prompt-1'
export const VERIFIER_RULES_VERSION = 'verifier-rules-1'
export const VERIFIER_VALIDATOR_NAME = 'verification.mjs#adversarialVerify'

export const VERIFIER_VERDICTS = Object.freeze([
  'supported', 'conflicted', 'insufficient_evidence', 'insufficient_provenance', 'unknown',
])
/** 查证本身不可用时的裁决（永不等于 supported，因此永不放行）。 */
export const FAIL_CLOSED_VERDICT = 'unavailable'
export const WRITE_DENIED_CODE = 'VERIFIER_WRITE_DENIED'
export const SESSION_INVALID_CODE = 'VERIFIER_SESSION_INVALID'
export const SIGN_ALGORITHM = 'sha256-fingerprint-v1'

export const VERIFIER_LIMITS = Object.freeze({
  claim: 1000,
  sources: 24,
  sourceId: 100,
  title: 200,
  url: 500,
  snippet: 1200,
  atoms: 64,
  rounds: 8,
  metrics: 24,
  field: 100,
  ignoredFields: 32,
  stamps: 256,
  list: 64,
})

const MODEL_TIERS = Object.freeze(['fast', 'standard', 'deep', 'max'])
const CONTEXT_KEYS = new Set(['profile', 'modelTier', 'sessionId', 'now', 'createdAt', 'rounds', 'verifierVersion'])
/** 生成者侧的字段：出现在会话入参里就只记名字、不收内容（草稿与推理不进查证上下文）。 */
const GENERATOR_KEYS = new Set([
  'draft', 'drafts', 'text', 'answer', 'content', 'sections', 'blocks', 'block',
  'reasoning', 'reasoningTrace', 'chainOfThought', 'cot', 'thinking', 'scratchpad', 'trace',
  'messages', 'history', 'transcript', 'prompt', 'system',
  'plan', 'mastery', 'cards', 'card', 'vault', 'note', 'notes', 'artifact', 'artifacts',
  'docs', 'documents', 'events', 'ledger', 'db', 'store',
])
const LEDGER_BLOCKLIST = new Set([
  'events', 'ledger', 'docs', 'db', 'store', 'repository', 'save', 'write', 'put', 'record',
  'savePlan', 'writePlan', 'putArtifact', 'recordCard', 'saveVault', 'writeMastery', 'appendEvent',
])
const WRITE_VERB_RE = /^(?:save|write|put|post|record|persist|commit|append|update|upsert|delete|remove|clear|flush|drop|set)[A-Za-z0-9_]*$/
const EVIDENCE_EXEMPT_RE = /evidence|stamp|verify|audit|assert/i

/* ------------------------------ 归一化工具 ------------------------------ */

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const iso = (value, fallback = '') => {
  if (value === null || value === undefined || value === '') return fallback
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback
}
const int = (value, fallback) => {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) ? n : fallback
}
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const list = (value) => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value])
const plain = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})

/** FNV-1a 32 位：只用于 claim 的稳定 key，不承担安全职责。 */
function fnv1a(value) {
  let hash = 0x811c9dc5
  const source = String(value ?? '')
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** 确定性序列化：对象按 key 排序、数组保序、非有限数当 null，保证同输入同指纹。 */
function canonicalize(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return null
  const type = typeof value
  if (type === 'number') return Number.isFinite(value) ? Number(value.toFixed(6)) : null
  if (type === 'boolean' || type === 'string') return value
  if (type === 'bigint' || type === 'symbol' || type === 'function') return null
  if (Array.isArray(value)) return value.slice(0, VERIFIER_LIMITS.list).map((item) => canonicalize(item, depth + 1))
  const out = {}
  for (const key of Object.keys(value).sort()) {
    const normalized = canonicalize(value[key], depth + 1)
    if (normalized !== undefined) out[key] = normalized
  }
  return out
}

function deepFreeze(value, depth = 0) {
  if (depth > 6 || value === null || typeof value !== 'object') return value
  for (const item of Array.isArray(value) ? value : Object.values(value)) deepFreeze(item, depth + 1)
  return Object.freeze(value)
}

function typedError(code, message, statusCode = 403) {
  const error = new Error(message)
  error.code = code
  error.statusCode = statusCode
  return error
}

/* ------------------------------ 字段归一化 ------------------------------ */

function normalizeVerdict(value) {
  const verdict = text(value, 40).toLowerCase()
  if (verdict === FAIL_CLOSED_VERDICT) return FAIL_CLOSED_VERDICT
  return VERIFIER_VERDICTS.includes(verdict) ? verdict : 'unknown'
}

function normalizeModelProfile(profile) {
  const raw = plain(profile)
  // 只留可公开标识的四个字段：apiKey / token / baseUrl 绝不进戳（密钥不入源码也不入库）。
  return Object.freeze({
    id: text(raw.id, 100),
    name: text(raw.name, 120),
    model: text(raw.model, 200),
    type: text(raw.type, 40),
  })
}

function normalizeSources(input) {
  const kept = []
  let dropped = 0
  for (const [index, raw] of list(input).slice(0, VERIFIER_LIMITS.sources).entries()) {
    const item = plain(raw)
    const url = text(item.url ?? item.finalUrl ?? item.locator, VERIFIER_LIMITS.url)
    // 与 verification.mjs 同口径：不可回溯的引用不算证据。
    if (!/^https?:\/\//i.test(url)) { dropped += 1; continue }
    const snippet = text(item.snippet ?? item.excerpt ?? item.paragraph ?? item.text, VERIFIER_LIMITS.snippet)
    const truncatedRaw = item.truncatedAt
    const truncatedAt = truncatedRaw === null || truncatedRaw === undefined || truncatedRaw === '' || !Number.isFinite(Number(truncatedRaw))
      ? null
      : Math.max(0, Math.floor(Number(truncatedRaw)))
    kept.push({
      id: text(item.id ?? item.evidenceId ?? item.resultId ?? `s${index + 1}`, VERIFIER_LIMITS.sourceId),
      title: text(item.title ?? item.name ?? url, VERIFIER_LIMITS.title),
      url,
      level: ['L1', 'L2'].includes(text(item.evidenceLevel ?? item.level)) ? text(item.evidenceLevel ?? item.level) : 'L2',
      tier: EVIDENCE_TIERS.includes(item.tier) ? item.tier : '',
      truncatedAt,
      chars: snippet.length,
      // 正文只用于本轮核验，不进戳（账本不存原文）。
      snippet,
    })
  }
  return { sources: kept, droppedSources: dropped }
}

function normalizeRounds(input) {
  const rounds = []
  for (const [index, raw] of list(input).slice(0, VERIFIER_LIMITS.rounds).entries()) {
    const item = plain(raw)
    const status = text(item.status, 20).toLowerCase()
    rounds.push({
      round: int(item.round, index + 1),
      name: text(item.name, 60),
      status: ['pass', 'fail', 'skipped'].includes(status) ? status : 'skipped',
      detail: text(item.detail, 200),
      // 重放旧戳时没有 evidence 数组，只有存下来的计数——两条路都要得到同一个值，否则指纹漂移。
      evidenceCount: item.evidence === undefined && item.evidenceCount === undefined
        ? 0
        : item.evidence !== undefined ? list(item.evidence).length : clamp(int(item.evidenceCount, 0), 0, 4096),
    })
  }
  return rounds
}

function normalizeMetrics(input) {
  const raw = plain(input)
  const out = {}
  for (const key of Object.keys(raw).sort().slice(0, VERIFIER_LIMITS.metrics)) {
    const name = text(key, 40)
    if (!name) continue
    const value = raw[key]
    if (typeof value === 'number') out[name] = Number.isFinite(value) ? Number(value.toFixed(4)) : null
    else if (typeof value === 'boolean') out[name] = value
    else if (typeof value === 'string') out[name] = text(value, 200)
  }
  return out
}

/** 原子：优先用调用方给的（assembly 抽的），否则用同一口径从论断现抽。 */
function normalizeAtoms(input, claim) {
  const provided = list(input).slice(0, VERIFIER_LIMITS.atoms)
  if (provided.length) {
    return provided.map((raw, index) => {
      const item = plain(raw)
      const body = text(item.text ?? item.atom ?? item.statement, 600)
      const kind = text(item.kind, 30) || 'statement'
      return { kind, text: body, key: text(item.key, 300) || factKey(kind, body || claim) }
    }).filter((atom) => atom.text || atom.key)
  }
  if (!claim) return []
  return extractFactAtoms(claim).slice(0, VERIFIER_LIMITS.atoms)
}

function normalizeLocalNotes(input) {
  const notes = list(input).slice(0, VERIFIER_LIMITS.list)
  return {
    // 本地笔记只作线索：只留标识，正文不进包、不进戳（与 verification.mjs 的取舍一致）。
    notes: notes.map((raw, index) => ({ id: plain(raw).id ? text(plain(raw).id, 100) : `n${index + 1}` })),
    ignoredNotes: notes.length,
  }
}

/* --------------------------- 会话（W6：独立上下文） --------------------------- */

const SESSIONS = new WeakMap()

function isWriteHandle(key, value) {
  const name = text(key, VERIFIER_LIMITS.field)
  if (!name) return false
  if (LEDGER_BLOCKLIST.has(name)) return true
  if (EVIDENCE_EXEMPT_RE.test(name)) return false
  if (WRITE_VERB_RE.test(name)) return true
  return typeof value === 'function'
}

function requireSession(value) {
  const state = value && typeof value === 'object' ? SESSIONS.get(value) : null
  if (!state) throw typedError(SESSION_INVALID_CODE, '需要一个由 createVerifierContext() 创建的查证会话', 400)
  return state
}

/** 会话面上允许出现的键：三个方法 + 若干只读快照，别的一律视为越界。 */
const SAFE_KEYS = new Set([
  'kind', 'v', 'sessionId', 'createdAt', 'isolation', 'ignoredFields',
  'stamps', 'stampCount', 'counters', 'stampEvidence', 'verifyClaimPackage', 'assertNoLedgerWrites',
])

function scanHandles(state) {
  const handles = new Set()
  for (const [key, value] of state.injected) if (isWriteHandle(key, value)) handles.add(key)
  for (const key of Reflect.ownKeys(state.target)) {
    if (typeof key !== 'string' || SAFE_KEYS.has(key)) continue
    let value
    try { value = state.target[key] } catch { value = undefined }
    if (isWriteHandle(key, value)) handles.add(key)
  }
  return [...handles].sort()
}

/**
 * 结构自检：会话上存在任何账本写句柄就抛 VERIFIER_WRITE_DENIED。
 * 传入的不是查证会话时不抛（脏输入安全），只返回 ok:false 的结论；
 * 但不是会话又**确实挂着**写句柄时照样抛——不能因为「对象不是我造的」就放过。
 */
export function assertNoLedgerWrites(input) {
  const state = input && typeof input === 'object' ? SESSIONS.get(input) : null
  if (state) {
    state.counters.isolationChecks += 1
    const handles = scanHandles(state)
    if (handles.length) throw typedError(WRITE_DENIED_CODE, `查证会话被塞进了写句柄：${handles.join(', ')}；唯一写出口是 stampEvidence()`)
    return { ok: true, isolated: true, handles: [], checked: SAFE_KEYS.size, sessionId: state.sessionId }
  }
  const raw = plain(input)
  const handles = Object.keys(raw).filter((key) => isWriteHandle(key, raw[key])).sort()
  if (handles.length) throw typedError(WRITE_DENIED_CODE, `查证上下文里出现写句柄：${handles.join(', ')}`)
  return { ok: false, isolated: false, handles: [], checked: Object.keys(raw).length, reason: 'NOT_VERIFIER_SESSION' }
}

/**
 * 独立查证会话（W6）。白名单收参数：profile / modelTier / sessionId / now / rounds。
 * 其余字段（draft、reasoning、plan、vault、messages…）不报错、不入库，
 * 只把**字段名**记进 ignoredFields 供巡检，内容与名字都不进上下文。
 */
export function createVerifierContext(input = {}) {
  const raw = plain(input)
  const picked = {}
  const ignoredFields = []
  const ignoredGeneratorFields = []
  for (const key of Object.keys(raw)) {
    const name = text(key, VERIFIER_LIMITS.field)
    if (!name) continue
    if (CONTEXT_KEYS.has(name)) { picked[name] = raw[name]; continue }
    if (ignoredFields.length < VERIFIER_LIMITS.ignoredFields) ignoredFields.push(name)
    if (GENERATOR_KEYS.has(name)) ignoredGeneratorFields.push(name)
  }
  const createdAt = iso(picked.now ?? picked.createdAt, new Date().toISOString())
  const model = normalizeModelProfile(picked.profile)
  const tier = MODEL_TIERS.includes(text(picked.modelTier)) ? text(picked.modelTier) : 'standard'
  const sessionId = text(picked.sessionId, VERIFIER_LIMITS.field) || `vvs_${fnv1a(`${model.model}|${tier}|${createdAt}`)}`

  const state = {
    target: null,
    self: null,
    sessionId,
    createdAt,
    model,
    tier,
    rounds: clamp(int(picked.rounds, 3), 1, 3),
    versions: Object.freeze({
      verifier: text(picked.verifierVersion, 40) || VERIFIER_VERSION,
      prompt: VERIFIER_PROMPT_VERSION,
      rules: VERIFIER_RULES_VERSION,
      validator: VERIFIER_VALIDATOR_NAME,
    }),
    ignoredFields: Object.freeze(ignoredFields.sort()),
    ignoredGeneratorFields: Object.freeze(ignoredGeneratorFields.sort()),
    injected: new Map(),
    deniedCalls: [],
    droppedKeys: [],
    stamps: [],
    index: new Map(),
    counters: { stamped: 0, deduped: 0, failClosed: 0, deniedWrites: 0, isolationChecks: 0 },
  }

  const target = {
    kind: 'verifier-session',
    v: 1,
    sessionId: state.sessionId,
    createdAt: state.createdAt,
    isolation: Object.freeze({
      profile: model,
      modelTier: tier,
      allowTools: false,
      maxToolRounds: 0,
      writes: 'evidence-only',
      draftIncluded: false,
      reasoningIncluded: false,
      generatorFieldsDropped: state.ignoredGeneratorFields,
    }),
    ignoredFields: state.ignoredFields,
    get stamps() { return Object.freeze(state.stamps.slice()) },
    get stampCount() { return state.stamps.length },
    get counters() { return Object.freeze({ ...state.counters }) },
    stampEvidence(payload) { return stampEvidence(state.self, payload) },
    verifyClaimPackage(pkg, options) { return verifyClaimPackage(state.self, pkg, options) },
    assertNoLedgerWrites() { return assertNoLedgerWrites(state.self) },
  }
  state.target = target

  const self = new Proxy(target, {
    get(obj, key, receiver) {
      if (typeof key !== 'string') return Reflect.get(obj, key, receiver)
      if (SAFE_KEYS.has(key)) return Reflect.get(obj, key, receiver)
      const value = state.injected.has(key) ? state.injected.get(key) : undefined
      if (isWriteHandle(key, value)) {
        state.counters.deniedWrites += 1
        state.deniedCalls.push(key)
        // 取到的是「一调就抛」的桩：既让调用方立刻看见越界，也保证它拿不到真句柄。
        return () => { throw typedError(WRITE_DENIED_CODE, `查证者没有 ${key} 的写权限：唯一写出口是 stampEvidence()`) }
      }
      return undefined
    },
    set(obj, key, value) {
      if (typeof key === 'string' && !SAFE_KEYS.has(key) && isWriteHandle(key, value)) {
        state.injected.set(key, value)
        state.counters.deniedWrites += 1
        return true
      }
      if (typeof key === 'string') {
        state.droppedKeys.push(key)
        state.counters.deniedWrites += 1
      }
      // 返回 true 但不落键：会话面上不会凭空长出任何东西。
      return true
    },
    has(obj, key) { return typeof key === 'string' ? SAFE_KEYS.has(key) : Reflect.has(obj, key) },
    ownKeys() { return [...SAFE_KEYS].filter((key) => key in target) },
    deleteProperty() { return true },
    defineProperty(obj, key, descriptor) {
      // 允许定义（Reflect 到真对象），因为 assertNoLedgerWrites 会扫 ownKeys——藏不住。
      if (typeof key === 'string' && !SAFE_KEYS.has(key)) state.counters.deniedWrites += 1
      return Reflect.defineProperty(obj, key, descriptor)
    },
  })

  state.self = self
  SESSIONS.set(self, state)
  return self
}

/**
 * 只看字段名、不看内容：告诉接线方「这次请求里带了哪些生成者字段」，
 * 内容一律不进查证上下文（接线处按名字填 null 即可，不复制正文）。
 */
export function generatorFieldsOf(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return []
    return Object.keys(input).filter((key) => GENERATOR_KEYS.has(key)).sort().slice(0, VERIFIER_LIMITS.ignoredFields)
  } catch {
    return []
  }
}

export function isVerifierSession(value) {
  return !!value && typeof value === 'object' && SESSIONS.has(value)
}

/**
 * 查证 worker 该用的运行时参数（给 routes 透传给 runAgentTurn）。
 * 刻意不带 docs / tools：allowTools=false + maxToolRounds=0，
 * 写权限只有 evidence-only（= 盖戳），图上 W6 的那行字就是这里。
 */
export function verifierRunOptions(input = {}) {
  const state = input && typeof input === 'object' ? SESSIONS.get(input) : null
  const isolation = state ? { profile: state.model, modelTier: state.tier } : { profile: normalizeModelProfile(plain(input).profile), modelTier: MODEL_TIERS.includes(text(plain(input).modelTier)) ? text(plain(input).modelTier) : 'standard' }
  return Object.freeze({
    profile: isolation.profile,
    allowTools: false,
    maxToolRounds: 0,
    writes: 'evidence-only',
    temperature: 0,
    reasoningEffort: 'low',
    isolation: 'verifier',
  })
}

/* ------------------------------ 论断—证据包 ------------------------------ */

const PACKAGE_KEYS = new Set(['claim', 'claimId', 'id', 'statement', 'subject', 'sources', 'evidence', 'atoms', 'facts', 'rounds', 'localNotes'])

function pickPackage(input, defaultRounds = 3) {
  const raw = plain(input)
  const alias = (keys) => {
    for (const key of keys) if (raw[key] !== undefined && raw[key] !== null) return raw[key]
    return undefined
  }
  // 论断—证据包只收这些字段：草稿/推理一类的东西只记名字，内容不进上下文。
  const ignoredFields = Object.keys(raw).filter((key) => !PACKAGE_KEYS.has(key)).sort().slice(0, VERIFIER_LIMITS.ignoredFields)
  const claim = text(alias(['claim', 'statement', 'subject']), VERIFIER_LIMITS.claim)
  const { sources, droppedSources } = normalizeSources(alias(['sources', 'evidence']))
  const notes = normalizeLocalNotes(alias(['localNotes']))
  return {
    claimId: text(alias(['claimId', 'id']), VERIFIER_LIMITS.sourceId),
    claim,
    claimKey: factKey('claim', claim || text(alias(['claimId', 'id']), VERIFIER_LIMITS.sourceId)),
    sources,
    atoms: normalizeAtoms(alias(['atoms', 'facts']), claim),
    rounds: clamp(int(alias(['rounds']), defaultRounds), 1, 3),
    localNotes: notes.notes,
    ignoredNotes: notes.ignoredNotes,
    droppedSources,
    ignoredFields,
    ignoredGeneratorFields: ignoredFields.filter((key) => GENERATOR_KEYS.has(key)),
  }
}

/**
 * 论断 + 证据 → 不可变「论断—证据包」。
 * 冻结 + 深拷贝 + 长度上限；生成者的草稿/推理若混进来，只记名字不记内容。
 */
export function evidencePackageFrom(input = {}) {
  const pkg = pickPackage(input)
  const core = {
    v: 1,
    kind: 'claim-package',
    claimId: pkg.claimId || `clm_${fnv1a(pkg.claim)}`,
    claim: pkg.claim,
    claimKey: factKey('claim', pkg.claim || pkg.claimId),
    // 包内保留正文（查证要看原文）；盖戳时由 stampEvidence 剥掉正文。
    sources: pkg.sources,
    atoms: pkg.atoms,
    rounds: pkg.rounds,
    localNotes: pkg.localNotes,
    ignoredNotes: pkg.ignoredNotes,
    droppedSources: pkg.droppedSources,
    ignoredFields: pkg.ignoredFields,
    ignoredGeneratorFields: pkg.ignoredGeneratorFields,
  }
  core.contentHash = sha256Hex(`${SIGN_ALGORITHM}|${JSON.stringify(canonicalize({
    claimId: core.claimId,
    claimKey: core.claimKey,
    sources: core.sources.map((source) => ({ id: source.id, url: source.url, chars: source.chars })),
    atoms: core.atoms.map((atom) => atom.key),
  }))}`)
  return deepFreeze(core)
}

/* ------------------------------ 盖戳（VA：唯一写出口） ------------------------------ */

function buildSignable(state, fields) {
  return canonicalize({
    v: 1,
    at: fields.at,
    sessionId: fields.sessionId ?? state.sessionId,
    claimId: fields.claimId,
    claimKey: fields.claimKey,
    claim: fields.claim,
    verdict: fields.verdict,
    pass: fields.pass,
    failClosed: fields.failClosed,
    sources: fields.sources.map((source) => ({ id: source.id, url: source.url, level: source.level, tier: source.tier, truncatedAt: source.truncatedAt })),
    atoms: fields.atoms,
    rounds: fields.rounds,
    metrics: fields.metrics,
    versions: fields.versions,
    model: fields.model,
    modelTier: fields.modelTier,
    isolation: { allowTools: false, writes: 'evidence-only', draftIncluded: false },
  })
}

/** 内容指纹：同内容必同值，用来去重；链式签名再把它和 prevHash 一起哈希。 */
function contentFingerprint(state, fields) {
  return sha256Hex(`${SIGN_ALGORITHM}|${JSON.stringify(buildSignable(state, fields))}`)
}

function chainFingerprint(content, prevHash) {
  return sha256Hex(`${SIGN_ALGORITHM}|${content}|${prevHash}`)
}

/**
 * 写一条查证戳。会话内唯一的写出口：除它以外没有任何路径能改变会话状态。
 * 同内容重复盖戳返回已有戳（幂等，配合账本 requestId 去重）。
 */
export function stampEvidence(session, payload = {}) {
  const state = requireSession(session)
  assertNoLedgerWrites(state.self)
  const raw = plain(payload)
  const claim = text(raw.claim ?? raw.statement, VERIFIER_LIMITS.claim)
  if (!claim) throw typedError('VERIFIER_EMPTY_CLAIM', '查证戳需要一条论断（claim）', 400)

  const verdict = normalizeVerdict(raw.verdict)
  // 戳里不落正文：sources 只留 id/URL/层级/截断点（账本不存原文）。
  const sources = normalizeSources(raw.sources).sources.map(({ snippet, ...rest }) => rest)
  const atoms = normalizeAtoms(raw.atoms, claim)
  const rounds = normalizeRounds(raw.rounds)
  const metrics = normalizeMetrics(raw.metrics)
  const at = iso(raw.at ?? raw.stampedAt ?? raw.verifiedAt, state.createdAt)
  const prevHash = state.stamps.length ? state.stamps[state.stamps.length - 1].signature.value : ''
  const failClosed = raw.failClosed === true || verdict === FAIL_CLOSED_VERDICT
  // supported 却没有任何可回溯来源 = 自相矛盾，按保守裁决降级。
  let finalVerdict = verdict
  let reason = text(raw.reason, 200)
  if (finalVerdict === 'supported' && !sources.length) {
    finalVerdict = 'insufficient_provenance'
    reason = reason || 'SUPPORTED_WITHOUT_SOURCES'
  }

  const fields = {
    v: 1,
    kind: 'evidence-stamp',
    sessionId: state.sessionId,
    at,
    claimId: text(raw.claimId ?? raw.id, VERIFIER_LIMITS.sourceId) || `clm_${fnv1a(claim)}`,
    claimKey: text(raw.claimKey, 300) || factKey('claim', claim),
    claim,
    verdict: finalVerdict,
    pass: finalVerdict === 'supported' && !failClosed,
    failClosed,
    reason,
    sources,
    // assembly.normalizeStampedAtoms 读的是 evidence / evidenceIds：
    // 用它的字段名落一份，引用守恒才能直接对账，本模块不再实现第二遍原子口径。
    evidence: sources.map(({ id, tier, truncatedAt }) => ({ id, tier, truncatedAt })),
    evidenceIds: sources.map((source) => source.id),
    atoms,
    rounds,
    metrics,
    versions: { ...state.versions },
    model: state.model,
    modelTier: state.tier,
    prevHash,
  }
  const contentHash = contentFingerprint(state, fields)
  const cached = state.index.get(contentHash)
  if (cached) {
    state.counters.deduped += 1
    return cached
  }
  const signature = chainFingerprint(contentHash, prevHash)

  const record = Object.freeze({
    ...fields,
    id: `vst_${contentHash.slice(0, 16)}`,
    signature: Object.freeze({ algorithm: SIGN_ALGORITHM, value: signature, contentHash, prevHash }),
    event: Object.freeze({
      type: 'verification.stamped',
      at,
      actor: 'system',
      requestId: `stamp_${signature.slice(0, 20)}`,
      payload: Object.freeze({
        claimId: fields.claimId,
        claimKey: fields.claimKey,
        verdict: fields.verdict,
        pass: fields.pass,
        failClosed: fields.failClosed,
        sources: sources.length,
        atoms: atoms.length,
        rounds: rounds.length,
        model: state.model.model,
        stampId: `vst_${contentHash.slice(0, 16)}`,
        stampHash: signature,
        ...(reason ? { reason } : {}),
      }),
    }),
  })
  if (state.stamps.length >= VERIFIER_LIMITS.stamps) {
    throw typedError('VERIFIER_STAMP_LIMIT', `单个查证会话最多 ${VERIFIER_LIMITS.stamps} 条戳`, 413)
  }
  state.stamps.push(record)
  state.index.set(contentHash, record)
  state.counters.stamped += 1
  if (record.failClosed) state.counters.failClosed += 1
  return record
}

/** 重算指纹：站长巡检用它检出「戳被改过」。不是密码学校验，只是完整性对账。 */
export function verifyStampSignature(stamp) {
  const state = { sessionId: text(plain(stamp).sessionId, VERIFIER_LIMITS.field) }
  const raw = plain(stamp)
  const claim = text(raw.claim, VERIFIER_LIMITS.claim)
  const fields = {
    v: 1,
    at: iso(raw.at, ''),
    sessionId: text(raw.sessionId, VERIFIER_LIMITS.field),
    claimId: text(raw.claimId, VERIFIER_LIMITS.sourceId),
    claimKey: text(raw.claimKey, 300),
    claim,
    verdict: normalizeVerdict(raw.verdict),
    pass: raw.pass === true,
    failClosed: raw.failClosed === true,
    sources: normalizeSources(raw.sources).sources,
    atoms: normalizeAtoms(raw.atoms, claim),
    rounds: normalizeRounds(raw.rounds),
    metrics: normalizeMetrics(raw.metrics),
    versions: { ...plain(raw.versions) },
    model: normalizeModelProfile(raw.model),
    modelTier: text(raw.modelTier, 20),
    prevHash: text(raw.prevHash ?? plain(raw.signature).prevHash, 120),
  }
  const expected = chainFingerprint(contentFingerprint(state, fields), fields.prevHash)
  const actual = text(plain(raw.signature).value, 120)
  return { ok: Boolean(actual) && actual === expected, expected, actual, algorithm: SIGN_ALGORITHM }
}

/* ------------------------------ 查证并自动盖戳 ------------------------------ */

/**
 * 跑一次独立查证并盖戳。runVerification 由调用方注入
 * （真实实现：(claim, { sources, rounds, localNotes }) => adversarialVerify(...)）。
 * 工具缺失 / 抛错 / 返回不可读 → failClosed:true 且裁决 unavailable：查证不可用绝不放行（V9）。
 * 本函数对任何脏输入都不抛未捕获异常（会话不是查证会话时除外，那是结构性越界）。
 */
export async function verifyClaimPackage(session, pkg, options = {}) {
  const state = requireSession(session)
  assertNoLedgerWrites(state.self)
  const opts = plain(options)
  const envelope = pickPackage(pkg, state.rounds)
  const claim = envelope.claim
  const runVerification = opts.runVerification ?? opts.verify

  const base = {
    ok: false,
    pass: false,
    failClosed: false,
    verdict: FAIL_CLOSED_VERDICT,
    claimId: envelope.claimId || `clm_${fnv1a(claim)}`,
    claim,
    stamp: null,
    stampId: '',
    reason: '',
    sources: envelope.sources.length,
    atoms: envelope.atoms.length,
    rounds: [],
    ignoredFields: envelope.ignoredFields,
    ignoredGeneratorFields: envelope.ignoredGeneratorFields,
    isolation: { allowTools: false, writes: 'evidence-only', draftIncluded: false },
  }
  const close = (extra) => {
    state.counters.failClosed += 1
    return { ...base, failClosed: true, ...extra }
  }

  if (!claim) return close({ reason: 'VERIFIER_EMPTY_CLAIM', note: '没有论断，不产生戳。' })
  if (typeof runVerification !== 'function') {
    return close({ reason: 'VERIFIER_UNAVAILABLE', note: '查证工具未配置：按 fail-closed 处理，不得交付为已证实。' })
  }

  let outcome
  let failure = ''
  try {
    outcome = await runVerification(claim, {
      sources: envelope.sources,
      rounds: envelope.rounds,
      localNotes: envelope.localNotes,
      atoms: envelope.atoms,
    })
  } catch (error) {
    failure = text(error?.message ?? error, 200) || 'VERIFICATION_FAILED'
  }
  const result = plain(outcome)
  const unusable = Boolean(failure) || outcome === null || outcome === undefined || typeof outcome !== 'object'
  if (unusable) {
    return close({ reason: failure || 'VERIFICATION_UNREADABLE', note: '查证执行失败或返回不可读：按 fail-closed 处理。' })
  }

  const mergedSources = normalizeSources(result.sources ?? envelope.sources).sources
  const mergedAtoms = normalizeAtoms(result.atoms ?? envelope.atoms, claim)
  const verdict = normalizeVerdict(result.verdict ?? result.status)
  const metrics = {
    ...normalizeMetrics({
      confidence: result.confidence,
      supportingSources: list(result.supportingSources).length,
      conflictingSources: list(result.conflictingSources).length,
      notesIgnored: int(result.notesIgnored, envelope.ignoredNotes),
      ...plain(result.metrics),
    }),
  }
  const rounds = normalizeRounds(result.rounds)
  const failedRounds = rounds.filter((round) => round.status === 'fail').map((round) => round.round)
  if (failedRounds.length && !metrics.failedRounds) metrics.failedRounds = failedRounds.join(',')

  let stamp
  try {
    stamp = stampEvidence(state.self, {
      claimId: base.claimId,
      claimKey: envelope.claimKey,
      claim,
      verdict,
      sources: mergedSources,
      atoms: mergedAtoms,
      rounds,
      metrics,
      reason: text(result.reason ?? result.note, 200),
      ...(iso(opts.now) ? { at: iso(opts.now) } : {}),
    })
  } catch (error) {
    if (error?.code === WRITE_DENIED_CODE || error?.code === SESSION_INVALID_CODE) throw error
    return close({ reason: text(error?.code, 60) || 'STAMP_FAILED', note: '盖戳失败：没有戳等于没有查证，拒交付。' })
  }

  const failClosed = stamp.verdict === FAIL_CLOSED_VERDICT
  return {
    ...base,
    ok: stamp.pass,
    pass: stamp.pass,
    failClosed,
    verdict: stamp.verdict,
    stamp,
    stampId: stamp.id,
    reason: stamp.reason,
    sources: stamp.sources.length,
    atoms: stamp.atoms.length,
    rounds: stamp.rounds,
    note: stamp.pass
      ? '三轮对抗核验通过并已盖戳。'
      : failClosed
        ? '查证不可用：fail-closed，按未证实处理。'
        : `裁决为 ${stamp.verdict}：不得当作已证实事实交付。`,
  }
}

/* ------------------------------ 巡检自证 ------------------------------ */

/** 站长巡检用的自证材料：隔离是否成立、被忽略了什么、盖了几条戳、fail-closed 几次。 */
export function verifierAudit(input) {
  const state = input && typeof input === 'object' ? SESSIONS.get(input) : null
  if (!state) {
    return Object.freeze({
      v: 1,
      ok: false,
      isolated: false,
      reason: 'NOT_VERIFIER_SESSION',
      checks: [{ name: '会话来源', ok: false, detail: '传入的不是 createVerifierContext() 的会话，无法自证隔离。' }],
      stamps: 0,
      stamped: 0,
      deduped: 0,
      failClosed: 0,
      note: '巡检只认 createVerifierContext() 造出的会话。',
    })
  }
  const handles = scanHandles(state)
  const chain = []
  let prev = ''
  for (const stamp of state.stamps) {
    const check = verifyStampSignature(stamp)
    chain.push({ stampId: stamp.id, signatureOk: check.ok, prevOk: stamp.signature.prevHash === prev })
    prev = stamp.signature.value
  }
  const verdicts = {}
  for (const stamp of state.stamps) verdicts[stamp.verdict] = (verdicts[stamp.verdict] || 0) + 1
  const checks = [
    { name: '无账本写句柄', ok: handles.length === 0, detail: handles.length ? `发现句柄：${handles.join(', ')}` : `会话面只有 ${SAFE_KEYS.size} 个白名单键` },
    { name: '上下文物理隔离', ok: handles.length === 0, detail: state.ignoredGeneratorFields.length ? `收到并丢弃了生成者字段：${state.ignoredGeneratorFields.join(', ')}（只记字段名，内容未进上下文）` : '未收到生成者草稿或推理轨迹' },
    { name: '写权限仅 evidence-only', ok: state.counters.deniedWrites === 0, detail: state.counters.deniedWrites ? `被拦截的写请求 ${state.counters.deniedWrites} 次：${[...new Set(state.deniedCalls.concat(state.droppedKeys))].slice(0, 8).join(', ')}` : '没有越界写请求' },
    { name: '戳指纹自洽', ok: chain.every((item) => item.signatureOk && item.prevOk), detail: `${chain.length} 条戳` },
  ]
  return Object.freeze({
    v: 1,
    ok: handles.length === 0,
    isolated: handles.length === 0,
    sessionId: state.sessionId,
    createdAt: state.createdAt,
    versions: { ...state.versions },
    model: { ...state.model },
    modelTier: state.tier,
    isolation: { allowTools: false, maxToolRounds: 0, writes: 'evidence-only', draftIncluded: false, reasoningIncluded: false },
    ledgerWrites: handles.length ? 'detected' : 'none',
    writeHandles: handles,
    ignoredFields: state.ignoredFields,
    ignoredGeneratorFields: state.ignoredGeneratorFields,
    deniedCalls: Object.freeze([...new Set(state.deniedCalls)]),
    droppedKeys: Object.freeze([...new Set(state.droppedKeys)]),
    stamps: state.stamps.length,
    stamped: state.counters.stamped,
    deduped: state.counters.deduped,
    failClosed: state.counters.failClosed,
    verdicts,
    chain: Object.freeze(chain),
    checks: Object.freeze(checks.map((item) => Object.freeze(item))),
    counters: Object.freeze({ ...state.counters }),
    note: handles.length
      ? '隔离被破坏：查证者身上出现了写句柄，这条链路的戳不可信，先修接线再重新盖戳。'
      : '结构隔离成立：查证者只能通过 stampEvidence() 产出戳，没有任何账本写入口。',
  })
}

/**
 * 读旧数据：把入库的戳行（可能缺字段、可能是早期形态）归一成当前形状。
 * 不改写既有字段含义，缺的一律给保守默认值——红线要求 normalize* 能读旧数据。
 */
export function normalizeVerifierStamp(input) {
  const raw = plain(input)
  const claim = text(raw.claim ?? raw.statement ?? raw.text, VERIFIER_LIMITS.claim)
  const stamped = raw.pass === true || raw.stamped === true || Boolean(text(raw.stampedAt ?? raw.verifiedAt, 40))
  const signature = raw.signature && typeof raw.signature === 'object' ? raw.signature : { value: text(raw.stampHash ?? raw.hash, 120) }
  const verdict = normalizeVerdict(raw.verdict ?? raw.result ?? (stamped ? 'supported' : 'unknown'))
  const sources = normalizeSources(raw.sources ?? raw.evidence).sources
  const at = iso(raw.at ?? raw.stampedAt ?? raw.verifiedAt, '')
  return {
    v: int(raw.v, 1),
    kind: 'evidence-stamp',
    id: text(raw.id, 100) || `vst_${fnv1a(`${claim}|${at}`).padStart(16, '0')}`,
    at,
    claimId: text(raw.claimId, VERIFIER_LIMITS.sourceId) || `clm_${fnv1a(claim)}`,
    claimKey: text(raw.claimKey, 300) || factKey('claim', claim),
    claim,
    verdict,
    pass: verdict === 'supported' && raw.failClosed !== true,
    failClosed: raw.failClosed === true || verdict === FAIL_CLOSED_VERDICT,
    reason: text(raw.reason, 200),
    sources,
    atoms: normalizeAtoms(raw.atoms, claim),
    rounds: normalizeRounds(raw.rounds),
    metrics: normalizeMetrics(raw.metrics),
    versions: {
      verifier: text(plain(raw.versions).verifier, 40) || '0.0.0',
      prompt: text(plain(raw.versions).prompt, 40) || 'legacy',
      rules: text(plain(raw.versions).rules, 40) || 'legacy',
      validator: text(plain(raw.versions).validator, 80) || 'legacy',
    },
    model: normalizeModelProfile(raw.model ?? raw.profile),
    modelTier: MODEL_TIERS.includes(text(raw.modelTier)) ? text(raw.modelTier) : 'standard',
    prevHash: text(raw.prevHash ?? signature.prevHash, 120),
    signature: { algorithm: text(signature.algorithm, 60) || 'legacy', value: text(signature.value, 120), prevHash: text(raw.prevHash ?? signature.prevHash, 120) },
  }
}
