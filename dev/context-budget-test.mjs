import assert from 'node:assert/strict'
import test from 'node:test'
import { applyContextBudget, assembleSystem, estimateTokensText, trimHistory } from '../functions/context-budget.mjs'

test('token estimate treats CJK and latin differently', () => {
  assert.equal(estimateTokensText('你好世界'), 4)
  assert.equal(estimateTokensText('hello world'), 3)
  assert.equal(estimateTokensText(''), 0)
})

test('system assembly keeps high priority and drops low priority', () => {
  const sections = [
    { id: 'notes', text: '笔'.repeat(400), priority: 9 },
    { id: 'rules', text: '规则'.repeat(10), priority: 1 },
    { id: 'memory', text: '记忆'.repeat(100), priority: 6 },
  ]
  const { system, manifest } = assembleSystem({ sections, limitTokens: 50 })
  assert.match(system, /规则/)
  assert.equal(manifest.dropped.includes('notes'), true)
  assert.ok(manifest.tokens <= 50)
})

test('mustKeep sections survive even when over budget', () => {
  const sections = [
    { id: 'rules', text: '规'.repeat(80), priority: 1, mustKeep: true },
    { id: 'notes', text: '笔'.repeat(80), priority: 9 },
  ]
  const { manifest } = assembleSystem({ sections, limitTokens: 10 })
  assert.equal(manifest.kept.some((item) => item.id === 'rules'), true)
  assert.equal(manifest.kept.some((item) => item.id === 'notes'), false)
  assert.equal(manifest.overflow, true)
})

test('section maxTokens truncates instead of dropping', () => {
  const { manifest } = assembleSystem({ sections: [{ id: 'memory', text: '记'.repeat(200), priority: 2, maxTokens: 20 }], limitTokens: 100 })
  assert.deepEqual(manifest.truncated, ['memory'])
  assert.ok(manifest.kept[0].tokens <= 20)
})

test('history trimming keeps the newest messages and at least minTurns', () => {
  const messages = Array.from({ length: 20 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: '字'.repeat(100) }))
  const { messages: kept, manifest } = trimHistory(messages, { limitTokens: 250, minTurns: 2 })
  assert.ok(kept.length >= 4)
  assert.equal(kept.at(-1), messages.at(-1))
  assert.ok(manifest.dropped > 0)
})

test('applyContextBudget returns a combined manifest', () => {
  const result = applyContextBudget({
    sections: [{ id: 'rules', text: '规则', priority: 1 }],
    messages: [{ role: 'user', content: '你好' }],
  })
  assert.equal(result.system, '规则')
  assert.equal(result.messages.length, 1)
  assert.ok(result.manifest.totalTokens > 0)
})