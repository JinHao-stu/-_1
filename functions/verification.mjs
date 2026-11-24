import { assessTextSupport } from './research.mjs'

const MAX_SOURCES = 12
const MAX_TEXT = 4000
const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)

function normalizeSources(sources) {
  return (Array.isArray(sources) ? sources : []).slice(0, MAX_SOURCES).reduce((out, item, index) => {
    const url = text(item?.url, 500)
    if (!/^https?:\/\//i.test(url)) return out
    const snippet = text(item?.snippet || item?.abstract || item?.summary || item?.text, MAX_TEXT)
    if (snippet.length < 8) return out
    out.push({
      id: text(item?.id || item?.resultId || `s${index + 1}`, 100),
      title: text(item?.title || item?.name || url, 200),
      url,
      snippet,
      level: ['L1', 'L2'].includes(item?.evidenceLevel || item?.level) ? (item.evidenceLevel || item.level) : 'L2',
    })
    return out
  }, [])
}

function supportedBy(claim, source) {
  const result = assessTextSupport(claim, source.snippet)
  return { sourceId: source.id, url: source.url, supported: result.supported, coverage: Number(result.coverage.toFixed(3)), reason: result.reason, sentence: text(result.sentence, 300) }
}

function claimTokens(value) {
  const text = String(value || '').toLowerCase()
  const latin = text.match(/[a-z][a-z0-9-]{2,}/g) || []
  const cjk = text.replace(/[^\u4e00-\u9fff]/g, '')
  const grams = []
  for (let i = 0; i + 2 <= cjk.length; i += 2) grams.push(cjk.slice(i, i + 2))
  return [...new Set([...latin, ...grams])]
}

const NEGATION = /不|没有|未|无|并非|\b(?:not|no|never|without)\b/iu

function contradicts(source, claim) {
  const tokens = claimTokens(claim)
  if (tokens.length < 2) return null
  const claimNegated = NEGATION.test(claim)
  const sentences = source.snippet.split(/(?<=[。！？])|(?<=[.!?])(?=\s)|\n+/u).map((item) => item.trim()).filter(Boolean)
  for (const sentence of sentences) {
    if (NEGATION.test(sentence) === claimNegated) continue
    const lower = sentence.toLowerCase()
    const matched = tokens.filter((token) => lower.includes(token)).length
    if (matched / tokens.length >= 0.6) return text(sentence, 300)
  }
  return null
}

export function adversarialVerify(claim, { sources = [], rounds = 3, localNotes = [] } = {}) {
  const statement = text(claim, 800)
  if (!statement) throw Object.assign(new Error('需要一条待核验的结论'), { statusCode: 400, code: 'BAD_CLAIM' })
  const external = normalizeSources(sources)
  const notesCount = Array.isArray(localNotes) ? localNotes.length : 0
  const requestedRounds = Math.max(1, Math.min(3, Number(rounds) || 3))
  const checked = external.map((source) => supportedBy(statement, source))
  const supporting = checked.filter((item) => item.supported)
  const conflicting = external
    .map((source) => ({ source, sentence: contradicts(source, statement) }))
    .filter((item) => item.sentence)
    .map((item) => ({ sourceId: item.source.id, url: item.source.url, sentence: item.sentence }))

  const roundResults = []
  roundResults.push({
    round: 1,
    name: '来源覆盖',
    status: supporting.length >= 1 ? 'pass' : 'fail',
    detail: external.length ? `${supporting.length}/${external.length} 条外部来源支持该结论` : '没有可用的外部来源',
    evidence: checked.map((item) => ({ sourceId: item.sourceId, url: item.url, coverage: item.coverage, reason: item.reason })),
  })

  const distinctHosts = new Set(supporting.map((item) => {
    try { return new URL(item.url).host } catch { return '' }
  }).filter(Boolean))
  roundResults.push({
    round: 2,
    name: '独立来源一致性',
    status: distinctHosts.size >= 2 ? 'pass' : 'fail',
    detail: distinctHosts.size >= 2 ? `${distinctHosts.size} 个独立域名一致支持` : '只有单一来源，不能构成交叉验证',
    evidence: [...distinctHosts].map((host) => ({ host })),
  })

  roundResults.push({
    round: 3,
    name: '引用完整性',
    status: conflicting.length === 0 && supporting.length > 0 ? 'pass' : 'fail',
    detail: conflicting.length ? `发现 ${conflicting.length} 条相反表述` : supporting.length ? '引用均可回溯到 http(s) 来源' : '没有可回溯引用',
    evidence: conflicting,
  })

  const failed = roundResults.slice(0, requestedRounds).filter((round) => round.status !== 'pass')
  let verdict = 'supported'
  if (conflicting.length) verdict = 'conflicted'
  else if (!external.length) verdict = 'insufficient_provenance'
  else if (failed.length) verdict = 'insufficient_evidence'

  return {
    claim: statement,
    verdict,
    confidence: verdict === 'supported' ? Math.min(0.95, 0.6 + supporting.length * 0.1) : conflicting.length ? 0.35 : 0.2,
    rounds: roundResults.slice(0, requestedRounds),
    sources: external.map((source) => ({ id: source.id, title: source.title, url: source.url, level: source.level })),
    supportingSources: supporting.map((item) => item.sourceId),
    conflictingSources: conflicting.map((item) => item.sourceId),
    notesIgnored: notesCount,
    note: notesCount
      ? '本地笔记只作线索，未计入外部证据；结论必须由可回溯来源支撑。'
      : '结论只使用传入的外部来源。',
  }
}