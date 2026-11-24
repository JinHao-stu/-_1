// 多库文献研究客户端：API 封装、跨库分组/对比、证据级别与上下文块。
// 原则：只描述库中真实返回的元数据/摘要，不声称全文或定量核验。

import { api } from './api.js'

export const RESEARCH_SOURCES = [
  { key: 'crossref', label: 'Crossref', short: 'Crossref', color: '#a8446a', tint: 'rgba(168, 68, 106, 0.12)' },
  { key: 'openalex', label: 'OpenAlex', short: 'OpenAlex', color: '#2f7f74', tint: 'rgba(47, 127, 116, 0.12)' },
  { key: 'semantic_scholar', label: 'Semantic Scholar', short: 'S2', color: '#5b62c9', tint: 'rgba(91, 98, 201, 0.12)' },
  { key: 'arxiv', label: 'arXiv', short: 'arXiv', color: '#b35a35', tint: 'rgba(179, 90, 53, 0.12)' },
]

export const RESEARCH_SOURCE_MAP = Object.fromEntries(RESEARCH_SOURCES.map((s) => [s.key, s]))

export const EVIDENCE_LEVELS = {
  L1: {
    key: 'L1',
    label: 'L1 元数据',
    short: 'L1',
    hint: '仅标题、作者、年份、来源、引用数与 DOI/链接；未验证正文内容。',
  },
  L2: {
    key: 'L2',
    label: 'L2 摘要',
    short: 'L2',
    hint: '库中存在公开摘要；摘要不等于全文，不能据此断言样本量、效应量或因果结论。',
  },
}

export async function searchResearch({ q, query, limit = 10, signal } = {}) {
  const text = String(q ?? query ?? '').trim()
  const params = new URLSearchParams({ q: text, limit: String(limit) })
  const response = await api(`/api/research/search?${params.toString()}`, { signal })
  const snapshotId = String(response?.snapshotId || '')
  return {
    ...response,
    results: (Array.isArray(response?.results) ? response.results : []).map((item) => ({
      ...item,
      snapshotId: String(item?.snapshotId || snapshotId || ''),
    })),
  }
}

export function getResearchStatus({ signal } = {}) {
  return api('/api/research/status', { signal })
}

export function validateResearchClaims({ claims, signal } = {}) {
  return api('/api/evidence/claims', {
    method: 'POST',
    signal,
    body: { claims: Array.isArray(claims) ? claims : [] },
  })
}

export function summarizeResearch({ q, query, results, snapshotId, profileId, limit = 8, signal } = {}) {
  const binding = String(snapshotId || '')
  return api('/api/research/summarize', {
    method: 'POST',
    signal,
    body: {
      q: String(q ?? query ?? '').trim(),
      snapshotId: binding,
      results: Array.isArray(results) ? results.map((item) => ({
        ...item,
        snapshotId: String(item?.snapshotId || binding || ''),
      })) : undefined,
      profileId,
      limit,
    },
  })
}

export function getEvidenceLevel(item) {
  if (item?.evidenceLevel === 'L2' || item?.meta?.evidenceLevel === 'L2') return 'L2'
  if (item?.evidenceLevel === 'L1' || item?.meta?.evidenceLevel === 'L1') return 'L1'
  return item?.abstract ? 'L2' : 'L1'
}

export function getEvidenceMeta(item) {
  return EVIDENCE_LEVELS[getEvidenceLevel(item)]
}

export function sourceMeta(key) {
  return RESEARCH_SOURCE_MAP[key] || { key, label: key, short: key, color: 'var(--ink-2)', tint: 'var(--bg-2)' }
}

export function countBySource(results) {
  const counts = Object.fromEntries(RESEARCH_SOURCES.map((s) => [s.key, 0]))
  for (const item of results || []) {
    for (const key of item?.sources || []) {
      if (key in counts) counts[key] += 1
    }
  }
  return counts
}

export function filterBySource(results, sourceKey) {
  if (!sourceKey || sourceKey === 'all') return Array.isArray(results) ? results : []
  return (results || []).filter((item) => (item?.sources || []).includes(sourceKey))
}

// 按来源分组：一条记录可能同时属于多个库（去重后保留 sources 列表）。
export function groupBySource(results) {
  const list = Array.isArray(results) ? results : []
  return RESEARCH_SOURCES.map((source) => ({
    ...source,
    results: list.filter((item) => (item?.sources || []).includes(source.key)),
  }))
}

const STRIP_DIACRITICS = /[̀-ͯ]/g

function titleFingerprint(title) {
  return String(title || '')
    .normalize('NFKD')
    .replace(STRIP_DIACRITICS, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

function titleWords(title) {
  return new Set(
    String(title || '')
      .normalize('NFKD')
      .replace(STRIP_DIACRITICS, '')
      .toLowerCase()
      .match(/[a-z0-9]{3,}/g) || [],
  )
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const value of a) if (b.has(value)) inter += 1
  return inter / (a.size + b.size - inter)
}

function normalizeDoiKey(doi) {
  return String(doi || '').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '')
}

function variantLabel(variant) {
  return sourceMeta(variant?.source).short
}

// 跨库不一致：只看去重记录里各库给出的可比较字段，不把差异当成错误结论。
export function detectDisagreements(item) {
  const variants = Array.isArray(item?.meta?.variants) ? item.meta.variants : []
  if (variants.length < 2) return []
  const out = []

  const years = variants
    .filter((v) => Number.isFinite(Number(v.year)))
    .map((v) => ({ source: v.source, value: Number(v.year) }))
  const uniqueYears = [...new Set(years.map((y) => y.value))]
  if (uniqueYears.length > 1) {
    out.push({
      field: 'year',
      label: '年份不一致',
      summary: years.map((y) => `${variantLabel(y)} ${y.value}`).join(' · '),
      values: years,
    })
  }

  const citeVariants = variants.filter((v) => v.citationCountKnown && Number.isFinite(Number(v.citationCount)))
  if (citeVariants.length > 1) {
    const values = citeVariants.map((v) => ({ source: v.source, value: Number(v.citationCount) }))
    const min = Math.min(...values.map((v) => v.value))
    const max = Math.max(...values.map((v) => v.value))
    if (max - min >= 10 && max >= Math.max(1, min) * 1.5) {
      out.push({
        field: 'citationCount',
        label: '引用数差异大',
        summary: values.map((v) => `${variantLabel(v)} ${formatNumber(v.value)}`).join(' · '),
        values,
      })
    }
  }

  const dois = variants
    .filter((v) => v.doi)
    .map((v) => ({ source: v.source, value: normalizeDoiKey(v.doi) }))
  const uniqueDois = [...new Set(dois.map((d) => d.value))]
  if (uniqueDois.length > 1) {
    out.push({
      field: 'doi',
      label: 'DOI 不一致',
      summary: dois.map((d) => `${variantLabel(d)} ${d.value}`).join(' · '),
      values: dois,
    })
  }

  const titles = variants.filter((v) => v.title).map((v) => ({ source: v.source, title: v.title, value: titleFingerprint(v.title) }))
  if (titles.length > 1) {
    let minSimilarity = 1
    for (let i = 0; i < titles.length; i += 1) {
      for (let j = i + 1; j < titles.length; j += 1) {
        const sim = jaccard(titleWords(titles[i].title), titleWords(titles[j].title))
        if (sim < minSimilarity) minSimilarity = sim
      }
    }
    const distinct = new Set(titles.map((t) => t.value))
    if (distinct.size > 1 && minSimilarity < 0.72) {
      out.push({
        field: 'title',
        label: '标题措辞不同',
        summary: titles.map((t) => `${variantLabel(t)} ${t.title}`).join(' · '),
        values: titles,
      })
    }
  }

  return out
}

export function hasDisagreements(item) {
  return detectDisagreements(item).length > 0
}

export function resultKey(item, fallbackIndex = 0) {
  const doi = normalizeDoiKey(item?.doi)
  if (doi) return `doi:${doi}`
  if (item?.meta?.arxivId) return `arxiv:${item.meta.arxivId}`
  const fp = titleFingerprint(item?.title)
  if (fp) return `title:${fp}:${item?.year || ''}`
  return `idx:${fallbackIndex}`
}

export function formatNumber(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-CN')
}

export function formatCitationCount(item) {
  if (!item?.meta?.citationCountKnown) return '未知'
  return formatNumber(item.citationCount)
}

export function formatAuthors(authors, max = 3) {
  const list = (Array.isArray(authors) ? authors : []).filter(Boolean)
  if (!list.length) return '作者未知'
  if (list.length <= max) return list.join('、')
  return `${list.slice(0, max).join('、')} 等 ${list.length} 人`
}

export function formatYear(item) {
  const year = Number(item?.year)
  return Number.isFinite(year) && year > 1000 ? String(year) : '年份未知'
}

export function truncate(text, max = 240) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean
}

const OPEN_ACCESS_NOTE = 'L1=仅元数据；L2=元数据+公开摘要。未做全文核验，不能据此断言定量结果、效应量或因果关系。'

export function buildContextBlock({ query, snapshotId = '', results, abstractChars = 240 } = {}) {
  const list = Array.isArray(results) ? results.filter((r) => r?.title) : []
  if (!list.length) return ''
  const lines = [
    `【文献检索上下文】${String(query || '未命名检索').trim()}`,
    '来源：Crossref / OpenAlex / Semantic Scholar / arXiv 并行检索并去重；引用数与年份可能跨库存在差异。',
    `证据说明：${OPEN_ACCESS_NOTE}`,
    '',
  ]
  list.forEach((item, index) => {
    const level = getEvidenceLevel(item)
    const doi = item.doi ? `DOI：${item.doi}` : ''
    const url = item.url || (item.doi ? `https://doi.org/${item.doi}` : '')
    lines.push(`[R${index + 1}] ${item.title}`)
    const boundSnapshot = String(item.snapshotId || snapshotId || '')
    const boundResult = String(item.resultId || '')
    if (boundSnapshot || boundResult) lines.push(`服务端证据绑定：snapshotId=${boundSnapshot || '缺失'}｜resultId=${boundResult || '缺失'}`)
    lines.push(`作者：${formatAuthors(item.authors, 4)}｜年份：${formatYear(item)}｜来源：${item.venue || '未知'}｜引用：${formatCitationCount(item)}`)
    if (doi || url) lines.push([doi, url ? `链接：${url}` : ''].filter(Boolean).join(' · '))
    const sourceText = (item.sources || []).map((s) => sourceMeta(s).short).join(' / ') || '未知'
    if (level === 'L2') {
      lines.push(`收录库：${sourceText}｜证据级别：L2（摘要摘录：${truncate(item.abstract, abstractChars)}）`)
    } else {
      lines.push(`收录库：${sourceText}｜证据级别：L1（仅元数据，无法判断正文内容）`)
    }
    lines.push('')
  })
  lines.push(`（共 ${list.length} 条；如用于回答，请保留 L1/L2 标签并说明跨库差异。）`)
  return lines.join('\n').trim()
}

export const CONTEXT_BLOCK_NOTE = OPEN_ACCESS_NOTE