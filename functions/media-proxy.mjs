// 站内媒体代理：网易云音乐搜索 / 歌曲解析 / 音频转发，以及多源媒体的官方嵌入信息。
// 设计原则：
// 1) 不在浏览器里直连 music.163.com（会被 X-Frame-Options / 反盗链拦截）；
// 2) 服务端带正确的 Referer / UA / Cookie 访问官方接口，只转发音频字节，不伪造登录态；
// 3) 上游风控（url=null、code=404）时明确返回 NETEASE_RESTRICTED，前端显示真实原因，
//    并给出官方 outchain 播放器与外链，绝不假装播放成功；
// 4) 只允许固定的网易云主机与 CDN 后缀，避免成为任意 URL 代理（SSRF）。

const MAX_AUDIO_BYTES = 24 * 1024 * 1024
const SEARCH_CACHE_MS = 5 * 60 * 1000
const RESOLVE_CACHE_MS = 3 * 60 * 1000

const NETEASE_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  referer: 'https://music.163.com/',
  origin: 'https://music.163.com',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9',
  cookie: 'os=pc; appver=2.9.7; channel=netease',
}

const AUDIO_HOSTS = ['music.163.com', 'music.126.net', 'm701.music.126.net', 'm801.music.126.net', 'm10.music.126.net']

const searchCache = new Map()
const resolveCache = new Map()

function now() { return Date.now() }

function cacheGet(map, key) {
  const hit = map.get(key)
  if (!hit) return null
  if (hit.expiresAt <= now()) { map.delete(key); return null }
  return hit.value
}

function cacheSet(map, key, value, ttl) {
  if (map.size > 120) {
    const first = map.keys().next().value
    if (first) map.delete(first)
  }
  map.set(key, { value, expiresAt: now() + ttl })
}

function clip(value, max) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function hostAllowed(hostname) {
  const host = String(hostname || '').toLowerCase()
  if (!host) return false
  return AUDIO_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed.replace(/^m\d+\./, '')}`) || host === allowed)
}

function assertMediaUrl(input) {
  let url
  try { url = new URL(String(input || '')) } catch { throw Object.assign(new Error('无效的音频地址'), { code: 'INVALID_URL' }) }
  if (!/^https?:$/.test(url.protocol)) throw Object.assign(new Error('音频只允许 HTTP(S) 地址'), { code: 'INVALID_SCHEME' })
  if (!hostAllowed(url.hostname)) throw Object.assign(new Error('音频地址不在网易云允许的 CDN 范围内'), { code: 'HOST_NOT_ALLOWED' })
  return url
}

function songPageUrl(id) { return `https://music.163.com/song?id=${encodeURIComponent(id)}` }

function outchainUrl(id) {
  return `https://music.163.com/outchain/player?type=2&id=${encodeURIComponent(id)}&auto=0&height=66`
}

function normalizeSong(song, detail) {
  const id = String(song?.id || detail?.id || '')
  const album = detail?.album || song?.album || {}
  const artists = (detail?.artists || song?.artists || []).map((item) => clip(item?.name, 60)).filter(Boolean)
  return {
    id,
    source: 'netease',
    title: clip(detail?.name || song?.name || '', 160),
    artists: artists.length ? artists : ['未知艺人'],
    artist: artists.join(' / ') || '未知艺人',
    album: clip(album?.name || '', 160),
    cover: clip(detail?.album?.picUrl || album?.picUrl || song?.artists?.[0]?.img1v1Url || '', 500),
    durationMs: Number(detail?.duration || song?.duration || 0) || 0,
    fee: Number(song?.fee ?? detail?.fee ?? 0) || 0,
    pageUrl: songPageUrl(id),
    outchainUrl: outchainUrl(id),
  }
}

async function fetchJson(url, { timeoutMs = 10000 } = {}) {
  const response = await fetch(url, {
    headers: NETEASE_HEADERS,
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()
  if (!response.ok) {
    throw Object.assign(new Error(`网易云接口返回 HTTP ${response.status}`), { code: 'NETEASE_HTTP', status: response.status })
  }
  try { return JSON.parse(text) } catch {
    throw Object.assign(new Error('网易云接口返回了无法解析的数据（可能触发了风控）'), { code: 'NETEASE_BAD_JSON' })
  }
}

/**
 * 搜索歌曲。返回统一的多源结构，前端可直接渲染。
 * 上游风控或接口变更时返回 ok:false + 明确原因，而不是空结果冒充成功。
 */
export async function searchNetease(query, { limit = 10, fetchImpl = fetch } = {}) {
  const q = clip(query, 120)
  if (!q) return { ok: false, source: 'netease', query: '', songs: [], error: '检索词为空', code: 'NO_QUERY' }
  const capped = Math.max(1, Math.min(20, Number(limit) || 10))
  const key = `${q.toLowerCase()}::${capped}`
  const cached = cacheGet(searchCache, key)
  if (cached) return { ...cached, cached: true }

  const endpoint = `https://music.163.com/api/search/get?type=1&s=${encodeURIComponent(q)}&limit=${capped}&offset=0&total=true`
  const data = await fetchJson(endpoint)
  const songs = Array.isArray(data?.result?.songs) ? data.result.songs : []
  if (!songs.length) {
    const result = {
      ok: true,
      source: 'netease',
      query: q,
      engine: 'netease-search',
      songs: [],
      at: new Date().toISOString(),
      note: '网易云没有返回歌曲（可能是版权下架或检索词太窄）。',
    }
    cacheSet(searchCache, key, result, SEARCH_CACHE_MS)
    return result
  }

  // 搜索结果里没有封面；批量取一次详情补全（最多 20 首，一次请求）。
  let details = []
  try {
    const ids = songs.slice(0, capped).map((song) => song.id).filter(Boolean)
    const detail = await fetchJson(`https://music.163.com/api/song/detail?ids=${encodeURIComponent(`[${ids.join(',')}]`)}`)
    details = Array.isArray(detail?.songs) ? detail.songs : []
  } catch { details = [] }
  const detailById = new Map(details.map((item) => [String(item.id), item]))

  const result = {
    ok: true,
    source: 'netease',
    query: q,
    engine: 'netease-search',
    songs: songs.slice(0, capped).map((song) => normalizeSong(song, detailById.get(String(song.id)))),
    at: new Date().toISOString(),
    note: '播放成功与否由 /api/media/netease/stream 现场判断；网易云对未登录请求仍可能返回 url=null。',
  }
  cacheSet(searchCache, key, result, SEARCH_CACHE_MS)
  return result
}

async function resolveViaApi(id) {
  const endpoint = `https://music.163.com/api/song/enhance/player/url?ids=${encodeURIComponent(`[${id}]`)}&br=320000`
  const data = await fetchJson(endpoint)
  const item = Array.isArray(data?.data) ? data.data[0] : null
  if (!item) return { url: '', reason: '网易云没有返回歌曲信息', code: item?.code ?? null }
  if (item.url) return { url: String(item.url), code: item.code ?? 200, fee: item.fee }
  return {
    url: '',
    reason: item.code === 404 ? '网易云返回 404：未登录请求无法取得音频地址（版权/VIP 限制）' : `网易云没有给出音频地址（code=${item.code ?? 'unknown'}）`,
    code: item.code ?? null,
    fee: item.fee ?? null,
    cannotListenReason: item.freeTrialPrivilege?.cannotListenReason ?? null,
  }
}

async function resolveViaOuter(id) {
  let url = `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`
  for (let hop = 0; hop < 3; hop += 1) {
    const response = await fetch(url, {
      headers: { ...NETEASE_HEADERS, accept: 'audio/*,*/*;q=0.8' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') || ''
      if (!location) return { url: '', reason: '网易云 outer 链接重定向缺少目标地址' }
      const next = new URL(location, url)
      if (/\/404(?:$|\?)/.test(next.pathname)) return { url: '', reason: '网易云 outer 链接重定向到 404（该曲目禁止站外播放）' }
      url = next.toString()
      continue
    }
    const type = String(response.headers.get('content-type') || '')
    if (response.ok && /audio|octet-stream|mpeg/i.test(type)) return { url, contentType: type }
    return { url: '', reason: `网易云 outer 链接没有返回音频（HTTP ${response.status}${type ? `, ${type}` : ''}）` }
  }
  return { url: '', reason: '网易云 outer 链接重定向次数过多' }
}

/**
 * 解析一首网易云歌曲的真实音频地址。
 * 返回 { ok, url, song, outchainUrl, pageUrl, code, message, attempts }。
 * 失败时 code=NETEASE_RESTRICTED，前端必须显示原因 + 官方 outchain 兜底。
 */
export async function resolveNetease(id, { fetchImpl = fetch } = {}) {
  const songId = String(id || '').replace(/[^\d]/g, '').slice(0, 24)
  if (!songId) return { ok: false, code: 'INVALID_ID', message: '歌曲 id 无效', attempts: [] }
  const cached = cacheGet(resolveCache, songId)
  if (cached) return { ...cached, cached: true }

  let song = null
  try {
    const detail = await fetchJson(`https://music.163.com/api/song/detail?ids=${encodeURIComponent(`[${songId}]`)}`)
    song = Array.isArray(detail?.songs) && detail.songs[0] ? normalizeSong(detail.songs[0], detail.songs[0]) : null
  } catch { song = null }

  const attempts = []
  let url = ''
  let contentType = ''
  try {
    const viaApi = await resolveViaApi(songId)
    if (viaApi.url) { url = viaApi.url; contentType = '' } else attempts.push(`api：${viaApi.reason}`)
  } catch (error) {
    attempts.push(`api：${clip(error?.message || error, 140)}`)
  }
  if (!url) {
    try {
      const viaOuter = await resolveViaOuter(songId)
      if (viaOuter.url) { url = viaOuter.url; contentType = viaOuter.contentType || '' } else attempts.push(`outer：${viaOuter.reason}`)
    } catch (error) {
      attempts.push(`outer：${clip(error?.message || error, 140)}`)
    }
  }

  const base = {
    source: 'netease',
    id: songId,
    song,
    pageUrl: song?.pageUrl || songPageUrl(songId),
    outchainUrl: song?.outchainUrl || outchainUrl(songId),
    attempts,
    at: new Date().toISOString(),
  }
  const result = url
    ? { ok: true, ...base, url, contentType, message: '' }
    : {
      ok: false,
      ...base,
      url: '',
      code: 'NETEASE_RESTRICTED',
      message: '网易云对未登录/第三方请求启用了版权风控，服务端拿不到音频地址。可以在岛内使用官方 outchain 播放器，或到网易云客户端/网页版收听。',
    }
  cacheSet(resolveCache, songId, result, RESOLVE_CACHE_MS)
  return result
}

/**
 * 拉取网易云音频字节并返回可转发的响应信息（供云端 Response 与本地 http 共用）。
 * 支持 Range，便于拖动进度条。
 */
export async function fetchNeteaseAudio(id, { range = '' } = {}) {
  const resolved = await resolveNetease(id)
  if (!resolved.ok) return { ok: false, code: resolved.code || 'NETEASE_RESTRICTED', message: resolved.message, resolve: resolved }
  let url
  try { url = assertMediaUrl(resolved.url) } catch (error) {
    return { ok: false, code: error?.code || 'HOST_NOT_ALLOWED', message: String(error?.message || '音频地址被拒绝'), resolve: resolved }
  }
  const headers = { ...NETEASE_HEADERS, accept: 'audio/*,*/*;q=0.8' }
  if (range) headers.range = range
  const response = await fetch(url.toString(), {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok && response.status !== 206) {
    return { ok: false, code: 'AUDIO_FETCH_FAILED', message: `音频 CDN 返回 HTTP ${response.status}`, resolve: resolved }
  }
  const length = Number(response.headers.get('content-length') || 0)
  if (length > MAX_AUDIO_BYTES) {
    try { await response.body?.cancel() } catch { /* ignore */ }
    return { ok: false, code: 'AUDIO_TOO_LARGE', message: '音频超过站内转发大小限制（24MB）', resolve: resolved }
  }
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength > MAX_AUDIO_BYTES) {
    return { ok: false, code: 'AUDIO_TOO_LARGE', message: '音频超过站内转发大小限制（24MB）', resolve: resolved }
  }
  return {
    ok: true,
    status: response.status === 206 ? 206 : 200,
    body: buffer,
    contentType: response.headers.get('content-type') || resolved.contentType || 'audio/mpeg',
    contentRange: response.headers.get('content-range') || '',
    acceptRanges: response.headers.get('accept-ranges') || 'bytes',
    resolve: resolved,
  }
}

// ---------------------------------------------------------------------------
// 多源：Spotify / QQ 音乐 / 酷狗 / 网易云的官方嵌入信息。
// 只做 URL 解析与官方 outchain 地址拼装；能不能嵌由前端 iframe 实测，失败时显示外链。
// ---------------------------------------------------------------------------

export function parseMediaLink(input) {
  const raw = clip(input, 900)
  if (!raw) return null
  let url
  try { url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`) } catch { return null }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const spotify = /(?:^|\.)spotify\.com$/.test(host) ? url : null
  if (spotify) {
    const type = spotify.pathname.split('/').filter(Boolean)[0] || ''
    const id = spotify.pathname.split('/').filter(Boolean)[1] || ''
    if (!['track', 'album', 'playlist', 'artist', 'episode', 'show'].includes(type) || !id) return null
    return {
      source: 'spotify',
      type,
      id,
      title: type === 'track' ? 'Spotify 单曲' : `Spotify ${type}`,
      embedUrl: `https://open.spotify.com/embed/${type}/${encodeURIComponent(id)}`,
      externalUrl: `https://open.spotify.com/${type}/${encodeURIComponent(id)}`,
      note: 'Spotify 官方 embed 播放器（未登录时只播放 30 秒试听）。',
    }
  }
  if (/(?:^|\.)y\.qq\.com$|(?:^|\.)qq\.com$/.test(host) && /(?:songDetail|songid=|songmid=|\/song\/)/i.test(url.pathname + url.search)) {
    const songid = (url.searchParams.get('songid') || url.pathname.match(/songid[=/](\d{3,})/i)?.[1] || '').replace(/[^\d]/g, '')
    const songmid = (url.searchParams.get('songmid') || url.pathname.match(/songDetail\/([A-Za-z0-9]{6,})/)?.[1] || '')
    const embedUrl = songid
      ? `https://i.y.qq.com/n2/m/outchain/player/index.html?songid=${songid}&songtype=0`
      : ''
    return {
      source: 'qq',
      songid,
      songmid,
      title: 'QQ 音乐',
      embedUrl,
      externalUrl: songmid ? `https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(songmid)}` : raw,
      note: embedUrl
        ? 'QQ 音乐官方 outchain 播放器（需要数字 songid）。'
        : '这条 QQ 音乐链接只有 songmid，官方 outchain 需要数字 songid；已提供官方页面外链，请在那里播放。',
    }
  }
  if (/(?:^|\.)kugou\.com$/.test(host)) {
    return {
      source: 'kugou',
      title: '酷狗音乐',
      embedUrl: '',
      externalUrl: raw,
      note: '酷狗官方页面设置了 X-Frame-Options/CSP，不能内嵌；请用官方页面外链播放。',
    }
  }
  if (/(?:^|\.)music\.163\.com$/.test(host)) {
    const id = (url.searchParams.get('id') || url.pathname.match(/song\/(\d+)/)?.[1] || '').replace(/[^\d]/g, '')
    if (!id) return null
    return {
      source: 'netease',
      id,
      type: 'song',
      title: '网易云音乐',
      embedUrl: outchainUrl(id),
      externalUrl: songPageUrl(id),
      note: '网易云官方 outchain 播放器（可内嵌）。',
    }
  }
  return null
}

export { outchainUrl as neteaseOutchainUrl, songPageUrl as neteaseSongPageUrl }