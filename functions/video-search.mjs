// ============================================================
// 视频检索 · 让「这段看比读好」真的能落地
// ------------------------------------------------------------
// 实测（2026-12-02）：/x/web-interface/search/all/v2 在未带 cookie、未做 wbi 签名时
// 仍返回真实结果；但同一接口在高频调用时会返回只有 v_voucher 的风控空壳。
// 所以这里的规则很硬：
//   1. 只返回真实存在的 bvid，格式不合就丢弃；
//   2. 命中风控或空结果时，明确返回「没查到」并给出可打开的搜索页，
//      绝不允许模型编造视频 id —— 那会造出一个点了就死的播放器；
//   3. 结果带缓存与超时，避免把上游打爆。
// ============================================================

const BVID = /^BV[0-9A-Za-z]{5,15}$/
const LIMITS = { query: 200, results: 20, title: 200, author: 80, cacheMs: 10 * 60 * 1000 }
const SEARCH_ENDPOINT = 'https://api.bilibili.com/x/web-interface/search/all/v2'

const text = (value, max) => String(value ?? '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const clampInt = (value, fallback, min, max) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback
}

const cache = new Map()

function cacheGet(key) {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > LIMITS.cacheMs) {
    cache.delete(key)
    return null
  }
  return hit.value
}

function cacheSet(key, value) {
  if (cache.size > 64) cache.clear()
  cache.set(key, { at: Date.now(), value })
}

export function videoSearchPageUrl(query) {
  return `https://search.bilibili.com/all?keyword=${encodeURIComponent(text(query, LIMITS.query))}`
}

/** 只接受形状正确的 bvid/aid，避免把风控占位或编造值当结果。 */
function normalizeItem(raw) {
  const bvid = text(raw?.bvid, 24)
  if (!BVID.test(bvid)) return null
  const duration = text(raw?.duration, 20).replace(/<[^>]*>/g, '')
  const pubdate = Number(raw?.pubdate)
  return {
    bvid,
    aid: Number.isFinite(Number(raw?.aid)) ? String(raw.aid) : '',
    title: text(raw?.title, LIMITS.title),
    author: text(raw?.author || raw?.up_uname, LIMITS.author),
    duration: /^\d[\d:]*$/.test(duration) ? duration : '',
    cover: /^https?:\/\/[^\s"'<>]+$/i.test(String(raw?.pic || '').trim()) ? String(raw.pic).trim().slice(0, 400) : '',
    publishedAt: Number.isFinite(pubdate) && pubdate > 0 ? new Date(pubdate * 1000).toISOString().slice(0, 10) : '',
    reason: text(raw?.reason, 60),
  }
}

/**
 * 搜索 B 站视频。返回 { ok, query, results, degraded, reason }。
 * 任何异常/风控都走 degraded 分支：宁可说「没查到」，也不给假链接。
 */
export async function searchVideos(query, { limit = 6, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const clean = text(query, LIMITS.query)
  if (clean.length < 2) return { ok: false, query: clean, results: [], degraded: true, reason: '检索词太短' }
  const capped = clampInt(limit, 6, 1, LIMITS.results)
  const key = `${clean}::${capped}`
  const cached = cacheGet(key)
  if (cached) return { ...cached, cached: true }

  const url = `${SEARCH_ENDPOINT}?keyword=${encodeURIComponent(clean)}&page=1`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), clampInt(timeoutMs, 8000, 1000, 20000))
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'user-agent': 'Mozilla/5.0',
        referer: 'https://www.bilibili.com/',
        accept: 'application/json',
      },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const payload = await response.json()
    if (Number(payload?.code) !== 0) throw new Error(`code ${payload?.code}`)
    const groups = Array.isArray(payload?.data?.result) ? payload.data.result : []
    const videoGroup = groups.find((group) => group?.result_type === 'video')
    const items = (Array.isArray(videoGroup?.data) ? videoGroup.data : [])
      .map(normalizeItem)
      .filter(Boolean)
      .slice(0, capped)
    const value = items.length
      ? { ok: true, query: clean, results: items, degraded: false, reason: '' }
      : { ok: false, query: clean, results: [], degraded: true, reason: '上游返回空结果（可能是风控），只给搜索页链接' }
    cacheSet(key, value)
    return value
  } catch (error) {
    const value = {
      ok: false,
      query: clean,
      results: [],
      degraded: true,
      reason: `视频检索失败：${text(error?.message || error, 120)}`,
    }
    return value
  } finally {
    clearTimeout(timer)
  }
}

export const VIDEO_SEARCH_RULES = [
  '## 视频检索 search_video',
  '- 需要「看一遍比读一遍快」的内容时调用 search_video；只有拿到真实 bvid 才输出 video 块。',
  '- 检索失败或空结果时：如实说明「没查到」，可以给出可打开的搜索页链接，但**禁止编造视频 id 或标题**。',
  '- 一条回答里最多两个视频块；视频必须服务于当前卡点，不要当装饰。',
].join('\n')
