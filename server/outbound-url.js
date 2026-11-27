'use strict'

const { lookup: defaultLookup } = require('node:dns/promises')
const { isIP } = require('node:net')

const ALLOWED_HOSTS = [
  'doi.org', 'arxiv.org', 'openalex.org', 'semanticscholar.org', 'crossref.org',
  'ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov', 'europepmc.org', 'github.com',
  'raw.githubusercontent.com', 'nature.com', 'science.org', 'springer.com',
  'sciencedirect.com', 'wiley.com', 'tandfonline.com', 'sagepub.com', 'mdpi.com',
  'frontiersin.org', 'plos.org', 'biorxiv.org', 'medrxiv.org', 'aclweb.org',
  'ieee.org', 'acm.org', 'jstor.org', 'cambridge.org', 'oxfordacademic.com',
  'bing.com', 'baidu.com', 'baike.baidu.com',
]

const MAX_EVIDENCE_CONTENT_BYTES = 2 * 1024 * 1024
const MAX_EVIDENCE_TEXT_CHARS = 200_000

class UnsafeUrlError extends Error {
  constructor(message, code = 'UNSAFE_URL') {
    super(message)
    this.code = code
  }
}

function allowedHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

function isPublicAddress(address) {
  const value = String(address || '').toLowerCase()
  const version = isIP(value)
  if (version === 4) {
    const [a, b] = value.split('.').map(Number)
    return !(a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19 || b === 51))
      || (a === 203 && b === 0))
  }
  if (version !== 6) return false
  const addressValue = value.startsWith('[') ? value.slice(1, -1) : value
  if (addressValue === '::' || addressValue === '::1') return false
  if (/^(?:fc|fd)/.test(addressValue) || /^fe[89ab]/.test(addressValue)) return false
  if (addressValue.includes('::ffff:')) return isPublicAddress(addressValue.split('::ffff:')[1])
  return !/^(?:2001:db8|2001:2|2001:10|2001:20|64:ff9b::)/.test(addressValue)
}

// 与 functions/outbound-url.mjs 保持同一行为：透明代理 fake-IP 下只对
// 「普通公网域名 + HTTPS」放行 198.18.0.0/15（IPv4）与 2001:2::/48（IPv6）。
function expandIpv6(address) {
  const value = String(address || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(value) !== 6) return ''
  const [head, tail] = value.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = value.includes('::') ? Math.max(0, 8 - left.length - right.length) : 0
  return [...left, ...Array(missing).fill('0'), ...right].map((part) => part.padStart(4, '0')).join(':')
}

function isFakeIpAddress(address) {
  const value = String(address || '').toLowerCase()
  if (isIP(value) === 4) {
    const [a, b] = value.split('.').map(Number)
    return a === 198 && (b === 18 || b === 19)
  }
  return expandIpv6(value).startsWith('2001:0002:0000:')
}

function isNormalPublicHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
  if (!host || isIP(host)) return false
  if (!host.includes('.')) return false
  if (/(?:^|\.)(?:localhost|local|localdomain|lan|internal|home|corp|arpa)$/.test(host)) return false
  return true
}

function allowsFakeIp(url, hostname, records) {
  if (url.protocol !== 'https:') return false
  if (!isNormalPublicHostname(hostname)) return false
  const hasFake = records.some((record) => isFakeIpAddress(record?.address))
  if (!hasFake) return false
  return records.every((record) => isFakeIpAddress(record?.address) || isPublicAddress(record?.address))
}

async function assertSafeEvidenceUrl(input, { lookup = defaultLookup, allowAllHosts = false, allowFakeIp = false } = {}) {
  let url
  try { url = new URL(input) } catch { throw new UnsafeUrlError('无效的链接', 'INVALID_URL') }
  if (!/^https?:$/.test(url.protocol)) throw new UnsafeUrlError('只允许 HTTP(S) 链接', 'INVALID_SCHEME')
  if (url.username || url.password) throw new UnsafeUrlError('链接不能包含凭据', 'CREDENTIALS_IN_URL')
  if (url.port && !['80', '443'].includes(url.port)) throw new UnsafeUrlError('链接端口不在允许范围内', 'INVALID_PORT')
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!allowAllHosts && !allowedHost(hostname)) throw new UnsafeUrlError('该域名不在允许核验的学术站点范围内', 'HOST_NOT_ALLOWED')
  if (isIP(hostname)) {
    if (!isPublicAddress(hostname)) throw new UnsafeUrlError('禁止访问私网或保留地址', 'PRIVATE_ADDRESS')
    return url
  }
  let records
  try { records = await lookup(hostname, { all: true, verbatim: true }) } catch {
    throw new UnsafeUrlError('无法解析该域名', 'DNS_FAILED')
  }
  if (!records.length) throw new UnsafeUrlError('域名没有解析结果', 'DNS_FAILED')
  if (allowFakeIp && allowsFakeIp(url, hostname, records)) return url
  if (records.some((record) => !isPublicAddress(record.address))) {
    throw new UnsafeUrlError('域名解析到私网或保留地址', 'PRIVATE_ADDRESS')
  }
  return url
}

function evidenceFetchOptions(options = {}) {
  return {
    fetchImpl: options.fetchImpl || globalThis.fetch,
    lookup: options.lookup || defaultLookup,
    timeoutMs: Number(options.timeoutMs) || 8000,
    allowAllHosts: options.allowAllHosts === true,
    allowFakeIp: options.allowFakeIp === true,
  }
}

async function validateEvidenceUrl(input, options) {
  return assertSafeEvidenceUrl(input, evidenceFetchOptions(options))
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&copy;/gi, '©')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&rsquo;/gi, '’')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&#(\d+);/gu, (_, code) => String.fromCharCode(Number(code)))
}

function extractHtmlTitle(body, contentType = '') {
  const type = String(contentType || '').toLowerCase()
  if (!type.includes('html')) return ''
  const match = String(body || '').match(/<title[^>]*>([\s\S]*?)<\/title\s*>/i)
  if (!match) return ''
  return decodeHtmlEntities(match[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 200)
}

// 与 functions/outbound-url.mjs 保持同一行为。
function extractOpenGraph(body, contentType = '') {
  const type = String(contentType || '').toLowerCase()
  const empty = { title: '', description: '', siteName: '' }
  if (!type.includes('html') && !type.includes('xhtml')) return empty
  const html = String(body || '')
    .replace(/<script[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
  const meta = new Map()
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0]
    const attr = (key) => {
      const found = tag.match(new RegExp(`(?:^|[\\s<])${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'))
      return found ? (found[1] ?? found[2] ?? found[3] ?? '') : ''
    }
    const key = (attr('property') || attr('name')).trim().toLowerCase()
    if (!key || meta.has(key)) continue
    const content = decodeHtmlEntities(attr('content')).replace(/\s+/g, ' ').trim()
    if (content) meta.set(key, content)
  }
  const pick = (...keys) => {
    for (const key of keys) {
      const value = meta.get(key)
      if (value) return value
    }
    return ''
  }
  return {
    title: (pick('og:title', 'twitter:title') || extractHtmlTitle(html, contentType)).slice(0, 200),
    description: pick('og:description', 'description', 'twitter:description').slice(0, 600),
    siteName: pick('og:site_name', 'application-name', 'twitter:site').slice(0, 120),
  }
}

function htmlFragmentToText(html) {
  return decodeHtmlEntities(String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/(?:p|div|section|article|main|li|ul|ol|h[1-6]|tr|blockquote|pre|table|figure|figcaption|details)>/gi, '\n\n')
    .replace(/<(?:td|th)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function publicDocumentToText(body, contentType = '') {
  const type = String(contentType || '').toLowerCase()
  if (type.includes('text/html') || type.includes('application/xhtml')) {
    const html = String(body || '')
      .replace(/<script[\s\S]*?<\/script\s*>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style\s*>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript\s*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
    const article = html.match(/<article\b[\s\S]*?<\/article\s*>/i)?.[0]
      || html.match(/<main\b[\s\S]*?<\/main\s*>/i)?.[0]
      || ''
    const withoutChrome = html.replace(/<(nav|footer|header|aside|form|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    let text = article ? htmlFragmentToText(article) : ''
    if (text.length < 200) text = htmlFragmentToText(withoutChrome)
    if (text.length < 200) text = htmlFragmentToText(html)
    return text.slice(0, MAX_EVIDENCE_TEXT_CHARS)
  }
  return String(body || '').replace(/\s+/g, ' ').trim().slice(0, MAX_EVIDENCE_TEXT_CHARS)
}

// 与 functions/outbound-url.mjs 保持同一行为。
function frameEmbeddingPolicy(headers) {
  const get = (name) => String(headers?.get?.(name) || '').trim()
  const xfo = get('x-frame-options').toLowerCase()
  if (xfo) {
    if (xfo.includes('deny')) return { frameable: false, frameReason: 'X-Frame-Options: DENY' }
    if (xfo.includes('sameorigin')) return { frameable: false, frameReason: 'X-Frame-Options: SAMEORIGIN' }
    if (xfo.includes('allow-from')) return { frameable: false, frameReason: `X-Frame-Options: ${get('x-frame-options')}` }
  }
  const csp = get('content-security-policy')
  if (csp) {
    for (const directive of csp.split(';')) {
      const parts = directive.trim().split(/\s+/)
      if (String(parts[0] || '').toLowerCase() !== 'frame-ancestors') continue
      const value = parts.slice(1).join(' ').toLowerCase()
      if (!value || value === "'none'" || value === "'self'" || value.includes("'none'")) {
        return { frameable: false, frameReason: `CSP frame-ancestors ${value || "'none'"}` }
      }
      if (value === '*' || value.split(/\s+/).includes('*')) return { frameable: true, frameReason: '' }
      return { frameable: false, frameReason: `CSP frame-ancestors ${value.slice(0, 120)}` }
    }
  }
  return { frameable: true, frameReason: '' }
}

async function readEvidenceText(response, maxBytes) {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > maxBytes) {
    try { await response.body?.cancel() } catch { /* already closed */ }
    throw new UnsafeUrlError('网页正文超过核验大小限制', 'EVIDENCE_CONTENT_TOO_LARGE')
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: false })
  const chunks = []
  let bytes = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value?.byteLength || 0
      if (bytes > maxBytes) throw new UnsafeUrlError('网页正文超过核验大小限制', 'EVIDENCE_CONTENT_TOO_LARGE')
      chunks.push(value)
    }
    const text = chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('') + decoder.decode()
    return text.slice(0, MAX_EVIDENCE_TEXT_CHARS)
  } finally {
    if (bytes > maxBytes) {
      try { await reader.cancel() } catch { /* already closed */ }
    } else {
      try { reader.releaseLock() } catch { /* already closed */ }
    }
  }
}

async function fetchEvidenceContent(input, options = {}) {
  const resolved = evidenceFetchOptions(options)
  const maxBytes = Math.max(1, Math.min(MAX_EVIDENCE_CONTENT_BYTES, Number(options.maxBytes) || MAX_EVIDENCE_CONTENT_BYTES))
  let url = await validateEvidenceUrl(input, options)
  const headers = { 'User-Agent': 'COISLE-content-check/1.0', accept: 'text/html,text/plain,application/json;q=0.8,*/*;q=0.1' }
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await resolved.fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(resolved.timeoutMs), headers })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      try { await response.body?.cancel() } catch { /* already closed */ }
      if (!location) break
      if (redirects === 3) throw new UnsafeUrlError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
      url = await validateEvidenceUrl(new URL(location, url), options)
      continue
    }
    const contentType = String(response.headers.get('content-type') || '')
    const frame = frameEmbeddingPolicy(response.headers)
    if (!response.ok) {
      try { await response.body?.cancel() } catch { /* already closed */ }
      return { ok: false, status: response.status, finalUrl: String(url), contentType, text: '', openGraph: { title: '', description: '', siteName: '' }, ...frame }
    }
    const textType = /^text\/|application\/(json|xhtml\+xml)/i.test(contentType)
    if (!textType) {
      try { await response.body?.cancel() } catch { /* already closed */ }
      throw new UnsafeUrlError('该网页不是可核验的文本内容', 'UNSUPPORTED_CONTENT_TYPE')
    }
    const raw = await readEvidenceText(response, maxBytes)
    return {
      ok: true,
      status: response.status,
      finalUrl: String(url),
      contentType,
      title: extractHtmlTitle(raw, contentType),
      openGraph: extractOpenGraph(raw, contentType),
      text: publicDocumentToText(raw, contentType),
      ...frame,
    }
  }
  throw new UnsafeUrlError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
}

async function fetchEvidenceUrl(input, options = {}) {
  const resolved = evidenceFetchOptions(options)
  let url = await validateEvidenceUrl(input, options)
  const headers = { 'User-Agent': 'COISLE-link-check/1.0' }
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await resolved.fetchImpl(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(resolved.timeoutMs), headers })
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      if ([405, 403, 501].includes(response.status)) {
        return resolved.fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(resolved.timeoutMs), headers: { ...headers, Range: 'bytes=0-0' } })
      }
      return response
    }
    const location = response.headers.get('location')
    if (!location) return response
    if (redirects === 3) throw new UnsafeUrlError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
    url = await validateEvidenceUrl(new URL(location, url), options)
  }
  throw new UnsafeUrlError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
}

module.exports = {
  UnsafeUrlError,
  isPublicAddress,
  isFakeIpAddress,
  frameEmbeddingPolicy,
  assertSafeEvidenceUrl,
  fetchEvidenceUrl,
  fetchEvidenceContent,
  extractHtmlTitle,
  extractOpenGraph,
  publicDocumentToText,
  MAX_EVIDENCE_CONTENT_BYTES,
  MAX_EVIDENCE_TEXT_CHARS,
}
