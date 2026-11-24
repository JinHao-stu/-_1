import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createConversationSaveQueue, createMessageStore, createThreadCoordinator,
} from '../app/src/lib/chat-concurrency.js'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('conversation saves finish in invocation order even when the first request is slow', async () => {
  const first = deferred()
  const writes = []
  const queue = createConversationSaveQueue(async (record) => {
    writes.push(`${record.id}:${record.messages.at(-1).content}`)
    if (record.messages.at(-1).content === 'old') await first.promise
  })

  const oldSave = queue.save({ id: 'A', messages: [{ content: 'old' }] })
  const newSave = queue.save({ id: 'A', messages: [{ content: 'new' }] })
  const otherSave = queue.save({ id: 'B', messages: [{ content: 'other' }] })

  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(writes, ['A:old', 'B:other'], 'same-conversation writes must wait; other conversations must not')
  first.resolve()
  await Promise.all([oldSave, newSave, otherSave])

  assert.deepEqual(writes, ['A:old', 'B:other', 'A:new'])
})

test('a rejected conversation save does not block a newer snapshot or poison the queue', async () => {
  const writes = []
  const queue = createConversationSaveQueue(async (record) => {
    const content = record.messages.at(-1).content
    writes.push(content)
    if (content === 'old') throw new Error('old write failed')
  })

  const oldSave = queue.save({ id: 'A', messages: [{ content: 'old' }] })
  const newSave = queue.save({ id: 'A', messages: [{ content: 'new' }] })

  await assert.rejects(oldSave, /old write failed/)
  await newSave
  assert.deepEqual(writes, ['old', 'new'])
})

test('deleting a conversation waits for its older save and prevents it from finishing after deletion', async () => {
  const first = deferred()
  const events = []
  const queue = createConversationSaveQueue(
    async (record) => {
      events.push(`save:${record.messages.at(-1).content}`)
      await first.promise
    },
    async (id) => { events.push(`delete:${id}`) },
  )

  const save = queue.save({ id: 'A', messages: [{ content: 'old' }] })
  const removal = queue.remove('A')
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(events, ['save:old'])
  first.resolve()
  await Promise.all([save, removal])
  assert.deepEqual(events, ['save:old', 'delete:A'])
})

test('opening or resetting a thread invalidates every async result from the previous thread', () => {
  const threads = createThreadCoordinator()
  const first = threads.beginRun()
  assert.equal(threads.isCurrent(first), true)

  const second = threads.beginThread()
  assert.equal(threads.isCurrent(first), false)
  assert.equal(threads.isCurrent(second), true)

  const third = threads.beginRun()
  assert.equal(threads.isCurrent(second), false, 'a newer run owns the same thread')
  assert.equal(threads.isCurrent(third), true)
})

test('message updates read the latest ref and stale generations cannot change state', () => {
  const threads = createThreadCoordinator()
  let rendered = []
  const store = createMessageStore((next) => { rendered = next }, threads)
  const first = threads.beginRun()
  store.commit(() => [{ id: 'user', role: 'user', content: 'question' }], first)

  const second = threads.beginRun()
  store.commit((current) => [...current, { id: 'assistant', role: 'assistant', content: 'new' }], second)
  store.commit(() => [{ id: 'wrong', role: 'user' }], first)

  assert.deepEqual(rendered.map((message) => message.id), ['user', 'assistant'])
  assert.equal(store.ref.current, rendered, 'the ref and rendered state must share the committed snapshot')
})

test('streaming and finalization updates never recreate a removed or replaced assistant message', () => {
  const threads = createThreadCoordinator()
  let rendered = []
  let renderCount = 0
  const store = createMessageStore((next) => { rendered = next; renderCount += 1 }, threads)
  const token = threads.beginRun()
  store.commit(() => [
    { id: 'user', role: 'user', content: 'question' },
    { id: 'assistant', role: 'assistant', content: 'partial' },
  ], token)

  store.update('assistant', (message) => ({ ...message, content: 'final' }), token)
  assert.equal(rendered[1].content, 'final')

  store.commit((current) => current.filter((message) => message.id !== 'assistant'), token)
  const rendersAfterRemoval = renderCount
  store.update('assistant', (message) => ({ ...message, content: 'resurrected' }), token)
  store.update('assistant', (message) => ({ ...message, content: 'finalized again' }), token)

  assert.deepEqual(rendered, [{ id: 'user', role: 'user', content: 'question' }])
  assert.equal(renderCount, rendersAfterRemoval, 'updates for a removed message must be discarded without rendering')
})
