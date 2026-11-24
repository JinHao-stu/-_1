'use strict'

// 多库文献检索：Crossref REST / OpenAlex / Semantic Scholar Graph / arXiv Atom。
// 设计原则：
// - 只做真实网络请求，失败就如实返回该源的错误，绝不编造条目。
// - 并行请求、逐源超时；单个源失败不影响其它源。
// - 统一归一化为 L1（元数据）/ L2（摘要）证据，不声称全文或定量结论。
// - 去重以规范化 DOI / arXiv ID / 标题为主，近似标题仅在高相似度时合并。

const SOURCE_META = {
  crossref: { key: 'crossref', label: 'Crossref', short: 'Crossref', homepage: 'https://www.crossref.org/' },
  openalex: { key: 'openalex', label: 'OpenAlex', short: 'OpenAlex', homepage: 'https://openalex.org/' },
  semantic_scholar: { key: 'semantic_scholar', label: 'Semantic Scholar', short: 'S2', homepage: 'https://www.semanticscholar.org/' },
  arxiv: { key: 'arxiv', label: 'arXiv', short: 'arXiv', homepage: 'https://arxiv.org/' },
}
const SOURCE_ORDER = ['crossref', 'openalex', 'semantic_scholar', 'arxiv']
const DEFAULT_TIMEOUT = 12000
const USER_AGENT = 'COISLE-research/1.0 (local multi-database literature search)'

// ---------------------------------------------------------------------------
// 文本与标题规范化
// ---------------------------------------------------------------------------

const ENTITY_MAP = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·',
}

function decodeEntities(input) {
  return String(input || '').replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (m, entity) => {
    const lower = entity.toLowerCase()
    if (lower[0] === '#') {
      const code = lower[1] === 'x' ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    }
    return Object.prototype.hasOwnProperty.call(ENTITY_MAP, lower) ? ENTITY_MAP[lower] : m
  })
}

function stripTags(input) {
  return decodeEntities(String(input || '').replace(/<[^>]*>/g, ' '))
}

function collapseWhitespace(input) {
  return String(input || '').replace(/[\s ]+/g, ' ').trim()
}

function cleanText(input, max = 8000) {
  return collapseWhitespace(stripTags(input)).slice(0, max)
}

function cleanTitle(input) {
  return cleanText(input, 600).replace(/[.。;；]+$/, '').trim()
}

function normalizeDoi(input) {
  if (!input) return ''
  return String(input)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')
    .replace(/^doi:\s*/, '')
    .replace(/[?#].*$/, '')
    .replace(/[.,;]+$/, '')
}

function normalizeArxivId(input) {
  if (!input) return ''
  let value = String(input).trim()
  const abs = value.match(/arxiv\.org\/(?:abs|pdf)\/([^?#]+?)(?:\.pdf)?$/i)
  if (abs) value = abs[1]
  value = value.replace(/^arxiv:\s*/i, '').replace(/\.pdf$/i, '').replace(/v\d+$/i, '')
  if (!/^[a-z-]+(?:\.[a-z]{2})?\/\d{7}$|^\d{4}\.\d{4,5}$/i.test(value)) return ''
  return value.toLowerCase()
}

// 标题指纹：保留字母（含 CJK）与数字，忽略大小写、变音符号、标点与空格。
function titleKey(input) {
  const text = String(input || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
  return text.slice(0, 220)
}

function titleTokens(input) {
  return new Set(
    String(input || '')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .match(/[a-z0-9]{3,}/g) || [],
  )
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const v of a) if (b.has(v)) inter += 1
  return inter / (a.size + b.size - inter)
}

// 轻量 query 清理（无 LLM）：去掉口语化检索外壳、多余引号/标点，合并空白。
const LEADING_FILLERS = [
  /^(?:请|麻烦|劳驾)?(?:帮我|帮忙|替我)(?:查一下|查查|查询|检索|搜索|找一下|找找|看看|整理一下|梳理一下)?/,
  /^(?:请|麻烦)?(?:查询|检索|搜索|查找|查一下|找一下|找找)/,
  /^(?:我想|我想知道|想了解|想查|想找|需要|想要)(?:一下|知道|了解|查|找)?/,
  /^(?:关于|有关|针对|围绕)/,
  /^(?:最新的?|近期的?|经典的?|相关的?|有关的?)(?:研究|文献|论文|资料)?/,
]
const TRAILING_FILLERS = [
  /(?:的)?(?:最新|近期|经典|相关|有关)(?:的)?(?:文献|论文|研究|资料|综述|进展|成果)?(?:有哪些|有什么|推荐|吗|呢|吧)?[？?。.!！]*$/,
  /(?:的)?(?:相关|有关)?(?:文献|论文|研究|资料|综述|进展|成果)(?:有哪些|有什么|推荐|吗|呢|吧)?[？?。.!！]*$/,
  /(?:请|麻烦)?(?:列出|给出|提供|推荐|整理|总结|归纳)(?:一下)?[？?。.!！]*$/,
  /[？?。.!！]+$/,
]

// 常见中文学术词映射到英文检索词：公开库以英文索引为主，不做这一步会返回完全不相关的结果。
const CJK_TERMS = [
  [/p\s*值/gi, 'p-value'],
  [/争议/g, 'controversy'],
  [/统计推断/g, 'statistical inference'],
  [/假设检验/g, 'hypothesis testing'],
  [/置信区间/g, 'confidence interval'],
  [/贝叶斯/g, 'Bayesian'],
  [/中心极限定理/g, 'central limit theorem'],
  [/因果推断/g, 'causal inference'],
  [/回归分析|回归/g, 'regression'],
  [/方差分析/g, 'ANOVA'],
  [/随机对照|随机试验/g, 'randomized controlled trial'],
  [/元分析|荟萃分析/g, 'meta-analysis'],
  [/可复现性|可重复性/g, 'reproducibility'],
  [/机器学习/g, 'machine learning'],
  [/深度学习/g, 'deep learning'],
  [/大语言模型|大模型/g, 'large language model'],
  [/检索增强|检索增强生成|RAG/gi, 'retrieval augmented generation'],
  [/文献综述|综述/g, 'literature review'],
  [/知识图谱/g, 'knowledge graph'],
  [/聚类/g, 'clustering'],
  [/因果/g, 'causal'],
  [/相关(性)?/g, 'correlation'],
  [/显著性/g, 'significance'],
  [/误差/g, 'error'],
  [/校准/g, 'calibration'],
]

function translateQuery(input) {
  let text = collapseWhitespace(input)
  if (!text) return ''
  const original = text
  let guard = 0
  let changed = true
  while (changed && guard < 6) {
    changed = false
    guard += 1
    for (const re of LEADING_FILLERS) {
      const next = text.replace(re, '').trim()
      if (next && next !== text) { text = next; changed = true }
    }
  }
  guard = 0
  changed = true
  while (changed && guard < 4) {
    changed = false
    guard += 1
    for (const re of TRAILING_FILLERS) {
      const next = text.replace(re, '').trim()
      if (next && next !== text) { text = next; changed = true }
    }
  }
  text = text
    .replace(/^["'“”‘’「」《》]+|["'“”‘’「」《》]+$/g, '')
    .replace(/[，,;；:：]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  // 中文学术词 → 英文检索词；只映射明确术语，不做整句机器翻译。
  for (const [re, en] of CJK_TERMS) text = text.replace(re, ` ${en} `)
  text = collapseWhitespace(text)
  // 清理过度时退回原文，避免把有意义的短查询删空。
  if (text.length < 2) return original
  return collapseWhitespace(text)
}

// ---------------------------------------------------------------------------
// 请求与错误
// ---------------------------------------------------------------------------

function describeError(err, timeoutMs) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return `请求超时（${Math.round(timeoutMs / 1000)} 秒）`
  if (err?.status) return `HTTP ${err.status}${err.detail ? `：${err.detail}` : ''}`.slice(0, 300)
  return String(err?.message || err || '未知错误').slice(0, 300)
}

async function requestJSON(url, { timeoutMs = DEFAULT_TIMEOUT, headers = {}, sourceLabel = '' } = {}) {
  const signal = AbortSignal.timeout(timeoutMs)
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal,
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      ...headers,
    },
  })
  const text = await res.text()
  if (!res.ok) {
    let detail = ''
    try {
      const body = JSON.parse(text)
      detail = body?.message || body?.error?.message || body?.error || body?.detail || ''
    } catch {
      detail = collapseWhitespace(text).slice(0, 160)
    }
    const err = new Error(`${sourceLabel || '上游'} 返回 HTTP ${res.status}${detail ? `：${detail}` : ''}`)
    err.status = res.status
    err.detail = String(detail).slice(0, 160)
    throw err
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${sourceLabel || '上游'} 返回了非 JSON 内容`)
  }
}

async function requestText(url, { timeoutMs = DEFAULT_TIMEOUT, headers = {}, sourceLabel = '' } = {}) {
  const signal = AbortSignal.timeout(timeoutMs)
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal,
    headers: {
      Accept: 'application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      'User-Agent': USER_AGENT,
      ...headers,
    },
  })
  const text = await res.text()
  if (!res.ok) {
    const err = new Error(`${sourceLabel || '上游'} 返回 HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  return text
}

// ---------------------------------------------------------------------------
// 各源抓取与归一化
// ---------------------------------------------------------------------------

function crossrefYear(item) {
  const parts = item?.issued?.['date-parts'] || item?.published?.['date-parts'] || item?.created?.['date-parts']
  const year = Number(parts?.[0]?.[0])
  return Number.isFinite(year) && year > 1000 ? year : null
}

function formatAuthor(a) {
  if (!a) return ''
  if (typeof a === 'string') return collapseWhitespace(a)
  if (a.name) return collapseWhitespace(a.name)
  return collapseWhitespace([a.given, a.family].filter(Boolean).join(' '))
}

async function fetchCrossref(query, limit, timeoutMs) {
  const params = new URLSearchParams({
    query,
    rows: String(limit),
    select: 'DOI,title,author,issued,container-title,abstract,URL,is-referenced-by-count,type,publisher',
  })
  const data = await requestJSON(`https://api.crossref.org/works?${params.toString()}`, {
    timeoutMs,
    sourceLabel: 'Crossref',
    headers: { 'User-Agent': `${USER_AGENT} (mailto not provided; polite pool not requested)` },
  })
  const items = data?.message?.items
  if (!Array.isArray(items)) throw new Error('Crossref 返回结构异常（缺少 message.items）')
  return items.map((item) => {
    const doi = normalizeDoi(item.DOI)
    return {
      source: 'crossref',
      sourceId: doi || collapseWhitespace(item.URL),
      title: cleanTitle(Array.isArray(item.title) ? item.title[0] : item.title),
      abstract: cleanText(Array.isArray(item.abstract) ? item.abstract[0] : item.abstract, 6000),
      year: crossrefYear(item),
      authors: (item.author || []).map(formatAuthor).filter(Boolean).slice(0, 30),
      venue: collapseWhitespace(Array.isArray(item['container-title']) ? item['container-title'][0] : item['container-title']) || collapseWhitespace(item.publisher),
      url: item.URL || (doi ? `https://doi.org/${doi}` : ''),
      doi,
      citationCount: Number.isFinite(Number(item['is-referenced-by-count'])) ? Number(item['is-referenced-by-count']) : 0,
      citationCountKnown: Number.isFinite(Number(item['is-referenced-by-count'])),
      type: item.type || '',
      meta: { publisher: item.publisher || '' },
    }
  })
}

function openAlexAbstract(inverted) {
  if (!inverted || typeof inverted !== 'object') return ''
  const slots = []
  let max = -1
  for (const [word, positions] of Object.entries(inverted)) {
    if (!Array.isArray(positions)) continue
    for (const pos of positions) {
      const i = Number(pos)
      if (!Number.isInteger(i) || i < 0 || i > 20000) continue
      slots[i] = word
      if (i > max) max = i
    }
  }
  if (max < 0) return ''
  const out = []
  for (let i = 0; i <= max; i += 1) if (slots[i]) out.push(slots[i])
  return cleanText(out.join(' '), 6000)
}

async function fetchOpenAlex(query, limit, timeoutMs) {
  const params = new URLSearchParams({
    search: query,
    'per-page': String(limit),
    select: 'id,doi,title,display_name,publication_year,publication_date,authorships,primary_location,best_oa_location,abstract_inverted_index,cited_by_count,type,open_access',
  })
  const data = await requestJSON(`https://api.openalex.org/works?${params.toString()}`, {
    timeoutMs,
    sourceLabel: 'OpenAlex',
  })
  const items = data?.results
  if (!Array.isArray(items)) throw new Error('OpenAlex 返回结构异常（缺少 results）')
  return items.map((item) => {
    const doi = normalizeDoi(item.doi)
    const primary = item.primary_location || {}
    const bestOa = item.best_oa_location || {}
    const source = primary.source || {}
    const landing = bestOa.landing_page_url || primary.landing_page_url || ''
    return {
      source: 'openalex',
      sourceId: String(item.id || '').replace(/^https?:\/\/openalex\.org\//, ''),
      title: cleanTitle(item.display_name || item.title),
      abstract: openAlexAbstract(item.abstract_inverted_index),
      year: Number.isFinite(Number(item.publication_year)) ? Number(item.publication_year) : null,
      authors: (item.authorships || [])
        .map((a) => collapseWhitespace(a?.author?.display_name || a?.raw_author_name || ''))
        .filter(Boolean)
        .slice(0, 30),
      venue: collapseWhitespace(source.display_name || source.host_organization_name || ''),
      url: landing || (doi ? `https://doi.org/${doi}` : ''),
      doi,
      citationCount: Number.isFinite(Number(item.cited_by_count)) ? Number(item.cited_by_count) : 0,
      citationCountKnown: Number.isFinite(Number(item.cited_by_count)),
      type: item.type || '',
      meta: {
        openAlexId: String(item.id || ''),
        openAccess: item.open_access?.is_oa ? 'open' : item.open_access?.oa_status || '',
        oaUrl: bestOa.pdf_url || bestOa.landing_page_url || '',
      },
    }
  })
}

async function fetchSemanticScholar(query, limit, timeoutMs) {
  const params = new URLSearchParams({
    query,
    limit: String(limit),
    fields: 'title,abstract,year,authors,venue,url,externalIds,citationCount,publicationTypes,journal,publicationDate,openAccessPdf',
  })
  const headers = {}
  if (globalThis.Deno?.env?.get('S2_API_KEY')) headers['x-api-key'] = globalThis.Deno?.env?.get('S2_API_KEY')
  const data = await requestJSON(`https://api.semanticscholar.org/graph/v1/paper/search?${params.toString()}`, {
    timeoutMs,
    sourceLabel: 'Semantic Scholar',
    headers,
  })
  if (data?.error) throw new Error(`Semantic Scholar：${data.error}`)
  const items = data?.data
  if (!Array.isArray(items)) throw new Error('Semantic Scholar 返回结构异常（缺少 data）')
  return items.map((item) => {
    const ext = item.externalIds || {}
    const doi = normalizeDoi(ext.DOI)
    const arxiv = normalizeArxivId(ext.ArXiv)
    return {
      source: 'semantic_scholar',
      sourceId: item.paperId || doi || arxiv,
      title: cleanTitle(item.title),
      abstract: cleanText(item.abstract, 6000),
      year: Number.isFinite(Number(item.year)) ? Number(item.year) : null,
      authors: (item.authors || []).map((a) => collapseWhitespace(a?.name || '')).filter(Boolean).slice(0, 30),
      venue: collapseWhitespace(item.venue || item.journal?.name || ''),
      url: item.url || (doi ? `https://doi.org/${doi}` : ''),
      doi,
      arxivId: arxiv,
      citationCount: Number.isFinite(Number(item.citationCount)) ? Number(item.citationCount) : 0,
      citationCountKnown: Number.isFinite(Number(item.citationCount)),
      type: Array.isArray(item.publicationTypes) ? item.publicationTypes[0] || '' : '',
      meta: {
        paperId: item.paperId || '',
        openAccessPdf: item.openAccessPdf?.url || '',
        publicationDate: item.publicationDate || '',
      },
    }
  })
}

function parseArxiv(xml, query) {
  const entries = []
  const blocks = String(xml || '').match(/<entry\b[\s\S]*?<\/entry>/gi) || []
  for (const block of blocks) {
    const pick = (tag) => {
      const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))
      return m ? decodeEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')) : ''
    }
    const title = cleanTitle(pick('title'))
    const summary = cleanText(pick('summary'), 6000)
    const published = pick('published') || pick('updated')
    const yearMatch = String(published).match(/^(\d{4})/)
    const idUrl = collapseWhitespace(pick('id'))
    const authors = []
    const authorRe = /<author\b[^>]*>([\s\S]*?)<\/author>/gi
    let am
    while ((am = authorRe.exec(block))) {
      const nm = am[1].match(/<name\b[^>]*>([\s\S]*?)<\/name>/i)
      if (nm) authors.push(collapseWhitespace(decodeEntities(nm[1])))
    }
    const linkRe = /<link\b([^>]*)\/?>/gi
    let alternate = ''
    let lm
    while ((lm = linkRe.exec(block))) {
      const attrs = lm[1]
      if (/\brel=["']alternate["']/i.test(attrs) || /\btype=["']text\/html["']/i.test(attrs)) {
        const href = attrs.match(/\bhref=["']([^"']+)["']/i)
        if (href) { alternate = href[1]; break }
      }
    }
    const doiRaw = pick('arxiv:doi') || pick('doi')
    const journalRef = cleanText(pick('arxiv:journal_ref') || pick('journal_ref'), 300)
    const category = collapseWhitespace((block.match(/<arxiv:primary_category\b[^>]*\bterm=["']([^"']+)["']/i) || [])[1] || '')
    const absUrl = (alternate || idUrl).replace(/^http:/, 'https:')
    const arxivId = normalizeArxivId(idUrl || absUrl)
    if (!title) continue
    entries.push({
      source: 'arxiv',
      sourceId: arxivId || absUrl,
      title,
      abstract: summary,
      year: yearMatch ? Number(yearMatch[1]) : null,
      authors: authors.slice(0, 30),
      venue: journalRef || (category ? `arXiv ${category}` : 'arXiv preprint'),
      url: absUrl,
      doi: normalizeDoi(doiRaw),
      arxivId,
      citationCount: 0,
      citationCountKnown: false,
      type: 'preprint',
      meta: { category, journalRef, query },
    })
  }
  return entries
}

async function fetchArxiv(query, limit, timeoutMs) {
  const phrase = query.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim()
  const params = new URLSearchParams({
    search_query: `all:"${phrase}"`,
    start: '0',
    max_results: String(limit),
    sortBy: 'relevance',
    sortOrder: 'descending',
  })
  const xml = await requestText(`https://export.arxiv.org/api/query?${params.toString()}`, {
    timeoutMs,
    sourceLabel: 'arXiv',
  })
  return parseArxiv(xml, query)
}

const FETCHERS = {
  crossref: fetchCrossref,
  openalex: fetchOpenAlex,
  semantic_scholar: fetchSemanticScholar,
  arxiv: fetchArxiv,
}

// ---------------------------------------------------------------------------
// 合并、去重与排序
// ---------------------------------------------------------------------------

function validRecord(rec) {
  return rec && rec.title && String(rec.title).trim().length >= 2
}

function nearDuplicate(cluster, rec) {
  if (cluster.doi && rec.doi && cluster.doi === rec.doi) return true
  if (cluster.arxivId && rec.arxivId && cluster.arxivId === rec.arxivId) return true

  const key = titleKey(rec.title)
  if (!key) return false

  // 同一来源内的同名条目通常是不同版本/不同作品；只有 DOI 或 arXiv ID 相同才合并。
  const sameSource = cluster.records.some((r) => r.source === rec.source)
  if (sameSource) return false

  // 两个来源都给出 DOI 但 DOI 不同：保守地视为不同作品（预印本若同 ID 已在上面合并）。
  const bothDoiDiffer = Boolean(cluster.doi && rec.doi && cluster.doi !== rec.doi)
  if (bothDoiDiffer) return false

  // 同名但年份相差超过 2 年，视为不同作品（例如原论文与后续同名章节）。
  const clusterYears = cluster.records.map((r) => r.year).filter((y) => Number.isFinite(y))
  if (rec.year && clusterYears.length) {
    const nearest = Math.min(...clusterYears.map((y) => Math.abs(y - rec.year)))
    if (nearest > 2) return false
  }

  if (cluster.titleKeys.has(key)) return true

  // 近似标题只在标题较长、词数足够且年份接近时合并，避免把不同论文误并。
  if (key.length < 24) return false
  const tokens = titleTokens(rec.title)
  if (tokens.size < 4) return false
  for (const other of cluster.titleTokenSets) {
    if (jaccard(tokens, other) >= 0.9) return true
  }
  return false
}

function pickMostCommon(values) {
  const counts = new Map()
  for (const v of values) {
    if (v == null || v === '') continue
    counts.set(v, (counts.get(v) || 0) + 1)
  }
  let best = null
  let bestCount = 0
  for (const [value, count] of counts) {
    if (count > bestCount) { best = value; bestCount = count }
  }
  return best
}

function mergeCluster(cluster) {
  const variants = cluster.records
  const sources = [...new Set(variants.map((v) => v.source))].sort(
    (a, b) => SOURCE_ORDER.indexOf(a) - SOURCE_ORDER.indexOf(b),
  )
  // 规范条目：引用数最高者优先，其次更早年份；用它决定标题/年份/DOI，避免被同名转载条目带偏。
  const canonical = [...variants].sort((a, b) => {
    const ac = a.citationCountKnown ? Number(a.citationCount) || 0 : -1
    const bc = b.citationCountKnown ? Number(b.citationCount) || 0 : -1
    if (bc !== ac) return bc - ac
    const ay = Number.isFinite(a.year) ? a.year : 9999
    const by = Number.isFinite(b.year) ? b.year : 9999
    if (ay !== by) return ay - by
    return SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source)
  })[0]
  const abstracts = variants.map((v) => v.abstract || '').filter(Boolean)
  const abstract = abstracts.sort((a, b) => b.length - a.length)[0] || ''
  const knownCitations = variants.filter((v) => v.citationCountKnown)
  const citationCount = knownCitations.length
    ? Math.max(...knownCitations.map((v) => Number(v.citationCount) || 0))
    : 0
  const citationCounts = {}
  for (const v of variants) {
    if (v.citationCountKnown && !(v.source in citationCounts)) citationCounts[v.source] = Number(v.citationCount) || 0
  }
  const years = variants.map((v) => v.year).filter((y) => Number.isFinite(y))
  const year = Number.isFinite(canonical.year) ? canonical.year : pickMostCommon(years)
  const isArxivVenue = (value) => !value || /^arxiv (preprint|[\w.-]+)$/i.test(value)
  const venue = (!isArxivVenue(canonical.venue) && canonical.venue)
    || variants.map((v) => v.venue).find((v) => !isArxivVenue(v))
    || canonical.venue
    || ''
  const canonicalAuthors = canonical.authors || []
  const authorLists = variants.map((v) => v.authors || []).filter((a) => a.length)
  const authors = canonicalAuthors.length
    ? canonicalAuthors
    : (authorLists.sort((a, b) => b.length - a.length)[0] || [])
  const doi = canonical.doi || variants.map((v) => v.doi).find(Boolean) || ''
  const arxivId = canonical.arxivId || variants.map((v) => v.arxivId).find(Boolean) || ''
  const urls = [...new Set(variants.map((v) => v.url).filter(Boolean))]
  const oaUrl = variants.map((v) => v.meta?.oaUrl || v.meta?.openAccessPdf).find(Boolean) || ''
  const primary = variants.find((v) => v.source === 'crossref')
    || variants.find((v) => v.source === 'openalex')
    || variants[0]
  const title = canonical.title || primary.title
  const sourceIds = {}
  for (const v of variants) if (v.sourceId) sourceIds[v.source] = v.sourceId

  return {
    title,
    abstract,
    year: year || null,
    authors,
    venue,
    url: doi ? `https://doi.org/${doi}` : (urls[0] || ''),
    doi,
    citationCount,
    sources,
    score: 0,
    meta: {
      arxivId,
      openAlexId: variants.map((v) => v.meta?.openAlexId).find(Boolean) || '',
      paperId: variants.map((v) => v.meta?.paperId).find(Boolean) || '',
      type: primary.type || '',
      openAccess: variants.map((v) => v.meta?.openAccess).find(Boolean) || '',
      oaUrl,
      links: urls,
      citationCountKnown: knownCitations.length > 0,
      citationCounts,
      yearVariants: years,
      sourceIds,
      variants: variants.map((v) => ({
        source: v.source,
        sourceId: v.sourceId,
        title: v.title,
        year: v.year,
        venue: v.venue,
        doi: v.doi,
        citationCount: v.citationCount,
        citationCountKnown: Boolean(v.citationCountKnown),
        url: v.url,
      })),
      evidenceLevel: abstract ? 'L2' : 'L1',
    },
  }
}

function dedupe(records) {
  const clusters = []
  for (const rec of records.filter(validRecord)) {
    let target = null
    for (const cluster of clusters) {
      if (nearDuplicate(cluster, rec)) { target = cluster; break }
    }
    if (!target) {
      target = {
        records: [],
        doi: '',
        arxivId: '',
        year: null,
        titleKeys: new Set(),
        titleTokenSets: [],
      }
      clusters.push(target)
    }
    target.records.push(rec)
    if (rec.doi && !target.doi) target.doi = rec.doi
    if (rec.arxivId && !target.arxivId) target.arxivId = rec.arxivId
    if (rec.year && !target.year) target.year = rec.year
    target.titleKeys.add(titleKey(rec.title))
    target.titleTokenSets.push(titleTokens(rec.title))
  }
  return clusters
}

function queryTokens(query) {
  const text = collapseWhitespace(query).toLowerCase()
  if (!text) return []
  const latin = (text.match(/[a-z0-9][a-z0-9+\-_.]{1,}/g) || []).filter((t) => t.length >= 2)
  const hanSegments = text.match(/[㐀-鿿]+/g) || []
  const cjk = []
  for (const seg of hanSegments) {
    if (seg.length === 1) cjk.push(seg)
    for (let i = 0; i < seg.length - 1; i += 1) cjk.push(seg.slice(i, i + 2))
  }
  return [...new Set([...latin, ...cjk])].slice(0, 40)
}

function scoreResult(rec, tokens, phrase, currentYear) {
  const title = String(rec.title || '').toLowerCase()
  const abstract = String(rec.abstract || '').toLowerCase()
  let relevance = 0
  for (const token of tokens) {
    if (title.includes(token)) relevance += 3
    else if (abstract.includes(token)) relevance += 1
  }
  if (phrase && title.includes(phrase)) relevance += 4
  const citations = rec.meta?.citationCountKnown ? Math.log10(1 + Math.max(0, rec.citationCount)) * 1.1 : 0
  const multiSource = Math.max(0, (rec.sources?.length || 1) - 1) * 1.3
  const recency = rec.year && rec.year <= currentYear && rec.year >= currentYear - 20
    ? (1 - (currentYear - rec.year) / 20) * 0.45
    : 0
  const raw = relevance + citations + multiSource + recency
  return {
    score: Number(raw.toFixed(3)),
    reasons: {
      relevance: Number(relevance.toFixed(2)),
      citations: Number(citations.toFixed(2)),
      multiSource: Number(multiSource.toFixed(2)),
      recency: Number(recency.toFixed(2)),
    },
  }
}

// ---------------------------------------------------------------------------
// Server-owned literature snapshots
// ---------------------------------------------------------------------------

const SNAPSHOT_ID_BYTES = 18
const RESULT_ID_BYTES = 16
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000
const MAX_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_SNAPSHOT_RECORDS = 256
const MAX_SNAPSHOT_RESULTS = 30

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => (
      `${JSON.stringify(key)}:${stableStringify(value[key])}`
    )).join(',')}}`
  }
  return JSON.stringify(value)
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

function snapshotClone(value) {
  return JSON.parse(stableStringify(value))
}

function bytesToBase64Url(bytes) {
  let binary = ''
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

function opaqueId(bytes) {
  return bytesToBase64Url(bytes)
}

function snapshotError(message) {
  return Object.assign(new Error(message), { statusCode: 400 })
}

function insufficientSnapshot(note = '文献快照缺失、过期或已被篡改，证据不足。') {
  return { status: 'insufficient_evidence', item: null, items: [], requested: 1, verified: 0, note }
}

function normalizeEvidenceUrl(input) {
  try {
    const url = new URL(String(input || ''))
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
    url.hash = ''
    url.hostname = url.hostname.toLowerCase()
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '')
    return url.href
  } catch {
    return ''
  }
}

function matchesSnapshotIdentity(item, claim) {
  if (claim.doi != null && String(claim.doi).trim()) {
    const doi = normalizeDoi(claim.doi)
    if (!doi || doi !== normalizeDoi(item.doi)) return false
  }
  if (claim.title != null && String(claim.title).trim()) {
    if (titleKey(claim.title) !== titleKey(item.title)) return false
  }
  if (claim.url != null && String(claim.url).trim()) {
    const url = normalizeEvidenceUrl(claim.url)
    const accepted = [item.url, ...(Array.isArray(item.meta?.links) ? item.meta.links : [])]
    if (!url || !accepted.some((candidate) => normalizeEvidenceUrl(candidate) === url)) return false
  }
  return true
}

const CLAIM_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'was', 'were', 'are', 'has', 'have', 'had',
  'study', 'studies', 'result', 'results', 'report', 'reports', 'shows', 'show', 'using', 'used',
  '本次', '研究', '结果', '表明', '显示', '采用', '进行', '可以', '我们', '一个',
])

function claimTokens(value) {
  const text = String(value || '').toLowerCase()
  const latin = text.match(/[a-z0-9]+(?:\.[0-9]+)?/g) || []
  const han = text.match(/[㐀-鿿]+/g) || []
  const cjk = han.flatMap((segment) => segment.length <= 4
    ? [segment]
    : Array.from({ length: segment.length - 1 }, (_, index) => segment.slice(index, index + 2)))
  return [...new Set([...latin, ...cjk])].filter((token) => token.length >= 2 && !CLAIM_STOPWORDS.has(token))
}

export function assessTextSupport(claimText, evidenceText) {
  const claim = String(claimText || '').trim()
  const evidence = String(evidenceText || '').trim()
  if (!claim || !evidence) return { supported: false, coverage: 0, sentence: '', reason: 'missing_text' }
  const claimNumbers = claim.match(/\d+(?:\.\d+)?(?:%|倍|天|年|月|日)?/gu) || []
  const evidenceNumbers = new Set(evidence.match(/\d+(?:\.\d+)?(?:%|倍|天|年|月|日)?/gu) || [])
  if (claimNumbers.some((value) => !evidenceNumbers.has(value))) {
    return { supported: false, coverage: 0, sentence: '', reason: 'numeric_mismatch' }
  }
  const negation = /不|没有|未|无|并非|\b(?:not|no|never|without)\b/iu
  if (negation.test(claim) !== negation.test(evidence)) {
    return { supported: false, coverage: 0, sentence: '', reason: 'negation_mismatch' }
  }
  const normalizedClaim = claim.toLowerCase().replace(/\s+/g, '')
  const sentences = evidence.split(/(?<=[。！？])|(?<=[.!?])(?=\s)|\n+/u).map((sentence) => sentence.trim()).filter(Boolean)
  let best = { supported: false, coverage: 0, sentence: '' }
  for (const sentence of sentences) {
    const normalizedEvidence = sentence.toLowerCase().replace(/\s+/g, '')
    if (normalizedClaim.length >= 4 && normalizedEvidence.includes(normalizedClaim)) {
      return { supported: true, coverage: 1, sentence, reason: 'exact_text' }
    }
    const tokens = claimTokens(claim)
    const evidenceTokens = new Set(claimTokens(sentence))
    const matched = tokens.filter((token) => evidenceTokens.has(token)).length
    const coverage = tokens.length ? matched / tokens.length : 0
    if (coverage > best.coverage) best = { supported: false, coverage, sentence }
  }
  const tokens = claimTokens(claim)
  const supported = tokens.length >= 2 && best.coverage >= 0.8
  return { ...best, supported, reason: supported ? 'token_coverage' : 'insufficient_text_coverage' }
}

function createLiteratureSnapshotStore({
  now = () => Date.now(),
  randomBytes = (size) => globalThis.crypto.getRandomValues(new Uint8Array(size)),
  signingKey,
  repository,
  ttlMs = SNAPSHOT_TTL_MS,
  maxRecords = MAX_SNAPSHOT_RECORDS,
  snapshots = [],
} = {}) {
  const keyMaterial = signingKey || opaqueId(globalThis.crypto.getRandomValues(new Uint8Array(32)))
  const persistent = repository && typeof repository.load === 'function' && typeof repository.save === 'function'
    ? repository : null
  const ownerKeys = new Map()
  let keyPromise
  const records = new Map()
  const lifetime = Math.max(1, Math.min(MAX_SNAPSHOT_TTL_MS, Number(ttlMs) || SNAPSHOT_TTL_MS))
  const capacity = Math.max(1, Math.min(MAX_SNAPSHOT_RECORDS, Number(maxRecords) || MAX_SNAPSHOT_RECORDS))

  const hmacKeys = new Map()

  function hmacKey(material = keyMaterial) {
    if (!hmacKeys.has(material)) {
      hmacKeys.set(material, globalThis.crypto.subtle.importKey(
        'raw', new TextEncoder().encode(material), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
      ))
    }
    return hmacKeys.get(material)
  }

  async function signature(payload, material = keyMaterial) {
    const key = await hmacKey(material)
    const bytes = await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(stableStringify(payload)))
    return bytesToBase64Url(bytes)
  }

  async function validSnapshot(record, ownerId, at, material = keyMaterial) {
    if (!record || record.version !== 1 || record.ownerId !== ownerId || !ownerId || ownerId.length > 200) return false
    if (!/^[A-Za-z0-9_-]{24}$/.test(record.snapshotId || '') || typeof record.query !== 'string') return false
    if (!Number.isFinite(record.createdAt) || !Number.isFinite(record.expiresAt) || record.expiresAt <= record.createdAt || at >= record.expiresAt) return false
    if (!Array.isArray(record.results) || record.results.length > MAX_SNAPSHOT_RESULTS) return false
    const resultIds = new Set()
    for (const result of record.results) {
      if (!result || !/^[A-Za-z0-9_-]{22}$/.test(result.resultId || '') || resultIds.has(result.resultId)) return false
      if (typeof result.title !== 'string' || result.title.trim().length < 2 || !['L1', 'L2'].includes(result.evidenceLevel)) return false
      resultIds.add(result.resultId)
    }
    const { signature: supplied, ...payload } = record
    if (typeof supplied !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(supplied)) return false
    const expected = await signature(payload)
    const actualBytes = base64UrlToBytes(supplied)
    const expectedBytes = base64UrlToBytes(expected)
    const data = new TextEncoder().encode(stableStringify(payload))
    return actualBytes.length === expectedBytes.length && globalThis.crypto.subtle.verify(
      'HMAC', await hmacKey(material), actualBytes, data,
    )
  }

  function prune(at) {
    for (const [key, record] of records) if (at >= record.expiresAt) records.delete(key)
  }

  async function loadPersistent(ownerId) {
    const row = await repository.load(ownerId)
    const value = row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? row.value : {}
    return {
      updatedAt: row?.updatedAt ?? null,
      signingKey: typeof value.signingKey === 'string' && value.signingKey.length >= 32 && value.signingKey.length <= 200
        ? value.signingKey : '',
      snapshots: (Array.isArray(value.snapshots) ? value.snapshots : [])
        .filter((record) => record?.ownerId === ownerId && /^[A-Za-z0-9_-]{24}$/.test(record?.snapshotId || ''))
        .slice(-capacity)
        .map((record) => snapshotClone(record)),
    }
  }

  function persistentKey(ownerId, state) {
    if (signingKey) return signingKey
    if (state.signingKey) return state.signingKey
    if (!ownerKeys.has(ownerId)) ownerKeys.set(ownerId, opaqueId(randomBytes(32)))
    return ownerKeys.get(ownerId)
  }

  function prunePersistent(items, at) {
    return items.filter((record) => Number.isFinite(record.expiresAt) && at < record.expiresAt)
  }

  async function create({ ownerId, query, results, fetchedAt } = {}) {
    const owner = String(ownerId || '').trim()
    if (!owner || owner.length > 200) throw snapshotError('ownerId 必填且长度不能超过 200')
    if (!Array.isArray(results) || results.length > MAX_SNAPSHOT_RESULTS) throw snapshotError('文献结果必须是最多 30 条的数组')
    const at = Number(now())
    const createdAt = Number.isFinite(Date.parse(fetchedAt)) ? Date.parse(fetchedAt) : at
    const snapshotId = opaqueId(randomBytes(SNAPSHOT_ID_BYTES))
    const resultIds = new Set()
    const boundResults = results.map((result) => {
      if (!result || typeof result.title !== 'string' || result.title.trim().length < 2) throw snapshotError('文献结果缺少有效标题')
      let resultId
      do { resultId = opaqueId(randomBytes(RESULT_ID_BYTES)) } while (resultIds.has(resultId))
      resultIds.add(resultId)
      return deepFreeze({ ...snapshotClone(result), resultId, evidenceLevel: evidenceLevel(result) })
    })
    const payload = {
      version: 1,
      ownerId: owner,
      snapshotId,
      query: String(query || '').slice(0, 500),
      results: boundResults,
      createdAt,
      expiresAt: createdAt + lifetime,
    }
    if (persistent) {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const state = await loadPersistent(owner)
        const material = persistentKey(owner, state)
        const record = deepFreeze({ ...payload, signature: await signature(payload, material) })
        const next = prunePersistent([...state.snapshots, record], at).slice(-capacity)
        if (await repository.save(owner, { version: 1, signingKey: material, snapshots: next }, state.updatedAt)) return record
      }
      throw snapshotError('文献快照保存冲突，请重试')
    }
    const record = deepFreeze({ ...payload, signature: await signature(payload) })
    prune(at)
    records.set(`${owner}\u0000${snapshotId}`, record)
    while (records.size > capacity) records.delete(records.keys().next().value)
    return record
  }

  async function search({ ownerId, query = '', limit = 20 } = {}) {
    const owner = String(ownerId || '').trim()
    const phrase = collapseWhitespace(query).toLowerCase()
    const at = Number(now())
    const matches = []
    if (owner) {
      if (persistent) {
        const state = await loadPersistent(owner)
        if (state.signingKey || signingKey) {
          const material = persistentKey(owner, state)
          for (const record of prunePersistent(state.snapshots, at)) {
            if (!await validSnapshot(record, owner, at, material)) continue
            if (phrase && collapseWhitespace(record.query).toLowerCase() !== phrase) continue
            matches.push(deepFreeze(record))
          }
        }
      } else {
        for (const record of records.values()) {
          if (record.ownerId !== owner) continue
          if (!await validSnapshot(record, owner, at)) {
            records.delete(`${owner}\u0000${record.snapshotId}`)
            continue
          }
          if (phrase && collapseWhitespace(record.query).toLowerCase() !== phrase) continue
          matches.push(record)
        }
      }
    }
    matches.sort((a, b) => b.createdAt - a.createdAt)
    const items = matches.slice(0, Math.max(1, Math.min(50, Number(limit) || 20)))
    return {
      status: items.length ? 'sufficient' : 'insufficient_evidence',
      items, total: items.length, requested: 1, verified: items.length,
      note: items.length ? '服务端文献快照检索完成。' : '没有可用的服务端文献快照。',
    }
  }

  async function find({ ownerId, snapshotId, resultId } = {}) {
    const owner = String(ownerId || '').trim()
    const snapshot = String(snapshotId || '')
    const result = resultId == null ? '' : String(resultId)
    if (!owner || !/^[A-Za-z0-9_-]{24}$/.test(snapshot) || (result && !/^[A-Za-z0-9_-]{22}$/.test(result))) {
      return insufficientSnapshot()
    }
    const at = Number(now())
    if (persistent) {
      const state = await loadPersistent(owner)
      const record = state.snapshots.find((entry) => entry.snapshotId === snapshot)
      const material = persistentKey(owner, state)
      if (!record || (!state.signingKey && !signingKey) || !await validSnapshot(record, owner, at, material)) {
        return insufficientSnapshot()
      }
      if (!result) return { status: 'sufficient', item: null, items: record.results, snapshot: deepFreeze(record) }
      const item = record.results.find((entry) => entry.resultId === result)
      if (!item) return insufficientSnapshot()
      return {
        status: 'sufficient', item, items: [item], snapshotId: record.snapshotId, resultId: item.resultId, ownerId: record.ownerId,
        note: '已绑定服务端文献快照；L1/L2 不代表全文或主张内容核验。',
      }
    }
    const record = records.get(`${owner}\u0000${snapshot}`)
    if (!await validSnapshot(record, owner, at)) {
      if (record) records.delete(`${owner}\u0000${snapshot}`)
      return insufficientSnapshot()
    }
    if (!result) return { status: 'sufficient', item: null, items: record.results, snapshot: record }
    const item = record.results.find((entry) => entry.resultId === result)
    if (!item) return insufficientSnapshot()
    return {
      status: 'sufficient', item, items: [item], requested: 1, verified: 1,
      snapshotId: record.snapshotId, resultId: item.resultId, ownerId: record.ownerId,
      note: '已绑定服务端文献快照；L1/L2 不代表全文或主张内容核验。',
    }
  }

  async function validateClaims({ ownerId, claims, notes } = {}) {
    const requestedClaims = Array.isArray(claims) ? claims.slice(0, 30) : []
    const ownerNotes = (Array.isArray(notes) ? notes : []).slice(0, 200)
    const results = []
    const items = []
    for (const [index, claim] of requestedClaims.entries()) {
      const claimId = String(claim?.claimId || `claim-${index + 1}`).slice(0, 200)
      const text = typeof claim?.text === 'string' ? claim.text.trim().slice(0, 2000) : ''
      const found = await find({ ownerId, snapshotId: claim?.snapshotId, resultId: claim?.resultId })
      const identityValid = found.status === 'sufficient' && Boolean(found.item) && matchesSnapshotIdentity(found.item, claim)
      const abstractSupport = identityValid ? assessTextSupport(text, found.item.abstract) : { supported: false }
      const notePath = String(claim?.notePath || '').trim().slice(0, 500)
      const note = notePath ? ownerNotes.find((item) => String(item?.path || '') === notePath) : null
      const noteSupport = note ? assessTextSupport(text, [note.content, note.body, note.excerpt].filter(Boolean).join('\n')) : { supported: false }
      let entry
      if (abstractSupport.supported && identityValid) {
        entry = {
          claimId, text, status: 'sufficient', validation: 'public_abstract_text',
          snapshotId: found.snapshotId, resultId: found.resultId,
          evidence: found.item, evidenceLevel: found.item.evidenceLevel,
          matchedText: abstractSupport.sentence,
          note: '主张与服务端公开摘录存在可复核的文本对应；这不等于全文或因果结论已核验。',
        }
      } else if (noteSupport.supported && note) {
        entry = {
          claimId, text, status: 'sufficient', validation: 'local_note_text',
          snapshotId: '', resultId: '', notePath,
          evidence: { title: String(note.title || notePath), path: notePath, excerpt: noteSupport.sentence },
          evidenceLevel: 'local_note', matchedText: noteSupport.sentence,
          note: '主张与用户本地笔记存在文本对应；本地笔记不等同外部独立来源核验。',
        }
      } else {
        const contentUnverified = identityValid && Boolean(found.item.abstract)
        entry = {
          claimId, text, status: 'insufficient_evidence', validation: contentUnverified ? 'content_unverified' : 'rejected',
          snapshotId: identityValid ? found.snapshotId : String(claim?.snapshotId || '').slice(0, 24),
          resultId: identityValid ? found.resultId : String(claim?.resultId || '').slice(0, 22),
          evidence: identityValid ? found.item : null, evidenceLevel: identityValid ? found.item.evidenceLevel : null,
          note: contentUnverified
            ? '文献身份有效，但摘要中没有足够文本支撑该主张；请补充原文或更精确的证据。'
            : '主张缺少有效服务端摘要或指定本地笔记的文本支撑。',
        }
      }
      results.push(entry)
      if (entry.status === 'sufficient') items.push(entry)
    }
    return {
      status: items.length ? 'sufficient' : 'insufficient_evidence',
      items, results, requested: requestedClaims.length, verified: items.length,
      note: '仅接受服务端摘要或指定本地笔记的保守文本对应；不构成全文、统计显著性、因果性或独立来源核验。',
    }
  }

  for (const record of Array.isArray(snapshots) ? snapshots : []) {
    if (/^[A-Za-z0-9_-]{24}$/.test(record?.snapshotId || '') && typeof record?.ownerId === 'string') {
      records.set(`${record.ownerId}\u0000${record.snapshotId}`, deepFreeze(snapshotClone(record)))
      while (records.size > capacity) records.delete(records.keys().next().value)
    }
  }
  return { create, search, find, validateClaims }
}

const literatureSnapshots = createLiteratureSnapshotStore()

function searchLiteratureSnapshots(input) {
  return literatureSnapshots.search(input)
}

function findLiteratureSnapshot(input, { snapshotStore = literatureSnapshots } = {}) {
  return snapshotStore.find(input)
}

function validateLiteratureClaims(input, { snapshotStore = literatureSnapshots } = {}) {
  return snapshotStore.validateClaims(input)
}

// ---------------------------------------------------------------------------
// 对外 API
// ---------------------------------------------------------------------------

// Route adapters should pass a server-derived ownerId; the fallback preserves
// the existing unauthenticated search contract until owner integration lands.
async function search({ query, ownerId = 'anonymous', limit = 10, timeoutMs = DEFAULT_TIMEOUT, snapshotStore = literatureSnapshots } = {}) {
  const startedAt = Date.now()
  const original = collapseWhitespace(query)
  if (!original) throw Object.assign(new Error('请输入检索关键词'), { statusCode: 400 })
  const cleaned = translateQuery(original) || original
  const finalLimit = Math.max(1, Math.min(30, Number(limit) || 10))
  const fetchLimit = Math.max(finalLimit, Math.min(30, finalLimit * 2))
  const currentYear = new Date().getFullYear()

  const jobs = SOURCE_ORDER.map((key) => {
    const started = Date.now()
    return FETCHERS[key](cleaned, fetchLimit, timeoutMs)
      .then((records) => ({
        status: {
          source: key,
          label: SOURCE_META[key].label,
          ok: true,
          count: records.length,
          ms: Date.now() - started,
          error: null,
          timeoutMs,
        },
        records,
      }))
      .catch((err) => ({
        status: {
          source: key,
          label: SOURCE_META[key].label,
          ok: false,
          count: 0,
          ms: Date.now() - started,
          error: describeError(err, timeoutMs),
          timeoutMs,
        },
        records: [],
      }))
  })

  const settled = await Promise.all(jobs)
  const allRecords = settled.flatMap((s) => s.records)
  const clusters = dedupe(allRecords)
  const tokens = queryTokens(cleaned)
  const phrase = cleaned.toLowerCase()
  const results = clusters.map((cluster) => {
    const merged = mergeCluster(cluster)
    const scored = scoreResult(merged, tokens, phrase, currentYear)
    merged.score = scored.score
    merged.meta.relevance = scored.reasons
    return merged
  })
  results.sort((a, b) => (
    b.score - a.score
    || (Number(b.citationCount) || 0) - (Number(a.citationCount) || 0)
    || (Number(b.year) || 0) - (Number(a.year) || 0)
  ))

  const sources = settled.map((s) => s.status)
  const okSources = sources.filter((s) => s.ok)
  const fetchedAt = new Date().toISOString()
  const publicResults = results.slice(0, finalLimit)
  let snapshotId = ''
  let boundResults = publicResults
  let snapshotStatus = publicResults.length ? 'unavailable' : 'empty'
  if (publicResults.length) {
    try {
      const snapshot = await snapshotStore.create({
        ownerId, query: original, results: publicResults, fetchedAt,
      })
      snapshotId = snapshot.snapshotId
      boundResults = snapshot.results.map((item) => ({ ...item, snapshotId }))
      snapshotStatus = 'ready'
    } catch {
      // 快照是证据绑定能力，不是公开检索的前置条件；存储/加密不可用时仍返回真实检索结果。
    }
  }
  return {
    query: original,
    cleanedQuery: cleaned,
    translated: cleaned !== original,
    tookMs: Date.now() - startedAt,
    timeoutMs,
    sources,
    okSources: okSources.length,
    failedSources: sources.length - okSources.length,
    rawCount: allRecords.length,
    deduped: results.length,
    total: Math.min(results.length, finalLimit),
    snapshotId,
    snapshotStatus,
    evidenceStatus: publicResults.length ? 'sufficient' : 'insufficient_evidence',
    results: boundResults,
    evidence: {
      levels: {
        L1: '仅元数据（标题、作者、年份、来源、DOI/链接）',
        L2: '元数据 + 公开摘要',
      },
      note: '本接口不抓取全文，不提供全文事实、数值或因果结论；L2 也只表示摘要在库中存在。',
    },
    fetchedAt,
  }
}

async function checkSource(key, timeoutMs = 6000) {
  const started = Date.now()
  const probes = {
    crossref: 'https://api.crossref.org/works?rows=0&select=DOI',
    openalex: 'https://api.openalex.org/works?per-page=1&select=id',
    semantic_scholar: 'https://api.semanticscholar.org/graph/v1/paper/search?query=test&limit=1&fields=title',
    arxiv: 'https://export.arxiv.org/api/query?search_query=all:test&start=0&max_results=1',
  }
  try {
    if (key === 'arxiv') await requestText(probes[key], { timeoutMs, sourceLabel: 'arXiv' })
    else if (key === 'semantic_scholar') {
      const headers = {}
      if (globalThis.Deno?.env?.get('S2_API_KEY')) headers['x-api-key'] = globalThis.Deno?.env?.get('S2_API_KEY')
      await requestJSON(probes[key], { timeoutMs, sourceLabel: 'Semantic Scholar', headers })
    } else await requestJSON(probes[key], { timeoutMs, sourceLabel: SOURCE_META[key].label })
    return { source: key, label: SOURCE_META[key].label, ok: true, ms: Date.now() - started, error: null }
  } catch (err) {
    return { source: key, label: SOURCE_META[key].label, ok: false, ms: Date.now() - started, error: describeError(err, timeoutMs) }
  }
}

async function status({ timeoutMs = 6000 } = {}) {
  const sources = await Promise.all(SOURCE_ORDER.map((key) => checkSource(key, timeoutMs)))
  return {
    ok: sources.some((s) => s.ok),
    sources,
    checkedAt: new Date().toISOString(),
    note: '可达性探测只代表当前网络下接口有响应；返回 429/403 的源仍可能在稍后可用。',
  }
}

function evidenceLevel(result) {
  return result?.meta?.evidenceLevel === 'L2' || result?.abstract ? 'L2' : 'L1'
}

async function bindEvidenceRecords(input, { ownerId = 'anonymous', limit = 30, snapshotStore = literatureSnapshots } = {}) {
  const candidates = (Array.isArray(input) ? input : [])
    .filter((item) => item && typeof item === 'object' && (
      item.snapshotId || item.resultId || String(item.title || '').trim() || normalizeDoi(item.doi)
    ))
    .slice(0, Math.max(1, Math.min(30, Number(limit) || 30)))
  const matches = await Promise.all(candidates.map(async (candidate) => {
    const found = await snapshotStore.find({ ownerId, snapshotId: candidate.snapshotId, resultId: candidate.resultId })
    return found.status === 'sufficient' && found.item && matchesSnapshotIdentity(found.item, candidate) ? found : null
  }))
  const items = matches.filter(Boolean).map((found) => ({
    ...found.item,
    snapshotId: found.snapshotId,
    resultId: found.resultId,
    verified: true,
    validation: 'canonical_snapshot_identity',
  }))
  const complete = candidates.length > 0 && items.length === candidates.length
  return {
    status: complete ? 'sufficient' : 'insufficient_evidence',
    items: complete ? items : [],
    requested: candidates.length,
    verified: items.length,
    note: complete
      ? '客户端记录已按服务端快照与结果 ID 解析；摘要使用服务端保存的规范文本。'
      : '记录缺少有效服务端快照，或客户端标识与服务端记录冲突；整批证据不足。',
  }
}

export {
  SOURCE_META,
  SOURCE_ORDER,
  DEFAULT_TIMEOUT,
  translateQuery,
  normalizeDoi,
  normalizeArxivId,
  titleKey,
  parseArxiv,
  dedupe,
  evidenceLevel,
  createLiteratureSnapshotStore,
  searchLiteratureSnapshots,
  findLiteratureSnapshot,
  validateLiteratureClaims,
  bindEvidenceRecords,
  search,
  status,
}