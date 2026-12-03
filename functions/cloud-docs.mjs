import { guessDefaultBase } from './providers.mjs'
import { VAULT_FILES, SEED_CARDS } from './seed.mjs'
import { normalizeSitePolicy } from './usage.mjs'
import { seedPlan } from './plan.mjs'
import { seedTeamsDoc } from './teams.mjs'
import { normalizeSocialUser } from './social.mjs'
import { seedCanvas } from './canvas.mjs'
import { seedWorkflows } from './workflows.mjs'
import { seedMcp } from './mcp.mjs'
import { normalizeStudyMethods, normalizeCustomMethods, normalizeMethodStats } from './learning-methods.mjs'
import { emptyTwin } from './twin.mjs'
import { emptyCoach } from './coach.mjs'
import { normalizeSeedsDoc, normalizeProjectsDoc, normalizeCommitmentDoc, normalizeCommitmentPrefs } from './growth.mjs'

export const DOC_KEYS = {
  config: 'config',
  vault: 'vault',
  cards: 'cards',
  conversations: 'conversations',
  memory: 'memory',
  runs: 'runs',
  skills: 'skills',
  experiences: 'experiences',
  plugins: 'plugins',
  plan: 'plan',
  teams: 'teams',
  social: 'social',
  canvas: 'canvas',
  workflows: 'workflows',
  mcp: 'mcp',
  assessment: 'assessment',
  textbook: 'textbook',
  focus: 'focus',
  events: 'events',
  twin: 'twin',
  coach: 'coach',
  seeds: 'seeds',
  projects: 'projects',
  commitment: 'commitment',
  palace: 'palace',
  gameJobs: 'game_jobs',
  gateway: 'gateway',
  supervisor: 'supervisor',
  evolution: 'evolution',
  mindmapLibrary: 'mindmap_library',
  mindmapDocs: 'mindmap_docs',
  observation: 'observation',
  embed: 'embed_policy',  trace: 'evidence_trace',
}


export const VERSION = '6.41.0'

const DEFAULT_CONFIG = {
  version: 4,
  activeProfileId: null,
  profiles: [],
  vaultPath: '',
  prefs: {
    defaultMode: 'guide',
    style: 'balanced',
    explainStyle: 'auto',
    sttProfileId: '',
    sttModel: 'whisper-1',
    studyMethods: [],
    customMethods: [],
    methodStats: {},
    commitment: 'remind',
    focusMinutes: 25,
    temperature: 0.7,
    maxTokens: 8192,
  },
}

function clamp(n, min, max, dflt) {
  if (!Number.isFinite(n)) return dflt
  return Math.min(max, Math.max(min, n))
}

export function maskKey(key) {
  if (!key) return ''
  if (key.length <= 8) return '••••••'
  return `••••••${key.slice(-4)}`
}

export function normalizeConfig(input) {
  const cfg = { ...DEFAULT_CONFIG, ...(input || {}) }
  cfg.prefs = { ...DEFAULT_CONFIG.prefs, ...(cfg.prefs || {}) }
  cfg.profiles = Array.isArray(cfg.profiles) ? cfg.profiles : []
  cfg.profiles = cfg.profiles.map((p, i) => ({
    id: p.id || `p_${Date.now().toString(36)}_${i}`,
    name: p.name || p.label || `配置 ${i + 1}`,
    type: ['openai', 'anthropic', 'gemini', 'ollama', 'custom'].includes(p.type) ? p.type : 'openai',
    baseUrl: String(p.baseUrl || '').trim(),
    apiKey: String(p.apiKey || ''),
    model: String(p.model || '').trim(),
    createdAt: p.createdAt || new Date().toISOString(),
  }))
  cfg.vaultPath = ''
  if (cfg.activeProfileId !== 'site-default' && !cfg.profiles.some((p) => p.id === cfg.activeProfileId)) {
    cfg.activeProfileId = cfg.profiles[0]?.id || null
  }
  cfg.prefs.temperature = clamp(Number(cfg.prefs.temperature), 0, 2, 0.7)
  cfg.prefs.maxTokens = Math.round(clamp(Number(cfg.prefs.maxTokens), 64, 32000, 8192))
  cfg.prefs.studyMethods = normalizeStudyMethods(cfg.prefs.studyMethods)
  cfg.prefs.customMethods = normalizeCustomMethods(cfg.prefs.customMethods)
  cfg.prefs.methodStats = normalizeMethodStats(cfg.prefs.methodStats)
  const commitment = normalizeCommitmentPrefs(cfg.prefs)
  cfg.prefs.commitment = commitment.level
  cfg.prefs.focusMinutes = commitment.focusMinutes
  return cfg
}

export const SITE_DOC = { ownerId: '__coisle_site__', key: 'public-api' }
export const SITE_ADMIN_DOC = { ownerId: SITE_DOC.ownerId, key: 'admin' }
export const SITE_LOGS_DOC = { ownerId: SITE_DOC.ownerId, key: 'logs' }

let siteCache = { profile: null, policy: normalizeSitePolicy(), ownerId: '', ownerName: '', at: 0 }

function secretSiteProfile(env) {
  const key = String(env('COISLE_DEFAULT_API_KEY') || '').trim()
  const model = String(env('COISLE_DEFAULT_MODEL') || '').trim()
  if (!key || !model) return null
  const rawType = String(env('COISLE_DEFAULT_TYPE') || 'openai').trim()
  const type = ['openai', 'anthropic', 'gemini', 'ollama', 'custom'].includes(rawType) ? rawType : 'openai'
  return {
    id: 'site-default',
    name: '站点公共 API',
    type,
    baseUrl: String(env('COISLE_DEFAULT_BASE_URL') || guessDefaultBase(type)).trim(),
    apiKey: key,
    model,
    site: true,
  }
}

export function siteDefaultProfile(env) {
  return secretSiteProfile(env) || siteCache.profile
}

export function sitePolicy() {
  return normalizeSitePolicy(siteCache.policy)
}

export function siteOwner() {
  return { id: String(siteCache.ownerId || ''), name: String(siteCache.ownerName || '') }
}

export async function ensureSiteProfile(db, env) {
  const secret = secretSiteProfile(env)
  if (siteCache.at && Date.now() - siteCache.at < 15000) return secret || siteCache.profile
  let doc = null
  let readOk = false
  try {
    doc = await readDoc(db, SITE_DOC.ownerId, SITE_DOC.key)
    readOk = true
  } catch { /* keep previous cache on read failure */ }
  const policy = readOk ? normalizeSitePolicy(doc?.policy) : sitePolicy()
  const ownerId = readOk ? String(doc?.ownerId || '') : siteCache.ownerId
  const ownerName = readOk ? String(doc?.ownerName || '') : siteCache.ownerName
  let profile = null
  const raw = doc?.profile
  if (raw && raw.apiKey && raw.model) {
    const type = ['openai', 'anthropic', 'gemini', 'ollama', 'custom'].includes(raw.type) ? raw.type : 'openai'
    profile = {
      id: 'site-default',
      name: '站点公共 API',
      type,
      baseUrl: String(raw.baseUrl || guessDefaultBase(type)).trim(),
      apiKey: String(raw.apiKey),
      model: String(raw.model).trim(),
      site: true,
    }
  }
  siteCache = { profile, policy, ownerId, ownerName, at: Date.now() }
  return secret || profile
}

export function setSiteProfileCache(profile, policy, ownerId = siteCache.ownerId, ownerName = siteCache.ownerName) {
  siteCache = {
    profile: profile || null,
    policy: normalizeSitePolicy(policy ?? siteCache.policy),
    ownerId,
    ownerName,
    at: Date.now(),
  }
}

export function clearSiteProfileCache() {
  siteCache = { ...siteCache, profile: null, at: Date.now() }
}

export function getProfile(cfg, profileId, env) {
  const site = siteDefaultProfile(env)
  if (profileId === 'site-default') return site
  if (cfg.profiles.length) {
    return cfg.profiles.find((p) => p.id === profileId)
      || cfg.profiles.find((p) => p.id === cfg.activeProfileId)
      || cfg.profiles[0]
  }
  return site
}

export function publicConfig(cfg, env) {
  const site = siteDefaultProfile(env)
  const profiles = cfg.profiles.map((p) => ({
    ...p,
    apiKey: maskKey(p.apiKey),
    hasKey: Boolean(p.apiKey),
  }))
  if (site) {
    profiles.push({
      id: 'site-default',
      name: site.name,
      type: site.type,
      baseUrl: site.baseUrl,
      apiKey: '••••••',
      hasKey: true,
      model: site.model,
      site: true,
      createdAt: '',
    })
  }
  const activeProfileId = profiles.some((p) => p.id === cfg.activeProfileId)
    ? cfg.activeProfileId
    : profiles[0]?.id || null
  return {
    ...cfg,
    profiles,
    activeProfileId,
    cloud: true,
    storage: 'cloud',
    dataDir: null,
    vaultRoot: '云端笔记库',
    defaultVault: '云端笔记库',
    hasSiteProfile: Boolean(site),
    version: VERSION,
  }
}

export function mergeConfig(current, patch) {
  const next = { ...current, ...(patch || {}) }
  next.prefs = { ...current.prefs, ...(patch?.prefs || {}) }
  if (Array.isArray(patch?.profiles)) {
    const byId = new Map(current.profiles.map((p) => [p.id, p]))
    next.profiles = patch.profiles
      .filter((p) => p && p.id !== 'site-default')
      .map((p, i) => {
        const prev = byId.get(p.id)
        const keepKey = p.apiKey === undefined || (typeof p.apiKey === 'string' && p.apiKey.includes('•'))
        return {
          ...(prev || {}),
          ...p,
          id: p.id || prev?.id || `p_${Date.now().toString(36)}_${i}`,
          apiKey: keepKey ? (prev?.apiKey || '') : String(p.apiKey || ''),
        }
      })
    next.activeProfileId = patch.activeProfileId === 'site-default'
      ? 'site-default'
      : patch.activeProfileId || (current.activeProfileId === 'site-default' ? 'site-default' : next.profiles[0]?.id || null)
  }
  return normalizeConfig(next)
}

export function needsKey(profile) {
  if (!profile) return false
  if (profile.type === 'ollama') return false
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(profile.baseUrl || '')) return false
  return true
}

export function draftProfile(cfg, body, env) {
  const requestedId = body?.profileId || body?.profile?.id
  if (requestedId === 'site-default') return siteDefaultProfile(env)
  const stored = requestedId ? cfg.profiles.find((p) => p.id === requestedId) : null
  const draft = body?.profile || {}
  const merged = { ...(stored || {}), ...draft }
  const baseChanged = Boolean(stored && draft.baseUrl && String(draft.baseUrl).replace(/\/+$/, '') !== String(stored.baseUrl || '').replace(/\/+$/, ''))
  const typeChanged = Boolean(stored && draft.type && draft.type !== stored.type)
  const providedKey = draft.apiKey
  const keyLooksMasked = typeof providedKey === 'string' && providedKey.includes('•')
  if (baseChanged || typeChanged) {
    merged.apiKey = (providedKey && !keyLooksMasked) ? String(providedKey) : ''
  } else {
    merged.apiKey = (!providedKey || keyLooksMasked) ? (stored?.apiKey || '') : String(providedKey)
  }
  if (!merged.baseUrl) merged.baseUrl = guessDefaultBase(merged.type || stored?.type || 'openai')
  if (!merged.type) merged.type = stored?.type || 'openai'
  if (!merged.name) merged.name = stored?.name || '临时配置'
  return merged
}

function seedNotesDoc() {
  const now = Date.now()
  const notes = Object.entries(VAULT_FILES).map(([path, content]) => ({
    path,
    content,
    mtime: now,
  }))
  return { notes, trash: [] }
}

function seedCardsDoc() {
  const at = new Date().toISOString()
  return {
    cards: SEED_CARDS.map((c, i) => ({
      id: `seed_${i + 1}`,
      front: c.front,
      back: c.back,
      notePath: c.notePath || '',
      tags: c.tags || [],
      source: 'seed',
      createdAt: at,
      updatedAt: at,
      srs: { ease: 2.5, interval: 0, due: at, reps: 0, lapses: 0, lastGrade: null, lastReviewed: null },
    })),
    reviews: [],
  }
}

function seedExperiencesDoc() {
  const at = new Date().toISOString()
  const base = {
    author: 'COISLE 种子库', license: 'CC BY-SA 4.0', source: '官方种子',
    status: 'seed', version: 1, validations: 0, positiveFeedback: 0,
    importedFrom: null, createdAt: at, updatedAt: at,
  }
  return {
    cards: [
      {
        ...base,
        id: 'seed_exp_pvalue',
        title: 'p 值不是「原假设为真」的概率',
        domain: '统计推断',
        trigger: '看到 p 值，直接把它当成原假设成立的概率',
        misconception: 'p = 0.03 ⇒ 原假设只有 3% 的可能性为真',
        solution: '把 p 值读成条件概率：在原假设为真的前提下，出现当前或更极端结果的概率。先问「数据有多反常」，再谈显著。',
        counterExample: '抛 10 次硬币出现 9 次正面，p≈0.02——但这不说明「硬币公平」只有 2% 的概率为真。',
        boundary: '仅适用于频率学派框架；贝叶斯后验概率是另一套语言，不能混用。',
      },
      {
        ...base,
        id: 'seed_exp_rolle',
        title: '罗尔定理：先验三条件，再动笔',
        domain: '考研数学',
        trigger: '见到「存在 ξ 使 f′(ξ)=0」就直接求导',
        misconception: '忽略闭区间连续、开区间可导、端点等值三个前提',
        solution: '口诀「闭连开导端等值」：三条件逐条打勾，再构造辅助函数。',
        counterExample: 'f(x)=x 在 [0,1] 上端点不等值：罗尔定理不适用，但拉格朗日中值定理可用。',
        boundary: '仅适用于闭区间场景；开区间需广义罗尔并另加条件。',
      },
    ],
  }
}

export function seedDoc(key) {
  if (key === DOC_KEYS.config) return normalizeConfig(DEFAULT_CONFIG)
  if (key === DOC_KEYS.vault) return seedNotesDoc()
  if (key === DOC_KEYS.cards) return seedCardsDoc()
  if (key === DOC_KEYS.experiences) return seedExperiencesDoc()
  if (key === DOC_KEYS.conversations) return []
  if (key === DOC_KEYS.memory) return []
  if (key === DOC_KEYS.runs) return []
  if (key === DOC_KEYS.skills) return []
  if (key === DOC_KEYS.plugins) return { version: 1, plugins: [] }
  if (key === DOC_KEYS.plan) return seedPlan()
  if (key === DOC_KEYS.teams) return seedTeamsDoc()
  if (key === DOC_KEYS.social) return normalizeSocialUser({})
  if (key === DOC_KEYS.canvas) return seedCanvas()
  if (key === DOC_KEYS.workflows) return seedWorkflows()
  if (key === DOC_KEYS.mcp) return seedMcp()
  if (key === DOC_KEYS.textbook) return { version: 1, books: [] }
  if (key === DOC_KEYS.focus) return { version: 1, sessions: [] }
  if (key === DOC_KEYS.events) return { version: 1, lastSeq: 0, truncatedBeforeSeq: 0, events: [], updatedAt: '' }
  if (key === DOC_KEYS.twin) return emptyTwin()
  if (key === DOC_KEYS.coach) return emptyCoach()
  if (key === DOC_KEYS.seeds) return normalizeSeedsDoc(null)
  if (key === DOC_KEYS.projects) return normalizeProjectsDoc(null)
  if (key === DOC_KEYS.commitment) return normalizeCommitmentDoc(null)
  if (key === DOC_KEYS.palace) return { version: 1, at: '', entries: {} }
  if (key === DOC_KEYS.gameJobs) return { version: 1, jobs: [] }
  return null
}

export async function readAllDocs(db, ownerId) {
  const { data, error } = await db
    .from('coisle_docs')
    .select('doc_key,content')
    .eq('owner_id', ownerId)
  if (error) throw new Error('cloud_read_failed')
  const docs = {}
  for (const row of data || []) docs[row.doc_key] = row.content
  return docs
}

export async function readDoc(db, ownerId, key) {
  const { data, error } = await db
    .from('coisle_docs')
    .select('doc_key,content')
    .eq('owner_id', ownerId)
    .eq('doc_key', key)
    .limit(1)
  if (error) throw new Error('cloud_read_failed')
  const row = Array.isArray(data) ? data[0] : null
  return row ? row.content : null
}

export async function readDocMeta(db, ownerId, key) {
  const { data, error } = await db
    .from('coisle_docs')
    .select('doc_key,content,updated_at')
    .eq('owner_id', ownerId)
    .eq('doc_key', key)
    .limit(1)
  if (error) throw new Error('cloud_read_failed')
  return Array.isArray(data) ? (data[0] || null) : null
}

export async function writeDocIfUnchanged(db, ownerId, key, content, expectedUpdatedAt) {
  let now = new Date().toISOString()
  if (!expectedUpdatedAt) {
    const row = { owner_id: ownerId, doc_key: key, content, updated_at: now }
    let error = null
    try {
      const result = await db.from('coisle_docs').insert(row)
      error = result?.error || null
    } catch (thrown) {
      error = thrown || new Error('cloud_write_failed')
    }
    if (!error) return true
    // 并发写入可能已抢先创建文档；确认存在后交给调用方重读重试。
    const existing = await readDocMeta(db, ownerId, key).catch(() => null)
    if (existing) return false
    throw new Error('cloud_write_failed')
  }
  const expectedMs = Date.parse(expectedUpdatedAt)
  // CAS 令牌必须每次变化；同一毫秒内的并发写否则可能都匹配旧 updated_at。
  if (Number.isFinite(expectedMs) && Date.parse(now) <= expectedMs) {
    now = new Date(expectedMs + 1).toISOString()
  }
  const { data, error } = await db
    .from('coisle_docs')
    .update({ content, updated_at: now })
    .eq('owner_id', ownerId)
    .eq('doc_key', key)
    .eq('updated_at', expectedUpdatedAt)
    .select('owner_id')
  if (error) throw new Error('cloud_write_failed')
  return Array.isArray(data) && data.length > 0
}

export async function ensureDoc(db, ownerId, key) {
  const found = await readDoc(db, ownerId, key)
  if (found != null) return found
  const seeded = seedDoc(key)
  if (seeded == null) return null
  await writeDoc(db, ownerId, key, seeded)
  return seeded
}

export async function writeDoc(db, ownerId, key, content) {
  const now = new Date().toISOString()
  const existing = await readDoc(db, ownerId, key)
  if (existing != null) {
    const { error } = await db
      .from('coisle_docs')
      .update({ content, updated_at: now })
      .eq('owner_id', ownerId)
      .eq('doc_key', key)
    if (error) throw new Error('cloud_write_failed')
    return
  }
  const row = { owner_id: ownerId, doc_key: key, content, updated_at: now }
  // 只用标准 insert / update：insertIfAbsent 在部分托管数据接口上会返回
  // database_invalid_operation，既写不进去，也会在日志里刷满错误。
  try {
    const inserted = await db.from('coisle_docs').insert(row)
    if (!inserted?.error) return
  } catch { /* 并发下可能已被别的请求插入，继续尝试 update */ }
  const retry = await db
    .from('coisle_docs')
    .update({ content, updated_at: now })
    .eq('owner_id', ownerId)
    .eq('doc_key', key)
  if (retry.error) throw new Error('cloud_write_failed')
}

export async function readDocOr(db, ownerId, key) {
  const doc = await readDoc(db, ownerId, key)
  return doc == null ? seedDoc(key) : doc
}
