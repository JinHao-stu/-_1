import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseStance, createEpisode, decide, listen, proposeMoves, rankMoves, readLearnerState, tick } from '../functions/director.mjs'

test('listen extracts stance-relevant signals', () => {
  assert.equal(listen('这里我一直搞不懂').confusion, true)
  assert.equal(listen('我在想是不是所有函数都连续').idea, true)
  assert.equal(listen('我在想是不是所有函数都连续').absolute, true)
  assert.equal(listen('不对，你刚才说错了').correction, true)
  assert.equal(listen('明天要交作业').task, true)
  assert.equal(listen('我有点烦').frustration, true)
})

test('stance follows signals and the learner state', () => {
  assert.equal(chooseStance(listen('不对')).stance, 'acknowledge')
  assert.equal(chooseStance(listen('我好烦，学不下去了')).stance, 'support')
  assert.equal(chooseStance(listen('我觉得所有函数都一定连续')).stance, 'pushback')
  assert.equal(chooseStance(listen('我在想一个关于规模报酬的问题')).stance, 'encourage')
  assert.equal(chooseStance(listen('这里一直搞不懂')).stance, 'probe')
  assert.equal(chooseStance(listen('嗯'), { confidence: 0.2 }).stance, 'probe')
})

test('moves are bounded, de-duplicated and budget-aware', () => {
  const signals = listen('这里一直搞不懂，帮我看看')
  const stance = chooseStance(signals)
  const moves = proposeMoves(signals, stance, { mastery: 0.3 }, { budget: 10 })
  assert.ok(moves.length >= 2 && moves.length <= 4)
  assert.equal(new Set(moves.map((m) => m.move)).size, moves.length)
  const tight = proposeMoves(listen('帮我查一下这个理论'), 'uncertain', {}, { budget: 2 })
  assert.equal(tight.some((m) => m.move === 'research'), false)
})

test('ranking is explainable and prefers quiz when cards are due', () => {
  const signals = listen('随便聊聊')
  const candidates = proposeMoves(signals, 'uncertain', { dueCards: 5 }, { budget: 10 })
  const ranked = rankMoves(candidates, { stance: 'uncertain', twin: { dueCards: 5 }, budget: 10 })
  assert.ok(ranked.every((item) => typeof item.score === 'number' && item.why.includes('匹配度')))
  assert.equal(ranked[0].score >= ranked.at(-1).score, true)
})

test('close scores produce at most two options', () => {
  const ranked = [
    { move: 'ask', score: 1.0, why: 'a' },
    { move: 'explain', score: 0.95, why: 'b' },
    { move: 'quiz', score: 0.5, why: 'c' },
  ]
  const decision = decide(ranked)
  assert.equal(decision.options.length, 2)
  const clear = decide([{ move: 'ask', score: 1.4, why: 'a' }, { move: 'explain', score: 0.5, why: 'b' }])
  assert.equal(clear.options.length, 0)
})

test('tick advances one turn and calls the injected capability', async () => {
  const calls = []
  const { episode, stance, decision, output } = await tick({
    episode: createEpisode({ at: '2026-01-01T00:00:00.000Z' }),
    input: '这里一直搞不懂',
    twin: { mastery: 0.3 },
    runMove: async (move, ctx) => { calls.push({ move, stance: ctx.stance }); return `done:${move}` },
    now: new Date('2026-01-01T00:01:00.000Z'),
  })
  assert.equal(episode.turns.length, 1)
  assert.equal(episode.turns[0].stance, stance.stance)
  assert.equal(calls.length, 1)
  assert.equal(output, `done:${decision.move}`)
  assert.equal(episode.turns[0].at, '2026-01-01T00:01:00.000Z')
})

test('tick without runMove still returns a decision (no classification step)', async () => {
  const { decision, output } = await tick({ input: '我想学贝叶斯定理' })
  assert.equal(output, null)
  assert.equal(typeof decision.move, 'string')
  assert.equal('route' in decision, false)
})
test('readLearnerState detects sustained avoidance across turns', () => {
  const messages = [
    { role: 'user', content: '我不想学了' },
    { role: 'assistant', content: '先歇一下' },
    { role: 'user', content: '算了，明天再说' },
  ]
  const state = readLearnerState({ messages })
  assert.equal(state.motivation, 'low')
  assert.ok(state.avoidanceCount >= 2)
})
