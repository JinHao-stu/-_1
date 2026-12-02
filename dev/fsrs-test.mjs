/**
 * FSRS 纯函数模块回归测试 · node dev/fsrs-test.mjs
 * 零依赖、零网络、全确定性（所有 now 均显式传入固定时钟）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PARAMETERS,
  DEFAULT_PARAMETERS_SOURCE,
  DECAY,
  FACTOR,
  DAY,
  MAX_STABILITY,
  MAX_INTERVAL_DAYS,
  MAX_HISTORY_INPUT,
  MAX_FIT_RELATIVE_CHANGE,
  MIN_DIFFICULTY,
  MAX_DIFFICULTY,
  MIN_STABILITY,
  DEFAULT_DESIRED_RETENTION,
  FSRS_ALGORITHM,
  normalizeParameters,
  normalizeState,
  initializeState,
  nextState,
  nextInterval,
  rateNow,
  stabilityAfterHabit,
  fitParameters,
  toLegacy,
  fromLegacy,
  explain,
} from '../functions/fsrs.mjs'

const NOW = new Date('2026-01-01T00:00:00Z')
const iso = (d, daysAgo = 0) => new Date(d.getTime() - daysAgo * DAY).toISOString()
/** 造一张已有 DSR 状态的卡：stability 天、难度 difficulty、上次复习在 daysAgo 天前。 */
const card = ({ stability = 10, difficulty = 5, reps = 3, lapses = 1, daysAgo = 10 } = {}) => ({
  id: 'c1',
  srs: { ease: 2.5, interval: stability, reps, lapses, due: iso(NOW, daysAgo - stability), lastReviewed: iso(NOW, daysAgo) },
  fsrs: { stability, difficulty, reps, lapses, lastReviewAt: iso(NOW, daysAgo), algorithm: FSRS_ALGORITHM },
})

// ---------- 常数与公式基础 ----------
test('常数：19 个公开默认权重、衰减常数、来源字符串存在', () => {
  assert.equal(DEFAULT_PARAMETERS.length, 19)
  assert.equal(DECAY, -0.5)
  assert.ok(Math.abs(FACTOR - 0.2345679) < 1e-6)
  assert.equal(typeof DEFAULT_PARAMETERS_SOURCE, 'string')
  assert.match(DEFAULT_PARAMETERS_SOURCE, /fsrs/i)
  assert.deepEqual(normalizeParameters([1, 2]), DEFAULT_PARAMETERS.map((v, i) => (i < 2 ? i + 1 : v)))
  assert.deepEqual(normalizeParameters('garbage'), DEFAULT_PARAMETERS)
})

test('构造自检：t=S 时 R 恰为 0.9（FACTOR 的定义）', () => {
  const state = { stability: 20, difficulty: 5, reps: 2, lastReviewAt: iso(NOW, 20) }
  assert.ok(Math.abs(rateNow({ state, now: NOW }) - 0.9) < 1e-6)
})

test('R 刚复习完≈1，且随时间单调下降', () => {
  const state = { stability: 8, difficulty: 5, reps: 2, lastReviewAt: NOW.toISOString() }
  assert.equal(rateNow({ state, now: NOW }), 1)
  let prev = 1
  for (const days of [0.5, 1, 3, 8, 20, 60, 200]) {
    const r = rateNow({ state: { ...state, lastReviewAt: iso(NOW, days) }, now: NOW })
    assert.ok(r < prev, `R 应在 ${days} 天处下降`)
    assert.ok(r >= 0 && r <= 1)
    prev = r
  }
})

test('同样经过时间下，stability 越大 R 越高', () => {
  for (const days of [2, 10, 45]) {
    const low = rateNow({ state: { stability: 5, lastReviewAt: iso(NOW, days) }, now: NOW })
    const high = rateNow({ state: { stability: 30, lastReviewAt: iso(NOW, days) }, now: NOW })
    assert.ok(high > low)
  }
})

// ---------- initializeState ----------
test('initializeState 用公式初始化：S0=w[rating-1]，D0 随 rating 递减且有界', () => {
  assert.equal(initializeState({ rating: 4, now: NOW }).stability, Math.round(DEFAULT_PARAMETERS[3] * 1e6) / 1e6)
  assert.equal(initializeState({ rating: 1, now: NOW }).stability, Math.round(DEFAULT_PARAMETERS[0] * 1e6) / 1e6)
  const d1 = initializeState({ rating: 1, now: NOW }).difficulty
  const d4 = initializeState({ rating: 4, now: NOW }).difficulty
  const expectedD4 = Math.min(10, Math.max(1, DEFAULT_PARAMETERS[4] - Math.exp(DEFAULT_PARAMETERS[5] * 3) + 1))
  assert.ok(Math.abs(d4 - expectedD4) < 1e-6, `D0(4) 应等于公式值 ${expectedD4}，实际 ${d4}`)
  assert.ok(d1 > d4, 'Again 的初始难度应高于 Easy')
  for (const r of [1, 2, 3, 4]) {
    const s = initializeState({ rating: r, now: NOW })
    assert.ok(s.difficulty >= MIN_DIFFICULTY && s.difficulty <= MAX_DIFFICULTY)
    assert.equal(s.reps, 1)
    assert.equal(s.lapses, r === 1 ? 1 : 0)
  }
})

test('initializeState 对已有 reps>0 的 state 幂等，不重复初始化', () => {
  const existing = { stability: 42, difficulty: 3, reps: 7, lapses: 2, lastReviewAt: NOW.toISOString() }
  const out = initializeState({ rating: 1, state: existing, reps: 7 })
  assert.equal(out.stability, 42)
  assert.equal(out.reps, 7)
})

// ---------- nextState：stability / difficulty 更新方向 ----------
test('rating 1（忘记）后 stability 下降', () => {
  const out = nextState({ card: card({ stability: 10, daysAgo: 10 }), rating: 1, now: NOW })
  assert.ok(out.stability < 10, `忘记后应下降，实际 ${out.stability}`)
  assert.ok(out.stability >= MIN_STABILITY)
  assert.equal(out.lapses, 2)
})

test('rating 4（简单）后 stability 上升；recall 各档都不降', () => {
  const out4 = nextState({ card: card({ stability: 10, daysAgo: 10 }), rating: 4, now: NOW })
  assert.ok(out4.stability > 10, `rating 4 后应上升，实际 ${out4.stability}`)
  const out3 = nextState({ card: card({ stability: 10, daysAgo: 10 }), rating: 3, now: NOW })
  const out2 = nextState({ card: card({ stability: 10, daysAgo: 10 }), rating: 2, now: NOW })
  assert.ok(out2.stability > 10 && out3.stability > 10)
  assert.ok(out4.stability > out3.stability, 'easy 奖励应高于 good')
})

test('当日重复复习走短期公式：间隔不放宽、结果仍确定', () => {
  const out = nextState({ card: card({ stability: 10, daysAgo: 0.2 }), rating: 3, elapsedDays: 0.2, now: NOW })
  assert.ok(Math.abs(out.stability - 10) < 0.5, '当日 Good 只应有微小变化')
})

test('difficulty 恒在 [1,10] 且均值回归把极值往中轴拉', () => {
  // 高难度卡连续 Easy：单调下降且不越下界。
  let state = card({ stability: 10, difficulty: 9.5, daysAgo: 5 }).fsrs
  let last = state.difficulty
  for (let i = 0; i < 30; i += 1) {
    state = nextState({ card: { fsrs: state }, rating: 4, elapsedDays: 5, now: NOW })
    assert.ok(state.difficulty >= MIN_DIFFICULTY && state.difficulty <= MAX_DIFFICULTY)
    assert.ok(state.difficulty <= last, '连续 Easy 难度不应上升')
    last = state.difficulty
  }
  // 均值回归项 w7·D0(4) 使最简单的卡也不会塌到 0：稳定点严格高于下界 1。
  assert.ok(last > MIN_DIFFICULTY, `应停在均值回归中轴之上，实际 ${last}`)
  assert.ok(last < 3.3, '应已被拉回 D0(4) 量级附近')
  // 极低难度卡连续 Again：被推高但不越上界（同样受回归项向中轴收敛）。
  let hot = { stability: 10, difficulty: 1, reps: 1, lastReviewAt: iso(NOW, 5) }
  for (let i = 0; i < 40; i += 1) {
    hot = nextState({ card: { fsrs: hot }, rating: 1, elapsedDays: 5, now: NOW })
    assert.ok(hot.difficulty <= MAX_DIFFICULTY && hot.difficulty > MIN_DIFFICULTY)
  }
})

test('nextState 写入规范字段：reps+1、lastReviewAt、due 与 interval 自洽', () => {
  const out = nextState({ card: card(), rating: 3, now: NOW })
  assert.equal(out.reps, 4)
  assert.equal(out.lastReviewAt, NOW.toISOString())
  assert.equal(out.due, new Date(NOW.getTime() + out.interval * DAY).toISOString())
  assert.ok(Number.isFinite(out.retrievabilityAtReview))
})

// ---------- nextInterval ----------
test('nextInterval 随 desiredRetention 收紧单调变短；0.8 比 0.95 间隔更长', () => {
  const state = { stability: 15 }
  let prev = Infinity
  for (const dr of [0.7, 0.75, 0.8, 0.85, 0.9, 0.93, 0.95, 0.97]) {
    const interval = nextInterval({ state, desiredRetention: dr })
    assert.ok(interval <= prev, `${dr} 不应比更低留存率的间隔长`)
    prev = interval
  }
  assert.ok(nextInterval({ state, desiredRetention: 0.8 }) > nextInterval({ state, desiredRetention: 0.95 }))
})

test('nextInterval 默认 0.9 时恰为 stability 天（R=0.9 定义），并夹在 [1,36500]', () => {
  assert.equal(nextInterval({ state: { stability: 12 } }), 12)
  assert.equal(nextInterval({ state: { stability: 1e9 } }), MAX_INTERVAL_DAYS)
  assert.equal(nextInterval({ state: { stability: 0.001 } }), 1)
  const garbageInterval = nextInterval({ state: { stability: 'garbage' } })
  assert.ok(garbageInterval >= 1 && garbageInterval <= MAX_INTERVAL_DAYS)
})

// ---------- 迁移（红线：向后兼容） ----------
test('toLegacy/fromLegacy 往返稳定（半衰期 ↔ stability 在 R=0.9 交点对齐）', () => {
  for (const stability of [3.5, 18.24, 60, 160]) {
    const state = { stability, difficulty: 5, reps: 4, lapses: 1, lastReviewAt: NOW.toISOString() }
    const legacy = toLegacy({ state })
    const back = fromLegacy({ card: { srs: { interval: 0, halfLifeDays: legacy.halfLifeDays } } })
    assert.ok(Math.abs(back.stability - stability) < 1e-4, `stability ${stability} 往返应复原`)
  }
})

test('fromLegacy 能读纯旧数据（没有任何 DSR 字段）', () => {
  const oldCard = { id: 'x', srs: { ease: 2.5, interval: 7, due: iso(NOW, 5), reps: 3, lapses: 1, lastGrade: 2, lastReviewed: iso(NOW, 5) } }
  const out = nextState({ card: oldCard, rating: 3, now: NOW })
  assert.ok(out.stability > 0)
  assert.ok(out.difficulty >= MIN_DIFFICULTY && out.difficulty <= MAX_DIFFICULTY)
  assert.equal(out.reps, 4)
  assert.equal(normalizeState(oldCard.srs), null)
  const migrated = fromLegacy({ card: oldCard })
  assert.equal(migrated.stability, 7)
  assert.equal(migrated.algorithm, 'legacy')
})

test('mastery 风格 120 天半衰期可显式迁移，toLegacy 反向给出兼容字段', () => {
  const migrated = fromLegacy({ halfLifeDays: 120 })
  assert.ok(Math.abs(migrated.stability - 120 * 0.152) < 0.05)
  const legacy = toLegacy({ state: migrated })
  assert.ok(Math.abs(legacy.halfLifeDays - 120) < 1e-4)
  assert.equal(legacy.ease, 2.5)
  assert.ok(typeof legacy.due === 'string')
})

// ---------- fitParameters：诚实性 ----------
test('fitParameters 不假装校准：calibrated=false，样本不足时原样返回', () => {
  const thin = fitParameters([{ rating: 3 }], { initial: DEFAULT_PARAMETERS })
  assert.equal(thin.calibrated, false)
  assert.deepEqual(thin.parameters, DEFAULT_PARAMETERS)
  assert.equal(thin.evidence.reason.includes('样本不足'), true)
})

test('fitParameters 有界确定性调整：方向正确、幅度 ≤5%、同输入同输出', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    correct: i % 4 !== 0, // 观察到的回忆率高于幂律预测 → 应上调增长基数
    predictedRetrievability: 0.55,
    elapsedDays: (i % 9) + 1,
    stability: 8,
  }))
  const a = fitParameters(rows, { initial: DEFAULT_PARAMETERS })
  const b = fitParameters(rows, { initial: DEFAULT_PARAMETERS })
  assert.deepEqual(a, b)
  assert.equal(a.calibrated, false)
  assert.equal(a.evidence.bounded, true)
  assert.ok(Math.abs(a.parameters[8] / DEFAULT_PARAMETERS[8] - 1) <= MAX_FIT_RELATIVE_CHANGE + 1e-9)
  assert.ok(a.parameters[8] > DEFAULT_PARAMETERS[8], '实际表现好于预测应上调 w[8]')
  assert.equal(a.parameters.length, DEFAULT_PARAMETERS.length)
})

test('fitParameters 对超长历史截断到上限', () => {
  const huge = Array.from({ length: MAX_HISTORY_INPUT + 500 }, (_, i) => ({ correct: i % 2 === 0, predictedRetrievability: 0.9, stability: 5, elapsedDays: 1 }))
  const out = fitParameters(huge)
  assert.ok(out.evidence.samples <= MAX_HISTORY_INPUT)
})

// ---------- rateNow / stabilityAfterHabit / explain ----------
test('rateNow 接受卡片（嵌套 DSR 或纯旧字段）而不只是裸 state', () => {
  const nested = { srs: { interval: 4 }, fsrs: { stability: 20, lastReviewAt: iso(NOW, 20) } }
  assert.ok(Math.abs(rateNow({ state: nested, now: NOW }) - 0.9) < 1e-6)
  const legacyOnly = { srs: { interval: 9, lastReviewed: iso(NOW, 9) } }
  assert.ok(rateNow({ state: legacyOnly, now: NOW }) > 0.85 && rateNow({ state: legacyOnly, now: NOW }) <= 0.95)
})

test('stabilityAfterHabit 只给上限护栏，不越 MAX_STABILITY', () => {
  assert.equal(stabilityAfterHabit({ state: { stability: 50000 } }), MAX_STABILITY)
  assert.equal(stabilityAfterHabit({ state: { stability: 12 } }), 12)
})

test('explain 输出数值 + 面向用户的解释，且不下「掌握」结论', () => {
  const out = explain({ card: card({ stability: 10, daysAgo: 4 }), now: NOW })
  assert.equal(out.stability, 10)
  assert.ok(out.retrievability > 0 && out.retrievability <= 1)
  assert.equal(out.desiredRetention, DEFAULT_DESIRED_RETENTION)
  assert.ok(Number.isFinite(Date.parse(out.due)))
  assert.match(out.text, /回忆率/)
  assert.equal(out.text.includes('掌握程度') || out.text.includes('不代表'), true)
  assert.equal(out.text.includes('模型认为你掌握了'), false)
})

// ---------- 防御性与确定性 ----------
test('畸形输入不抛异常：全部导出函数对垃圾参数返回可用结果', () => {
  const garbage = [undefined, null, NaN, Infinity, -1e9, '', 'abc', {}, [], { stability: NaN, difficulty: -5, reps: -3, lastReviewAt: 'not-a-date' }, { rating: 99 }, new Date('bad')]
  for (const g of garbage) {
    assert.doesNotThrow(() => initializeState({ rating: g, now: g }))
    assert.doesNotThrow(() => nextState({ card: g, rating: g, elapsedDays: g, now: g }))
    assert.doesNotThrow(() => nextInterval({ state: g, desiredRetention: g }))
    assert.doesNotThrow(() => rateNow({ state: g, now: g }))
    assert.doesNotThrow(() => stabilityAfterHabit({ state: g }))
    assert.doesNotThrow(() => fitParameters(g, { initial: g }))
    assert.doesNotThrow(() => toLegacy({ state: g }))
    assert.doesNotThrow(() => fromLegacy(g))
    assert.doesNotThrow(() => explain({ card: g, now: g }))
    const s = nextState({ card: g, rating: g, elapsedDays: typeof g === 'number' && Number.isFinite(g) ? Math.abs(g) : g, now: NOW })
    assert.ok(Number.isFinite(s.stability) && s.stability >= MIN_STABILITY && s.stability <= MAX_STABILITY)
    assert.ok(Number.isFinite(s.difficulty) && s.difficulty >= MIN_DIFFICULTY && s.difficulty <= MAX_DIFFICULTY)
    assert.ok(s.interval >= 1 && s.interval <= MAX_INTERVAL_DAYS)
    assert.ok(Number.isFinite(fitParameters(g).parameters[8]))
  }
})

test('确定性：同一输入连续两次调用结果深度相等', () => {
  const input = { card: card({ stability: 13, difficulty: 6.2, daysAgo: 7 }), rating: 3, now: NOW }
  assert.deepEqual(nextState(input), nextState(input))
  assert.deepEqual(explain(input), explain(input))
  assert.equal(rateNow(input), rateNow(input))
  const history = [{ rating: 4, correct: true, elapsedDays: 3, stability: 9 }, { rating: 1, correct: false, elapsedDays: 25, stability: 9 }]
  assert.deepEqual(fitParameters(history), fitParameters(history))
})

test('连续 200 次复习的状态序列全部落在声明边界内（长期稳定性守卫）', () => {
  let state = initializeState({ rating: 3, now: NOW })
  let clock = NOW.getTime()
  for (let i = 0; i < 200; i += 1) {
    const rating = [1, 2, 3, 4, 3, 4][i % 6]
    clock += Math.max(1, state.interval) * DAY
    state = nextState({ card: { fsrs: state }, rating, now: new Date(clock) })
    assert.ok(state.stability >= MIN_STABILITY && state.stability <= MAX_STABILITY)
    assert.ok(state.difficulty >= MIN_DIFFICULTY && state.difficulty <= MAX_DIFFICULTY)
    assert.ok(state.interval >= 1 && state.interval <= MAX_INTERVAL_DAYS)
  }
})
