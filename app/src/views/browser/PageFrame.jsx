import React from 'react'
import {
  BookOpen, Captions, Compass, ExternalLink, Globe, Loader2, Play, RotateCw, ShieldAlert, Star, X,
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

// 底部细条：只在 iframe 确实超时、或视频播放器可能加载失败时出现；
// 放在页面区下方而不是盖在内容上，并且可以关闭。
function HintBar({ children, onDismiss, actions }) {
  return (
    <div className="browser-hintbar" role="status">
      <ShieldAlert size={13} />
      <span>{children}</span>
      <div className="browser-hintbar-actions">{actions}</div>
      {onDismiss ? (
        <button type="button" className="browser-hintbar-close" onClick={onDismiss} aria-label="关闭提示">
          <X size={11} />
        </button>
      ) : null}
    </div>
  )
}

function FrameSkeleton({ label }) {
  return (
    <div className="browser-frame-skeleton" role="status" aria-live="polite">
      <div className="browser-skeleton-bar is-title" />
      <div className="browser-skeleton-bar" />
      <div className="browser-skeleton-bar is-short" />
      <div className="browser-skeleton-block" />
      <span className="browser-skeleton-label"><Loader2 size={13} className="ui-spin" /> {label}</span>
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
          正文由服务端读取。右侧的 AI 会在你打开时和你一起看这一页。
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
            <p className="browser-reader-url">{source.finalUrl || tab.url}</p>
            <div className="ui-row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
              <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={onReaderRetry}><RotateCw size={12} /> 重试</button>
              {canEmbed ? (
                <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={() => onSwitchMode('embed')}>
                  回到内嵌页面
                </button>
              ) : null}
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

function Video({
  tab, onFrameLoad, onOpenExternal, onDismissHint, onSelectPage, onSwitchPlayer, onReload, onChangeVideo,
}) {
  const media = tab.media || {}
  const transcriptLines = Array.isArray(media.transcriptLines) ? media.transcriptLines.length : 0
  const rawDescription = String(media.description || '').trim()
  const usableDescription = rawDescription && !/^[-—–·.\s]+$/.test(rawDescription) ? rawDescription : ''
  const pages = Array.isArray(media.pages) ? media.pages : []
  const currentPage = Math.max(1, Number(tab.video?.page) || 1)
  const canUseAid = Boolean(media.aid && (media.cid || pages.length))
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
      {tab.frameHint ? (
        <HintBar
          onDismiss={onDismissHint}
          actions={(
            <>
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onReload}><RotateCw size={11} /> 重新加载</button>
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}><ExternalLink size={11} /> 系统浏览器</button>
            </>
          )}
        >
          {tab.frameHint}
        </HintBar>
      ) : null}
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
                <span className="browser-chip is-warn"><Captions size={11} /> 无字幕（可在伴看里粘贴字幕/转写）</span>
              )}
            </div>
            {/* 播放器画面在跨域 iframe 里，读不到错误页；所以把可操作项固定放在播放器下方。 */}
            <div className="browser-video-actions">
              <span className="browser-video-actions-label">播放器打不开？</span>
              {media.error ? (
                <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={onChangeVideo}>
                  <Compass size={11} /> 换一个视频
                </button>
              ) : null}
              <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={onOpenExternal}>
                <ExternalLink size={11} /> 在系统浏览器打开
              </button>
              {pages.length > 1 ? (
                <label className="browser-page-select">
                  <span>分P</span>
                  <select value={currentPage} onChange={(event) => onSelectPage?.(Number(event.target.value))} aria-label="选择分P">
                    {pages.map((page) => (
                      <option key={`${page.page}-${page.cid || ''}`} value={page.page}>
                        {page.page}. {page.title || '未命名'}{page.durationSeconds ? `（${secondsLabel(page.durationSeconds)}）` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {canUseAid ? (
                <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onSwitchPlayer?.()}>
                  换用 {tab.playerVariant === 'aid' ? 'bvid' : 'aid/cid'} 播放器
                </button>
              ) : null}
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onReload}><RotateCw size={11} /> 重新加载</button>
            </div>
            {media.error ? (
              <p className="browser-video-note">
                B 站没有返回这个视频的信息：{String(media.error).slice(0, 140)}。视频可能已失效、被下架或限制播放；
                播放器里出现的「视频链接失效 / 内容不和谐」是 B 站自己的提示，不代表本站拒绝内嵌。可以换一个视频、在系统浏览器确认，或重新加载。
              </p>
            ) : null}
            <p className="browser-video-desc">
              {usableDescription || (tab.metaError ? `简介读取失败：${tab.metaError}` : '没有读到简介。可以照常观看，AI 只会依据标题与你的问题回答。')}
            </p>
            {!media.transcriptAvailable && !media.error && media.transcriptNotice ? (
              <p className="browser-video-note">{String(media.transcriptNotice).slice(0, 220)}</p>
            ) : null}
            {tab.notice ? <FrameNotice tone="ok">{tab.notice}</FrameNotice> : null}
          </>
        )}
      </div>
    </div>
  )
}

function Pdf({ tab, onFrameLoad, onOpenExternal, onDismissHint, onSwitchMode }) {
  return (
    <div className="browser-web">
      <div className="browser-web-stage">
        <iframe
          key={`${tab.id}-${tab.frameKey}`}
          className="browser-frame"
          src={tab.url}
          title={tab.title || 'PDF'}
          sandbox={IFRAME_SANDBOX}
          referrerPolicy="no-referrer"
          onLoad={() => onFrameLoad(tab.id)}
        />
      </div>
      {tab.frameHint ? (
        <HintBar
          onDismiss={onDismissHint}
          actions={(
            <>
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onSwitchMode('reader')}>阅读模式</button>
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}><ExternalLink size={11} /> 系统浏览器</button>
            </>
          )}
        >
          {tab.frameHint}
        </HintBar>
      ) : tab.error ? (
        <HintBar
          onDismiss={onDismissHint}
          actions={<button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}><ExternalLink size={11} /> 系统浏览器</button>}
        >
          {tab.error}
        </HintBar>
      ) : null}
    </div>
  )
}

function Web({ tab, onFrameLoad, onOpenExternal, onSwitchMode, onDismissHint }) {
  return (
    <div className="browser-web">
      <div className="browser-web-stage">
        {tab.loading ? <FrameSkeleton label="正在加载网页…" /> : null}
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
      </div>
      {tab.frameHint ? (
        <HintBar
          onDismiss={onDismissHint}
          actions={(
            <>
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onSwitchMode('reader')}>改用阅读模式</button>
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenExternal}><ExternalLink size={11} /> 系统浏览器</button>
            </>
          )}
        >
          {tab.frameHint}
        </HintBar>
      ) : null}
    </div>
  )
}

export default function PageFrame({
  tab, readerRef, favorites = [], onOpenFavorite, onFrameLoad, onSwitchMode,
  onReaderRetry, onReaderSelection, onOpenExternal, onDismissHint, onSelectPage,
  onSwitchPlayer, onReload, onChangeVideo,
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
  if (tab.kind === 'pdf') {
    return <Pdf tab={tab} onFrameLoad={onFrameLoad} onOpenExternal={onOpenExternal} onDismissHint={onDismissHint} onSwitchMode={onSwitchMode} />
  }
  if (tab.kind === 'bilibili' || tab.kind === 'youtube') {
    return (
      <Video
        tab={tab}
        onFrameLoad={onFrameLoad}
        onOpenExternal={onOpenExternal}
        onDismissHint={onDismissHint}
        onSelectPage={onSelectPage}
        onSwitchPlayer={onSwitchPlayer}
        onReload={onReload}
        onChangeVideo={onChangeVideo}
      />
    )
  }
  return <Web tab={tab} onFrameLoad={onFrameLoad} onOpenExternal={onOpenExternal} onSwitchMode={onSwitchMode} onDismissHint={onDismissHint} />
}