'use strict'

// 从公开 GitHub 仓库读取 README，作为本地提示插件的学习素材。
// 设计边界：
// - 只访问 github.com / raw.githubusercontent.com / api.github.com，拒绝一切站外跳转。
// - 15 秒超时、单响应 2MB 上限，不执行仓库中的任何代码。
// - 不处理 token；匿名 API 额度用尽时如实报错，不伪造数据。

const TIMEOUT_MS = 15000
const MAX_BYTES = 2 * 1024 * 1024
const README_LIMIT = 200000
const MAX_REDIRECTS = 3
const USER_AGENT = 'COISLE-learn/1.0 (local GitHub README preview; no token)'
const ALLOWED_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'raw.githubusercontent.com',
  'api.github.com',
])
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/
const FULL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/

const RATE_WINDOW_MS = 60 * 1000
const RATE_MAX = 6
const rateHits = []

const ENTITY_MAP = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘',
  ldquo: '“', rdquo: '”', middot: '·',
}

function httpError(message, statusCode = 400, code) {
  const err = new Error(message)
  err.statusCode = statusCode
  if (code) err.code = code
  return err
}

function cleanLine(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/[\s ]+/g, ' ')
    .trim()
    .slice(0, max)
}

function decodeEntities(input) {
  return String(input || '').replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase()
    if (lower[0] === '#') {
      const code = lower[1] === 'x' ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return Object.prototype.hasOwnProperty.call(ENTITY_MAP, lower) ? ENTITY_MAP[lower] : match
  })
}

function htmlToText(input) {
  const text = String(input || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|pre|blockquote|article|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(text)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function enforceRateLimit() {
  const now = Date.now()
  while (rateHits.length && now - rateHits[0] >= RATE_WINDOW_MS) rateHits.shift()
  if (rateHits.length >= RATE_MAX) {
    throw httpError(
      `请求过于频繁：GitHub 学习每分钟最多 ${RATE_MAX} 次，请稍后再试`,
      429,
      'RATE_LIMITED',
    )
  }
  rateHits.push(now)
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment)
  } catch {
    throw httpError('URL 编码无效', 400, 'BAD_URL')
  }
}

function parseGithubUrl(raw) {
  let input = String(raw == null ? '' : raw).trim()
  if (!input) throw httpError('请输入 GitHub 仓库地址', 400, 'NO_URL')
  if (input.length > 1000) throw httpError('GitHub 地址过长', 400, 'BAD_URL')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) input = `https://${input}`

  let url
  try {
    url = new URL(input)
  } catch {
    throw httpError('GitHub 地址格式无效', 400, 'BAD_URL')
  }
  if (url.protocol !== 'https:') throw httpError('只接受 https:// 的 GitHub 地址', 400, 'BAD_URL')
  if (url.username || url.password) throw httpError('GitHub 地址不能包含账号信息', 400, 'BAD_URL')

  const host = url.hostname.toLowerCase()
  if (host === 'api.github.com') {
    throw httpError('请粘贴仓库页面地址，而不是 API 地址', 400, 'BAD_URL')
  }
  if (!ALLOWED_HOSTS.has(host)) {
    throw httpError('只支持 github.com 或 raw.githubusercontent.com 地址', 400, 'BAD_HOST')
  }

  const segments = url.pathname.split('/').filter(Boolean).map(safeDecode)
  let owner = ''
  let repo = ''
  let rawCandidate = null

  if (host === 'raw.githubusercontent.com') {
    if (segments.length < 3) throw httpError('raw.githubusercontent.com 地址缺少文件路径', 400, 'BAD_URL')
    owner = segments[0]
    repo = segments[1].replace(/\.git$/i, '')
    const rest = segments.slice(2)
    rawCandidate = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${rest.map(encodeURIComponent).join('/')}`
  } else {
    if (segments.length < 2) throw httpError('请提供 github.com/owner/repo 形式的仓库地址', 400, 'BAD_URL')
    owner = segments[0]
    repo = segments[1].replace(/\.git$/i, '')
    const kind = String(segments[2] || '').toLowerCase()
    if (kind === 'blob' || kind === 'raw') {
      const rest = segments.slice(3)
      const last = String(rest[rest.length - 1] || '').toLowerCase()
      if (rest.length >= 2 && /\.(md|markdown|mdx|txt)$/.test(last)) {
        rawCandidate = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${rest.map(encodeURIComponent).join('/')}`
      }
    }
  }

  if (!OWNER_RE.test(owner)) throw httpError('GitHub 用户名格式无效', 400, 'BAD_URL')
  if (!REPO_RE.test(repo) || repo === '.' || repo === '..') {
    throw httpError('GitHub 仓库名格式无效', 400, 'BAD_URL')
  }

  return {
    owner,
    repo,
    rawCandidate,
    sourceUrl: `https://github.com/${owner}/${repo}`,
  }
}

async function readCapped(res) {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    try { await res.body?.cancel() } catch { /* best effort */ }
    throw httpError('GitHub 响应超过 2MB 上限', 413, 'TOO_LARGE')
  }
  if (!res.body) {
    const text = await res.text()
    if (new TextEncoder().encode(text).length > MAX_BYTES) throw httpError('GitHub 响应超过 2MB 上限', 413, 'TOO_LARGE')
    return text
  }
  const reader = res.body.getReader()
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_BYTES) {
      try { await reader.cancel() } catch { /* best effort */ }
      throw httpError('GitHub 响应超过 2MB 上限', 413, 'TOO_LARGE')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

async function requestText(rawUrl, { accept = '*/*', depth = 0 } = {}) {
  if (depth > MAX_REDIRECTS) throw httpError('GitHub 跳转次数过多', 502, 'TOO_MANY_REDIRECTS')
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw httpError('请求地址无效', 400, 'BAD_URL')
  }
  if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw httpError('拒绝访问 GitHub 之外的地址', 403, 'HOST_BLOCKED')
  }

  let res
  try {
    res = await fetch(url.href, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Accept: accept,
        'User-Agent': USER_AGENT,
      },
    })
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw httpError('GitHub 请求超时（15 秒）', 504, 'TIMEOUT')
    }
    throw httpError(`无法连接 GitHub：${cleanLine(err?.message, 200)}`, 502, 'NETWORK')
  }

  if ([301, 302, 303, 307, 308].includes(res.status)) {
    const location = res.headers.get('location')
    if (!location) throw httpError('GitHub 返回了缺少目标地址的跳转', 502, 'BAD_REDIRECT')
    let next
    try {
      next = new URL(location, url)
    } catch {
      throw httpError('GitHub 返回了无效的跳转地址', 502, 'BAD_REDIRECT')
    }
    if (next.protocol !== 'https:' || !ALLOWED_HOSTS.has(next.hostname.toLowerCase())) {
      throw httpError('GitHub 返回了站外跳转，已拒绝', 502, 'BAD_REDIRECT')
    }
    return requestText(next.href, { accept, depth: depth + 1 })
  }

  if (res.status === 404) throw httpError('仓库或文件不存在（GitHub 404）', 404, 'NOT_FOUND')
  if (res.status === 429 || res.status === 403) {
    const remaining = res.headers.get('x-ratelimit-remaining')
    if (res.status === 429 || remaining === '0') {
      throw httpError('GitHub 免登录 API 额度已用尽（每小时 60 次），请稍后再试', 429, 'RATE_LIMITED')
    }
    throw httpError('GitHub 拒绝了本次请求（403）', 502, 'UPSTREAM_DENIED')
  }
  if (!res.ok) throw httpError(`GitHub 返回 ${res.status}`, 502, 'UPSTREAM')

  const text = await readCapped(res)
  return { text, contentType: String(res.headers.get('content-type') || '') }
}

function toReadmeText(text, contentType) {
  let out = String(text || '')
  const isHtml = /html/i.test(contentType)
    || /<!doctype\s+html|<html[\s>]/i.test(out)
    || /<(p|div|h[1-6]|article|section|body|head|title|ul|ol|pre|blockquote|table|tr|br)\b/i.test(out)
  if (isHtml) out = htmlToText(out)
  out = out
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  return out.trim().slice(0, README_LIMIT)
}

async function fetchReadme(owner, repo, rawCandidate) {
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`
  const attempts = []
  if (rawCandidate) {
    attempts.push({ url: rawCandidate, accept: 'text/plain, text/markdown;q=0.9, */*;q=0.5' })
  }
  attempts.push({ url: apiUrl, accept: 'application/vnd.github.raw' })

  let lastError = null
  for (const attempt of attempts) {
    try {
      const { text, contentType } = await requestText(attempt.url, { accept: attempt.accept })
      return toReadmeText(text, contentType)
    } catch (err) {
      lastError = err
      // 指定文件 / raw 地址失败时继续尝试仓库默认 README
      if (attempt.url !== apiUrl) continue
      if (err.statusCode === 404) return ''
      throw err
    }
  }
  if (lastError?.statusCode === 404) return ''
  throw lastError || httpError('无法读取 README', 502, 'README_FAILED')
}

async function learnGithub(input) {
  enforceRateLimit()
  const { owner, repo, rawCandidate } = parseGithubUrl(input)

  const metaUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const metaRes = await requestText(metaUrl, {
    accept: 'application/vnd.github+json, application/json;q=0.9',
  })
  let meta
  try {
    meta = JSON.parse(metaRes.text)
  } catch {
    throw httpError('GitHub 返回的仓库元数据无法解析', 502, 'BAD_JSON')
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    throw httpError('GitHub 返回的仓库元数据格式异常', 502, 'BAD_JSON')
  }

  const fullName = cleanLine(meta.full_name, 200)
  const repoName = FULL_NAME_RE.test(fullName) ? fullName : `${owner}/${repo}`
  const [canonicalOwner, canonicalRepo] = repoName.split('/')
  const title = cleanLine(meta.name, 200) || repo
  const description = cleanLine(meta.description, 1000)
  const stars = Number.isFinite(Number(meta.stargazers_count))
    ? Math.max(0, Math.trunc(Number(meta.stargazers_count)))
    : 0
  const topics = Array.isArray(meta.topics)
    ? meta.topics.map((topic) => cleanLine(topic, 60)).filter(Boolean).slice(0, 20)
    : []
  const readme = await fetchReadme(canonicalOwner, canonicalRepo, rawCandidate)

  return {
    repo: repoName,
    title,
    description,
    stars,
    topics,
    readme,
    sourceUrl: `https://github.com/${repoName}`,
  }
}

export {
  learnGithub,
  parseGithubUrl,
  toReadmeText,
}