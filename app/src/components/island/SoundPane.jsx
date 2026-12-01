import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertCircle, Cloud, ExternalLink, FileMusic, Globe2, ListVideo, Loader2, Music2, Pause, Play,
  Plus, RotateCcw, Search, SkipBack, SkipForward, Trash2, Upload, Volume2, VolumeX,
} from 'lucide-react'
import { AMBIENT_SOUNDS } from '../sound/environment-sound.js'
import { ambientEngine } from './ambient-engine.js'
import { musicEngine } from './music-engine.js'
import {
  MUSIC_SOURCES, directTrack, formatDuration, localTracksFromFiles, neteaseTrack, providerLabel,
  previewTrack, resolveMediaLink, searchNeteaseSongs, searchPreviewSongs,
} from './media-sources.js'

function Waveform({ playing }) {
  return (
    <span className={`island-wave${playing ? ' is-live' : ''}`} aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => <i key={index} style={{ animationDelay: `${index * 0.12}s` }} />)}
    </span>
  )
}

export default function SoundPane({ onOpenBrowser, showToast }) {
  const music = useSyncExternalStore(musicEngine.subscribe, musicEngine.getSnapshot, musicEngine.getSnapshot)
  const ambient = useSyncExternalStore(ambientEngine.subscribe, ambientEngine.getSnapshot, ambientEngine.getSnapshot)
  const [source, setSource] = useState('local')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searchBusy, setSearchBusy] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [searchNote, setSearchNote] = useState('')
  const [direct, setDirect] = useState('')
  const [link, setLink] = useState('')
  const [embed, setEmbed] = useState(null)
  const [embedError, setEmbedError] = useState('')
  const [outchainOpen, setOutchainOpen] = useState(true)
  const fileRef = useRef(null)

  const track = music.index >= 0 ? music.tracks[music.index] : null
  const restricted = music.restricted
  const anySound = ambient.active.length > 0
  const sourceMeta = useMemo(() => MUSIC_SOURCES.find((item) => item.id === source) || MUSIC_SOURCES[0], [source])

  useEffect(() => {
    if (restricted) setOutchainOpen(true)
  }, [restricted])

  const importFiles = (files) => {
    const tracks = localTracksFromFiles(files)
    if (!tracks.length) { showToast?.('没有识别到音频文件（支持 mp3 / m4a / flac / wav / mp4）', 'warn'); return }
    musicEngine.addTracks(tracks, { play: true })
    showToast?.(`已导入 ${tracks.length} 首本地音频`, 'success')
  }

  const addDirect = () => {
    const next = directTrack(direct)
    if (!next) { showToast?.('请输入 http(s) 音频直链', 'warn'); return }
    musicEngine.addTracks([next], { play: true })
    setDirect('')
  }

  const runNeteaseSearch = async (event) => {
    event?.preventDefault?.()
    const q = query.trim()
    if (!q || searchBusy) return
    setSearchBusy(true)
    setSearchError('')
    setSearchNote('')
    try {
      const data = source === 'preview' ? await searchPreviewSongs(q) : await searchNeteaseSongs(q)
      setResults(data.songs)
      setSearchError(data.error)
      setSearchNote(data.note)
      if (!data.songs.length && !data.error) setSearchError('没有搜到歌曲，换一个歌名或歌手。')
    } catch (error) {
      setResults([])
      setSearchError(String(error?.message || (source === 'preview' ? '试听搜索失败' : '网易云搜索失败')).slice(0, 220))
    } finally {
      setSearchBusy(false)
    }
  }

  const playNetease = (song) => {
    const next = source === 'preview' ? previewTrack(song) : neteaseTrack(song)
    musicEngine.playTrack(next)
  }

  const showOutchain = (song) => {
    if (!song?.outchainUrl) return
    setEmbed({
      source: 'netease',
      embedUrl: song.outchainUrl,
      externalUrl: song.pageUrl || song.outchainUrl,
      note: '网易云官方 outchain 播放器（可内嵌）。',
    })
    setSource('official')
  }

  const resolveLink = async (event) => {
    event?.preventDefault?.()
    const url = link.trim()
    if (!url) return
    setEmbedError('')
    try {
      const data = await resolveMediaLink(url)
      setEmbed(data)
      if (!data.embedUrl) setEmbedError(data.note || '该来源没有官方可嵌入播放器，已提供官方外链。')
    } catch (error) {
      setEmbed(null)
      setEmbedError(String(error?.message || '没有认出这个音乐链接').slice(0, 220))
    }
  }

  return (
    <div className="island-pane island-sound-pane">
      <section className="island-ambient">
        <div className="island-sound-head">
          <div className="ui-mono island-kicker"><Cloud size={11} /> AMBIENT · 环境声</div>
          <span className="island-sound-count">{ambient.active.length ? `${ambient.active.length} 种在播` : '未开启'}</span>
        </div>
        <div className="island-ambient-grid">
          {AMBIENT_SOUNDS.map((sound) => {
            const on = ambient.active.includes(sound.id)
            return (
              <button
                key={sound.id}
                type="button"
                className={`island-ambient-tile${on ? ' is-on' : ''}`}
                onClick={() => ambientEngine.toggle(sound.id)}
                aria-pressed={on}
                title={sound.hint}
              >
                <span className="island-ambient-glyph">{on ? <Pause size={11} /> : <Play size={11} />}</span>
                <span>{sound.label}</span>
                {on ? <Waveform playing /> : null}
              </button>
            )
          })}
        </div>
        <div className="island-volume-line">
          <Volume2 size={12} />
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={ambient.volume}
            onChange={(event) => ambientEngine.setVolume(Number(event.target.value))}
            aria-label="环境声音量"
          />
          <button type="button" className="island-text-btn" onClick={() => ambientEngine.stopAll()} disabled={!anySound}>
            <RotateCcw size={11} /> 全部停止
          </button>
        </div>
      </section>

      <section className="island-music-pane">
        <div className="island-sound-head">
          <div className="ui-mono island-kicker"><Music2 size={11} /> MUSIC · 音乐</div>
          <span className="island-sound-count">{music.tracks.length} 首</span>
        </div>
        <div className="island-source-tabs" role="tablist" aria-label="音乐来源">
          {MUSIC_SOURCES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={source === item.id}
              className={source === item.id ? 'is-on' : ''}
              onClick={() => setSource(item.id)}
              title={item.hint}
            >
              {item.label}
            </button>
          ))}
          <span className="island-source-hint">{sourceMeta.hint}</span>
        </div>

        {source === 'local' ? (
          <div className="island-source-body">
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,video/mp4,video/m4v,video/webm"
              multiple
              hidden
              onChange={(event) => { importFiles(event.target.files); event.target.value = '' }}
            />
            <button type="button" className="island-drop" onClick={() => fileRef.current?.click()}>
              <Upload size={16} />
              <b>导入本地音乐</b>
              <span>MP3 / M4A / FLAC / WAV / MP4 音轨；只在本机解码</span>
            </button>
          </div>
        ) : null}

        {source === 'direct' ? (
          <form className="island-source-body island-input-row" onSubmit={(event) => { event.preventDefault(); addDirect() }}>
            <input value={direct} onChange={(event) => setDirect(event.target.value)} placeholder="https://…/audio.mp3" aria-label="音频直链" />
            <button type="submit" className="island-btn island-btn-primary" disabled={!direct.trim()}><Plus size={12} /> 播放</button>
          </form>
        ) : null}

        {source === 'netease' || source === 'preview' ? (
          <div className="island-source-body">
            <form className="island-input-row" onSubmit={runNeteaseSearch}>
              <Search size={13} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={source === 'preview' ? '搜索歌名 / 歌手，直接试听 30 秒' : '搜索网易云歌曲 / 歌手'} aria-label="音乐搜索" />
              <button type="submit" className="island-btn island-btn-primary" disabled={!query.trim() || searchBusy}>
                {searchBusy ? <Loader2 size={12} className="ui-spin" /> : <Search size={12} />} 搜索
              </button>
            </form>
            {searchError ? <p className="island-inline-error"><AlertCircle size={11} /> {searchError}</p> : null}
            {searchNote && !searchError ? <p className="island-inline-note">{searchNote}</p> : null}
            {results.length ? (
              <div className="island-track-list island-netease-list">
                {results.map((song) => (
                  <div className="island-track-row" key={song.id}>
                    <button type="button" className="island-track-play" onClick={() => playNetease(song)} aria-label={`播放 ${song.title}`}>
                      <Play size={11} />
                    </button>
                    {song.cover ? <img className="island-track-cover" src={song.cover} alt="" loading="lazy" /> : <span className="island-track-cover is-empty">{song.title?.slice(0, 1)}</span>}
                    <span className="island-track-copy">
                      <b title={song.title}>{song.title}</b>
                      <em>{song.artist}{song.album ? ` · ${song.album}` : ''}</em>
                    </span>
                    {source === 'netease' ? (
                      <button type="button" className="island-track-link" onClick={() => showOutchain(song.outchainUrl)} title="官方 outchain 播放器">
                        <ExternalLink size={11} />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            <p className="island-source-note">{source === 'preview' ? '公开试听来自官方 30 秒预览，不需要账号；点播放即可听，不会再被网易云风控挡住。' : '网易云音频经站内代理转发；上游风控时会明确报错，并给出官方 outchain 播放器，不会假装播放成功。'}</p>
          </div>
        ) : null}

        {source === 'official' ? (
          <div className="island-source-body">
            <form className="island-input-row" onSubmit={resolveLink}>
              <Globe2 size={13} />
              <input value={link} onChange={(event) => setLink(event.target.value)} placeholder="粘贴 Spotify / QQ 音乐 / 酷狗 / 网易云官方链接" aria-label="官方音乐链接" />
              <button type="submit" className="island-btn island-btn-primary" disabled={!link.trim()}><Plus size={12} /> 识别</button>
            </form>
            {embedError ? <p className="island-inline-error"><AlertCircle size={11} /> {embedError}</p> : null}
            {embed ? (
              <div className="island-embed-card">
                <div className="island-embed-head">
                  <b>{providerLabel(embed.source)} · 官方播放器</b>
                  <a href={embed.externalUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={11} /> 官方页面</a>
                </div>
                {embed.embedUrl ? (
                  <iframe
                    className="island-embed-frame"
                    src={embed.embedUrl}
                    title={`${providerLabel(embed.source)} 官方播放器`}
                    allow="autoplay; encrypted-media; clipboard-write; fullscreen"
                    referrerPolicy="no-referrer"
                  />
                ) : null}
                <p>{embed.note || (embed.embedUrl ? '官方嵌入播放器；能不能播放由该平台决定。' : '官方没有提供可嵌入播放器，请用官方页面外链播放。')}</p>
              </div>
            ) : (
              <p className="island-source-note">能嵌入就用官方播放器（Spotify embed、网易云 outchain、QQ 音乐 outchain）；酷狗与部分 QQ 链接会明确说明不能嵌，并给官方外链。</p>
            )}
          </div>
        ) : null}

        {restricted ? (
          <div className="island-restricted">
            <div className="island-restricted-head"><AlertCircle size={13} /> 上游风控 · 没有播放成功</div>
            <b>{restricted.track?.title || '网易云曲目'}</b>
            <p>{restricted.message}</p>
            <div className="island-restricted-actions">
              <button type="button" className="island-btn" onClick={() => setOutchainOpen((open) => !open)}>
                {outchainOpen ? '收起官方播放器' : '使用官方 outchain 播放器'}
              </button>
              <a className="island-btn island-btn-ghost" href={restricted.pageUrl || restricted.track?.pageUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={12} /> 官方页面
              </a>
              <button type="button" className="island-btn island-btn-ghost" onClick={() => musicEngine.retry()}><RotateCcw size={12} /> 重试</button>
            </div>
            {outchainOpen && restricted.outchainUrl ? (
              <iframe
                className="island-embed-frame is-outchain"
                src={restricted.outchainUrl}
                title="网易云官方 outchain 播放器"
                allow="autoplay; encrypted-media"
                referrerPolicy="no-referrer"
              />
            ) : null}
            <p className="island-source-note">这是网易云自己的播放器；如果它仍提示登录/版权，说明该曲目需要官方账号，请到网易云客户端收听。</p>
          </div>
        ) : null}

        {track ? (
          <div className={`island-player${music.playing ? ' is-playing' : ''}`}>
            <div className="island-disc-wrap">
              <div className={`island-disc${music.playing ? ' is-spin' : ''}`}>
                {track.cover ? <img src={track.cover} alt="" loading="lazy" /> : <span>{providerLabel(track.source)}</span>}
                <i className="island-disc-hole" />
              </div>
              {music.playing ? <span className="island-disc-arm" aria-hidden="true" /> : null}
            </div>
            <div className="island-player-copy">
              <div className="island-player-title">
                <b title={track.title}>{track.title}</b>
                <span className="browser-chip">{providerLabel(track.source)}</span>
              </div>
              <em>{track.artist || '未知艺人'}{track.album ? ` · ${track.album}` : ''}</em>
              <div className="island-progress">
                <span className="ui-mono">{formatDuration(music.currentTime)}</span>
                <input
                  type="range"
                  min="0"
                  max={Math.max(1, music.duration || Number(track.durationMs || 0) / 1000 || 1)}
                  step="0.5"
                  value={Math.min(music.currentTime, Math.max(0, music.duration || Number(track.durationMs || 0) / 1000 || 1))}
                  onChange={(event) => musicEngine.seek(Number(event.target.value))}
                  aria-label="播放进度"
                />
                <span className="ui-mono">{formatDuration(music.duration || Number(track.durationMs || 0) / 1000)}</span>
              </div>
              <div className="island-player-controls">
                <button type="button" onClick={() => musicEngine.prev()} aria-label="上一首"><SkipBack size={14} /></button>
                <button type="button" className="island-play-main" onClick={() => musicEngine.toggle()} aria-label={music.playing ? '暂停' : '播放'}>
                  {music.loading ? <Loader2 size={14} className="ui-spin" /> : music.playing ? <Pause size={14} /> : <Play size={14} />}
                </button>
                <button type="button" onClick={() => musicEngine.next()} aria-label="下一首"><SkipForward size={14} /></button>
                <button
                  type="button"
                  className={`island-loop${music.loop !== 'off' ? ' is-on' : ''}`}
                  onClick={() => musicEngine.cycleLoop()}
                  title={music.loop === 'one' ? '单曲循环' : music.loop === 'all' ? '列表循环' : '不循环'}
                  aria-label="切换循环模式"
                >
                  <RotateCcw size={12} /><span>{music.loop === 'one' ? '1' : music.loop === 'all' ? '∞' : '–'}</span>
                </button>
              </div>
              <div className="island-volume-line">
                {music.volume === 0 ? <VolumeX size={12} /> : <Volume2 size={12} />}
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={music.volume}
                  onChange={(event) => musicEngine.setVolume(Number(event.target.value))}
                  aria-label="音乐音量"
                />
                <button type="button" className="island-text-btn" onClick={() => musicEngine.clear()}><Trash2 size={11} /> 清空</button>
              </div>
              {music.error && !restricted ? <p className="island-inline-error"><AlertCircle size={11} /> {music.error}</p> : null}
              {track.notice ? <p className="island-inline-note">{track.notice}</p> : null}
            </div>
          </div>
        ) : (
          <p className="island-source-note">还没有正在播放的曲目。导入本地文件、粘贴直链，或搜索网易云。</p>
        )}

        {music.tracks.length > 1 ? (
          <div className="island-queue">
            <div className="island-queue-head"><ListVideo size={11} /> 播放列表 · {music.tracks.length}</div>
            {music.tracks.map((item, index) => (
              <div className={`island-queue-row${index === music.index ? ' is-on' : ''}`} key={item.id}>
                <button type="button" className="island-queue-play" onClick={() => musicEngine.playIndex(index)} aria-label={`播放 ${item.title}`}>
                  {index === music.index && music.playing ? <Pause size={10} /> : <Play size={10} />}
                </button>
                <span className="island-queue-title" title={item.title}>{item.title}</span>
                <span className="island-queue-source">{providerLabel(item.source)}</span>
                <button type="button" className="island-queue-remove" onClick={() => musicEngine.removeTrack(item.id)} aria-label="移除"><Trash2 size={10} /></button>
              </div>
            ))}
          </div>
        ) : null}
      </section>
      <p className="island-sound-foot">
        <FileMusic size={11} /> 环境声用 Web Audio 合成；本地文件只在本机解码；网易云音频由服务端带 Referer/UA 转发，失败会如实显示。
        {onOpenBrowser ? <button type="button" className="island-text-btn" onClick={() => onOpenBrowser('https://music.163.com')}>在浏览器打开网易云</button> : null}
      </p>
    </div>
  )
}