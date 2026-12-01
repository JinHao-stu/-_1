// 岛内多源音乐：把各来源统一成同一种 track / embed 结构。
import { api, apiUrl } from '../../lib/api.js'

export const MUSIC_SOURCES = [
  { id: 'local', label: '本地', hint: '导入 MP3 / M4A / FLAC / MP4 音轨' },
  { id: 'direct', label: '直链', hint: '粘贴 https 音频直链' },
  { id: 'netease', label: '网易云', hint: '站内搜索，音频经 /api/media/netease/stream 转发' },
  { id: 'preview', label: '公开试听', hint: '30 秒官方预览，不需要账号' },
  { id: 'official', label: '官方嵌入', hint: 'Spotify / QQ 音乐 / 酷狗 / 网易云官方播放器' },
]

export async function searchNeteaseSongs(query, { limit = 12 } = {}) {
  const data = await api(`/api/media/netease/search?q=${encodeURIComponent(query)}&limit=${limit}`)
  return {
    songs: Array.isArray(data?.songs) ? data.songs : [],
    note: String(data?.note || ''),
    error: data?.ok === false ? String(data?.error || '网易云搜索失败') : '',
  }
}

export async function searchPreviewSongs(query, { limit = 12 } = {}) {
  const data = await api(`/api/media/preview/search?q=${encodeURIComponent(query)}&limit=${limit}`)
  return {
    songs: Array.isArray(data?.songs) ? data.songs : [],
    note: String(data?.note || ''),
    error: data?.ok === false ? String(data?.error || '试听搜索失败') : '',
  }
}

export function previewTrack(song) {
  const id = String(song?.id || '')
  return {
    id: `preview-${id}`,
    source: 'preview',
    title: song?.title || '试听',
    artist: song?.artist || '',
    album: song?.album || '',
    cover: song?.cover || '',
    url: String(song?.previewUrl || ''),
    durationMs: Number(song?.durationMs) || 30000,
    notice: '30 秒官方试听；完整版请到对应平台。',
  }
}

export async function resolveMediaLink(link) {
  return api('/api/media/link/resolve', { method: 'POST', body: { url: link } })
}

export function neteaseTrack(song) {
  const id = String(song?.id || '')
  return {
    id: `netease-${id}`,
    neteaseId: id,
    source: 'netease',
    title: song?.title || `网易云歌曲 ${id}`,
    artist: song?.artist || (Array.isArray(song?.artists) ? song.artists.join(' / ') : '未知艺人'),
    album: song?.album || '',
    cover: song?.cover || '',
    durationMs: Number(song?.durationMs) || 0,
    pageUrl: song?.pageUrl || `https://music.163.com/song?id=${id}`,
    outchainUrl: song?.outchainUrl || `https://music.163.com/outchain/player?type=2&id=${id}&auto=0&height=66`,
    notice: '网易云音频由服务端转发；若上游风控，会显示官方 outchain 播放器。',
  }
}

export function directTrack(url, title = '') {
  const raw = String(url || '').trim()
  if (!/^https?:\/\//i.test(raw)) return null
  let label = title
  if (!label) {
    try { label = decodeURIComponent(new URL(raw).pathname.split('/').pop() || '') } catch { label = '' }
  }
  return {
    id: `direct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    source: 'direct',
    title: label || raw.slice(0, 60),
    artist: '直链音频',
    url: raw,
    notice: '直链由浏览器直接播放；跨域或混合内容限制会如实报错。',
  }
}

export function localTracksFromFiles(files) {
  const list = Array.from(files || []).filter((file) => file && (
    /^audio\//.test(file.type || '') || /video\/(mp4|m4v|webm)/.test(file.type || '')
    || /\.(mp3|wav|m4a|aac|flac|ogg|opus|mp4|m4v|webm)$/i.test(file.name || '')
  ))
  return list.map((file) => ({
    id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    source: 'local',
    title: String(file.name || '本地音乐').replace(/\.[A-Za-z0-9]{1,5}$/i, ''),
    artist: '本地文件',
    url: URL.createObjectURL(file),
    mime: file.type || '',
    notice: '本地文件只在本机解码，不会上传。',
  }))
}

export function streamUrlFor(track) {
  if (track?.source === 'netease' && track.neteaseId) return apiUrl(`/api/media/netease/stream?id=${encodeURIComponent(track.neteaseId)}`)
  return track?.url || ''
}

export function providerLabel(source) {
  return {
    netease: '网易云',
    preview: '公开试听',
    spotify: 'Spotify',
    qq: 'QQ 音乐',
    kugou: '酷狗',
    local: '本地',
    direct: '直链',
  }[source] || source || '音乐'
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}