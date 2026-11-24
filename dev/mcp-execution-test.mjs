import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { application } from '../functions/routes.mjs'
import * as mcp from '../functions/mcp.mjs'

const PUBLIC_LOOKUP = async () => [{ address: '93.184.216.34', family: 4 }]
const tests = []
const test = (name, run) => tests.push({ name, run })
const rpc = (value) => JSON.stringify({ jsonrpc: '2.0', ...value })
const tool = {
  name: 'echo',
  description: 'Return the supplied JSON',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
}

async function mockServer() {
  const seen = []
  let session = 'session-test-1'
  let initialized = false
  let crossLocation = ''
  const openStreams = new Set()
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = raw ? JSON.parse(raw) : null
    seen.push({ method: req.method, url: req.url, headers: req.headers, body })
    const reply = (status, value, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(rpc(value))
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://127.0.0.1:9/private' })
      return res.end()
    }
    if (req.url === '/cross' || req.url === '/sse-cross') {
      res.writeHead(req.url === '/cross' ? 307 : 302, { location: crossLocation })
      return res.end()
    }
    if (req.url === '/sse' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('event: endpoint\ndata: /messages?session=sse-session\n\n')
      return
    }
    if (req.url === '/sse-open' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      openStreams.add(res)
      res.on('close', () => openStreams.delete(res))
      res.write('event: end')
      setImmediate(() => res.write('point\ndata: /messages?session=sse-session\n\n'))
      return // Deliberately keep the legacy SSE stream open after endpoint discovery.
    }
    if (req.url === '/oversize') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(rpc({ id: body?.id, result: { text: 'x'.repeat(1024 * 1024 + 1) } }))
    }
    if (req.url === '/slow') {
      await new Promise((resolve) => setTimeout(resolve, 100))
      return reply(200, { id: body?.id, result: {} })
    }
    if (req.headers.authorization !== 'Bearer test-token') return reply(401, { error: { code: -32001, message: 'unauthorized' } })
    const isSse = req.url.startsWith('/messages')
    const send = (status, value, headers = {}) => {
      if (isSse) {
        res.writeHead(status, { 'content-type': 'text/event-stream', ...headers })
        res.end(`event: message\ndata: ${rpc(value)}\n\n`)
      } else reply(status, value, headers)
    }
    if (!body?.id) {
      assert.equal(body.method, 'notifications/initialized')
      initialized = true
      res.writeHead(202)
      return res.end()
    }
    if (body.method === 'initialize') {
      return send(200, {
        id: body.id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'mock-mcp', version: '1.0' },
        },
      }, { 'mcp-session-id': session })
    }
    if (req.headers['mcp-session-id'] !== session || !initialized) {
      return send(400, { id: body.id, error: { code: -32000, message: 'missing initialized session' } })
    }
    if (body.method === 'tools/list') return send(200, { id: body.id, result: { tools: [tool] } })
    if (body.method === 'tools/call') {
      if (body.params?.name === 'explode') return send(200, { id: body.id, error: { code: -32002, message: 'tool exploded' } })
      if (body.params?.name === 'flagged') return send(200, { id: body.id, result: { isError: true, content: [{ type: 'text', text: 'tool failed honestly' }] } })
      return send(200, { id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(body.params.arguments) }] } })
    }
    return send(400, { id: body.id, error: { code: -32601, message: 'method not found' } })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  return {
    port,
    seen,
    setCrossLocation: (value) => { crossLocation = value },
    close: async () => {
      for (const response of openStreams) response.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
    localFetch: (url, options) => {
      const target = new URL(url)
      target.hostname = '127.0.0.1'
      target.port = String(port)
      return fetch(target, options)
    },
  }
}

class Query {
  constructor(rows) { this.rows = rows; this.op = 'select'; this.filters = [] }
  from(table) { this.table = table; return this }
  select() { return this }
  eq(key, value) { this.filters.push([key, value]); return this }
  limit(n) { this.limit = n; return this }
  insert(row) { this.op = 'insert'; this.row = row; return this }
  insertIfAbsent(row) { this.op = 'insertIfAbsent'; this.row = row; return this }
  update(patch) { this.op = 'update'; this.patch = patch; return this }
  run() {
    if (this.table !== 'coisle_docs') return { data: [], error: null }
    const match = (row) => this.filters.every(([key, value]) => row[key] === value)
    if (this.op === 'select') return { data: this.rows.filter(match).slice(0, this.limit).map((row) => ({ ...row })), error: null }
    if (this.op === 'insert' || this.op === 'insertIfAbsent') {
      if (this.rows.some((row) => row.owner_id === this.row.owner_id && row.doc_key === this.row.doc_key)) return { data: [], error: null }
      this.rows.push({ ...this.row })
      return { data: [this.row], error: null }
    }
    for (const row of this.rows.filter(match)) Object.assign(row, this.patch)
    return { data: [], error: null }
  }
  then(resolve, reject) { try { resolve(this.run()) } catch (error) { reject(error) } }
}

const mock = await mockServer()
const server = {
  id: 'remote_test', name: 'Remote test', transport: 'http', enabled: true,
  url: `http://mcp.test:${mock.port}/mcp`, headers: { Authorization: 'Bearer test-token' },
}
const options = { fetchImpl: mock.localFetch, lookup: PUBLIC_LOOKUP }

test('exports a real MCP execution client', () => {
    assert.equal(typeof mcp.executeMcpOperation, 'function')
  })

  test('initializes, negotiates a session, lists tools and invokes JSON arguments', async () => {
    const listed = await mcp.executeMcpOperation(server, { operation: 'tools' }, options)
    assert.deepEqual(listed.tools, [tool])
    const called = await mcp.executeMcpOperation(server, { operation: 'call', tool: 'echo', arguments: { text: 'hello' } }, options)
    assert.equal(called.isError, false)
    assert.deepEqual(JSON.parse(called.result.content[0].text), { text: 'hello' })
    const methods = mock.seen.filter((entry) => entry.body?.jsonrpc === '2.0').map((entry) => entry.body.method)
    assert.deepEqual(methods.slice(-6), ['initialize', 'notifications/initialized', 'tools/list', 'initialize', 'notifications/initialized', 'tools/call'])
    assert.equal(mock.seen.at(-1).headers['mcp-session-id'], 'session-test-1')
  })

  test('reports JSON-RPC tool errors and preserves tool-level failure results', async () => {
    await assert.rejects(
      mcp.executeMcpOperation(server, { operation: 'call', tool: 'explode', arguments: {} }, options),
      (error) => error.code === 'MCP_REMOTE_ERROR' && error.message.includes('tool exploded'),
    )
    const failed = await mcp.executeMcpOperation(server, { operation: 'call', tool: 'flagged', arguments: {} }, options)
    assert.equal(failed.isError, true)
    assert.equal(failed.result.content[0].text, 'tool failed honestly')
  })

  test('supports legacy SSE endpoint discovery and SSE JSON-RPC replies', async () => {
    const sseServer = { ...server, transport: 'sse', url: `http://mcp.test:${mock.port}/sse` }
    const listed = await mcp.executeMcpOperation(sseServer, { operation: 'tools' }, options)
    assert.equal(listed.tools[0].name, 'echo')
    assert.ok(mock.seen.some((entry) => entry.url === '/messages?session=sse-session' && entry.body.method === 'tools/list'))
  })

  test('discovers a split endpoint event without waiting for a persistent SSE stream to close', async () => {
    const sseServer = { ...server, transport: 'sse', url: `http://mcp.test:${mock.port}/sse-open` }
    const listed = await mcp.executeMcpOperation(sseServer, { operation: 'tools' }, { ...options, timeoutMs: 500 })
    assert.equal(listed.tools[0].name, 'echo')
  })

  test('rejects localhost, private and metadata URLs before any fetch', async () => {
    let calls = 0
    const fetchImpl = async () => { calls += 1; throw new Error('must not fetch') }
    for (const url of ['http://localhost/mcp', 'http://127.0.0.1/mcp', 'http://10.0.0.1/mcp', 'http://169.254.169.254/latest', 'http://[::1]/mcp', 'file:///etc/passwd']) {
      await assert.rejects(mcp.executeMcpOperation({ ...server, url }, { operation: 'test' }, { fetchImpl }), (error) => ['PRIVATE_ADDRESS', 'INVALID_SCHEME'].includes(error.code))
    }
    assert.equal(calls, 0)
  })

  test('rejects hostnames resolving to any private address', async () => {
    let calls = 0
    await assert.rejects(mcp.executeMcpOperation(server, { operation: 'test' }, {
      lookup: async () => [{ address: '93.184.216.34' }, { address: '192.168.1.2' }],
      fetchImpl: async () => { calls += 1 },
    }), (error) => error.code === 'PRIVATE_ADDRESS')
    assert.equal(calls, 0)
  })

  test('validates every redirect before following it', async () => {
    let calls = 0
    const fetchImpl = async (url, init) => {
      calls += 1
      return mock.localFetch(url, init)
    }
    await assert.rejects(mcp.executeMcpOperation({ ...server, url: `http://mcp.test:${mock.port}/redirect` }, { operation: 'test' }, { fetchImpl, lookup: PUBLIC_LOOKUP }), (error) => error.code === 'PRIVATE_ADDRESS')
    assert.equal(calls, 1)
  })

  test('never forwards configured credentials or an old session across origins', async () => {
    const seen = []
    let initialized = false
    const publicServer = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks).toString('utf8')
      seen.push({ url: req.url, headers: req.headers, body: body && JSON.parse(body) })
      if (req.url === '/sse') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        return res.end('event: endpoint\ndata: /messages\n\n')
      }
      const payload = body && JSON.parse(body)
      const send = (value) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.end(`event: message\ndata: ${rpc(value)}\n\n`)
      }
      if (!payload.id) { initialized = true; res.writeHead(202); return res.end() }
      if (payload.method === 'initialize') return send({ id: payload.id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'public' }, capabilities: {} } })
      if (!initialized) return send({ id: payload.id, error: { code: -1, message: 'not initialized' } })
      if (payload.method === 'tools/list') return send({ id: payload.id, result: { tools: [tool] } })
      res.writeHead(400); return res.end()
    })
    publicServer.listen(0, '127.0.0.1')
    await once(publicServer, 'listening')
    const publicPort = publicServer.address().port
    const localFetch = (url, init) => {
      const target = new URL(url)
      if (target.hostname === 'other.test') {
        target.hostname = '127.0.0.1'
        target.port = String(publicPort)
      } else return mock.localFetch(url, init)
      return fetch(target, init)
    }
    try {
      mock.setCrossLocation(`http://other.test:${publicPort}/mcp`)
      const listed = await mcp.executeMcpOperation({ ...server, url: `http://mcp.test:${mock.port}/cross` }, { operation: 'tools' }, { fetchImpl: localFetch, lookup: PUBLIC_LOOKUP })
      assert.equal(listed.tools[0].name, 'echo')
      assert.ok(seen.some((entry) => entry.body.method === 'tools/list'))
      assert.ok(seen.every((entry) => !entry.headers.authorization && !entry.headers['mcp-session-id']))
      seen.length = 0
      initialized = false
      mock.setCrossLocation(`http://other.test:${publicPort}/sse`)
      const sseListed = await mcp.executeMcpOperation({ ...server, transport: 'sse', url: `http://mcp.test:${mock.port}/sse-cross` }, { operation: 'tools' }, { fetchImpl: localFetch, lookup: PUBLIC_LOOKUP })
      assert.equal(sseListed.tools[0].name, 'echo')
      assert.ok(seen.every((entry) => !entry.headers.authorization && !entry.headers['mcp-session-id']))
    } finally {
      await new Promise((resolve) => publicServer.close(resolve))
    }
  })

  test('bounds response bytes, arguments and request duration', async () => {
    await assert.rejects(mcp.executeMcpOperation({ ...server, url: `http://mcp.test:${mock.port}/oversize` }, { operation: 'test' }, options), (error) => error.code === 'MCP_RESPONSE_TOO_LARGE')
    await assert.rejects(mcp.executeMcpOperation(server, { operation: 'call', tool: 'echo', arguments: { text: 'x'.repeat(128 * 1024) } }, options), (error) => error.statusCode === 413)
    await assert.rejects(mcp.executeMcpOperation({ ...server, url: `http://mcp.test:${mock.port}/slow` }, { operation: 'test' }, { ...options, timeoutMs: 20 }), (error) => error.code === 'MCP_TIMEOUT')
  })

  test('reports network connection failures without exposing the endpoint', async () => {
    await assert.rejects(mcp.executeMcpOperation({ ...server, url: 'http://mcp.test:9/mcp' }, { operation: 'test' }, {
      lookup: PUBLIC_LOOKUP,
      fetchImpl: (url, init) => {
        const target = new URL(url)
        target.hostname = '127.0.0.1'
        target.port = '9'
        return fetch(target, init)
      },
    }), (error) => error.code === 'MCP_CONNECTION_FAILED' && !error.message.includes('mcp.test'))
  })

  test('does not execute stdio commands on the server', async () => {
    await assert.rejects(mcp.executeMcpOperation({ ...server, transport: 'stdio', command: 'touch /tmp/never' }, { operation: 'test' }, options), (error) => error.statusCode === 501)
  })

  test('authenticated routes isolate server ownership and keep secrets out of responses', async () => {
    const rows = []
    const db = { from: (table) => new Query(rows).from(table) }
    const handle = application({
      db,
      requireUser: (ctx) => { if (!ctx.user) throw new Error('login'); return ctx.user },
      BackendError: class extends Error {},
      getEnv: () => '',
      mcpFetch: mock.localFetch,
      mcpLookup: PUBLIC_LOOKUP,
    })
    const request = async (path, body, user = { id: 'owner-a' }) => {
      const response = await handle({
        user,
        request: new Request(`https://example.test/functions/v1/app${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: body === undefined ? undefined : { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      })
      const text = await response.text()
      return { status: response.status, data: JSON.parse(text), text }
    }
    const imported = await request('/api/mcp/import', { config: { mcpServers: { remote: { type: 'http', url: server.url, headers: { Authorization: 'Bearer test-token' } } } } })
    assert.equal(imported.status, 200)
    const id = imported.data.servers[0].id
    assert.equal(imported.text.includes('test-token'), false)
    const listed = await request(`/api/mcp/${id}/tools`, {})
    assert.equal(listed.status, 200)
    assert.equal(listed.data.tools[0].name, 'echo')
    const called = await request(`/api/mcp/${id}/call`, { tool: 'echo', arguments: { text: 'route' } })
    assert.equal(called.status, 200)
    assert.deepEqual(JSON.parse(called.data.result.content[0].text), { text: 'route' })
    const tested = await request(`/api/mcp/${id}/test`, {})
    assert.equal(tested.status, 200)
    assert.equal(tested.data.serverInfo.name, 'mock-mcp')
    assert.equal((await request(`/api/mcp/${id}/tools`, {}, { id: 'owner-b' })).status, 404)
    assert.equal((await request(`/api/mcp/${id}/tools`, {}, null)).status, 401)
  })

  test('frontend API sends authenticated tool operations and surfaces remote errors', async () => {
    globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' } }
    const api = await import('../app/src/lib/api.js')
    const calls = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body), credentials: init.credentials })
      return new Response(JSON.stringify({ tools: [tool] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    try {
      assert.deepEqual((await api.listMcpTools('server_a')).tools, [tool])
      await api.testMcpConnection('server_a')
      await api.callMcpTool('server_a', { tool: 'echo', arguments: { text: 'ui' } })
      assert.deepEqual(calls.map((call) => [call.url, call.method]), [
        ['/api/mcp/server_a/tools', 'POST'],
        ['/api/mcp/server_a/test', 'POST'],
        ['/api/mcp/server_a/call', 'POST'],
      ])
      assert.deepEqual(calls[2].body, { tool: 'echo', arguments: { text: 'ui' } })
      assert.ok(calls.every((call) => call.credentials === 'same-origin'))
      globalThis.fetch = async () => new Response(JSON.stringify({ error: 'MCP 远程错误：tool exploded', code: 'MCP_REMOTE_ERROR' }), { status: 502, headers: { 'content-type': 'application/json' } })
      await assert.rejects(api.callMcpTool('server_a', { tool: 'explode', arguments: {} }), (error) => error.code === 'MCP_REMOTE_ERROR' && error.message.includes('tool exploded'))
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('frontend normalization preserves public MCP metadata without secret values', async () => {
    const { normalizeMcp } = await import('../app/src/lib/runtime-data.js')
    const normalized = normalizeMcp({ servers: [{ id: 'remote', name: 'Remote', transport: 'http', url: 'https://mcp.example.com', description: 'desc', headerKeys: ['Authorization'], hasSecrets: true }] })
    assert.equal(normalized.servers[0].description, 'desc')
    assert.deepEqual(normalized.servers[0].headerKeys, ['Authorization'])
    assert.equal(normalized.servers[0].hasSecrets, true)
    assert.equal(normalized.servers[0].headers, undefined)
  })

let failed = 0
try {
  for (const { name, run } of tests) {
    try {
      await run()
      console.log(`PASS ${name}`)
    } catch (error) {
      failed += 1
      console.error(`FAIL ${name}\n${error?.stack || error}`)
    }
  }
} finally {
  await mock.close()
}
console.log(`\n${tests.length - failed}/${tests.length} MCP execution tests passed`)
if (failed) process.exitCode = 1
