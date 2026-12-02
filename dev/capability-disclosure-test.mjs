import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCapabilityIndex, catalogDigest, diffToolCatalog, discoverRequest, irrelevanceCheck,
  recordCapabilityOutcome, retrieveCapabilities, retireStale, shouldAutoRun, tokenize, validateSkillDocument,
} from '../functions/capability-index.mjs'
import { normalizeDisclosure, recordDisclosure, shouldWithhold, solutionAtoms, disclosureSummary } from '../functions/disclosure.mjs'
import { applyMasteryAttempt, normalizePlan } from '../functions/plan.mjs'

const INDEX = buildCapabilityIndex({
  tools: [
    { id: 'search_literature', name: '学术文献检索', description: 'Crossref OpenAlex Semantic Scholar arXiv 多源检索并落服务端快照', readOnly: true, trustLevel: 'verified', tags: ['文献', '论文', 'doi'] },
    { id: 'web_search', name: '网页检索', description: '公开网页搜索', readOnly: true, trustLevel: 'untrusted', tags: ['web', '新闻'] },
    { id: 'github_search', name: '代码仓库检索', description: '公开仓库与代码检索，用于 commit 与文件行号定位', readOnly: true, trustLevel: 'untrusted', tags: ['github', '代码', '工程'] },
  ],
  skills: [{ id: 'socratic', name: '苏格拉底追问', description: '学生说不懂时，用追问代替讲解', tags: ['教学', '追问'] }],
  experiences: [{ id: 'exp1', name: '先诊断再讲', description: '答错两次后先问错因再重讲，迁移题通过率更高', tags: ['教学', '错因'] }],
  memories: [{ id: 'mem1', name: '偏好图示', description: '用户明确表示更喜欢看图而不是读长段', tags: ['偏好', '图示'] }],
  connectors: [{ id: 'gh', name: 'GitHub MCP', description: '仓库读取与 issue 写入', readOnly: false, destructive: true, trustLevel: 'verified', tags: ['代码'] }],
})

test('能力索引把五类能力收进同一张表', () => {
  assert.equal(INDEX.entries.length, 7)
  assert.deepEqual([...new Set(INDEX.entries.map((entry) => entry.kind))].sort(), ['connector', 'experience', 'memory', 'skill', 'tool'])
})

test('混合召回按词面命中排序，不靠“很重要”挤进上下文', () => {
  const literature = retrieveCapabilities(INDEX, '帮我找这篇论文的 doi 和参考文献', { limit: 3 })
  assert.equal(literature.hits[0].id, 'search_literature')
  const code = retrieveCapabilities(INDEX, '这个 commit 在哪个文件行号', { limit: 3 })
  assert.ok(code.hits.some((hit) => hit.id === 'github_search' || hit.id === 'gh'))
  const nothing = retrieveCapabilities(INDEX, '量子色动力学格点正则化', { limit: 3 })
  assert.equal(nothing.hits.length, 0)
  assert.ok(discoverRequest(nothing.misses), '没命中时必须给出可执行的发现请求')
})

test('常驻目录每条一行且带 kind:id 可点名', () => {
  const digest = catalogDigest(INDEX)
  const lines = digest.split('\n')
  assert.ok(lines.length >= 8)
  assert.ok(digest.includes('tool:search_literature'))
  assert.ok(digest.includes('高危'), 'destructive 必须在目录里可见')
})

test('目录变更只有高危能力才要重授权', () => {
  const before = buildCapabilityIndex({ tools: [{ id: 'gh', name: 'GitHub', description: '读仓库', readOnly: true }] })
  const after = buildCapabilityIndex({ tools: [{ id: 'gh', name: 'GitHub', description: '读仓库并提 issue', readOnly: false, destructive: true }] })
  const diff = diffToolCatalog(before, after)
  assert.deepEqual(diff.changed.map((item) => item.key), ['tool:gh'])
  assert.deepEqual(diff.needsReauth, ['tool:gh'])
  const readOnlyChange = diffToolCatalog(before, buildCapabilityIndex({ tools: [{ id: 'gh', name: 'GitHub', description: '读仓库（描述更新）', readOnly: true }] }))
  assert.deepEqual(readOnlyChange.needsReauth, [])
  assert.deepEqual(readOnlyChange.silent, ['tool:gh'])
})

test('自动执行判据：只读、可信、未下线三者缺一不可', () => {
  assert.equal(shouldAutoRun(INDEX.entries.find((entry) => entry.id === 'search_literature')).ok, true, '已验证的只读工具可以自动跑')
  assert.equal(shouldAutoRun(INDEX.entries.find((entry) => entry.id === 'web_search')).reason, 'untrusted_server', '不可信来源即使只读也要先确认')
  assert.equal(shouldAutoRun(INDEX.entries.find((entry) => entry.destructive)).ok, false)
})

test('效用回写与规模控制：长期平庸的能力会自己下线', () => {
  const updated = recordCapabilityOutcome(INDEX, 'tool:web_search', { success: false })
  const entry = updated.entries.find((item) => item.id === 'web_search')
  assert.ok(entry.utility < 0.5, '失败要降效用')
  const stale = retireStale(INDEX, { now: Date.now(), idleDays: 30, minUtility: 0.4 })
  assert.ok(stale.retired.length > 0, '久未使用且效用平庸的条目必须淡出')
})

test('SKILL.md 校验按 Agent Skills 规范来', () => {
  assert.equal(validateSkillDocument({ name: 'Socratic-Ask', description: '学生说不懂时使用' }).ok, false, '大写不合规')
  assert.equal(validateSkillDocument({ name: 'socratic-ask', folder: 'socratic-ask', description: '学生说不懂时用追问代替讲解' }).ok, true)
  assert.equal(validateSkillDocument({ name: 'socratic-ask', description: '很厉害的教学技能' }).ok, false, '没写何时用不合规')
})

test('不该调用时确实没调用（负样本回归口径）', () => {
  const check = irrelevanceCheck(INDEX, '今天天气怎么样')
  assert.equal(check.called, false)
})

test('切词与要素抽取是确定性的', () => {
  assert.deepEqual(tokenize('CLT 中心极限定理').includes('中心'), true)
  const atoms = solutionAtoms('解：先算均值 3.5，因此答案为 x = 3.5，即 50%')
  assert.ok(atoms.includes('num:3.5'))
  assert.ok(atoms.includes('marker:final-answer'))
  assert.ok(atoms.includes('marker:worked-steps'))
  assert.ok(atoms.some((atom) => atom.startsWith('eq:')))
})

test('披露账本跨轮累计，超阈值才拦（拦的是分次泄答）', () => {
  let ledger = normalizeDisclosure(null)
  assert.deepEqual(ledger, { version: 1, episodes: {}, updatedAt: '' })
  ledger = recordDisclosure(ledger, { episodeId: '极限', conceptId: '极限', text: '第一步先因式分解，得到 (x+1)(x-1)', at: new Date('2026-12-01T00:00:00Z') })
  const first = shouldWithhold(ledger, { episodeId: '极限', expectedAtoms: 6 })
  assert.equal(first.blocked, false, '只说了一步不该拦')
  ledger = recordDisclosure(ledger, { episodeId: '极限', conceptId: '极限', text: '约分后 x-1，代入得 2，因此答案为 2，即 0.5', at: new Date('2026-12-01T00:05:00Z') })
  const second = shouldWithhold(ledger, { episodeId: '极限', expectedAtoms: 6 })
  assert.equal(second.blocked, true, '累计说够了必须收口')
  assert.ok(second.reason.includes('跨'), '原因要写明是跨轮累计')
  assert.equal(disclosureSummary(ledger).episodes, 1)
})

test('受助作答会写进披露账本，状态自验必须通过', () => {
  const plan = normalizePlan({ mastery: { concepts: [{ id: 'c1', name: '极限', attempts: 1, correctCount: 1, history: [{ at: '2026-11-01T00:00:00.000Z', correct: true }] }] } })
  const result = applyMasteryAttempt(plan, {
    conceptId: 'c1',
    correct: true,
    requestId: 'disc-1',
    episodeId: '极限-课',
    revealed: '答案是 3，因为 lim = 3',
    meta: { surface: 'lesson', itemKind: 'transfer', hintUsed: true },
  })
  assert.equal(result.recorded, true)
  assert.equal(result.stateCheck.ok, true, '状态自验必须通过')
  assert.equal(result.metaApplied.transfer, true)
  assert.ok(result.plan.disclosure.episodes['极限-课'], '受助与揭示内容要进披露账本')
  const duplicate = applyMasteryAttempt(result.plan, { conceptId: 'c1', correct: true, requestId: 'disc-1' })
  assert.equal(duplicate.duplicate, true)
})
