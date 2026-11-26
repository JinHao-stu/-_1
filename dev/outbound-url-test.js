'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { assertSafeEvidenceUrl, extractOpenGraph, fetchEvidenceContent, fetchEvidenceUrl, isPublicAddress } = require('../server/outbound-url.js')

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
