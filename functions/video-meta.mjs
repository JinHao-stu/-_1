/**
 * 视频分集元数据：只读取公开的标题 / 分集，不下载视频、不登录。
 * 只允许 B 站与 YouTube 的公开页面；重定向逐跳校验，避免把服务端当成任意代理。
 */

const ALLOWED_HOSTS = new Set([
  'bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'api.bilibili.com', 'b23.tv',
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
])

const MAX_BODY_BYTES = 1024 * 1024
const TIMEOUT_MS = 9000

class VideoMetaError extends Error {
  constructor(message, code = 'VIDEO_META_FAILED', status = 422) {
    super(message)
    this.code = code
    this.status = status
  }
}

function hostAllowed(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '')
  return [...ALLOWED_HOSTS].some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

function parseUrl(raw) {
  let url
  try { url = new URL(String(raw || '').trim()) } catch { throw new VideoMetaError('链接格式不对', 'INVALID_URL', 400) }
  if (url.protocol !== 'https:') throw new VideoMetaError('只支持 https 链接', 'INVALID_SCHEME', 400)
  if (url.username || url.password) throw new VideoMetaError('链接里不能带账号密码', 'CREDENTIALS_IN_URL', 400)
  if (url.port && url.port !== '443') throw new VideoMetaError('链接端口不受支持', 'INVALID_PORT', 400)
  if (!hostAllowed(url.hostname)) throw new VideoMetaError('只支持 B 站和 YouTube 的公开视频链接', 'HOST_NOT_ALLOWED', 400)
  return url
}

async function safeFetch(url, options = {}, depth = 0) {
  const target = parseUrl(url)
  const response = await fetch(target, {
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36',
      Referer: target.hostname.endsWith('bilibili.com') || target.hostname === 'b23.tv' ? 'https://www.bilibili.com/' : 'https://www.youtube.com/',
      Accept: 'application/json,text/html;q=0.9,*/*;q=0.8',
      ...options.headers,
    },
  })
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get('location')
    try { await response.body?.cancel() } catch { /* ignore */ }
    if (!location) throw new VideoMetaError('视频链接重定向失败', 'REDIRECT_FAILED')
    if (depth >= 4) throw new VideoMetaError('视频链接重定向次数过多', 'TOO_MANY_REDIRECTS')
    const next = new URL(location, target)
    return safeFetch(next.toString(), options, depth + 1)
  }
  return response
}

let bilibiliCookie = { value: '', at: 0 }

/** B 站 API 对无 cookie 的请求会返回 412；先访问一次首页拿到 buvid3 等公开 cookie。 */
async function getBilibiliCookie() {
  if (Date.now() - bilibiliCookie.at < 10 * 60_000) return bilibiliCookie.value
  try {
    const response = await safeFetch('https://www.bilibili.com/', { headers: { Accept: 'text/html' } })
    const values = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)
    const pairs = values
      .flatMap((value) => String(value).split(/,(?=[^;,\s]+?=)/))
      .map((value) => value.split(';')[0].trim())
      .filter((value) => value && !/^(path|domain|expires|max-age|samesite|secure|httponly)=/i.test(value))
    bilibiliCookie = { value: pairs.join('; '), at: Date.now() }
  } catch {
    bilibiliCookie = { value: '', at: Date.now() }
  }
  return bilibiliCookie.value
}

async function bilibiliApi(url) {
  const cookie = await getBilibiliCookie()
  return safeFetch(url, { headers: cookie ? { Cookie: cookie } : {} })
}

function bilibiliId(url) {
  const bv = url.pathname.match(/BV[0-9A-Za-z]{10}/)?.[0]
  if (bv) return { kind: 'video', id: bv }
  const ep = url.pathname.match(/\/ep(\d+)/)?.[1]
  if (ep) return { kind: 'bangumi', id: ep }
  const ss = url.pathname.match(/\/ss(\d+)/)?.[1]
  if (ss) return { kind: 'season', id: ss }
  const av = url.pathname.match(/\/av(\d+)/i)?.[1] || url.searchParams.get('avid')
  if (av) return { kind: 'av', id: av }
  return null
}

async function readJson(response, label) {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > MAX_BODY_BYTES) throw new VideoMetaError(`${label}返回内容过大`, 'BODY_TOO_LARGE')
  const text = await response.text()
  if (text.length > MAX_BODY_BYTES) throw new VideoMetaError(`${label}返回内容过大`, 'BODY_TOO_LARGE')
  try { return JSON.parse(text) } catch { return null }
}

async function bilibiliMeta(url, depth = 0) {
  const target = parseUrl(url)
  if (target.hostname === 'b23.tv') {
    if (depth >= 2) throw new VideoMetaError('短链接重定向次数过多', 'TOO_MANY_REDIRECTS')
    const response = await safeFetch(url, { headers: { Accept: 'text/html' } })
    if (!response.ok) throw new VideoMetaError('短链接打不开', 'BILIBILI_SHORT_FAILED')
    return bilibiliMeta(response.url || url, depth + 1)
  }
  const ref = bilibiliId(target)
  if (!ref) throw new VideoMetaError('这个 B 站链接里没有识别到视频或番剧', 'BILIBILI_ID_NOT_FOUND')

  if (ref.kind === 'bangumi' || ref.kind === 'season') {
    const query = ref.kind === 'bangumi' ? `ep_id=${ref.id}` : `season_id=${ref.id}`
    const response = await bilibiliApi(`https://api.bilibili.com/pgc/view/web/season?${query}`)
    const data = await readJson(response, '视频站')
    if (!data || data.code !== 0 || !data.result) throw new VideoMetaError('B 站没有返回这部番剧的信息（可能需要登录或已下架）', 'BILIBILI_EMPTY')
    const episodes = (data.result.episodes || []).map((episode) => ({
      title: [episode.title, episode.long_title].filter(Boolean).join(' · ') || `第 ${episode.ep_id} 集`,
      page: Number(episode.ep_id) || 0,
    }))
    return {
      ok: true,
      site: 'bilibili',
      kind: 'bangumi',
      title: String(data.result.season_title || data.result.title || '').slice(0, 200),
      episodes,
      note: episodes.length ? '' : '没有公开分集，可以手动补目录。',
    }
  }

  const query = ref.kind === 'video' ? `bvid=${ref.id}` : `aid=${ref.id}`
  const response = await bilibiliApi(`https://api.bilibili.com/x/web-interface/view?${query}`)
  const data = await readJson(response, '视频站')
  if (!data || data.code !== 0 || !data.data) throw new VideoMetaError('B 站没有返回这个视频的信息（可能已删除或需要登录）', 'BILIBILI_EMPTY')
  const pages = Array.isArray(data.data.pages) ? data.data.pages : []
  const episodes = pages.length > 1
    ? pages.map((page) => ({ title: String(page.part || `P${page.page}`).slice(0, 160), page: Number(page.page) || 0 }))
    : []
  return {
    ok: true,
    site: 'bilibili',
    kind: 'video',
    title: String(data.data.title || '').slice(0, 200),
    episodes,
    note: episodes.length ? '' : '这是单 P 视频，没有分集；可以直接建格。',
  }
}

async function youtubeMeta(url) {
  const target = parseUrl(url)
  const response = await safeFetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(target.toString())}&format=json`, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new VideoMetaError('YouTube 没有返回这个视频的信息（可能是私享或已删除）', 'YOUTUBE_EMPTY')
  const data = await readJson(response, '视频站')
  if (!data?.title) throw new VideoMetaError('YouTube 没有返回标题', 'YOUTUBE_EMPTY')
  const playlist = target.searchParams.get('list')
  return {
    ok: true,
    site: 'youtube',
    kind: playlist ? 'playlist' : 'video',
    title: String(data.title).slice(0, 200),
    author: String(data.author_name || '').slice(0, 120),
    episodes: [],
    note: playlist ? 'YouTube 分集暂时读不到；可以先建格，再手动补目录。' : '单条 YouTube 视频没有分集。',
  }
}

export async function videoMeta(rawUrl) {
  const url = parseUrl(rawUrl)
  if (url.hostname.endsWith('bilibili.com') || url.hostname === 'b23.tv') return bilibiliMeta(url.toString())
  return youtubeMeta(url.toString())
}

export { VideoMetaError }
const MEDIA_HOSTS = ['bilivideo.com', 'bilivideo.cn', 'akamaized.net', 'szbdyd.com', 'mcdn.bilivideo.cn']

export function isAllowedMediaUrl(raw) {
  try {
    const url = new URL(String(raw || ''))
    if (url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    return MEDIA_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
  } catch {
    return false
  }
}

/** 取 B 站可直连的 MP4（durl）；只有 DASH 时明确报错，让前端回退到站内浏览器。 */
export async function resolveBilibiliPlayUrl(bvid, cid = '') {
  const id = String(bvid || '').trim()
  if (!/^BV[0-9A-Za-z]{10}$/.test(id)) throw new VideoMetaError('B 站视频 id 不合法', 'BILIBILI_ID_NOT_FOUND', 400)
  let cidValue = String(cid || '').trim()
  if (!/^\d+$/.test(cidValue)) {
    const viewResponse = await bilibiliApi(`https://api.bilibili.com/x/web-interface/view?bvid=${id}`)
    const view = await readJson(viewResponse, 'B 站')
    if (!view || view.code !== 0 || !view.data?.pages?.length) {
      throw new VideoMetaError('B 站没有返回视频分 P（可能已删除或需要登录）', 'BILIBILI_EMPTY')
    }
    cidValue = String(view.data.pages[0].cid || '')
  }
  if (!cidValue) throw new VideoMetaError('没有拿到视频 cid', 'BILIBILI_EMPTY')
  const response = await bilibiliApi(`https://api.bilibili.com/x/player/playurl?bvid=${id}&cid=${cidValue}&qn=32&fnval=0&platform=html5&high_quality=1`)
  const data = await readJson(response, 'B 站播放地址')
  if (!data || data.code !== 0) throw new VideoMetaError('B 站没有返回播放地址（可能需要登录）', 'BILIBILI_PLAYURL_FAILED')
  const direct = String(data.data?.durl?.[0]?.url || '')
  if (!direct) throw new VideoMetaError('这个视频只有 DASH 流，无法直接内嵌；请在站内浏览器打开', 'BILIBILI_DASH_ONLY', 424)
  if (!isAllowedMediaUrl(direct)) throw new VideoMetaError('B 站返回了不受信任的媒体地址', 'UNTRUSTED_MEDIA_HOST', 502)
  return {
    url: direct,
    cid: cidValue,
    quality: Number(data.data?.quality) || 0,
    format: String(data.data?.format || 'mp4').slice(0, 20),
    acceptFormat: String(data.data?.accept_format || '').slice(0, 120),
  }
}
