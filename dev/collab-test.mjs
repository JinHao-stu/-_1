import assert from 'node:assert/strict'
import test from 'node:test'
import { appendRoomMessage, createRoom, normalizeRoom, roomSince } from '../functions/collab.mjs'

const T0 = 1_700_000_000_000

test('createRoom 生成合法随机 id 并规范化种子消息', () => {
  const room = createRoom({
    title: '贝叶斯协作',
    author: '瑞宇',
    messages: [
      { id: 'm1', role: 'user', content: '先验是什么？', at: T0 },
      { id: 'm2', role: 'assistant', content: '先验是更新前的信念。', at: T0 + 1 },
      { id: 'bad', role: 'system', content: '忽略' },
    ],
  }, T0 + 10)
  assert.match(room.id, /^c_[0-9a-f]{32}$/)
  assert.equal(room.title, '贝叶斯协作')
  assert.equal(room.messages.length, 2)
  assert.equal(room.messages[0].author, '瑞宇')
  assert.equal(room.messages[1].author, 'COISLE')
})

test('appendRoomMessage 追加消息并更新 updatedAt', () => {
  const room = createRoom({ title: 't' }, T0)
  const result = appendRoomMessage(room, { id: 'm3', role: 'user', content: '继续', author: '访客' }, T0 + 50)
  assert.equal(result.duplicate, false)
  assert.equal(result.room.messages.length, 1)
  assert.equal(result.room.updatedAt, T0 + 50)
  assert.equal(result.message.id, 'm3')
})

test('appendRoomMessage 对重复 id 幂等', () => {
  const room = createRoom({ messages: [{ id: 'm1', role: 'user', content: 'hi', at: T0 }] }, T0)
  const first = appendRoomMessage(room, { id: 'm1', role: 'user', content: 'hi again' }, T0 + 1)
  assert.equal(first.duplicate, true)
  assert.equal(first.room.messages.length, 1)
  assert.equal(first.message.content, 'hi')
})

test('appendRoomMessage 拒绝空内容', () => {
  const room = createRoom({}, T0)
  assert.throws(() => appendRoomMessage(room, { role: 'user', content: '   ' }, T0), (error) => error.code === 'COLLAB_EMPTY_MESSAGE')
})

test('roomSince 只返回指定时间之后的消息', () => {
  const room = createRoom({
    messages: [
      { id: 'a', role: 'user', content: '1', at: T0 },
      { id: 'b', role: 'assistant', content: '2', at: T0 + 100 },
    ],
  }, T0)
  const delta = roomSince(room, T0 + 10)
  assert.deepEqual(delta.messages.map((message) => message.id), ['b'])
  assert.equal(roomSince(room, 0).messages.length, 2)
})

test('normalizeRoom 丢弃非法 id 与超长内容', () => {
  assert.equal(normalizeRoom({ id: 'not-a-room' }), null)
  const room = normalizeRoom({
    id: 'c_0123456789abcdef0123456789abcdef',
    title: 'x'.repeat(400),
    messages: [{ id: 'm', role: 'user', content: 'y'.repeat(20_000) }],
  })
  assert.equal(room.title.length, 120)
  assert.equal(room.messages[0].content.length, 8000)
})