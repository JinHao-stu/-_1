// affect.mjs 纯函数门禁：零依赖、零网络、确定性。
// node dev/affect-test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  AFFECT_STATES,
  COMFORT_ACTIONS,
  COGNITIVE_MOVES,
  MAX_INTERRUPTIONS_PER_LESSON,
  MIN_SOOTHE_CONFIDENCE,
  inferAffect,
  shouldSoothe,
  nextComfortMove,
  musicOffer,
  recordInterruption,
  respectRefusal,
  affectLedgerEntry,
  normalizeAffectState,
} from '../functions/affect.mjs'

const NOW = Date.parse('2026-05-20T14:00:00.000Z')

test('连错 + 长停顿 + 回删 → frustrated，证据含行为信号', () => {
  const affect = inferAffect({ consecutiveErrors: 4, idleMs: 150_000, backspaces: 12, answerGapMs: 20_000 }, { now: NOW })
  assert.equal(affect.state, 'frustrated')
  assert.ok(affect.confidence >= MIN_SOOTHE_CONFIDENCE)
  assert.ok(affect.evidence.some((item) => item.signal.includes('连续答错')))
  assert.ok(affect.evidence.every((item) => !item.weak), '行为证据为主判据')
})

test('仅会话时长过长 → fatigued，且不误判为 frustrated', () => {
  const affect = inferAffect({ sessionMs: 50 * 60 * 1000 }, { now: NOW })
  assert.equal(affect.state, 'fatigued')
  assert.ok(affect.confidence >= MIN_SOOTHE_CONFIDENCE)
})

test('深夜时段是疲劳旁证，不是掌握度信号', () => {
  const affect = inferAffect({ hourOfDay: 2, sessionMs: 25 * 60 * 1000 }, { now: NOW })
  assert.equal(affect.state, 'fatigued')
})

test('答错且思考很久、删改少 → overchallenged（难度错配，不是情绪）', () => {
  const affect = inferAffect({ consecutiveErrors: 4, answerGapMs: 70_000, backspaces: 1 }, { now: NOW })
  assert.equal(affect.state, 'overchallenged')
})

test('连对且秒答 → bored', () => {
  const affect = inferAffect({ correctStreak: 5, answerGapMs: 4_000 }, { now: NOW })
  assert.equal(affect.state, 'bored')
})

test('关键词单独出现只能给低置信，且不触发打扰', () => {
  const affect = inferAffect({ textHint: '好烦啊' }, { now: NOW })
  assert.ok(affect.confidence < MIN_SOOTHE_CONFIDENCE, `置信度应低于阈值，实际 ${affect.confidence}`)
  assert.equal(affect.weakOnly, true)
  const verdict = shouldSoothe(affect, { now: NOW })
  assert.equal(verdict.soothe, false)
  assert.match(verdict.reason, /置信度|平稳/)
})

test('打扰上限：每节课最多 2 次，用满即停', () => {
  const affect = inferAffect({ consecutiveErrors: 4, idleMs: 150_000 }, { now: NOW })
  const allowed = shouldSoothe(affect, { interruptions: 0, now: NOW })
  assert.equal(allowed.soothe, true)
  assert.equal(allowed.remaining, MAX_INTERRUPTIONS_PER_LESSON)
  const capped = shouldSoothe(affect, { interruptions: MAX_INTERRUPTIONS_PER_LESSON, now: NOW })
  assert.equal(capped.soothe, false)
  assert.match(capped.reason, /上限/)
})

test('冷却期内不重复安抚', () => {
  const affect = inferAffect({ consecutiveErrors: 4, idleMs: 150_000 }, { now: NOW })
  const cooling = shouldSoothe(affect, { interruptions: 0, lastInterruptionAt: new Date(NOW - 30_000).toISOString(), now: NOW })
  assert.equal(cooling.soothe, false)
  assert.match(cooling.reason, /冷却/)
})

test('recordInterruption 计数递增且不改原对象', () => {
  const session = normalizeAffectState({})
  const next = recordInterruption(session, { now: NOW })
  assert.equal(next.interruptions, 1)
  assert.equal(session.interruptions, 0, '纯函数：绝不原地修改')
  const again = recordInterruption(next, { now: NOW + 1000 })
  assert.equal(again.interruptions, 2)
  assert.ok(again.lastInterruptionAt)
})

test('学生拒绝后本次会话不再自动提议', () => {
  let session = normalizeAffectState({})
  session = respectRefusal(session, { now: NOW })
  assert.equal(session.refused, true)
  const affect = inferAffect({ consecutiveErrors: 4, idleMs: 150_000 }, { now: NOW })
  const verdict = shouldSoothe(affect, { interruptions: 0, refused: session.refused, now: NOW })
  assert.equal(verdict.soothe, false)
  assert.match(verdict.reason, /拒绝/)
})

test('每个安抚动作都必须搭配认知动作', () => {
  for (const state of AFFECT_STATES) {
    const plan = nextComfortMove({ state, confidence: 0.8, evidence: [] }, {})
    assert.ok(COGNITIVE_MOVES.includes(plan.cognitive?.move), `${state} 缺认知动作`)
    if (plan.comfort) assert.ok(COMFORT_ACTIONS.includes(plan.comfort))
  }
  const frustrated = nextComfortMove({ state: 'frustrated', confidence: 0.8 }, {})
  assert.equal(frustrated.comfort, 'soothe')
  assert.ok(['quiz', 'explain'].includes(frustrated.cognitive.move), '安抚后必须回到能赢的题或更小台阶')
  assert.ok(frustrated.options.includes('offer_music'), '音乐以选项出现')
})

test('音乐/休息只是用户选项：不自动播放、不宣称提升学习', () => {
  const offer = musicOffer({ topic: '二次函数', mood: '烦躁' })
  assert.equal(offer.autoPlay, false)
  assert.equal(offer.userChoice, true)
  assert.ok(offer.disclaimer.includes('不稳定'), '诚实条款：不宣称音乐提升学习')
  assert.ok(offer.queries.includes('二次函数 烦躁'))
  assert.ok(offer.queries.includes('二次函数 纯音乐'))
  assert.ok(offer.actions.some((action) => action.id === 'decline'))
  const plan = nextComfortMove({ state: 'frustrated', confidence: 0.8 }, { acceptedMusic: true })
  assert.equal(plan.comfort, 'offer_music')
})

test('musicOffer 只产选项不发请求：数组入参、去重、封顶', () => {
  const offer = musicOffer(['古典', '雨声', '古典', '', null])
  assert.ok(Array.isArray(offer.queries))
  assert.ok(offer.queries.length <= 5)
  assert.equal(new Set(offer.queries).size, offer.queries.length)
})

test('affectLedgerEntry 显式 countsForMastery:false，证据为截断字符串数组', () => {
  const affect = inferAffect({ consecutiveErrors: 4, idleMs: 150_000, backspaces: 12 }, { now: NOW })
  const entry = affectLedgerEntry(affect, nextComfortMove(affect, {}))
  assert.equal(entry.countsForMastery, false)
  assert.equal(entry.state, 'frustrated')
  assert.ok(Array.isArray(entry.evidence))
  assert.ok(entry.evidence.every((item) => typeof item === 'string' && item.length <= 120))
  assert.ok(entry.cognitiveMove && COGNITIVE_MOVES.includes(entry.cognitiveMove))
})

test('畸形输入不崩：所有导出对垃圾入参返回安全默认', () => {
  const garbage = [null, undefined, 0, 'x', [], NaN, Infinity, { consecutiveErrors: {}, textHint: 'x'.repeat(9999), focus: 'bad' }, Symbol.iterator ? { focus: [{ score: {} }] } : {}]
  for (const bad of garbage) {
    assert.doesNotThrow(() => inferAffect(bad, { now: bad }))
    assert.doesNotThrow(() => shouldSoothe(bad, bad))
    assert.doesNotThrow(() => nextComfortMove(bad, bad))
    assert.doesNotThrow(() => musicOffer(bad))
    assert.doesNotThrow(() => recordInterruption(bad, { now: NOW }))
    assert.doesNotThrow(() => respectRefusal(bad, { now: NOW }))
    assert.doesNotThrow(() => affectLedgerEntry(bad, bad))
    assert.doesNotThrow(() => normalizeAffectState(bad))
  }
  const weak = inferAffect({ textHint: 'x'.repeat(9999) }, { now: NOW })
  assert.ok(weak.evidence.every((item) => item.signal.length <= 120))
})

test('旧数据可读：缺字段的历史会话归一化出完整形状', () => {
  const legacy = normalizeAffectState({ sootheCount: 3, lastSootheAt: '2026-05-01T10:00:00.000Z' })
  assert.equal(legacy.version, 1)
  assert.equal(legacy.state, 'steady')
  assert.equal(legacy.confidence, 0)
  assert.equal(legacy.interruptions, 3)
  assert.equal(legacy.refused, false)
  assert.equal(legacy.lastInterruptionAt, '2026-05-01T10:00:00.000Z')
  assert.deepEqual(legacy.evidence, [])
  assert.equal(normalizeAffectState(undefined).state, 'steady')
})

test('确定性：同输入同输出', () => {
  const signals = { consecutiveErrors: 3, answerGapMs: 60_000, sessionMs: 45 * 60 * 1000, textHint: '有点烦', hourOfDay: 23 }
  const a = JSON.stringify(inferAffect(signals, { now: NOW }))
  const b = JSON.stringify(inferAffect(signals, { now: NOW }))
  assert.equal(a, b)
  const affect = inferAffect(signals, { now: NOW })
  assert.equal(
    JSON.stringify(affectLedgerEntry(affect, nextComfortMove(affect, { masteryHint: 0.3 }))),
    JSON.stringify(affectLedgerEntry(affect, nextComfortMove(affect, { masteryHint: 0.3 }))),
  )
  assert.equal(JSON.stringify(musicOffer({ topic: '导数' })), JSON.stringify(musicOffer({ topic: '导数' })))
})

test('证据条数封顶且平稳时不乱贴标签', () => {
  const affect = inferAffect({ consecutiveErrors: 9, answerGapMs: 590_000, idleMs: 590_000, backspaces: 400, sessionMs: 5 * 3600_000, textHint: '烦死了', hourOfDay: 3 }, { now: NOW })
  assert.ok(affect.evidence.length <= 6)
  const steady = inferAffect({ consecutiveErrors: 1, answerGapMs: 15_000, sessionMs: 5 * 60_000 }, { now: NOW })
  assert.equal(steady.state, 'steady')
  assert.equal(shouldSoothe(steady, { now: NOW }).soothe, false)
})
