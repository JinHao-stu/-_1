import assert from 'node:assert/strict'
import test from 'node:test'

globalThis.window = { location: { protocol: 'https:', hostname: 'coisle.example', search: '' } }
const originalFetch = globalThis.fetch

function sseResponse(blocks) {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream({
    start(controller) {
      for (const block of blocks) controller.enqueue(encoder.encode(block))
      controller.close()
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
}

const { streamTeamChat } = await import('../app/src/lib/api.js')

test('team stream parses status, message chunks, and final chat', async () => {
  globalThis.fetch = async () => sseResponse([
    'event: status\ndata: {"note":"指派给 A","speakers":[{"id":"a","name":"A"}]}\n\n',
    'event: message\ndata: {"message":{"id":"m1","role":"member","name":"A","content":"第一段"}}\n\n',
    'event: message\ndata: {"message":{"id":"m2","role":"member","name":"B","content":"第二段"}}\n\nevent: done\ndata: {"chat":{"messages":[{"id":"u"},{"id":"m1"},{"id":"m2"}]},"messages":[]}\n\n',
  ])
  const events = []
  const final = await streamTeamChat('team-1', { message: 'hi' }, { onEvent: (event, data) => events.push([event, data]) })
  assert.equal(events.length, 3)
  assert.equal(events[0][0], 'status')
  assert.equal(events[0][1].note, '指派给 A')
  assert.deepEqual(events.filter(([event]) => event === 'message').map(([, data]) => data.message.id), ['m1', 'm2'])
  assert.equal(final.chat.messages.length, 3)
})

test('team stream surfaces upstream error events', async () => {
  globalThis.fetch = async () => sseResponse(['event: error\ndata: {"message":"模型失败","code":"TEAM_STREAM_FAILED"}\n\n'])
  await assert.rejects(
    () => streamTeamChat('team-1', { message: 'hi' }, {}),
    (error) => error.code === 'TEAM_STREAM_FAILED' && /模型失败/.test(error.message),
  )
})

test('team stream reports unsupported servers for fallback', async () => {
  globalThis.fetch = async () => new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } })
  await assert.rejects(
    () => streamTeamChat('team-1', { message: 'hi' }, {}),
    (error) => error.code === 'STREAM_UNSUPPORTED',
  )
})

test('team stream throws when the connection ends without a done event', async () => {
  globalThis.fetch = async () => sseResponse(['event: message\ndata: {"message":{"id":"m1"}}\n\n'])
  await assert.rejects(() => streamTeamChat('team-1', { message: 'hi' }, {}), /最终结果/)
})

test.after(() => { globalThis.fetch = originalFetch })
test('thread and reply metadata survive normalization', async () => {
  const { normalizeChatMessage } = await import('../functions/teamchat.mjs')
  const message = normalizeChatMessage({
    role: 'user', content: '追问', threadId: 'm-root',
    replyTo: { id: 'm-root', name: 'A', excerpt: '上文', ignored: 'x' },
  })
  assert.equal(message.threadId, 'm-root')
  assert.equal(message.replyTo.id, 'm-root')
  assert.equal(message.replyTo.excerpt, '上文')
  assert.equal('ignored' in message.replyTo, false)
  assert.equal(normalizeChatMessage({ role: 'member', content: 'x' }).replyTo, null)
})
