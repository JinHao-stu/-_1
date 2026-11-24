import assert from 'node:assert/strict'
import test from 'node:test'
import { parseToolCall, runAgentTurn } from '../functions/agent-runtime.mjs'

const catalog = { tools: [{ id: 'remote_a::echo', serverId: 'remote_a', name: 'echo' }] }

test('agent runtime parses server-authorized MCP tool calls', () => {
  assert.deepEqual(parseToolCall('TOOL_CALL: mcp | remote_a::echo | {"text":"hi"}', catalog), {
    tool: 'mcp', serverToolId: 'remote_a::echo', args: { text: 'hi' },
  })
  assert.equal(parseToolCall('TOOL_CALL: mcp | remote_a::echo | {"text":"hi"}'), null)
  assert.equal(parseToolCall('TOOL_CALL: mcp | remote_a::echo | not-json', catalog), null)
})

test('agent runtime executes an MCP tool and returns the final answer', async () => {
  const responses = [
    'TOOL_CALL: mcp | remote_a::echo | {"text":"hi"}',
    '工具结果为 hi。',
  ]
  let index = 0
  const calls = []
  const turn = await runAgentTurn({}, {
    callProvider: async () => responses[index++],
    messages: [{ role: 'user', content: '请用 MCP 回声' }],
    mcpCatalog: catalog,
    callMcp: async (input) => {
      calls.push(input)
      return { hits: 1, summary: JSON.stringify({ content: [{ type: 'text', text: 'hi' }] }) }
    },
  })
  assert.equal(turn.text, '工具结果为 hi。')
  assert.deepEqual(calls, [{ serverToolId: 'remote_a::echo', args: { text: 'hi' } }])
  assert.deepEqual(turn.toolCalls, [{ tool: 'mcp', query: 'remote_a::echo', hits: 1, serverToolId: 'remote_a::echo' }])
})

test('MCP tool failures remain visible to the model instead of being invented', async () => {
  const responses = [
    'TOOL_CALL: mcp | remote_a::echo | {}',
    'MCP 工具失败：远端不可用。',
  ]
  let index = 0
  const turn = await runAgentTurn({}, {
    callProvider: async () => responses[index++],
    messages: [{ role: 'user', content: '调用 MCP' }],
    mcpCatalog: catalog,
    callMcp: async () => { throw new Error('远端不可用') },
  })
  assert.equal(turn.toolCalls[0].hits, 0)
  assert.equal(turn.toolCalls[0].evidenceStatus, 'unverified')
  assert.equal(turn.text, 'MCP 工具失败：远端不可用。')
})
