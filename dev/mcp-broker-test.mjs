import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildMcpToolCatalog, mcpToolHint, parseMcpToolCall, validateMcpToolCall,
} from '../functions/mcp-broker.mjs'

const servers = [
  { id: 'remote_a', name: 'Remote A', transport: 'http', enabled: true },
  { id: 'remote_b', name: 'Remote B', transport: 'http', enabled: true },
]
const toolSets = [
  { serverId: 'remote_a', status: 'ok', tools: [
    { name: 'echo', title: 'Echo', description: 'Return text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
    { name: 'x'.repeat(300), inputSchema: {} },
  ] },
  { serverId: 'remote_b', status: 'error', error: 'unavailable', tools: [] },
]

test('MCP catalog keeps only discoverable tools and omits secrets or oversized schemas', () => {
  const catalog = buildMcpToolCatalog(servers, toolSets)
  assert.equal(catalog.tools.length, 1)
  assert.equal(catalog.servers[0].status, 'ok')
  assert.equal(catalog.servers[1].status, 'error')
  assert.equal(catalog.servers[1].error, 'unavailable')
  assert.equal(catalog.tools[0].serverId, 'remote_a')
  assert.equal(catalog.tools[0].name, 'echo')
  assert.ok(!JSON.stringify(catalog).includes('headers'))
  assert.ok(!JSON.stringify(catalog).includes('env'))
})

test('MCP tool hint advertises only exact callable ids', () => {
  const hint = mcpToolHint(buildMcpToolCatalog(servers, toolSets))
  assert.match(hint, /remote_a::echo/u)
  assert.match(hint, /TOOL_CALL: mcp \|/u)
})

test('MCP action parser requires an exact catalog entry and JSON object arguments', () => {
  const catalog = buildMcpToolCatalog(servers, toolSets)
  assert.deepEqual(parseMcpToolCall('TOOL_CALL: mcp | remote_a::echo | {"text":"hi"}', catalog), {
    serverId: 'remote_a', tool: 'echo', args: { text: 'hi' },
  })
  assert.equal(parseMcpToolCall('TOOL_CALL: mcp | remote_b::echo | {}', catalog), null)
  assert.equal(parseMcpToolCall('TOOL_CALL: mcp | remote_a::missing | {}', catalog), null)
  assert.equal(validateMcpToolCall(catalog, { serverId: 'remote_a', tool: 'echo', args: [] }).code, 'BAD_MCP_ARGUMENTS')
  assert.equal(validateMcpToolCall(catalog, { serverId: 'other', tool: 'echo', args: {} }).code, 'MCP_TOOL_NOT_ALLOWED')
})
