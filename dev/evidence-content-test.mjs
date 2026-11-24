import assert from 'node:assert/strict'
import test from 'node:test'
import { application } from '../functions/routes.mjs'

class Query {
  constructor(rows) { this.rows = rows; this.table = '' }
  from(table) { this.table = table; return this }
  select() { return this }
  eq(key, value) { this.filters = [...(this.filters || []), [key, value]]; return this }
  limit() { return this }
  insert(row) { this.rows.push({ ...row }); return { data: [row], error: null } }
  insertIfAbsent(row) { return this.insert(row) }
  update() { return { data: [], error: null } }
  then(resolve) { resolve({ data: [], error: null }) }
}

const html = (body) => new Response(body, {
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' },
})

test('bounded evidence retrieval returns public text without scripts or styles', async () => {
  const outbound = await import('../functions/outbound-url.mjs')
  assert.equal(typeof outbound.fetchEvidenceContent, 'function')
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url).hostname, 'arxiv.org')
    assert.equal(init.method, 'GET')
    return html('<html><head><style>.x{color:red}</style></head><body><script>secret-token</script><main>本研究提升 12.5%。</main></body></html>')
  }
  try {
    const result = await outbound.fetchEvidenceContent('https://arxiv.org/abs/test', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    })
    assert.equal(result.ok, true)
    assert.equal(result.contentType.includes('text/html'), true)
    assert.match(result.text, /12\.5%/)
    assert.ok(!result.text.includes('secret-token'))
    assert.ok(!result.text.includes('color:red'))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('bounded evidence retrieval rejects non-text content and oversized bodies', async () => {
  const outbound = await import('../functions/outbound-url.mjs')
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(new Uint8Array([0, 1, 2]), {
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
  })
  try {
    await assert.rejects(outbound.fetchEvidenceContent('https://arxiv.org/binary', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    }), (error) => error.code === 'UNSUPPORTED_CONTENT_TYPE')
  } finally {
    globalThis.fetch = originalFetch
  }

  const decoder = new TextDecoder()
  let cancelRequested = false
  const body = new ReadableStream({
    start(controller) {
      const chunk = new Uint8Array(outbound.MAX_EVIDENCE_CONTENT_BYTES + 1)
      chunk.fill(0x78)
      controller.enqueue(chunk)
      // Keep the stream open so the reader must actively cancel the remaining source.
    },
    cancel() { cancelRequested = true },
  })
  const originalBody = body
  globalThis.fetch = async () => {
    const response = html('')
    Object.defineProperty(response, 'body', { configurable: true, value: originalBody })
    Object.defineProperty(response, 'headers', { configurable: true, value: new Headers({ 'content-type': 'text/html' }) })
    return response
  }
  try {
    await assert.rejects(outbound.fetchEvidenceContent('https://arxiv.org/large', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    }), (error) => error.code === 'EVIDENCE_CONTENT_TOO_LARGE')
    assert.equal(decoder.decode(new Uint8Array(0)), '')
    assert.equal(cancelRequested, true, 'reader must stop the response body after the byte cap is exceeded')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('evidence check validates claims against retrieved public text', async () => {
  const handle = application({
    db: { from: (table) => new Query([]).from(table) },
    requireUser: (ctx) => ctx.user,
    BackendError: class BackendError extends Error {},
    getEnv: () => '',
    evidenceLookup: async (hostname) => {
      assert.ok(['a.test', 'b.test', 'c.test', 'example.invalid'].includes(hostname))
      return [{ address: '93.184.216.34', family: 4 }]
    },
    evidenceAllowHostnames: true,
  })
  const pages = {
    'https://a.test/study': html('<article>开放网页核验显示该方案把准确率提升 12.5%。</article>'),
    'https://b.test/other': html('<article>另一篇资料称准确率没有提升 8.0%。</article>'),
    'https://c.test/irrelevant': html('<article>这里只讨论与请求无关的香蕉运输。</article>'),
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => pages[String(url)] || new Response('missing', { status: 404 })
  try {
    const response = await handle({
      user: { id: 'evidence-owner', name: 'Evidence' },
      request: new Request('https://example.test/functions/v1/app/api/evidence/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          urls: Object.keys(pages),
          claims: [
            { id: 'supported', url: 'https://a.test/study', text: '该方案把准确率提升 12.5%' },
            { id: 'wrong-number', url: 'https://b.test/other', text: '该方案把准确率提升 12.5%' },
            { id: 'irrelevant', url: 'https://c.test/irrelevant', text: '该方案把准确率提升 12.5%' },
          ],
        }),
      }),
    })
    assert.equal(response.status, 200)
    const payload = await response.json()
    const byUrl = Object.fromEntries(payload.results.map((item) => [item.url, item]))
    assert.equal(byUrl['https://a.test/study'].level, 'L2')
    assert.equal(byUrl['https://a.test/study'].claimResults[0].status, 'sufficient')
    assert.match(byUrl['https://a.test/study'].claimResults[0].evidence, /12\.5%/)
    assert.equal(byUrl['https://b.test/other'].level, 'L1')
    assert.equal(byUrl['https://b.test/other'].claimResults[0].status, 'insufficient_evidence')
    assert.match(byUrl['https://b.test/other'].claimResults[0].reason, /数值|negation|不匹配/iu)
    assert.equal(byUrl['https://c.test/irrelevant'].level, 'L1')
    assert.equal(byUrl['https://c.test/irrelevant'].claimResults[0].status, 'insufficient_evidence')
    assert.equal(payload.note.includes('L1 仅表示链接可达'), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
