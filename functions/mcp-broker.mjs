const MAX_SERVERS = 10
const MAX_TOOLS = 80
const MAX_NAME = 120
const MAX_DESCRIPTION = 800
const MAX_ARGUMENT_BYTES = 128 * 1024
const MCP_ACTION_RE = /TOOL_CALL:\s*mcp\s*\|\s*([^\s|]{1,300})\s*\|\s*(.{0,20000})/iu

function str(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, max)
}

function safeSchema(schema) {
  try {
    const text = JSON.stringify(schema && typeof schema === 'object' ? schema : {})
    if (text.length > 8000) return { type: 'object', truncated: true }
    return JSON.parse(text)
  } catch {
    return {}
  }
}

export function buildMcpToolCatalog(servers = [], toolSets = []) {
  const enabled = (Array.isArray(servers) ? servers : [])
    .filter((server) => server?.enabled !== false && ['http', 'sse'].includes(server.transport))
    .slice(0, MAX_SERVERS)
  const byId = new Map(enabled.map((server) => [str(server.id, 80), server]))
  const toolSetById = new Map()
  for (const item of Array.isArray(toolSets) ? toolSets : []) {
    const serverId = str(item?.serverId, 80)
    if (byId.has(serverId)) toolSetById.set(serverId, item)
  }
  const catalogServers = [...byId.keys()].map((id) => {
    const source = toolSetById.get(id) || {}
    const tools = Array.isArray(source.tools) ? source.tools : []
    return {
      serverId: id,
      serverName: str(byId.get(id).name, 80),
      transport: byId.get(id).transport,
      status: source.status === 'ok' ? 'ok' : 'error',
      error: source.error ? str(source.error, 300) : 'not_discovered',
      tools,
    }
  })
  const tools = catalogServers
    .filter((server) => server.status === 'ok')
    .flatMap((server) => server.tools
      .filter((tool) => typeof tool?.name === 'string' && tool.name.trim() && tool.name.trim().length <= MAX_NAME)
      .map((tool) => ({
        serverId: server.serverId,
        serverName: server.serverName,
        id: `${server.serverId}::${tool.name.trim().slice(0, MAX_NAME)}`,
        name: tool.name.trim().slice(0, MAX_NAME),
        title: str(tool.title || tool.name, MAX_NAME),
        description: str(tool.description, MAX_DESCRIPTION),
        inputSchema: safeSchema(tool.inputSchema),
      })))
    .slice(0, MAX_TOOLS)
  return { version: 1, servers: catalogServers.map(({ tools: _, ...server } = {}) => server), tools }
}

export function mcpToolHint(catalog = { tools: [] }) {
  if (!catalog.tools?.length) return ''
  return [
    '如果用户明确要求使用某个已连接的 MCP 工具，必须严格输出单行工具调用，不能臆造 server 或工具：',
    'TOOL_CALL: mcp | serverId::toolName | {"参数名":"参数值"}',
    '可用工具（参数 Schema 已截断，必须遵守）：',
    JSON.stringify(catalog.tools.map((tool) => ({
      id: tool.id,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }))),
    '后端会验证这个 id 仍在当前目录中，再代为执行；没有匹配工具就直接说明，不要输出工具调用。',
  ].join('\n')
}

export function parseMcpToolCall(text, catalog = { tools: [] }) {
  const match = String(text || '').match(MCP_ACTION_RE)
  if (!match) return null
  const parsed = validateMcpToolCall(catalog, {
    serverToolId: match[1],
    argumentsText: match[2] || '{}',
  })
  if (parsed.error) return null
  return { serverId: parsed.serverId, tool: parsed.tool, args: parsed.args }
}

export function validateMcpToolCall(catalog = { tools: [] }, input = {}) {
  const toolId = str(input.serverToolId || `${input.serverId || ''}::${input.tool || ''}`, 300)
  const tool = (Array.isArray(catalog.tools) ? catalog.tools : []).find((item) => item.id === toolId)
  if (!tool) return { error: 'MCP 工具不在当前可执行目录中', code: 'MCP_TOOL_NOT_ALLOWED', status: 403 }
  let args
  try {
    args = typeof input.args === 'undefined' && input.argumentsText !== undefined
      ? JSON.parse(String(input.argumentsText || '{}'))
      : input.args
  } catch {
    return { error: 'MCP 工具参数必须是 JSON 对象', code: 'BAD_MCP_ARGUMENTS', status: 400 }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { error: 'MCP 工具参数必须是 JSON 对象', code: 'BAD_MCP_ARGUMENTS', status: 400 }
  }
  if (new TextEncoder().encode(JSON.stringify(args)).byteLength > MAX_ARGUMENT_BYTES) {
    return { error: 'MCP 工具参数超过 128KB 限制', code: 'MCP_ARGUMENTS_TOO_LARGE', status: 413 }
  }
  return { serverId: tool.serverId, tool: tool.name, args }
}
