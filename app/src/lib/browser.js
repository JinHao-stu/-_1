// 内置浏览器：链接分类、嵌入地址、阅读模式、时间轴检查点与正文高亮。
// 只做纯函数与浏览器本地存储，不发任何第三方请求（正文一律走 /api/reader）。
import { readScoped, writeScoped } from './owner-scope.js'

export const MAX_TABS = 6
export const MAX_FAVORITES = 40

const FAVORITES_KEY = 'coisle.browser.favorites.v1'
const BLOCKED_KEY = 'coisle.browser.blockedHosts.v1'

// iframe 统一沙箱：脚本 / 同源 / 展示 / 弹窗。不做代理绕过，不伪造 UA。
export const IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-presentation allow-popups'
export const VIDEO_ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media'

// 已知会发 X-Frame-Options / CSP frame-ancestors 拒绝内嵌的站点。
// 只用于「先直接进阅读模式」的体验优化；未知站点仍会先尝试 iframe，再由加载超时降级。
const BLOCKED_SUFFIXES = [
  'google.com', 'google.com.hk', 'googleusercontent.com', 'youtube.com', 'youtu.be',
  'bilibili.com', 'b23.tv', 'github.com', 'githubusercontent.com',
  'twitter.com', 'x.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'reddit.com',
  'zhihu.com', 'weibo.com', 'weibo.cn', 'douban.com', 'xiaohongshu.com',
  'taobao.com', 'tmall.com', 'jd.com', '163.com', 'qq.com', 'baidu.com', 'bing.com',
  'notion.so', 'figma.com', 'medium.com', 'quora.com', 'pinterest.com',
  'tiktok.com', 'douyin.com', 'stackoverflow.com', 'stackexchange.com',
  'csdn.net', 'jianshu.com', 'sohu.com', 'sina.com.cn', 'arxiv.org',
  'openai.com', 'claude.ai', 'anthropic.com',
]

// 地址栏既能输入网址，也能输入一句话直接搜索。
// 之前的实现把任何输入都拼成 https://，中文会被当成域名，
// 于是"必须输入完整网址"变成了硬性要求。
const SEARCH_ENDPOINTS = {
  bing: 'https://cn.bing.com/search?q=',
  baidu: 'https://www.baidu.com/s?wd=',
  google: 'https://www.google.com/search?q=',
}

// 返回 { url, kind: 'url' | 'search', query }
export function resolveBrowserInput(input, engine = 'bing') {
  const raw = String(input || '').trim()
  if (!raw) return null
  if (looksLikeUrl(raw)) {
    const url = normalizeUrl(raw)
    return url ? { url, kind: 'url', query: '' } : null
  }
  const base = SEARCH_ENDPOINTS[engine] || SEARCH_ENDPOINTS.bing
  return { url: `${base}${encodeURIComponent(raw)}`, kind: 'search', query: raw }
}

export function normalizeUrl(input) {
  let raw = String(input || '').trim()
  if (!raw) return ''
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`
  try {
    const parsed = new URL(raw)
    if (!/^https?:$/.test(parsed.protocol)) return ''
    return parsed.toString()
  } catch {
    return ''
  }
}

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, '') } catch { return String(url || '') }
}

function parseStartSeconds(value) {
  if (value == null || value === '') return 0
  if (/^\d+(\.\d+)?$/.test(String(value))) return Math.max(0, Math.floor(Number(value)))
  const raw = String(value)
  const clock = raw.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/)
  if (clock) {
    const h = Number(clock[1] || 0)
    const m = Number(clock[2] || 0)
    const s = Number(clock[3] || 0)
    return h * 3600 + m * 60 + s
  }
  const unit = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i)
  if (unit && (unit[1] || unit[2] || unit[3])) {
    return Number(unit[1] || 0) * 3600 + Number(unit[2] || 0) * 60 + Number(unit[3] || 0)
  }
  return 0
}

export function secondsLabel(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

function parseBilibili(url) {
  const host = url.hostname.toLowerCase()
  if (host === 'b23.tv' || host === 'www.b23.tv') {
    return { platform: 'bilibili', shortUrl: true, videoId: '', page: 1, start: 0 }
  }
  if (!(host === 'bilibili.com' || host.endsWith('.bilibili.com'))) return null
  const bv = url.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1] || url.searchParams.get('bvid') || ''
  const aid = url.pathname.match(/\/video\/av(\d+)/i)?.[1] || url.searchParams.get('aid') || ''
  if (!bv && !aid) return null
  const page = Math.max(1, Number.parseInt(url.searchParams.get('p') || '1', 10) || 1)
  return {
    platform: 'bilibili',
    bvid: bv || '',
    aid: aid || '',
    videoId: bv || `av${aid}`,
    page,
    start: parseStartSeconds(url.searchParams.get('t') || url.searchParams.get('start')),
  }
}

function parseYoutube(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./i, '')
  let id = ''
  if (host === 'youtu.be') {
    id = url.pathname.split('/').filter(Boolean)[0] || ''
  } else if (['youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v') || ''
    else {
      const match = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{6,})/)
      if (match) id = match[1]
    }
  }
  if (!/^[\w-]{6,20}$/.test(id)) return null
  return {
    platform: 'youtube',
    videoId: id,
    page: 0,
    start: parseStartSeconds(url.searchParams.get('t') || url.searchParams.get('start')),
  }
}

/** 返回 { kind, host, video, shortUrl }；kind: bilibili | youtube | pdf | web | shortlink */
export function classifyUrl(input) {
  let url
  try { url = new URL(String(input || '')) } catch { return { kind: 'web', host: '', video: null } }
  const host = url.hostname.replace(/^www\./i, '')
  const bilibili = parseBilibili(url)
  if (bilibili?.shortUrl) return { kind: 'shortlink', host, video: bilibili, shortUrl: true }
  if (bilibili) return { kind: 'bilibili', host, video: bilibili }
  const youtube = parseYoutube(url)
  if (youtube) return { kind: 'youtube', host, video: youtube }
  if (/\.pdf$/i.test(url.pathname) || /[?&](?:format|type)=pdf(?:&|$)/i.test(url.search)) {
    return { kind: 'pdf', host, video: null }
  }
  return { kind: 'web', host, video: null }
}

export function embedUrlFor(kind, video, url, startSeconds, options = {}) {
  if (kind === 'bilibili' && video) {
    const params = new URLSearchParams()
    const page = Math.max(1, Math.floor(Number(options.page ?? video.page) || 1))
    const aid = Number(options.aid ?? video.aid) || 0
    const cid = Number(options.cid ?? video.cid) || 0
    // 默认走 bvid 播放器；播放器打不开时可以切到 aid/cid 变体。
    if (options.variant === 'aid' && aid && cid) {
      params.set('aid', String(aid))
      params.set('cid', String(cid))
    } else if (video.bvid) {
      params.set('bvid', video.bvid)
    } else if (video.aid) {
      params.set('aid', String(video.aid))
      if (cid) params.set('cid', String(cid))
    } else if (/^BV/i.test(video.videoId || '')) {
      params.set('bvid', video.videoId)
    } else if (/^av\d+$/i.test(video.videoId || '')) {
      params.set('aid', String(video.videoId).slice(2))
    }
    params.set('page', String(page))
    params.set('high_quality', '1')
    params.set('danmaku', '0')
    params.set('autoplay', '0')
    const start = Number(startSeconds ?? video.start ?? 0)
    if (start > 0) params.set('t', String(Math.floor(start)))
    return `https://player.bilibili.com/player.html?${params.toString()}`
  }
  if (kind === 'youtube' && video?.videoId) {
    const params = new URLSearchParams()
    params.set('rel', '0')
    const start = Number(startSeconds ?? video.start ?? 0)
    if (start > 0) params.set('start', String(Math.floor(start)))
    return `https://www.youtube.com/embed/${encodeURIComponent(video.videoId)}?${params.toString()}`
  }
  return url
}

/** B 站视频在系统浏览器里的真实观看地址（带分P）。 */
export function watchUrlFor(kind, video, media, url, page) {
  if (kind !== 'bilibili') return url
  const canonical = String(media?.canonicalUrl || url || '')
  try {
    const parsed = new URL(canonical)
    const p = Math.max(1, Math.floor(Number(page ?? video?.page) || 1))
    if (p > 1) parsed.searchParams.set('p', String(p))
    else parsed.searchParams.delete('p')
    return parsed.toString()
  } catch {
    return canonical || url
  }
}

export function isLikelyBlocked(input) {
  let url
  try { url = new URL(String(input || '')) } catch { return false }
  const info = classifyUrl(input)
  if (info.kind === 'bilibili' || info.kind === 'youtube') return false
  const host = url.hostname.toLowerCase().replace(/^www\./i, '')
  return BLOCKED_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

function readBlockedHosts() {
  try {
    const parsed = JSON.parse(readScoped(BLOCKED_KEY) || '[]')
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []
  } catch { return [] }
}

export function isRememberedBlocked(host) {
  if (!host) return false
  return readBlockedHosts().some((item) => item === host || item.endsWith(`.${host}`) || host.endsWith(`.${item}`))
}

export function rememberBlockedHost(host) {
  if (!host) return
  try {
    const list = readBlockedHosts()
    if (list.includes(host)) return
    writeScoped(BLOCKED_KEY, JSON.stringify([host, ...list].slice(0, 80)))
  } catch { /* storage unavailable */ }
}

export function loadFavorites() {
  try {
    const parsed = JSON.parse(readScoped(FAVORITES_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item) => item && typeof item.url === 'string' && item.url)
      .slice(0, MAX_FAVORITES)
      .map((item) => ({
        url: item.url,
        title: String(item.title || hostOf(item.url)).slice(0, 160),
        host: String(item.host || hostOf(item.url)).slice(0, 120),
        addedAt: Number(item.addedAt) || 0,
      }))
  } catch { return [] }
}

export function saveFavorites(list) {
  try { writeScoped(FAVORITES_KEY, JSON.stringify(Array.isArray(list) ? list.slice(0, MAX_FAVORITES) : [])) } catch { /* ignore */ }
}

export function sameVideoUrl(a, b) {
  if (!a || !b) return false
  if (String(a).trim() === String(b).trim()) return true
  const sa = classifyUrl(a)
  const sb = classifyUrl(b)
  if (sa.kind === 'bilibili' && sb.kind === 'bilibili' && sa.video?.videoId && sb.video?.videoId) {
    return String(sa.video.videoId).toLowerCase() === String(sb.video.videoId).toLowerCase()
  }
  if (sa.kind === 'youtube' && sb.kind === 'youtube' && sa.video?.videoId && sb.video?.videoId) {
    return String(sa.video.videoId).toLowerCase() === String(sb.video.videoId).toLowerCase()
  }
  try {
    const ua = new URL(a)
    const ub = new URL(b)
    const norm = (u) => `${u.hostname.replace(/^www\./i, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase()
    return norm(ua) === norm(ub)
  } catch {
    return false
  }
}

export function matchVideoNote(videos, url, video) {
  for (const note of Array.isArray(videos) ? videos : []) {
    if (note?.sourceUrl && sameVideoUrl(note.sourceUrl, url)) return note
    if (video?.videoId && note?.videoId && String(video.videoId).toLowerCase() === String(note.videoId).toLowerCase()) return note
  }
  return null
}

export function parseTimeLabel(value) {
  const raw = String(value || '').trim()
  if (!raw) return null
  const clock = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  if (clock) {
    if (clock[3] != null) return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
    return Number(clock[1]) * 60 + Number(clock[2])
  }
  if (/^\d+$/.test(raw)) return Number(raw)
  return null
}

/** 从 /api/reader 的 transcriptLines 均匀取样，生成可跳转的时间轴检查点。 */
export function transcriptCheckpoints(media, { max = 10 } = {}) {
  const lines = Array.isArray(media?.transcriptLines)
    ? media.transcriptLines.filter((line) => line && Number.isFinite(Number(line.start)) && String(line.text || '').trim())
    : []
  if (!lines.length) return []
  const lastStart = Number(lines[lines.length - 1].start) || 0
  const duration = Number(media?.durationSeconds) || lastStart + 20
  const slots = Math.max(3, Math.min(max, Math.round(duration / 240) + 3))
  const step = duration / slots
  const out = []
  const seen = new Set()
  for (let index = 0; index < slots; index += 1) {
    const target = Math.round(index * step)
    const line = lines.find((item) => Number(item.start) >= target) || lines[lines.length - 1]
    if (!line) continue
    const seconds = Math.max(0, Math.floor(Number(line.start) || 0))
    if (seen.has(seconds)) continue
    seen.add(seconds)
    const label = String(line.text).replace(/\s+/g, ' ').trim().slice(0, 96)
    if (!label) continue
    out.push({ id: `tr-${seconds}`, seconds, time: secondsLabel(seconds), label, source: 'transcript' })
  }
  return out
}

/** 视频伴学笔记里的章节 / 检查点。无时间戳的条目 seconds 为 null。 */
export function noteTimeline(videoNote) {
  if (!videoNote) return []
  const items = [...(videoNote.chapters || []), ...(videoNote.checkpoints || [])]
  const out = []
  const seen = new Set()
  for (const item of items) {
    const label = String(item?.question || item?.title || item?.text || '').trim()
    if (!label) continue
    const seconds = parseTimeLabel(item?.start || item?.time)
    const key = `${seconds == null ? 'x' : seconds}-${label.slice(0, 16)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: `note-${key}`,
      seconds,
      time: seconds == null ? '' : secondsLabel(seconds),
      label: label.slice(0, 140),
      source: 'note',
    })
  }
  return out
}

export function paragraphsFromText(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((part) => part.replace(/[ \t]+/g, ' ').trim())
    .filter((part) => part.length >= 80)
    .slice(0, 30)
}

/** 模型不可用时，用正文段落兜底生成 3 个检查点。 */
export function localCheckpoints(text) {
  const paragraphs = paragraphsFromText(text)
  if (!paragraphs.length) return []
  const indexes = [...new Set([0, Math.floor(paragraphs.length / 2), paragraphs.length - 1])]
  return indexes.map((index) => ({
    question: '用自己的话复述这一段在讲什么，它和整页主题是什么关系？',
    quote: paragraphs[index].slice(0, 120),
  }))
}

const COMPANION_SYSTEM = [
  '你是 COISLE 的「伴看」学习助教，正在陪用户一起看一个网页或视频。',
  '只依据下面给出的页面标题、简介、正文与用户选区回答；正文没有提到的内容要明确说「页面里没有提到」，不要编造。',
  '用中文 Markdown，先给结论，再展开；一般 150–280 字，讲清楚比讲多重要。',
  '涉及视频时，有字幕才可以引用具体时间点；没有字幕就不要假装看过视频。',
].join('\n')

const CHECKPOINT_SYSTEM = [
  COMPANION_SYSTEM,
  '现在请基于页面正文生成 3 个检查点，帮助用户确认自己真的看懂了。',
  '只输出 JSON 数组，不要解释，不要代码围栏。每项形如 {"question":"一个问题","quote":"正文里连续出现的 20–80 字原文片段"}。',
  'quote 必须逐字来自正文，便于在页面上定位；找不到合适原文时 quote 留空字符串。',
].join('\n')

export { COMPANION_SYSTEM, CHECKPOINT_SYSTEM }

export function buildPageContext(tab, selection = '') {
  if (!tab) return ''
  const source = tab.source || {}
  const media = tab.media || null
  const text = String(source.text || '').trim()
  const lines = []
  lines.push(`当前页面：${tab.title || source.title || tab.url || '未命名'}`)
  if (tab.url) lines.push(`链接：${tab.url}`)
  if (source.siteName) lines.push(`站点：${source.siteName}`)
  if (source.description) lines.push(`页面简介：${String(source.description).slice(0, 400)}`)
  if (media?.platform) {
    lines.push(`视频平台：${media.platform === 'bilibili' ? '哔哩哔哩' : 'YouTube'}`)
    if (media.author) lines.push(`作者：${media.author}`)
    if (media.durationSeconds) lines.push(`时长：${secondsLabel(media.durationSeconds)}`)
    if (media.transcriptAvailable) lines.push(`字幕：${media.transcriptLanguage || '自动'}，${media.transcriptLines?.length || 0} 行`)
    else lines.push(`字幕：未获取${media.transcriptNotice ? `（${String(media.transcriptNotice).slice(0, 160)}）` : ''}`)
  }
  if (text) lines.push(`正文（服务端读取，最多截取 8000 字）：\n${text.slice(0, 8000)}`)
  else lines.push('正文：未读取到。只能依据标题和用户的问题回答，不要假装看过页面内容。')
  if (selection) lines.push(`用户选中的段落：\n${String(selection).slice(0, 1200)}`)
  return lines.join('\n')
}

function nearestBlock(node) {
  let element = node?.nodeType === 3 ? node.parentElement : node
  while (element && element !== document.body) {
    if (/^(P|LI|H1|H2|H3|H4|H5|H6|BLOCKQUOTE|TD|TH|PRE|DIV|FIGCAPTION)$/.test(element.tagName)) return element
    element = element.parentElement
  }
  return null
}

function applyHighlightRange(node, start, length) {
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(node, Math.min(node.nodeValue.length, start + length))
  const block = nearestBlock(node)
  try {
    if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function') {
      CSS.highlights.set('coisle-browser-hit', new Highlight(range))
    }
  } catch { /* older browsers fall back to the block outline */ }
  if (block) {
    block.classList.add('browser-quote-hit')
    block.scrollIntoView({ behavior: 'smooth', block: 'center' })
  } else if (range.startContainer?.parentElement) {
    range.startContainer.parentElement.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  window.setTimeout(() => {
    try {
      if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete('coisle-browser-hit')
    } catch { /* ignore */ }
    if (block) block.classList.remove('browser-quote-hit')
  }, 6000)
  return true
}

/**
 * 在阅读模式的正文里按文本匹配定位并高亮，不向页面注入脚本。
 * 先试完整片段，再退到前 24 个字（Markdown 往往把一句话拆成多个文本节点）。
 */
export function highlightQuote(container, quote) {
  if (!container || !quote) return false
  const normalized = String(quote).replace(/\s+/g, ' ').trim()
  if (normalized.length < 4) return false
  const probes = [normalized.slice(0, 60), normalized.slice(0, 32), normalized.slice(0, 16)]
    .filter((probe, index, all) => probe.length >= 4 && all.indexOf(probe) === index)
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  })
  const nodes = []
  let node = walker.nextNode()
  while (node) {
    nodes.push(node)
    node = walker.nextNode()
  }
  for (const probe of probes) {
    for (const item of nodes) {
      const index = item.nodeValue.indexOf(probe)
      if (index >= 0) return applyHighlightRange(item, index, probe.length)
    }
  }
  return false
}

/** 判断选区是否在阅读模式容器内，返回用于 AI 的选中文本。 */
export function selectionInside(container) {
  if (!container || typeof window === 'undefined') return ''
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed) return ''
  const anchor = selection.anchorNode
  if (!anchor || !container.contains(anchor)) return ''
  return String(selection.toString() || '').replace(/\s+/g, ' ').trim().slice(0, 1600)
}
// ===========================================================================
// 地址栏：网址 vs 搜索词
// 不再要求用户先知道自己要输入的是网址。含空格的、没有域名的、像自然语言的
// 都当作搜索词，交给站内 /api/web/search；明确的 URL 才直接打开。
// ===========================================================================

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
const BARE_HOST = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d{1,5})?(?:[/?#].*)?$/i

export function looksLikeUrl(input) {
  const raw = String(input || '').trim()
  if (!raw || /\s/.test(raw)) return false
  if (URL_SCHEME.test(raw)) return /^https?:\/\//i.test(raw)
  // 纯数字 + 点（例如 3.14）是搜索词而不是 IP。
  if (/^\d+(?:\.\d+)+$/.test(raw)) return false
  return BARE_HOST.test(raw)
}

/** 地址栏输入的唯一入口：网址直接打开，其他文本走站内搜索。 */
export function classifyAddressInput(input) {
  const raw = String(input || '').trim()
  if (!raw) return { type: 'empty', value: '' }
  if (looksLikeUrl(raw)) return { type: 'url', value: normalizeUrl(raw) }
  return { type: 'search', value: raw.slice(0, 300) }
}

// ===========================================================================
// 浏览历史（本机，按 owner 隔离）
// ===========================================================================

const HISTORY_KEY = 'coisle.browser.history.v1'
export const MAX_HISTORY = 160

export function loadHistory() {
  try {
    const parsed = JSON.parse(readScoped(HISTORY_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item) => item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url))
      .slice(0, MAX_HISTORY)
      .map((item) => ({
        url: item.url,
        title: String(item.title || hostOf(item.url)).slice(0, 160),
        host: String(item.host || hostOf(item.url)).slice(0, 120),
        at: Number(item.at) || 0,
      }))
  } catch { return [] }
}

export function saveHistory(list) {
  try { writeScoped(HISTORY_KEY, JSON.stringify(Array.isArray(list) ? list.slice(0, MAX_HISTORY) : [])) } catch { /* ignore */ }
}

export function recordHistory(entry) {
  if (!entry?.url || !/^https?:\/\//i.test(entry.url)) return []
  const list = loadHistory().filter((item) => item.url !== entry.url)
  const next = [{
    url: entry.url,
    title: String(entry.title || hostOf(entry.url)).slice(0, 160),
    host: String(entry.host || hostOf(entry.url)).slice(0, 120),
    at: Number(entry.at) || Date.now(),
  }, ...list].slice(0, MAX_HISTORY)
  saveHistory(next)
  return next
}

export function clearHistory() {
  try { writeScoped(HISTORY_KEY, '[]') } catch { /* ignore */ }
}

// ===========================================================================
// 字幕：SRT / VTT / [mm:ss] / 纯文本转写
// 用户可以在没有字幕的视频里粘贴或上传字幕文件，把它变成可跳转的检查点。
// ===========================================================================

function clockPartsToSeconds(parts) {
  if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2])
  if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1])
  return Number(parts[0]) || 0
}

/** 解析字幕文本，返回 [{ start, end, text }]。识别 SRT/VTT 与行首时间标记。 */
export function parseSubtitleText(input) {
  const raw = String(input || '').replace(/\r\n?/g, '\n').trim()
  if (!raw) return []
  // JSON 字幕（{start,end,text} 或 {from,to,content}）先单独处理。
  if (/^[[{]/.test(raw)) {
    try {
      const data = JSON.parse(raw)
      const list = Array.isArray(data) ? data : (Array.isArray(data?.lines) ? data.lines : [])
      if (list.length) {
        return list.map((item) => ({
          start: Number(item?.start ?? item?.from ?? item?.begin ?? NaN),
          end: Number(item?.end ?? item?.to ?? NaN),
          text: String(item?.text ?? item?.content ?? item?.line ?? '').replace(/\s+/g, ' ').trim(),
        }))
          .filter((item) => item.text)
          .slice(0, 4000)
      }
    } catch { /* 不是 JSON，继续按文本解析 */ }
  }
  const lines = raw.split('\n')
  const out = []
  const timing = /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2}[,.]\d{1,3})\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}[,.]\d{1,3})/
  const stampLine = /^\s*(?:\[|\()?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)(?:\]|\))?\s*[-–—:]?\s*(.*)$/
  let current = null
  for (const line of lines) {
    if (/^(?:WEBVTT|NOTE\b|STYLE$|REGION$)/i.test(line.trim())) continue
    if (!line.trim()) {
      // 空行结束当前 SRT/VTT 字幕条，避免把下一条的序号拼进上一句。
      if (current?.text) { out.push(current); current = null }
      continue
    }
    const hit = line.match(timing)
    if (hit) {
      if (current?.text) out.push(current)
      const toSeconds = (value) => clockPartsToSeconds(value.replace(',', '.').split(':'))
      current = { start: toSeconds(hit[1]), end: toSeconds(hit[2]), text: '' }
      continue
    }
    if (/^\s*\d+\s*$/.test(line)) {
      // 纯数字行是下一条的序号，不是字幕内容。
      if (current?.text) { out.push(current); current = null }
      continue
    }
    const stamped = !current ? line.match(stampLine) : null
    if (stamped && /:/.test(stamped[1])) {
      const seconds = clockPartsToSeconds(stamped[1].replace(',', '.').split(':'))
      const text = String(stamped[2] || '').replace(/[|｜]/g, ' ').trim()
      if (text) out.push({ start: seconds, end: seconds, text })
      continue
    }
    const text = line.replace(/<[^>]*>/g, '').trim()
    if (!text) continue
    if (current) current.text = `${current.text} ${text}`.trim()
    else {
      // 纯文本：没有时间戳时用行序号估算一个「无时间戳」条目（start=null）。
      out.push({ start: null, end: null, text })
    }
  }
  if (current?.text) out.push(current)
  return out
    .map((item) => ({ ...item, text: String(item.text || '').replace(/\s+/g, ' ').trim() }))
    .filter((item) => item.text)
    .slice(0, 4000)
}

/** 把用户提供的字幕转成时间轴检查点；没有时间戳时退化为无时间戳提纲。 */
export function subtitleCheckpoints(lines, { max = 10 } = {}) {
  const timed = (Array.isArray(lines) ? lines : []).filter((line) => Number.isFinite(Number(line.start)))
  if (!timed.length) return []
  const ordered = [...timed].sort((a, b) => Number(a.start) - Number(b.start))
  const last = Number(ordered[ordered.length - 1].start) || 0
  const slots = Math.max(3, Math.min(max, Math.round(last / 240) + 3))
  const out = []
  const seen = new Set()
  for (let index = 0; index < slots; index += 1) {
    const target = Math.round((index * last) / Math.max(1, slots - 1))
    const line = ordered.find((item) => Number(item.start) >= target) || ordered[ordered.length - 1]
    if (!line) continue
    const seconds = Math.max(0, Math.floor(Number(line.start) || 0))
    if (seen.has(seconds)) continue
    seen.add(seconds)
    out.push({
      id: `sub-${seconds}`,
      seconds,
      time: secondsLabel(seconds),
      label: String(line.text).slice(0, 120),
      source: 'subtitle',
    })
  }
  return out
}

export function subtitleLinesForMedia(lines) {
  return (Array.isArray(lines) ? lines : [])
    .map((line, index) => ({ start: Number(line.start) || 0, end: Number(line.end) || 0, text: String(line.text || '').trim(), index }))
    .filter((line) => line.text)
}

/** 没有字幕时，按简介/标题给出「无时间戳」框架，不编造看过的内容。 */
export function untimedFramework(source = {}) {
  const description = String(source.description || '').replace(/\s+/g, ' ').trim()
  const title = String(source.title || '').trim()
  const sentences = description
    .split(/(?<=[。！？!?；;])\s*|\n+/)
    .map((item) => item.replace(/^[-—–·\d.\s]+/, '').trim())
    .filter((item) => item.length >= 8)
    .slice(0, 4)
  const items = sentences.length
    ? sentences.map((text, index) => ({ id: `desc-${index}`, text: text.slice(0, 180), seconds: null }))
    : []
  return {
    available: false,
    title: title || '这个视频',
    items,
    note: items.length
      ? '没有可用的字幕/转写：下面是按简介整理的无时间戳框架，不能当作「已看过」的时间轴。粘贴字幕或转写文本后可以生成可跳转检查点。'
      : '没有可用的字幕/转写，也没有足够简介：只能按标题提问。AI 不会假装看过视频。',
  }
}

// ===========================================================================
// AI 浏览：计划 / 站内摘要
// ===========================================================================

export const BROWSE_SYSTEM = [
  '你是 COISLE 内置浏览器的「AI 浏览」研究助教。',
  '你会收到：用户的问题、站内搜索结果、以及服务端读取到的 1–2 个网页正文（可能失败）。',
  '请只依据给出的搜索结果与正文回答，用中文 Markdown：先给一句话结论，再给 3–6 个要点。',
  '每个要点后用【来源 1】这样的编号标注来源；没有读到的内容要明确说「没有读到」，不要编造。',
  '如果正文读取失败，只能依据搜索摘要，必须说明这一点。',
].join('\n')

export function browsePlanFor(query) {
  const q = String(query || '').trim().slice(0, 120)
  return {
    query: q,
    steps: [
      { id: 'plan', label: `拆解问题：「${q}」要回答什么、还缺什么上下文`, status: 'done' },
      { id: 'search', label: '站内检索：拿候选来源，结果留在 COISLE，不跳外部', status: 'pending' },
      { id: 'read', label: '读取相关性最高的 1–2 页正文（服务端阅读模式）', status: 'pending' },
      { id: 'summary', label: '只依据读到的正文给出带来源的摘要，并标出没读到的部分', status: 'pending' },
    ],
  }
}

/** 模型不可用时的站内摘要：只做抽取，不假装理解。 */
export function extractiveSummary({ query, results = [], pages = [] }) {
  const lines = []
  const read = (pages || []).filter((page) => page && String(page.text || '').trim())
  lines.push(`**${query}**：读到 ${read.length} 个页面，共 ${results.length} 条搜索结果。模型不可用，以下是抽取式摘要。`)
  const bullets = []
  for (const page of read.slice(0, 2)) {
    const text = String(page.text || '').replace(/\s+/g, ' ').trim()
    const sentences = text.split(/(?<=[。！？!?])\s*/).filter((item) => item.length >= 24).slice(0, 2)
    for (const sentence of sentences) bullets.push(`- ${sentence.slice(0, 180)}【来源 ${page.index}】`)
  }
  if (!bullets.length) {
    for (const item of results.slice(0, 4)) {
      if (item?.snippet) bullets.push(`- ${String(item.snippet).slice(0, 180)}【来源 ${item.index || results.indexOf(item) + 1}】`)
    }
  }
  lines.push(bullets.length ? bullets.join('\n') : '没有读到可用正文，也没有可用的搜索摘要。')
  const unread = read.length < Math.min(2, results.length)
  if (unread) lines.push('> 注意：只读取了部分来源，其余结果没有正文，不能当作已验证。')
  return lines.join('\n\n')
}

export function sourceLabel(item) {
  try {
    return `${item?.title || '来源'} · ${hostOf(item?.url || '')}`
  } catch { return '来源' }
}

// 用户为无字幕视频提供的字幕/转写：按视频链接保存在本机，换标签页也不丢。
const SUBTITLE_KEY = 'coisle.browser.subtitles.v1'
const MAX_SUBTITLE_CHARS = 60000

export function loadSubtitleCache(url) {
  if (!url) return { lines: [], name: '' }
  try {
    const map = JSON.parse(readScoped(SUBTITLE_KEY) || '{}')
    const hit = map && typeof map === 'object' ? map[url] : null
    if (!hit) return { lines: [], name: '' }
    return {
      lines: Array.isArray(hit.lines) ? hit.lines.filter((line) => line && String(line.text || '').trim()) : [],
      name: String(hit.name || '').slice(0, 120),
    }
  } catch { return { lines: [], name: '' } }
}

export function saveSubtitleCache(url, lines, name = '') {
  if (!url) return
  try {
    const map = JSON.parse(readScoped(SUBTITLE_KEY) || '{}')
    map[url] = {
      name: String(name || '用户提供的字幕/转写').slice(0, 120),
      lines: (Array.isArray(lines) ? lines : []).slice(0, 4000),
      at: Date.now(),
    }
    // 最多保留 30 个视频，避免 localStorage 无限增长。
    const keys = Object.keys(map)
    if (keys.length > 30) {
      keys.sort((a, b) => (Number(map[a]?.at) || 0) - (Number(map[b]?.at) || 0))
      for (const key of keys.slice(0, keys.length - 30)) delete map[key]
    }
    writeScoped(SUBTITLE_KEY, JSON.stringify(map))
  } catch { /* storage unavailable */ }
}

export function clearSubtitleCache(url) {
  if (!url) return
  try {
    const map = JSON.parse(readScoped(SUBTITLE_KEY) || '{}')
    delete map[url]
    writeScoped(SUBTITLE_KEY, JSON.stringify(map))
  } catch { /* ignore */ }
}
