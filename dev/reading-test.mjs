import assert from 'node:assert/strict'
import test from 'node:test'
import {
  READING_LIMITS, effectivePrefs, mergeReading, readingDigest, recordLocation, recordPrefs, recordRoomChat, normalizeReading,
} from '../functions/reading.mjs'

const T = (iso) => new Date(iso).toISOString()

test('畸形输入与旧数据一律归一化成可读结构', () => {
  for (const input of [null, undefined, 'x', 42, [], { locations: 'nope', rooms: [1, 2], prefs: 7 }]) {
    const state = normalizeReading(input)
    assert.equal(state.version, 1)
    assert.equal(typeof state.locations, 'object')
    assert.equal(typeof state.rooms, 'object')
    // 未设置记 null，而不是偷偷写成默认值——否则一次坏写入就能抹掉用户偏好
    assert.equal(state.prefs.fontSize, null)
    assert.equal(state.prefs.theme, null)
    assert.deepEqual(effectivePrefs(state), { fontSize: 100, theme: 'paper', updatedAt: '' })
  }
})

test('非法 CFI 不写脏进度', () => {
  const bad = recordLocation(null, 'cell-1', 'not-a-cfi')
  assert.equal(bad.ok, false)
  const good = recordLocation(null, 'cell-1', 'epubcfi(/6/14!/4[chapter2],1:0)')
  assert.equal(good.ok, true)
  assert.match(good.state.locations['cell-1'].cfi, /^epubcfi/)
})

test('房间对话逐条清洗：坏消息丢弃、长度受限', () => {
  const result = recordRoomChat(null, 'room-1', [
    { role: 'user', content: '这一章讲了什么？', at: T('2026-12-01T10:00:00Z') },
    { role: 'nonsense', content: '   ' },
    { role: 'member', name: '讲解员', content: 'x'.repeat(5000), at: T('2026-12-01T10:01:00Z') },
    null, 42, 'string',
  ], new Date('2026-12-01T10:02:00Z'))
  assert.equal(result.ok, true)
  const room = result.state.rooms['room-1']
  assert.equal(room.messages.length, 2)
  assert.ok(room.messages[1].content.length <= READING_LIMITS.textChars)
  assert.equal(room.messages[0].role, 'user')
})

test('清空房间：传空数组就删除该房间记录', () => {
  const filled = recordRoomChat(null, 'room-2', [{ role: 'user', content: '一句话' }]).state
  const cleared = recordRoomChat(filled, 'room-2', [])
  assert.equal(cleared.ok, true)
  assert.equal(cleared.cleared, true)
  assert.ok(!cleared.state.rooms['room-2'])
})

test('阅读偏好只接受白名单值', () => {
  const ok = recordPrefs(null, { fontSize: 120, theme: 'night' })
  assert.equal(ok.state.prefs.fontSize, 120)
  assert.equal(ok.state.prefs.theme, 'night')
  const bad = recordPrefs(ok.state, { fontSize: 999, theme: 'hacker' })
  assert.equal(bad.state.prefs.fontSize, 120, '非法值不能把已设好的偏好打回默认')
  assert.equal(bad.state.prefs.theme, 'night')
})

test('合并逐键取较新：两台设备轮流用不会互相抹掉进度', () => {
  const local = recordLocation(null, 'cell-1', 'epubcfi(/6/2!/4[old],1:0)', new Date('2026-12-01T09:00:00Z')).state
  const remote = recordLocation(null, 'cell-1', 'epubcfi(/6/2!/4[new],1:0)', new Date('2026-12-01T11:00:00Z')).state
  const forward = mergeReading(local, remote)
  assert.deepEqual(forward.changed.locations, ['cell-1'])
  assert.match(forward.merged.locations['cell-1'].cfi, /new/)
  // 反方向：本地更新，云端旧版本不得覆盖
  const backward = mergeReading(remote, local)
  assert.deepEqual(backward.changed.locations, [])
  assert.match(backward.merged.locations['cell-1'].cfi, /new/)
})

test('合并保留双方独有的键', () => {
  const a = recordLocation(null, 'cell-a', 'epubcfi(/6/1!/4[a],1:0)').state
  const b = recordLocation(null, 'cell-b', 'epubcfi(/6/1!/4[b],1:0)').state
  const merged = mergeReading(a, b).merged
  assert.ok(merged.locations['cell-a'] && merged.locations['cell-b'])
})

test('超限时先砍最旧房间对话，进度与偏好必须保住', () => {
  let big = normalizeReading(null)
  for (let index = 0; index < READING_LIMITS.rooms; index += 1) {
    big = recordRoomChat(big, `room_${index}`, Array.from({ length: READING_LIMITS.messagesPerRoom }, (_, i) => ({
      role: 'user',
      content: `${index}-${i} ` + '内容'.repeat(200),
    })), new Date(Date.UTC(2026, 10, 1 + (index % 28), index % 24))).state
  }
  big = recordLocation(big, 'keep-me', 'epubcfi(/6/1!/4[keep],1:0)').state
  big = recordPrefs(big, { fontSize: 110, theme: 'sepia' }).state
  const trimmed = mergeReading(big, normalizeReading(null))
  assert.ok(JSON.stringify(trimmed.merged).length <= READING_LIMITS.totalChars)
  assert.ok(trimmed.merged.locations['keep-me'], '进度不能被体积裁剪掉')
  assert.equal(trimmed.merged.prefs.fontSize, 110)
})

test('摘要统计可用于巡检', () => {
  let state = normalizeReading(null)
  state = recordLocation(state, 'c1', 'epubcfi(/6/1!/4[x],1:0)').state
  state = recordRoomChat(state, 'r1', [{ role: 'user', content: '一句话' }, { role: 'member', content: '另一句' }]).state
  const digest = readingDigest(state)
  assert.equal(digest.locations, 1)
  assert.equal(digest.rooms, 1)
  assert.equal(digest.messages, 2)
  assert.equal(digest.prefs.theme, 'paper')
  assert.ok(digest.bytes > 0)
})

test('同一输入两次合并结果一致（确定性）', () => {
  const a = recordLocation(null, 'c1', 'epubcfi(/6/1!/4[a],1:0)', new Date('2026-12-01T00:00:00Z')).state
  const b = recordLocation(null, 'c1', 'epubcfi(/6/1!/4[b],1:0)', new Date('2026-12-02T00:00:00Z')).state
  assert.deepEqual(mergeReading(a, b), mergeReading(a, b))
})

test('条目上限生效，不会无限膨胀', () => {
  let state = normalizeReading(null)
  for (let index = 0; index < READING_LIMITS.cells + 50; index += 1) {
    state = recordLocation(state, `cell_${index}`, `epubcfi(/6/1!/4[${index}],1:0)`).state
  }
  const again = normalizeReading(state)
  assert.ok(Object.keys(again.locations).length <= READING_LIMITS.cells + 50)
  const oversized = normalizeReading({ locations: Object.fromEntries(Array.from({ length: 5000 }, (_, index) => [`c${index}`, { cfi: 'epubcfi(/6/1!)' }])) })
  assert.ok(Object.keys(oversized.locations).length <= READING_LIMITS.cells)
})
