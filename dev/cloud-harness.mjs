import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { application } from '../functions/routes.mjs'
import { pickSpeakers, parseToolCall, executeTool, parseRouting, routingKeys, leadMember, buildRoutingPrompt, mergeConcurrentChats, memberHandoffs, buildMemberChatPrompt, buildMemberDmPrompt, normalizeChats, chatScope, getChat, memoryForMember, sourcesForMember, normalizeChatMessage, supervisorMember, buildSupervisorPrompt, parseSupervisorPlan, buildSupervisorSynthesisPrompt, SUPERVISOR_ID } from '../functions/teamchat.mjs'
import { normalizeTeam, buildMemberPrompt, buildSynthesisPrompt } from '../functions/teams.mjs'
import { matchIntent, parseAction, runIntentKey } from '../app/src/lib/intents.js'
import { interleaveCards, selectReviewCards } from '../app/src/lib/review-scope.js'
import { buildPath, computeSignals } from '../functions/signals.mjs'
import { readDocMeta, readDoc, writeDocIfUnchanged, writeDoc, normalizeConfig } from '../functions/cloud-docs.mjs'
import { STUDY_METHOD_IDS, STUDY_METHODS, normalizeStudyMethods, normalizeCustomMethods, studyMethodPrompt, studyPrescription, normalizeMethodStats } from '../functions/learning-methods.mjs'
import * as AppLearning from '../app/src/lib/learning-methods.js'
import { createSaveQueue } from '../app/src/lib/save-queue.js'

class Query {
  constructor(rows) {
    this.rows = rows
    this.table = ''
    this.op = 'select'
    this.filters = []
    this.payload = null
    this.limitN = Infinity
  }

  from(table) { this.table = table; return this }
  select() { if (this.op === 'select') this.op = 'select'; this.selectAfter = true; return this }
  eq(key, value) { this.filters.push([key, value]); return this }
  limit(n) { this.limitN = n; return this }
  insert(row) { this.op = 'insert'; this.payload = row; return this }
  insertIfAbsent(row) { this.op = 'insertIfAbsent'; this.payload = row; return this }
  update(patch) { this.op = 'update'; this.payload = patch; return this }

  run() {
    const match = (row) => this.filters.every(([k, v]) => row[k] === v)
    const primaryKeys = {
      coisle_docs: ['owner_id', 'doc_key'],
      coisle_api_usage: ['owner_id', 'period'],
    }
    const pk = primaryKeys[this.table]
    if (!pk) return { data: null, error: { code: 'unknown_table' } }
    if (this.op === 'select') {
      return { data: this.rows.filter(match).slice(0, this.limitN).map((r) => ({ ...r })), error: null }
    }
    if (this.op === 'insert' || this.op === 'insertIfAbsent') {
      const row = this.payload
      const exists = this.rows.some((r) => pk.every((key) => r[key] === row[key]))
      if (exists) {
        return this.op === 'insertIfAbsent'
          ? { data: [], error: null }
          : { data: null, error: { code: 'duplicate' } }
      }
      this.rows.push({ ...row })
      return { data: [row], error: null }
    }
    if (this.op === 'update') {
      const updated = []
      for (const row of this.rows) {
        if (!match(row)) continue
        Object.assign(row, this.payload)
        updated.push({ ...row })
      }
      return { data: updated, error: null }
    }
    return { data: null, error: { code: 'unsupported' } }
  }

  then(resolve, reject) {
    try { resolve(this.run()) } catch (error) { reject(error) }
  }
}

const rows = []
const db = { from: (table) => new Query(rows).from(table) }
const envMap = {}
const handle = application({
  db,
  requireUser: (ctx) => {
    if (!ctx.user) throw new Error('login_required')
    return ctx.user
  },
  BackendError: class BackendError extends Error {},
  getEnv: (name) => envMap[name],
})

function ctx(path, { method = 'GET', body, user, headers = {} } = {}) {
  const request = new Request(`https://example.test/functions/v1/app${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { request, user }
}

const results = []
async function waitFor(promise, label, timeoutMs = 10000) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}超时`)), timeoutMs) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
async function check(name, path, opts, expectStatus, verify) {
  const response = await handle(ctx(path, opts))
  let data = null
  try { data = await response.clone().json() } catch { data = null }
  const ok = response.status === expectStatus && (!verify || verify(data))
  results.push({ name, status: response.status, expected: expectStatus, ok, data: ok ? undefined : data })
  return data
}

// 有些接口按契约回的是合法 event-stream（云端用它把 EventSource 的重连变成轮询回退），
// 这类响应没有 JSON 可解析，所以单独按文本断言，不能让 check() 把它当成 null 崩掉。
async function checkStream(name, path, opts, expectStatus, verify) {
  const response = await handle(ctx(path, opts))
  const text = await response.clone().text()
  const ok = response.status === expectStatus && (!verify || verify(text))
  results.push({ name, status: response.status, expected: expectStatus, ok, data: ok ? undefined : { body: text.slice(0, 240) } })
  return text
}

async function chatRaw(user, body = {}) {
  const response = await handle(ctx('/api/chat', { user, method: 'POST', body }))
  return { status: response.status, text: await response.text() }
}

const RealDate = Date
const fixedNow = Date.parse('2026-11-24T12:00:00.000Z')
class FixedDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixedNow])) }
  static now() { return fixedNow }
}
globalThis.Date = FixedDate
try {
  const casOwner = 'cas-test'
  const casMeta = await readDocMeta(db, casOwner, 'teams')
  await writeDocIfUnchanged(db, casOwner, 'teams', { chats: [{ teamId: 'one', messages: [] }] }, casMeta?.updated_at || null)
  const staleMeta = await readDocMeta(db, casOwner, 'teams')
  await writeDocIfUnchanged(db, casOwner, 'teams', { chats: [{ teamId: 'two', messages: [] }] }, staleMeta.updated_at)
  const staleWrite = await writeDocIfUnchanged(db, casOwner, 'teams', { chats: [] }, staleMeta.updated_at)
  results.push({ name: 'cloud CAS rejects stale writes within the same millisecond', status: 200, expected: 200, ok: staleWrite === false })
} finally {
  globalThis.Date = RealDate
}
let releaseFirstSave
const savedSnapshots = []
const saveQueue = createSaveQueue(async (value) => { savedSnapshots.push(value); if (savedSnapshots.length === 1) await new Promise((resolve) => { releaseFirstSave = resolve }) }, () => {})
saveQueue.push({ revision: 1 })
const firstFlush = saveQueue.flush()
saveQueue.push({ revision: 2 })
assert.equal(savedSnapshots.length, 1)
releaseFirstSave()
await firstFlush
await saveQueue.flush()
results.push({ name: 'save queue drains edits made during an active write', status: 200, expected: 200, ok: savedSnapshots.length === 2 && savedSnapshots[1].revision === 2 })
await check('health', '/api/health', {}, 200, (d) => d.cloud === true)
await check('openapi document', '/api/openapi', {}, 200, (d) => d.openapi === '3.0.3' && Boolean(d.paths['/api/teams/{id}/chat/stream']))
await check('auth required', '/api/vault', {}, 401, (d) => d.code === 'login_required')
const user = { id: 'u1', name: 'Test', picture: '' }
await check('me', '/api/me', { user }, 200, (d) => d.user.id === 'u1')
await check('config', '/api/config', { user }, 200, (d) => d.cloud && Array.isArray(d.profiles))
await check('save config', '/api/config', { user, method: 'PUT', body: { profiles: [{ id: 'p1', name: 'Mine', type: 'openai', baseUrl: 'https://api.example.com/v1', apiKey: 'test-config-key', model: 'gpt-4o-mini' }], prefs: { temperature: 0.4 } } }, 200, (d) => d.profiles[0].apiKey.includes('••') && d.profiles[0].hasKey)
await check('vault seeded', '/api/vault', { user }, 200, (d) => d.notes.length >= 5 && d.stats.notes === d.notes.length)
await check('note create', '/api/vault/note', { user, method: 'POST', body: { title: '云端测试', folder: '测试', content: '# 云端测试\n\n链接 [[主页]]' } }, 200, (d) => d.path === '测试/云端测试.md')
await check('note update', '/api/vault/note', { user, method: 'PUT', body: { path: '测试/云端测试.md', content: '# 更新\n\n[[双链]]' } }, 200, (d) => d.path === '测试/云端测试.md')
await check('vault links', '/api/vault', { user }, 200, (d) => d.notes.some((n) => n.path === '测试/云端测试.md' && n.links.some((l) => l.target === '双链')))
await check('note read', '/api/vault/note?path=' + encodeURIComponent('测试/云端测试.md'), { user }, 200, (d) => d.content.includes('更新'))
await check('note delete', '/api/vault/note', { user, method: 'DELETE', body: { path: '测试/云端测试.md' } }, 200, (d) => d.trashed === true)
await check('cards', '/api/cards', { user }, 200, (d) => d.cards.length > 0 && d.stats.total === d.cards.length)
await check('cards review', '/api/cards/review', { user, method: 'POST', body: { id: 'seed_1', grade: 3 } }, 200, (d) => d.card.srs.reps === 1)
await check('mastery concepts saved', '/api/plan', { user, method: 'PUT', body: { plan: { mastery: { concepts: [
  { id: 'concept_limits', name: '极限' },
  { id: 'concept_other', name: '其他' },
] } } } }, 200, (d) => d.mastery.concepts.length === 2)
await check('card review records routed mastery', '/api/cards/review', { user, method: 'POST', body: { id: 'seed_2', grade: 3, conceptId: 'concept_limits', requestId: 'review-route-1' } }, 200, (d) => d.mastery?.concepts.find((c) => c.id === 'concept_limits')?.attempts === 1 && d.mastery.concepts.find((c) => c.id === 'concept_other')?.attempts === 0)
await check('card review retry records mastery once', '/api/cards/review', { user, method: 'POST', body: { id: 'seed_2', grade: 3, conceptId: 'concept_limits', requestId: 'review-route-1' } }, 200, (d) => d.card.srs.reps === 1 && d.mastery?.concepts.find((c) => c.id === 'concept_limits')?.attempts === 1)
await check('card review mastery persisted', '/api/plan', { user }, 200, (d) => d.mastery.concepts.find((c) => c.id === 'concept_limits')?.attempts === 1 && d.mastery.concepts.find((c) => c.id === 'concept_other')?.attempts === 0)
await check('quiz outcome records mastery', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: false, requestId: 'quiz-attempt-1' } }, 200, (d) => d.mastery?.concepts.find((c) => c.id === 'concept_other')?.attempts === 1 && d.mastery.concepts.find((c) => c.id === 'concept_other')?.correctCount === 0)
await check('quiz outcome retry records once', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: false, requestId: 'quiz-attempt-1' } }, 200, (d) => d.mastery?.concepts.find((c) => c.id === 'concept_other')?.attempts === 1)
// 四账本的证据纪律：没有题类标记或时间说不通的 transfer/delayed 必须被降级并留原因。
await check('attempt meta transfer applied with item kind', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: true, requestId: 'meta-transfer-1', meta: { surface: 'lesson', itemKind: 'transfer', hintUsed: true } } }, 200, (d) => d.metaApplied?.transfer === true && d.metaApplied?.hintUsed === true && d.metaApplied?.surface === 'lesson' && (d.downgrades || []).length === 0)
await check('attempt transfer without item kind is downgraded', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: true, requestId: 'meta-transfer-2', meta: { surface: 'lesson', transfer: true } } }, 200, (d) => d.metaApplied?.transfer === false && (d.downgrades || []).some((item) => item.field === 'transfer'))
await check('attempt delayed too recent is downgraded', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: true, requestId: 'meta-delayed-1', meta: { surface: 'lesson', itemKind: 'delayed', itemIssuedAt: new Date(Date.now() - 3600000).toISOString() } } }, 200, (d) => d.metaApplied?.delayed === false && (d.downgrades || []).some((item) => item.field === 'delayed'))
await check('attempt delayed accepted when item is aged', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: true, requestId: 'meta-delayed-2', meta: { surface: 'lesson', itemKind: 'delayed', itemIssuedAt: new Date(Date.now() - 72 * 3600000).toISOString() } } }, 200, (d) => d.metaApplied?.delayed === true && (d.downgrades || []).every((item) => item.field !== 'delayed'))
await check('attempt card surface cannot claim transfer', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: true, requestId: 'meta-card-1', meta: { surface: 'card', itemKind: 'transfer' } } }, 200, (d) => d.metaApplied?.transfer === false && d.metaApplied?.surface === 'card')
await check('four ledgers populated from real observations', '/api/plan', { user }, 200, (d) => {
  const concept = d.mastery.concepts.find((item) => item.id === 'concept_other')
  return typeof concept?.facets?.hintDependency === 'number'
    && typeof concept?.facets?.transfer === 'number'
    && typeof concept?.facets?.retention === 'number'
})
await check('learning observation events recorded', '/api/events?since=0', { user }, 200, (d) => (d.events || []).some((event) => event.type === 'learning.observation' && Array.isArray(event.payload?.downgraded)))
// G-披露：跨轮把解法说够了就必须收口，并且是真的落到课程里，不是只在响应里说一声。
await check('disclosure accumulates across turns', '/api/mastery/attempt', { user, method: 'POST', body: { conceptId: 'concept_other', correct: true, requestId: 'disc-gate-1', episodeId: '泄答闸门', revealed: '第一步先移项，得到 x = 2，答案是 2，即 0.5', meta: { surface: 'lesson', hintUsed: true } } }, 200, (d) => d.recorded === true && d.disclosure?.revealed >= 3)
await check('lesson withholds answers once disclosure exceeded', '/api/teach/lesson', { user, method: 'POST', body: { concept: '极限', question: '再讲一遍极限', useModel: false, plan: { disclosure: { version: 1, episodes: { 极限: { conceptId: 'concept_other', atoms: ['num:1', 'num:2', 'num:3', 'num:4', 'marker:final-answer'], turns: 4, updatedAt: new Date().toISOString() } } } } } }, 200, (d) => d.meta?.disclosure?.withheld === true && JSON.stringify(d.ui || d.blocks || {}).includes('"answers"') === false)
await check('capability index digest lists tools by kind:id', '/api/capabilities', { user }, 200, (d) => typeof d.digest === 'string' && d.digest.includes('tool:search_literature') && d.total >= 6)
await check('capability recall ranks literature for doi query', '/api/capabilities', { user, method: 'POST', body: { query: '帮我找论文的 doi 和参考文献' } }, 200, (d) => d.hits?.[0]?.id === 'search_literature' && d.hits[0].kind === 'tool')
await check('capability recall asks to discover when nothing matches', '/api/capabilities', { user, method: 'POST', body: { query: '格点量子色动力学正则化方案' } }, 200, (d) => d.hits?.length === 0 && Array.isArray(d.discover?.queries) && d.discover.queries.length > 0)
await check('capability recall rejects empty query', '/api/capabilities', { user, method: 'POST', body: { query: '   ' } }, 400, () => true)
// 组装层：未登记的引用必须挡住，不能靠「看起来有来源」交付。
await check('assembly blocks unregistered citation', '/api/assembly/draft', { user, method: 'POST', body: { sections: [{ id: 's1', evidenceIds: ['ghost'], draft: '回收率为 82% [ghost]。' }], evidence: [{ id: 'e1', window: '样本量与回收率说明' }], stamps: [{ text: '回收率为 82%', evidence: [{ id: 'e1' }] }], budget: { chars: 2000 } } }, 200, (d) => d.canDeliver === false && d.blocks[0].status === 'blocked')
// 学研融合：讲题里派出去的科研任务必须自带验收项，判定只到「论证完整」而不是「科学正确」。
await check('fusion sidequest requires acceptance items', '/api/fusion/sidequest', { user, method: 'POST', body: { concept: '中心极限定理', claim: 'n>30 就正态', learnerLevel: '入门', budget: { tier: 'standard' } } }, 200, (d) => d.ok === true && (d.task?.acceptance || []).length >= 2)
await check('fusion argument judge never claims scientific truth', '/api/fusion/judge-argument', { user, method: 'POST', body: { task: { acceptance: ['指出反例', '给出前提'] }, submission: { claims: ['前提没满足', '反例是偏态小样本'], sources: ['https://example.org/a'] } } }, 200, (d) => typeof d.verdict === 'string' && d.verdict !== 'scientifically_correct')
await check('fusion unknown action is rejected', '/api/fusion/time-travel', { user, method: 'POST', body: {} }, 404, (d) => d.code === 'FUSION_UNKNOWN_ACTION')
await check('director reports affect without touching mastery', '/api/director/decide', { user, method: 'POST', body: { text: '我又错了，烦死了', behavior: { consecutiveErrors: 4, idleMs: 120000, backspaces: 12, sessionMs: 2400000 } } }, 200, (d) => d.affect && d.affect.countsForMastery === false && ['frustrated', 'fatigued', 'overchallenged', 'bored', 'steady'].includes(d.affect.state))
await check('admin inspect is indistinguishable without admin token', '/api/admin/inspect', { user, method: 'POST', body: {} }, 404, (d) => d.code === 'not_found')
// 区块注册表：设计规范按需取，非法模块名不许悄悄返回一大段默认文案。
await check('read-me returns only requested modules', '/api/ui/read-me', { user, method: 'POST', body: { modules: ['style'] } }, 200, (d) => d.ok === true && d.modules.join() === 'style' && /CSS 变量/.test(d.text) && !d.text.includes('## chart'))
await check('read-me rejects unknown modules with a usable hint', '/api/ui/read-me', { user, method: 'POST', body: { modules: ['hologram'] } }, 200, (d) => d.ok === false && /layout/.test(d.hint))
// 受控进化：裁判改不动，评测不过不能发布，发布必须人批。
await check('evolution digest lists protected core', '/api/evolution', { user }, 200, (d) => d.digest && d.protectedCore.includes('verifier') && Array.isArray(d.candidates))
await check('evolution rejects candidates touching protected core', '/api/evolution/evaluate', { user, method: 'POST', body: { candidate: { id: 'c1', edits: [{ surface: 'retrieval_params', change: '调 k' }] }, requestedSurfaces: ['verifier'] } }, 400, (d) => d.code === 'PROTECTED_CORE')
await check('evolution evaluate gates on heldout ood and cost', '/api/evolution/evaluate', { user, method: 'POST', body: { candidate: { id: 'c2', edits: [{ surface: 'retrieval_params', change: '调 k' }] }, heldout: { score: 0.85 }, ood: { score: 0.82 }, baseline: { score: 0.7, heldoutScore: 0.72 }, cost: { ratio: 1.2 } } }, 200, (d) => d.verdict === 'pass' && d.canary.stages[0].name === 'shadow')
await check('evaluation computes its own scores from recorded events', '/api/evolution/evaluate', { user, method: 'POST', body: { candidate: { id: 'live-eval', edits: [{ surface: 'retrieval_params', change: '调 k' }], evidence: [] }, policy: { actionPrior: { quiz: 1 } } } }, 200, (d) => ['pass', 'hold', 'insufficient_data'].includes(d.verdict) && d.evaluation && typeof d.evaluation.coverage === 'number')
await check('evaluation still accepts explicitly supplied scores', '/api/evolution/evaluate', { user, method: 'POST', body: { candidate: { id: 'explicit-eval', edits: [{ surface: 'skill_markdown', change: '改一段技能正文' }] }, heldout: { score: 0.85 }, ood: { score: 0.82 }, baseline: { score: 0.7, heldoutScore: 0.72 }, cost: { ratio: 1.2 } } }, 200, (d) => d.verdict === 'pass' && d.canary && d.evaluation === null)
await check('evolution approve requires explicit human approval', '/api/evolution/approve', { user, method: 'POST', body: { candidate: { id: 'c3', edits: [{ surface: 'skill_markdown', change: '改一段技能正文' }] }, verdict: 'pass' } }, 400, (d) => d.code === 'APPROVAL_REQUIRED')
await check('evolution approve requires passing evaluation', '/api/evolution/approve', { user, method: 'POST', body: { candidate: { id: 'c4', edits: [{ surface: 'skill_markdown', change: '改一段技能正文' }] }, verdict: 'hold', approved: true } }, 400, (d) => d.code === 'EVALUATION_NOT_PASSED')
// 委派主干：坏规格在派单前就被确定性校验挡下；没有模型时如实降级，不编造 worker 产出。
await check('activity without concept binding only records engagement', '/api/learning/activity', { user, method: 'POST', body: { kind: 'game', score: 0.9 } }, 200, (d) => d.counted === false && d.countsForMastery === false)
await check('watching a video is never mastery evidence', '/api/learning/activity', { user, method: 'POST', body: { kind: 'video', conceptId: 'concept_limits', passed: true, requestId: 'act-video-1' } }, 200, (d) => d.counted === false && /回忆/.test(d.reason))
await check('tagged transfer lab records into the ledger', '/api/learning/activity', { user, method: 'POST', body: { kind: 'lab', conceptId: 'concept_other', score: 0.8, itemKind: 'transfer', requestId: 'act-lab-1' } }, 200, (d) => d.counted === true && d.meta.itemKind === 'transfer')
// 统一观测写回（v7 每个面两条边的第二条边）：画布 / 梦境种子 / 工作流共用这一个入口。
// 纪律：面名必须在白名单内；没有 conceptId 只算参与度；重复 requestId 不二次记账。
{
  const planBefore = await handle(ctx('/api/plan', { user })).then((res) => res.json())
  const attemptsBefore = planBefore.mastery.concepts.find((item) => item.id === 'concept_limits')?.attempts || 0
  await check('observation digest starts empty and publishes the surface whitelist', '/api/learning/observation', { user }, 200, (d) => d.digest.total === 0 && d.digest.masteryEvidence === 0 && d.surfaces.length === 14 && d.surfaces.includes('canvas'))
  await check('observation rejects a surface outside the whitelist', '/api/learning/observation', { user, method: 'POST', body: { surface: 'activity', kind: 'engage' } }, 400, (d) => d.code === 'BAD_OBSERVATION_SURFACE')
  await check('observation without a concept id is engagement only and survives dirty fields', '/api/learning/observation', { user, method: 'POST', body: { surface: 'canvas', kind: 'link', note: 'x'.repeat(5000), refs: Array.from({ length: 40 }, (_, index) => `n${index}`), correct: 'yes', requestId: 'obs-canvas-1' } }, 200, (d) => d.recorded === true && d.countsForMastery === false && d.evidence === 'engagement' && d.mastery === null && d.observation.note.length === 240 && d.observation.refs.length === 12 && d.digest.engagementOnly === 1 && d.digest.total === 1)
  const obsWrite = await check('result observation records mastery through the plan rules', '/api/learning/observation', { user, method: 'POST', body: { surface: 'workflow', kind: 'attempt', conceptId: 'concept_limits', correct: true, requestId: 'obs-mastery-1' } }, 200, (d) => d.countsForMastery === true && d.evidence === 'mastery' && d.mastery?.concepts.find((item) => item.id === 'concept_limits')?.attempts === attemptsBefore + 1)
  await check('repeated observation requestId stays idempotent in both ledgers', '/api/learning/observation', { user, method: 'POST', body: { surface: 'workflow', kind: 'attempt', conceptId: 'concept_limits', correct: true, requestId: 'obs-mastery-1' } }, 200, (d) => d.duplicate === true && d.recorded === false && d.mastery?.concepts.find((item) => item.id === 'concept_limits')?.attempts === obsWrite.mastery.concepts.find((item) => item.id === 'concept_limits').attempts && d.digest.total === 2)
}
await check('palace layout round-trips through the server', '/api/palace/layout', { user, method: 'PUT', body: { layout: { cells: [{ id: 'c1', itemId: 'note:1', kind: 'note', col: 2, row: 3 }], groups: {}, camera: { x: 1, y: 2, scale: 1 }, iso: false } } }, 200, (d) => d.ok === true && d.cells === 1)
await check('palace layout can be read back', '/api/palace/layout', { user }, 200, (d) => d.layout && d.layout.cells[0].col === 2)
await check('palace layout caps cells instead of accepting unlimited payloads', '/api/palace/layout', { user, method: 'PUT', body: { layout: { cells: Array.from({ length: 4200 }, (_, index) => ({ id: `c${index}`, itemId: `n${index}`, kind: 'note', col: index, row: 0 })) } } }, 200, (d) => d.ok === true && d.cells === 4000)
await check('reading starts empty and reports a digest', '/api/reading', { user }, 200, (d) => d.reading && d.reading.version === 1 && d.digest.locations === 0)
await check('reading merge keeps the newer location', '/api/reading', { user, method: 'PUT', body: { reading: { locations: { 'cell-9': { cfi: 'epubcfi(/6/2!/4[a],1:0)', updatedAt: '2026-12-02T09:00:00.000Z' } } } } }, 200, (d) => d.ok === true && d.changed.locations.length === 1)
await check('reading merge refuses to roll back newer progress', '/api/reading', { user, method: 'PUT', body: { reading: { locations: { 'cell-9': { cfi: 'epubcfi(/6/2!/4[old],1:0)', updatedAt: '2026-11-01T09:00:00.000Z' } } } } }, 200, (d) => d.changed.locations.length === 0 && /new/.test(String(d.reading.locations['cell-9'].cfi)) === false)
await check('reading keeps the newer cfi after a stale write attempt', '/api/reading', { user }, 200, (d) => d.reading.locations['cell-9'].cfi === 'epubcfi(/6/2!/4[a],1:0)')
await check('reading stores room chat with bounded messages', '/api/reading', { user, method: 'PUT', body: { reading: { rooms: { 'room-1': { messages: Array.from({ length: 60 }, (_, index) => ({ role: 'user', content: `第 ${index} 条`, at: '2026-12-02T10:00:00.000Z' })) } } } } }, 200, (d) => d.reading.rooms['room-1'].messages.length === 40)
await check('reading prefs only accept whitelisted values', '/api/reading', { user, method: 'PUT', body: { reading: { prefs: { fontSize: 120, theme: 'night', updatedAt: '2026-12-02T10:30:00.000Z' } } } }, 200, (d) => d.reading.prefs.fontSize === 120 && d.reading.prefs.theme === 'night')
await check('bad prefs do not clobber a good stored preference', '/api/reading', { user, method: 'PUT', body: { reading: { prefs: { fontSize: 999, theme: 'hacker', updatedAt: '2026-12-02T10:31:00.000Z' } } } }, 200, (d) => d.reading.prefs.fontSize === 120 && d.reading.prefs.theme === 'night')
await check('reading digest counts locations rooms and messages', '/api/reading', { user }, 200, (d) => d.digest.locations === 1 && d.digest.rooms === 1 && d.digest.messages === 40)
await check('mindmaps digest starts empty', '/api/mindmaps', { user }, 200, (d) => Array.isArray(d.library) && d.digest && d.limits.perDoc > 0)
await check('mindmap put enforces per-doc size limit', '/api/mindmap/toobig', { user, method: 'PUT', body: { kind: 'mindmap', body: { nodes: [{ id: 'n', text: 'x'.repeat(300000) }] } } }, 400, (d) => d.code === 'MINDMAP_TOO_LARGE')
await check('mindmap save writes library entry and body', '/api/mindmap/m1', { user, method: 'PUT', body: { title: '线性代数总图', kind: 'mindmap', body: { nodes: [{ id: 'root', text: '矩阵' }], edges: [] } } }, 200, (d) => d.ok === true && d.bytes > 0)
await check('mindmap library lists the saved map', '/api/mindmaps', { user }, 200, (d) => d.library.some((item) => item.id === 'm1') && d.digest.docs === 1)
await check('mindmap read returns the saved body', '/api/mindmap/m1', { user }, 200, (d) => d.doc && d.doc.nodes[0].text === '矩阵')
await check('mindmap library accepts a batch of entries', '/api/mindmaps/library', { user, method: 'PUT', body: { entries: [{ id: 'b1', title: '批量一', kind: 'mindmap', updatedAt: new Date().toISOString() }, { id: 'b2', title: '批量二', kind: 'excalidraw', updatedAt: new Date().toISOString() }] } }, 200, (d) => d.ok === true && d.library.some((item) => item.id === 'b1') && d.library.some((item) => item.id === 'b2'))
await check('mindmap delete is idempotent', '/api/mindmap/m1', { user, method: 'DELETE' }, 200, (d) => d.ok === true)
await check('deleted mindmap read says no cloud copy yet', '/api/mindmap/m1', { user }, 404, (d) => d.code === 'MINDMAP_NOT_FOUND')
await check('region artifact registers with version and untrusted flag', '/api/region/artifact', { user, method: 'POST', body: { kind: 'note', title: '自治区带回的推导', payload: { text: '一段来自沙箱的内容' } } }, 200, (d) => d.ok === true && d.untrusted === true && d.artifact.source === 'region' && d.artifact.version === 1)
await check('repeated region artifact bumps version instead of duplicating', '/api/region/artifact', { user, method: 'POST', body: { id: 'region_fixed_1', kind: 'doc', title: '第一版' } }, 200, (d) => d.artifact.version === 1)
await check('repeated region artifact bumps version', '/api/region/artifact', { user, method: 'POST', body: { id: 'region_fixed_1', kind: 'doc', title: '第二版' } }, 200, (d) => d.artifact.version === 2)
await check('delegation plan rejects empty goal', '/api/supervisor/plan', { user, method: 'POST', body: { goal: '  ' } }, 400, (d) => d.code === 'NO_GOAL')
await check('delegation plan returns spec with acceptance or degrades honestly', '/api/supervisor/plan', { user, method: 'POST', body: { goal: '把中心极限定理做成一节可交互的课，并给出适用条件的反例', budget: 'deep' } }, 200, (d) => d.degraded === true || (Array.isArray(d.tasks) && Array.isArray(d.layers)))
await check('delegation dispatch rejects spec without acceptance', '/api/supervisor/dispatch', { user, method: 'POST', body: { tasks: [{ id: 't1', goal: '随便看看' }] } }, 400, (d) => d.code === 'NO_ACCEPTANCE')
await check('delegation dispatch rejects cyclic dependencies', '/api/supervisor/dispatch', { user, method: 'POST', body: { budget: 'deep', tasks: [{ id: 'x', goal: '查 A', acceptance: ['A 的结论'], dependsOn: ['y'] }, { id: 'y', goal: '查 B', acceptance: ['B 的结论'], dependsOn: ['x'] }] } }, 400, (d) => d.code === 'DELEGATION_CYCLE')
// 网关闸门：派单必须带回落档位与负载回执，扇出超限是降档而不是报错。
await check('delegation dispatch reports gateway decision', '/api/supervisor/dispatch', { user, method: 'POST', body: { budget: 'deep', tasks: [{ id: 'gw1', goal: '查一下中心极限定理的反例', acceptance: ['给出一个不成立的例子'] }] } }, 200, (d) => d.gateway && typeof d.gateway.throttled === 'boolean' && ['deep', 'standard', 'fast'].includes(d.gateway.tier) && Array.isArray(d.results))
await check('gateway records dispatch and can downgrade later', '/api/supervisor/dispatch', { user, method: 'POST', body: { budget: 'max', tasks: Array.from({ length: 8 }, (_, index) => ({ id: `gwm${index}`, goal: `并行子任务 ${index}`, acceptance: ['交付物与验收标准'] })) } }, 200, (d) => d.gateway && Array.isArray(d.gateway.reasons) && typeof d.gateway.load?.userFanoutPerMinute === 'number')
await check('learner state projection', '/api/learner-state', { user }, 200, (d) => d.state?.version === 1 && d.state.counts.concepts >= 2 && d.state.concepts.some((c) => c.id === 'concept_other') && typeof d.prompt === 'string')
await check('director decide', '/api/director/decide', { user, method: 'POST', body: { signals: { confusion: true, frustration: false }, twin: {} } }, 200, (d) => typeof d.stance?.stance === 'string' && Array.isArray(d.moves) && Boolean(d.decision) && typeof d.prompt === 'string')
await check('director decide falls back to signals', '/api/director/decide', { user, method: 'POST', body: { text: '我不懂，也不想学了' } }, 200, (d) => d.signals?.confusion === true && typeof d.stance?.stance === 'string')
await check('director decide ignores non object signals', '/api/director/decide', { user, method: 'POST', body: { signals: 'nope' } }, 200, (d) => d.signals && typeof d.signals === 'object')
await check('region environment descriptor', '/region/.well-known/openmausbot/environment', { user }, 200, (d) => d.product === 'coisle-region' && d.mode === 'embedded' && d.capabilities.harnessEngines === false)
await check('region brand is private', '/region/api/brand', { user }, 200, (d) => d.name === '共屿自治区' && d.privateDeployment === true && !d.docs)
// 自治区崩溃排查：先能分清「函数活着但产物没部署」和「整条链路挂了」。
await check('region health reports bridge and version', '/region/api/health', { user }, 200, (d) => d.ok === true && d.bridge === 'coisle.region.v1' && d.manifest === '/region/region-manifest.json' && typeof d.version === 'string' && d.capabilities.harnessEngines === false)
// 上游 src/lib/session.ts:76 只认 kind:"session"：给 signedIn 会被判成 loopback，界面卡在"正在连接你的机器人…"
await check('region session follows coisle login', '/region/api/auth/session', { user }, 200, (d) => d.kind === 'session' && Boolean(d.id) && Array.isArray(d.scopes) && d.scopes.includes('client') && typeof d.expiresAt === 'number')
await check('region config is its own store', '/region/api/config', { user, method: 'PUT', body: { provider: 'openai', baseUrl: 'https://api.example.com/v1', model: 'own-model', apiKey: 'reg-key-1' } }, 200, (d) => d.provider === 'openai' && d.model === 'own-model' && d.hasKey === true && !d.apiKey)
await check('region config never leaks the key', '/region/api/config', { user }, 200, (d) => d.hasKey === true && d.apiKey === null && JSON.stringify(d).includes('reg-key-1') === false)
await check('region config does not touch coisle config', '/api/config', { user }, 200, (d) => Array.isArray(d.profiles) && d.profiles.every((p) => p.model !== 'own-model'))
await check('region bots persist in region docs', '/region/api/bots', { user, method: 'POST', body: { name: '自治区测试机器人' } }, 200, (d) => d.bot?.id && d.bot.name === '自治区测试机器人')
await check('region bots list', '/region/api/bots', { user }, 200, (d) => Array.isArray(d.bots) && d.bots.some((b) => b.name === '自治区测试机器人'))
await check('region bot engine start is honestly unavailable', `/region/api/bots/${encodeURIComponent((await check('region bot id probe', '/region/api/bots', { user }, 200, () => true)).bots[0].id)}/start`, { user, method: 'POST' }, 200, (d) => d.unavailable === true && /沙箱/.test(d.reason))
await check('region groups persist', '/region/api/groups', { user, method: 'POST', body: { title: '自治区团队', members: ['a'] } }, 200, (d) => d.group?.id && d.group.members.length === 1)
await checkStream('region events returns a reconnectable event-stream', '/region/api/events?since=cursor:3', { user }, 200, (text) => {
  if (!text.startsWith('retry: ')) return false
  // 一帧是 "id: id-N" + "data: {...}" 两行，中间以空行分隔：不能按块首判断
  const chunks = text.split('\n\n').map((block) => block.split('\n').find((line) => line.startsWith('data: '))).filter(Boolean)
  if (chunks.length < 2) return false
  const first = JSON.parse(chunks[0].slice(6))
  const second = JSON.parse(chunks[1].slice(6))
  if (first.kind !== 'hello' || typeof first.resumed !== 'boolean' || typeof first.cursor !== 'string') return false
  // 带 since 的重连不能再触发快照
  if (first.resumed !== true) return false
  // 活性只认 ping（EventSource 会隐藏 SSE 注释心跳）
  if (second.kind !== 'ping') return false
  // 游标同源即可，不要求严格递增：id 就是文档里的消息 seq，无增量时 hello 与 ping 同序号是正确的
  return /^id-?\d+$/.test(second.cursor || '') && /id: id-\d+\ndata: /.test(text)
})

/*
 * 机器人聊天链路：这三步以前全是断的——bot 行没有 threadId（点不进会话）、
 * 发消息回的是自创的 {messages:[{author}]}（界面收下却什么都不显示）、
 * 事件流一帧消息都不投（回复永远不到）。逐环上锁。
 */
// 分段课程：assemble 不需要模型，必须是确定性的——这是"不把整节课塞进一次请求"的落点
await check('staged lesson assembles blocks without a model call', '/api/teach/step', { user, method: 'POST', body: { phase: 'assemble', concept: '中心极限定理', question: '为什么样本均值会服从正态', outline: { title: '中心极限定理', oneLine: '样本均值会挤向中间' }, blocks: [{ type: 'prose', variant: 'intuition', title: '直觉', md: '先说一句话' }, { type: 'quiz', title: '小狗题', items: [{ question: '哪句对？', options: [{ text: '对', correct: true, feedback: '对' }, { text: '错', correct: false, feedback: '错' }] }] }] } }, 200, (d) => d.ok === true && d.phase === 'assemble' && d.lesson && Array.isArray(d.ui?.blocks) && d.ui.blocks.length >= 2 && d.meta?.staged === true)
// 专家阶段：没有模型时也必须是 200 + 空块，而不是 500/502——"一个专家没交付"不能拖垮整节课
await check('specialists phase degrades to empty blocks without a model', '/api/teach/step', { user, method: 'POST', body: { phase: 'specialists', concept: '中心极限定理', ids: ['svg', 'quiz'] } }, 200, (d) => d.ok === true && Array.isArray(d.blocks) && d.blocks.length === 0 && d.ran === 2)
await check('staged lesson rejects an unknown phase instead of guessing', '/api/teach/step', { user, method: 'POST', body: { phase: 'nope' } }, 400, (d) => d.code === 'BAD_PHASE')
// 全局 agent 调用自治区：必须与界面走同一条实现，且错误可见而不是静默
// 点名要用此时已存在的机器人：'接线链路机器人' 在下面的聊天链路自检里才建出来，
// 在这里点名会静默回落到列表第一个，测的就不是"按名字路由"了。
await check('global agent can ask a region bot by name', '/api/region/ask', { user, method: 'POST', body: { bot: '自治区测试机器人', text: '用一句话说清本轮要验收什么' } }, 200, (d) => d.ok === true && typeof d.answer === 'string' && d.answer.length > 0 && d.bot === '自治区测试机器人' && String(d.threadId || '').startsWith('thread_') && typeof d.at === 'number')
await check('agent ask rejects empty task instead of inventing one', '/api/region/ask', { user, method: 'POST', body: { text: '   ' } }, 400, (d) => d.code === 'NO_MESSAGE')
await check('agent ask says so when the region has no bot', '/api/region/ask', { user: { id: 'no-region-bots', name: '空账号' }, method: 'POST', body: { text: '做点什么' } }, 404, (d) => d.code === 'NO_REGION_BOT')
// 链路自检先把模型收回站点档：上面那步把 region 自带 API 指到了占位域名，
// 那个域名根本连不通，留着它就只能测到"网络失败"而不是契约本身。
// 技能库按 SkillsLibrarySkillWire 给全字段；少键不会报错，只会让面板安静地空白
await check('region skills-library returns wire rows', '/region/api/skills-library', { user }, 200, (d) => Array.isArray(d.skills) && d.skills.every((row) => typeof row.name === 'string' && Array.isArray(row.tags) && Array.isArray(row.assignedBots) && 'everyBot' in row && 'version' in row))
// 引擎清单必须是真载荷：表里的项以前套了一层 json()，被外层再包一次后前端只拿到 {}，
// bot 的 modelSelection.instanceId 因此无处可查。
await check('region instances lists the coisle engine row', '/region/api/instances', { user }, 200, (d) => Array.isArray(d.instances) && d.instances.some((row) => row.instanceId === 'coisle' && row.snapshot?.state === 'available'))
await check('region chat chain runs on the site model', '/region/api/config', { user, method: 'PUT', body: { provider: 'coisle' } }, 200, (d) => d.provider === 'coisle')
const chatBot = await check('region bot row carries an openable thread', '/region/api/bots', { user, method: 'POST', body: { name: '接线链路机器人', role: '验证链路' } }, 200, (d) => d.bot?.id && typeof d.bot.threadId === 'string' && d.bot.threadId.startsWith('thread_') && Array.isArray(d.bot.messages) && typeof d.bot.title === 'string' && 'avatarUrl' in d.bot)
const chatBotId = String(chatBot?.bot?.id || '')
const chatThreadId = String(chatBot?.bot?.threadId || '')
const sentReply = await check('region send answers in the wire shape', `/region/api/bots/${encodeURIComponent(chatBotId)}/messages`, { user, method: 'POST', body: { text: '链路自检：请回一句', sendId: 'harness-send-1' } }, 200, (d) => d.message?.id && d.message.role === 'bot' && d.message.kind === 'text' && typeof d.message.at === 'number' && d.threadId === chatThreadId)
const replyId = String(sentReply?.message?.id || '')
const replySeq = Number(sentReply?.message?.seq) || 0
await check('region thread page reads back in order', `/region/api/threads/${encodeURIComponent(chatThreadId)}/messages?limit=50`, { user }, 200, (d) => Array.isArray(d.messages) && d.messages.length === 2 && d.messages[0].role === 'user' && d.messages[1].id === replyId && d.hasMore === false && d.activeLeafId === replyId)
await check('region snapshot tail includes the new messages', '/region/api/bots?messages=20&tail=20', { user }, 200, (d) => {
  const row = (d.bots || []).find((item) => item.id === chatBotId)
  return Boolean(row) && row.messages.length === 2 && row.hasMore === false
})
await checkStream('region events replays the reply frame past the cursor', '/region/api/events?since=id-0', { user }, 200, (text) => {
  const chunks = text.split('\n\n').map((block) => block.split('\n').find((line) => line.startsWith('data: '))).filter(Boolean)
  const frames = chunks.map((line) => JSON.parse(line.slice(6)))
  // 同一条回复也已在 POST 回执里给过：上游 store.tsx:1199 按 message.id 去重，补投不会重复显示
  const hit = frames.find((frame) => frame.kind === 'message' && frame.message?.id === replyId)
  return Boolean(hit) && hit.threadId === chatThreadId && (replySeq ? text.includes(`id: id-${replySeq}`) : true)
})
await checkStream('region liveness stream opens with a hello frame', '/region/api/places/cloud/events?bot=b1&since=id-0', { user }, 200, (text) => {
  if (!text.startsWith('retry: ')) return false
  const chunks = text.split('\n\n').filter((block) => block.includes('data: '))
  if (chunks.length < 1) return false
  const frame = JSON.parse(chunks[0].slice(chunks[0].indexOf('data: ') + 6))
  return frame.kind === 'hello' && frame.resumed === false && /id: id-1/.test(chunks[0])
})
await check('region liveness stream refuses anonymous callers', '/region/api/places/cloud/events?bot=b1', { user: null }, 401, (d) => d.code === 'login_required')
await check('region unimplemented endpoint is explicit', '/region/api/whatever', { user }, 200, (d) => d.unavailable === true && d.ok === false)
await check('region requires login', '/region/api/bots', { user: null }, 401, (d) => d.code === 'login_required')
await check('game job create', '/api/game/jobs', { user, method: 'POST', body: { topic: '中心极限定理', kind: 'game', tier: 'standard' } }, 200, (d) => d.job?.id && d.job.tier === 'standard' && d.job.status === 'queued' && Array.isArray(d.job.stepsDone) && d.job.progress === 0)
await check('game job create rejects empty topic', '/api/game/jobs', { user, method: 'POST', body: { topic: '' } }, 400, (d) => d.code === 'NO_TOPIC')
await check('game job create rejects unknown tier by defaulting', '/api/game/jobs', { user, method: 'POST', body: { topic: '导数', tier: 'nonsense' } }, 200, (d) => d.job.tier === 'standard')
const gameJobList = await check('game jobs listed newest first', '/api/game/jobs', { user }, 200, (d) => Array.isArray(d.jobs) && d.jobs.length >= 2 && d.jobs[0].topic)
const gameJobId = (gameJobList?.jobs || []).find((item) => item.tier === 'standard')?.id || ''
await check('game job read returns next step', `/api/game/jobs/${encodeURIComponent(gameJobId)}`, { user }, 200, (d) => d.job?.id === gameJobId && d.next === 'spec')
await check('game job missing id is 404', '/api/game/jobs/gj_does_not_exist', { user }, 404, (d) => d.code === 'JOB_NOT_FOUND')
await check('game job advance runs one step', `/api/game/jobs/${encodeURIComponent(gameJobId)}/advance`, { user, method: 'POST' }, 200, (d) => d.job?.id === gameJobId && (d.job.status === 'running' || d.job.status === 'done' || d.job.status === 'failed') && d.job.attempts === 1)
await check('game job list keeps the advanced job', '/api/game/jobs', { user }, 200, (d) => d.jobs.some((item) => item.id === gameJobId && item.attempts >= 1))
await check('experiences', '/api/experiences', { user }, 200, (d) => d.cards.length === 2)
await check('experience create', '/api/experiences', { user, method: 'POST', body: { title: '测试经验', solution: '先验证再发布' } }, 200, (d) => d.status === 'candidate')
await check('skills create', '/api/skills', { user, method: 'POST', body: { name: '测试技能', instructions: '做一件事', source: 'github', repo: 'owner/repo', url: 'https://github.com/owner/repo', kind: 'github-skill' } }, 200, (d) => d.id && d.source === 'github' && d.repo === 'owner/repo')
await check('skills list', '/api/skills', { user }, 200, (d) => d.skills.length === 1)
await check('plugins', '/api/plugins', { user }, 200, (d) => Array.isArray(d.plugins))
await check('conversations empty', '/api/conversations', { user }, 200, (d) => d.conversations.length === 0)
await check('save conversation', '/api/conversations/c1', { user, method: 'PUT', body: { title: '会话', messages: [{ role: 'user', content: 'hi' }] } }, 200, (d) => d.id === 'c1')
await check('memory add', '/api/memory', { user, method: 'POST', body: { text: '一条记忆' } }, 200, (d) => d.id)
const fakeSecret = ['sk', 'abcdefghijklmnopqrstuvwxyz'].join('-')
await check('memory rejects secret', '/api/memory', { user, method: 'POST', body: { text: fakeSecret } }, 400, (d) => d.code === 'MEMORY_REJECTED')
await check('runs add', '/api/runs', { user, method: 'POST', body: { question: '为什么' } }, 200, (d) => d.id)
await check('chat no profile', '/api/chat', { user: { id: 'u3', name: 'New' }, method: 'POST', body: {} }, 400, (d) => d.code === 'NO_PROFILE')
await check('agent no profile', '/api/agent', { user: { id: 'u3', name: 'New' }, method: 'POST', body: { message: 'hi' } }, 400, (d) => d.code === 'NO_PROFILE')

// chat with site default but unreachable upstream must return an error event, not crash
envMap.COISLE_DEFAULT_API_KEY = 'sk-site'
envMap.COISLE_DEFAULT_MODEL = 'gpt-4o-mini'
envMap.COISLE_DEFAULT_BASE_URL = 'http://127.0.0.1:9/v1'
await check('config sees site profile', '/api/config', { user: { id: 'u2' } }, 200, (d) => d.profiles.some((p) => p.id === 'site-default'))
await check('agent empty message', '/api/agent', { user: { id: 'u2' }, method: 'POST', body: { message: '  ' } }, 400, (d) => d.code === 'NO_MESSAGE')

const adminLogin = await check('admin bootstrap', '/api/admin/auth/login', {
  user, method: 'POST', body: { password: 'site-admin-test' },
}, 200, (d) => Boolean(d.token) && d.bootstrap === true && d.owners.some((owner) => owner.id === 'u1'))
const adminHeaders = { 'x-coisle-admin-token': adminLogin?.token || '' }
await check('non-owner admin identity stays hidden', '/api/admin/identity', { user: { id: 'u2' } }, 200, (d) => d.isAdmin === false && d.isOwner === false)
await check('non-owner admin login is blocked', '/api/admin/auth/login', { user: { id: 'u2' }, method: 'POST', body: { password: 'site-admin-test' } }, 403, (d) => d.code === 'ADMIN_NOT_OWNER')
await check('unauthorized admin site is hidden', '/api/admin/site', { user: { id: 'u2' } }, 404, (d) => d.code === 'not_found')
// 自治区封禁：必须服务端真的拒绝（静态产物谁都能直接打开，只藏导航等于没关）
await check('admin region gate reads current state', '/api/admin/region', { user, headers: adminHeaders }, 200, (d) => typeof d.regionEnabled === 'boolean')
await check('owner can ban the region', '/api/admin/region', { user, method: 'PUT', body: { regionEnabled: false }, headers: adminHeaders }, 200, (d) => d.regionEnabled === false)
await check('banned region refuses every api call', '/region/api/bots', { user }, 410, (d) => d.code === 'REGION_DISABLED')
await check('banned region exposes the flag to the client', '/api/health', {}, 200, (d) => d.regionEnabled === false)
await check('owner can reopen the region', '/api/admin/region', { user, method: 'PUT', body: { regionEnabled: true }, headers: adminHeaders }, 200, (d) => d.regionEnabled === true)
await check('reopened region answers again', '/region/api/bots', { user }, 200, (d) => Array.isArray(d.bots))
await check('site policy defaults', '/api/admin/site/policy', { user, headers: adminHeaders }, 200, (d) => d.policy?.enabled === true && d.policy?.limits?.dailyRequests > 0)
await check('site policy pause', '/api/admin/site/policy', { user, method: 'PUT', body: { enabled: false }, headers: adminHeaders }, 200, (d) => d.policy?.enabled === false)
await check('site chat blocked when paused', '/api/chat', { user: { id: 'u2' }, method: 'POST', body: {} }, 403, (d) => d.code === 'site_api_disabled')
await check('site policy resume', '/api/admin/site/policy', {
  user,
  method: 'PUT',
  headers: adminHeaders,
  body: { enabled: true, ownerBypass: true, limits: { dailyRequests: 1, dailyTokens: 0, monthlyTokens: 0 } },
}, 200, (d) => d.policy?.enabled === true && d.policy?.limits?.dailyRequests === 1)

const firstSiteChat = await chatRaw({ id: 'u2' })
results.push({
  name: 'site chat first request',
  status: firstSiteChat.status,
  expected: 200,
  ok: firstSiteChat.status === 200 && firstSiteChat.text.includes('"type":"error"'),
  data: firstSiteChat.status === 200 ? undefined : firstSiteChat.text.slice(0, 300),
})
await check('site chat quota exceeded', '/api/chat', { user: { id: 'u2' }, method: 'POST', body: {} }, 429, (d) => d.code === 'quota_exceeded' && Boolean(d.resetAt))
const ownerChat = await chatRaw(user, { profileId: 'site-default' })
results.push({
  name: 'site owner bypass',
  status: ownerChat.status,
  expected: 200,
  ok: ownerChat.status === 200 && ownerChat.text.includes('"type":"error"'),
  data: ownerChat.status === 200 ? undefined : ownerChat.text.slice(0, 300),
})
await check('admin site usage', '/api/admin/site', { user, headers: adminHeaders }, 200, (d) => d.usage?.daily?.requests >= 2 && d.usage?.top?.length >= 1)
await check('admin logs visible', '/api/admin/logs', { user, headers: adminHeaders }, 200, (d) => d.events.some((event) => event.kind === 'admin_bootstrap' && event.actorId === 'u1'))
await check('cache clear is authorized', '/api/admin/cache/clear', { user, method: 'POST', headers: adminHeaders, body: {} }, 200, (d) => d.ok === true && d.cleared.includes('site_profile_cache'))
await check('admin warns a member with a note', '/api/admin/users/u2/restriction', { user, method: 'PUT', headers: adminHeaders, body: { status: 'warned', note: '连续触发公共 API 限额' } }, 200, (d) => d.restriction?.status === 'warned' && d.restriction?.note.includes('限额'))
await check('admin restrictions list shows warning and note', '/api/admin/restrictions', { user, headers: adminHeaders }, 200, (d) => d.restrictions.some((item) => item.ownerId === 'u2' && item.status === 'warned' && item.note.includes('限额')))
await check('admin can lift a restriction', '/api/admin/users/u2/restriction', { user, method: 'PUT', headers: adminHeaders, body: { status: 'active', dailyRequests: 0, note: '' } }, 200, (d) => d.restriction?.status === 'active')
await check('admin restrictions list clears lifted member', '/api/admin/restrictions', { user, headers: adminHeaders }, 200, (d) => !d.restrictions.some((item) => item.ownerId === 'u2'))
await check('admin diagnose samples logs and returns explicit conclusion', '/api/admin/diagnose', { user, method: 'POST', headers: adminHeaders, body: {} }, 200, (d) => Array.isArray(d.findings) && d.findings.length > 0 && typeof d.headline === 'string' && d.sampled?.logs >= 1 && (typeof d.ai === 'string' || typeof d.aiError === 'string'))


await check('plan seeded', '/api/plan', { user }, 200, (d) => Array.isArray(d.courses) && Array.isArray(d.assignments) && d.today?.date)
await check('plan save', '/api/plan', {
  user,
  method: 'PUT',
  body: {
    plan: {
      courses: [{ name: '高数', weekday: 1, start: '08:00', end: '09:40', location: 'A101' }],
      assignments: [{ title: '实验报告', course: '高数', due: '2026-12-01' }],
    },
  },
}, 200, (d) => d.courses[0]?.name === '高数' && d.assignments[0]?.status === 'todo')
await check('plan import', '/api/plan/import', {
  user,
  method: 'POST',
  body: { items: [{ kind: 'todo', text: '复习线代', sourceUrl: 'https://example.com/linear-algebra' }, { kind: 'assignment', title: '读书笔记', course: '高数', due: '2026-12-03' }] },
}, 200, (d) => d.imported?.todos === 1 && d.todos.some((t) => t.text === '复习线代' && t.sourceUrl === 'https://example.com/linear-algebra'))
await check('signals contract', '/api/signals', { user }, 200, (d) => d && Array.isArray(d.signals) && Array.isArray(d.path?.steps) && d.path?.summary && typeof d.path.summary.due === 'number')
const failedTeamSignals = computeSignals({ notes: [], cards: [], plan: { courses: [], assignments: [], todos: [], checkins: [] }, conversations: [], runs: [], chats: [{ teamId: 'failed-team', messages: [{ role: 'system', content: '成员调用失败', at: new Date().toISOString() }] }], memory: [] }, new Date())
results.push({ name: 'signals detect failed team replies from full chat records', status: 200, expected: 200, ok: failedTeamSignals.signals.some((signal) => signal.id === 'team-stalled' && signal.action.payload.teamId === 'failed-team') })
await check('canvas seeded', '/api/canvas', { user }, 200, (d) => Array.isArray(d.nodes) && d.nodes.length === 0)
await check('canvas save', '/api/canvas', {
  user,
  method: 'PUT',
  body: {
    canvas: {
      nodes: [
        { id: 'n1', kind: 'note', title: '线代笔记', x: 12.6, y: -8, path: '数学/线代.md' },
        { id: 'n2', kind: 'card', title: '秩的定义', x: 300, y: 40, cardId: 'c1' },
      ],
      edges: [{ id: 'e1', from: 'n1', to: 'n2' }, { id: 'e2', from: 'n1', to: 'missing' }],
      view: { x: 10, y: 20, zoom: 1.2 },
    },
  },
}, 200, (d) => d.nodes.length === 2 && d.nodes[0].x === 13 && d.edges.length === 1 && d.edges[0].from === 'n1' && d.view.zoom === 1.2)
await check('canvas persists', '/api/canvas', { user }, 200, (d) => d.nodes.length === 2 && d.edges.length === 1 && d.nodes[1].kind === 'card')
await check('workflows seeded', '/api/workflows', { user }, 200, (d) => Array.isArray(d.workflows) && d.workflows.length >= 3)
await check('workflow save', '/api/workflows', {
  user,
  method: 'PUT',
  body: {
    workflows: [{
      name: '自定义精读',
      desc: '测试用',
      steps: [{ kind: 'read', title: '通读', prompt: '先通读全文' }, { kind: 'note', title: '记笔记', prompt: '写出三条要点' }],
    }],
  },
}, 200, (d) => d.workflows.length === 1 && d.workflows[0].steps.length === 2 && d.workflows[0].steps[0].kind === 'read')
await check('workflow persists', '/api/workflows', { user }, 200, (d) => d.workflows.length === 1 && d.workflows[0].name === '自定义精读')
await check('mcp empty', '/api/mcp', { user }, 200, (d) => Array.isArray(d.servers) && d.servers.length === 0)
const mcpImport = await check('mcp import claude config', '/api/mcp/import', {
  user,
  method: 'POST',
  body: {
    config: {
      mcpServers: {
        fs: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/notes'], env: { TOKEN: 'secret-value' } },
        remote: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer abc' } },
      },
    },
  },
}, 200, (d) => d.imported === 2 && d.servers.length === 2 && d.servers.every((s) => s.env === undefined && s.headers === undefined))
const mcpId = mcpImport?.servers?.find((s) => s.name === 'fs')?.id
await check('mcp secrets masked', '/api/mcp', { user }, 200, (d) => d.servers.find((s) => s.name === 'fs')?.envKeys?.includes('TOKEN') && d.servers.find((s) => s.name === 'fs')?.hasSecrets === true)
await check('mcp toggle', `/api/mcp/${encodeURIComponent(mcpId || '')}`, { user, method: 'PATCH', body: { enabled: false } }, 200, (d) => d.enabled === false)
await check('mcp duplicate skipped', '/api/mcp/import', { user, method: 'POST', body: { config: { mcpServers: { fs: { command: 'npx' } } } } }, 400, (d) => String(d.error || d.message || '').includes('已存在'))
await check('mcp delete', `/api/mcp/${encodeURIComponent(mcpId || '')}`, { user, method: 'DELETE' }, 200, (d) => d.deleted === true)
const other = { id: 'u2', name: 'Other' }
const communityPost = await check('community publish', '/api/community/publish', {
  user,
  method: 'POST',
  body: { card: { title: '社区跨用户测试', domain: '测试', solution: '换个人也能看到就算通过' }, authorName: '测试作者' },
}, 200, (d) => d.created === true && Boolean(d.post?.id) && Boolean(d.post?.authorMark) && d.post.authorId === undefined)
const communityPostId = communityPost?.post?.id || ''
await check('community visible to other user', '/api/community?sort=new', { user: other }, 200, (d) => d.posts.some((p) => p.id === communityPostId && p.mine === false && p.author === '测试作者'))
await check('community self vote blocked', `/api/community/${encodeURIComponent(communityPostId)}/vote`, { user, method: 'POST', body: { helpful: true } }, 400)
await check('community vote by other', `/api/community/${encodeURIComponent(communityPostId)}/vote`, { user: other, method: 'POST', body: { helpful: true } }, 200, (d) => d.helpful === 1 && d.myVote === 1)
await check('community import by other', `/api/community/${encodeURIComponent(communityPostId)}/import`, { user: other, method: 'POST' }, 200, (d) => d.added === 1 && d.cards.some((c) => c.title === '社区跨用户测试'))
await check('community stats', '/api/community', { user: other }, 200, (d) => d.stats.posts >= 1 && d.stats.helpful >= 1 && d.stats.imports >= 1)
await check('community delete forbidden', `/api/community/${encodeURIComponent(communityPostId)}`, { user: other, method: 'DELETE' }, 403)
await check('community delete by author', `/api/community/${encodeURIComponent(communityPostId)}`, { user, method: 'DELETE' }, 200, (d) => d.deleted === true)
await check('community empty after delete', '/api/community', { user: other }, 200, (d) => d.posts.every((p) => p.id !== communityPostId))
const teamsForChat = await check('teams for chat', '/api/teams', { user }, 200, (d) => d.teams.length > 0)
const chatTeamId = teamsForChat?.teams?.[0]?.id || ''
await check('team chat empty', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user }, 200, (d) => Array.isArray(d.chat?.messages) && d.chat.messages.length === 0)
await check('team chat empty message rejected', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user, method: 'POST', body: { message: '' } }, 400, (d) => d.code === 'NO_MESSAGE')
const sandboxMemberId = teamsForChat?.teams?.[0]?.members?.[0]?.id || ''
const teamApps = await check('team apps expose per-bot sandbox catalog', `/api/teams/${encodeURIComponent(chatTeamId)}/apps`, { user }, 200, (d) => d.team?.supervisor?.enabled !== false && Array.isArray(d.profiles) && Array.isArray(d.members) && d.members.length > 0 && Array.isArray(d.mcpServers) && Array.isArray(d.skills))
results.push({ name: 'team apps keep bot scope fields', status: 200, expected: 200, ok: Boolean(teamApps?.members?.every((member) => Array.isArray(member.skillIds) && Array.isArray(member.pluginIds) && Array.isArray(member.mcpServerIds) && typeof member.browser === 'boolean')) })
await check('team browser rejects empty search', `/api/teams/${encodeURIComponent(chatTeamId)}/browser`, { user, method: 'POST', body: { action: 'search', memberId: sandboxMemberId } }, 400, (d) => d.code === 'NO_QUERY')
await check('team browser rejects unknown action', `/api/teams/${encodeURIComponent(chatTeamId)}/browser`, { user, method: 'POST', body: { action: 'nope', memberId: sandboxMemberId } }, 400, (d) => d.code === 'BAD_BROWSER_ACTION')
const savedBrowserSource = await check('team browser saves a source for one bot', `/api/teams/${encodeURIComponent(chatTeamId)}/browser`, { user, method: 'POST', body: { action: 'save', memberId: sandboxMemberId, url: 'https://example.org/browser-source', title: '浏览器来源', text: '这是一段可核对的正文。' } }, 200, (d) => d.source?.id && d.source?.memberId === sandboxMemberId && d.source?.url === 'https://example.org/browser-source')
await check('saved browser source is team-searchable', `/api/teams/${encodeURIComponent(chatTeamId)}/sources`, { user }, 200, (d) => d.sources.some((source) => source.id === savedBrowserSource?.source?.id && source.memberId === sandboxMemberId))
await check('supervisor thread is scoped independently', `/api/teams/${encodeURIComponent(chatTeamId)}/chat?memberId=${encodeURIComponent(SUPERVISOR_ID)}`, { user }, 200, (d) => d.chat?.scope === 'member' && d.chat?.memberId === SUPERVISOR_ID)

await writeDoc(db, user.id, 'teams', { teams: teamsForChat.teams, chats: [{ teamId: chatTeamId, messages: [{ id: 'failed-message', role: 'system', content: '成员调用失败', at: new Date().toISOString() }] }] })
await check('focus session records and lists', '/api/focus/session', { user, method: 'POST', body: { id: 'focus_test_1', task: '读论文', minutes: 25, completed: true } }, 200, (d) => d.session?.id === 'focus_test_1' && d.session.completed === true)
await check('focus sessions are scoped to the user', '/api/focus/session', { user }, 200, (d) => Array.isArray(d.sessions) && d.sessions.some((session) => session.id === 'focus_test_1'))
await check('signals expose failed team chat', '/api/signals', { user }, 200, (d) => d.signals.some((signal) => signal.id === 'team-stalled' && signal.action.payload.teamId === chatTeamId))
await check('team chat clear', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user, method: 'DELETE' }, 200, (d) => d.chat.messages.length === 0)
const dmMemberId = teamsForChat?.teams?.[0]?.members?.[0]?.id || ''
await writeDoc(db, user.id, 'teams', {
  teams: teamsForChat.teams,
  chats: [
    { teamId: chatTeamId, scope: 'group', messages: [{ id: 'group-1', role: 'member', content: '群聊消息' }] },
    { teamId: chatTeamId, scope: 'member', memberId: dmMemberId, messages: [{ id: 'dm-1', role: 'member', memberId: dmMemberId, content: '私聊消息' }] },
    { teamId: chatTeamId, scope: 'member', memberId: 'another-member', messages: [{ id: 'dm-2', role: 'member', memberId: 'another-member', content: '别人的私聊' }] },
  ],
})
await check('team group chat stays isolated from member DMs', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user }, 200, (d) => d.chat.messages.length === 1 && d.chat.messages[0].id === 'group-1')
await check('team member DM reads only its own thread', `/api/teams/${encodeURIComponent(chatTeamId)}/chat?memberId=${encodeURIComponent(dmMemberId)}`, { user }, 200, (d) => d.chat.scope === 'member' && d.chat.memberId === dmMemberId && d.chat.messages.length === 1 && d.chat.messages[0].id === 'dm-1')
await check('team other member DM is separate', `/api/teams/${encodeURIComponent(chatTeamId)}/chat?memberId=another-member`, { user }, 200, (d) => d.chat.memberId === 'another-member' && d.chat.messages[0].id === 'dm-2')
await check('team summary exposes scoped chats', '/api/teams', { user }, 200, (d) => {
  const scoped = d.chats.filter((c) => c.teamId === chatTeamId)
  return scoped.some((c) => c.scope === 'group' && !c.memberId)
    && scoped.some((c) => c.scope === 'member' && c.memberId === dmMemberId)
    && scoped.some((c) => c.scope === 'member' && c.memberId === 'another-member')
})
await check('team clear one DM keeps group and other DMs', `/api/teams/${encodeURIComponent(chatTeamId)}/chat?memberId=${encodeURIComponent(dmMemberId)}`, { user, method: 'DELETE' }, 200, (d) => d.chat.memberId === dmMemberId && d.chat.messages.length === 0)
await check('team group chat survives DM clear', `/api/teams/${encodeURIComponent(chatTeamId)}/chat`, { user }, 200, (d) => d.chat.messages.length === 1 && d.chat.messages[0].id === 'group-1')
await check('team other DM survives member clear', `/api/teams/${encodeURIComponent(chatTeamId)}/chat?memberId=another-member`, { user }, 200, (d) => d.chat.messages.length === 1 && d.chat.messages[0].id === 'dm-2')
const mentionSpeakers = pickSpeakers({ members: [{ name: '甲', role: 'a' }, { name: '乙', role: 'b' }, { name: '丙', role: 'c' }] }, '@乙 你怎么看')
results.push({ name: 'teamchat mention routing', status: 200, expected: 200, ok: mentionSpeakers.length === 1 && mentionSpeakers[0].name === '乙' })
const toolCall = parseToolCall('TOOL_CALL: search_knowledge | 罗尔定理')
const toolResult = executeTool(toolCall, { experiences: [{ title: '罗尔定理', solution: '闭连开导端等值' }] })
results.push({ name: 'teamchat tool retrieval', status: 200, expected: 200, ok: toolCall?.query === '罗尔定理' && toolResult.hits === 1 })
const sourceTool = executeTool(parseToolCall('TOOL_CALL: search_knowledge | 组块化'), { sources: [{ title: '工作记忆讲义', text: '组块化能提升工作记忆保持量', url: 'https://example.org/a' }] })
results.push({
  name: 'study method catalog is shared across app and functions',
  status: 200, expected: 200,
  ok: AppLearning.STUDY_METHOD_IDS.join('|') === STUDY_METHOD_IDS.join('|')
    && STUDY_METHOD_IDS.includes('retrieval-practice')
    && normalizeStudyMethods(['retrieval-practice', 'retrieval-practice', 'bad', 'spaced-practice', 'interleaving', 'self-explanation', 'feynman']).length === 4,
})
const methodPrompt = studyMethodPrompt({
  studyMethods: ['retrieval-practice', 'bad', 'spaced-practice'],
  customMethods: [{ name: '三遍复述', steps: ['复述', '对照', '迁移'] }],
})
const normalizedPrefs = normalizeConfig({ prefs: { studyMethods: ['spaced-practice', 'bad'], customMethods: [{ name: '我的法', steps: ['s1'], directive: '先问再做' }] } }).prefs
results.push({
  name: 'study methods normalize, persist and feed prompts',
  status: 200, expected: 200,
  ok: methodPrompt.includes('主动回忆') && methodPrompt.includes('间隔练习') && methodPrompt.includes('三遍复述') && !methodPrompt.includes('bad')
    && methodPrompt.length <= 1600
    && normalizedPrefs.studyMethods.join('|') === 'spaced-practice'
    && normalizedPrefs.customMethods[0].name === '我的法'
    && normalizeCustomMethods([{ steps: ['x'] }, { name: 'ok', directive: 'd' }]).length === 1,
})
const { createLessonAssistant } = await import('../app/src/lib/lesson-session.js')
let lessonPersona = studyMethodPrompt({ studyMethods: ['retrieval-practice'] })
const lessonSystems = []
const lessonAssistant = createLessonAssistant(async (body) => {
  lessonSystems.push(body.system)
  return { json: { points: [] } }
}, { profileId: 'p1', getPersona: () => lessonPersona })
await lessonAssistant.teach({ context: { concept: { id: 'c1', name: '组块化' } }, diagnosis: {}, mode: 'standard' })
lessonPersona = studyMethodPrompt({ studyMethods: ['spaced-practice'] })
await lessonAssistant.teach({ context: { concept: { id: 'c1', name: '组块化' } }, diagnosis: {}, mode: 'standard' })
results.push({
  name: 'lesson assistant re-reads the selected study methods every call',
  status: 200, expected: 200,
  ok: lessonSystems[0].includes('主动回忆') && lessonSystems[1].includes('间隔练习') && !lessonSystems[1].includes('主动回忆'),
})
const prescriptions = studyPrescription({ studyMethods: ['retrieval-practice', 'spaced-practice', 'error-analysis', 'feynman'], customMethods: [{ name: '三遍复述', steps: ['a', 'b'] }] })
results.push({
  name: 'every study method maps to an executable prescription',
  status: 200, expected: 200,
  ok: prescriptions.length === 4
    && prescriptions.slice(0, 3).every((row) => row.action?.view && row.title && row.hint)
    && prescriptions[3].name === '三遍复述' && prescriptions[3].action.payload.prompt.includes('三遍复述')
    && STUDY_METHODS.every((method) => studyPrescription({ studyMethods: [method.id] })[0]?.action?.view),
})
const methodStats = normalizeMethodStats({
  'retrieval-practice': { sessions: 2, correct: 3, total: 5, lastAt: '2026-11-25' },
  'custom_demo': { sessions: 1, correct: 9, total: 1 },
  'unknown-method': { sessions: 4, total: 4, correct: 4 },
})
const statsPrefs = normalizeConfig({ prefs: { methodStats } }).prefs
results.push({
  name: 'method stats clamp, filter and persist with config prefs',
  status: 200, expected: 200,
  ok: methodStats['retrieval-practice'].correct === 3
    && methodStats['custom_demo'].correct === 1
    && !methodStats['unknown-method']
    && statsPrefs.methodStats['retrieval-practice'].sessions === 2,
})
const topicCards = [
  { id: 'a1', tags: ['A'] }, { id: 'a2', tags: ['A'] },
  { id: 'b1', tags: ['B'] }, { id: 'b2', tags: ['B'] },
  { id: 'c1', tags: ['C'] },
]
const interleaved = interleaveCards(topicCards)
results.push({
  name: 'interleaving mixes review topics without dropping cards',
  status: 200, expected: 200,
  ok: interleaved.length === 5
    && new Set(interleaved.slice(0, 3).map((card) => card.tags[0])).size === 3
    && selectReviewCards(topicCards, 'A').length === 2
    && selectReviewCards(topicCards, 'A', { interleave: true }).length === 2,
})
const siteDefaultConfig = normalizeConfig({ profiles: [{ id: 'p1', name: 'P', type: 'openai', model: 'm', baseUrl: 'https://x' }], activeProfileId: 'site-default' })
results.push({
  name: 'site-default stays selected across config normalization',
  status: 200, expected: 200,
  ok: siteDefaultConfig.activeProfileId === 'site-default',
})
results.push({ name: 'teamchat tool retrieval covers team sources', status: 200, expected: 200, ok: sourceTool.hits === 1 && sourceTool.summary.includes('组块化') && sourceTool.summary.includes('资料') })
const i1 = matchIntent('新建笔记：梯度下降')
const i2 = matchIntent('搜索笔记：罗尔')
const i3 = matchIntent('记个待办：读论文')
const i4 = matchIntent('打开伴学计划')
results.push({
  name: 'assistant intent control',
  status: 200,
  expected: 200,
  ok: i1?.target === 'vault' && i1?.payload?.create === '梯度下降'
    && i2?.payload?.q === '罗尔' && i2?.payload?.search === true
    && i3?.target === 'plan' && i3?.payload?.text === '读论文'
    && i4?.target === 'plan',
})
results.push({ name: 'assistant intent no false positive', status: 200, expected: 200, ok: matchIntent('今天还剩什么？') === null })
const act = parseAction('ACTION: add_todo | 写周报\n已经放进待办。')
const actRun = runIntentKey(act?.key, act?.arg)
results.push({ name: 'assistant llm action protocol', status: 200, expected: 200, ok: act?.key === 'add_todo' && actRun?.payload?.text === '写周报' && actRun?.target === 'plan' })

// 主输入框引用：稳定 ID、名称别名、未知引用保留与对话上下文都必须有界且确定。
{
  const mentions = await import('../app/src/lib/mentions.js').catch(() => ({}))
  const runtime = await import('../functions/agent-runtime.mjs')
  const checkPure = (name, fn) => {
    try {
      const ok = Boolean(fn())
      results.push({ name, status: 200, expected: 200, ok, data: ok ? undefined : 'assertion failed' })
    } catch (error) {
      results.push({ name, status: 200, expected: 200, ok: false, data: String(error?.message || error) })
    }
  }
  checkPure('team skill ids are normalized and injected into prompts', () => {
    const team = normalizeTeam({
      name: '技能组',
      goal: '读懂论文',
      instructions: '保留分歧',
      skillIds: ['s1', 's2', ''],
      members: [{ name: '甲', role: '精读', instructions: '只读方法' }],
    })
    const skill = { id: 's1', name: '文献精读法', instructions: '先看研究问题，再看方法、证据与边界。', enabled: true }
    const disabled = { id: 's2', name: '禁用技能', instructions: '不应出现', enabled: false }
    const memberPrompt = buildMemberPrompt(team, team.members[0], '任务', [skill, disabled])
    const synthesis = buildSynthesisPrompt(team, '任务', [{ name: '甲', role: '精读', output: '结论' }], [skill, disabled])
    const chat = buildMemberChatPrompt(team, team.members[0], { history: [], message: '继续', memory: [], skills: [skill, disabled] })
    return team.skillIds.length === 2
      && memberPrompt.includes('文献精读法') && !memberPrompt.includes('禁用技能')
      && synthesis.includes('文献精读法')
      && chat.includes('文献精读法') && !chat.includes('禁用技能')
  })

  checkPure('per-bot sandbox keeps model, skill, plugin, mcp and browser scope', () => {
    const team = normalizeTeam({
      name: '沙箱组',
      goal: '独立配置',
      instructions: '保留分歧',
      leadAgentId: 'm1',
      members: [{ id: 'm1', name: '甲', role: '精读', instructions: '只读方法', profileId: 'p2', skillIds: ['s2'], pluginIds: ['pl1'], mcpServerIds: ['srv1'], browser: false }],
    })
    const member = team.members[0]
    const prompt = buildMemberChatPrompt(team, member, {
      history: [],
      message: '继续',
      memory: [],
      skills: [{ id: 's2', name: '私有技能', instructions: '只做这一步', enabled: true }],
      plugins: [{ id: 'pl1', name: '私有插件', instructions: '按这个流程', enabled: true }],
      browser: member.browser !== false,
    })
    return member.profileId === 'p2' && member.skillIds[0] === 's2' && member.pluginIds[0] === 'pl1'
      && member.mcpServerIds[0] === 'srv1' && member.browser === false
      && prompt.includes('私有技能') && prompt.includes('私有插件') && !prompt.includes('内置浏览器')
  })
  checkPure('supervisor defaults exist and parse only valid team/member ids', () => {
    const teams = [
      { id: 't1', name: '甲组', goal: 'A', members: [{ id: 'm1', name: '甲', role: 'a' }] },
      { id: 't2', name: '乙组', goal: 'B', members: [{ id: 'm2', name: '乙', role: 'b' }] },
    ]
    const team = { ...teams[0], supervisor: { enabled: true, name: '大总管', instructions: '' } }
    const supervisor = supervisorMember(team)
    const prompt = buildSupervisorPrompt({ team, teams, history: [], message: '安排两个团队' })
    const parsed = parseSupervisorPlan(JSON.stringify({
      reply: '好',
      reason: '分工',
      tasks: [
        { teamId: 't1', memberIds: ['m1', 'ghost'], task: '检索' },
        { teamId: 'ghost', memberIds: ['m2'], task: '不应存在' },
        { teamId: 't2', memberIds: [], task: '没有成员' },
      ],
    }), teams)
    const invalid = parseSupervisorPlan('不是 JSON', teams)
    const synthesis = buildSupervisorSynthesisPrompt({ supervisor, message: '安排', plan: parsed, results: [{ teamName: '甲组', memberNames: ['甲'], task: '检索', synthesis: '结果' }] })
    return supervisor?.id === SUPERVISOR_ID && supervisor?.name === '大总管'
      && prompt.includes('teamId=t1') && prompt.includes('5 个 tasks') === false && prompt.includes('最多 3 个 tasks')
      && parsed?.tasks.length === 1 && parsed.tasks[0].memberIds.length === 1 && parsed.tasks[0].task === '检索'
      && invalid === null && synthesis.includes('5 行回执')
  })
  checkPure('tool calls keep source links for team browser and citation', () => {
    const message = normalizeChatMessage({
      role: 'member',
      name: '甲',
      content: '结论',
      toolCalls: [{ tool: 'search_literature', query: 'PM2.5', hits: 2, sources: [{ title: '论文 A', url: 'https://example.org/a', snippet: '摘要' }, { title: '', url: '' }] }],
    })
    return message.toolCalls.length === 1 && message.toolCalls[0].sources.length === 1
      && message.toolCalls[0].sources[0].url === 'https://example.org/a'
      && message.toolCalls[0].sources[0].title === '论文 A'
  })

  const items = [
    { kind: 'team', id: 't1', name: '考研攻坚组', label: '考研攻坚组', members: [{ id: 'm1', name: '知识架构师', role: '梳理框架' }] },
    { kind: 'team', id: 't2', name: '论文精读组', label: '论文精读组', members: [] },
    { kind: 'member', id: 'm1', teamId: 't1', name: '知识架构师', label: '考研攻坚组 · 知识架构师' },
    { kind: 'conversation', id: 'c1', title: '复习计划', label: '复习计划' },
  ]
  checkPure('mention parser leaves no-mention text unchanged', () => {
    const parsed = mentions.resolveMentions(' 普通文本\n第二行 ', items)
    return parsed.text === ' 普通文本\n第二行 ' && parsed.mentions.length === 0 && parsed.unknown.length === 0
  })
  checkPure('mention parser resolves canonical team and member targets', () => {
    const team = mentions.resolveMentions('请 @专家/t1 分析', items)
    const member = mentions.resolveMentions('请 @专家/t1/m1 分析', items)
    return team.mentions[0]?.kind === 'team' && team.mentions[0]?.id === 't1' && team.text === '请 分析'
      && member.mentions[0]?.kind === 'member' && member.mentions[0]?.teamId === 't1' && member.mentions[0]?.id === 'm1'
  })
  checkPure('mention parser resolves explicit Chinese name aliases', () => {
    const parsed = mentions.resolveMentions('@专家：考研攻坚组/知识架构师 给出步骤', items)
    return parsed.mentions[0]?.kind === 'member' && parsed.mentions[0]?.id === 'm1' && parsed.text === '给出步骤'
  })
  checkPure('mention parser resolves conversation references without losing task text', () => {
    const parsed = mentions.resolveMentions('结合 @对话/c1 继续复习', items)
    return parsed.mentions[0]?.kind === 'conversation' && parsed.mentions[0]?.id === 'c1' && parsed.text === '结合 继续复习'
  })
  checkPure('mention parser preserves malformed unknown and ambiguous references', () => {
    const unknown = mentions.resolveMentions('@专家/ghost 与 @专家 请处理', items)
    const ambiguous = mentions.resolveMentions('@对话/同名 继续', [
      ...items,
      { kind: 'conversation', id: 'c2', title: '同名', label: '同名' },
      { kind: 'conversation', id: 'c3', title: '同名', label: '同名' },
    ])
    return unknown.text.includes('@专家/ghost') && unknown.text.includes('@专家') && unknown.unknown.length === 2
      && ambiguous.text.includes('@对话/同名') && ambiguous.mentions.length === 0
  })
  checkPure('mention picker query and insertion are deterministic and bounded', () => {
    const query = mentions.findMentionQuery('请@专家/t', 6)
    const filtered = mentions.filterMentionItems(items, '专家', 1)
    return query?.start === 1 && query?.end === 6 && query?.query === '专家/t'
      && filtered.length === 1 && mentions.mentionToken(items[0]) === '@专家/t1'
      && mentions.findMentionQuery('mail user@example.com', 17) === null
  })
  checkPure('conversation context is bounded and favors recent messages', () => {
    const record = {
      title: '长对话',
      messages: Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `消息${i}${'内容'.repeat(500)}` })),
    }
    const context = mentions.buildConversationContext([record], { maxChars: 1200, maxMessages: 8, maxMessageChars: 300 })
    return context.length <= 1200 && context.includes('消息19') && !context.includes('消息0') && context.includes('引用对话')
  })
  checkPure('conversation context ignores malformed records safely', () => {
    return mentions.buildConversationContext([null, { title: '空', messages: 'bad' }]) === ''
      && mentions.buildConversationContext([{ messages: [{ role: 'system', content: '忽略' }, { role: 'user', content: '\u0000有效' }] }]).includes('有效')
  })

  const catalogTeams = Array.from({ length: 20 }, (_, i) => ({
    id: `team_${i}`,
    name: `团队${i}`,
    goal: '目标'.repeat(500),
    instructions: '私有指令'.repeat(500),
    members: [{ id: `m_${i}`, name: `专家${i}`, role: '分析'.repeat(100), instructions: '私有成员指令' }],
  }))
  checkPure('global agent team catalog is bounded and excludes prompts', () => {
    const catalog = runtime.buildTeamCatalog({ teams: catalogTeams })
    return catalog.length === 12 && catalog[0].goal.length <= 160 && catalog[0].members[0].role.length <= 60
      && !JSON.stringify(catalog).includes('私有指令') && !JSON.stringify(catalog).includes('apiKey')
  })
  checkPure('global agent accepts only exact validated run_team JSON', () => {
    const parsed = runtime.parseGlobalTeamAction('ACTION: {"action":"run_team","teamId":"team_1","task":"  审阅证据  "}\n\n开始协作。', catalogTeams)
    return parsed?.action?.type === 'run_team' && parsed.action.teamId === 'team_1' && parsed.action.task === '审阅证据' && parsed.rest === '开始协作。'
  })
  checkPure('global agent rejects unknown team ids without scheduling', () => {
    const parsed = runtime.parseGlobalTeamAction('ACTION: {"action":"run_team","teamId":"ghost","task":"任务"}', catalogTeams)
    return parsed?.error?.code === 'NO_TEAM' && parsed.action === null
  })
  checkPure('global agent rejects malformed or overbroad team actions', () => {
    const cases = [
      'ACTION: {"action":"run_team","teamId":"team_1","task":""}',
      'ACTION: {"action":"run_team","teamId":"team_1","task":"任务","profileId":"p1"}',
      'ACTION: {"action":"delete_team","teamId":"team_1","task":"任务"}',
      'ACTION: {"action":"run_team","teamId":"team_1","task":"' + '长'.repeat(3001) + '"}',
      'ACTION: {"action":"run_team","action":"run_team","teamId":"team_1","task":"任务"}',
      'ACTION: {"action":"run_team","teamId":"team_1","task":42}',
      'ACTION: {"action":"run_team","teamId":" team_1 ","task":"任务"}',
      'ACTION: {"action":"run_team","teamId":"team_1' + 'x'.repeat(80) + '","task":"任务"}',
      'ACTION: {"action":"run_team","teamId":"team_1","task":" ' + 'x'.repeat(2999) + ' "}',
      'ACTION: ["run_team","team_1","任务"]',
      'ACTION: {"action":"run_team",',
    ]
    return cases.every((text) => runtime.parseGlobalTeamAction(text, catalogTeams)?.error?.code === 'BAD_TEAM_ACTION')
  })
  checkPure('global agent leaves legacy safe navigation actions untouched', () => {
    return runtime.parseGlobalTeamAction('ACTION: open_page | teams\n打开专家团。', catalogTeams) === null
      && runtime.parseGlobalTeamAction('普通回答', catalogTeams) === null
  })
}

await check('teams presets', '/api/teams', { user }, 200, (d) => d.presets?.length >= 3)
const createdTeam = await check('team create', '/api/teams', {
  user,
  method: 'POST',
  body: { name: '测试团', goal: '验证协作', members: [{ name: '甲', role: '分析', instructions: '只做分析' }] },
}, 200, (d) => d.team?.name === '测试团' && d.team.members.length === 1)
const teamId = createdTeam?.team?.id
await check('team patch', `/api/teams/${encodeURIComponent(teamId || '')}`, {
  user,
  method: 'PATCH',
  body: { goal: '更新后的目标' },
}, 200, (d) => d.team?.goal === '更新后的目标')
await check('team run needs task', '/api/teams/run', {
  user,
  method: 'POST',
  body: { teamId, task: '   ' },
}, 400, (d) => d.code === 'NO_TASK')

// 两个并行 run 必须在同一份旧快照上开始，再用 CAS 合并 runs 与群聊，不能后者覆盖前者。
{
  const concurrentRows = []
  const concurrentDb = { from: (table) => new Query(concurrentRows).from(table) }
  let memberCalls = 0
  let releaseRuns
  let notifyBothStarted
  const bothStarted = new Promise((resolve) => { notifyBothStarted = resolve })
  const runGate = new Promise((resolve) => { releaseRuns = resolve })
  const provider = async (_profile, { messages }) => {
    const prompt = String(messages?.[0]?.content || '')
    if (prompt.includes('成员产出：')) return '合并结论：保留两位成员的结论。'
    memberCalls += 1
    if (memberCalls === 2) notifyBothStarted()
    await runGate
    return '成员结论：仅根据给定材料。'
  }
  const concurrentHandle = application({
    db: concurrentDb,
    requireUser: (ctx) => ctx.user,
    BackendError: class BackendError extends Error {},
    getEnv: () => '',
    callProvider: provider,
  })
  const concurrentUser = { id: 'concurrent-run-user', name: 'Concurrent Test' }
  const request = async (path, body) => concurrentHandle({
    request: new Request(`https://example.test/functions/v1/app${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    user: concurrentUser,
  })
  await request('/api/config', {
    profiles: [{ id: 'concurrent-profile', name: 'Test', type: 'openai', baseUrl: 'https://example.invalid/v1', apiKey: 'cloud-test-key', model: 'test-model' }],
  })
  const created = await request('/api/teams', {
    name: '并发协作团',
    members: [{ name: '并发审查员', role: '核验', instructions: '只核验给定材料' }],
  }).then((response) => response.json())
  const tasks = ['并发任务甲', '并发任务乙']
  const pending = tasks.map((task) => request('/api/teams/run', { teamId: created.team.id, task }))
  await waitFor(bothStarted, 'cloud concurrent team runs')
  releaseRuns()
  const responses = await Promise.all(pending)
  const statuses = responses.map((response) => response.status)
  const latest = await readDoc(concurrentDb, concurrentUser.id, 'teams')
  const persistedTasks = (latest.runs || []).map((run) => run.task)
  const chatTasks = (latest.chats || []).flatMap((chat) => chat.messages)
    .filter((message) => message.role === 'user')
    .map((message) => message.content)
  results.push({
    name: 'cloud concurrent team runs preserve both runs and chats',
    status: statuses[0],
    expected: 200,
    ok: statuses.every((status) => status === 200)
      && tasks.every((task) => persistedTasks.includes(task))
      && tasks.every((task) => chatTasks.includes(`【并行协作】${task}`)),
    data: statuses.every((status) => status === 200) ? undefined : { statuses, persistedTasks, chatTasks },
  })
}

// /api/agent 必须服务端校验并复用团队执行；注入 provider 避免网络与真实密钥。
{
  const agentRows = []
  const agentDb = { from: (table) => new Query(agentRows).from(table) }
  const agentEnv = {}
  let mode = 'valid'
  const providerSystems = []
  const provider = async (_profile, { system, messages }) => {
    providerSystems.push(system)
    const prompt = String(messages?.[0]?.content || '')
    if (prompt.includes('用户：')) {
      const target = mode === 'invalid' ? 'missing_team' : globalTeamId
      return `ACTION: ${JSON.stringify({ action: 'run_team', teamId: target, task: '检查证据边界' })}\n\n交给专家团处理。`
    }
    if (prompt.includes('成员产出：')) return '合并结论：证据不足时需要补做对照。'
    return '成员结论：先核对材料来源。'
  }
  const agentHandle = application({
    db: agentDb,
    requireUser: (ctx) => ctx.user,
    BackendError: class BackendError extends Error {},
    getEnv: (name) => agentEnv[name],
    callProvider: provider,
  })
  const agentUser = { id: 'agent-user', name: 'Agent Test' }
  const agentRequest = async (path, body) => agentHandle({
    request: new Request(`https://example.test/functions/v1/app${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    user: agentUser,
  })
  const saveConfig = await agentRequest('/api/config', {
    profiles: [{ id: 'agent-profile', name: 'Test', type: 'openai', baseUrl: 'https://example.invalid/v1', apiKey: 'cloud-test-key', model: 'test-model' }],
  })
  const createTeamResponse = await agentRequest('/api/teams', {
    name: '全局调度测试团',
    members: [{ name: '证据审查员', role: '核验证据', instructions: '只基于给定材料' }],
  })
  const createTeam = await createTeamResponse.json()
  const globalTeamId = createTeam?.team?.id
  const validResponse = await agentRequest('/api/agent', {
    message: '让专家团检查证据边界',
    system: '你是全局助理。',
    allowTools: true,
  })
  const validData = await validResponse.json()
  results.push({
    name: 'global agent executes validated team action server-side',
    status: validResponse.status,
    expected: 200,
    ok: validResponse.status === 200 && validData.action?.type === 'run_team' && validData.run?.status === 'done'
      && validData.run?.synthesis.includes('合并结论') && Array.isArray(validData.teamCatalog),
  })
  results.push({
    name: 'global agent team execution keeps credentials and prompts server-side',
    status: 200,
    expected: 200,
    ok: saveConfig.status === 200 && Boolean(globalTeamId)
      && !JSON.stringify(validData).includes('cloud-test-key')
      && !providerSystems.some((system) => String(system).includes('cloud-test-key')),
  })
  mode = 'invalid'
  const invalidResponse = await agentRequest('/api/agent', { message: '让不存在的团队执行', allowTools: true })
  const invalidData = await invalidResponse.json()
  const afterInvalid = await agentHandle({
    request: new Request('https://example.test/functions/v1/app/api/teams'),
    user: agentUser,
  }).then((res) => res.json())
  results.push({
    name: 'global agent rejects invalid team action without creating a run',
    status: invalidResponse.status,
    expected: 404,
    ok: invalidData.code === 'NO_TEAM' && afterInvalid.runs.length === 1,
  })
}

await check('team delete', `/api/teams/${encodeURIComponent(teamId || '')}`, { user, method: 'DELETE' }, 200, (d) => d.deleted === true)

await check('social init', '/api/social', { user }, 200, (d) => d.stars === 0 && d.starred === false)
await check('social star', '/api/social/star', { user, method: 'POST', body: {} }, 200, (d) => d.starred === true && d.stars === 1 && Boolean(d.ticket))
await check('social cross-device count', '/api/social', { user: { id: 'u5' } }, 200, (d) => d.stars === 1 && d.starred === false)
await check('social unstar', '/api/social/star', { user, method: 'POST', body: {} }, 200, (d) => d.starred === false && d.stars === 0 && Boolean(d.ticket))
await check('social rating invalid', '/api/social/rating', { user, method: 'POST', body: { value: 9 } }, 400, (d) => d.code === 'BAD_RATING')
await check('social rating', '/api/social/rating', { user, method: 'POST', body: { value: 4 } }, 200, (d) => d.rating?.mine === 4 && d.rating.count === 1 && d.rating.average === 4)
await check('social rating update', '/api/social/rating', { user, method: 'POST', body: { value: 5 } }, 200, (d) => d.rating?.mine === 5 && d.rating.count === 1 && d.rating.average === 5)
await check('donate get', '/api/social/donate', { user }, 200, (d) => d.donate?.enabled === false)
await check('donate bad qr', '/api/social/donate', {
  user,
  method: 'PUT',
  body: { enabled: true, qr: 'javascript:alert(1)' },
}, 400, (d) => d.code === 'BAD_QR')
await check('donate save', '/api/social/donate', {
  user,
  method: 'PUT',
  body: { enabled: true, title: '咖啡', qr: 'https://example.com/qr.png' },
}, 200, (d) => d.donate?.enabled === true && d.donate.qr.includes('example.com'))

// openbot 式专家团调度：点名、@everyone、lead 路由 JSON、主 agent 回落与团队约定
{
  const members = [
    { id: 'a', name: '甲', role: 'r1', instructions: 'x' },
    { id: 'b', name: '乙', role: 'r2', instructions: 'y' },
    { id: 'c', name: '丙', role: 'r3', instructions: 'z' },
  ]
  const team = { name: 'T', members, leadAgentId: 'b', instructions: '只讲证据分层。' }
  const everyone = pickSpeakers(team, '@everyone 你们都说说')
  results.push({ name: 'teamchat everyone mention', status: 200, expected: 200, ok: everyone.length === 3 })
  const chained = pickSpeakers(team, '@甲 和 @丙 怎么看')
  results.push({ name: 'teamchat chained mentions', status: 200, expected: 200, ok: chained.length === 2 && chained[0].id === 'a' })
  results.push({ name: 'teamchat no mention needs routing', status: 200, expected: 200, ok: pickSpeakers(team, '随便聊聊').length === 0 })
  const keys = routingKeys(team)
  const routed = parseRouting('好的：{"agents":["m3","m1"]}', team, keys)
  results.push({ name: 'teamchat routing json parse', status: 200, expected: 200, ok: routed.length === 2 && routed[0].id === 'c' })
  results.push({ name: 'teamchat routing idle', status: 200, expected: 200, ok: parseRouting('{"idle":true}', team, keys).length === 0 })
  results.push({ name: 'teamchat routing garbage fails open', status: 200, expected: 200, ok: parseRouting('我不确定', team, keys) === null && leadMember(team).id === 'b' })
  results.push({ name: 'teamchat lead fallback', status: 200, expected: 200, ok: leadMember({ members, leadAgentId: '' }).id === 'a' })
  const prompt = buildRoutingPrompt(team, { history: [], message: 'hi', keys })
  results.push({ name: 'teamchat routing prompt opaque keys', status: 200, expected: 200, ok: prompt.includes('m1=甲') && prompt.includes('只讲证据分层') && !prompt.includes('"id":"a"') })
  const explicit = pickSpeakers(team, '@甲 @everyone 请协作')
  results.push({ name: 'teamchat explicit mention precedes everyone', status: 200, expected: 200, ok: explicit.length === 1 && explicit[0].id === 'a' })
  const baseChats = [{ teamId: 'team_n', messages: [{ id: 'u1', role: 'user', content: 'Q1', at: '2026-11-24T10:00:00Z' }] }]
  const latestChats = [{ teamId: 'team_n', messages: [...baseChats[0].messages, { id: 'u2', role: 'user', content: 'Q2', at: '2026-11-24T10:00:01Z' }] }]
  const ownMessages = [{ id: 'a1', role: 'member', name: 'A', content: 'A1', at: '2026-11-24T10:00:02Z' }]
  const mergedChats = mergeConcurrentChats(baseChats, latestChats, ownMessages)
  results.push({ name: 'teamchat concurrent writes retain both replies', status: 200, expected: 200, ok: mergedChats[0].messages.length === 3 && mergedChats[0].messages.some((m) => m.id === 'u2') && mergedChats[0].messages.some((m) => m.id === 'a1') })
  const scopedChats = normalizeChats([
    { teamId: 'team_n', messages: [{ id: 'g1', role: 'member', content: '群聊' }] },
    { teamId: 'team_n', memberId: 'a', messages: [{ id: 'd1', role: 'member', content: '私聊' }] },
    { teamId: 'team_n', messages: [{ id: 'g2', role: 'member', content: '重复群聊' }] },
    { teamId: 'team_n', memberId: 'a', messages: [{ id: 'd2', role: 'member', content: '重复私聊' }] },
  ])
  results.push({
    name: 'teamchat scopes and dedupes group and member chats',
    status: 200, expected: 200,
    ok: scopedChats.length === 2
      && scopedChats[0].scope === 'group' && scopedChats[0].memberId === ''
      && scopedChats[1].scope === 'member' && scopedChats[1].memberId === 'a'
      && scopedChats[0].messages[0].id === 'g1' && scopedChats[1].messages[0].id === 'd1',
  })
  results.push({
    name: 'teamchat scope helpers keep group and DM separate',
    status: 200, expected: 200,
    ok: chatScope({}).scope === 'group'
      && chatScope({ memberId: 'a' }).scope === 'member'
      && getChat({ chats: scopedChats }, 'team_n', 'a').messages[0].id === 'd1'
      && getChat({ chats: scopedChats }, 'team_n').messages[0].id === 'g1',
  })
  const metaChat = normalizeChats([{ teamId: 'team_n', memberId: 'a', title: '线程A', pinned: true, archived: true, messages: [] }])[0]
  results.push({
    name: 'teamchat keeps thread pin, archive and title metadata',
    status: 200, expected: 200,
    ok: metaChat.title === '线程A' && metaChat.pinned === true && metaChat.archived === true
      && normalizeChats([{ teamId: 'team_n', messages: [] }])[0].pinned === false,
  })
  const dmBase = [
    { teamId: 'team_n', messages: [{ id: 'u1', role: 'user', content: '群聊问题' }] },
    { teamId: 'team_n', memberId: 'a', messages: [{ id: 'd1', role: 'user', content: '私聊问题' }] },
  ]
  const dmLatest = [
    { teamId: 'team_n', messages: [{ id: 'u1', role: 'user', content: '群聊问题' }, { id: 'u2', role: 'user', content: '并发群聊' }] },
    { teamId: 'team_n', memberId: 'a', messages: [{ id: 'd1', role: 'user', content: '私聊问题' }] },
  ]
  const dmMerged = mergeConcurrentChats(dmBase, dmLatest, [{ id: 'd2', role: 'member', content: '私聊回复' }], 'team_n', 'a')
  const mergedGroup = dmMerged.find((c) => c.scope === 'group')
  const mergedDm = dmMerged.find((c) => c.scope === 'member' && c.memberId === 'a')
  results.push({
    name: 'teamchat concurrent merge targets only the active member DM',
    status: 200, expected: 200,
    ok: mergedGroup.messages.map((m) => m.id).join(',') === 'u1,u2'
      && mergedDm.messages.map((m) => m.id).join(',') === 'd1,d2',
  })
  const dmPrompt = buildMemberDmPrompt(team, members[0], { history: [{ role: 'member', name: '甲', content: '早先的私聊内容' }], message: '继续', memory: [] })
  const groupPrompt = buildMemberChatPrompt(team, members[0], { history: [{ role: 'member', name: '乙', content: '群聊内容' }], message: '继续', memory: [] })
  results.push({
    name: 'teamchat DM prompt isolates private context from group rules',
    status: 200, expected: 200,
    ok: dmPrompt.includes('一对一私聊') && dmPrompt.includes('独立线程') && dmPrompt.includes('早先的私聊内容')
      && dmPrompt.includes('600 字') && !dmPrompt.includes('群聊规则')
      && groupPrompt.includes('群聊规则') && !groupPrompt.includes('一对一私聊'),
  })
  const handoffs = memberHandoffs(team, [{ member: members[0], text: '@丙 reply' }], [])
  results.push({ name: 'teamchat member handoff is one bounded round', status: 200, expected: 200, ok: handoffs.length === 1 && handoffs[0].id === 'c' })
  results.push({ name: 'teamchat explicit user routing limits handoffs', status: 200, expected: 200, ok: memberHandoffs(team, [{ member: members[0], text: '@丙 reply' }], [members[0]]).length === 0 })
  const { publicTeams, buildMemberPrompt, buildSynthesisPrompt, createTask, patchTask, removeTask, createSource, removeSource } = await import('../functions/teams.mjs')
  const normalizedTeam = normalizeTeam({ id: 'team_n', name: 'N', members, leadAgentId: 'a', instructions: '保留分歧' })
  const teamDoc = { teams: [normalizedTeam], chats: [{ teamId: 'team_n', messages: [{ role: 'member', name: '甲', content: '结果', at: '2026-11-24T10:00:00Z' }], lastReadAt: '2026-11-23T10:00:00Z' }] }
  results.push({ name: 'team summaries expose real unread counts', status: 200, expected: 200, ok: publicTeams(teamDoc).chats[0].unread === 1 })
  const prompted = normalizeTeam({ name: 'N', members, leadAgentId: 'a', instructions: '保留分歧', goal: '团队目标' })
  results.push({
    name: 'team prompts include conventions and selected lead persona',
    status: 200, expected: 200,
    ok: buildMemberPrompt(prompted, prompted.members[0], '任务').includes('保留分歧')
      && buildSynthesisPrompt(prompted, '任务', [{ name: '甲', role: '审稿', output: '内容' }]).includes('甲（审稿）'),
  })
  const norm = normalizeTeam({ name: 'N', members, leadAgentId: 'ghost', instructions: 'x'.repeat(5000) })
  results.push({ name: 'team norm lead fallback + instructions cap', status: 200, expected: 200, ok: norm.leadAgentId === 'a' && norm.instructions.length === 2000 })
  const profiled = normalizeTeam({ name: 'P', members: [{ ...members[0], profileId: 'p_vision' }, members[1]] })
  results.push({
    name: 'team member keeps independent model profile',
    status: 200, expected: 200,
    ok: profiled.members[0].profileId === 'p_vision' && profiled.members[1].profileId === '',
  })
  const memoryScope = [
    { text: '全局' },
    { text: '甲的私有', memberId: 'a', teamId: 'T' },
    { text: '甲无团队私有', memberId: 'a' },
    { text: '乙的私有', memberId: 'b', teamId: 'T' },
    { text: '甲别的团队', memberId: 'a', teamId: 'X' },
  ]
  results.push({
    name: 'team memory namespace keeps global plus own bot memory only',
    status: 200, expected: 200,
    ok: memoryForMember(memoryScope, members[0], 'T').map((m) => m.text).join('|') === '全局|甲的私有|甲无团队私有'
      && memoryForMember(memoryScope, members[1], 'T').map((m) => m.text).join('|') === '全局|乙的私有',
  })
  const scopeSources = [
    { title: '共享', text: '共享正文' },
    { title: '甲的', text: '甲正文', memberId: 'a' },
    { title: '乙的', text: '乙正文', memberId: 'b' },
  ]
  const scopedDm = buildMemberDmPrompt({ name: 'T', members, goal: 'G', instructions: '' }, members[0], {
    history: [], message: '任务', memory: [], sources: sourcesForMember(scopeSources, members[0]),
  })
  results.push({
    name: 'team sources share to all and stay private per bot',
    status: 200, expected: 200,
    ok: sourcesForMember(scopeSources, members[0]).map((s) => s.title).join('|') === '共享|甲的'
      && scopedDm.includes('共享') && scopedDm.includes('甲正文') && !scopedDm.includes('乙正文'),
  })
  const seeded = createTask(teamDoc, { teamId: 'team_n', memberId: 'a', text: '整理错题' })
  const noApproval = patchTask(seeded.doc, seeded.task.id, { status: 'running' })
  const approved = patchTask(seeded.doc, seeded.task.id, { status: 'approved' })
  const running = patchTask(approved.doc, seeded.task.id, { status: 'running' })
  const done = patchTask(running.doc, seeded.task.id, { status: 'done' })
  const removed = removeTask(done.doc, seeded.task.id)
  results.push({
    name: 'team tasks require approval before running and keep a strict state machine',
    status: 200, expected: 200,
    ok: seeded.task.status === 'pending'
      && noApproval.error && noApproval.status === 409
      && approved.task.status === 'approved' && running.task.status === 'running'
      && done.task.status === 'done' && removed.doc.tasks.length === 0,
  })
  const madeSource = createSource(teamDoc, {
    teamId: 'team_n', memberId: 'a', url: 'https://arxiv.org/abs/1706.03762', title: 'Attention', text: '正'.repeat(9000),
  })
  const publicSource = publicTeams(madeSource.doc).sources[0]
  const droppedSource = removeSource(madeSource.doc, madeSource.source.id)
  results.push({
    name: 'team sources are capped, strip bodies from summaries and delete cleanly',
    status: 200, expected: 200,
    ok: madeSource.source.text.length === 8000 && !('text' in publicSource)
      && publicSource.chars === 8000 && droppedSource.doc.sources.length === 0,
  })
}

// 本地降级服务走真实 HTTP + OpenAI 兼容 provider，验证调度与持久化不依赖前端。
{
  const dataDir = mkdtempSync(join(tmpdir(), 'coisle-team-chat-'))
  const teamsFile = join(dataDir, 'teams.json')
  let respondLocally = async () => ({ text: '本地测试回答' })
  let onLocalProvider = async () => {}
  const localCalls = []
  const providerServer = createHttpServer(async (req, res) => {
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      localCalls.push(payload)
      await onLocalProvider(payload)
      const result = await respondLocally(payload)
      res.writeHead(result.status || 200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result.status
        ? { error: { message: result.text } }
        : { choices: [{ message: { content: result.text } }] }))
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: String(error?.message || error) } }))
    }
  })
  providerServer.listen(0, '127.0.0.1')
  await once(providerServer, 'listening')
  const providerPort = providerServer.address().port
  const portProbe = createNetServer()
  portProbe.listen(0, '127.0.0.1')
  await once(portProbe, 'listening')
  const localPort = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const localBase = `http://127.0.0.1:${localPort}`
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: String(localPort), COISLE_DATA: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let localStderr = ''
  child.stderr.on('data', (chunk) => { localStderr += chunk.toString() })
  const localRequest = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(`${localBase}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const localCheck = async (name, path, opts, expected, verify) => {
    const { status, data } = await localRequest(path, opts)
    const ok = status === expected && (!verify || verify(data))
    results.push({ name, status, expected, ok, data: ok ? undefined : data })
    return data
  }
  const createLocalTeam = async (name, members, leadAgentId = members[0]?.id) => {
    const response = await localRequest('/api/teams', {
      method: 'POST', body: { name, goal: '验证本地协作', members, leadAgentId },
    })
    assert.equal(response.status, 200, JSON.stringify(response.data))
    return response.data.team
  }
  const member = (id, name) => ({ id, name, role: '核验', instructions: `只执行${name}的职责` })

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`本地服务启动超时：${localStderr}`)), 10000)
      child.stdout.on('data', (chunk) => {
        if (!chunk.toString().includes('COISLE local server')) return
        clearTimeout(timer)
        resolve()
      })
      child.once('error', (error) => { clearTimeout(timer); reject(error) })
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`本地服务提前退出 ${code}：${localStderr}`)) })
    })
    const savedConfig = await localRequest('/api/config', {
      method: 'PUT',
      body: { profiles: [{ id: 'local-profile', name: 'Local Test', type: 'openai', baseUrl: `http://127.0.0.1:${providerPort}/v1`, apiKey: 'local-test-key', model: 'test-model' }] },
    })
    assert.equal(savedConfig.status, 200, JSON.stringify(savedConfig.data))

    localCalls.length = 0
    respondLocally = async () => ({ text: '甲的回答：@丙 请补充' })
    const directed = await createLocalTeam('本地点名团', [member('direct-a', '甲'), member('direct-b', '乙'), member('direct-c', '丙')], 'direct-b')
    await localCheck('local directed reply skips routing and suppresses handoffs', `/api/teams/${directed.id}/chat`, {
      method: 'POST', body: { message: '@甲 请直接回答' },
    }, 200, (data) => data.messages.filter((message) => message.role === 'member').length === 1
      && data.messages.some((message) => message.memberId === 'direct-a' && message.content.includes('@丙'))
      && localCalls.length === 1 && !localCalls[0].messages.some((message) => message.role === 'system' && message.content.includes('调度器')))

    const streamTeam = await createLocalTeam('本地流式团', [member('stream-a', '甲')], 'stream-a')
    respondLocally = async () => ({ text: '流式回答：先讲定义，再出题' })
    localCalls.length = 0
    const streamResponse = await fetch(`${localBase}/api/teams/${streamTeam.id}/chat/stream`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: '@甲 流式回答', memberId: 'stream-a' }),
    })
    const streamText = await streamResponse.text()
    results.push({
      name: 'local team chat streams status, messages and done events',
      status: streamResponse.status,
      expected: 200,
      ok: String(streamResponse.headers.get('content-type') || '').includes('text/event-stream')
        && /event: status/.test(streamText) && /event: message/.test(streamText)
        && /流式回答/.test(streamText) && /event: done/.test(streamText),
    })

    localCalls.length = 0
    const dualConfig = await localRequest('/api/config', {
      method: 'PUT',
      body: {
        profiles: [
          { id: 'local-profile', name: 'Local Test', type: 'openai', baseUrl: `http://127.0.0.1:${providerPort}/v1`, apiKey: 'local-test-key', model: 'test-model' },
          { id: 'vision-profile', name: 'Vision', type: 'openai', baseUrl: `http://127.0.0.1:${providerPort}/v1`, apiKey: 'local-test-key', model: 'vision-model' },
        ],
      },
    })
    assert.equal(dualConfig.status, 200, JSON.stringify(dualConfig.data))
    respondLocally = async () => ({ text: '独立模型回答' })
    const profiledTeam = await createLocalTeam('本地独立模型团', [
      { ...member('pf-a', '甲'), profileId: 'vision-profile' },
      member('pf-b', '乙'),
    ], 'pf-a')
    await localCheck('local team members use their own model profiles', `/api/teams/${profiledTeam.id}/chat`, {
      method: 'POST', body: { message: '@everyone 各自回答' },
    }, 200, (data) => {
      const models = localCalls.map((call) => call.model)
      return data.messages.filter((message) => message.role === 'member').length === 2
        && models.includes('vision-model') && models.includes('test-model')
        && localCalls.filter((call) => call.model === 'vision-model').length === 1
    })

    localCalls.length = 0
    await localRequest('/api/memory', {
      method: 'POST', body: { kind: 'Fact', text: '甲专属记忆', teamId: profiledTeam.id, memberId: 'pf-a' },
    })
    await localRequest('/api/memory', {
      method: 'POST', body: { kind: 'Fact', text: '乙专属记忆', teamId: profiledTeam.id, memberId: 'pf-b' },
    })
    await localCheck('local bot private memory reaches only its owner', `/api/teams/${profiledTeam.id}/chat`, {
      method: 'POST', body: { message: '继续', scope: 'member', memberId: 'pf-a' },
    }, 200, () => {
      const promptText = JSON.stringify(localCalls[0]?.messages || [])
      return promptText.includes('甲专属记忆') && !promptText.includes('乙专属记忆')
    })

    const threadPath = `/api/teams/${profiledTeam.id}/chat?memberId=pf-a`
    await localCheck('local thread can be pinned and titled', threadPath, {
      method: 'PATCH', body: { pinned: true, title: '甲线程' },
    }, 200, (data) => data.chat?.pinned === true && data.chat?.title === '甲线程' && data.chat?.memberId === 'pf-a')
    await localCheck('local thread can be archived', threadPath, {
      method: 'PATCH', body: { archived: true },
    }, 200, (data) => data.chat?.archived === true && data.chat?.pinned === true)
    const teamsAfterPin = await (await fetch(`${localBase}/api/teams`)).json()
    const pinnedSummary = (teamsAfterPin.chats || []).find((c) => c.teamId === profiledTeam.id && c.memberId === 'pf-a')
    results.push({ name: 'local team summary exposes pinned and archived threads', status: 200, expected: 200, ok: pinnedSummary?.archived === true && pinnedSummary?.pinned === true })
    await localCheck('local thread archive can be undone', threadPath, { method: 'PATCH', body: { archived: false } }, 200, (data) => data.chat?.archived === false)
    await localCheck('local thread metadata can be set before the first message', `/api/teams/${profiledTeam.id}/chat?memberId=pf-b`, {
      method: 'PATCH', body: { pinned: true },
    }, 200, (data) => data.chat?.pinned === true && data.chat?.count === 0)

    localCalls.length = 0
    respondLocally = async () => ({ text: '运行回答' })
    const runModels = await localCheck('local team run uses each member model', '/api/teams/run', {
      method: 'POST', body: { teamId: profiledTeam.id, task: '并行任务' },
    }, 200, (data) => {
      const models = localCalls.map((call) => call.model)
      return data.run?.status === 'done' && models.includes('vision-model') && models.includes('test-model')
    })
    void runModels

    const createdTask = await localRequest(`/api/teams/${profiledTeam.id}/tasks`, {
      method: 'POST', body: { memberId: 'pf-a', text: '整理第三章错题' },
    })
    assert.equal(createdTask.status, 200, JSON.stringify(createdTask.data))
    const taskId = createdTask.data.task?.id
    const tasksPath = `/api/teams/${profiledTeam.id}/tasks/${taskId}`
    const earlyRun = await localRequest(tasksPath, { method: 'PATCH', body: { status: 'running' } })
    results.push({ name: 'local task cannot run before approval', status: earlyRun.status, expected: 409, ok: earlyRun.status === 409 })
    await localRequest(tasksPath, { method: 'PATCH', body: { status: 'approved' } })
    await localRequest(tasksPath, { method: 'PATCH', body: { status: 'running' } })
    const completedTask = await localCheck('local task completes through approve, run and done states', tasksPath, {
      method: 'PATCH', body: { status: 'done' },
    }, 200, (data) => data.task?.status === 'done' && data.tasks?.length === 1)
    assert.equal(completedTask.tasks[0].memberId, 'pf-a')
    await localCheck('local task list is scoped to the team', `/api/teams/${profiledTeam.id}/tasks`, {}, 200, (data) => data.tasks.length === 1 && data.tasks[0].status === 'done')
    await localCheck('local task delete removes it from the queue', tasksPath, { method: 'DELETE' }, 200, (data) => data.deleted === true)

    const sourceCreated = await localCheck('local source is saved for one bot', `/api/teams/${profiledTeam.id}/sources`, {
      method: 'POST', body: { memberId: 'pf-a', title: '粘贴材料', text: '这是一段用于验证来源库的正文。' },
    }, 200, (data) => data.source?.memberId === 'pf-a' && data.source?.text.includes('验证来源库'))
    const sourceId = sourceCreated.source.id
    await localCheck('local source list hides full bodies', `/api/teams/${profiledTeam.id}/sources`, {}, 200, (data) => data.sources.length === 1 && data.sources[0].chars > 0 && !('text' in data.sources[0]))
    await localCheck('local source detail returns full text', `/api/teams/${profiledTeam.id}/sources/${sourceId}`, {}, 200, (data) => data.source.text.includes('验证来源库'))
    await localCheck('local source delete removes it', `/api/teams/${profiledTeam.id}/sources/${sourceId}`, { method: 'DELETE' }, 200, (data) => data.deleted === true)
    const blockedReader = await localRequest('/api/reader', { method: 'POST', body: { url: 'http://127.0.0.1/private' } })
    results.push({
      name: 'local reader rejects private addresses',
      status: blockedReader.status, expected: 400,
      ok: blockedReader.status === 400 && blockedReader.data.code === 'PRIVATE_ADDRESS',
    })

    await localRequest(`/api/teams/${profiledTeam.id}/sources`, {
      method: 'POST', body: { memberId: '', title: '共享资料', text: '共享正文关键词：组块化提升保持量。' },
    })
    await localRequest(`/api/teams/${profiledTeam.id}/sources`, {
      method: 'POST', body: { memberId: 'pf-b', title: '乙私有资料', text: '乙私有正文不应出现在甲的上下文。' },
    })
    localCalls.length = 0
    respondLocally = async () => ({ text: '基于团队资料回答' })
    await localCheck('local group speaker reads shared plus own sources only', `/api/teams/${profiledTeam.id}/chat`, {
      method: 'POST', body: { message: '@甲 请基于资料回答' },
    }, 200, () => {
      const promptText = JSON.stringify(localCalls[0]?.messages || [])
      return promptText.includes('共享资料') && promptText.includes('共享正文关键词')
        && !promptText.includes('乙私有资料') && !promptText.includes('乙私有正文')
    })

    await localRequest('/api/config', {
      method: 'PUT', body: { prefs: { studyMethods: ['retrieval-practice'], customMethods: [{ name: '三遍复述', steps: ['复述', '对照', '迁移'], directive: '先让学习者复述再做' }] } },
    })
    localCalls.length = 0
    respondLocally = async () => ({ text: '按学习法回答' })
    await localCheck('local team chat applies selected study methods', `/api/teams/${profiledTeam.id}/chat`, {
      method: 'POST', body: { message: '@甲 开始学习' },
    }, 200, () => {
      const payloadText = JSON.stringify(localCalls[0] || {})
      return payloadText.includes('主动回忆') && payloadText.includes('三遍复述')
    })
    await localRequest('/api/config', { method: 'PUT', body: { prefs: { studyMethods: [], customMethods: [] } } })

    localCalls.length = 0
    let snapshotAtProvider = null
    let notifyProviderStarted
    let releaseProvider
    const providerStarted = new Promise((resolve) => { notifyProviderStarted = resolve })
    const providerGate = new Promise((resolve) => { releaseProvider = resolve })
    respondLocally = async () => ({ status: 503, text: '本地 provider 故障' })
    onLocalProvider = async () => {
      snapshotAtProvider = JSON.parse(readFileSync(teamsFile, 'utf8'))
      notifyProviderStarted()
      await providerGate
    }
    const failureTeam = await createLocalTeam('本地故障团', [member('failure-a', '甲')])
    const failurePath = `/api/teams/${failureTeam.id}/chat`
    const pendingFailure = localRequest(failurePath, { method: 'POST', body: { memberId: 'failure-a', message: '故障也要保存' } })
    await waitFor(providerStarted, 'local failing provider')
    const duringFailure = await localRequest(failurePath)
    releaseProvider()
    const failureResponse = await pendingFailure
    const afterFailure = await localRequest(failurePath)
    const persistedUser = (doc) => (doc.chats || []).flatMap((chat) => chat.messages)
      .some((message) => message.role === 'user' && message.content === '故障也要保存')
    results.push({
      name: 'local user message is persisted before a failing provider call',
      status: failureResponse.status,
      expected: 200,
      ok: persistedUser(snapshotAtProvider) && duringFailure.data.chat.messages.some((message) => message.role === 'user' && message.content === '故障也要保存')
        && failureResponse.data.messages.some((message) => message.role === 'user')
        && failureResponse.data.messages.some((message) => message.role === 'system' && message.content.includes('调用失败'))
        && afterFailure.data.chat.messages.some((message) => message.role === 'user' && message.content === '故障也要保存')
        && afterFailure.data.chat.messages.some((message) => message.role === 'system' && message.content.includes('调用失败')),
      data: failureResponse.status === 200 ? undefined : failureResponse.data,
    })
    onLocalProvider = async () => {}

    localCalls.length = 0
    respondLocally = async ({ messages }) => {
      const prompt = String(messages?.find((message) => message.role === 'user')?.content || '')
      if (prompt.includes('以「甲」')) return { status: 503, text: '甲暂时不可用' }
      return { text: '乙已基于原任务兜底回答' }
    }
    const fallbackTeam = await createLocalTeam('本地兜底团', [member('fallback-a', '甲'), member('fallback-b', '乙')], 'fallback-b')
    await localCheck('local failed member falls back to the lead', `/api/teams/${fallbackTeam.id}/chat`, {
      method: 'POST', body: { memberId: 'fallback-a', message: '请核查' },
    }, 200, (data) => data.messages.some((message) => message.memberId === 'fallback-b'
      && message.name.includes('主 agent 兜底') && message.content.includes('乙已基于原任务兜底回答'))
      && localCalls.length === 2)

    localCalls.length = 0
    respondLocally = async ({ messages }) => {
      const system = (messages || []).find((message) => message.role === 'system')?.content || ''
      const prompt = String(messages?.find((message) => message.role === 'user')?.content || '')
      if (system.includes('调度器')) return { text: '{"agents":["m1"]}' }
      if (prompt.includes('以「甲」')) return { text: '@乙 @丙 请分别补充' }
      if (prompt.includes('以「乙」')) return { text: '@丁 请补充' }
      if (prompt.includes('以「丙」')) return { text: '@乙 请补充' }
      return { text: '不应进入第二轮交接' }
    }
    const handoffTeam = await createLocalTeam('本地交接团', [member('handoff-a', '甲'), member('handoff-b', '乙'), member('handoff-c', '丙'), member('handoff-d', '丁')])
    await localCheck('local member handoffs stop after one bounded round', `/api/teams/${handoffTeam.id}/chat`, {
      method: 'POST', body: { message: '请团队协作' },
    }, 200, (data) => {
      const speakers = localCalls.filter((call) => !call.messages.some((message) => message.role === 'system' && message.content.includes('调度器')))
        .map((call) => String(call.messages?.find((message) => message.role === 'user')?.content || '').match(/以「([^」]+)」/)?.[1])
      return speakers.length === 3 && speakers[0] === '甲' && speakers[1] === '乙' && speakers[2] === '丙'
        && data.messages.filter((message) => message.role === 'member').map((message) => message.memberId).join(',') === 'handoff-a,handoff-b,handoff-c'
    })

    localCalls.length = 0
    let concurrentMemberCalls = 0
    let notifyLocalBothStarted
    let releaseLocalRuns
    const localBothStarted = new Promise((resolve) => { notifyLocalBothStarted = resolve })
    const localRunGate = new Promise((resolve) => { releaseLocalRuns = resolve })
    respondLocally = async ({ messages }) => {
      const prompt = String(messages?.find((message) => message.role === 'user')?.content || '')
      concurrentMemberCalls += 1
      if (concurrentMemberCalls === 2) notifyLocalBothStarted()
      await localRunGate
      const currentMessage = prompt.slice(prompt.lastIndexOf('用户刚刚说：'))
      return { text: currentMessage.includes('消息甲') ? '甲的第一条回答' : '甲的第二条回答' }
    }
    const concurrentTeam = await createLocalTeam('本地并发团', [member('concurrent-a', '甲')])
    const concurrentPath = `/api/teams/${concurrentTeam.id}/chat`
    const pendingLocalChats = [
      localRequest(concurrentPath, { method: 'POST', body: { message: '@甲 消息甲' } }),
      localRequest(concurrentPath, { method: 'POST', body: { message: '@甲 消息乙' } }),
    ]
    await waitFor(localBothStarted, 'local concurrent team chats')
    releaseLocalRuns()
    const concurrentResponses = await Promise.all(pendingLocalChats)
    const concurrentChat = await localRequest(concurrentPath)
    const messages = concurrentChat.data.chat.messages
    results.push({
      name: 'local serialized team chat mutations preserve concurrent turns',
      status: concurrentResponses[0].status,
      expected: 200,
      ok: concurrentResponses.every((response) => response.status === 200)
        && messages.some((message) => message.role === 'user' && message.content === '@甲 消息甲')
        && messages.some((message) => message.role === 'user' && message.content === '@甲 消息乙')
        && messages.some((message) => message.content === '甲的第一条回答')
        && messages.some((message) => message.content === '甲的第二条回答'),
      data: concurrentResponses.every((response) => response.status === 200) ? undefined : concurrentResponses.map((response) => response.data),
    })
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      await exited
    }
    await new Promise((resolve) => providerServer.close(resolve))
    rmSync(dataDir, { recursive: true, force: true })
  }
}

// 自适应路径：到期/薄弱/转化/新材料四类步骤由真实闪卡与笔记状态推出
{
  const now = new Date('2026-11-24T10:00:00Z')
  const dueCardPath = buildPath({
    cards: [
      { id: 'a', tags: ['高数'], notePath: '数学/极限.md', srs: { due: '2026-11-20', lapses: 3, reps: 5 } },
      { id: 'b', tags: ['高数'], notePath: '数学/极限.md', srs: { due: '2026-11-30', lapses: 2, reps: 4 } },
    ],
    notes: [{ path: '化学/键.md', title: '化学键', mtime: '2026-11-23T00:00:00Z' }],
  }, now)
  const review = dueCardPath.steps.find((s) => s.kind === 'review')
  const teach = dueCardPath.steps.find((s) => s.kind === 'teach')
  const consolidate = dueCardPath.steps.find((s) => s.kind === 'consolidate')
  results.push({
    name: 'adaptive path review + teach + consolidate',
    status: 200,
    expected: 200,
    ok: review?.action?.payload?.topic === '高数'
      && review?.action?.view === 'cards'
      && teach?.topic === '高数'
      && teach?.action?.view === 'chat'
      && consolidate?.action?.payload?.generateFor === '化学/键.md'
      && consolidate?.action?.view === 'cards',
  })
  results.push({
    name: 'adaptive path mastery floors at zero',
    status: 200,
    expected: 200,
    ok: dueCardPath.topics.every((t) => t.mastery >= 0 && t.mastery <= 1) && dueCardPath.summary.due === 1,
  })
  const calmPath = buildPath({
    cards: [{ id: 'c', tags: ['物理'], srs: { due: '2026-12-30', lapses: 0, reps: 6 } }],
    notes: [],
  }, now)
  results.push({ name: 'adaptive path no due means no review step', status: 200, expected: 200, ok: !calmPath.steps.some((s) => s.kind === 'review') && calmPath.summary.mastered === 1 })
  const bootstrap = buildPath({ cards: [], notes: [] }, now)
  results.push({ name: 'adaptive path bootstrap on empty library', status: 200, expected: 200, ok: bootstrap.steps.length === 1 && bootstrap.steps[0].kind === 'bootstrap' && bootstrap.steps[0].action.view === 'vault' })
}

// 服务端文献快照集成回归测试在下方独立执行。
{
  const { bindEvidenceRecords } = await import('../functions/research.mjs')
  const bound = await bindEvidenceRecords([
    { title: 'A client forged title', doi: '10.1234/verified', abstract: 'Client abstract' },
    { title: 'Unverified paper', abstract: 'Client-only abstract' },
  ], { ownerId: 'missing-binding-owner' })
  results.push({
    name: 'evidence binding rejects client records without snapshot IDs',
    status: 200,
    expected: 200,
    ok: bound.status === 'insufficient_evidence' && bound.items.length === 0,
  })
  const mismatch = await bindEvidenceRecords([{ title: 'A verified study', doi: '10.9999/forged' }], { ownerId: 'missing-binding-owner' })
  results.push({
    name: 'evidence binding rejects title match when requested DOI conflicts',
    status: 200, expected: 200,
    ok: mismatch.status === 'insufficient_evidence' && mismatch.items.length === 0,
  })
  const insufficient = await bindEvidenceRecords([{ title: 'Invented paper', abstract: 'Invented result' }], { ownerId: 'missing-binding-owner' })
  results.push({
    name: 'evidence binding returns insufficient_evidence when nothing verifies',
    status: 200,
    expected: 200,
    ok: insufficient.status === 'insufficient_evidence' && insufficient.items.length === 0,
  })
}

// 服务端文献快照：搜索签发 ID，摘要生成只解析当前 owner 的服务端记录。
{
  const researchRows = []
  const researchDb = { from: (table) => new Query(researchRows).from(table) }
  const modelCalls = []
  const researchHandle = application({
    db: researchDb,
    requireUser: (ctx) => ctx.user,
    BackendError: class BackendError extends Error {},
    getEnv: () => '',
    callProvider: async (profile, options) => {
      modelCalls.push({ profile, options })
      return '## 证据表\n\n仅基于服务端快照。'
    },
  })
  const researchRequest = async (path, { user, method = 'GET', body } = {}) => {
    const response = await researchHandle({
      user,
      request: new Request(`https://example.test/functions/v1/app${path}`, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    })
    return { status: response.status, data: await response.json() }
  }
  const ownerA = { id: 'research-owner-a', name: 'Owner A' }
  const ownerB = { id: 'research-owner-b', name: 'Owner B' }
  for (const user of [ownerA, ownerB]) {
    const saved = await researchRequest('/api/config', {
      user,
      method: 'PUT',
      body: { profiles: [{ id: 'research-profile', name: 'Research', type: 'openai', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'test-only', model: 'test-model' }] },
    })
    assert.equal(saved.status, 200, JSON.stringify(saved.data))
  }

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => String(url).startsWith('https://api.crossref.org/works?')
    ? new Response(JSON.stringify({ message: { items: [{
      DOI: '10.1234/snapshot-bound',
      title: ['Snapshot bound study'],
      abstract: '<p>Canonical server abstract</p>',
      URL: 'https://doi.org/10.1234/snapshot-bound',
      issued: { 'date-parts': [[2025]] },
    }] } }), { status: 200 })
    : new Response('unavailable', { status: 503 })

  try {
    const searched = await researchRequest('/api/research/search?q=snapshot%20bound&limit=1', { user: ownerA })
    const item = searched.data.results?.[0]
    results.push({
      name: 'research search issues owner-scoped snapshot and per-result IDs',
      status: searched.status,
      expected: 200,
      ok: /^[A-Za-z0-9_-]{24}$/.test(searched.data.snapshotId)
        && /^[A-Za-z0-9_-]{22}$/.test(item?.resultId),
      data: searched.data,
    })

    const summarize = async (user, result) => {
      modelCalls.length = 0
      return researchRequest('/api/research/summarize', { user, method: 'POST', body: { q: 'snapshot bound', results: [result] } })
    }
    const valid = await summarize(ownerA, { ...item, abstract: 'Client forged abstract' })
    results.push({
      name: 'research summary resolves canonical snapshot evidence and ignores client abstract',
      status: valid.status,
      expected: 200,
      ok: valid.data.evidenceStatus === 'sufficient' && modelCalls.length === 1
        && modelCalls[0].options.messages[0].content.includes('Canonical server abstract')
        && !modelCalls[0].options.messages[0].content.includes('Client forged abstract')
        && valid.data.items[0]?.snapshotId === searched.data.snapshotId
        && valid.data.items[0]?.resultId === item.resultId,
      data: valid.data,
    })

    const restartedResearchHandle = application({
      db: researchDb,
      requireUser: (ctx) => ctx.user,
      BackendError: class BackendError extends Error {},
      getEnv: () => '',
      callProvider: async (profile, options) => {
        modelCalls.push({ profile, options })
        return '## 证据表\n\n仅基于服务端快照。'
      },
    })
    modelCalls.length = 0
    const persistedSnapshotRow = researchRows.find((row) => String(row.doc_key || '').startsWith('research-snapshots:'))
    const restartedResponse = await restartedResearchHandle({
      user: ownerA,
      request: new Request('https://example.test/functions/v1/app/api/research/summarize', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: 'snapshot bound', results: [item] }),
      }),
    })
    const restartedData = await restartedResponse.json()
    results.push({
      name: 'research snapshot survives application restart through cloud document persistence',
      status: restartedResponse.status,
      expected: 200,
      ok: Boolean(persistedSnapshotRow?.content?.snapshots?.length)
        && restartedData.evidenceStatus === 'sufficient' && modelCalls.length === 1
        && modelCalls[0].options.messages[0].content.includes('Canonical server abstract'),
      data: restartedData,
    })

    const crossOwner = await summarize(ownerB, item)
    results.push({
      name: 'research summary rejects another owner snapshot without model call',
      status: crossOwner.status,
      expected: 200,
      ok: crossOwner.data.evidenceStatus === 'insufficient_evidence' && modelCalls.length === 0,
      data: crossOwner.data,
    })

    modelCalls.length = 0
    const mixed = await researchRequest('/api/research/summarize', {
      user: ownerA, method: 'POST', body: { q: 'snapshot bound', results: [item, { title: 'Unbound study' }] },
    })
    results.push({
      name: 'research summary rejects a mixed valid and forged batch without model call',
      status: mixed.status,
      expected: 200,
      ok: mixed.data.evidenceStatus === 'insufficient_evidence' && mixed.data.items.length === 0
        && modelCalls.length === 0,
      data: mixed.data,
    })

    const alteredSnapshotId = `${searched.data.snapshotId[0] === 'A' ? 'B' : 'A'}${searched.data.snapshotId.slice(1)}`
    const alteredResultId = `${item.resultId[0] === 'A' ? 'B' : 'A'}${item.resultId.slice(1)}`
    const invalidCases = [
      ['forged snapshot ID', { ...item, snapshotId: 'A'.repeat(24) }],
      ['forged result ID', { ...item, resultId: 'B'.repeat(22) }],
      ['tampered snapshot ID', { ...item, snapshotId: alteredSnapshotId }],
      ['tampered result ID', { ...item, resultId: alteredResultId }],
      ['missing snapshot IDs', { title: item.title, doi: item.doi, abstract: 'Client-only abstract' }],
      ['missing result ID', { ...item, resultId: '' }],
      ['tampered DOI', { ...item, doi: '10.9999/forged' }],
      ['tampered title', { ...item, title: 'Forged study title' }],
      ['tampered URL', { ...item, url: 'https://evil.example/paper' }],
    ]
    for (const [name, result] of invalidCases) {
      const response = await summarize(ownerA, result)
      results.push({
        name: `research summary rejects ${name} without model call`,
        status: response.status,
        expected: 200,
        ok: response.data.evidenceStatus === 'insufficient_evidence' && modelCalls.length === 0,
        data: response.data,
      })
    }

    await researchRequest('/api/vault/note', {
      user: ownerA, method: 'PUT', body: { path: 'evidence/local-note.md', content: '# Local evidence\n\nCanonical server abstract is recorded in my note.' },
    })
    const supportedClaim = await researchRequest('/api/evidence/claims', {
      user: ownerA, method: 'POST', body: { claims: [{ text: 'Canonical server abstract', ...item }] },
    })
    const unsupportedClaim = await researchRequest('/api/evidence/claims', {
      user: ownerA, method: 'POST', body: { claims: [{ text: 'An unrelated causal conclusion', ...item }] },
    })
    const ownerNoteClaim = await researchRequest('/api/evidence/claims', {
      user: ownerA, method: 'POST', body: {
        claims: [{ text: 'Canonical server abstract', notePath: 'evidence/local-note.md' }],
        notes: [{ path: 'evidence/local-note.md', content: 'Client forged support' }],
      },
    })
    const crossOwnerNoteClaim = await researchRequest('/api/evidence/claims', {
      user: ownerB, method: 'POST', body: { claims: [{ text: 'Canonical server abstract', notePath: 'evidence/local-note.md' }] },
    })
    results.push({
      name: 'authenticated claim endpoint uses canonical abstracts and owner notes, rejecting unsupported content',
      status: supportedClaim.status,
      expected: 200,
      ok: supportedClaim.status === 200 && supportedClaim.data.results[0]?.validation === 'public_abstract_text'
        && unsupportedClaim.data.status === 'insufficient_evidence' && unsupportedClaim.data.results[0]?.validation === 'content_unverified'
        && ownerNoteClaim.data.results[0]?.validation === 'local_note_text'
        && ownerNoteClaim.data.results[0]?.matchedText.includes('Canonical server abstract')
        && crossOwnerNoteClaim.data.status === 'insufficient_evidence',
      data: { supportedClaim, unsupportedClaim, ownerNoteClaim, crossOwnerNoteClaim },
    })

    const originalRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto)
    globalThis.crypto.getRandomValues = (bytes) => {
      if (bytes.byteLength === 18) throw new Error('snapshot signing unavailable')
      return originalRandomValues(bytes)
    }
    try {
      modelCalls.length = 0
      const unboundSearch = await researchRequest('/api/research/search?q=snapshot%20unavailable&limit=1', { user: ownerA })
      const queryOnlySummary = await researchRequest('/api/research/summarize', {
        user: ownerA, method: 'POST', body: { q: 'snapshot unavailable', limit: 1 },
      })
      results.push({
        name: 'research summary without a server snapshot never calls the model',
        status: queryOnlySummary.status,
        expected: 200,
        ok: unboundSearch.status === 200 && unboundSearch.data.results.length === 1
          && unboundSearch.data.snapshotStatus === 'unavailable' && !unboundSearch.data.snapshotId
          && !unboundSearch.data.results[0].resultId
          && queryOnlySummary.data.evidenceStatus === 'insufficient_evidence' && modelCalls.length === 0,
        data: queryOnlySummary.data,
      })
    } finally {
      globalThis.crypto.getRandomValues = originalRandomValues
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

// 外链核验不得访问私网，也不得自动跟随未经复核的重定向。
{
  const researchRows = []
  const researchDb = { from: (table) => new Query(researchRows).from(table) }
  const evidenceHandle = application({
    db: researchDb,
    requireUser: (ctx) => ctx.user,
    BackendError: class BackendError extends Error {},
    getEnv: () => '',
    callProvider: async () => 'unused',
  })
  const originalFetch = globalThis.fetch
  try {
    let fetchCalls = 0
    globalThis.fetch = async () => { fetchCalls += 1; return new Response('', { status: 200 }) }
    const blocked = await evidenceHandle({
      user: { id: 'evidence-owner' },
      request: new Request('https://example.test/functions/v1/app/api/evidence/check', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ urls: ['http://127.0.0.1:8787/private', 'http://169.254.169.254/latest', 'https://doi.org.evil.example/paper'] }),
      }),
    })
    const blockedData = await blocked.json()
    results.push({
      name: 'evidence check blocks private and spoofed hosts before fetch', status: blocked.status, expected: 200,
      ok: fetchCalls === 0 && blockedData.results.length === 3 && blockedData.results.every((item) => !item.ok),
      data: blockedData,
    })

    fetchCalls = 0
    globalThis.fetch = async (_url, options) => {
      fetchCalls += 1
      return new Response('', { status: 302, headers: { location: 'http://127.0.0.1:8787/private' } })
    }
    const redirected = await evidenceHandle({
      user: { id: 'evidence-owner' },
      request: new Request('https://example.test/functions/v1/app/api/evidence/check', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ urls: ['https://doi.org/10.1234/redirect'] }),
      }),
    })
    const redirectedData = await redirected.json()
    results.push({
      name: 'evidence check rejects redirects to private addresses', status: redirected.status, expected: 200,
      ok: fetchCalls <= 1 && !redirectedData.results[0].ok && /重定向|私网|保留地址|不允许|端口/.test(redirectedData.results[0].error || ''),
      data: redirectedData,
    })
  } finally {
    globalThis.fetch = originalFetch
  }
}

// 本地模式与云端使用同样的服务端快照绑定合同。
{
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const localResearch = require('../server/research.js')
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => String(url).startsWith('https://api.crossref.org/works?')
    ? new Response(JSON.stringify({ message: { items: [{
      DOI: '10.1234/local-bound', title: ['Local bound study'], abstract: '<p>Local canonical abstract</p>',
      URL: 'https://doi.org/10.1234/local-bound', issued: { 'date-parts': [[2025]] },
    }] } }), { status: 200 })
    : new Response('unavailable', { status: 503 })
  try {
    const ownerId = 'local-research-owner'
    const searched = await localResearch.search({ ownerId, query: 'local bound', limit: 1 })
    const item = searched.results[0]
    const bound = await localResearch.bindEvidenceRecords([{ ...item, abstract: 'Client forged abstract' }], { ownerId })
    const missing = await localResearch.bindEvidenceRecords([{ title: item.title, doi: item.doi }], { ownerId })
    const missingResult = await localResearch.bindEvidenceRecords([{ ...item, resultId: '' }], { ownerId })
    const mixed = await localResearch.bindEvidenceRecords([item, { title: 'Unbound local study' }], { ownerId })
    results.push({
      name: 'local literature binding resolves canonical snapshot evidence',
      status: 200,
      expected: 200,
      ok: bound.status === 'sufficient' && bound.items[0].abstract === 'Local canonical abstract'
        && bound.items[0].snapshotId === searched.snapshotId && bound.items[0].resultId === item.resultId,
    })
    results.push({
      name: 'local literature binding rejects missing snapshot IDs',
      status: 200,
      expected: 200,
      ok: missing.status === 'insufficient_evidence' && missing.items.length === 0,
    })
    results.push({
      name: 'local literature binding rejects missing result IDs',
      status: 200,
      expected: 200,
      ok: missingResult.status === 'insufficient_evidence' && missingResult.items.length === 0,
    })
    results.push({
      name: 'local literature binding rejects mixed valid and forged batches',
      status: 200,
      expected: 200,
      ok: mixed.status === 'insufficient_evidence' && mixed.items.length === 0,
    })
  } finally {
    globalThis.fetch = originalFetch
  }
}

// 前端请求与上下文块保留服务端签发的证据 ID，不依赖调用方额外改写结果。
{
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window')
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  globalThis.window = { location: { protocol: 'https:', hostname: 'example.test', search: '' } }
  try {
    const research = await import('../app/src/lib/research.js')
    const snapshotId = 'A'.repeat(24)
    const resultId = 'B'.repeat(22)
    const item = { title: 'Bound study', doi: '10.1234/bound', url: 'https://doi.org/10.1234/bound', resultId }
    globalThis.fetch = async () => new Response(JSON.stringify({ snapshotId, results: [item] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
    const searched = await research.searchResearch({ q: 'bound' })
    results.push({
      name: 'research client carries snapshot ID on every result',
      status: 200,
      expected: 200,
      ok: searched.results[0].snapshotId === snapshotId && searched.results[0].resultId === resultId,
    })

    let summaryBody = null
    globalThis.fetch = async (_url, options) => {
      summaryBody = JSON.parse(options.body)
      return new Response(JSON.stringify({ text: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    await research.summarizeResearch({ q: 'bound', snapshotId, results: [{ title: item.title, resultId }] })
    results.push({
      name: 'research summary client sends snapshot and result bindings',
      status: 200,
      expected: 200,
      ok: summaryBody?.snapshotId === snapshotId && summaryBody.results[0].snapshotId === snapshotId
        && summaryBody.results[0].resultId === resultId,
    })

    const block = research.buildContextBlock({ query: 'bound', snapshotId, results: [item] })
    results.push({
      name: 'research context block preserves server evidence IDs',
      status: 200,
      expected: 200,
      ok: block.includes(snapshotId) && block.includes(resultId),
    })
  } finally {
    globalThis.fetch = originalFetch
    if (hadWindow) globalThis.window = originalWindow
    else delete globalThis.window
  }
}

// 画布双链：双向关系、可读标签、手工关系不因自动整理而丢失
{
  const { syncBidirectionalEdges, normalizeCanvasDocument, fitCanvasView, syncCanvasNotes } = await import('../app/src/lib/canvas-graph.js')
  const nodes = [
    { id: 'a', kind: 'note', title: '甲', body: '关联 [[乙]]' },
    { id: 'b', kind: 'note', title: '乙', body: '没有反向链接' },
  ]
  const edges = syncBidirectionalEdges([{ id: 'manual', from: 'a', to: 'b', label: '支持', bidirectional: true }], nodes)
  results.push({
    name: 'canvas links are bidirectional and labeled',
    status: 200,
    expected: 200,
    ok: edges.some((e) => e.from === 'a' && e.to === 'b' && e.label === '支持')
      && edges.some((e) => e.from === 'b' && e.to === 'a' && e.label === '支持'),
  })
  const relinked = syncBidirectionalEdges(edges, [{ ...nodes[0], body: '已移除链接' }, nodes[1]])
  results.push({
    name: 'canvas preserves manual relations while removing stale automatic links',
    status: 200,
    expected: 200,
    ok: relinked.length === 2 && relinked.every((e) => e.manual === true),
  })
  const safe = normalizeCanvasDocument({ nodes: null, edges: [{ from: 'missing' }], view: { zoom: 'bad' } })
  results.push({
    name: 'canvas client normalization rejects malformed data',
    status: 200, expected: 200,
    ok: safe.nodes.length === 0 && safe.edges.length === 0 && safe.view.zoom === 1,
  })
  const fitted = fitCanvasView([{ id: 'a', x: 1000, y: 500, w: 224 }, { id: 'b', x: 1400, y: 900, w: 224 }], { width: 800, height: 600 })
  results.push({
    name: 'canvas fit uses supplied arranged nodes and persists bounded view',
    status: 200, expected: 200,
    ok: fitted.zoom > 0 && fitted.x < 0 && fitted.y < 0 && Number.isFinite(fitted.x) && fitted.zoom <= 1.4,
  })
  const synchronized = syncCanvasNotes(
    [{ id: 'old', kind: 'note', path: '旧.md', title: '旧标题', body: '[[乙]]', x: 10, y: 20 }, { id: 'other', kind: 'text', title: '保留', x: 50, y: 60 }],
    [{ path: '新.md', title: '新标题', content: '没有链接', links: [] }],
  )
  results.push({
    name: 'canvas notes follow authoritative rename content and deletion',
    status: 200, expected: 200,
    ok: synchronized.nodes.length === 2 && synchronized.nodes[0].path === '新.md'
      && synchronized.nodes[0].body === '没有链接' && synchronized.nodes[0].x === 10
      && synchronized.edges.length === 0 && synchronized.nodes[1].kind === 'text',
  })
}

// 文档导入：解析器 text 合同不能被消费端再次误判，坏文件不能拖垮整批导入
{
  const { planDocumentImports } = await import('../app/src/lib/parse-file.js')
  const planned = planDocumentImports([
    { name: '课本.pdf', parsed: { text: '第一章 极限', kind: 'pdf', truncated: false } },
    { name: '扫描页.pdf', parsed: { text: '', kind: 'pdf', truncated: false } },
    { name: '损坏.docx', parsed: null, error: '文件损坏' },
    { name: '讲义.txt', parsed: { text: '纯文本讲义', kind: 'text', truncated: false } },
  ])
  results.push({
    name: 'document imports use parsed text and isolate failures',
    status: 200, expected: 200,
    ok: planned.imports.length === 2 && planned.imports[0].name === '课本.pdf'
      && planned.imports[0].content === '第一章 极限' && planned.skipped.length === 2
      && planned.skipped.some((item) => item.reason.includes('没有可提取文本'))
      && planned.skipped.some((item) => item.reason.includes('文件损坏')),
  })
}

// 画布持久化：关系标注、视图与损坏输入必须安全规范化
{
  const { normalizeCanvas } = await import('../functions/canvas.mjs')
  const normalized = normalizeCanvas({
    nodes: [
      { id: 'a', title: '甲', x: 20, y: 30 },
      { id: 'b', title: '乙', x: 40, y: 50 },
      null,
      { id: 'a', title: '重复节点' },
    ],
    edges: [
      { id: 'e', from: 'a', to: 'b', label: '支持', type: 'evidence', note: '有出处', manual: true, auto: false, bidirectional: true },
      { id: 'bad', from: 'a', to: 'missing' },
    ],
    view: { x: -120, y: 80, zoom: 99 },
  })
  results.push({
    name: 'canvas persistence preserves annotated bidirectional relations',
    status: 200, expected: 200,
    ok: normalized.nodes.length === 2 && normalized.edges.length === 2
      && normalized.edges.every((edge) => edge.label === '支持' && edge.type === 'evidence')
      && normalized.edges.every((edge) => edge.note === '有出处' && edge.manual === true)
      && normalized.edges.every((edge) => edge.bidirectional === true) && normalized.view.zoom === 2.5,
  })
  const longBody = `${'正文'.repeat(1200)} [[乙]]`
  const full = normalizeCanvas({ nodes: [{ id: 'a', title: '甲', body: longBody, links: [{ target: '乙', resolvedPath: '乙.md' }] }, { id: 'b', title: '乙' }] })
  results.push({
    name: 'canvas persistence retains long note bodies and authoritative links',
    status: 200, expected: 200,
    ok: full.nodes[0].body === longBody && full.nodes[0].links[0].resolvedPath === '乙.md',
  })
  const malformed = normalizeCanvas({ nodes: { bad: true }, edges: 'bad', view: null })
  results.push({
    name: 'canvas normalization tolerates malformed legacy data',
    status: 200, expected: 200,
    ok: Array.isArray(malformed.nodes) && malformed.nodes.length === 0
      && Array.isArray(malformed.edges) && malformed.view.zoom === 1,
  })
}

// 导出：Markdown 转义、DOC 兼容文档与打印 PDF 都使用同一安全内容模型
{
  const { buildExportDocument } = await import('../app/src/lib/exporters.js')
  const html = buildExportDocument({ title: '研究 <结论>', markdown: '# 标题\n\n<script>alert(1)</script>\n\n**证据**' })
  results.push({
    name: 'exports escape user HTML and preserve Markdown structure',
    status: 200,
    expected: 200,
    ok: html.includes('研究 &lt;结论&gt;') && html.includes('<h1>标题</h1>')
      && html.includes('<strong>证据</strong>') && !html.includes('<script>alert(1)</script>'),
  })
}

// 联网工具 / GitHub 技能发现：路由、白名单与解析（mock 外部网络，不打真实站点）
{
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const value = String(url)
    if (value.includes('so.com/s')) {
      return new Response('<h3><a href="https://example.org/paper">间隔复习 研究</a></h3><p class="res-desc">关于间隔复习的公开研究摘要</p>', {
        status: 200, headers: { 'content-type': 'text/html' },
      })
    }
    if (value.includes('bing.com/search')) {
      return new Response('<li class="b_algo"><h2><a href="https://example.org/paper">间隔复习 研究</a></h2><p>关于间隔复习的公开研究摘要</p></li>', {
        status: 200, headers: { 'content-type': 'text/html' },
      })
    }
    if (value.includes('/search/repositories')) {
      return new Response(JSON.stringify({
        items: [{
          full_name: 'owner/repo', name: 'repo', description: 'A study skill', html_url: 'https://github.com/owner/repo',
          stargazers_count: 12, license: { spdx_id: 'MIT' }, topics: ['study'], updated_at: '2026-01-01T00:00:00Z',
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (value.endsWith('/readme')) return new Response('# Repo\n\nUsage steps.', { status: 200 })
    throw new Error(`unexpected fetch ${value}`)
  }
  try {
    await check('web search returns sources', '/api/web/search', { user, method: 'POST', body: { query: '间隔复习' } }, 200, (d) => d.ok === true && d.results?.[0]?.url === 'https://example.org/paper')
    await check('web read blocks non-whitelisted host', '/api/web/read', { user, method: 'POST', body: { url: 'https://evil.example/secret' } }, 400, (d) => d.code === 'HOST_NOT_ALLOWED')
    await check('skill discovery returns installable candidates', '/api/skills/discover', { user, method: 'POST', body: { query: 'study skill' } }, 200, (d) => d.candidates?.length === 1 && d.candidates[0].install?.source === 'github' && d.candidates[0].stars === 12)
  } finally {
    globalThis.fetch = originalFetch
  }
}

await check('dream generates three verifiable hypotheses', '/api/dream', { user, method: 'POST', body: { seed: 'harness-dream', useModel: false } }, 200, (d) => d.hypotheses?.length === 3 && d.hypotheses.every((item) => item.sources?.length === 2 && item.experiment && item.query))

/* S13 查证者结构隔离：盖戳走独立会话，生成者草稿只留名字，写句柄为零。 */
const verifiedSources = [
  { id: 'v1', url: 'https://journals.elsevier.org/spacing-a', title: '间隔练习对保持率的影响 1', snippet: '实验表明间隔重复组的长期保持率约 82%，集中练习组约 57%，保持率提高约三成。', level: 'L1' },
  { id: 'v2', url: 'https://proceedings.acm.org/spacing-b', title: '间隔练习对保持率的影响 2', snippet: '实验表明间隔重复组的长期保持率约 81%，集中练习组约 57%，保持率提高约三成。', level: 'L1' },
  { id: 'v3', url: 'https://journals.plos.org/spacing-c', title: '间隔练习对保持率的影响 3', snippet: '实验表明间隔重复组的长期保持率约 80%，集中练习组约 57%，保持率提高约三成。', level: 'L2' },
]
await check('isolated verifier stamps a supported claim and self-proves zero ledger writes', '/api/verify/claim-package', {
  user, method: 'POST',
  body: { claim: '间隔重复能把长期保持率提高约三成', sources: verifiedSources, draft: '生成者草稿正文不该进入查证上下文', reasoning: '推理轨迹正文不该进入查证上下文' },
}, 200, (d) => d.ok === true && d.verdict === 'supported' && String(d.stamp?.signature?.value || '').length === 64
  && d.audit?.isolated === true && d.audit.ledgerWrites === 'none' && d.audit.writeHandles.length === 0
  && d.audit.requestGeneratorFields.includes('draft') && d.audit.requestGeneratorFields.includes('reasoning')
  && d.stamp.sources.every((item) => !item.snippet))
await check('unsupported claim is stamped but never passes', '/api/verify/claim-package', {
  user, method: 'POST', body: { claim: '每天喝三升红酒能治愈糖尿病', sources: [{ id: 'v0', url: 'https://blog.example.org/x', title: '个人博客', snippet: '我喝了三升红酒以后血糖正常了。', level: 'L2' }] },
}, 200, (d) => d.ok === false && d.pass === false && d.verdict !== 'supported' && Boolean(d.stamp?.id) && d.audit?.isolated === true)
await check('verifier refuses an empty claim without producing a stamp', '/api/verify/claim-package', { user, method: 'POST', body: { claim: '   ', sources: verifiedSources } }, 400, (d) => d.code === 'VERIFIER_EMPTY_CLAIM')
await check('verifier rejects a claim with no usable source text', '/api/verify/claim-package', { user, method: 'POST', body: { claim: '纯口头断言没有任何来源' } }, 200, (d) => d.ok === false && d.pass === false && d.stamp?.verdict === 'insufficient_provenance')
await check('verifier rejects a body without a claim', '/api/verify/claim-package', { user, method: 'POST', body: { sources: verifiedSources } }, 400, (d) => d.code === 'VERIFIER_EMPTY_CLAIM')

/* S12 单块重生成：只改排版沿用旧戳，新增事实原子必须重查。 */
const regenBase = [{ id: 'm1', role: 'user', content: '把这张图的说明改一下' }]
const blockOf = (md) => [{ id: 'p1', type: 'prose', md, evidence: '校内问卷' }]
const baseStamps = [{ text: '回收率为 82%', evidence: [{ id: 'e1' }] }, { text: '样本 240 例', evidence: [{ id: 'e1' }] }]
await check('first save of a generated UI has no previous version to reuse', '/api/conversations/c_regen', {
  user, method: 'POST',
  body: { messages: [...regenBase, { id: 'a1', role: 'assistant', courseDoc: { blocks: blockOf('回收率为 82%，样本 240 例。') }, meta: { stamps: baseStamps } }] },
}, 200, (d) => d.messages?.length === 2 && (d.regen === undefined || d.regen === null))
await check('cosmetic-only regeneration reuses the old stamps', '/api/conversations/c_regen', {
  user, method: 'POST',
  body: { messages: [...regenBase, { id: 'a1', role: 'assistant', courseDoc: { blocks: blockOf('回收率为 82%，样本 240 例。') }, meta: { stamps: baseStamps } }] },
}, 200, (d) => d.regen?.reusable === 1 && d.regen.mustReverify === 0 && d.regen.atomsAdded === 0 && d.regen.ok === true)
await check('regeneration that adds a number must be reverified', '/api/conversations/c_regen', {
  user, method: 'POST',
  body: { messages: [...regenBase, { id: 'a1', role: 'assistant', courseDoc: { blocks: blockOf('回收率为 82%，样本 240 例；其中女生 96 人。') }, meta: { stamps: baseStamps } }] },
}, 200, (d) => d.regen?.mustReverify === 1 && d.regen.atomsAdded >= 1 && d.regen.ok === false && /96/.test(d.regen.note))
await check('changing only the evidence source must be reverified', '/api/conversations/c_regen', {
  user, method: 'POST',
  body: { messages: [...regenBase, { id: 'a1', role: 'assistant', courseDoc: { blocks: [{ id: 'p1', type: 'prose', md: '回收率为 82%，样本 240 例；其中女生 96 人。', evidence: '换成班级台账' }] }, meta: { stamps: baseStamps } }] },
}, 200, (d) => d.regen?.mustReverify === 1 && /来源/.test(d.regen.note))

/* S19 · 证据抽屉读侧：论断→来源→戳→决策回放，限流要能看见。 */
const stamped = await check('verify a claim and keep the stamp for the drawer', '/api/verify/claim-package', {
  user, method: 'POST', body: { claim: '间隔重复能把长期保持率提高约三成', sources: verifiedSources },
}, 200, (d) => d.ok === true && Boolean(d.stamp?.id))
await check('learning trace projects recorded observations', '/api/learning/trace', { user }, 200, (d) => d.surfaces?.length === 14 && d.digest?.total >= 2 && d.items?.length >= 1 && Boolean(d.items[0].surface))
await check('evidence trace replays the stamped claim', '/api/evidence/trace', {
  user, method: 'POST', body: { claim: '间隔重复能把长期保持率提高约三成', claimId: stamped?.claimId || stamped?.stamp?.claimId, stamps: [stamped?.stamp].filter(Boolean), evidence: [{ id: 'e-local', title: '校内问卷', url: 'https://forms.example.org/q', tier: 'L2', chars: 900 }] },
}, 200, (d) => d.ok === true && d.trace?.verdict === 'verified' && d.trace.stamps.length === 1 && d.trace.stamps[0].signatureOk === true && d.trace.sources.length >= 1 && d.digest.replay >= 1 && d.rate?.allowed === true)
await check('evidence trace refuses an empty claim', '/api/evidence/trace', { user, method: 'POST', body: { claim: '  ' } }, 400, (d) => d.code === 'NO_CLAIM')
for (let index = 0; index < 24; index += 1) {
  await check(`evidence trace rate limit downgrades (round ${index + 1})`, '/api/evidence/trace', { user, method: 'POST', body: { claim: '间隔重复能把长期保持率提高约三成' } }, 200, (d) => d.ok === true)
}
await check('evidence trace reports throttling as a visible downgrade', '/api/evidence/trace', { user, method: 'POST', body: { claim: '间隔重复能把长期保持率提高约三成' } }, 200, (d) => d.degraded === true && d.rate.allowed === false && d.trace === null && /每分钟/.test(d.note) && d.rate.retryAfterMs > 0)

/* S19 收尾：组装交付前自动盖戳，抽屉才不是只靠手点。 */
await check('assembly draft auto-stamps claims backed by source text', '/api/assembly/draft', {
  user, method: 'POST',
  body: {
    sections: [{ title: '回收率', claims: [{ text: '问卷回收率 82%，样本 240 例', evidence: ['e1'] }], draft: '本学期发放问卷 300 份，回收 246 份。' }],
    evidence: [{ id: 'e1', claim: '问卷回收率 82%，样本 240 例', title: '校内问卷', url: 'https://forms.example.org/q', tier: 'L2', fullText: '本学期发放问卷 300 份，实际回收 246 份，回收率 82%，其中有效样本 240 例。' }],
  },
}, 200, (d) => d.canDeliver === true && d.autoVerify?.stamped >= 1 && Array.isArray(d.stamps) && d.stamps.length >= 1)
await check('assembly draft skips claims with no source text', '/api/assembly/draft', {
  user, method: 'POST',
  body: { sections: [{ title: '裸断言', claims: [{ text: '这个方法显著提升成绩 30%' }], draft: '一句话结论。' }], evidence: [] },
}, 200, (d) => d.autoVerify && d.autoVerify.stamped === 0 && d.autoVerify.skipped >= 1 && d.autoVerify.skippedReasons.includes('no_source_text'))
/* S19 延伸：iframe 类界面统一向调度层申请额度——分流看能力、节流看档位。 */
await check('embed policy admits a surface and reports the routing mode', '/api/embed/policy', { user, method: 'POST', body: { action: 'acquire', surface: 'region', tier: 'standard' } }, 200, (d) => d.allowed === true && ['stream', 'poll'].includes(d.mode) && d.budget.concurrent === 3 && /真流|轮询|重连/.test(d.note))
await check('embed policy reuses the same surface without a new slot', '/api/embed/policy', { user, method: 'POST', body: { action: 'acquire', surface: 'region', tier: 'standard' } }, 200, (d) => d.allowed === true && d.reused === true && d.throttle.used >= 2)
await check('embed policy status counts what is open', '/api/embed/policy', { user, method: 'POST', body: { action: 'status', tier: 'standard' } }, 200, (d) => d.summary.active === 1 && d.summary.bySurface.region === 1)
await check('embed policy releases the slot', '/api/embed/policy', { user, method: 'POST', body: { action: 'release', surface: 'region' } }, 200, (d) => d.released === true && d.summary.active === 0)
await check('embed policy rejects an unknown surface instead of guessing', '/api/embed/policy', { user, method: 'POST', body: { action: 'acquire', surface: 'whatever' } }, 200, (d) => d.allowed === false && d.mode === 'degraded' && /未知的嵌入面/.test(d.reason))
await check('embed policy is honest about a missing budget tier', '/api/embed/policy', { user, method: 'POST', body: { action: 'acquire', surface: 'canvas', tier: 'nonsense' } }, 200, (d) => d.allowed === true && d.budget.concurrent === 3)

let failed = 0
for (const r of results) {
  if (!r.ok) failed += 1
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} (${r.status}/${r.expected})${r.ok ? '' : ' ' + JSON.stringify(r.data ?? null).slice(0, 500)}`)
}
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
