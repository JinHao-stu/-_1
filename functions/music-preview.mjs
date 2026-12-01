/**
 * 公开试听源：iTunes Search API 返回 30 秒预览 MP3。
 * 不下载、不转存、不需要账号；只用于搜索后立即试听。
 */
const MAX = 12
const TIMEOUT_MS = 8000

export async function searchPreview(query, { limit = MAX } = {}) {
  const q = String(query || '').trim().slice(0, 120)
  if (!q) return { ok: true, songs: [], note: '输入歌名或歌手' }
  const count = Math.max(1, Math.min(MAX, Number(limit) || MAX))
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=${count}&country=us`
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } })
  if (!response.ok) throw Object.assign(new Error(`试听搜索失败（${response.status}）`), { status: 502, code: 'PREVIEW_SEARCH_FAILED' })
  const text = await response.text()
  if (text.length > 2 * 1024 * 1024) throw Object.assign(new Error('试听数据过大'), { status: 502, code: 'PREVIEW_TOO_LARGE' })
  let data = null
  try { data = JSON.parse(text) } catch { data = null }
  const songs = (Array.isArray(data?.results) ? data.results : []).map((item) => ({
    id: String(item.trackId || item.collectionId || ''),
    title: String(item.trackName || '').slice(0, 160),
    artist: String(item.artistName || '').slice(0, 120),
    album: String(item.collectionName || '').slice(0, 160),
    cover: String(item.artworkUrl100 || item.artworkUrl60 || '').replace('100x100', '200x200'),
    previewUrl: String(item.previewUrl || ''),
    durationMs: Math.max(0, Number(item.trackTimeMillis) || 0),
  })).filter((song) => song.title && song.previewUrl)
  return { ok: true, songs, note: songs.length ? '30 秒官方试听；完整版请到对应平台。' : '没有找到可试听的版本，换一个歌名或歌手。' }
}