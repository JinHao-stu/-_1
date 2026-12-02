import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTIVITY_KINDS, activityDigest, normalizeActivities, observationFromActivity } from '../functions/performance.mjs'

const NOW = new Date('2026-12-02T10:00:00Z')

test('五种活动类型都在册，未知类型不记账', () => {
  assert.deepEqual([...ACTIVITY_KINDS], ['game', 'lab', 'sim', 'video', 'teachback'])
  const unknown = observationFromActivity({ kind: 'karaoke', conceptId: 'c1', score: 1 }, NOW)
  assert.equal(unknown.ok, false)
  assert.equal(unknown.countsForMastery, false)
})

test('没有绑定概念的活动只算参与度，绝不写掌握度', () => {
  const result = observationFromActivity({ kind: 'game', score: 0.95 }, NOW)
  assert.equal(result.ok, false)
  assert.equal(result.countsForMastery, false)
  assert.match(result.reason, /参与度/)
})

test('只看视频不构成回忆证据', () => {
  const result = observationFromActivity({ kind: 'video', conceptId: 'c1', passed: true }, NOW)
  assert.equal(result.ok, false)
  assert.equal(result.countsForMastery, false)
  assert.match(result.reason, /回忆证据/)
  assert.equal(result.engagement.watched, true)
})

test('游戏默认算即时表现，标了迁移且过线才算迁移证据', () => {
  const immediate = observationFromActivity({ kind: 'game', conceptId: 'c1', score: 0.9 }, NOW)
  assert.equal(immediate.meta.itemKind, 'immediate')
  assert.equal(immediate.meta.transfer, false)
  const transfer = observationFromActivity({ kind: 'lab', conceptId: 'c1', score: 0.8, itemKind: 'transfer' }, NOW)
  assert.equal(transfer.meta.itemKind, 'transfer')
  assert.equal(transfer.meta.transfer, true)
  assert.equal(transfer.countsForMastery, true)
})

test('标了迁移但没过线，降级为即时且记为答错', () => {
  const result = observationFromActivity({ kind: 'sim', conceptId: 'c1', score: 0.4, itemKind: 'transfer' }, NOW)
  assert.equal(result.ok, true)
  assert.equal(result.correct, false)
  assert.equal(result.meta.itemKind, 'immediate')
  assert.match(result.note, /迁移/)
})

test('延迟重测标记要成立才写 delayed', () => {
  const delayed = observationFromActivity({ kind: 'teachback', conceptId: 'c1', passed: true, itemKind: 'delayed' }, NOW)
  assert.equal(delayed.meta.delayed, true)
  assert.equal(delayed.meta.itemKind, 'delayed')
})

test('缺少通过判定与分数时不记账', () => {
  const result = observationFromActivity({ kind: 'game', conceptId: 'c1' }, NOW)
  assert.equal(result.ok, false)
  assert.match(result.reason, /无法记账/)
})

test('受助标记如实传递', () => {
  const result = observationFromActivity({ kind: 'lab', conceptId: 'c1', score: 1, hintUsed: true }, NOW)
  assert.equal(result.meta.hintUsed, true)
  assert.equal(result.meta.itemKind, 'immediate')
})

test('分数被夹到 0–1，脏输入不抛异常', () => {
  assert.equal(observationFromActivity({ kind: 'game', conceptId: 'c1', score: 5 }, NOW).score, 1)
  assert.equal(observationFromActivity({ kind: 'game', conceptId: 'c1', score: -3 }, NOW).score, 0)
  for (const input of [null, undefined, 'x', 42, [], { kind: {}, conceptId: {} }]) {
    const result = observationFromActivity(input, NOW)
    assert.equal(typeof result.ok, 'boolean')
  }
})

test('活动历史归一化：去脏、限量、保留可读字段', () => {
  const state = normalizeActivities({
    items: [
      { id: 'a1', kind: 'game', conceptId: 'c1', score: 0.8, counted: true, at: NOW.toISOString() },
      { id: 'a2', kind: 'karaoke' },
      { id: '', kind: 'lab' },
      { id: 'a3', kind: 'video', conceptId: 'c1' },
      ...Array.from({ length: 60 }, (_, index) => ({ id: `x${index}`, kind: 'sim' })),
    ],
  })
  assert.ok(state.items.length <= 40)
  assert.ok(state.items.some((item) => item.id === 'a1' && item.counted))
  assert.ok(!state.items.some((item) => item.kind === ''))
})

test('摘要区分「只看不练」与真正计入账本的活动', () => {
  const digest = activityDigest({
    items: [
      { id: 'v1', kind: 'video', counted: false },
      { id: 'v2', kind: 'video', counted: false },
      { id: 'g1', kind: 'game', counted: true },
    ],
  })
  assert.equal(digest.total, 3)
  assert.equal(digest.counted, 1)
  assert.equal(digest.videoOnly, 2)
  assert.equal(digest.byKind.game, 1)
})

test('同一输入两次判定结果完全一致', () => {
  const input = { kind: 'lab', conceptId: 'c1', score: 0.72, itemKind: 'transfer', hintUsed: true }
  assert.deepEqual(observationFromActivity(input, NOW), observationFromActivity(input, NOW))
})
