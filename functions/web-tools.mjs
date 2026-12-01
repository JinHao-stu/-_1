// 真实联网工具：网页搜索、网页正文读取、维基摘要。
// 安全边界与 outbound-url 一致：只允许固定的 HTTPS 域名白名单，不允许任意主机、
// IP 字面量、私网地址或非 443 端口；每一跳重定向都要重新校验。
// 纯函数 + 注入 fetch，前端只复用 needsWebLookup / buildWebContextBlock，不直接发请求。

const SEARCH_HOSTS = ['bing.com', 'baidu.com', 'so.com', 'html.duckduckgo.com', 'duckduckgo.com', 'lite.duckduckgo.com']
const WIKI_HOSTS = ['wikipedia.org', 'wikimedia.org']
const ENCYCLOPEDIA_HOSTS = ['baike.baidu.com', 'baidu.com']
const ACADEMIC_HOSTS = [
  'doi.org', 'arxiv.org', 'openalex.org', 'semanticscholar.org', 'crossref.org',
  'ncbi.nlm.nih.gov', 'pubmed.ncbi.nlm.nih.gov', 'europepmc.org', 'github.com',
  'docs.github.com', 'raw.githubusercontent.com', 'nature.com', 'science.org',
  'springer.com', 'sciencedirect.com', 'wiley.com', 'tandfonline.com', 'sagepub.com',
  'mdpi.com', 'frontiersin.org', 'plos.org', 'biorxiv.org', 'medrxiv.org',
  'aclweb.org', 'ieee.org', 'acm.org', 'jstor.org', 'cambridge.org',
  'oxfordacademic.com', 'developer.mozilla.org', 'docs.python.org', 'openstax.org',
  'britannica.com',
]

export const WEB_SEARCH_HOSTS = Object.freeze([...SEARCH_HOSTS])
export const WEB_READ_HOSTS = Object.freeze([...ACADEMIC_HOSTS, ...WIKI_HOSTS, ...ENCYCLOPEDIA_HOSTS])

const MAX_QUERY = 300
const MAX_URL = 900
const MAX_BYTES = 1024 * 1024
const DEFAULT_TIMEOUT = 10000
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 COISLE-web/1.0'

export class WebToolError extends Error {
  constructor(message, code = 'WEB_TOOL_FAILED') {
    super(message)
    this.code = code
  }
}

function clean(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function hostAllowed(hostname, hosts) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
  if (!host) return false
  return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

/** 校验一个固定白名单内的 HTTPS 地址；不跟随任意主机。 */
export function assertWebUrl(input, hosts = WEB_READ_HOSTS) {
  let url
  try { url = new URL(String(input || '').trim()) } catch { throw new WebToolError('无效的链接', 'INVALID_URL') }
  if (url.protocol !== 'https:') throw new WebToolError('联网工具只允许 HTTPS 链接', 'INVALID_SCHEME')
  if (url.username || url.password) throw new WebToolError('链接不能包含凭据', 'CREDENTIALS_IN_URL')
  if (url.port && url.port !== '443') throw new WebToolError('链接端口不在允许范围内', 'INVALID_PORT')
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!hostAllowed(hostname, hosts)) {
    throw new WebToolError('该域名不在联网工具允许的站点范围内', 'HOST_NOT_ALLOWED')
  }
  return url
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)) } catch { return ' ' }
    })
    .replace(/&#(\d+);/gu, (_, code) => {
      try { return String.fromCodePoint(Number(code)) } catch { return ' ' }
    })
}

function stripHtml(value) {
  return decodeEntities(String(value || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<script[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

async function readLimitedText(response, maxBytes = MAX_BYTES) {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > maxBytes) {
    try { await response.body?.cancel() } catch { /* closed */ }
    throw new WebToolError('网页内容超过大小限制', 'CONTENT_TOO_LARGE')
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
      if (bytes > maxBytes) throw new WebToolError('网页内容超过大小限制', 'CONTENT_TOO_LARGE')
      chunks.push(value)
    }
    return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('') + decoder.decode()
  } finally {
    try { reader.releaseLock() } catch { /* already closed */ }
  }
}

async function fetchTextSafe(input, options = {}) {
  const hosts = Array.isArray(options.hosts) ? options.hosts : WEB_READ_HOSTS
  const fetchImpl = options.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new WebToolError('当前环境没有可用的 fetch', 'FETCH_UNAVAILABLE')
  const timeoutMs = Math.max(1000, Math.min(30000, Number(options.timeoutMs) || DEFAULT_TIMEOUT))
  const maxBytes = Math.max(1024, Math.min(MAX_BYTES, Number(options.maxBytes) || MAX_BYTES))
  let url = assertWebUrl(input, hosts)
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.1', ...(options.headers || {}) },
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      try { await response.body?.cancel() } catch { /* closed */ }
      if (!location) throw new WebToolError('链接跳转缺少目标地址', 'BAD_REDIRECT')
      if (redirects === 3) throw new WebToolError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
      url = assertWebUrl(new URL(location, url), hosts)
      continue
    }
    const contentType = String(response.headers.get('content-type') || '')
    if (!response.ok) {
      try { await response.body?.cancel() } catch { /* closed */ }
      return { ok: false, status: response.status, url: String(url), text: '', contentType }
    }
    let text = await readLimitedText(response, maxBytes)
    return { ok: true, status: response.status, url: String(url), text, contentType }
  }
  throw new WebToolError('重定向次数超过限制', 'TOO_MANY_REDIRECTS')
}

function decodeDdgUrl(href) {
  let value = decodeEntities(href || '').trim()
  if (!value) return ''
  if (value.startsWith('//')) value = `https:${value}`
  try {
    const url = new URL(value)
    if (hostAllowed(url.hostname, ['duckduckgo.com']) && url.pathname.startsWith('/l/')) {
      const target = url.searchParams.get('uddg')
      if (target) return target
    }
    return /^https?:\/\//i.test(value) ? value : ''
  } catch { return '' }
}

function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

export function parseDuckDuckGoHtml(html) {
  const results = []
  const source = String(html || '')
  const anchorRe = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let match
  while ((match = anchorRe.exec(source))) {
    const url = decodeDdgUrl(match[1])
    if (!/^https?:\/\//i.test(url)) continue
    const title = stripHtml(match[2])
    if (!title) continue
    const tail = source.slice(match.index + match[0].length, match.index + match[0].length + 2400)
    const snippetMatch = tail.match(/<(?:a|div|span)\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i)
    results.push({ title, url, domain: domainOf(url), snippet: snippetMatch ? stripHtml(snippetMatch[1]) : '' })
    if (results.length >= 10) break
  }
  return results
}

export function parseBingHtml(html) {
  const results = []
  const source = String(html || '')
  const blockRe = /<li\b[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi
  let block
  while ((block = blockRe.exec(source))) {
    const body = block[1]
    const anchor = body.match(/<h2\b[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!anchor) continue
    const url = decodeEntities(anchor[1])
    if (!/^https?:\/\//i.test(url) || hostAllowed(domainOf(url), ['bing.com'])) continue
    const title = stripHtml(anchor[2])
    if (!title) continue
    const snippet = body.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)
    results.push({ title, url, domain: domainOf(url), snippet: snippet ? stripHtml(snippet[1]) : '' })
    if (results.length >= 10) break
  }
  return results
}

export function parseBaiduHtml(html) {
  const results = []
  const source = String(html || '')
  const anchorRe = /<h3\b[^>]*class="[^"]*\bt\b[^"]*"[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let match
  while ((match = anchorRe.exec(source))) {
    let url = decodeEntities(match[1]).trim()
    if (url.startsWith('//')) url = `https:${url}`
    if (url.startsWith('/')) url = `https://www.baidu.com${url}`
    const context = source.slice(Math.max(0, match.index - 900), match.index + 2200)
    const realUrl = context.match(/\bmu="([^"]+)"/i)?.[1]
    if (realUrl) {
      const decoded = decodeEntities(realUrl).trim()
      if (/^https?:\/\//i.test(decoded)) url = decoded
    }
    if (!/^https?:\/\//i.test(url)) continue
    const title = stripHtml(match[2])
    if (!title) continue
    const snippetMatch = context.match(/<div\b[^>]*class="[^"]*(?:c-abstract|content-right|result-content)[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
      || context.match(/<span\b[^>]*class="[^"]*(?:content-right|result-snippet)[^"]*"[^>]*>([\s\S]*?)<\/span>/i)
    results.push({ title, url: url.replace(/^http:/, 'https:'), domain: domainOf(url), snippet: snippetMatch ? stripHtml(snippetMatch[1]) : '' })
    if (results.length >= 10) break
  }
  return results
}

export function parseSoHtml(html) {
  const results = []
  const source = String(html || '')
  const anchorRe = /<h3\b[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h3>/gi
  let match
  while ((match = anchorRe.exec(source))) {
    let url = decodeEntities(match[1]).trim()
    if (url.startsWith('//')) url = `https:${url}`
    if (!/^https?:\/\//i.test(url)) continue
    const title = stripHtml(match[2])
    if (!title || title.length < 2) continue
    const context = source.slice(match.index, match.index + 3200)
    const sn = context.match(/<p\b[^>]*class="[^"]*res-desc[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
      || context.match(/<div\b[^>]*class="[^"]*res-desc[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
      || context.match(/<p\b[^>]*class="[^"]*res-comm-con[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
    results.push({ title, url: url.replace(/^http:/, 'https:'), domain: domainOf(url), snippet: sn ? stripHtml(sn[1]) : '' })
    if (results.length >= 10) break
  }
  return results
}

function dedupeResults(results) {
  const seen = new Set()
  const out = []
  for (const item of results) {
    const key = String(item?.url || '').replace(/\/$/, '').toLowerCase()
    if (!key || seen.has(key) || !item?.title) continue
    seen.add(key)
    out.push({
      title: clean(item.title, 240),
      url: clean(item.url, 900),
      domain: clean(item.domain || domainOf(item.url), 120),
      snippet: clean(item.snippet, 420),
    })
  }
  return out
}

/** 结果与问题是否相关：按查询字符覆盖率粗筛，挡住被代理/广告污染的「万能结果页」。 */
function relevanceScore(results, query) {
  const text = String(results.map((item) => `${item.title || ''} ${item.snippet || ''}`).join(' ')).toLowerCase()
  const chars = [...new Set(String(query || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))]
  if (!chars.length) return 1
  let hit = 0
  for (const char of chars) if (text.includes(char)) hit += 1
  return hit / chars.length
}

/** 百度结果的 /link?url=... 是跳转壳：解析成真实域名，来源卡片才可信。 */
async function resolveSearchRedirects(results, fetchImpl) {
  const jobs = results.map(async (item) => {
    if (!/^https?:\/\/(?:www\.)?(?:baidu|so)\.com\/link\?/i.test(String(item.url || ''))) return item
    try {
      const response = await fetchImpl(item.url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(4000),
        headers: { 'User-Agent': USER_AGENT },
      })
      let location = response.headers.get('location')
      if (!location && /so\.com\/link\?/i.test(String(item.url || ''))) {
        // 360 的跳转页是 JS/meta，不返回 Location
        const text = await response.text().catch(() => '')
        const fromJs = text.match(/window\.location\.replace\(["']([^"']+)["']\)/i)
        const fromMeta = text.match(/URL=['"]([^'"]+)['"]/i)
        location = fromJs?.[1] || fromMeta?.[1] || ''
      } else {
        try { await response.body?.cancel() } catch { /* closed */ }
      }
      if (location && /^https?:\/\//i.test(location)) {
        const target = new URL(location)
        return { ...item, url: target.href, domain: target.hostname.replace(/^www\./i, '') }
      }
    } catch { /* 保留原链接 */ }
    return item
  })
  return Promise.all(jobs)
}

/**
 * 网页搜索：百度主通道（中文与英文实测更稳），Bing 次之，DuckDuckGo 最后兜底。
 * 返回 { ok, engine, query, results:[{title,url,domain,snippet}], at, error? }
 */
export async function webSearch(query, options = {}) {
  const q = clean(query, MAX_QUERY)
  if (!q) return { ok: false, engine: 'none', query: '', results: [], at: new Date().toISOString(), error: '检索词为空' }
  const limit = Math.max(1, Math.min(8, Number(options.limit) || 5))
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const timeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT
  const attempts = []

  // 1) 360（本机实测不被反爬，结果与问题相关）
  try {
    const page = await fetchTextSafe(`https://www.so.com/s?q=${encodeURIComponent(q)}`, {
      hosts: SEARCH_HOSTS, fetchImpl, timeoutMs,
    })
    if (page.ok) {
      const results = dedupeResults(parseSoHtml(page.text)).slice(0, limit)
      if (results.length && relevanceScore(results, q) >= 0.25) {
        return { ok: true, engine: 'so', query: q, results: await resolveSearchRedirects(results, fetchImpl), at: new Date().toISOString() }
      }
      if (results.length) attempts.push('360 结果与问题不相关')
      else attempts.push('360 没有返回可解析的结果')
    } else {
      attempts.push(`360 返回 HTTP ${page.status}`)
    }
  } catch (error) {
    attempts.push(`360：${String(error?.message || error).slice(0, 120)}`)
  }

  // 2) 百度（次通道；触发安全验证时自动落到 Bing）
  try {
    const page = await fetchTextSafe(`https://www.baidu.com/s?wd=${encodeURIComponent(q)}&rn=${Math.max(10, limit * 2)}`, {
      hosts: SEARCH_HOSTS, fetchImpl, timeoutMs,
    })
    if (page.ok) {
      const results = dedupeResults(parseBaiduHtml(page.text)).slice(0, limit)
      if (results.length && relevanceScore(results, q) >= 0.25) {
        return { ok: true, engine: 'baidu', query: q, results: await resolveSearchRedirects(results, fetchImpl), at: new Date().toISOString() }
      }
      if (results.length) attempts.push('百度结果与问题不相关')
      else attempts.push('百度没有返回可解析的结果')
    } else {
      attempts.push(`百度返回 HTTP ${page.status}`)
    }
  } catch (error) {
    attempts.push(`百度：${String(error?.message || error).slice(0, 120)}`)
  }

  // 2) Bing（本地可能被代理返回无关结果，必须做相关性检查）
  try {
    const page = await fetchTextSafe(`https://www.bing.com/search?q=${encodeURIComponent(q)}&count=${Math.max(5, limit)}&setlang=zh-hans`, {
      hosts: SEARCH_HOSTS, fetchImpl, timeoutMs,
    })
    if (page.ok) {
      const results = dedupeResults(parseBingHtml(page.text)).slice(0, limit)
      if (results.length && relevanceScore(results, q) >= 0.25) return { ok: true, engine: 'bing', query: q, results, at: new Date().toISOString() }
      if (results.length) attempts.push('Bing 结果与问题不相关')
      attempts.push('Bing 没有返回可解析的结果')
    } else {
      attempts.push(`Bing 返回 HTTP ${page.status}`)
    }
  } catch (error) {
    attempts.push(`Bing：${String(error?.message || error).slice(0, 120)}`)
  }

  // 3) DuckDuckGo（最后兜底；部分网络环境会超时）
  try {
    const page = await fetchTextSafe(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=cn-zh`, {
      hosts: SEARCH_HOSTS, fetchImpl, timeoutMs,
    })
    if (page.ok) {
      const results = dedupeResults(parseDuckDuckGoHtml(page.text)).slice(0, limit)
      if (results.length && relevanceScore(results, q) >= 0.25) return { ok: true, engine: 'duckduckgo', query: q, results, at: new Date().toISOString() }
      if (results.length) attempts.push('DuckDuckGo 结果与问题不相关')
      attempts.push('DuckDuckGo 没有返回可解析的结果')
    } else {
      attempts.push(`DuckDuckGo 返回 HTTP ${page.status}`)
    }
  } catch (error) {
    attempts.push(`DuckDuckGo：${String(error?.message || error).slice(0, 120)}`)
  }

  return {
    ok: false,
    engine: 'none',
    query: q,
    results: [],
    at: new Date().toISOString(),
    error: `没有查到可用的公开结果（${attempts.join('；')}）`,
  }
}

/**
 * 读取网页正文（固定白名单），返回正文前 6k 字。
 */
export async function webRead(input, options = {}) {
  const url = clean(input, MAX_URL)
  if (!url) return { ok: false, url: '', finalUrl: '', title: '', siteName: '', text: '', chars: 0, error: '链接为空' }
  try {
    const page = await fetchTextSafe(url, {
      hosts: WEB_READ_HOSTS,
      fetchImpl: options.fetchImpl,
      timeoutMs: Number(options.timeoutMs) || DEFAULT_TIMEOUT,
      maxBytes: Math.min(MAX_BYTES, Number(options.maxBytes) || MAX_BYTES),
    })
    if (!page.ok) {
      return { ok: false, url, finalUrl: page.url, title: '', siteName: domainOf(page.url), text: '', chars: 0, error: `页面返回 HTTP ${page.status}` }
    }
    const titleMatch = page.text.match(/<title[^>]*>([\s\S]*?)<\/title\s*>/i)
    const text = /html|xml/i.test(page.contentType) ? htmlToText(page.text) : page.text.replace(/\s+/g, ' ').trim()
    // 完全空的响应（反爬壳页、纯脚本渲染、需登录）不能算来源；
    // 正文很短则算“内容稀薄”，保留但明确标注，避免模型把它当充分证据。
    if (!text) {
      return {
        ok: false,
        url,
        finalUrl: page.url,
        title: titleMatch ? stripHtml(titleMatch[1]).slice(0, 200) : '',
        siteName: domainOf(page.url),
        text: '',
        chars: 0,
        error: '页面没有返回任何正文（可能是反爬壳页、需登录或纯脚本渲染）；不得据此编造正文结论。',
        code: 'EMPTY_CONTENT',
      }
    }
    return {
      ok: true,
      url,
      finalUrl: page.url,
      title: titleMatch ? stripHtml(titleMatch[1]).slice(0, 200) : '',
      siteName: domainOf(page.url),
      text: text.slice(0, 6000),
      chars: Math.min(6000, text.length),
      thin: text.length < 200,
      ...(text.length < 200 ? { note: '正文很短，可能只是摘要或页面未完整加载；引用时不要把它当成充分证据。' } : {}),
    }
  } catch (error) {
    return {
      ok: false,
      url,
      finalUrl: url,
      title: '',
      siteName: domainOf(url),
      text: '',
      chars: 0,
      error: String(error?.message || error).slice(0, 200),
      code: error?.code || 'WEB_READ_FAILED',
    }
  }
}

function isCjk(text) {
  return /[㐀-鿿]/u.test(String(text || ''))
}

const ENCYCLOPEDIA_HOST = /(?:^|\.)(?:wikipedia\.org|baike\.baidu\.com|britannica\.com)$/i

/**
 * 百科摘要：不依赖会超时的 Wikipedia API。
 * 先用 Bing/百度检索「关键词 + 维基百科/百度百科」，命中百科条目后读取正文前 1.6k 字；
 * 正文读不到时退回搜索摘要。没有百科条目就明确返回「没查到」。
 */
export async function wikiLookup(query, options = {}) {
  const q = clean(query, MAX_QUERY)
  if (!q) return { ok: false, title: '', url: '', summary: '', error: '查询词为空' }
  try {
    const search = await webSearch(`${q} 维基百科 百度百科`, { ...options, limit: 5 })
    if (!search.ok || !Array.isArray(search.results) || !search.results.length) {
      return { ok: false, title: '', url: '', summary: '', error: `没有查到百科条目（${search.error || '搜索无结果'}）` }
    }
    const hit = search.results.find((item) => ENCYCLOPEDIA_HOST.test(item.domain || ''))
      || search.results.find((item) => ENCYCLOPEDIA_HOST.test(item.url || ''))
    if (!hit) {
      return { ok: false, title: '', url: '', summary: '', error: `没有查到「${q}」的维基/百科条目；可以改用联网搜索。` }
    }
    let summary = clean(hit.snippet, 1600)
    let text = ''
    if (ENCYCLOPEDIA_HOST.test(hit.domain || '')) {
      try {
        const page = await webRead(hit.url, options)
        if (page.ok && page.text) {
          text = clean(page.text, 1600)
          if (text) summary = text
        }
      } catch { /* 搜索摘要仍然可用 */ }
    }
    if (!summary) return { ok: false, title: hit.title, url: hit.url, summary: '', error: '命中百科条目，但没有可读摘要。' }
    return {
      ok: true,
      lang: /wikipedia\.org/i.test(hit.domain || hit.url) ? (isCjk(q) ? 'zh' : 'en') : 'zh',
      title: hit.title,
      url: hit.url,
      summary,
      source: hit.domain || '',
    }
  } catch (error) {
    return {
      ok: false,
      title: '',
      url: '',
      summary: '',
      error: `百科检索失败：${String(error?.message || error).slice(0, 160)}。可以直接用联网搜索代替。`,
    }
  }
}

/** 给模型看的工具结果摘要。 */
export function buildWebSearchSummary(data, label = '联网搜索') {
  if (!data?.ok || !Array.isArray(data.results) || !data.results.length) {
    return `${label}没有查到可用结果：${data?.error || '未知原因'}。不得用记忆补造外部事实；请明确告诉用户「没查到」，或给出可核验的检索线索。`
  }
  return [
    `${label}（${data.engine}，${data.at || new Date().toISOString()}）：`,
    ...data.results.map((item, index) => [
      `[W${index + 1}] ${item.title}`,
      `域名：${item.domain || domainOf(item.url) || '未知'}`,
      `链接：${item.url}`,
      `摘要：${item.snippet || '（来源没有提供摘要）'}`,
    ].join('\n')),
    '规则：回答时必须给出对应链接；来源不足以回答时直接说「没查到」，不要把摘要当全文，也不要把相关当因果。',
  ].join('\n\n')
}

/** 前端聊天把联网结果注入本轮问题；不可用时返回空串。 */
export function buildWebContextBlock(data) {
  if (!data?.ok || !Array.isArray(data.results) || !data.results.length) return ''
  return [
    `【联网检索 · ${data.engine || 'web'} · ${data.at || new Date().toISOString()}】`,
    ...data.results.slice(0, 5).map((item, index) => [
      `[W${index + 1}] ${item.title}`,
      `域名：${item.domain || domainOf(item.url)}`,
      `链接：${item.url}`,
      `摘要：${clean(item.snippet, 320)}`,
    ].join('\n')),
    '以上是实时外部检索结果（不是用户笔记）。请优先依据它们回答问题，并在正文给出链接；如果仍不足以回答，明确说「没查到」，不要编造。',
  ].join('\n\n')
}

const EXTERNAL_FACT = /(推荐|最新|有哪些|哪些好|值不值得|值得买|靠谱吗|现在怎么样|现在如何|目前|近来|最近|新闻|价格|多少钱|预算|官网|哪个好|哪个更|对比|评测|排行|排名|榜单|发布|上线|更新|政策|规定|法规|汇率|天气|股价|票房|赛程|赛事|上映|版本|兼容|202[5-9])/
const ONLINE_VERB = /(查一下|查查|帮我查|查一查|搜索一下|搜一下|上网|联网|网上|查资料|查找一下|搜搜)/

/** 判断一个问题是否必须先联网（外部事实），供聊天前端与全局 AI 共用。 */
export function needsWebLookup(text) {
  const value = String(text || '')
  if (!value.trim()) return false
  const localOnly = /(我的|本地笔记|知识库|闪卡|经验卡|图谱|对话里)/.test(value)
  if (localOnly && !/(联网|网上|外部|最新|实时)/.test(value)) return false
  return EXTERNAL_FACT.test(value) || ONLINE_VERB.test(value)
}