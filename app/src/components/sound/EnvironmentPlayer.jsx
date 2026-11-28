import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronDown, FileMusic, Globe2, ListVideo, Music, Pause, Play, Plus, RotateCcw,
  SkipBack, SkipForward, Volume2, VolumeX, X,
} from 'lucide-react'
import { AMBIENT_SOUNDS, EnvironmentSound, musicLabelOf } from './environment-sound.js'
import { cx } from '../../views/shared.js'
import './environment-sound.css'

const NETEASE_URL = 'https://music.163.com'

function secondsLabel(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function EnvironmentPlayer({ onOpenNetease, onOpenBrowser }) {
  const engineRef = useRef(null)
  const audioRef = useRef(null)
  const playIndexRef = useRef(-1)
  const [open, setOpen] = useState(false)
  const [activeSounds, setActiveSounds] = useState([])
  const [ambientVolume, setAmbientVolume] = useState(0.6)
  const [tracks, setTracks] = useState([])
  const [index, setIndex] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const [musicVolume, setMusicVolume] = useState(0.8)
  const [musicLoaded, setMusicLoaded] = useState(false)
  const fileRef = useRef(null)

  const engine = () => {
    if (!engineRef.current) engineRef.current = new EnvironmentSound()
    return engineRef.current
  }

  useEffect(() => () => {
    try { engineRef.current?.close() } catch { /* ignore */ }
    try { audioRef.current?.pause() } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    engine()?.setVolume(ambientVolume)
  }, [ambientVolume])

  const toggleAmbient = useCallback((id) => {
    const eng = engine()
    eng.toggle(id)
    setActiveSounds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
    // 用户手势里立刻出声音；后续 resume 兜底。
    try {
      const ctx = eng.ctx
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {})
    } catch { /* ignore */ }
  }, [])

  const stopAllAmbient = useCallback(() => {
    engine().stopAll()
    setActiveSounds([])
  }, [])

  const importFiles = useCallback((files) => {
    const list = Array.from(files || []).filter((f) => f && /audio|video\/(mp4|m4v|webm)/.test(f.type) || /\.(mp3|wav|m4a|aac|flac|ogg|opus|mp4|m4v|webm)$/i.test(f.name || ''))
    if (!list.length) return
    const added = list.map((file) => ({
      id: `track_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: musicLabelOf(file.name),
      url: URL.createObjectURL(file),
    }))
    setTracks((prev) => {
      const next = [...prev, ...added]
      if (index < 0 && next.length) {
        // 首次导入自动播放
        setIndex(0)
        window.setTimeout(() => { try { audioRef.current?.play() } catch { /* ignore */ } }, 60)
      }
      return next
    })
  }, [index])

  const playAt = useCallback((i) => {
    if (!tracks.length) return
    const target = ((i % tracks.length) + tracks.length) % tracks.length
    playIndexRef.current = target
    setIndex(target)
    setMusicLoaded(false)
    const audio = audioRef.current
    if (!audio) return
    audio.src = tracks[target].url
    audio.currentTime = 0
    audio.play().catch(() => {})
  }, [tracks])

  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (index < 0 && tracks.length) {
      playAt(0)
      return
    }
    if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  }, [index, tracks.length, playAt])

  const next = useCallback(() => {
    const target = index + 1
    playAt(target >= tracks.length ? 0 : target)
  }, [index, tracks.length, playAt])

  const prev = useCallback(() => {
    const audio = audioRef.current
    if (audio && audio.currentTime > 4) {
      audio.currentTime = 0
      return
    }
    const target = index - 1
    playAt(target < 0 ? tracks.length - 1 : target)
  }, [index, tracks.length, playAt])

  const removeTrack = useCallback((id) => {
    setTracks((prev) => {
      const idx = prev.findIndex((t) => t.id === id)
      const next = prev.filter((t) => t.id !== id)
      if (idx === index) {
        if (next.length) playAt(Math.min(idx, next.length - 1))
        else {
          playIndexRef.current = -1
          setIndex(-1)
          setPlaying(false)
          const audio = audioRef.current
          if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() }
        }
      }
      return next
    })
  }, [index, playAt])

  const clearMusic = useCallback(() => {
    const audio = audioRef.current
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() }
    setTracks([])
    playIndexRef.current = -1
    setIndex(-1)
    setPlaying(false)
    setProgress(0)
    setDuration(0)
  }, [])

  const track = index >= 0 && index < tracks.length ? tracks[index] : null

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return undefined
    const onTime = () => { setProgress(audio.currentTime || 0) }
    const onMeta = () => { setDuration(audio.duration || 0) }
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    const onEnded = () => {
      if (loop && playIndexRef.current >= 0) {
        audio.currentTime = 0
        audio.play().catch(() => {})
      } else if (playIndexRef.current < tracks.length - 1) {
        next()
      } else if (loop) {
        playAt(0)
      } else {
        setPlaying(false)
      }
    }
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('durationchange', onMeta)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('ended', onEnded)
    return () => {
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('durationchange', onMeta)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('ended', onEnded)
    }
  }, [next, loop, tracks.length, playAt])

  useEffect(() => {
    const audio = audioRef.current
    if (audio) audio.volume = musicVolume
  }, [musicVolume])

  const openNetease = () => {
    if (typeof onOpenNetease === 'function') onOpenNetease(NETEASE_URL)
    else if (typeof onOpenBrowser === 'function') onOpenBrowser(NETEASE_URL)
    else window.open(NETEASE_URL, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className={`env-player${open ? ' is-open' : ''}${activeSounds.length ? ' has-sound' : ''}`}>
      <audio ref={audioRef} preload="metadata" />

      <button
        type="button"
        className="env-player-fab"
        onClick={() => setOpen((v) => !v)}
        title={open ? '收起环境声' : '环境声与音乐'}
        aria-label={open ? '收起环境声' : '环境声与音乐'}
        aria-expanded={open}
      >
        {activeSounds.length ? <span className="env-player-live" aria-hidden="true"><i /><i /><i /></span> : null}
        {open ? <X size={16} /> : <Music size={16} />}
        {!open && activeSounds.length ? <span className="env-player-count">{activeSounds.length}</span> : null}
      </button>

      {open && (
        <section className="env-player-card glass" aria-label="环境声与音乐">
          <header className="env-player-head">
            <div>
              <div className="ui-mono env-player-kicker">AMBIENT · 环境声</div>
              <b className="env-player-title">{track ? `正在播：${track.name}` : (activeSounds.length ? '环境声已开启' : '挑一种声音陪你学习')}</b>
            </div>
            <button type="button" className="env-player-close" onClick={() => setOpen(false)} aria-label="关闭"><ChevronDown size={14} /></button>
          </header>

          <div className="env-sound-grid">
            {AMBIENT_SOUNDS.map((sound) => {
              const on = activeSounds.includes(sound.id)
              return (
                <button
                  key={sound.id}
                  type="button"
                  className={cx('env-sound-tile', on && 'is-on')}
                  onClick={() => toggleAmbient(sound.id)}
                  aria-pressed={on}
                >
                  <span className="env-sound-glyph" aria-hidden="true">{on ? <Pause size={13} /> : <Play size={13} />}</span>
                  <span className="env-sound-label">{sound.label}</span>
                  <span className="env-sound-hint">{sound.hint}</span>
                </button>
              )
            })}
          </div>
          <div className="env-volume-row">
            <Volume2 size={13} />
            <input
              type="range" min="0" max="1" step="0.01"
              value={ambientVolume}
              onChange={(e) => setAmbientVolume(Number(e.target.value))}
              aria-label="环境声音量"
            />
            <button type="button" className="env-text-btn" onClick={stopAllAmbient} disabled={!activeSounds.length}><RotateCcw size={11} /> 全部停止</button>
          </div>

          <div className="env-music-block">
            <div className="env-music-title-row">
              <span className="ui-mono env-music-kicker"><ListVideo size={11} /> 本地音乐</span>
              <span className="env-music-count">{tracks.length} 首</span>
            </div>
            <input
              ref={fileRef}
              className="env-file-input"
              type="file"
              accept="audio/*,video/mp4,video/m4v,video/webm"
              multiple
              onChange={(e) => { importFiles(e.target.files); e.target.value = '' }}
              aria-label="导入本地音乐"
            />
            <div className="env-music-actions">
              <button type="button" className="env-text-btn" onClick={() => fileRef.current?.click()}><Plus size={11} /> 导入本地音乐</button>
              <button type="button" className="env-text-btn" onClick={openNetease}><Globe2 size={11} /> 网页版网易云（内置浏览器）</button>
              {tracks.length ? <button type="button" className="env-text-btn env-danger" onClick={clearMusic}><X size={11} /> 清空</button> : null}
            </div>

            {tracks.length ? (
              <div className="env-track-list">
                {tracks.map((item, i) => (
                  <div key={item.id} className={cx('env-track-row', i === index && 'is-current')}>
                    <button type="button" className="env-track-play" onClick={() => (i === index ? togglePlay() : playAt(i))} aria-label={i === index && playing ? '暂停' : '播放'}>
                      {i === index && playing ? <Pause size={11} /> : <Play size={11} />}
                    </button>
                    <span className="env-track-name" title={item.name}>{item.name}</span>
                    <button type="button" className="env-track-remove" onClick={() => removeTrack(item.id)} aria-label="移除"><X size={10} /></button>
                  </div>
                ))}
              </div>
            ) : null}

            {track ? (
              <div className="env-mini-player">
                <div className={cx('env-disc', playing && 'is-spin')} aria-hidden="true">
                  <span className="env-disc-hole" />
                </div>
                <div className="env-now-playing">
                  <b title={track.name}>{track.name}</b>
                  <div className="env-progress-row">
                    <span className="ui-mono">{secondsLabel(progress)}</span>
                    <input
                      type="range" min="0" max={Math.max(1, duration)} step="0.5"
                      value={Math.min(progress, Math.max(0, duration))}
                      onChange={(e) => {
                        const audio = audioRef.current
                        if (!audio) return
                        const nextValue = Number(e.target.value)
                        audio.currentTime = nextValue
                        setProgress(nextValue)
                      }}
                      aria-label="播放进度"
                    />
                    <span className="ui-mono">{secondsLabel(duration)}</span>
                  </div>
                  <div className="env-player-controls">
                    <button type="button" onClick={prev} aria-label="上一首"><SkipBack size={14} /></button>
                    <button type="button" className="env-play-main" onClick={togglePlay} aria-label={playing ? '暂停' : '播放'}>
                      {playing ? <Pause size={14} /> : <Play size={14} />}
                    </button>
                    <button type="button" onClick={next} aria-label="下一首"><SkipForward size={14} /></button>
                    <button
                      type="button"
                      className={cx('env-loop-btn', loop && 'is-on')}
                      onClick={() => setLoop((l) => !l)}
                      title={loop ? '单曲循环开' : '单曲循环关'}
                      aria-label={loop ? '关闭单曲循环' : '开启单曲循环'}
                    >
                      <RotateCcw size={12} />
                      <span>1</span>
                    </button>
                  </div>
                  <div className="env-volume-row env-music-volume">
                    {musicVolume === 0 ? <VolumeX size={12} /> : <Volume2 size={12} />}
                    <input
                      type="range" min="0" max="1" step="0.01"
                      value={musicVolume}
                      onChange={(e) => setMusicVolume(Number(e.target.value))}
                      aria-label="音乐音量"
                    />
                  </div>
                </div>
              </div>
            ) : null}
          </div>
          <p className="env-player-foot">
            <FileMusic size={11} /> 环境声用 Web Audio 合成；音乐文件只在本机解码，不会上传。
          </p>
        </section>
      )}
    </div>
  )
}