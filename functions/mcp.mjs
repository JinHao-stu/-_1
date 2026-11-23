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
  note: 2000,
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
  const url = str(raw?.url || raw?.endpoint, LIMITS.url)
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
        url: str(item.url, LIMITS.url),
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

export function seedMcp() {
  return { version: STORE_VERSION, servers: [] }
}