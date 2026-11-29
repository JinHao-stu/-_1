// 岛内统一音乐引擎：一个 <audio> 元素，本地文件 / 直链 / 网易云站内代理共用。
// 网易云音频先走 /api/media/netease/resolve 判断是否真的能播；拿不到就如实报错，
// 由 UI 显示官方 outchain 播放器，绝不假装播放成功。

import { api, apiUrl } from '../../lib/api.js'

const LISTENERS = new Set()
const VOLUME_KEY = 'coisle.island.music.volume'
const LOOP_KEY = 'coisle.island.music.loop'

function readSaved(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw == null ? fallback : JSON.parse(raw)
  } catch { return fallback }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* ignore */ }
}

let audio = null
let state = {
  tracks: [],
  index: -1,
  playing: false,
  loading: false,
  loop: readSaved(LOOP_KEY, 'all'),
  volume: Number(readSaved(VOLUME_KEY, 0.8)) || 0.8,
  currentTime: 0,
  duration: 0,
  error: '',
  restricted: null,
  notice: '',
}
let playToken = 0

function emit() {
  for (const listener of LISTENERS) listener()
}

function patch(patchValue) {
  state = { ...state, ...(typeof patchValue === 'function' ? patchValue(state) : patchValue) }
  emit()
}

function ensureAudio() {
  if (typeof window === 'undefined') return null
  if (audio) return audio
  audio = new Audio()
  audio.preload = 'metadata'
  audio.volume = state.volume
  audio.addEventListener('timeupdate', () => patch({ currentTime: audio.currentTime || 0 }))
  audio.addEventListener('loadedmetadata', () => patch({ duration: audio.duration || 0, loading: false }))
  audio.addEventListener('durationchange', () => patch({ duration: audio.duration || 0 }))
  audio.addEventListener('play', () => patch({ playing: true, error: '', restricted: null }))
  audio.addEventListener('pause', () => patch({ playing: false }))
  audio.addEventListener('waiting', () => patch({ loading: true }))
  audio.addEventListener('canplay', () => patch({ loading: false }))
  audio.addEventListener('ended', () => {
    if (state.loop === 'one') {
      audio.currentTime = 0
      audio.play().catch(() => {})
      return
    }
    const nextIndex = state.index + 1
    if (nextIndex < state.tracks.length) playAt(nextIndex)
    else if (state.loop === 'all' && state.tracks.length) playAt(0)
    else patch({ playing: false })
  })
  audio.addEventListener('error', () => {
    const track = currentTrack()
    patch({
      loading: false,
      playing: false,
      error: '音频播放失败：链接不可达、格式不支持，或站点拒绝跨域播放。',
      restricted: track?.source === 'netease' ? { track, message: '网易云音频转发失败（可能触发了版权风控）。', outchainUrl: track.outchainUrl, pageUrl: track.pageUrl } : null,
    })
  })
  return audio
}

function currentTrack() {
  return state.index >= 0 && state.index < state.tracks.length ? state.tracks[state.index] : null
}

function trackPlayableUrl(track) {
  if (!track) return ''
  if (track.source === 'netease' && track.id) return apiUrl(`/api/media/netease/stream?id=${encodeURIComponent(track.id)}`)
  return track.url || ''
}

async function resolveTrack(track) {
  if (!track || track.source !== 'netease' || !track.id) return track
  const data = await api(`/api/media/netease/resolve?id=${encodeURIComponent(track.id)}`)
  if (!data?.ok) {
    const error = new Error(String(data?.message || '网易云没有返回可播放的音频地址'))
    error.code = data?.code || 'NETEASE_RESTRICTED'
    error.details = data
    throw error
  }
  return track
}

async function playAt(index) {
  if (!state.tracks.length) return
  const target = ((index % state.tracks.length) + state.tracks.length) % state.tracks.length
  const track = state.tracks[target]
  if (!track) return
  const token = ++playToken
  patch({ index: target, loading: true, error: '', restricted: null, currentTime: 0, duration: 0, notice: '' })
  try {
    const ready = await resolveTrack(track)
    if (token !== playToken) return
    const url = trackPlayableUrl(ready)
    if (!url) throw Object.assign(new Error('这首曲目没有可播放的音频地址'), { code: 'NO_AUDIO_URL' })
    const el = ensureAudio()
    if (!el) return
    el.src = url
    el.currentTime = 0
    el.volume = state.volume
    await el.play()
    if (token !== playToken) return
    patch({ playing: true, loading: false, error: '', notice: ready.notice || '' })
  } catch (error) {
    if (token !== playToken) return
    const details = error?.details || null
    patch({
      loading: false,
      playing: false,
      error: String(error?.message || '播放失败').slice(0, 240),
      restricted: track.source === 'netease'
        ? {
          track,
          code: error?.code || 'NETEASE_RESTRICTED',
          message: String(error?.message || '网易云风控').slice(0, 240),
          outchainUrl: details?.outchainUrl || track.outchainUrl || '',
          pageUrl: details?.pageUrl || track.pageUrl || '',
        }
        : null,
    })
  }
}

export const musicEngine = {
  subscribe(listener) {
    LISTENERS.add(listener)
    return () => LISTENERS.delete(listener)
  },
  getSnapshot() { return state },
  ensureAudio,

  setQueue(tracks, { play = false, index = 0 } = {}) {
    patch({ tracks: [...tracks], index: tracks.length ? Math.min(index, tracks.length - 1) : -1, error: '', restricted: null })
    if (play && tracks.length) playAt(index)
  },
  addTracks(tracks, { play = false } = {}) {
    const list = Array.isArray(tracks) ? tracks.filter(Boolean) : []
    if (!list.length) return
    const firstNew = state.tracks.length
    patch({ tracks: [...state.tracks, ...list], error: '', restricted: null })
    if (play) playAt(firstNew)
  },
  playTrack(track) {
    const existing = state.tracks.findIndex((item) => item.id && track.id && item.id === track.id && item.source === track.source)
    if (existing >= 0) return playAt(existing)
    patch({ tracks: [...state.tracks, track], error: '', restricted: null })
    return playAt(state.tracks.length - 1)
  },
  playIndex(index) { return playAt(index) },
  toggle() {
    const el = ensureAudio()
    if (!el) return
    const track = currentTrack()
    if (!track) return
    if (!el.src) { playAt(state.index >= 0 ? state.index : 0); return }
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  },
  next() { if (state.tracks.length) playAt(state.index + 1) },
  prev() {
    const el = ensureAudio()
    if (el && el.currentTime > 4) { el.currentTime = 0; return }
    if (state.tracks.length) playAt(state.index - 1)
  },
  seek(seconds) {
    const el = ensureAudio()
    if (!el) return
    const value = Math.max(0, Number(seconds) || 0)
    try { el.currentTime = value } catch { /* ignore */ }
    patch({ currentTime: value })
  },
  setVolume(value) {
    const volume = Math.max(0, Math.min(1, Number(value) || 0))
    if (audio) audio.volume = volume
    patch({ volume })
    save(VOLUME_KEY, volume)
  },
  cycleLoop() {
    const next = state.loop === 'off' ? 'all' : state.loop === 'all' ? 'one' : 'off'
    patch({ loop: next })
    save(LOOP_KEY, next)
  },
  removeTrack(id) {
    const index = state.tracks.findIndex((item) => item.id === id)
    if (index < 0) return
    const track = state.tracks[index]
    if (track?.url && String(track.url).startsWith('blob:')) {
      try { URL.revokeObjectURL(track.url) } catch { /* ignore */ }
    }
    const next = state.tracks.filter((item) => item.id !== id)
    if (index === state.index) {
      const el = ensureAudio()
      if (el) { try { el.pause(); el.removeAttribute('src'); el.load() } catch { /* ignore */ } }
      patch({ tracks: next, index: next.length ? Math.min(index, next.length - 1) : -1, playing: false, currentTime: 0, duration: 0 })
    } else {
      patch({ tracks: next, index: index < state.index ? state.index - 1 : state.index })
    }
  },
  clear() {
    const el = ensureAudio()
    if (el) { try { el.pause(); el.removeAttribute('src'); el.load() } catch { /* ignore */ } }
    for (const track of state.tracks) {
      if (track?.url && String(track.url).startsWith('blob:')) {
        try { URL.revokeObjectURL(track.url) } catch { /* ignore */ }
      }
    }
    patch({ tracks: [], index: -1, playing: false, currentTime: 0, duration: 0, error: '', restricted: null })
  },
  retry() {
    if (state.index >= 0) playAt(state.index)
  },
  dismissRestricted() { patch({ restricted: null, error: '' }) },
  currentTrack,
}