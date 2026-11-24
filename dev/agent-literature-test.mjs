import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseToolCall, runAgentTurn } from '../functions/agent-runtime.mjs'

test('agent protocol accepts bounded literature searches', () => {
  assert.deepEqual(parseToolCall('TOOL_CALL: search_literature | CRISPR review'), {
    tool: 'search_literature', query: 'CRISPR review',
  })
  assert.equal(parseToolCall('TOOL_CALL: shell | rm -rf /'), null)
})

test('agent literature tool uses the injected owner-scoped async search callback', async () => {
  const calls = []
  const prompts = []
  const turn = await runAgentTurn({}, {
    callProvider: async (_profile, options) => {
      prompts.push(options.messages.at(-1).content)
      return prompts.length === 1 ? 'TOOL_CALL: search_literature | CRISPR review' : '基于文献摘要的回答'
    },
    messages: [{ role: 'user', content: '查找 CRISPR 综述' }],
    searchLiterature: async (query) => {
      calls.push(query)
      return {
        summary: '证据状态：sufficient\n[1] 服务端摘要\nsnapshotId=server_bound',
        evidenceStatus: 'sufficient',
        hits: 1,
      }
    },
  })
  assert.deepEqual(calls, ['CRISPR review'])
  assert.equal(turn.text, '基于文献摘要的回答')
  assert.deepEqual(turn.toolCalls, [{ tool: 'search_literature', query: 'CRISPR review', hits: 1, evidenceStatus: 'sufficient' }])
  assert.match(prompts[1], /服务端摘要/)
})

test('agent literature failures stay explicitly insufficient instead of becoming evidence', async () => {
  const turn = await runAgentTurn({}, {
    callProvider: async () => 'TOOL_CALL: search_literature | unavailable study',
    messages: [{ role: 'user', content: '检索' }],
    searchLiterature: async () => ({ summary: 'insufficient_evidence：文献检索失败', evidenceStatus: 'insufficient_evidence', hits: 0 }),
  })
  assert.equal(turn.toolCalls[0].evidenceStatus, 'insufficient_evidence')
  assert.equal(turn.toolCalls[0].hits, 0)
})
