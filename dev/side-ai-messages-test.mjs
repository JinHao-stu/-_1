import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSideAiMessages } from '../app/src/lib/side-ai-messages.js'

test('does not append the current question twice', () => {
  const prior = [
    { role: 'assistant', content: '上一轮回答' },
    { role: 'user', content: '当前问题' },
  ]
  const messages = buildSideAiMessages(prior)
  assert.equal(messages.length, 2)
  assert.equal(messages.filter((item) => item.content === '当前问题').length, 1)
  assert.deepEqual(messages[messages.length - 1], { role: 'user', content: '当前问题' })
})

test('drops empty assistant placeholders and unknown roles', () => {
  const messages = buildSideAiMessages([
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: '' },
    { role: 'system', content: 'ignore' },
    { role: 'assistant', content: 'ok' },
  ])
  assert.deepEqual(messages, [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'ok' },
  ])
})

test('tolerates non-array input', () => {
  assert.deepEqual(buildSideAiMessages(null), [])
  assert.deepEqual(buildSideAiMessages('x'), [])
})
