// 嵌入面分流与节流的纯函数门禁：零网络、零 IO、可重复。
// 重点盯三件事：同面复用不重复占坑、超预算只降级不报错、云端没有长连接时必须走轮询。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EMBED_LIMITS, EMBED_SURFACES, EMBED_TIERS, embedBudget, embedSummary, explainEmbed,
  normalizeEmbedState, pruneEmbeds, releaseEmbed, routeEmbed, routeMode,
} from '../functions/embed-router.mjs'

const T0 = Date.parse('2026-12-03T09:00:00.000Z')

test('预算按用户档位走，不是写死常量', () => {
  const seen = EMBED_TIERS.map((tier) => embedBudget(tier).concurrent)
  assert.deepEqual(seen, [1, 3, 4, 6])
  assert.equal(embedBudget('nonsense').concurrent, 3, '未知档位回落到 standard，而不是放开')
  assert.equal(embedBudget(undefined).perMinute, 24)
})

test('分流先看平台能不能撑长连接，不能就走轮询', () => {
  const cloud = routeMode({ surface: 'region', streaming: false })
  assert.equal(cloud.mode, 'poll')
  assert.match(cloud.reason, /撑不起|请求\/响应/)
  const local = routeMode({ surface: 'region', streaming: true })
  assert.equal(local.mode, 'stream')
  const unknown = routeMode({ surface: 'whatever' })
  assert.equal(unknown.mode, 'degraded')
})

test('健康检查不过的面直接降级，并给出原因', () => {
  const out = routeMode({ surface: 'region', streaming: true, health: { ok: false, reason: '产物未部署（404）' } })
  assert.equal(out.mode, 'degraded')
  assert.equal(out.reason, '产物未部署（404）')
})

test('并发满时拒绝并说明怎么解，同时给出新窗口出口', () => {
  let state = null
  const opened = []
  for (const surface of EMBED_SURFACES) {
    const decision = routeEmbed(state, { surface, tier: 'standard', streaming: true, runId: `r-${surface}`, now: T0 })
    state = decision.state
    opened.push(decision)
  }
  const allowed = opened.filter((item) => item.allowed)
  assert.equal(allowed.length, 3, 'standard 档最多同时开 3 个面')
  const denied = opened.find((item) => !item.allowed)
  assert.equal(denied.mode, 'queued')
  assert.match(denied.reason, /并发已满/)
  assert.ok(denied.throttle.remaining === 0)
  const regionDenied = opened.find((item) => item.surface === 'region' && !item.allowed)
  if (regionDenied) assert.equal(regionDenied.fallback.openInNewTab, '/region/index.html')
})

test('同一个面重复打开复用额度，不会把自己锁死', () => {
  let state = null
  for (let index = 0; index < 8; index += 1) {
    const decision = routeEmbed(state, { surface: 'region', tier: 'fast', streaming: false, now: T0 + index })
    state = decision.state
    assert.equal(decision.allowed, true, `第 ${index + 1} 次重开不该被拒`)
    assert.equal(decision.reused, index > 0, '第一次是开新面，之后才是复用')
    assert.equal(decision.mode, 'poll', '复用时要沿用第一次定下的分流模式')
    assert.equal(state.active.length, 1)
  }
})

test('分钟窗口用满后只降级不抛错，窗口过后自动恢复', () => {
  let state = null
  const results = []
  for (let index = 0; index < 12; index += 1) {
    const decision = routeEmbed(state, { surface: 'browser', tier: 'fast', streaming: true, now: T0 })
    // 每次都先释放，模拟用户反复开关同一面以外的面
    state = releaseEmbed(decision.state, 'browser', { now: T0 })
    results.push(decision)
  }
  const denied = results.filter((item) => !item.allowed)
  assert.ok(denied.length >= 1, 'fast 档每分钟只有 8 次，必须出现限流')
  assert.ok(denied[0].reason.includes('嵌入次数已达上限（8/8）'), denied[0].reason)
  assert.ok(denied[0].fallback.retryAfterMs > 0 && denied[0].fallback.retryAfterMs <= EMBED_LIMITS.windowMs)
  const later = routeEmbed(state, { surface: 'canvas', tier: 'fast', streaming: true, now: T0 + EMBED_LIMITS.windowMs + 1 })
  assert.equal(later.allowed, true, '窗口过后自动恢复，不需要人工解锁')
})

test('忘记释放的占用会在 TTL 后自动回收', () => {
  const opened = routeEmbed(null, { surface: 'region', tier: 'standard', streaming: true, now: T0 })
  const stuck = opened.state
  assert.equal(pruneEmbeds(stuck, { now: T0 + EMBED_LIMITS.activeTtlMs + 1 }).active.length, 0)
  const decision = routeEmbed(stuck, { surface: 'canvas', tier: 'fast', streaming: true, now: T0 + EMBED_LIMITS.activeTtlMs + 1 })
  assert.equal(decision.allowed, true, '过期占用不能永远占着坑')
})

test('关闭就还额度', () => {
  const opened = routeEmbed(null, { surface: 'region', tier: 'fast', streaming: true, now: T0 })
  assert.equal(opened.state.active.length, 1)
  const released = releaseEmbed(opened.state, 'region', { now: T0 + 100 })
  assert.equal(released.released, true)
  assert.equal(released.active.length, 0)
  assert.equal(releaseEmbed(released, 'region').released, false, '重复释放不报错')
})

test('汇总给巡检看：谁开着、开了几个、被拦过几次', () => {
  let state = null
  for (const surface of ['region', 'canvas', 'browser']) {
    state = routeEmbed(state, { surface, tier: 'standard', streaming: false, now: T0 }).state
  }
  const summary = embedSummary(state, { now: T0, tier: 'standard' })
  assert.equal(summary.active, 3)
  assert.deepEqual(Object.keys(summary.bySurface).sort(), ['browser', 'canvas', 'region'])
  assert.equal(summary.budget.concurrent, 3)
  assert.match(summary.note, /当前开着 3 个嵌入面/)
  assert.equal(summary.surfaces.length, EMBED_SURFACES.length)
})

test('explainEmbed 说人话，且四种模式都有词', () => {
  assert.match(explainEmbed(routeMode && { allowed: true, mode: 'stream', surface: 'region' }), /真流/)
  assert.match(explainEmbed({ allowed: true, mode: 'poll', pollIntervalMs: 2000, surface: 'region' }), /轮询回退/)
  assert.match(explainEmbed({ allowed: true, mode: 'degraded', surface: 'region' }), /降级/)
  assert.match(explainEmbed({ allowed: false, reason: '并发已满（3/3）' }), /并发已满/)
  assert.equal(explainEmbed(null), '')
  assert.equal(explainEmbed('junk'), '')
})

test('脏输入一律不抛，且不会凭空放行', () => {
  for (const junk of [null, undefined, 0, 'x', [], { active: 'nope' }, { active: [{}, { surface: 'region' }] }, { active: [{ surface: 'region', startedMs: 'soon' }] }]) {
    const decision = routeEmbed(junk, { surface: 'region', tier: 'standard', streaming: true, now: T0 })
    assert.equal(typeof decision.allowed, 'boolean')
    assert.ok(Number.isFinite(decision.throttle.used))
    const summary = embedSummary(junk, { now: T0 })
    assert.equal(summary.version, 1)
    assert.ok(summary.active >= 0)
    const state = normalizeEmbedState(junk)
    assert.equal(state.version, 1)
    assert.ok(Array.isArray(state.active))
  }
})

test('同输入同输出', () => {
  const args = { surface: 'region', tier: 'deep', streaming: false, now: T0 }
  const a = routeEmbed(null, args)
  const b = routeEmbed(JSON.parse(JSON.stringify(a.state)), args)
  assert.equal(a.state.active.length, 1)
  assert.equal(b.reused, true, '同一个面第二次是复用并发额度')
  assert.equal(b.state.active.length, 1)
  assert.equal(b.throttle.used, 2, '复用仍然计入每分钟次数')
  const c = routeEmbed(null, args)
  assert.deepEqual(c.state, a.state)
  assert.deepEqual(embedSummary(a.state, { now: T0, tier: 'deep' }), embedSummary(a.state, { now: T0, tier: 'deep' }))
})
