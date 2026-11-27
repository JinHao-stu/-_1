import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, ChevronDown, Compass, ExternalLink, PanelRightClose, PanelRightOpen,
  Plus, RotateCw, Star, X,
} from 'lucide-react'
import PageFrame from './PageFrame.jsx'
import CompanionPanel from './CompanionPanel.jsx'
import { useApp } from '../../lib/app-context.jsx'
import { readUrlApi } from '../../lib/api.js'
import { collectImportedVideos } from '../../lib/plan-import.js'
import {
  MAX_TABS, classifyUrl, embedUrlFor, highlightQuote, hostOf, isLikelyBlocked, isRememberedBlocked,
  loadFavorites, matchVideoNote, normalizeUrl, rememberBlockedHost, sameVideoUrl, saveFavorites,
  secondsLabel, selectionInside,
} from '../../lib/browser.js'
import { useToast } from '../shared.js'
import './browser.css'

function blankTab() {
  return {
    id: `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    url: '',
    host: '',
    kind: 'home',
    video: null,
    embedUrl: '',
    mode: 'embed',
    title: '新标签页',
    loading: false,
    readerLoading: false,
    error: '',
    metaError: '',
    notice: '',
    source: null,
    media: null,
    frameKey: 0,
    history: [],
    hidx: -1,
  }
}

const MOBILE_QUERY = '(max-width: 760px)'

export default function BrowserView({ payload, onConsumePayload, onNavigate }) {
  const { notes } = useApp()
  const [tabs, setTabs] = useState(() => [blankTab()])
  const [activeId, setActiveId] = useState(() => tabs[0].id)
  const [address, setAddress] = useState('')
  const [favorites, setFavorites] = useState(() => loadFavorites())
  const [favOpen, setFavOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(true)
  const [selectedText, setSelectedText] = useState('')
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches)
  const [mobilePane, setMobilePane] = useState('page')
  const [toast, showToast] = useToast()

  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const readerRef = useRef(null)
  const readerTokens = useRef(new Map())
  const readerCache = useRef(new Map())
  const watchdogs = useRef(new Map())

  const active = tabs.find((tab) => tab.id === activeId) || tabs[0]

  useEffect(() => {
    setAddress(active?.url || '')
  }, [active?.id, active?.url])

  useEffect(() => {
    setSelectedText('')
  }, [active?.url])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const mq = window.matchMedia(MOBILE_QUERY)
    const read = () => setIsMobile(mq.matches)
    read()
    mq.addEventListener('change', read)
    return () => mq.removeEventListener('change', read)
  }, [])

  useEffect(() => () => {
    for (const timer of watchdogs.current.values()) clearTimeout(timer)
    watchdogs.current.clear()
  }, [])

  const patchTab = useCallback((id, patch) => {
    setTabs((prev) => prev.map((tab) => (
      tab.id === id ? { ...tab, ...(typeof patch === 'function' ? patch(tab) : patch) } : tab
    )))
  }, [])

  const clearWatchdog = useCallback((tabId) => {
    const timer = watchdogs.current.get(tabId)
    if (timer) clearTimeout(timer)
    watchdogs.current.delete(tabId)
  }, [])

  const armWatchdog = useCallback((tabId, url, host) => {
    clearWatchdog(tabId)
    const timer = window.setTimeout(() => {
      const current = tabsRef.current.find((tab) => tab.id === tabId)
      if (!current || current.url !== url || current.mode !== 'embed' || !current.loading) return
      rememberBlockedHost(host)
      patchTab(tabId, {
        mode: 'reader',
        loading: false,
        notice: `「${host || '该站点'}」不允许内嵌或加载超时，已自动切换到阅读模式；正文由 COISLE 服务端读取。`,
      })
    }, 6000)
    watchdogs.current.set(tabId, timer)
  }, [clearWatchdog, patchTab])

  const loadReader = useCallback(async (tabId, url, { fresh = false } = {}) => {
    const token = (readerTokens.current.get(tabId) || 0) + 1
    readerTokens.current.set(tabId, token)
    patchTab(tabId, { readerLoading: true, metaError: '', error: '' })
    if (fresh) readerCache.current.delete(url)
    let data = readerCache.current.get(url)
    if (!data) {
      try {
        data = await readUrlApi(url)
        if (readerCache.current.size > 24) readerCache.current.clear()
        readerCache.current.set(url, data)
      } catch (error) {
        data = { __error: String(error?.message || '读取网页失败').slice(0, 220), __code: error?.code || '' }
      }
    }
    if (readerTokens.current.get(tabId) !== token) return
    if (data.__error) {
      patchTab(tabId, (tab) => ({
        readerLoading: false,
        metaError: data.__error,
        loading: false,
        ...(tab.mode === 'reader'
          ? { error: tab.kind === 'shortlink' ? `短链接没能解析：${data.__error}` : data.__error }
          : {}),
      }))
      return
    }
    const source = data?.source || {}
    const media = data?.media || null
    patchTab(tabId, (tab) => {
      let next = {
        ...tab,
        source,
        media,
        readerLoading: false,
        metaError: '',
        title: source.title || media?.title || tab.title,
      }
      if (tab.kind === 'shortlink' && media?.platform && (media.videoId || media.canonicalUrl)) {
        const canonical = media.canonicalUrl || (media.platform === 'bilibili'
          ? `https://www.bilibili.com/video/${media.videoId}`
          : `https://www.youtube.com/watch?v=${media.videoId}`)
        const info = classifyUrl(canonical)
        if (info.kind === 'bilibili' || info.kind === 'youtube') {
          next = {
            ...next,
            kind: info.kind,
            video: info.video,
            embedUrl: embedUrlFor(info.kind, info.video, canonical),
            mode: 'embed',
            notice: '短链接已解析为视频，正在使用官方播放器。',
            loading: true,
            error: '',
            frameKey: tab.frameKey + 1,
            history: tab.hidx >= 0 ? tab.history.map((item, index) => (index === tab.hidx ? canonical : item)) : tab.history,
          }
        }
      }
      if (next.mode === 'reader' && !String(source.text || '').trim() && !media) {
        next.error = '这个页面没有可读正文；可在系统浏览器打开。'
      }
      return next
    })
  }, [patchTab])

  const openUrl = useCallback((tabId, raw, { push = true, hidx = null } = {}) => {
    const url = normalizeUrl(raw)
    if (!url) { showToast('只支持 http(s) 链接，请检查地址', 'warn'); return }
    const info = classifyUrl(url)
    const host = hostOf(url)
    const blocked = info.kind === 'web' && (isLikelyBlocked(url) || isRememberedBlocked(host))
    const shortlink = info.kind === 'shortlink'
    const mode = blocked || shortlink ? 'reader' : 'embed'
    const embedUrl = info.kind === 'bilibili' || info.kind === 'youtube'
      ? embedUrlFor(info.kind, info.video, url)
      : url
    const baseTitle = info.kind === 'bilibili' ? 'B 站视频' : info.kind === 'youtube' ? 'YouTube 视频' : host || '新标签页'
    setTabs((prev) => prev.map((tab) => {
      if (tab.id !== tabId) return tab
      let history = tab.history
      let index = tab.hidx
      if (hidx != null && hidx >= 0 && hidx < tab.history.length) {
        index = hidx
      } else if (push) {
        history = [...tab.history.slice(0, tab.hidx + 1), url]
        index = history.length - 1
      }
      return {
        ...tab,
        url,
        host,
        kind: info.kind,
        video: info.video || null,
        embedUrl,
        mode,
        notice: blocked ? `「${host}」通常不允许内嵌，已直接使用阅读模式；正文由 COISLE 服务端读取。` : '',
        title: baseTitle,
        loading: mode === 'embed',
        readerLoading: true,
        error: '',
        metaError: '',
        source: null,
        media: null,
        frameKey: tab.frameKey + 1,
        history,
        hidx: index,
      }
    }))
    loadReader(tabId, url)
    if (info.kind === 'web') armWatchdog(tabId, url, host)
    else clearWatchdog(tabId)
  }, [armWatchdog, clearWatchdog, loadReader, showToast])

  const addTab = useCallback((raw = '') => {
    if (tabsRef.current.length >= MAX_TABS) {
      showToast(`最多同时打开 ${MAX_TABS} 个标签页`, 'warn')
      return
    }
    const tab = blankTab()
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
    setMobilePane('page')
    if (raw) openUrl(tab.id, raw)
  }, [openUrl, showToast])

  const openSmart = useCallback((raw) => {
    const current = tabsRef.current
    const currentTab = current.find((tab) => tab.id === activeIdRef.current)
    if (!currentTab || !currentTab.url) {
      openUrl(currentTab?.id || current[0].id, raw)
      return
    }
    if (current.length < MAX_TABS) {
      const tab = blankTab()
      setTabs((prev) => [...prev, tab])
      setActiveId(tab.id)
      openUrl(tab.id, raw)
    } else {
      openUrl(currentTab.id, raw)
    }
  }, [openUrl])

  const closeTab = useCallback((id) => {
    clearWatchdog(id)
    const current = tabsRef.current
    if (current.length === 1) {
      const tab = blankTab()
      setTabs([tab])
      setActiveId(tab.id)
      return
    }
    const index = current.findIndex((tab) => tab.id === id)
    const next = current.filter((tab) => tab.id !== id)
    setTabs(next)
    if (activeIdRef.current === id) setActiveId((next[Math.max(0, index - 1)] || next[0]).id)
  }, [clearWatchdog])

  const navigateHistory = useCallback((direction) => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab) return
    const target = tab.hidx + direction
    if (target < 0 || target >= tab.history.length) return
    openUrl(tab.id, tab.history[target], { push: false, hidx: target })
  }, [openUrl])

  const reload = useCallback(() => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab?.url) return
    if (tab.mode === 'reader' || tab.kind === 'shortlink') {
      loadReader(tab.id, tab.url, { fresh: true })
      return
    }
    patchTab(tab.id, { frameKey: tab.frameKey + 1, loading: true })
    if (tab.kind === 'web') armWatchdog(tab.id, tab.url, tab.host)
  }, [armWatchdog, loadReader, patchTab])

  const switchMode = useCallback((tabId, mode) => {
    const tab = tabsRef.current.find((item) => item.id === tabId)
    if (!tab?.url) return
    patchTab(tabId, {
      mode,
      error: '',
      notice: mode === 'reader'
        ? '已切换到阅读模式：正文由 COISLE 服务端读取，第三方脚本不会在我们的页面里运行。'
        : '',
      loading: mode === 'embed',
      frameKey: tab.frameKey + 1,
    })
    if (mode === 'reader' && !String(tab.source?.text || '').trim() && !tab.readerLoading) {
      loadReader(tabId, tab.url)
    }
    if (mode === 'embed' && tab.kind === 'web') armWatchdog(tabId, tab.url, tab.host)
  }, [armWatchdog, loadReader, patchTab])

  const seek = useCallback((seconds) => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab?.video) return
    const nextEmbed = embedUrlFor(tab.kind, tab.video, tab.url, seconds)
    patchTab(tab.id, { embedUrl: nextEmbed, frameKey: tab.frameKey + 1, loading: true })
    showToast(`已跳到 ${secondsLabel(seconds)}`, 'success')
  }, [patchTab, showToast])

  const highlight = useCallback((quote) => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab || !quote) return
    const apply = () => {
      const element = readerRef.current
      if (!element) {
        showToast('正文还没有显示出来，请稍后再点一次', 'info')
        return
      }
      const found = highlightQuote(element, quote)
      showToast(found ? '已在正文中高亮对应段落' : '正文里没有找到这段原文（可能已被改写）', found ? 'success' : 'info')
    }
    if (tab.mode !== 'reader') {
      patchTab(tab.id, { mode: 'reader', notice: '已切换到阅读模式并定位检查点；第三方脚本不会在我们的页面里运行。' })
      if (!String(tab.source?.text || '').trim()) loadReader(tab.id, tab.url)
      window.setTimeout(apply, 180)
    } else {
      apply()
    }
  }, [loadReader, patchTab, showToast])

  const readSelection = useCallback(() => selectionInside(readerRef.current), [])
  const clearSelection = useCallback(() => {
    try { window.getSelection()?.removeAllRanges() } catch { /* ignore */ }
    setSelectedText('')
  }, [])

  const openExternal = useCallback((tab) => {
    if (!tab?.url) return
    window.open(tab.url, '_blank', 'noopener,noreferrer')
  }, [])

  const toggleFavorite = useCallback(() => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab?.url) { showToast('先打开一个页面再收藏', 'info'); return }
    const exists = favorites.find((item) => sameVideoUrl(item.url, tab.url))
    const next = exists
      ? favorites.filter((item) => !sameVideoUrl(item.url, tab.url))
      : [{ url: tab.url, title: tab.title || hostOf(tab.url), host: hostOf(tab.url), addedAt: Date.now() }, ...favorites].slice(0, 40)
    setFavorites(next)
    saveFavorites(next)
    showToast(exists ? '已取消收藏' : '已收藏当前页面', exists ? 'info' : 'success')
  }, [favorites, showToast])

  const removeFavorite = useCallback((url) => {
    const next = favorites.filter((item) => item.url !== url)
    setFavorites(next)
    saveFavorites(next)
  }, [favorites])

  useEffect(() => {
    const target = payload?.url
    if (!target) return
    openSmart(String(target))
    onConsumePayload?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  const importedVideos = useMemo(() => collectImportedVideos(notes), [notes])
  const videoNote = useMemo(() => (
    active?.video ? matchVideoNote(importedVideos, active.url, active.video) : null
  ), [importedVideos, active?.url, active?.video])

  const isFavorite = Boolean(active?.url) && favorites.some((item) => sameVideoUrl(item.url, active.url))
  const showCompanion = isMobile ? mobilePane === 'companion' : panelOpen

  const tabLabel = (tab) => tab.title || tab.host || '新标签页'
  const tabMark = (tab) => {
    if (!tab.url) return <Compass size={11} />
    if (tab.kind === 'bilibili') return <span className="browser-tab-glyph">B</span>
    if (tab.kind === 'youtube') return <span className="browser-tab-glyph">YT</span>
    if (tab.kind === 'pdf') return <span className="browser-tab-glyph">PDF</span>
    if (tab.mode === 'reader') return <span className="browser-tab-glyph">读</span>
    return <span className="browser-tab-glyph">{(tab.host || 'W').slice(0, 1).toUpperCase()}</span>
  }
  const addressMark = active?.kind === 'bilibili' ? 'B站'
    : active?.kind === 'youtube' ? 'YT'
      : active?.kind === 'pdf' ? 'PDF'
        : active?.mode === 'reader' ? '读' : ''

  return (
    <div className={`browser-view${showCompanion ? ' is-companion-open' : ''}${isMobile ? ` is-mobile pane-${mobilePane}` : ''}`}>
      <div className="browser-shell glass">
        <div className="browser-tabs" role="tablist" aria-label="浏览器标签页">
          <button type="button" className="browser-brand" onClick={() => addTab()} title="新标签页" aria-label="新标签页">
            <Compass size={14} />
          </button>
          <div className="browser-tab-strip">
            {tabs.map((tab) => (
              <div key={tab.id} className={`browser-tab${tab.id === activeId ? ' is-on' : ''}`} role="tab" aria-selected={tab.id === activeId}>
                <button type="button" className="browser-tab-main" onClick={() => setActiveId(tab.id)} title={tab.title || tab.url || '新标签页'}>
                  {tabMark(tab)}
                  <span className="browser-tab-title">{tabLabel(tab)}</span>
                </button>
                <button type="button" className="browser-tab-close" onClick={() => closeTab(tab.id)} aria-label="关闭标签页">
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="browser-new-tab"
            onClick={() => addTab()}
            disabled={tabs.length >= MAX_TABS}
            title={`新标签页（最多 ${MAX_TABS} 个）`}
            aria-label="新标签页"
          >
            <Plus size={13} />
          </button>
        </div>

        <div className="browser-bar">
          <div className="browser-nav-group">
            <button type="button" className="browser-icon-btn" onClick={() => navigateHistory(-1)} disabled={!active?.hidx} title="后退" aria-label="后退">
              <ArrowLeft size={14} />
            </button>
            <button
              type="button"
              className="browser-icon-btn"
              onClick={() => navigateHistory(1)}
              disabled={!active || active.hidx >= active.history.length - 1}
              title="前进"
              aria-label="前进"
            >
              <ArrowRight size={14} />
            </button>
            <button type="button" className="browser-icon-btn" onClick={reload} disabled={!active?.url} title="刷新" aria-label="刷新">
              <RotateCw size={13} className={active?.loading ? 'ui-spin' : undefined} />
            </button>
          </div>

          <form className="browser-address-wrap" onSubmit={(event) => { event.preventDefault(); if (address.trim()) openUrl(activeIdRef.current, address) }}>
            <span className="browser-addr-mark" aria-hidden="true">{active?.readerLoading ? <span className="browser-addr-pulse" /> : (addressMark || <Compass size={11} />)}</span>
            <input
              className="browser-address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="输入网址，例如 bilibili.com/video/BV…"
              aria-label="地址栏"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {address ? (
              <button type="button" className="browser-addr-clear" onClick={() => setAddress('')} aria-label="清空地址栏">
                <X size={11} />
              </button>
            ) : null}
          </form>

          <div className="browser-actions">
            <button
              type="button"
              className={`browser-icon-btn${isFavorite ? ' is-on' : ''}`}
              onClick={toggleFavorite}
              title={isFavorite ? '取消收藏' : '收藏当前页面'}
              aria-label={isFavorite ? '取消收藏' : '收藏当前页面'}
              disabled={!active?.url}
            >
              <Star size={14} fill={isFavorite ? 'currentColor' : 'none'} />
            </button>
            <div className="browser-fav-wrap">
              <button type="button" className="browser-icon-btn browser-fav-toggle" onClick={() => setFavOpen((open) => !open)} title="收藏夹" aria-label="收藏夹">
                <ChevronDown size={12} />
              </button>
              {favOpen ? (
                <>
                  <button type="button" className="browser-fav-scrim" onClick={() => setFavOpen(false)} aria-label="关闭收藏夹" />
                  <div className="browser-fav-pop">
                    <div className="browser-fav-pop-head">收藏夹 · {favorites.length}</div>
                    {favorites.length ? favorites.map((item) => (
                      <div className="browser-fav-row" key={item.url}>
                        <button type="button" className="browser-fav-open" onClick={() => { setFavOpen(false); openSmart(item.url) }}>
                          <b>{item.title}</b>
                          <em>{item.host}</em>
                        </button>
                        <button type="button" className="browser-fav-remove" onClick={() => removeFavorite(item.url)} aria-label="移除收藏">
                          <X size={10} />
                        </button>
                      </div>
                    )) : <p className="browser-fav-empty">还没有收藏</p>}
                  </div>
                </>
              ) : null}
            </div>
            <button type="button" className="browser-icon-btn" onClick={() => openExternal(active)} disabled={!active?.url} title="在系统浏览器打开" aria-label="在系统浏览器打开">
              <ExternalLink size={14} />
            </button>
            {!isMobile ? (
              <button
                type="button"
                className={`browser-icon-btn${panelOpen ? ' is-on' : ''}`}
                onClick={() => setPanelOpen((open) => !open)}
                title={panelOpen ? '收起伴看' : '展开伴看'}
                aria-label={panelOpen ? '收起伴看' : '展开伴看'}
              >
                {panelOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
              </button>
            ) : null}
          </div>
        </div>

        {isMobile ? (
          <div className="browser-mobile-switch" role="tablist" aria-label="页面与伴看">
            <button type="button" role="tab" aria-selected={mobilePane === 'page'} className={mobilePane === 'page' ? 'is-on' : ''} onClick={() => setMobilePane('page')}>页面</button>
            <button type="button" role="tab" aria-selected={mobilePane === 'companion'} className={mobilePane === 'companion' ? 'is-on' : ''} onClick={() => setMobilePane('companion')}>伴看</button>
          </div>
        ) : null}

        <div className="browser-body">
          <PageFrame
            tab={active}
            readerRef={readerRef}
            favorites={favorites}
            onOpenFavorite={(url) => openSmart(url)}
            onFrameLoad={(tabId) => { clearWatchdog(tabId); patchTab(tabId, { loading: false }) }}
            onSwitchMode={(mode) => switchMode(active.id, mode)}
            onReaderRetry={() => loadReader(active.id, active.url, { fresh: true })}
            onReaderSelection={() => setSelectedText(readSelection())}
            onOpenExternal={() => openExternal(active)}
          />
        </div>
      </div>

      {showCompanion ? (
        <CompanionPanel
          tab={active}
          videoNote={videoNote}
          selectedText={selectedText}
          getSelection={readSelection}
          onClearSelection={clearSelection}
          onHighlight={highlight}
          onSeek={seek}
          onOpenExternal={() => openExternal(active)}
          onCollapse={() => {
            if (isMobile) setMobilePane('page')
            else setPanelOpen(false)
          }}
          isMobile={isMobile}
          showToast={showToast}
        />
      ) : null}

      {toast ? (
        <div className={`browser-toast is-${toast.tone}`} role="status" aria-live="polite">{toast.text}</div>
      ) : null}
    </div>
  )
}