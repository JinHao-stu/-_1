import assert from 'node:assert/strict'
import test from 'node:test'
import { escalateBudget, isReasoningModel, resolveTokenBudget, sanitizeMaxTokens, TOKEN_MAX } from '../functions/budget.mjs'
import { classifyFailure, ensureNonEmpty, planRetry, runWithRetry, withOperationTimeout } from '../functions/reliability.mjs'

test('budget applies task floor and reasoning floor', () => {
  const chat = resolveTokenBudget({ task: 'chat', requestedMaxTokens: 256, profile: { model: 'qwen-plus' } })
  assert.equal(chat.maxTokens, 1024)
  assert.equal(chat.tokenParam, 'max_tokens')
  assert.equal(chat.floorApplied, true)

  const reasoner = resolveTokenBudget({ task: 'chat', requestedMaxTokens: 256, profile: { model: 'deepseek-reasoner' } })
  assert.equal(reasoner.maxTokens, 2048)
  assert.equal(reasoner.tokenParam, 'max_completion_tokens')
  assert.equal(reasoner.reasoning, true)

  const big = resolveTokenBudget({ task: 'chat', requestedMaxTokens: 8192, profile: { model: 'gpt-4o' } })
  assert.equal(big.maxTokens, 8192)
  assert.equal(big.floorApplied, false)
})

test('budget sanitizes and caps', () => {
  assert.equal(sanitizeMaxTokens(1), 64)
  assert.equal(sanitizeMaxTokens(999999), TOKEN_MAX)
  assert.equal(sanitizeMaxTokens('abc'), null)
  assert.equal(escalateBudget({ maxTokens: 12000 }).maxTokens, TOKEN_MAX)
  assert.equal(escalateBudget({ maxTokens: 1024 }).maxTokens, 2048)
})

test('reasoning models are detected by name patterns', () => {
  assert.equal(isReasoningModel({ model: 'deepseek-r1' }), true)
  assert.equal(isReasoningModel({ model: 'o3-mini' }), true)
  assert.equal(isReasoningModel({ model: 'qwq-32b' }), true)
  assert.equal(isReasoningModel({ model: 'gpt-4o' }), false)
  assert.equal(isReasoningModel({ model: 'deepseek-flash' }), false)
})

test('failure classification separates retryable and terminal errors', () => {
  assert.equal(classifyFailure(new Error('模型没有返回内容')).code, 'EMPTY')
  assert.equal(classifyFailure(new Error('模型没有返回内容')).retryable, true)
  assert.equal(classifyFailure(Object.assign(new Error('bad'), { status: 401 })).retryable, false)
  assert.equal(classifyFailure(Object.assign(new Error('slow down'), { status: 429 })).retryable, true)
  assert.equal(classifyFailure(Object.assign(new Error('boom'), { status: 503 })).retryable, true)
  const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' })
  assert.equal(classifyFailure(aborted).retryable, false)
})

test('retry plan handles length, abort and attempt limits', () => {
  assert.deepEqual(planRetry({ attempt: 1, text: '', reasoningChars: 10, finishReason: 'length' }), { retry: true, escalate: true, reason: 'length' })
  assert.equal(planRetry({ attempt: 2, text: '' }).retry, false)
  const signal = { aborted: true }
  assert.equal(planRetry({ attempt: 1, text: '', signal }).retry, false)
  assert.equal(planRetry({ attempt: 1, text: 'ok' }).retry, false)
})

test('ensureNonEmpty retries once and reports escalation', async () => {
  const calls = []
  const retries = []
  const result = await ensureNonEmpty(async (attempt, hint) => {
    calls.push({ attempt, hint })
    return attempt === 1 ? { text: '', reasoningChars: 300, finishReason: 'length' } : { text: '终于有内容了' }
  }, { onRetry: (info) => retries.push(info) })
  assert.equal(result.text, '终于有内容了')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].hint.escalate, true)
  assert.equal(retries.length, 1)
})

test('runWithRetry retries transient failures and stops on fatal ones', async () => {
  let attempts = 0
  const ok = await runWithRetry(async () => {
    attempts += 1
    if (attempts === 1) throw new Error('模型没有返回内容')
    return 'ok'
  })
  assert.equal(ok, 'ok')
  assert.equal(attempts, 2)

  let fatalAttempts = 0
  await assert.rejects(() => runWithRetry(async () => {
    fatalAttempts += 1
    throw Object.assign(new Error('unauthorized'), { status: 401 })
  }))
  assert.equal(fatalAttempts, 1)
})

test('withOperationTimeout rejects with a TIMEOUT code', async () => {
  await assert.rejects(() => withOperationTimeout(new Promise(() => {}), { ms: 20 }), (error) => error.code === 'TIMEOUT')
})