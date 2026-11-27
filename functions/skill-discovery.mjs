// GitHub 技能发现：把「帮我找个更好的方法 / 加个 skill」变成真实候选，而不是模型空想。
// 只访问 api.github.com；结果带 star、许可证与 README 片段，安装与否由用户决定。
// 纯函数 + 注入 fetch，便于云端 / 本地 / 测试共用。

const GITHUB_HOSTS = ['api.github.com']
const MAX_QUERY = 120
const DEFAULT_TIMEOUT = 12000
const CACHE_TTL = 10 * 60 * 1000
const CACHE_MAX = 40
const cache = new Map()

export class SkillDiscoveryError extends Error {
  constructor(message, code = 'SKILL_DISCOVERY_FAILED', status = 502) {
    super(message)
    this.code = code
    this.status = status
  }
}

function clean(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function allowedHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
  return GITHUB_HOSTS.some((allowed) => host === allowed)
}

function assertGithubUrl(input) {
  let url
  try { url = new URL(input) } catch { throw new SkillDiscoveryError('无效的 GitHub 接口地址', 'INVALID_URL', 400) }
  if (url.protocol !== 'https:' || !allowedHost(url.hostname) || (url.port && url.port !== '443')) {
    throw new SkillDiscoveryError('只允许访问 api.github.com', 'HOST_NOT_ALLOWED', 400)
  }
  return url
}

async function fetchGithubText(input, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const url = assertGithubUrl(input)
  const response = await fetchImpl(url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(Math.max(2000, Number(options.timeoutMs) || DEFAULT_TIMEOUT)),
    headers: {
      'User-Agent': 'COISLE-skill-discovery/1.0',
      Accept: options.accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  })
  const text = await response.text().catch(() => '')
  if (!response.ok) {
    const rateLimited = response.status === 403 || response.status === 429
    throw new SkillDiscoveryError(
      rateLimited
        ? 'GitHub 搜索被限流了，请稍后再试（匿名接口每小时只有少量搜索额度）。'
        : `GitHub 返回 HTTP ${response.status}`,
      rateLimited ? 'GITHUB_RATE_LIMITED' : 'GITHUB_UPSTREAM',
      rateLimited ? 429 : 502,
    )
  }
  return text
}

export function clearSkillDiscoveryCache() {
  cache.clear()
}

function cacheGet(key) {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > CACHE_TTL) { cache.delete(key); return null }
  return hit.value
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) cache.delete(oldest[0])
  }
  cache.set(key, { at: Date.now(), value })
}

function readmeSnippet(text, max = 1400) {
  const stripped = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return stripped.slice(0, max)
}

function toCandidate(item, readme) {
  const fullName = clean(item?.full_name, 200)
  const url = clean(item?.html_url, 300) || (fullName ? `https://github.com/${fullName}` : '')
  const description = clean(item?.description, 300)
  const license = clean(item?.license?.spdx_id && item.license.spdx_id !== 'NOASSERTION' ? item.license.spdx_id : item?.license?.name, 80)
  const topics = (Array.isArray(item?.topics) ? item.topics : []).map((topic) => clean(topic, 40)).filter(Boolean).slice(0, 8)
  const instructions = [
    `来源仓库：${url}`,
    license ? `许可证：${license}` : '',
    description ? `仓库描述：${description}` : '',
    readme ? `README 摘要：\n${readme}` : 'README 没有可读片段；安装前请先打开仓库确认用法与许可证。',
    '安装后请先阅读仓库文档，再决定是否在对话中启用；不要执行仓库里的未知脚本。',
  ].filter(Boolean).join('\n\n').slice(0, 8000)
  return {
    id: fullName || url,
    name: clean(item?.name || fullName.split('/').pop(), 60) || '未命名仓库',
    fullName,
    description,
    stars: Number(item?.stargazers_count) || 0,
    url,
    license,
    topics,
    updatedAt: clean(item?.updated_at, 40),
    readme: readmeSnippet(readme),
    install: {
      name: clean(item?.name || fullName.split('/').pop(), 60) || 'GitHub 技能',
      description,
      instructions,
      enabled: true,
      source: 'github',
      repo: fullName,
      url,
      license,
      kind: 'github-skill',
    },
  }
}

/**
 * 搜索 GitHub 仓库并返回最多 limit 个可安装技能候选。
 * 返回 { ok, query, candidates, note }；上游失败抛 SkillDiscoveryError。
 */
export async function discoverSkills(query, options = {}) {
  const q = clean(query, MAX_QUERY) || 'study assistant skill'
  const limit = Math.max(1, Math.min(5, Number(options.limit) || 3))
  const key = `${q.toLowerCase()}|${limit}`
  const cached = cacheGet(key)
  if (cached) return { ...cached, cached: true }
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const timeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT
  const searchUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(`${q} in:name,description,readme`)}&sort=stars&order=desc&per_page=${Math.max(5, limit * 2)}`
  const text = await fetchGithubText(searchUrl, { fetchImpl, timeoutMs })
  let payload
  try { payload = JSON.parse(text) } catch { throw new SkillDiscoveryError('GitHub 返回了无法解析的数据', 'BAD_JSON') }
  const items = (Array.isArray(payload?.items) ? payload.items : []).slice(0, limit)
  const candidates = []
  for (const item of items) {
    let readme = ''
    const fullName = clean(item?.full_name, 200)
    if (fullName) {
      try {
        readme = await fetchGithubText(`https://api.github.com/repos/${fullName.split('/').map(encodeURIComponent).join('/')}/readme`, {
          fetchImpl,
          timeoutMs,
          accept: 'application/vnd.github.raw',
        })
      } catch { /* README 读不到不影响候选 */ }
    }
    const candidate = toCandidate(item, readme)
    if (candidate.fullName) candidates.push(candidate)
  }
  const result = {
    ok: true,
    query: q,
    candidates,
    note: candidates.length
      ? '这些是公开仓库，不代表已审计或有质量保证；安装前先看 README、许可证与近期更新。'
      : '没有找到匹配的公开仓库，可以换一个更具体的关键词。',
  }
  cacheSet(key, result)
  return result
}