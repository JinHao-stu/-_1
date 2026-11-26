import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as createNetServer } from 'node:net'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { application } from '../functions/routes.mjs'
import { DOC_KEYS, writeDoc } from '../functions/cloud-docs.mjs'
import {
  normalizeSeedsDoc, normalizeProjectsDoc, buildWeeklyReview, validateCommitmentPatch,
  normalizeCommitmentDoc, seedNotePayload,
} from '../functions/growth.mjs'

// ---------------------------------------------------------------------------
// 内存版 Supabase 查询桩（与 dev/cloud-harness.mjs 同构，只覆盖本测试需要的表）
// ---------------------------------------------------------------------------
class Query {
  constructor(rows, table = '') {
    this.rows = rows
    this.table = table
    this.op = 'select'
    this.filters = []
    this.payload = null
    this.limitN = Infinity
  }

  from(table) { this.table = table; return this }
  select() { return this }
  eq(key, value) { this.filters.push([key, value]); return this }
  limit(n) { this.limitN = n; return this }
  insert(row) { this.op = 'insert'; this.payload = row; return this }
  insertIfAbsent(row) { this.op = 'insertIfAbsent'; this.payload = row; return this }
  update(patch) { this.op = 'update'; this.payload = patch; return this }

  run() {
    const match = (row) => this.filters.every(([key, value]) => row[key] === value)
    const primaryKeys = { coisle_docs: ['owner_id', 'doc_key'], coisle_api_usage: ['owner_id', 'period'] }
    const pk = primaryKeys[this.table]
    if (!pk) return { data: null, error: { code: 'unknown_table' } }
    if (this.op === 'select') {
      return { data: this.rows.filter(match).slice(0, this.limitN).map((row) => ({ ...row })), error: null }
    }
    if (this.op === 'insert' || this.op === 'insertIfAbsent') {
      const row = this.payload
      const exists = this.rows.some((item) => pk.every((key) => item[key] === row[key]))
      if (exists) {
        return this.op === 'insertIfAbsent' ? { data: [], error: null } : { data: null, error: { code: 'duplicate' } }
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
const db = { from: (table) => new Query(rows, table) }
const handle = application({
  db,
  requireUser: (ctx) => {
    if (!ctx.user) throw new Error('login_required')
    return ctx.user
  },
  BackendError: class BackendError extends Error {},
  getEnv: () => '',
})

const results = []
function record(name, ok, detail = null) {
  results.push({ name, ok, detail })
}
function ctx(path, { method = 'GET', body, user } = {}) {
  const request = new Request(`https://example.test/functions/v1/app${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { request, user }
}
async function call(path, opts, expected = 200) {
  const response = await handle(ctx(path, opts))
  let data = null
  try { data = await response.json() } catch { data = null }
  assert.equal(response.status, expected, `${path} expected ${expected}, got ${response.status}: ${JSON.stringify(data)?.slice(0, 300)}`)
  return data
}

const user = { id: 'growth-user' }

// 纯函数：校验与聚合的边界
{
  const tooLong = '字'.repeat(2001)
  assert.throws(() => validateCommitmentPatch({ level: 'loose' }), (err) => err.code === 'BAD_COMMITMENT')
  assert.throws(() => validateCommitmentPatch({ focusMinutes: 3 }), (err) => err.code === 'BAD_FOCUS_MINUTES')
  assert.deepEqual(validateCommitmentPatch({ level: 'strict', focusMinutes: 45 }), { level: 'strict', focusMinutes: 45 })
  const seeds = normalizeSeedsDoc({ items: [{ text: 'x'.repeat(5000) }, { text: '' }] })
  record('growth normalizers trim oversize seed text and drop empty seeds', seeds.items.length === 1 && seeds.items[0].text.length === 2000)
  const projects = normalizeProjectsDoc({ items: [{ title: '', depth: 'deep', status: 'lost', tasks: ['a', { text: 'b', done: true }] }] })
  record('growth project normalizer defaults depth/status and keeps tasks', projects.items[0].depth === 'study'
    && projects.items[0].status === 'active' && projects.items[0].tasks.length === 2 && tooLong.length === 2001)
  const note = seedNotePayload({ id: 's1', text: '一个想法', source: '对话' })
  record('seed note payload carries source and seed text', note.content.includes('一个想法') && note.content.includes('对话') && note.folder === '种子')
}

// ---------------------------------------------------------------------------
// 云函数路由
// ---------------------------------------------------------------------------
{
  const created = await call('/api/seeds', { user, method: 'POST', body: { text: '想弄懂贝叶斯更新', source: '读书' } })
  record('seed create returns seed and list', created.seed.text === '想弄懂贝叶斯更新'
    && created.items.length === 1 && created.seed.status === 'open' && created.seed.source === '读书')
  const seedId = created.seed.id

  await call('/api/seeds', { user, method: 'POST', body: { text: '字'.repeat(2001) } }, 400)
  record('seed create rejects text over 2000 chars', true)

  const patched = await call(`/api/seeds/${encodeURIComponent(seedId)}`, { user, method: 'PATCH', body: { status: 'archived' } })
  record('seed patch archives', patched.seed.status === 'archived')
  await call(`/api/seeds/${encodeURIComponent(seedId)}`, { user, method: 'PATCH', body: { status: 'lost' } }, 400)
  record('seed patch rejects unknown status', true)

  const reopened = await call(`/api/seeds/${encodeURIComponent(seedId)}`, { user, method: 'PATCH', body: { status: 'open' } })
  assert.equal(reopened.seed.status, 'open')

  const promotedNote = await call(`/api/seeds/${encodeURIComponent(seedId)}/promote`, { user, method: 'POST', body: { as: 'note', title: '贝叶斯笔记' } })
  record('seed promote to note writes vault note and marks seed', promotedNote.seed.promotedTo === promotedNote.note.path
    && promotedNote.seed.status === 'archived' && promotedNote.note.path.endsWith('.md'), promotedNote.note)
  const note = await call(`/api/vault/note?path=${encodeURIComponent(promotedNote.note.path)}`, { user })
  record('promoted note contains the seed text', note.content.includes('想弄懂贝叶斯更新'))
  await call(`/api/seeds/${encodeURIComponent(seedId)}/promote`, { user, method: 'POST', body: { as: 'note' } }, 409)
  record('seed promote twice is rejected', true)

  const second = await call('/api/seeds', { user, method: 'POST', body: { text: '把光合作用讲清楚' } })
  const promotedProject = await call(`/api/seeds/${encodeURIComponent(second.seed.id)}/promote`, {
    user, method: 'POST', body: { as: 'project', title: '光合作用项目', question: '光反应与暗反应如何衔接？' },
  })
  record('seed promote to project creates project and links seed', promotedProject.project.title === '光合作用项目'
    && promotedProject.project.question === '光反应与暗反应如何衔接？'
    && promotedProject.project.depth === 'study' && promotedProject.project.seedId === second.seed.id
    && promotedProject.seed.promotedTo === promotedProject.project.id)
  const projectId = promotedProject.project.id

  const projectList = await call('/api/projects', { user })
  record('project list includes promoted project', projectList.items.some((item) => item.id === projectId))

  const withTask = await call(`/api/projects/${encodeURIComponent(projectId)}`, { user, method: 'PATCH', body: { addTask: '画出光反应流程图' } })
  const taskId = withTask.project.tasks[0].id
  const withClaim = await call(`/api/projects/${encodeURIComponent(projectId)}`, { user, method: 'PATCH', body: { addClaim: 'ATP 主要在光反应产生' } })
  const claimId = withClaim.project.claims[0].id
  const toggled = await call(`/api/projects/${encodeURIComponent(projectId)}`, {
    user, method: 'PATCH', body: { task: { id: taskId, done: true }, claim: { id: claimId, status: 'supported' }, status: 'done' },
  })
  record('project patch toggles task, claim and status', toggled.project.tasks[0].done === true
    && toggled.project.claims[0].status === 'supported' && toggled.project.status === 'done')
  await call(`/api/projects/${encodeURIComponent(projectId)}`, { user, method: 'PATCH', body: { depth: 'deep' } }, 400)
  record('project patch rejects unknown depth', true)

  await call(`/api/projects/${encodeURIComponent(projectId)}`, { user, method: 'DELETE' })
  const afterDelete = await call('/api/projects', { user })
  record('project delete removes project', !afterDelete.items.some((item) => item.id === projectId))

  const third = await call('/api/seeds', { user, method: 'POST', body: { text: '临时种子' } })
  await call(`/api/seeds/${encodeURIComponent(third.seed.id)}`, { user, method: 'DELETE' })
  const seedsAfter = await call('/api/seeds', { user })
  record('seed delete removes seed', !seedsAfter.items.some((item) => item.id === third.seed.id))
  await call('/api/seeds/does-not-exist', { user, method: 'DELETE' }, 404)
  record('seed delete unknown id is 404', true)

  const events = await call('/api/events?since=0', { user })
  const types = new Set((events.events || []).map((event) => event.type))
  record('growth writes events to the ledger', ['seed.created', 'seed.promoted', 'project.created', 'project.updated', 'project.deleted', 'seed.deleted'].every((type) => types.has(type)), [...types])
}

// 周检：真实数据聚合
{
  const now = Date.now()
  const day = 24 * 60 * 60 * 1000
  const iso = (ms) => new Date(ms).toISOString()
  const weeklyUser = { id: 'weekly-user' }
  await writeDoc(db, weeklyUser.id, DOC_KEYS.vault, {
    notes: [
      { path: '甲.md', content: '# 甲\n\n#统计 #贝叶斯', mtime: now - day },
      { path: '乙.md', content: '# 乙\n\n#统计', mtime: now - 2 * day },
      { path: '旧.md', content: '# 旧\n\n#统计', mtime: now - 30 * day },
    ],
    trash: [],
  })
  await writeDoc(db, weeklyUser.id, DOC_KEYS.cards, {
    cards: [
      { id: 'c1', front: 'q1', back: 'a1', tags: ['贝叶斯'], srs: { due: iso(now - day) }, createdAt: iso(now - 3 * day), updatedAt: iso(now - day) },
      { id: 'c2', front: 'q2', back: 'a2', tags: ['统计'], srs: { due: iso(now + 3 * day) }, createdAt: iso(now - 3 * day), updatedAt: iso(now - day) },
    ],
    reviews: [
      { id: 'r1', cardId: 'c1', grade: 2, at: iso(now - day) },
      { id: 'r2', cardId: 'c2', grade: 1, at: iso(now - 2 * day) },
      { id: 'r3', cardId: 'c2', grade: 2, at: iso(now - 20 * day) },
    ],
  })
  const todayKey = (() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  const yesterdayKey = (() => {
    const d = new Date(now - day)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  await writeDoc(db, weeklyUser.id, DOC_KEYS.plan, {
    assignments: [
      { id: 'a1', title: '逾期作业', due: yesterdayKey, status: 'todo' },
      { id: 'a2', title: '完成作业', due: yesterdayKey, status: 'done' },
    ],
    todos: [{ id: 't1', text: '待办一', done: true }, { id: 't2', text: '待办二', done: false }],
    checkins: [{ id: 'k1', at: iso(now - day), mood: 'steady', note: '' }],
  })
  const weekly = await call('/api/review/weekly', { user: weeklyUser })
  record('weekly stats aggregate notes, reviews, due cards, todos, overdue and active days',
    weekly.stats.notesAdded === 2 && weekly.stats.reviews === 2 && weekly.stats.dueCards === 1
      && weekly.stats.todosDone === 1 && weekly.stats.overdueAssignments === 1
      && weekly.stats.recurringTags.some((item) => item.tag === '统计' && item.count >= 2)
      && weekly.stats.activeDays >= 1, weekly.stats)
  record('weekly returns highlights and at most three actions',
    weekly.highlights.length >= 1 && weekly.suggestedActions.length > 0 && weekly.suggestedActions.length <= 3
      && weekly.suggestedActions.every((item) => item.id && item.title && item.prompt)
      && Boolean(weekly.range.from) && Boolean(weekly.range.to), weekly)

  const emptyUser = { id: 'empty-user' }
  await writeDoc(db, emptyUser.id, DOC_KEYS.vault, { notes: [], trash: [] })
  await writeDoc(db, emptyUser.id, DOC_KEYS.cards, { cards: [], reviews: [] })
  await writeDoc(db, emptyUser.id, DOC_KEYS.plan, { assignments: [], todos: [], checkins: [] })
  const empty = await call('/api/review/weekly', { user: emptyUser })
  record('weekly empty state has no highlights but gentle actions',
    empty.highlights.length === 0 && empty.suggestedActions.length >= 1 && empty.stats.notesAdded === 0, empty)
}

// 承诺等级
{
  const commitmentUser = { id: 'commit-user' }
  const defaults = await call('/api/commitment', { user: commitmentUser })
  record('commitment defaults to remind/25', defaults.level === 'remind' && defaults.focusMinutes === 25 && defaults.today.sessions === 0)
  await call('/api/commitment', { user: commitmentUser, method: 'PUT', body: { level: 'casual' } }, 400)
  await call('/api/commitment', { user: commitmentUser, method: 'PUT', body: { focusMinutes: 300 } }, 400)
  record('commitment rejects invalid level and minutes', true)
  const saved = await call('/api/commitment', { user: commitmentUser, method: 'PUT', body: { level: 'commit', focusMinutes: 40 } })
  record('commitment accepts valid patch', saved.level === 'commit' && saved.focusMinutes === 40)
  const reread = await call('/api/commitment', { user: commitmentUser })
  record('commitment persists in config.prefs', reread.level === 'commit' && reread.focusMinutes === 40)
  const config = await call('/api/config', { user: commitmentUser })
  record('commitment visible through config prefs', config.prefs.commitment === 'commit' && config.prefs.focusMinutes === 40)

  const started = await call('/api/commitment/session', {
    user: commitmentUser, method: 'POST',
    body: { id: 'commit_demo', minutes: 25, startedAt: new Date(Date.now() - 60000).toISOString() },
  })
  record('commitment session records an open session', started.session.id === 'commit_demo'
    && started.sessions.length === 1 && started.today.sessions === 1 && started.today.minutes === 25)
  const ended = await call('/api/commitment/session', {
    user: commitmentUser, method: 'POST',
    body: { id: 'commit_demo', minutes: 25, startedAt: started.session.startedAt, endedAt: new Date().toISOString(), completed: true },
  })
  record('commitment session completes without duplicating', ended.sessions.length === 1 && ended.session.completed === true)
  const normalized = normalizeCommitmentDoc({ sessions: [{ id: 'x', minutes: 9999, startedAt: new Date().toISOString() }] })
  record('commitment session minutes clamp', normalized.sessions[0].minutes === 120)
}

// 聚合纯函数：无数据时温和建议
{
  const review = buildWeeklyReview({}, new Date())
  record('weekly pure function empty state is gentle', review.highlights.length === 0 && review.stats.activeDays === 0
    && review.suggestedActions.length === 1 && review.suggestedActions[0].id === 'start-tiny')
}

// ---------------------------------------------------------------------------
// 本地降级服务（真实 HTTP + 临时数据目录）
// ---------------------------------------------------------------------------
{
  const dataDir = mkdtempSync(join(tmpdir(), 'coisle-growth-'))
  const portProbe = createNetServer()
  portProbe.listen(0, '127.0.0.1')
  await once(portProbe, 'listening')
  const port = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const base = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), COISLE_DATA: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
  const request = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const localCheck = async (path, opts, expected = 200) => {
    const { status, data } = await request(path, opts)
    assert.equal(status, expected, `${path} expected ${expected}, got ${status}: ${JSON.stringify(data)?.slice(0, 300)}`)
    return data
  }

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`本地服务启动超时：${stderr}`)), 15000)
      child.stdout.on('data', (chunk) => {
        if (!chunk.toString().includes('COISLE local server')) return
        clearTimeout(timer)
        resolve()
      })
      child.once('error', (error) => { clearTimeout(timer); reject(error) })
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`本地服务提前退出 ${code}：${stderr}`)) })
    })

    const created = await localCheck('/api/seeds', { method: 'POST', body: { text: '本地种子一条', source: '本地' } })
    record('local seed create', created.seed.text === '本地种子一条' && created.items.length === 1)

    const patched = await localCheck(`/api/seeds/${encodeURIComponent(created.seed.id)}`, { method: 'PATCH', body: { status: 'archived' } })
    assert.equal(patched.seed.status, 'archived')
    const reopened = await localCheck(`/api/seeds/${encodeURIComponent(created.seed.id)}`, { method: 'PATCH', body: { status: 'open' } })
    assert.equal(reopened.seed.status, 'open')
    record('local seed patch', true)

    const promoted = await localCheck(`/api/seeds/${encodeURIComponent(created.seed.id)}/promote`, {
      method: 'POST', body: { as: 'note', title: '本地种子笔记' },
    })
    const note = await localCheck(`/api/vault/note?path=${encodeURIComponent(promoted.note.path)}`)
    record('local promote to note writes vault file', promoted.seed.promotedTo === promoted.note.path
      && note.content.includes('本地种子一条'))
    const duplicate = await request(`/api/seeds/${encodeURIComponent(created.seed.id)}/promote`, { method: 'POST', body: { as: 'note' } })
    record('local double promote is 409', duplicate.status === 409)

    const second = await localCheck('/api/seeds', { method: 'POST', body: { text: '本地项目种子' } })
    const project = await localCheck(`/api/seeds/${encodeURIComponent(second.seed.id)}/promote`, {
      method: 'POST', body: { as: 'project', title: '本地项目', question: '本地的核心问题？' },
    })
    record('local promote to project links seed', project.project.title === '本地项目'
      && project.project.seedId === second.seed.id && project.seed.promotedTo === project.project.id)

    const updated = await localCheck(`/api/projects/${encodeURIComponent(project.project.id)}`, {
      method: 'PATCH', body: { addTask: '本地任务', addClaim: '本地 claim', status: 'paused', depth: 'research' },
    })
    record('local project patch add task/claim', updated.project.tasks.length === 1
      && updated.project.claims.length === 1 && updated.project.status === 'paused' && updated.project.depth === 'research')
    const invalid = await request(`/api/projects/${encodeURIComponent(project.project.id)}`, { method: 'PATCH', body: { status: 'lost' } })
    record('local project patch validates status', invalid.status === 400 && invalid.data.code === 'BAD_PROJECT_STATUS')

    const weekly = await localCheck('/api/review/weekly')
    record('local weekly review is shaped like the cloud one',
      Boolean(weekly.range) && weekly.stats && Array.isArray(weekly.highlights)
        && Array.isArray(weekly.suggestedActions) && weekly.suggestedActions.length <= 3
        && weekly.stats.notesAdded >= 1, weekly)

    const commitment = await localCheck('/api/commitment')
    record('local commitment defaults', commitment.level === 'remind' && commitment.focusMinutes === 25)
    const badCommitment = await request('/api/commitment', { method: 'PUT', body: { level: 'casual' } })
    record('local commitment rejects invalid level', badCommitment.status === 400 && badCommitment.data.code === 'BAD_COMMITMENT')
    const savedCommitment = await localCheck('/api/commitment', { method: 'PUT', body: { level: 'strict', focusMinutes: 45 } })
    record('local commitment persists', savedCommitment.level === 'strict' && savedCommitment.focusMinutes === 45)
    const config = await localCheck('/api/config')
    record('local commitment stored in config prefs', config.prefs.commitment === 'strict' && config.prefs.focusMinutes === 45)
    await localCheck('/api/commitment/session', { method: 'POST', body: { id: 'local_commit', minutes: 25 } })
    const commitmentAfter = await localCheck('/api/commitment')
    record('local commitment session is recorded', commitmentAfter.sessions.length === 1 && commitmentAfter.today.minutes === 25)

    const events = await localCheck('/api/events?since=0')
    const types = new Set((events.events || []).map((event) => event.type))
    record('local growth events reach the ledger', ['seed.created', 'seed.promoted', 'project.created', 'project.updated', 'commitment.updated', 'commitment.session'].every((type) => types.has(type)), [...types])

    const deleted = await localCheck(`/api/seeds/${encodeURIComponent(second.seed.id)}`, { method: 'DELETE' })
    record('local seed delete', deleted.deleted === true && !deleted.items.some((item) => item.id === second.seed.id))
    await localCheck(`/api/seeds/missing`, { method: 'DELETE' }, 404)
    record('local seed delete missing id is 404', true)
  } finally {
    child.kill()
    rmSync(dataDir, { recursive: true, force: true })
  }
}

let failed = 0
for (const result of results) {
  if (!result.ok) failed += 1
  console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}${result.ok ? '' : ` ${JSON.stringify(result.detail ?? null).slice(0, 600)}`}`)
}
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)