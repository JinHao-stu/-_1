import { lookup as defaultLookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

const STORE_VERSION = 1
const MAX_SERVERS = 50
const MAX_IMPORT_ITEMS = 200
const ID_RE = /^[A-Za-z0-9_-]{3,80}$/
const TRANSPORTS = new Set(['stdio', 'http', 'sse'])
const LIMITS = {
  name: 80,
  description: 300,
  command: 300,
  arg: 300,
  args: 40,
  url: 1200,
  envKeys: 40,
  envKey: 100,
  headerValue: 8192,
  note: 2000,
}
const EXECUTION_LIMITS = {
  responseBytes: 1024 * 1024,
  argumentBytes: 128 * 1024,
  tools: 100,
  pages: 5,
  redirects: 3,
  timeoutMs: 30000,
  maxTimeoutMs: 60000,
  session: 512,
}
const INITIALIZE_PARAMS = {
  protocolVersion: '2025-03-26',
  capabilities: {},
  clientInfo: { name: 'COISLE', version: '1.0' },
}

function httpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function nowISO() {
  return new Date().toISOString()
}

function uid() {
  return `mcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function str(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .trim()
    .slice(0, max)
}

function safeKey(value) {
  return String(value == null ? '' : value).trim().replace(/[^\w.-]/g, '').slice(0, LIMITS.envKey)
}

function stringMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    const key = safeKey(k)
    if (!key) continue
    out[key] = String(v == null ? '' : v)
  }
  return out
}

function removeUrlCredentials(value) {
  try {
    const parsed = new URL(String(value || ''))
    if (!parsed.username && !parsed.password) return String(value)
    parsed.username = ''
    parsed.password = ''
    return parsed.toString()
  } catch {
    return String(value || '')
  }
}

function normalizeRemoteUrl(value, label) {
  const url = str(value, LIMITS.url)
  if (!url) return ''
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw httpError(`「${label}」的 MCP URL 无效`)
  }
  if (parsed.username || parsed.password) {
    throw httpError(`「${label}」的 MCP URL 不能包含凭据，请改用 headers 或 env`)
  }
  return url
}

function normalizeTransport(raw, command, url) {
  const explicit = String(raw?.type || raw?.transport || '').toLowerCase()
  if (explicit === 'streamable-http' || explicit === 'streamablehttp') return 'http'
  if (TRANSPORTS.has(explicit)) return explicit
  if (command) return 'stdio'
  if (url) return /\/sse\/?$/i.test(url) ? 'sse' : 'http'
  return ''
}

function buildServer(raw, name, source = 'import') {
  const now = nowISO()
  const label = str(name || raw?.name || raw?.id, LIMITS.name)
  const command = str(raw?.command, LIMITS.command)
  const url = normalizeRemoteUrl(raw?.url || raw?.endpoint, label)
  const transport = normalizeTransport(raw, command, url)
  if (!label) throw httpError('MCP Server 缺少名称')
  if (!transport) throw httpError(`「${label}」既没有 command 也没有 url`)
  if (transport === 'stdio' && !command) throw httpError(`「${label}」是 stdio，但缺少 command`)
  if (transport !== 'stdio' && !url) throw httpError(`「${label}」是远程连接，但缺少 url`)
  if (transport !== 'stdio' && !/^https?:\/\//i.test(url)) throw httpError(`「${label}」的 url 必须以 http(s):// 开头`)
  const args = Array.isArray(raw?.args) ? raw.args.map((a) => str(a, LIMITS.arg)).filter(Boolean).slice(0, LIMITS.args) : []
  if (raw?.args != null && !Array.isArray(raw.args)) throw httpError(`「${label}」的 args 必须是数组`)
  const env = stringMap(raw?.env)
  const headers = stringMap(raw?.headers)
  const description = str(raw?.description || raw?.note, LIMITS.description)
  return {
    id: ID_RE.test(String(raw?.id || '')) ? String(raw.id) : uid(),
    name: label,
    description,
    transport,
    command: transport === 'stdio' ? command : '',
    args: transport === 'stdio' ? args : [],
    url: transport === 'stdio' ? '' : url,
    envKeys: Object.keys(env),
    headerKeys: Object.keys(headers),
    env,
    headers,
    enabled: raw?.enabled !== false,
    source,
    createdAt: now,
    updatedAt: now,
  }
}

export function publicServer(server) {
  const { env, headers, ...rest } = server || {}
  return {
    ...rest,
    ...(rest.url ? { url: removeUrlCredentials(rest.url) } : {}),
    envKeys: Array.isArray(rest.envKeys) ? rest.envKeys : [],
    headerKeys: Array.isArray(rest.headerKeys) ? rest.headerKeys : [],
    hasSecrets: Boolean(env && Object.keys(env).length) || Boolean(headers && Object.keys(headers).length),
  }
}

export function ensureMcpDoc(doc) {
  const data = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {}
  const rawList = Array.isArray(data.servers) ? data.servers : []
  const seen = new Set()
  const servers = []
  for (const item of rawList.slice(0, MAX_SERVERS)) {
    if (!item || typeof item !== 'object') continue
    try {
      const clean = {
        id: ID_RE.test(String(item.id || '')) ? String(item.id) : uid(),
        name: str(item.name, LIMITS.name),
        description: str(item.description, LIMITS.description),
        transport: TRANSPORTS.has(item.transport) ? item.transport : 'stdio',
        command: str(item.command, LIMITS.command),
        args: Array.isArray(item.args) ? item.args.map((a) => str(a, LIMITS.arg)).slice(0, LIMITS.args) : [],
        url: removeUrlCredentials(str(item.url, LIMITS.url)),
        envKeys: (Array.isArray(item.envKeys) ? item.envKeys : []).map(safeKey).filter(Boolean).slice(0, LIMITS.envKeys),
        headerKeys: (Array.isArray(item.headerKeys) ? item.headerKeys : []).map(safeKey).filter(Boolean).slice(0, LIMITS.envKeys),
        env: stringMap(item.env),
        headers: stringMap(item.headers),
        enabled: item.enabled !== false,
        source: str(item.source, 20) || 'import',
        createdAt: item.createdAt || nowISO(),
        updatedAt: item.updatedAt || nowISO(),
      }
      if (!clean.name) continue
      const key = clean.name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      servers.push(clean)
    } catch { /* skip broken entries */ }
  }
  return { version: STORE_VERSION, servers }
}

export function listServers(doc) {
  return ensureMcpDoc(doc).servers.map(publicServer)
}

function extractServers(input) {
  if (typeof input === 'string') {
    let parsed
    try { parsed = JSON.parse(input) } catch { throw httpError('配置不是合法 JSON。请粘贴 Claude Desktop / Cursor 的 mcpServers 配置。') }
    return extractServers(parsed)
  }
  if (Array.isArray(input)) return input.map((raw) => ({ raw, name: raw?.name || raw?.id }))
  if (!input || typeof input !== 'object') return []
  const container = input.mcpServers || input.servers || input.mcp?.mcpServers || input.mcp?.servers || input.mcp || null
  if (container && typeof container === 'object' && !Array.isArray(container) && !container.command && !container.url) {
    return Object.entries(container).map(([name, raw]) => ({ raw, name }))
  }
  if (Array.isArray(container)) return container.map((raw) => ({ raw, name: raw?.name || raw?.id }))
  if (container && typeof container === 'object') return [{ raw: container, name: container.name || container.id || input.name }]
  if (input.command || input.url) return [{ raw: input, name: input.name || input.id }]
  return []
}

export function importMcpServers(doc, input) {
  const incoming = extractServers(input)
  if (!incoming.length) {
    throw httpError('没有找到 MCP Server。请提供 { "mcpServers": { "名称": { "command": "...", "args": [] } } }。')
  }
  const data = ensureMcpDoc(doc)
  const existing = new Set(data.servers.map((s) => s.name.toLowerCase()))
  const added = []
  const reasons = []
  let skipped = 0
  for (const { raw, name } of incoming.slice(0, MAX_IMPORT_ITEMS)) {
    if (data.servers.length + added.length >= MAX_SERVERS) { skipped += 1; reasons.push(`最多 ${MAX_SERVERS} 个 MCP Server`); continue }
    try {
      const server = buildServer(raw, name)
      const key = server.name.toLowerCase()
      if (existing.has(key)) { skipped += 1; reasons.push(`「${server.name}」已存在`); continue }
      existing.add(key)
      added.push(server)
    } catch (err) {
      skipped += 1
      if (reasons.length < 5) reasons.push(err.message)
    }
  }
  if (!added.length) throw httpError(`导入失败：${reasons[0] || '没有有效配置'}`, 400)
  data.servers = [...added, ...data.servers]
  return {
    imported: added.length,
    skipped,
    total: incoming.length,
    servers: added.map(publicServer),
    reasons,
    doc: data,
  }
}

export function updateMcpServer(doc, id, patch) {
  const serverId = String(id || '')
  if (!ID_RE.test(serverId)) throw httpError('MCP Server ID 无效')
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw httpError('更新内容格式无效')
  const data = ensureMcpDoc(doc)
  const index = data.servers.findIndex((s) => s.id === serverId)
  if (index === -1) throw httpError('MCP Server 不存在', 404)
  const next = { ...data.servers[index] }
  if (patch.name !== undefined) {
    const name = str(patch.name, LIMITS.name)
    if (!name) throw httpError('MCP Server 名称不能为空')
    if (data.servers.some((s, i) => i !== index && s.name.toLowerCase() === name.toLowerCase())) throw httpError('同名 MCP Server 已存在')
    next.name = name
  }
  if (patch.description !== undefined) next.description = str(patch.description, LIMITS.description)
  if (patch.transport !== undefined || patch.command !== undefined || patch.args !== undefined || patch.url !== undefined) {
    const command = patch.command !== undefined ? str(patch.command, LIMITS.command) : next.command
    const url = patch.url !== undefined ? normalizeRemoteUrl(patch.url, next.name) : next.url
    const args = patch.args !== undefined
      ? (Array.isArray(patch.args) ? patch.args.map((item) => str(item, LIMITS.arg)).filter(Boolean).slice(0, LIMITS.args) : (() => { throw httpError(`「${next.name}」的 args 必须是数组`) })())
      : next.args
    const transport = patch.transport !== undefined ? normalizeTransport({ transport: patch.transport }, command, url) : next.transport
    if (!TRANSPORTS.has(transport)) throw httpError(`「${next.name}」的 transport 无效`)
    if (transport === 'stdio') {
      if (!command) throw httpError(`「${next.name}」是 stdio，但缺少 command`)
      next.command = command
      next.args = args
      next.url = ''
    } else {
      if (!url) throw httpError(`「${next.name}」是远程连接，但缺少 url`)
      if (!/^https?:\/\//i.test(url)) throw httpError(`「${next.name}」的 url 必须以 http(s):// 开头`)
      next.command = ''
      next.args = []
      next.url = url
    }
    next.transport = transport
  }
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled)
  if (patch.env !== undefined) {
    const env = { ...next.env, ...stringMap(patch.env) }
    for (const key of Object.keys(env)) if (!env[key]) delete env[key]
    next.env = env
    next.envKeys = Object.keys(env)
  }
  if (patch.headers !== undefined) {
    const headers = { ...next.headers, ...stringMap(patch.headers) }
    for (const key of Object.keys(headers)) if (!headers[key]) delete headers[key]
    next.headers = headers
    next.headerKeys = Object.keys(headers)
  }
  next.updatedAt = nowISO()
  data.servers[index] = next
  return { server: publicServer(next), doc: data }
}

export function removeMcpServer(doc, id) {
  const serverId = String(id || '')
  if (!ID_RE.test(serverId)) throw httpError('MCP Server ID 无效')
  const data = ensureMcpDoc(doc)
  const next = data.servers.filter((s) => s.id !== serverId)
  const deleted = next.length !== data.servers.length
  data.servers = next
  return { doc: data, deleted }
}

function mcpError(message, statusCode = 502, code = 'MCP_FAILED') {
  return Object.assign(new Error(message), { statusCode, code })
}

function ipv4Parts(value) {
  return value.split('.').map(Number)
}

function publicIpv4(value) {
  const [a, b, c] = ipv4Parts(value)
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || (a === 203 && b === 0)
    || (a === 192 && b === 0 && c === 2)
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
  )
}

// Expand IPv6 before checking mapped/compatible IPv4 and special-use prefixes.
function ipv6Parts(value) {
  let address = value.toLowerCase().split('%')[0]
  if (address.includes('.')) {
    const index = address.lastIndexOf(':')
    const v4 = address.slice(index + 1)
    const [a, b, c, d] = ipv4Parts(v4)
    address = `${address.slice(0, index)}:${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = address.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  if (left.length + right.length > (halves.length === 2 ? 7 : 8)) return null
  const words = halves.length === 2
    ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
    : left
  if (words.length !== 8 || words.some((word) => !/^[0-9a-f]{1,4}$/.test(word))) return null
  return words.map((word) => parseInt(word, 16))
}

export function isPublicMcpAddress(value) {
  const address = String(value || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(address) === 4) return publicIpv4(address)
  if (isIP(address) !== 6) return false
  const words = ipv6Parts(address)
  if (!words) return false
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    return publicIpv4(words.slice(6).map((word) => `${word >> 8}.${word & 255}`).join('.'))
  }
  if (words.slice(0, 6).every((word) => word === 0)) return false
  // Conservatively reject NAT64, 6to4, Teredo, documentation and non-global ranges.
  if (words[0] === 0x64 && words[1] === 0xff9b) return false
  if (words[0] === 0x2002) return false
  if (words[0] === 0x2001 && [0, 2, 0x10, 0x20].includes(words[1])) return false
  if (words[0] === 0x2001 && words[1] === 0xdb8) return false
  return words[0] >= 0x2000 && words[0] <= 0x3fff
}

async function validateMcpUrl(input, { lookup = defaultLookup } = {}) {
  let url
  try { url = new URL(String(input || '')) } catch { throw mcpError('MCP URL 无效', 400, 'INVALID_URL') }
  if (!['http:', 'https:'].includes(url.protocol)) throw mcpError('MCP 只允许 HTTP(S) 连接', 400, 'INVALID_SCHEME')
  if (url.username || url.password) throw mcpError('MCP URL 不能包含凭据', 400, 'CREDENTIALS_IN_URL')
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost')
    || /\.(?:local|internal|home\.arpa)$/.test(hostname) || !hostname.includes('.')) {
    throw mcpError('禁止访问本地或保留的 MCP 地址', 400, 'PRIVATE_ADDRESS')
  }
  if (isIP(hostname)) {
    if (!isPublicMcpAddress(hostname)) throw mcpError('禁止访问私网、链路本地或元数据 MCP 地址', 400, 'PRIVATE_ADDRESS')
    return { url, addresses: [{ address: hostname, family: isIP(hostname) }] }
  }
  let records
  try {
    records = await lookup(hostname, { all: true, verbatim: true })
  } catch {
    throw mcpError('无法解析 MCP 域名', 400, 'DNS_FAILED')
  }
  if (!records?.length || records.some((record) => !isPublicMcpAddress(record.address))) {
    throw mcpError('MCP 域名解析到私网或保留地址', 400, 'PRIVATE_ADDRESS')
  }
  return { url, addresses: records.map((record) => ({ address: record.address, family: record.family === 6 ? 6 : 4 })) }
}

export async function assertPublicMcpUrl(input, options = {}) {
  return (await validateMcpUrl(input, options)).url
}

function createPinnedResolver(lookup = defaultLookup) {
  const cache = new Map()
  return {
    async resolve(input) {
      let candidate
      try { candidate = new URL(String(input || '')) } catch { return validateMcpUrl(input, { lookup }) }
      const origin = candidate.origin
      const cached = cache.get(origin)
      if (cached) return { url: candidate, ...cached }
      const validated = await validateMcpUrl(candidate, { lookup })
      cache.set(origin, validated.addresses)
      return validated
    },
  }
}

function pinnedLookupCallback(addresses) {
  return (hostname, options, callback) => {
    const requestedFamily = typeof options === 'object' ? options.family : undefined
    const record = (requestedFamily === 4 || requestedFamily === 6
      ? addresses.find((item) => item.family === requestedFamily)
      : undefined) || addresses[0]
    if (!record) return callback(new Error('MCP DNS pin is unavailable'), undefined, undefined)
    callback(null, record.address, record.family)
  }
}

function safeHeaders(input) {
  const headers = new Headers()
  for (const [key, value] of Object.entries(stringMap(input))) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(key)) continue
    if (String(value).length > LIMITS.headerValue || /[\r\n\0]/.test(String(value))) {
      throw mcpError('MCP 请求头无效或过长', 400, 'BAD_HEADER')
    }
    try { headers.set(key, String(value)) } catch { throw mcpError('MCP 请求头无效', 400, 'BAD_HEADER') }
  }
  return headers
}

function sessionHeader(response) {
  const value = String(response.headers.get('mcp-session-id') || '').trim()
  if (!value) return ''
  if (value.length > EXECUTION_LIMITS.session || !/^[\x21-\x7e]+$/.test(value)) {
    throw mcpError('MCP 服务返回了无效的会话 ID', 502, 'MCP_BAD_RESPONSE')
  }
  return value
}

async function readBounded(response, max = EXECUTION_LIMITS.responseBytes) {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > max) {
    try { await response.body?.cancel() } catch { /* already closed */ }
    throw mcpError('MCP 响应超过大小限制', 502, 'MCP_RESPONSE_TOO_LARGE')
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > max) throw mcpError('MCP 响应超过大小限制', 502, 'MCP_RESPONSE_TOO_LARGE')
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    try { await reader.cancel() } catch { /* already closed */ }
  }
}

async function readSseEndpoint(response) {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > EXECUTION_LIMITS.responseBytes) {
    try { await response.body?.cancel() } catch { /* already closed */ }
    throw mcpError('MCP 响应超过大小限制', 502, 'MCP_RESPONSE_TOO_LARGE')
  }
  if (!response.body) throw mcpError('MCP SSE 服务没有返回 endpoint 事件', 502, 'MCP_BAD_RESPONSE')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let buffer = ''
  let event = 'message'
  let data = []

  const consume = (flush = false) => {
    while (true) {
      const match = /\r\n|\r|\n/.exec(buffer)
      // A trailing CR may be the first half of a split CRLF sequence.
      if (!match || (!flush && match[0] === '\r' && match.index === buffer.length - 1)) return ''
      const line = buffer.slice(0, match.index)
      buffer = buffer.slice(match.index + match[0].length)
      if (!line) {
        const value = data.join('\n').trim()
        const name = event
        event = 'message'
        data = []
        if (name === 'endpoint' && value) return value
        continue
      }
      if (line.startsWith(':')) continue
      const colon = line.indexOf(':')
      const field = colon < 0 ? line : line.slice(0, colon)
      let value = colon < 0 ? '' : line.slice(colon + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > EXECUTION_LIMITS.responseBytes) throw mcpError('MCP 响应超过大小限制', 502, 'MCP_RESPONSE_TOO_LARGE')
      buffer += decoder.decode(value, { stream: true })
      const endpoint = consume()
      if (endpoint) return endpoint
    }
    buffer += decoder.decode()
    const endpoint = consume(true)
    if (endpoint) return endpoint
  } finally {
    try { await reader.cancel() } catch { /* already closed */ }
  }
  throw mcpError('MCP SSE 服务没有返回 endpoint 事件', 502, 'MCP_BAD_RESPONSE')
}

function sseMessages(text) {
  const messages = []
  for (const block of text.replace(/\r\n/g, '\n').split('\n\n')) {
    const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim() || 'message'
    const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
    if (data) messages.push({ event, data })
  }
  return messages
}

function rpcResult(response, id) {
  if (!response || response.jsonrpc !== '2.0' || response.id !== id) {
    throw mcpError('MCP 服务返回了不匹配的 JSON-RPC 响应', 502, 'MCP_BAD_RESPONSE')
  }
  if (response.error) {
    const message = str(response.error.message, 300) || `JSON-RPC error ${response.error.code ?? ''}`
    throw mcpError(`MCP 远程错误：${message}`, 502, 'MCP_REMOTE_ERROR')
  }
  if (!response.result || typeof response.result !== 'object' || Array.isArray(response.result)) {
    throw mcpError('MCP 服务缺少有效 result', 502, 'MCP_BAD_RESPONSE')
  }
  return response.result
}

function sanitizeTools(items) {
  if (!Array.isArray(items)) throw mcpError('MCP tools/list 返回格式无效', 502, 'MCP_BAD_RESPONSE')
  if (items.length > EXECUTION_LIMITS.tools) throw mcpError(`MCP 工具超过 ${EXECUTION_LIMITS.tools} 个限制`, 502, 'MCP_TOO_MANY_TOOLS')
  return items.map((item) => {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 200) {
      throw mcpError('MCP 工具名称无效', 502, 'MCP_BAD_RESPONSE')
    }
    return {
      name: item.name,
      ...(item.title ? { title: str(item.title, 300) } : {}),
      ...(item.description ? { description: str(item.description, 4000) } : {}),
      inputSchema: item.inputSchema && typeof item.inputSchema === 'object' ? item.inputSchema : { type: 'object' },
      ...(item.outputSchema && typeof item.outputSchema === 'object' ? { outputSchema: item.outputSchema } : {}),
      ...(item.annotations && typeof item.annotations === 'object' ? { annotations: item.annotations } : {}),
    }
  })
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

function defaultMcpRequest(url, options) {
  return (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options)
}

function requestResponse(url, request) {
  return new Promise((resolve, reject) => {
    request.once('response', (incoming) => {
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue
        for (const item of Array.isArray(value) ? value : [value]) {
          try { headers.append(name, String(item)) } catch { /* skip invalid duplicate */ }
        }
      }
      let controller = null
      const buffered = []
      let streamError = null
      const deliver = (chunk) => {
        if (!controller) buffered.push(chunk)
        else controller.enqueue(new Uint8Array(chunk))
      }
      incoming.on('data', deliver)
      incoming.on('error', (error) => {
        streamError = error
        if (controller) controller.error(error)
      })
      incoming.once('close', () => {
        if (controller) {
          if (streamError) controller.error(streamError)
          else controller.close()
        }
      })
      const body = new ReadableStream({
        start(control) {
          controller = control
          while (buffered.length) controller.enqueue(new Uint8Array(buffered.shift()))
          if (incoming.destroyed && !streamError) controller.close()
          else if (streamError) controller.error(streamError)
        },
        cancel() {
          incoming.destroy()
        },
      })
      const status = Number(incoming.statusCode || 0)
      resolve({
        status,
        ok: status >= 200 && status < 300,
        headers,
        body,
        url: String(url),
      })
    })
    request.once('error', reject)
  })
}

function createPinnedTransport(requestImpl = defaultMcpRequest, lookup = defaultLookup, resolver = createPinnedResolver(lookup), timeout = EXECUTION_LIMITS.timeoutMs) {

  async function sendOnce(url, method, headers, body, signal, timeout) {
    const plainHeaders = Object.fromEntries(headers.entries())
    delete plainHeaders.host
    plainHeaders.host = url.host
    const options = {
      method,
      path: `${url.pathname}${url.search}`,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      headers: plainHeaders,
      timeout,
      signal,
    }
    if (url.protocol === 'https:') options.servername = url.hostname
    const resolved = await resolver.resolve(url)
    options.lookup = pinnedLookupCallback(resolved.addresses)
    let request
    try {
      request = requestImpl(url, options)
    } catch (error) {
      if (error?.code) throw error
      throw mcpError('无法连接 MCP 服务，请检查 URL、网络与认证', 502, 'MCP_CONNECTION_FAILED')
    }
    if (body !== undefined && body !== null) {
      if (typeof request.write === 'function') request.end(body)
    } else if (typeof request.end === 'function') {
      request.end()
    }
    try {
      return await requestResponse(url, request)
    } catch (error) {
      try { request.destroy() } catch { /* already ended */ }
      if (error?.code || signal?.aborted) throw error
      throw mcpError('无法连接 MCP 服务，请检查 URL、网络与认证', 502, 'MCP_CONNECTION_FAILED')
    }
  }

  return async (rawUrl, init = {}) => {
    const requestTimeout = Math.max(1, Math.min(EXECUTION_LIMITS.maxTimeoutMs, Number(timeout) || EXECUTION_LIMITS.timeoutMs))
    let target = await resolver.resolve(rawUrl)
    let method = init.method || 'POST'
    let body = init.body
    let headers = new Headers(init.headers || {})
    for (let redirects = 0; redirects <= EXECUTION_LIMITS.redirects; redirects += 1) {
      const response = await sendOnce(target.url, method, headers, body, init.signal, requestTimeout)
      if (!REDIRECT_STATUSES.has(response.status)) return response
      const location = response.headers.get('location')
      try { await response.body?.cancel() } catch { /* already closed */ }
      if (!location) throw mcpError('MCP 重定向缺少 Location', 502, 'MCP_UPSTREAM_HTTP')
      if (redirects === EXECUTION_LIMITS.redirects) throw mcpError('MCP 重定向次数超过限制', 502, 'MCP_TOO_MANY_REDIRECTS')
      const next = await resolver.resolve(new URL(location, target.url))
      if (next.url.origin !== target.url.origin) headers = new Headers()
      if ([301, 302, 303].includes(response.status) && method === 'POST') {
        method = 'GET'
        body = undefined
      }
      target = next
    }
    throw mcpError('MCP 重定向次数超过限制', 502, 'MCP_TOO_MANY_REDIRECTS')
  }
}

async function remoteClient(server, options = {}) {
  const { lookup = defaultLookup, signal, timeoutMs = EXECUTION_LIMITS.timeoutMs } = options
  const pinnedTransport = !options.fetchImpl
  const resolver = pinnedTransport ? createPinnedResolver(lookup) : null
  const fetchImpl = options.fetchImpl || createPinnedTransport(options.requestImpl, lookup, resolver, timeoutMs)
  const timeout = Math.max(1, Math.min(EXECUTION_LIMITS.maxTimeoutMs, Number(timeoutMs) || EXECUTION_LIMITS.timeoutMs))
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeout)
  const externalAbort = () => controller.abort()
  signal?.addEventListener('abort', externalAbort, { once: true })
  if (signal?.aborted) controller.abort()
  const deadline = (promise) => new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback, value) => {
      if (settled) return
      settled = true
      controller.signal.removeEventListener('abort', abort)
      callback(value)
    }
    const abort = () => finish(reject, timedOut
      ? mcpError(`MCP 请求超时（${timeout}ms）`, 504, 'MCP_TIMEOUT')
      : mcpError('MCP 请求已取消', 499, 'MCP_ABORTED'))
    if (controller.signal.aborted) abort()
    else controller.signal.addEventListener('abort', abort, { once: true })
    Promise.resolve(promise).then((value) => finish(resolve, value), (error) => finish(reject, error))
  })
  async function validateTarget(input) {
    if (pinnedTransport) return (await deadline(resolver.resolve(input))).url
    return deadline(assertPublicMcpUrl(input, { lookup }))
  }
  const configuredHeaders = safeHeaders(server.headers)
  const initial = await validateTarget(server.url)
  let endpoint = initial
  let sessionId = ''
  let protocolVersion = INITIALIZE_PARAMS.protocolVersion
  let requestHeaders = new Headers(configuredHeaders)

  async function exchange(url, init = {}, headers = requestHeaders) {
    let target = await validateTarget(url)
    let method = init.method || 'POST'
    let body = init.body
    for (let redirects = 0; redirects <= EXECUTION_LIMITS.redirects; redirects += 1) {
      const outgoing = new Headers(headers)
      outgoing.set('accept', init.accept || 'application/json, text/event-stream')
      if (body !== undefined) outgoing.set('content-type', 'application/json')
      let response
      try {
        response = await deadline(fetchImpl(target, {
          method,
          headers: outgoing,
          body,
          redirect: 'manual',
          signal: controller.signal,
          credentials: 'omit',
        }))
      } catch (error) {
        if (error?.code || controller.signal.aborted) throw error
        throw mcpError('无法连接 MCP 服务，请检查 URL、网络与认证', 502, 'MCP_CONNECTION_FAILED')
      }
      const responseUrl = pinnedTransport && response.url ? new URL(String(response.url)) : target
      if (!REDIRECT_STATUSES.has(response.status)) return { response, url: responseUrl }
      const location = response.headers.get('location')
      try { await response.body?.cancel() } catch { /* already closed */ }
      if (!location) throw mcpError('MCP 重定向缺少 Location', 502, 'MCP_UPSTREAM_HTTP')
      if (redirects === EXECUTION_LIMITS.redirects) throw mcpError('MCP 重定向次数超过限制', 502, 'MCP_TOO_MANY_REDIRECTS')
      const next = await validateTarget(new URL(location, target))
      if (next.origin !== target.origin) headers = new Headers() // Never leak credentials or sessions cross-origin.
      if ([301, 302, 303].includes(response.status) && method === 'POST') {
        method = 'GET'
        body = undefined
      }
      target = next
    }
    throw mcpError('MCP 重定向次数超过限制', 502, 'MCP_TOO_MANY_REDIRECTS')
  }

  async function post(payload, accept) {
    const previousOrigin = endpoint.origin
    const { response, url } = await exchange(endpoint, { method: 'POST', body: JSON.stringify(payload), accept })
    endpoint = url
    if (endpoint.origin !== previousOrigin) {
      sessionId = ''
      requestHeaders = new Headers()
    }
    if (!response.ok) {
      try { await response.body?.cancel() } catch { /* already closed */ }
      throw mcpError(`MCP 服务返回 HTTP ${response.status}`, 502, 'MCP_UPSTREAM_HTTP')
    }
    const type = String(response.headers.get('content-type') || '').toLowerCase()
    const text = await deadline(readBounded(response))
    const nextSession = sessionHeader(response)
    if (nextSession) sessionId = nextSession
    if (sessionId) requestHeaders.set('mcp-session-id', sessionId)
    if (!text.trim()) return null
    if (!type.includes('application/json') && !type.includes('text/event-stream')) {
      throw mcpError('MCP 服务返回了不支持的内容类型', 502, 'MCP_BAD_RESPONSE')
    }
    let messages
    if (type.includes('text/event-stream')) {
      messages = sseMessages(text).filter((message) => message.event === 'message').map((message) => {
        try { return JSON.parse(message.data) } catch { throw mcpError('MCP SSE 响应不是合法 JSON', 502, 'MCP_BAD_RESPONSE') }
      })
    } else {
      try { messages = [JSON.parse(text)] } catch { throw mcpError('MCP 响应不是合法 JSON', 502, 'MCP_BAD_RESPONSE') }
    }
    return payload.id === undefined ? messages[0] || null : messages.find((message) => message?.id === payload.id) || null
  }

  async function rpc(method, params) {
    const id = Math.floor(Math.random() * 2147483647)
    const response = await post({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
    return rpcResult(response, id)
  }

  try {
    if (server.transport === 'sse') {
      const { response } = await exchange(endpoint, { method: 'GET', accept: 'text/event-stream' })
      if (!response.ok) throw mcpError(`MCP SSE 服务返回 HTTP ${response.status}`, 502, 'MCP_UPSTREAM_HTTP')
      const type = String(response.headers.get('content-type') || '').toLowerCase()
      if (!type.includes('text/event-stream')) throw mcpError('MCP SSE 服务返回了不支持的内容类型', 502, 'MCP_BAD_RESPONSE')
      const discovered = await deadline(readSseEndpoint(response))
      const discoveredUrl = await validateTarget(new URL(discovered, endpoint))
      requestHeaders = discoveredUrl.origin === endpoint.origin ? new Headers(configuredHeaders) : new Headers()
      endpoint = discoveredUrl
      const discoveredSession = sessionHeader(response)
      if (discoveredSession) requestHeaders.set('mcp-session-id', discoveredSession)
    }

    const initialized = await rpc('initialize', INITIALIZE_PARAMS)
    protocolVersion = str(initialized.protocolVersion, 100) || protocolVersion
    requestHeaders.set('mcp-protocol-version', protocolVersion)
    const notification = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    if (notification?.error) rpcResult(notification, undefined)

    return {
      async listTools() {
        const tools = []
        const cursors = new Set()
        let cursor
        for (let page = 0; page < EXECUTION_LIMITS.pages; page += 1) {
          const result = await rpc('tools/list', cursor ? { cursor } : {})
          tools.push(...sanitizeTools(result.tools))
          if (tools.length > EXECUTION_LIMITS.tools) throw mcpError(`MCP 工具超过 ${EXECUTION_LIMITS.tools} 个限制`, 502, 'MCP_TOO_MANY_TOOLS')
          if (!result.nextCursor) return tools
          const next = str(result.nextCursor, 500)
          if (!next || cursors.has(next)) throw mcpError('MCP tools/list 分页无效', 502, 'MCP_BAD_RESPONSE')
          cursors.add(next)
          cursor = next
        }
        throw mcpError('MCP tools/list 分页超过限制', 502, 'MCP_BAD_RESPONSE')
      },
      async callTool(name, args) {
        return rpc('tools/call', { name, arguments: args })
      },
      info: {
        protocolVersion,
        serverInfo: initialized.serverInfo && typeof initialized.serverInfo === 'object' ? initialized.serverInfo : {},
        capabilities: initialized.capabilities && typeof initialized.capabilities === 'object' ? initialized.capabilities : {},
      },
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', externalAbort)
  }
}

export async function executeMcpOperation(server, input = {}, options = {}) {
  const started = Date.now()
  if (!server || typeof server !== 'object') throw mcpError('MCP Server 不存在', 404, 'MCP_NOT_FOUND')
  if (server.enabled === false) throw mcpError('MCP Server 已停用', 403, 'MCP_DISABLED')
  if (server.transport === 'stdio') throw mcpError('云端与本机服务端均不执行 stdio 命令，请改用远程 HTTP/SSE MCP', 501, 'MCP_STDIO_UNSUPPORTED')
  if (!['http', 'sse'].includes(server.transport)) throw mcpError('不支持的 MCP 传输方式', 400, 'MCP_TRANSPORT_UNSUPPORTED')
  const operation = String(input.operation || 'test')
  if (!['test', 'tools', 'call'].includes(operation)) throw mcpError('无效的 MCP 操作', 400, 'BAD_MCP_OPERATION')
  let args = {}
  if (operation === 'call') {
    const name = str(input.tool, 200)
    if (!name) throw mcpError('请选择要调用的 MCP 工具', 400, 'NO_MCP_TOOL')
    if (!input.arguments || typeof input.arguments !== 'object' || Array.isArray(input.arguments)) {
      throw mcpError('MCP 工具参数必须是 JSON 对象', 400, 'BAD_MCP_ARGUMENTS')
    }
    args = input.arguments
    if (new TextEncoder().encode(JSON.stringify(args)).byteLength > EXECUTION_LIMITS.argumentBytes) {
      throw mcpError('MCP 工具参数超过 128KB 限制', 413, 'MCP_ARGUMENTS_TOO_LARGE')
    }
    const client = await remoteClient(server, options)
    try {
      const result = await client.callTool(name, args)
      return { tool: name, arguments: args, result, isError: result.isError === true, ms: Date.now() - started }
    } finally { /* client request completed */ }
  }
  const client = await remoteClient(server, options)
  const tools = await client.listTools()
  return { ok: true, operation, transport: server.transport, ...client.info, tools, ms: Date.now() - started }
}

export function seedMcp() {
  return { version: STORE_VERSION, servers: [] }
}