'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
  assertSafeEvidenceUrl, extractOpenGraph, fetchEvidenceContent, fetchEvidenceUrl, frameEmbeddingPolicy,
  isFakeIpAddress, isPublicAddress, publicDocumentToText,
} = require('../server/outbound-url.js')

const publicLookup = async () => [{ address: '93.184.216.34' }]

test('evidence URLs reject private literal and DNS addresses before fetch', async () => {
  await assert.rejects(assertSafeEvidenceUrl('https://github.com@127.0.0.1/'), /凭据|私网|保留地址/)
  await assert.rejects(assertSafeEvidenceUrl('https://github.com/', {
    lookup: async () => [{ address: '127.0.0.1' }],
  }), /私网|保留地址/)
  await assert.rejects(assertSafeEvidenceUrl('https://example.com/', { lookup: publicLookup }), /允许核验/)
})

test('evidence redirects are manual and private destinations are never fetched', async () => {
  const fetched = []
  await assert.rejects(fetchEvidenceUrl('https://doi.org/10.1234/test', {
    lookup: publicLookup,
    fetchImpl: async (url, options) => {
      fetched.push(String(url))
      assert.equal(options.redirect, 'manual')
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } })
    },
  }), /私网|保留地址|允许核验/)
  assert.deepEqual(fetched, ['https://doi.org/10.1234/test'])
})

test('evidence redirects follow a bounded safe academic path', async () => {
  const fetched = []
  const response = await fetchEvidenceUrl('https://doi.org/10.1234/test', {
    lookup: publicLookup,
    fetchImpl: async (url, options) => {
      fetched.push(String(url))
      assert.equal(options.redirect, 'manual')
      if (fetched.length === 1) return new Response(null, { status: 302, headers: { location: 'https://arxiv.org/abs/test' } })
      return new Response(null, { status: 200, url: String(url) })
    },
  })
  assert.equal(response.status, 200)
  assert.deepEqual(fetched, ['https://doi.org/10.1234/test', 'https://arxiv.org/abs/test'])
})

test('non-public address families are rejected', () => {
  for (const value of ['0.0.0.0', '10.1.2.3', '169.254.1.1', '192.168.1.1', '224.0.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(value), false, value)
  }
  assert.equal(isPublicAddress('93.184.216.34'), true)
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true)
})

test('open graph metadata is extracted and scripts are ignored', () => {
  const html = '<html><head>'
    + '<title>Fallback 标题</title>'
    + '<meta property="og:title" content="线性代数 &amp; 几何">'
    + '<meta name="description" content="课程简介">'
    + '<meta property="og:site_name" content="Bilibili">'
    + '<script>var fake = \'<meta property="og:title" content="脚本里的假标题">\'</script>'
    + '</head><body></body></html>'
  assert.deepEqual(extractOpenGraph(html, 'text/html; charset=utf-8'), {
    title: '线性代数 & 几何',
    description: '课程简介',
    siteName: 'Bilibili',
  })
  assert.deepEqual(extractOpenGraph('<meta property="og:title" content="x">', 'application/json'), { title: '', description: '', siteName: '' })
})

test('fetchEvidenceContent returns title and open graph alongside readable text', async () => {
  const html = '<html><head><title>Fallback</title><meta property="og:title" content="OG 标题"><meta property="og:description" content="OG 摘要"></head><body><p>正文内容</p></body></html>'
  const result = await fetchEvidenceContent('https://arxiv.org/abs/test', {
    lookup: publicLookup,
    fetchImpl: async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }),
  })
  assert.equal(result.ok, true)
  assert.equal(result.title, 'Fallback')
  assert.deepEqual(result.openGraph, { title: 'OG 标题', description: 'OG 摘要', siteName: '' })
  assert.match(result.text, /正文内容/)
})

test('transparent-proxy fake-IP is allowed only for public HTTPS domains when explicitly enabled', async () => {
  const fakeLookup = async () => [{ address: '198.18.0.23' }, { address: '2001:2::27' }]
  // 默认严格：evidence / 外链核验不能被 fake-IP 放行。
  await assert.rejects(assertSafeEvidenceUrl('https://arxiv.org/abs/test', { lookup: fakeLookup }), /私网|保留地址/)
  // 导入 / 阅读链路显式打开 allowFakeIp 后，正常公网域名 + HTTPS 放行。
  await assert.doesNotReject(assertSafeEvidenceUrl('https://arxiv.org/abs/test', { lookup: fakeLookup, allowFakeIp: true }))
  // HTTP 不放行。
  await assert.rejects(assertSafeEvidenceUrl('http://arxiv.org/abs/test', { lookup: fakeLookup, allowFakeIp: true }), /私网|保留地址/)
  // IP 字面量、.local、以及混入真实私网地址仍然拒绝。
  await assert.rejects(assertSafeEvidenceUrl('https://198.18.0.23/', { allowAllHosts: true, lookup: fakeLookup, allowFakeIp: true }), /私网|保留地址/)
  await assert.rejects(assertSafeEvidenceUrl('https://printer.local/', { allowAllHosts: true, lookup: fakeLookup, allowFakeIp: true }), /私网|保留地址/)
  await assert.rejects(assertSafeEvidenceUrl('https://arxiv.org/abs/test', {
    lookup: async () => [{ address: '198.18.0.23' }, { address: '127.0.0.1' }],
    allowFakeIp: true,
  }), /私网|保留地址/)
  assert.equal(isFakeIpAddress('198.18.0.1'), true)
  assert.equal(isFakeIpAddress('198.19.255.1'), true)
  assert.equal(isFakeIpAddress('2001:2::27'), true)
  assert.equal(isFakeIpAddress('198.20.0.1'), false)
  assert.equal(isPublicAddress('198.18.0.1'), false)
  assert.equal(isPublicAddress('2001:2::27'), false)
})

test('frame embedding policy catches X-Frame-Options and CSP frame-ancestors', () => {
  const policy = (headers) => frameEmbeddingPolicy(new Headers(headers))
  assert.equal(policy({}).frameable, true)
  assert.equal(policy({ 'x-frame-options': 'DENY' }).frameable, false)
  assert.equal(policy({ 'x-frame-options': 'SAMEORIGIN' }).frameable, false)
  assert.equal(policy({ 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" }).frameable, false)
  assert.equal(policy({ 'content-security-policy': "frame-ancestors 'self'" }).frameable, false)
  assert.equal(policy({ 'content-security-policy': 'frame-ancestors https://coisle.app' }).frameable, false)
  assert.equal(policy({ 'content-security-policy': 'frame-ancestors *' }).frameable, true)
})

test('readable text keeps paragraphs from article/main instead of one flattened line', () => {
  const html = '<html><body><nav>导航</nav><main><article>'
    + `<p>${'第一段正文。'.repeat(30)}</p>`
    + `<p>${'第二段正文。'.repeat(30)}</p>`
    + '</article></main><footer>页脚</footer></body></html>'
  const text = publicDocumentToText(html, 'text/html')
  assert.match(text, /第一段正文/)
  assert.match(text, /第二段正文/)
  assert.match(text, /\n\n/)
  assert.doesNotMatch(text, /页脚/)
})
