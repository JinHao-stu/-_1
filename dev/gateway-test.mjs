import assert from 'node:assert/strict'
import test from 'node:test'
import { GATEWAY_LIMITS, authorizeDispatch, closeRun, gatewayLoad, gatewaySummary, normalizeGateway, pruneGateway, recordDispatch } from '../functions/gateway.mjs'

const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const iso = (offsetMs = 0) => new Date(NOW + offsetMs).toISOString()

const empty = () => normalizeGateway(null)

function withDispatches(list) {
  return { version: 1, dispatches: list, activeRuns: list.map((item) => ({ runId: item.id, ownerId: item.ownerId, startedAt: item.at, expiresAt: iso(GATEWAY_LIMITS.runTtlMs), fanout: item.fanout })), updatedAt: iso() }
}

test('缺字段与畸形输入都归一成空窗口，不抛异常', () => {
  for (const input of [null, undefined, 'nope', [], 42, { dispatches: 'x', activeRuns: [null, {}] }]) {
    const state = normalizeGateway(input)
    assert.equal(state.version, 1)
    assert.ok(Array.isArray(state.dispatches))
    assert.ok(Array.isArray(state.activeRuns))
  }
})

test('低负载时按用户选的档位放行', () => {
  const gate = authorizeDispatch(empty(), { ownerId: 'u1', tier: 'deep', tasks: 3, now: NOW })
  assert.equal(gate.ok, true)
  assert.equal(gate.throttled, false)
  assert.equal(gate.tier, 'deep')
  assert.equal(gate.fanout, 4, 'deep 档的扇出上限是 4，实际用多少由 Lead 决定')
  assert.equal(gate.retryAfterMs, 0)
})

test('站点并发满时先降档而不是拒绝', () => {
  const busy = withDispatches(Array.from({ length: GATEWAY_LIMITS.siteConcurrent }, (_, index) => ({
    id: `r${index}`, ownerId: `other${index}`, at: iso(-1000), tier: 'max', fanout: 1, running: true,
  })))
  const gate = authorizeDispatch(busy, { ownerId: 'u1', tier: 'max', tasks: 2, now: NOW })
  assert.equal(gate.tier, 'standard', '并发满 → 最多给标准档')
  assert.equal(gate.throttled, true)
  assert.ok(gate.reasons.some((reason) => /并发/.test(reason)))
})

test('站点分钟扇出超限降到快档', () => {
  const hot = withDispatches([{ id: 'a', ownerId: 'other', at: iso(-5000), tier: 'max', fanout: GATEWAY_LIMITS.siteFanoutPerMinute, running: true }])
  const gate = authorizeDispatch(hot, { ownerId: 'u1', tier: 'deep', tasks: 1, now: NOW })
  assert.equal(gate.tier, 'fast')
  assert.ok(gate.reasons.some((reason) => /站点本分钟扇出/.test(reason)))
})

test('单用户扇出超限时允许额度被夹到剩余值', () => {
  const used = withDispatches([{ id: 'b', ownerId: 'u1', at: iso(-3000), tier: 'standard', fanout: GATEWAY_LIMITS.userFanoutPerMinute - 1, running: true }])
  const gate = authorizeDispatch(used, { ownerId: 'u1', tier: 'max', tasks: 8, now: NOW })
  assert.equal(gate.tier, 'fast')
  assert.equal(gate.fanout, 0, '降到快档就是不再扇出，单代理直答')
  assert.ok(gate.reasons.some((reason) => /你的账号/.test(reason)))
})

test('窗口外的记录不参与判定（读时惰性回收）', () => {
  const stale = withDispatches([{ id: 'c', ownerId: 'u1', at: iso(-(GATEWAY_LIMITS.windowMs + 5000)), tier: 'max', fanout: 8, running: true }])
  const load = gatewayLoad(stale, { now: NOW })
  assert.equal(load.siteFanoutPerMinute, 0)
  const gate = authorizeDispatch(stale, { ownerId: 'u1', tier: 'max', tasks: 8, now: NOW })
  assert.equal(gate.throttled, false)
})

test('过期 Run 被剪掉，没释放也不会永久占额度', () => {
  const state = normalizeGateway({
    dispatches: [],
    activeRuns: [
      { runId: 'live', ownerId: 'u1', startedAt: iso(-1000), expiresAt: iso(GATEWAY_LIMITS.runTtlMs), fanout: 1 },
      { runId: 'dead', ownerId: 'u1', startedAt: iso(-999999), expiresAt: iso(-1), fanout: 4 },
    ],
  })
  const pruned = pruneGateway(state, { now: NOW })
  assert.deepEqual(pruned.activeRuns.map((run) => run.runId), ['live'])
})

test('记账会立刻收紧判定；收束释放并发，但分钟预算仍算账', () => {
  let state = empty()
  for (let index = 0; index < GATEWAY_LIMITS.userFanoutPerMinute; index += 1) {
    state = recordDispatch(state, { ownerId: 'u1', runId: `run${index}`, tier: 'standard', fanout: 1, now: NOW + index })
  }
  const gate = authorizeDispatch(state, { ownerId: 'u1', tier: 'deep', tasks: 2, now: NOW + 100 })
  assert.equal(gate.throttled, true)
  const released = closeRun(state, 'run0', { now: NOW + 200 })
  assert.equal(gatewaySummary(released, { now: NOW + 300 }).activeRuns, GATEWAY_LIMITS.userFanoutPerMinute - 1, '收束只释放并发额度')
  assert.equal(authorizeDispatch(released, { ownerId: 'u1', tier: 'deep', tasks: 1, now: NOW + 300 }).throttled, true, '本分钟扇出已经用完，不会因为收束一条就放水')
  const nextMinute = authorizeDispatch(released, { ownerId: 'u1', tier: 'deep', tasks: 1, now: NOW + GATEWAY_LIMITS.windowMs + 1000 })
  assert.equal(nextMinute.throttled, false, '窗口滑过去之后恢复正常')
})

test('站点上界能压低用户选的档位（网关不放大权限）', () => {
  const gate = authorizeDispatch(empty(), { ownerId: 'u1', tier: 'max', tasks: 8, now: NOW })
  assert.equal(gate.tier, 'max')
  assert.ok(gate.fanout <= GATEWAY_LIMITS.userFanoutPerMinute)
})

test('同一输入两次判定结果一致（确定性）', () => {
  const state = recordDispatch(empty(), { ownerId: 'u1', runId: 'x', tier: 'standard', fanout: 3, now: NOW })
  const a = authorizeDispatch(state, { ownerId: 'u1', tier: 'deep', tasks: 2, now: NOW + 10 })
  const b = authorizeDispatch(state, { ownerId: 'u1', tier: 'deep', tasks: 2, now: NOW + 10 })
  assert.deepEqual({ ...a, load: undefined }, { ...b, load: undefined })
})

test('记录条数有上限，窗口不会无限增长', () => {
  let state = empty()
  for (let index = 0; index < GATEWAY_LIMITS.records + 50; index += 1) {
    state = recordDispatch(state, { ownerId: `u${index % 5}`, runId: `r${index}`, tier: 'fast', fanout: 1, now: NOW + index })
  }
  assert.ok(state.dispatches.length <= GATEWAY_LIMITS.records)
  assert.ok(state.activeRuns.length <= GATEWAY_LIMITS.records)
})
