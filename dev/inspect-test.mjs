// AI 巡检诊断器测试：零依赖、零网络，全部输入注入。
// 运行：node dev/inspect-test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { runInspection, summarize, sortFindings, normalizeInspection, SEVERITY, SEVERITY_RANK, CATEGORIES } from '../functions/inspect.mjs'
import { appendEvents } from '../functions/events.mjs'
import { appendSiteLog } from '../functions/site-logs.mjs'

const NOW = new Date('2026-06-10T00:00:00Z')
const daysAgo = (days, hour = 0) => new Date(NOW.getTime() - days * 86_400_000 - hour * 3_600_000).toISOString()
const has = (report, id) => report.findings.some((f) => f.id === id)
const pick = (report, id) => report.findings.find((f) => f.id === id)
const emptyInput = () => ({ events: [], siteLogs: {}, plan: {}, runs: [], artifacts: [], claims: [], capabilities: [], config: {}, now: NOW })

function chainedEvents(count = 6) {
  const incoming = Array.from({ length: count }, (_, i) => ({
    id: `evt_${i + 1}`, at: daysAgo(1, i), type: 'model.completed', actor: 'agent', payload: { n: i },
  }))
  return appendEvents({ events: [] }, incoming, { now: NOW }).doc
}

test('SEVERITY / CATEGORIES 枚举固定且有序', () => {
  assert.deepEqual([...SEVERITY], ['info', 'low', 'medium', 'high', 'critical'])
  assert.equal(SEVERITY_RANK.critical > SEVERITY_RANK.info, true)
  assert.deepEqual([...CATEGORIES], ['health', 'integrity', 'cost', 'linkage'])
  assert.ok(Object.isFrozen(SEVERITY))
})

test('事件哈希链断链被检出（critical）', () => {
  const doc = chainedEvents(6)
  doc.events[2].payload = { tampered: true }
  const report = runInspection({ ...emptyInput(), events: doc })
  const f = pick(report, 'integrity.event-chain')
  assert.ok(f, '应报断链')
  assert.equal(f.severity, 'critical')
  assert.equal(f.evidence.includes('evt_3'), true)
})

test('站点日志断链被检出（high）', () => {
  let doc = { events: [] }
  for (let i = 0; i < 5; i += 1) doc = appendSiteLog(doc, { id: `log_${i}`, at: daysAgo(1, i), kind: 'api', message: `entry ${i}` })
  doc.events[1].message = 'rewritten!'
  const report = runInspection({ ...emptyInput(), siteLogs: doc })
  assert.ok(has(report, 'integrity.sitelog-chain'))
})

test('CAS 冲突率超阈值被检出', () => {
  let doc = { events: [] }
  for (let i = 0; i < 6; i += 1) doc = appendSiteLog(doc, { id: `log_${i}`, at: daysAgo(1, i), kind: i === 0 ? 'usage_write_conflict' : 'api', message: i === 0 ? 'usage_write_conflict' : 'ok' })
  const report = runInspection({ ...emptyInput(), siteLogs: doc })
  assert.ok(has(report, 'integrity.cas-conflict'))
})

test('重复 requestId 命中率被检出', () => {
  const events = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, at: daysAgo(2), type: 'quiz.answered', requestId: 'req_dup', payload: { i } })),
    { id: 'u1', at: daysAgo(2), type: 'quiz.answered', requestId: 'req_one', payload: {} },
    { id: 'u2', at: daysAgo(2), type: 'card.reviewed', requestId: 'req_two', payload: {} },
  ]
  const report = runInspection({ ...emptyInput(), events })
  assert.ok(has(report, 'integrity.duplicate-request'))
})

test('provider 全部不可用报 critical；未配置报 medium', () => {
  const dead = runInspection({ ...emptyInput(), config: { profiles: [{ id: 'a', name: 'a', baseUrl: '', model: '' }] } })
  assert.equal(pick(dead, 'health.provider-missing')?.severity, 'critical')
  const none = runInspection({ ...emptyInput(), config: { profiles: [] } })
  assert.equal(pick(none, 'health.provider-missing')?.severity, 'medium')
  const ok = runInspection({ ...emptyInput(), config: { profiles: [{ id: 'a', baseUrl: 'https://x.test/v1', model: 'm', apiKey: 'k' }] } })
  assert.equal(has(ok, 'health.provider-missing'), false)
})

test('超时率异常被检出', () => {
  const events = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, at: daysAgo(1), type: 'model.requested', payload: {} })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `f${i}`, at: daysAgo(1), type: 'model.failed', payload: { reason: 'upstream timeout 408' } })),
  ]
  const report = runInspection({ ...emptyInput(), events })
  assert.equal(pick(report, 'health.timeout-rate')?.severity, 'high')
})

test('成本：token 超标、扇出越档、极深档占比、降级率全部检出', () => {
  const runs = [
    { id: 'run_a', at: daysAgo(1), status: 'done', tokens: 30000, tier: 'deep', fanout: 4 },
    { id: 'run_b', at: daysAgo(1), status: 'done', tokens: 25000, tier: 'max', fanout: 8 },
    { id: 'run_c', at: daysAgo(1), status: 'done', tokens: 22000, tier: 'deep', fanout: 3, degraded: true },
    { id: 'run_d', at: daysAgo(1), status: 'done', tokens: 21000, tier: 'fast', fanout: 4, degraded: true },
    { id: 'run_e', at: daysAgo(1), status: 'done', tokens: 28000, tier: 'deep', fanout: 1, degraded: true },
  ]
  const report = runInspection({ ...emptyInput(), runs })
  assert.ok(has(report, 'cost.tokens-per-turn'))
  assert.ok(has(report, 'cost.fanout-over-budget'))
  assert.ok(has(report, 'cost.deep-tier-share'))
  assert.ok(has(report, 'cost.degraded-rate'))
})

test('四账本空列率：facets 全 null 的概念占比超阈值', () => {
  const plan = {
    mastery: {
      concepts: [
        { id: 'c1', name: 'c1', attempts: 3, correctCount: 1, history: [] },
        { id: 'c2', name: 'c2', attempts: 2, correctCount: 1, history: [] },
        { id: 'c3', name: 'c3', attempts: 1, correctCount: 0, history: [] },
        { id: 'c4', name: 'c4', attempts: 4, correctCount: 3, history: [{ at: daysAgo(3), correct: true, surface: 'quiz' }, { at: daysAgo(2), correct: false, surface: 'quiz' }] },
        { id: 'c5', name: 'c5', attempts: 2, correctCount: 2, history: [{ at: daysAgo(3), correct: true, surface: 'quiz' }] },
      ],
    },
  }
  const report = runInspection({ ...emptyInput(), plan })
  const f = pick(report, 'linkage.facets-empty')
  assert.ok(f, '应报空列率')
  assert.equal(f.metric.empty, 3)
})

test('无查证戳的主张被检出', () => {
  const claims = [
    { id: 'cl1' }, { id: 'cl2' }, { id: 'cl3' },
    { id: 'cl4', stampedAt: daysAgo(1) }, { id: 'cl5', evidenceIds: ['src_1'] },
  ]
  const report = runInspection({ ...emptyInput(), claims })
  const f = pick(report, 'linkage.unverified-claims')
  assert.ok(f)
  assert.equal(f.severity, 'high')
  assert.equal(f.metric.unstamped, 3)
})

test('孤立产物：写了没人读被检出；被事件引用的不算', () => {
  const events = [{ id: 'e1', at: daysAgo(2), type: 'artifact.emitted', payload: { artifactId: 'art_read' } }]
  const artifacts = [
    { id: 'art_orphan', kind: 'note', title: '没人看', at: daysAgo(20) },
    { id: 'art_read', kind: 'canvas', title: '被引用', at: daysAgo(20) },
    { id: 'art_fresh', kind: 'note', title: '刚写', at: daysAgo(1) },
  ]
  const report = runInspection({ ...emptyInput(), events, artifacts })
  const f = pick(report, 'linkage.orphan-artifacts')
  assert.ok(f)
  assert.equal(f.metric.orphan, 1)
  assert.equal(f.evidence.includes('art_orphan'), true)
})

test('孤岛状态残留：仍走 localStorage 的模块被点名', () => {
  const config = { modules: [{ name: 'focus', storage: 'localStorage' }, { name: 'plan' }, { name: 'cards', usesLocalStorage: true }] }
  const report = runInspection({ ...emptyInput(), config })
  const f = pick(report, 'linkage.localstorage-islands')
  assert.ok(f)
  assert.deepEqual(f.evidence.sort(), ['cards', 'focus'])
})

test('内置/兜底内容残留扫描：事件与产物都能命中', () => {
  const events = [
    { id: 'fb1', at: daysAgo(2), type: 'lesson.completed', payload: { source: 'fallback' } },
    { id: 'fb2', at: daysAgo(2), type: 'dream.generated', payload: { fallback: true } },
  ]
  const artifacts = [{ id: 'art_builtin', kind: 'note', title: '内置示例课程', at: daysAgo(3) }]
  const report = runInspection({ ...emptyInput(), events, artifacts })
  const f = pick(report, 'linkage.fallback-residue')
  assert.ok(f)
  assert.ok(f.metric.residue >= 3)
})

test('proposals 全部 humanApprovalRequired，且与 critical/high findings 对应', () => {
  const doc = chainedEvents(6)
  doc.events[0].payload = { broken: true }
  const config = { profiles: [{ id: 'a', baseUrl: '', model: '' }] }
  const report = runInspection({ ...emptyInput(), events: doc, config })
  assert.ok(report.proposals.length >= 2)
  for (const p of report.proposals) assert.equal(p.humanApprovalRequired, true)
  assert.ok(report.proposals.some((p) => p.id === 'improvement-inspect-integrity.event-chain'))
})

test('畸形输入不崩：null、字符串、乱类型一律安全返回', () => {
  for (const input of [undefined, null, 'x', 42, [], { events: {} }, { events: [null, 1, 'a'], runs: 'nope', claims: [null, 7], artifacts: [false], capabilities: 3, config: [], siteLogs: [1, 2], plan: 'x', now: 'not-a-date' }]) {
    const report = runInspection(input)
    assert.ok(Array.isArray(report.findings))
    assert.ok(Array.isArray(report.proposals))
    assert.equal(typeof report.score, 'number')
    assert.equal(typeof report.at, 'string')
  }
})

test('旧数据可读：裸数组事件、缺字段 plan、无 tier 的 runs 都能归一', () => {
  const legacyEvents = [{ id: 'old1', at: daysAgo(3), type: 'run.started' }]
  const normalized = normalizeInspection({ events: legacyEvents })
  assert.equal(normalized.events.length, 1)
  const report = runInspection({ events: legacyEvents, plan: {}, runs: [{ id: 'r1' }], artifacts: null, claims: undefined, config: null, now: NOW })
  assert.equal(typeof report.score, 'number')
  assert.ok(report.findings.every((f) => CATEGORIES.includes(f.category) && SEVERITY.includes(f.severity)))
})

test('severity 排序稳定：等级优先，同级按类别再按 id', () => {
  const findings = [
    { id: 'z', category: 'cost', severity: 'high', title: '', detail: '', metric: {}, evidence: [] },
    { id: 'a', category: 'health', severity: 'high', title: '', detail: '', metric: {}, evidence: [] },
    { id: 'b', category: 'health', severity: 'critical', title: '', detail: '', metric: {}, evidence: [] },
    { id: 'm', category: 'linkage', severity: 'low', title: '', detail: '', metric: {}, evidence: [] },
  ]
  const order = sortFindings(findings).map((f) => f.id)
  // 等级优先；同级按类别名（cost < health < linkage）再按 id
  assert.deepEqual(order, ['b', 'z', 'a', 'm'])
  // 两次排序结果一致（含同输入乱序）
  assert.deepEqual(sortFindings(findings).map((f) => f.id), sortFindings(findings.slice().reverse()).map((f) => f.id))
})

test('确定性：同一输入两次运行结果完全一致', () => {
  const input = {
    events: chainedEvents(6),
    siteLogs: { events: [{ id: 'l1', at: daysAgo(1), level: 'warn', kind: 'usage_write_conflict', message: 'usage_write_conflict' }] },
    plan: { mastery: { concepts: [{ id: 'c1', attempts: 3, history: [] }, { id: 'c2', attempts: 2, history: [] }] } },
    runs: [{ id: 'r1', at: daysAgo(1), tokens: 40000, tier: 'max', fanout: 9 }],
    artifacts: [{ id: 'art1', at: daysAgo(30), title: 'x' }],
    claims: [{ id: 'cl1' }, { id: 'cl2' }],
    capabilities: [{ kind: 'tool', id: 'builtin_demo', name: '内置示例' }],
    config: { profiles: [], modules: [{ name: 'focus', storage: 'localStorage' }] },
    now: NOW,
  }
  assert.deepStrictEqual(runInspection(input), runInspection(input))
})

test('summarize 给 UI 短文案', () => {
  const clean = runInspection({ ...emptyInput(), config: { profiles: [{ id: 'a', baseUrl: 'https://x/v1', model: 'm', apiKey: 'k' }] } })
  assert.match(summarize(clean.findings).headline, /巡检通过/)
  const report = runInspection({ ...emptyInput(), config: { profiles: [{ id: 'a', baseUrl: '', model: '' }] } })
  const s = summarize(report.findings)
  assert.match(s.headline, /发现 \d+ 项问题/)
  assert.ok(s.lines.length >= 1)
  assert.ok(s.lines[0].includes('健康'))
  assert.equal(s.worstSeverity, 'critical')
  assert.deepEqual(summarize(null).counts, {})
})

test('score 随问题严重度下降且有界', () => {
  const clean = runInspection({ ...emptyInput(), config: { profiles: [{ id: 'a', baseUrl: 'https://x.test/v1', model: 'm', apiKey: 'k' }] } })
  assert.equal(clean.score, 100)
  const dirty = runInspection({
    ...emptyInput(),
    config: { profiles: [{ id: 'a', baseUrl: '', model: '' }], modules: [{ name: 'm', storage: 'localStorage' }] },
    events: (() => { const d = chainedEvents(6); d.events[1].payload = { bad: true }; return d })(),
    claims: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }],
  })
  assert.ok(dirty.score < clean.score)
  assert.ok(dirty.score >= 0 && dirty.score <= 100)
})

test('空账本不误报链路问题（样本不足时静默）', () => {
  const report = runInspection({
    ...emptyInput(),
    config: { profiles: [{ id: 'a', baseUrl: 'https://x.test/v1', model: 'm', apiKey: 'k' }] },
    plan: { mastery: { concepts: [{ id: 'only', attempts: 1, history: [] }] } },
    claims: [{ id: 'cl1' }],
    runs: [{ id: 'r1', at: daysAgo(1) }],
  })
  assert.equal(has(report, 'linkage.facets-empty'), false)
  assert.equal(has(report, 'linkage.unverified-claims'), false)
  assert.equal(has(report, 'cost.tokens-per-turn'), false)
})
