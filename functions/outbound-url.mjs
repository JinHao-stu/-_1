import { defaultLookup, isIpAddress as isIP } from './runtime-network.mjs'

const ALLOWED_HOSTS = new Set([
  'doi.org', 'arxiv.org', 'openalex.org', 'semanticscholar.org', 'crossref.org',
  'ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov', 'europepmc.org', 'github.com',
  'raw.githubusercontent.com', 'nature.com', 'science.org', 'springer.com',
  'sciencedirect.com', 'wiley.com', 'tandfonline.com', 'sagepub.com', 'mdpi.com',
  'frontiersin.org', 'plos.org', 'biorxiv.org', 'medrxiv.org', 'aclweb.org',
  'ieee.org', 'acm.org', 'jstor.org', 'cambridge.org', 'oxfordacademic.com',
  'bing.com', 'baidu.com', 'baike.baidu.com',
])

// 视频平台：域名由服务端写死，用户不能自定义主机；这些站点只走 HTTPS。
// 绕过 DNS 私网校验的原因：透明代理（Clash/Surge 的 fake-IP）会把公网域名解析到
// 198.18.0.0/15，导致正常公网抓取被误判。白名单 + TLS 证书校验仍能阻止访问内网。
const MEDIA_HOSTS = [
  'bilibili.com', 'b23.tv', 'hdslb.com', 'bilivideo.com',
  'youtube.com', 'youtu.be', 'ytimg.com', 'googlevideo.com',
]
const isMediaHost = (host) => MEDIA_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))

export const MAX_EVIDENCE_CONTENT_BYTES = 2 * 1024 * 1024
export const MAX_EVIDENCE_TEXT_CHARS = 200_000

export class UnsafeUrlError extends Error {
  constructor(message, code = 'UNSAFE_URL') {
    super(message)
    this.code = code
  }
}

function allowedHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return [...ALLOWED_HOSTS].some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

export function isPublicAddress(address) {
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

// 透明代理（Clash / Surge / sing-box 的 fake-IP 模式）会把正常公网域名解析到
// 198.18.0.0/15（RFC 2544 基准测试保留段），IPv6 则常用 2001:2::/48 这个
// 同样不可路由的基准测试段；再由代理在连接层转发到真实地址。
// 这里只对「普通公网域名 + HTTPS」放行这些 fake-IP：IP 字面量、localhost、.local
// 等仍然按私网拒绝，TLS 证书校验继续兜底，避免把内网地址误开放出去。
function expandIpv6(address) {
  const value = String(address || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(value) !== 6) return ''
  const [head, tail] = value.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = value.includes('::') ? Math.max(0, 8 - left.length - right.length) : 0
  return [...left, ...Array(missing).fill('0'), ...right].map((part) => part.padStart(4, '0')).join(':')
}

export function isFakeIpAddress(address) {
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
  // fake-IP 环境里 A 记录可能是 198.18/15，AAAA 可能仍是真实公网地址（或为空）；
  // 只要所有记录都是 fake-IP 或真实公网地址就放行。混入任何其他私网地址都拒绝。
  return records.every((record) => isFakeIpAddress(record?.address) || isPublicAddress(record?.address))
}

export async function assertSafeEvidenceUrl(input, { lookup = defaultLookup, allowAllHosts = false, allowFakeIp = false } = {}) {
  let url
  try { url = new URL(input) } catch { throw new UnsafeUrlError('无效的链接', 'INVALID_URL') }
  if (!/^https?:$/.test(url.protocol)) throw new UnsafeUrlError('只允许 HTTP(S) 链接', 'INVALID_SCHEME')
  if (url.username || url.password) throw new UnsafeUrlError('链接不能包含凭据', 'CREDENTIALS_IN_URL')
  if (url.port && !['80', '443'].includes(url.port)) throw new UnsafeUrlError('链接端口不在允许范围内', 'INVALID_PORT')
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!allowAllHosts && !allowedHost(hostname)) throw new UnsafeUrlError('该域名不在允许核验的学术站点范围内', 'HOST_NOT_ALLOWED')
  if (isMediaHost(hostname)) {
    if (url.protocol !== 'https:') throw new UnsafeUrlError('视频平台链接必须使用 HTTPS', 'INVALID_SCHEME')
    return url
  }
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

function evidenceFetchOptions(options) {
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

export function extractHtmlTitle(body, contentType = '') {
  const type = String(contentType || '').toLowerCase()
  if (!type.includes('html')) return ''
  const match = String(body || '').match(/<title[^>]*>([\s\S]*?)<\/title\s*>/i)
  if (!match) return ''
  return decodeHtmlEntities(match[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 200)
}

// Open Graph / Twitter Card 的标题、摘要与站点名。B 站、YouTube 等页面即使正文不可抓，
// 也常在 meta 中给出可靠的标题与站点名。
export function extractOpenGraph(body, contentType = '') {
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

export function publicDocumentToText(body, contentType = '') {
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

// 服务端读取页面时顺便看响应头，判断这个页面是否允许被我们的 iframe 内嵌。
// 只用于「iframe 被拒绝时自动切阅读模式」；不代理页面、不修改站点响应。
export function frameEmbeddingPolicy(headers) {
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
      // 明确列出允许来源时，不是我们的域就当作拒绝；阅读模式仍然可用。
      return { frameable: false, frameReason: `CSP frame-ancestors ${value.slice(0, 120)}` }
    }
  }
  return { frameable: true, frameReason: '' }
}

async function readEvidenceText(response, maxBytes, maxChars = MAX_EVIDENCE_TEXT_CHARS) {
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
    return text.slice(0, maxChars)
  } finally {
    if (bytes > maxBytes) {
      try { await reader.cancel() } catch { /* already closed */ }
    } else {
      try { reader.releaseLock() } catch { /* already closed */ }
    }
  }
}

export async function fetchEvidenceContent(input, options = {}) {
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
export async function fetchEvidenceUrl(input, options = {}) {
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

// ---------------------------------------------------------------------------
// 学习链接导入：普通网页、B 站、YouTube。
// 所有请求都在服务端完成，并在每一跳校验协议、域名、DNS 解析结果与响应大小。
// ---------------------------------------------------------------------------

const IMPORT_TIMEOUT_MS = 12000
const IMPORT_MAX_BYTES = 1024 * 1024
const SUBTITLE_MAX_BYTES = 2 * 1024 * 1024
const IMPORT_USER_AGENT = 'Mozilla/5.0 (compatible; COISLE-import/1.0; +https://coisle.app)'
const BILIBILI_REFERER = 'https://www.bilibili.com/'
const YOUTUBE_WATCH = 'https://www.youtube.com/watch?v='

const hostIs = (host, suffix) => host === suffix || host.endsWith(`.${suffix}`)
const isBilibiliHost = (url) => hostIs(url.hostname.toLowerCase(), 'bilibili.com')
const isBilibiliApiHost = (url) => url.hostname.toLowerCase() === 'api.bilibili.com'
const isBilibiliSubtitleHost = (url) => isBilibiliHost(url) || hostIs(url.hostname.toLowerCase(), 'hdslb.com')
const isYoutubeHost = (url) => ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(url.hostname.toLowerCase())

export function parseVideoLink(input) {
  let url
  try { url = new URL(String(input || '').trim()) } catch { return null }
  const host = url.hostname.toLowerCase()
  if (host === 'b23.tv' || host === 'www.b23.tv') {
    return { platform: 'bilibili', shortUrl: url.toString() }
  }
  if (isBilibiliHost(url)) {
    const bv = url.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1] || url.searchParams.get('bvid') || ''
    const av = url.pathname.match(/\/video\/av(\d+)/i)?.[1] || url.searchParams.get('aid') || ''
    if (bv) return { platform: 'bilibili', videoId: bv, canonicalUrl: `https://www.bilibili.com/video/${bv}` }
    if (av) return { platform: 'bilibili', aid: av, canonicalUrl: `https://www.bilibili.com/video/av${av}` }
    return null
  }
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0] || ''
    if (/^[\w-]{6,20}$/.test(id)) return { platform: 'youtube', videoId: id, canonicalUrl: `${YOUTUBE_WATCH}${id}` }
    return null
  }
  if (isYoutubeHost(url)) {
    const parts = url.pathname.split('/').filter(Boolean)
    const id = url.searchParams.get('v')
      || (['shorts', 'embed', 'live'].includes(parts[0]) ? parts[1] : '')
    if (id && /^[\w-]{6,20}$/.test(id)) return { platform: 'youtube', videoId: id, canonicalUrl: `${YOUTUBE_WATCH}${id}` }
  }
  return null
}

async function safeImportFetchText(input, options = {}) {
  const resolved = evidenceFetchOptions({ timeoutMs: IMPORT_TIMEOUT_MS, ...options })
  const maxBytes = Math.max(1, Math.min(IMPORT_MAX_BYTES, Number(options.maxBytes) || IMPORT_MAX_BYTES))
  const hostAllowed = options.hostAllowed || (() => true)
  const headers = {
    ...(options.omitUserAgent ? {} : { 'User-Agent': IMPORT_USER_AGENT }),
    accept: 'application/json,text/html,text/plain;q=0.9,*/*;q=0.1',
    ...(options.headers || {}),
  }
  let url = await validateEvidenceUrl(input, { ...options, allowAllHosts: true, allowFakeIp: options.allowFakeIp !== false })
  if (!hostAllowed(url)) throw new UnsafeUrlError('该链接不在导入允许的域名范围内', 'HOST_NOT_ALLOWED')
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await resolved.fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(resolved.timeoutMs),
      headers,
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      try { await response.body?.cancel() } catch { /* already closed */ }
      if (!location) throw new UnsafeUrlError('链接跳转缺少目标地址', 'BAD_REDIRECT')
      if (redirects === 3) throw new UnsafeUrlError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
      url = await validateEvidenceUrl(new URL(location, url), { ...options, allowAllHosts: true, allowFakeIp: options.allowFakeIp !== false })
      if (!hostAllowed(url)) throw new UnsafeUrlError('链接跳转到了不允许的域名', 'HOST_NOT_ALLOWED')
      continue
    }
    const contentType = String(response.headers.get('content-type') || '')
    if (!response.ok) {
      try { await response.body?.cancel() } catch { /* already closed */ }
      return { ok: false, status: response.status, url: String(url), text: '', contentType }
    }
    const text = await readEvidenceText(response, maxBytes, Number(options.maxChars) || MAX_EVIDENCE_TEXT_CHARS)
    return { ok: true, status: response.status, url: String(url), text, contentType }
  }
  throw new UnsafeUrlError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
}

function jsonStringField(html, key) {
  const pattern = new RegExp(`"${key}":"((?:\\\\.|[^"\\\\])*)"`)
  const match = String(html || '').match(pattern)
  if (!match) return ''
  try { return JSON.parse(`"${match[1]}"`) } catch { return '' }
}

function secondsLabel(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

function clip(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
}

async function bilibiliSubtitle(bvid, aid, pages, options) {
  const list = []
  const candidates = (Array.isArray(pages) ? pages : []).slice(0, 3)
  for (const page of candidates) {
    const cid = page?.cid
    if (!cid) continue
    const params = new URLSearchParams({ cid: String(cid) })
    if (bvid) params.set('bvid', bvid)
    else if (aid) params.set('aid', String(aid))
    let player
    try {
      player = await safeImportFetchText(`https://api.bilibili.com/x/player/v2?${params}`, {
        ...options,
        hostAllowed: isBilibiliApiHost,
        omitUserAgent: true,
        headers: { referer: BILIBILI_REFERER, origin: 'https://www.bilibili.com' },
      })
    } catch { continue }
    if (!player.ok) continue
    let data
    try { data = JSON.parse(player.text) } catch { continue }
    const subtitles = data?.data?.subtitle?.subtitles
    if (!Array.isArray(subtitles) || !subtitles.length) continue
    const chosen = subtitles.find((item) => /^(zh|ai-zh|zh-CN|zh-Hans)/i.test(String(item?.lan || ''))) || subtitles[0]
    const raw = String(chosen?.subtitle_url || '')
    if (!raw) continue
    const subtitleUrl = raw.startsWith('//') ? `https:${raw}` : raw
    try {
      const subtitle = await safeImportFetchText(subtitleUrl, {
        ...options,
        maxBytes: SUBTITLE_MAX_BYTES,
        maxChars: 2_000_000,
        hostAllowed: isBilibiliSubtitleHost,
        omitUserAgent: true,
      })
      if (!subtitle.ok) continue
      const body = JSON.parse(subtitle.text)?.body
      if (!Array.isArray(body)) continue
      for (const line of body) {
        const content = clip(line?.content, 500)
        if (!content) continue
        list.push({ start: Math.max(0, Math.floor(Number(line?.from) || 0)), text: content })
        if (list.length >= 4000) break
      }
      if (list.length) return { available: true, language: clip(chosen?.lan_doc || chosen?.lan, 40), lines: list, scope: Number(page?.page) || 1 }
    } catch { /* try next page */ }
    if (list.length) break
  }
  return { available: false, language: '', lines: [], reason: '该视频没有可公开读取的字幕' }
}

async function fetchBilibiliVideo(input, options = {}) {
  let parsed = parseVideoLink(input)
  if (parsed?.shortUrl) {
    const resolved = await safeImportFetchText(parsed.shortUrl, {
      ...options,
      hostAllowed: (url) => ['b23.tv', 'www.b23.tv'].includes(url.hostname.toLowerCase()) || isBilibiliHost(url),
      maxBytes: 64 * 1024,
      omitUserAgent: true,
    })
    parsed = parseVideoLink(resolved.url)
    if (!parsed || parsed.platform !== 'bilibili') throw new UnsafeUrlError('短链接没有跳转到 B 站视频页', 'BAD_REDIRECT')
  }
  if (!parsed || parsed.platform !== 'bilibili') throw new UnsafeUrlError('不是 B 站视频链接', 'INVALID_URL')
  const params = new URLSearchParams()
  if (parsed.videoId) params.set('bvid', parsed.videoId)
  else if (parsed.aid) params.set('aid', String(parsed.aid))
  const response = await safeImportFetchText(`https://api.bilibili.com/x/web-interface/view?${params}`, {
    ...options,
    hostAllowed: isBilibiliApiHost,
    // 带上 COISLE 标识 UA 会触发 B 站风控 412；留空由运行时发送默认 UA，不伪造浏览器身份。
    omitUserAgent: true,
    headers: { referer: BILIBILI_REFERER, origin: 'https://www.bilibili.com' },
  })
  if (!response.ok) throw new UnsafeUrlError(`B 站接口返回 HTTP ${response.status}`, 'UPSTREAM')
  let payload
  try { payload = JSON.parse(response.text) } catch { throw new UnsafeUrlError('B 站接口返回了无法解析的数据', 'BAD_JSON') }
  if (Number(payload?.code) !== 0 || !payload?.data) {
    throw new UnsafeUrlError(`B 站接口拒绝读取：${clip(payload?.message || `code ${payload?.code}`, 120)}`, 'UPSTREAM_DENIED')
  }
  const data = payload.data
  const title = clip(data.title, 200)
  const description = clip(data.desc, 1200)
  const durationSeconds = Math.max(0, Math.floor(Number(data.duration) || 0))
  const pages = (Array.isArray(data.pages) ? data.pages : []).map((page) => ({
    page: Number(page?.page) || 1,
    title: clip(page?.part, 160),
    durationSeconds: Math.max(0, Math.floor(Number(page?.duration) || 0)),
    cid: page?.cid,
  }))
  const transcript = await bilibiliSubtitle(parsed.videoId, parsed.aid, pages.length ? pages : [{ cid: data.cid, page: 1 }], options)
  const media = {
    platform: 'bilibili',
    videoId: parsed.videoId || `av${parsed.aid}`,
    bvid: clip(data.bvid, 24) || parsed.videoId || '',
    aid: Math.max(0, Math.floor(Number(data.aid) || Number(parsed.aid) || 0)),
    cid: Math.max(0, Math.floor(Number(data.cid) || Number(pages[0]?.cid) || 0)),
    canonicalUrl: parsed.canonicalUrl,
    title,
    author: clip(data.owner?.name, 120),
    cover: clip(data.pic, 600).replace(/^http:/, 'https:'),
    durationSeconds,
    pages,
    transcriptAvailable: transcript.available,
    transcriptLanguage: transcript.language || '',
    transcriptLines: transcript.lines,
    transcriptNotice: transcript.available ? '' : `${transcript.reason}；可粘贴字幕或转写文本，或仅按简介生成不含时间戳的伴学框架`,
    subtitleScope: transcript.available ? (transcript.scope || 1) : 0,
    description,
  }
  const text = videoToText(media)
  return {
    source: {
      url: String(input),
      finalUrl: parsed.canonicalUrl,
      title,
      description,
      siteName: '哔哩哔哩',
      text,
      chars: text.length,
    },
    media,
  }
}

async function fetchYoutubeVideo(input, options = {}) {
  const parsed = parseVideoLink(input)
  if (!parsed || parsed.platform !== 'youtube') throw new UnsafeUrlError('不是 YouTube 视频链接', 'INVALID_URL')
  let title = ''
  let author = ''
  let cover = ''
  let description = ''
  let durationSeconds = 0
  let readError = ''
  try {
    const oembed = await safeImportFetchText(`https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}&format=json`, {
      ...options,
      hostAllowed: isYoutubeHost,
    })
    if (oembed.ok) {
      const data = JSON.parse(oembed.text)
      title = clip(data?.title, 200)
      author = clip(data?.author_name, 120)
      cover = clip(data?.thumbnail_url, 600)
    } else {
      readError = `oEmbed 返回 HTTP ${oembed.status}`
    }
  } catch (error) { readError = clip(error?.message || 'oEmbed 读取失败', 160) }
  try {
    const watch = await safeImportFetchText(parsed.canonicalUrl, {
      ...options,
      hostAllowed: isYoutubeHost,
      maxBytes: SUBTITLE_MAX_BYTES,
      headers: { accept: 'text/html,application/xhtml+xml' },
    })
    if (watch.ok) {
      const shortDescription = jsonStringField(watch.text, 'shortDescription')
      if (shortDescription) description = clip(shortDescription, 1200)
      if (!title) {
        const watchTitle = jsonStringField(watch.text, 'title')
        if (watchTitle) title = clip(watchTitle, 200)
      }
      const length = Number(jsonStringField(watch.text, 'lengthSeconds') || 0)
      if (Number.isFinite(length) && length > 0) durationSeconds = Math.floor(length)
      readError = ''
    } else if (!readError) {
      readError = `视频页返回 HTTP ${watch.status}`
    }
  } catch (error) { /* oEmbed-only metadata is still useful */ }
  const media = {
    platform: 'youtube',
    videoId: parsed.videoId,
    canonicalUrl: parsed.canonicalUrl,
    title: title || `YouTube 视频 ${parsed.videoId}`,
    author,
    cover,
    durationSeconds,
    pages: [],
    transcriptAvailable: false,
    transcriptLanguage: '',
    transcriptLines: [],
    transcriptNotice: `${readError ? `视频接口读取失败：${readError}；` : ''}YouTube 字幕需要授权接口，本服务不携带密钥；可粘贴字幕或转写文本，或仅按标题与简介生成不含时间戳的伴学框架`,
    description,
  }
  const text = videoToText(media)
  return {
    source: {
      url: String(input),
      finalUrl: parsed.canonicalUrl,
      title: media.title,
      description,
      siteName: 'YouTube',
      text,
      chars: text.length,
    },
    media,
  }
}

function videoToText(media) {
  const lines = [
    `视频标题：${media.title || ''}`,
    media.author ? `作者：${media.author}` : '',
    `平台：${media.platform === 'bilibili' ? '哔哩哔哩' : 'YouTube'}`,
    media.durationSeconds ? `时长：${secondsLabel(media.durationSeconds)}` : '',
    media.description ? `简介：${media.description}` : '',
    media.pages?.length > 1 ? `分P：${media.pages.map((page) => `${page.page}. ${page.title || '未命名'}（${secondsLabel(page.durationSeconds)}）`).join('；')}` : '',
    media.transcriptAvailable
      ? `字幕（${media.transcriptLanguage || '自动'}，${media.subtitleScope ? `第 ${media.subtitleScope} P` : ''}）：`
      : `字幕：未获取。${media.transcriptNotice}`,
  ].filter(Boolean)
  if (media.transcriptAvailable) {
    for (const line of media.transcriptLines.slice(0, 4000)) {
      lines.push(`[${secondsLabel(line.start)}] ${line.text}`)
    }
  }
  return lines.join('\n').slice(0, MAX_EVIDENCE_TEXT_CHARS)
}

async function genericImportLink(input, options = {}, fallbackMedia = null) {
  const resolved = evidenceFetchOptions({ timeoutMs: IMPORT_TIMEOUT_MS, ...options })
  const content = await fetchEvidenceContent(input, {
    ...resolved,
    allowAllHosts: true,
    allowFakeIp: true,
    maxBytes: Math.min(IMPORT_MAX_BYTES, Number(options.maxBytes) || IMPORT_MAX_BYTES),
  })
  if (!content.ok) throw new UnsafeUrlError(`页面读取失败（HTTP ${content.status}）`, 'READ_FAILED')
  const text = String(content.text || '').slice(0, 200000)
  // /api/reader 只透传 source 与 media，因此把「是否允许内嵌」挂在 media 上。
  // 普通网页没有 frameBlocked 时仍返回 null，保持旧协议不变。
  let media = fallbackMedia
  if (content.frameable === false) {
    media = {
      ...(fallbackMedia || {}),
      frameBlocked: true,
      frameReason: String(content.frameReason || 'X-Frame-Options / CSP 拒绝内嵌').slice(0, 200),
    }
  }
  return {
    source: {
      url: String(input),
      finalUrl: content.finalUrl,
      title: content.title || content.openGraph?.title || '',
      description: content.openGraph?.description || '',
      siteName: content.openGraph?.siteName || '',
      text,
      chars: text.length,
    },
    media,
  }
}

// 返回 { source, media }：source 保持 /api/reader 原有字段，media 为视频/字幕等导入增强信息。
export async function fetchImportLink(input, options = {}) {
  const parsed = parseVideoLink(input)
  try {
    if (parsed?.platform === 'bilibili') return await fetchBilibiliVideo(input, options)
    if (parsed?.platform === 'youtube') return await fetchYoutubeVideo(input, options)
  } catch (error) {
    const notice = `视频接口读取失败：${clip(error?.message, 160)}；可粘贴字幕或转写文本，或稍后重试`
    const fallbackMedia = parsed ? {
      platform: parsed.platform,
      videoId: parsed.videoId || '',
      canonicalUrl: parsed.canonicalUrl || String(input),
      title: parsed.platform === 'bilibili' ? `B 站视频 ${parsed.videoId || ''}`.trim() : `YouTube 视频 ${parsed.videoId || ''}`.trim(),
      transcriptAvailable: false,
      transcriptLines: [],
      transcriptNotice: notice,
      error: clip(error?.message, 200),
    } : null
    // 视频接口失败时仍尝试读取页面本身；页面也读不到时保留最小视频来源，
    // 让导入 UI 显示「降级」与真实原因，而不是整条链接静默失败。
    try {
      const fallback = await genericImportLink(input, options, fallbackMedia)
      if (fallback.media) fallback.media.title = fallback.source.title || fallbackMedia?.title || '视频链接'
      return fallback
    } catch (pageError) {
      if (!fallbackMedia) throw pageError
      const text = [
        `视频标题：${fallbackMedia.title}`,
        `平台：${fallbackMedia.platform === 'bilibili' ? '哔哩哔哩' : 'YouTube'}`,
        `链接：${fallbackMedia.canonicalUrl}`,
        `读取状态：${notice}`,
      ].join('\n')
      return {
        source: {
          url: String(input),
          finalUrl: fallbackMedia.canonicalUrl,
          title: fallbackMedia.title,
          description: '',
          siteName: fallbackMedia.platform === 'bilibili' ? '哔哩哔哩' : 'YouTube',
          text,
          chars: text.length,
        },
        media: fallbackMedia,
      }
    }
  }
  return genericImportLink(input, options)
}
