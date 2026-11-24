import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import test from 'node:test'
import {
  ensureMcpDoc, importMcpServers, publicServer, updateMcpServer, executeMcpOperation,
} from '../functions/mcp.mjs'

const rpc = (value) => JSON.stringify({ jsonrpc: '2.0', ...value })
const tool = { name: 'echo', inputSchema: { type: 'object' } }
const baseDoc = () => ({ version: 1, servers: [{
  id: 'remote_a', name: 'Remote A', transport: 'http', url: 'https://mcp.example.com/mcp',
  enabled: true, headers: {}, env: {}, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}] })

test('MCP import rejects URL userinfo without persisting or returning credentials', async () => {
  assert.throws(
    () => importMcpServers(baseDoc(), { mcpServers: { unsafe: { type: 'http', url: 'https://user:password@mcp.example.com/mcp' } } }),
    (error) => error.statusCode === 400 && /凭据/.test(error.message),
  )
})

test('MCP update rejects URL userinfo and leaves the stored record unchanged', async () => {
  const doc = baseDoc()
  assert.throws(
    () => updateMcpServer(doc, 'remote_a', { url: 'https://user:password@mcp.example.com/mcp' }),
    (error) => error.statusCode === 400 && /凭据/.test(error.message),
  )
  assert.equal(ensureMcpDoc(doc).servers[0].url, 'https://mcp.example.com/mcp')
})

test('legacy MCP records and public projections omit URL credentials defensively', () => {
  const legacy = baseDoc()
  legacy.servers[0].url = 'https://user:password@mcp.example.com/mcp?token=visible'
  const normalized = ensureMcpDoc(legacy)
  assert.equal(normalized.servers[0].url, 'https://mcp.example.com/mcp?token=visible')
  const projected = publicServer(legacy.servers[0])
  assert.equal(projected.url, 'https://mcp.example.com/mcp?token=visible')
  assert.equal(JSON.stringify(projected).includes('password'), false)
  assert.equal(JSON.stringify(projected).includes('user:'), false)
})

async function localMcpServer() {
  const seen = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = raw ? JSON.parse(raw) : null
    seen.push({ method: req.method, url: req.url, headers: req.headers, body })
    if (req.url === '/redirect') {
      res.writeHead(307, { location: '/mcp' })
      return res.end()
    }
    if (req.url === '/cross') {
      res.writeHead(307, { location: `http://next.test:${server.address().port}/mcp` })
      return res.end()
    }
    const send = (value, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(rpc(value))
    }
    if (!body?.id) { res.writeHead(202); return res.end() }
    if (body.method === 'initialize') return send({ id: body.id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'pinned' }, capabilities: {} } })
    if (body.method === 'tools/list') return send({ id: body.id, result: { tools: [tool] } })
    return send({ id: body.id, error: { code: -32601, message: 'unexpected method' } }, 400)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    port: server.address().port,
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function localRequestFactory(onRequest = () => {}) {
  return (url, options = {}) => {
    onRequest(new URL(url), options)
    const target = new URL(url)
    target.hostname = '127.0.0.1'
    if (target.protocol === 'https:') target.protocol = 'http:'
    const forwarded = { ...options }
    // The local harness connects to its actual port while production transport
    // still proves it supplied the validated hostname and pin for lookup.
    delete forwarded.hostname
    delete forwarded.lookup
    return httpRequest(target, forwarded)
  }
}

async function withoutGlobalFetch(run) {
  const original = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('unpinned global fetch was used') }
  try { return await run() } finally { globalThis.fetch = original }
}

test('MCP transport pins each validated address while preserving request URL, Host and TLS SNI', async () => {
  const mock = await localMcpServer()
  const lookupCalls = []
  const pins = []
  const requestImpl = localRequestFactory((url, options) => {
    pins.push({ url: String(url), hostname: options.hostname, servername: options.servername, headers: options.headers })
  })
  const lookup = async (hostname) => {
    lookupCalls.push(hostname)
    return [{ address: hostname === 'mcp.test' ? '93.184.216.34' : '94.184.216.34', family: 4 }]
  }
  try {
    await withoutGlobalFetch(async () => {
      const listed = await executeMcpOperation({
        id: 'pinned', name: 'Pinned', transport: 'http', enabled: true,
        url: `http://mcp.test:${mock.port}/redirect`,
        headers: { Authorization: 'Bearer secret', Host: 'attacker.test' },
      }, { operation: 'tools' }, { requestImpl, lookup })
      assert.equal(listed.tools[0].name, 'echo')
    })
    assert.deepEqual(lookupCalls, ['mcp.test'])
    // One client session still performs initialize, initialized notification,
    // and tools/list. The first request additionally proves same-origin redirect.
    assert.equal(pins.length, 4)
    assert.ok(pins.every((entry) => entry.hostname === 'mcp.test'))
    assert.ok(pins.every((entry) => entry.headers.host === `mcp.test:${mock.port}`))
    assert.ok(pins.every((entry) => entry.headers.authorization === 'Bearer secret'))
    assert.equal(mock.seen[0].url, '/redirect')
    assert.ok(mock.seen.slice(1).every((entry) => entry.url === '/mcp'))
    assert.ok(mock.seen.every((entry) => entry.headers.host === `mcp.test:${mock.port}`))

    const tlsOptions = []
    const tlsResult = await executeMcpOperation({
      id: 'tls', name: 'TLS', transport: 'http', enabled: true, url: `https://mcp.test:${mock.port}/mcp`, headers: {},
    }, { operation: 'tools' }, {
      lookup,
      requestImpl: localRequestFactory((_url, options) => tlsOptions.push(options)),
    })
    assert.equal(tlsResult.tools[0].name, 'echo')
    assert.equal(tlsOptions[0].servername, 'mcp.test')
    assert.equal(tlsOptions[0].headers.host, `mcp.test:${mock.port}`)
  } finally {
    await mock.close()
  }
})

test('MCP redirect destinations are revalidated, pinned and stripped of cross-origin auth', async () => {
  const mock = await localMcpServer()
  const pins = []
  const lookupCalls = []
  try {
    const listed = await executeMcpOperation({
      id: 'cross', name: 'Cross', transport: 'http', enabled: true,
      url: `http://mcp.test:${mock.port}/cross`,
      headers: { Authorization: 'Bearer secret', 'X-Api-Key': 'secret-key' },
    }, { operation: 'tools' }, {
      lookup: async (hostname) => {
        lookupCalls.push(hostname)
        return [{ address: hostname === 'mcp.test' ? '93.184.216.34' : '94.184.216.34', family: 4 }]
      },
      requestImpl: localRequestFactory((url, options) => pins.push({ url: String(url), options })),
    })
    assert.equal(listed.tools[0].name, 'echo')
    assert.deepEqual(lookupCalls, ['mcp.test', 'next.test'])
    assert.equal(pins.length, 4)
    assert.equal(pins[0].options.hostname, 'mcp.test')
    assert.ok(pins.slice(1).every((entry) => entry.options.hostname === 'next.test'))
    assert.equal(pins[0].options.headers.authorization, 'Bearer secret')
    assert.ok(pins.slice(1).every((entry) => entry.options.headers.authorization === undefined))
    assert.ok(pins.slice(1).every((entry) => entry.options.headers['x-api-key'] === undefined))
    assert.ok(mock.seen.slice(1).every((entry) => entry.headers.host === `next.test:${mock.port}`))
    assert.ok(mock.seen.slice(1).every((entry) => entry.headers.authorization === undefined))
  } finally {
    await mock.close()
  }
})

test('MCP transport enforces the response byte limit for chunked bodies without Content-Length', async () => {
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = raw ? JSON.parse(raw) : null
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(rpc({ id: body?.id, result: { text: 'x'.repeat(1024 * 1024 + 1) } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await assert.rejects(executeMcpOperation({
      id: 'large', name: 'Large', transport: 'http', enabled: true,
      url: `http://mcp.test:${server.address().port}/mcp`, headers: {},
    }, { operation: 'test' }, {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      requestImpl: localRequestFactory(),
    }), (error) => error.code === 'MCP_RESPONSE_TOO_LARGE')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
