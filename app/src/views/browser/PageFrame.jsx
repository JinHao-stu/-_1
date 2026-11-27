import React from 'react'
import {
  BookOpen, Captions, Compass, ExternalLink, Globe, Loader2, Play, RotateCw, ShieldAlert, Star,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import { IFRAME_SANDBOX, VIDEO_ALLOW, secondsLabel } from '../../lib/browser.js'

function FrameNotice({ tone = 'info', children, action }) {
  return (
    <div className={`browser-frame-notice is-${tone}`} role="status">
      <ShieldAlert size={13} />
      <span>{children}</span>
      {action || null}
    </div>
  )
}

function Home({ favorites, onOpenFavorite }) {
  return (
    <div className="browser-home">
      <div className="browser-home-hero">
        <span className="browser-home-mark"><Compass size={26} /></span>
        <div className="ui-mono browser-home-kicker">COISLE BROWSER · 内置浏览器</div>
        <h2 className="serif-display">把链接留在共屿里看</h2>
        <p>
          在上方地址栏粘贴链接，或从「伴学计划 → 观看」和聊天里的链接一键打开。
          B 站与 YouTube 使用官方播放器；普通网页优先内嵌，站点不允许内嵌时自动切换到阅读模式，
          正文由服务端读取。右侧的 AI 会和你一起看这一页。
        </p>
        <div className="browser-home-rules">
          <span><Play size={12} /> 视频：官方 iframe 播放器</span>
          <span><BookOpen size={12} /> 网页：内嵌失败 → 阅读模式</span>
          <span><Globe size={12} /> 不做代理，不绕过站点限制</span>
        </div>
      </div>
      <div className="browser-home-favs">
        <div className="ui-mono browser-home-favs-head"><Star size={12} /> 收藏</div>
        {favorites.length ? (
          <div className="browser-home-fav-list">
            {favorites.map((item) => (
              <button key={item.url} type="button" className="browser-home-fav" onClick={() => onOpenFavorite(item.url)}>
                <span className="browser-home-fav-dot" aria-hidden="true" />
                <span className="browser-home-fav-copy">
                  <b>{item.title}</b>
                  <em>{item.host}</em>
                </span>
                <ExternalLink size={12} />
              </button>
            ))}
          </div>
        ) : (
          <p className="ui-muted">还没有收藏。打开一个页面后，点地址栏右侧的星标即可收藏。</p>
        )}
      </div>
    </div>
  )
}

function Reader({ tab, readerRef, onReaderRetry, onReaderSelection, onOpenExternal, onSwitchMode }) {
  const source = tab.source || {}
  const canEmbed = tab.kind === 'web'
  return (
    <div className="browser-reader" ref={readerRef} onMouseUp={onReaderSelection}>
      <div className="browser-reader-inner">
        {tab.notice ? <FrameNotice>{tab.notice}</FrameNotice> : null}
        {tab.readerLoading ? (
          <div className="browser-reader-skeleton" role="status" aria-live="polite">
            <Loader2 size={18} className="ui-spin" />
            <div>
              <b>正在用服务端读取正文…</b>
              <p className="ui-muted">第三方页面不会在我们的域里执行脚本；读到正文后会显示在这里。</p>
            </div>
          </div>
        ) : tab.error ? (
          <div className="browser-reader-empty">
            <ShieldAlert size={20} />
            <b>没能读取这一页</b>
            <p className="ui-muted">{tab.error}</p>
            <div className="ui-row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
              <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={onReaderRetry}><RotateCw size={12} /> 重试</button>
              <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={onOpenExternal}><ExternalLink size={12} /> 在系统浏览器打开</button>
            </div>
          </div>
        ) : (
          <>
            <header className="browser-reader-head">
              <div className="ui-mono browser-reader-kicker">
                <BookOpen size={12} /> 阅读模式 · {source.siteName || tab.host || '网页'}
              </div>
              <h1>{source.title || tab.title || tab.url}</h1>
              <div className="browser-reader-meta">
                <span>{source.chars ? `正文 ${source.chars} 字` : '正文已读取'}</span>
                <span className="browser-reader-url">{source.finalUrl || tab.url}</span>
                {canEmbed ? (
                  <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onSwitchMode('embed')}>
                    尝试内嵌原网页
                  </button>
                ) : null}
                <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}>
                  <ExternalLink size={11} /> 系统浏览器
                </button>
              </div>
            </header>
            {source.description ? <p className="browser-reader-desc">{source.description}</p> : null}
            <div className="browser-reader-text">
              <Markdown text={String(source.text || '').slice(0, 200000) || '这一页没有可显示的正文。'} />
            </div>
            <div className="browser-reader-tip">选中一段文字，右侧「解释选中段落」会把它交给 AI；检查点也可以点击定位到这里。</div>
          </>
        )}
      </div>
    </div>
  )
}

function Video({ tab, onFrameLoad, onOpenExternal }) {
  const media = tab.media || {}
  const transcriptLines = Array.isArray(media.transcriptLines) ? media.transcriptLines.length : 0
  const rawDescription = String(media.description || '').trim()
  const usableDescription = rawDescription && !/^[-—–·.\s]+$/.test(rawDescription) ? rawDescription : ''
  return (
    <div className="browser-video">
      <div className="browser-video-stage">
        {tab.loading ? (
          <div className="browser-stage-loading" role="status"><Loader2 size={18} className="ui-spin" /> 正在载入官方播放器…</div>
        ) : null}
        <iframe
          key={`${tab.id}-${tab.frameKey}`}
          className="browser-frame"
          src={tab.embedUrl || tab.url}
          title={tab.title || (tab.kind === 'bilibili' ? '哔哩哔哩播放器' : 'YouTube 播放器')}
          sandbox={IFRAME_SANDBOX}
          allow={VIDEO_ALLOW}
          allowFullScreen
          referrerPolicy="no-referrer"
          onLoad={() => onFrameLoad(tab.id)}
        />
      </div>
      <div className="browser-video-meta">
        {tab.readerLoading ? (
          <div className="browser-video-meta-loading"><Loader2 size={14} className="ui-spin" /> 正在读取标题、简介与字幕…</div>
        ) : (
          <>
            <div className="browser-video-title-row">
              <b>{tab.title || media.title || '视频'}</b>
              <span className="browser-chip">{tab.kind === 'bilibili' ? '哔哩哔哩' : 'YouTube'} · 官方播放器</span>
              {media.durationSeconds ? <span className="browser-chip">{secondsLabel(media.durationSeconds)}</span> : null}
            </div>
            <div className="browser-video-byline">
              {media.author ? <span>{media.author}</span> : <span className="ui-muted">作者未读取</span>}
              {media.transcriptAvailable ? (
                <span className="browser-chip is-ok"><Captions size={11} /> 字幕 {media.transcriptLanguage || '自动'} · {transcriptLines} 行</span>
              ) : (
                <span className="browser-chip is-warn"><Captions size={11} /> 无可用字幕</span>
              )}
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}><ExternalLink size={11} /> 系统浏览器</button>
            </div>
            <p className="browser-video-desc">
              {usableDescription || (tab.metaError ? `简介读取失败：${tab.metaError}` : '没有读到简介。可以照常观看，AI 只会依据标题与你的问题回答。')}
            </p>
            {!media.transcriptAvailable && media.transcriptNotice ? (
              <p className="browser-video-note">{String(media.transcriptNotice).slice(0, 220)}</p>
            ) : null}
            {tab.notice ? <FrameNotice tone="ok">{tab.notice}</FrameNotice> : null}
          </>
        )}
      </div>
    </div>
  )
}

function Pdf({ tab, onFrameLoad, onOpenExternal }) {
  return (
    <div className="browser-embed-wrap">
      <iframe
        key={`${tab.id}-${tab.frameKey}`}
        className="browser-frame"
        src={tab.url}
        title={tab.title || 'PDF'}
        sandbox={IFRAME_SANDBOX}
        referrerPolicy="no-referrer"
        onLoad={() => onFrameLoad(tab.id)}
      />
      <FrameNotice action={<button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}>在系统浏览器打开</button>}>
        PDF 由浏览器内置阅读器显示；若这里是空白，说明该站点拒绝内嵌，请改用系统浏览器。
      </FrameNotice>
    </div>
  )
}

function Web({ tab, onFrameLoad, onOpenExternal, onSwitchMode }) {
  return (
    <div className="browser-embed-wrap">
      {tab.loading ? (
        <div className="browser-stage-loading" role="status"><Loader2 size={18} className="ui-spin" /> 正在加载网页…</div>
      ) : null}
      <iframe
        key={`${tab.id}-${tab.frameKey}`}
        className="browser-frame"
        src={tab.url}
        title={tab.title || tab.host || '网页'}
        sandbox={IFRAME_SANDBOX}
        referrerPolicy="no-referrer"
        allow="fullscreen"
        onLoad={() => onFrameLoad(tab.id)}
      />
      <div className="browser-embed-hint">
        <span>页面空白？该站点可能不允许内嵌。</span>
        <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={() => onSwitchMode('reader')}>切换阅读模式</button>
        <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}><ExternalLink size={11} /> 系统浏览器</button>
      </div>
    </div>
  )
}

export default function PageFrame({
  tab, readerRef, favorites = [], onOpenFavorite, onFrameLoad, onSwitchMode,
  onReaderRetry, onReaderSelection, onOpenExternal,
}) {
  if (!tab || !tab.url) return <Home favorites={favorites} onOpenFavorite={onOpenFavorite} />
  if (tab.mode === 'reader') {
    return (
      <Reader
        tab={tab}
        readerRef={readerRef}
        onReaderRetry={onReaderRetry}
        onReaderSelection={onReaderSelection}
        onOpenExternal={onOpenExternal}
        onSwitchMode={onSwitchMode}
      />
    )
  }
  if (tab.kind === 'pdf') return <Pdf tab={tab} onFrameLoad={onFrameLoad} onOpenExternal={onOpenExternal} />
  if (tab.kind === 'bilibili' || tab.kind === 'youtube') {
    return <Video tab={tab} onFrameLoad={onFrameLoad} onOpenExternal={onOpenExternal} />
  }
  return <Web tab={tab} onFrameLoad={onFrameLoad} onOpenExternal={onOpenExternal} onSwitchMode={onSwitchMode} />
}