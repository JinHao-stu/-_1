import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, ChevronDown, Compass, ExternalLink, PanelRightClose, Plus, RotateCw, Sparkles, Star, X,
} from 'lucide-react'
import PageFrame from './PageFrame.jsx'
import CompanionPanel from './CompanionPanel.jsx'
import { useApp } from '../../lib/app-context.jsx'
import { readUrlApi } from '../../lib/api.js'
import { collectImportedVideos } from '../../lib/plan-import.js'
import {
  MAX_TABS, classifyUrl, embedUrlFor, highlightQuote, hostOf, isLikelyBlocked,
  loadFavorites, matchVideoNote, normalizeUrl, resolveBrowserInput, sameVideoUrl, saveFavorites,
  secondsLabel, selectionInside, watchUrlFor,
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
    frameHint: '',
    playerVariant: 'bvid',
    playerVariantLocked: false,
    forceEmbed: false,
    history: [],
    hidx: -1,
  }
}

function readerFailureText(error, url) {
  const code = String(error?.code || '')
  const raw = String(error?.message || '').trim()
  const host = hostOf(url) || '该站点'
  if (code === 'OFFLINE') return '本地/云端服务没有连上，暂时无法用服务端读取正文。可以稍后重试，或先在系统浏览器打开。'
  if (code === 'PRIVATE_ADDRESS') {
    return '服务端拒绝读取：该域名被解析到私网或保留地址。若本机使用 Clash/Surge 的 fake-IP，请确认打开的是普通公网 HTTPS 链接。'
  }
  if (code === 'DNS_FAILED') return `域名解析失败：${host} 没有返回 DNS 记录。请检查拼写或网络。`
  if (code === 'INVALID_URL' || code === 'INVALID_SCHEME' || code === 'CREDENTIALS_IN_URL') {
    return `链接格式不被读取接口接受：${raw || '只支持 http(s) 且不能带账号密码'}。`
  }
  if (code === 'UNSUPPORTED_CONTENT_TYPE') return '这个链接不是网页文本（可能是 PDF、图片或下载文件）。请用系统浏览器打开。'
  if (code === 'EMPTY_CONTENT') return '服务端读到了页面，但没有可显示的正文（可能需要登录或由脚本渲染）。'
  if (code === 'READ_FAILED') {
    const status = raw.match(/HTTP\s*(\d{3})/i)?.[1]
    return status
      ? `${host} 返回 HTTP ${status}，可能需要登录、验证码，或站点拒绝服务端读取。`
      : `服务端读取失败：${raw || '站点没有返回可读内容'}。`
  }
  if (error?.name === 'TimeoutError' || /timeout|超时/i.test(raw)) return `${host} 在限定时间内没有响应（读取超时）。`
  return raw ? `${host}：${raw}` : `${host} 的正文读取失败，原因未知。`
}

const MOBILE_QUERY = '(max-width: 760px)'

// 浏览器视图在切换「聊天 / 计划 / 笔记」时会被 Shell 卸载。把标签保存在模块级缓存里，
// 再回来时不丢标签；瞬时加载状态清掉，避免留下永远转圈的骨架。
let TAB_CACHE = null

function restoreCachedTabs() {
  if (!TAB_CACHE?.tabs?.length) return null
  return {
    tabs: TAB_CACHE.tabs.map((tab) => ({
      ...tab,
      loading: false,
      readerLoading: false,
      frameHint: '',
    })),
    activeId: TAB_CACHE.activeId || TAB_CACHE.tabs[0].id,
  }
}

export default function BrowserView({ payload, onConsumePayload, onNavigate }) {
  const { notes } = useApp()
  const initialRef = useRef()
  if (initialRef.current === undefined) initialRef.current = restoreCachedTabs()
  const [tabs, setTabs] = useState(() => initialRef.current?.tabs || [blankTab()])
  const [activeId, setActiveId] = useState(() => initialRef.current?.activeId || tabs[0].id)
  const [address, setAddress] = useState('')
  const [favorites, setFavorites] = useState(() => loadFavorites())
  const [favOpen, setFavOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [selectedText, setSelectedText] = useState('')
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches)
  const [mobilePane, setMobilePane] = useState('page')
  const [toast, showToast] = useToast()

  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const readerRef = useRef(null)
  const addressRef = useRef(null)
  const readerTokens = useRef(new Map())
  const readerCache = useRef(new Map())
  const watchdogs = useRef(new Map())

  const active = tabs.find((tab) => tab.id === activeId) || tabs[0]

  useEffect(() => {
    TAB_CACHE = { tabs, activeId }
  }, [tabs, activeId])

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
      // 只有「确实超时且 onLoad 没触发」才提示；不自动切阅读模式，避免把慢站点误判成空白。
      patchTab(tabId, {
        loading: false,
        frameHint: `「${host || '该站点'}」8 秒内没有完成加载，可能拒绝内嵌或网络较慢。可以改用阅读模式，或到系统浏览器打开。`,
      })
    }, 8000)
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
      const friendly = readerFailureText({ message: data.__error, code: data.__code }, url)
      patchTab(tabId, (tab) => {
        const next = { readerLoading: false, metaError: friendly, loading: false }
        if (tab.mode === 'reader') {
          next.error = tab.kind === 'shortlink' ? `短链接没能解析：${friendly}` : friendly
        } else if (tab.kind === 'web' && isLikelyBlocked(tab.url)) {
          // 已知会拒绝内嵌的站点，服务端也读不到时，至少把真实原因显示出来。
          next.mode = 'reader'
          next.notice = `「${tab.host}」通常拒绝内嵌，已切换到阅读模式。`
          next.error = friendly
        }
        return next
      })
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
            embedUrl: embedUrlFor(info.kind, info.video, canonical, 0, { aid: media.aid, cid: media.cid }),
            mode: 'embed',
            notice: '短链接已解析为视频，正在使用官方播放器。',
            loading: true,
            error: '',
            frameKey: tab.frameKey + 1,
            frameHint: '',
            history: tab.hidx >= 0 ? tab.history.map((item, index) => (index === tab.hidx ? canonical : item)) : tab.history,
          }
        }
      }
      // B 站 bvid 播放器在第三方 iframe 里可能显示「视频链接失效」，而同一视频的
      // aid/cid 变体可以正常出画面；拿到 view 接口的 aid/cid 后自动升级。
      if (next.kind === 'bilibili' && media?.platform === 'bilibili' && media.aid && !tab.playerVariantLocked) {
        const page = Math.max(1, Number(next.video?.page) || 1)
        const pageInfo = (media.pages || []).find((item) => Number(item.page) === page)
        const cid = pageInfo?.cid || media.cid
        if (cid) {
          const aidEmbed = embedUrlFor('bilibili', next.video, next.url || tab.url, next.video?.start || 0, {
            page, aid: media.aid, cid, variant: 'aid',
          })
          if (aidEmbed !== next.embedUrl) {
            next = {
              ...next,
              playerVariant: 'aid',
              embedUrl: aidEmbed,
              loading: true,
              frameKey: Number(next.frameKey || tab.frameKey) + 1,
              frameHint: '',
            }
          }
        }
      }
      // 服务端在响应头里看到 X-Frame-Options / CSP frame-ancestors 拒绝内嵌：
      // 此时 iframe 的 onLoad 仍会触发，但画面是一张浏览器的拒绝错误页，所以自动切阅读模式。
      if (media?.frameBlocked && next.mode === 'embed' && next.kind === 'web' && !next.forceEmbed) {
        next.mode = 'reader'
        next.loading = false
        next.frameHint = ''
        next.notice = `「${next.host}」拒绝被内嵌（${String(media.frameReason || 'X-Frame-Options / CSP').slice(0, 140)}），已自动切换到阅读模式；正文由 COISLE 服务端读取。`
      }
      if (next.mode === 'reader' && !String(source.text || '').trim() && !media?.platform) {
        next.error = '页面拒绝内嵌，服务端也没有读到可显示的正文。可以在系统浏览器打开。'
      }
      return next
    })
  }, [patchTab])

  // 从别的视图切回浏览器时，恢复的标签可能缺少正文/视频元数据（上次请求被卸载打断），
  // 补一次读取；有 source 的标签直接复用，不重复请求。
  useEffect(() => {
    for (const tab of tabsRef.current) {
      if (tab.url && !tab.source && !tab.readerLoading) loadReader(tab.id, tab.url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openUrl = useCallback((tabId, raw, { push = true, hidx = null } = {}) => {
    // 地址栏是"网址或搜索词"：不像网址的输入直接走搜索，不再逼用户拼完整链接。
    const resolved = resolveBrowserInput(raw)
    if (!resolved) { showToast('请输入网址或搜索关键词', 'warn'); return }
    const url = resolved.url
    const info = classifyUrl(url)
    const host = hostOf(url)
    const shortlink = info.kind === 'shortlink'
    // 普通网页一律先 iframe 直开；站点用 X-Frame-Options / CSP 拒绝时，
    // 等服务端读取结果回来再自动降级到阅读模式。
    const mode = shortlink ? 'reader' : 'embed'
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
        notice: shortlink ? '正在解析短链接…' : '',
        title: baseTitle,
        loading: mode === 'embed',
        readerLoading: true,
        error: '',
        metaError: '',
        source: null,
        media: null,
        frameKey: tab.frameKey + 1,
        frameHint: '',
        playerVariant: 'bvid',
        playerVariantLocked: false,
        forceEmbed: false,
        history,
        hidx: index,
      }
    }))
    loadReader(tabId, url)
    if (mode === 'embed') armWatchdog(tabId, url, host)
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

  const changeVideo = useCallback(() => {
    addTab()
    window.setTimeout(() => addressRef.current?.focus(), 60)
  }, [addTab])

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
    // 视频元数据可能因为本地服务短暂不可用而没读到；刷新时顺带重取，
    // 否则会一直停在 bvid 播放器的错误页，拿不到 aid/cid 变体。
    if (tab.kind === 'bilibili' || tab.kind === 'youtube') {
      loadReader(tab.id, tab.url, { fresh: true })
    }
    patchTab(tab.id, { frameKey: tab.frameKey + 1, loading: true, frameHint: '' })
    armWatchdog(tab.id, tab.url, tab.host)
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
      frameHint: '',
      forceEmbed: mode === 'embed',
      frameKey: tab.frameKey + 1,
    })
    if (mode === 'reader' && !String(tab.source?.text || '').trim() && !tab.readerLoading) {
      loadReader(tabId, tab.url)
    }
    if (mode === 'embed') armWatchdog(tabId, tab.url, tab.host)
  }, [armWatchdog, loadReader, patchTab])

  const seek = useCallback((seconds) => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab?.video) return
    const page = Math.max(1, Number(tab.video.page) || 1)
    const pageInfo = (tab.media?.pages || []).find((item) => Number(item.page) === page)
    const nextEmbed = embedUrlFor(tab.kind, tab.video, tab.url, seconds, {
      page,
      aid: tab.media?.aid,
      cid: pageInfo?.cid || tab.media?.cid,
      variant: tab.playerVariant,
    })
    patchTab(tab.id, { embedUrl: nextEmbed, frameKey: tab.frameKey + 1, loading: true, frameHint: '' })
    showToast(`已跳到 ${secondsLabel(seconds)}`, 'success')
  }, [patchTab, showToast])

  const selectVideoPage = useCallback((pageNumber) => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab?.video) return
    const page = Math.max(1, Math.floor(Number(pageNumber) || 1))
    const pageInfo = (tab.media?.pages || []).find((item) => Number(item.page) === page)
    const video = { ...tab.video, page }
    patchTab(tab.id, {
      video,
      embedUrl: embedUrlFor(tab.kind, video, tab.url, 0, {
        page,
        aid: tab.media?.aid,
        cid: pageInfo?.cid || tab.media?.cid,
        variant: tab.playerVariant,
      }),
      frameKey: tab.frameKey + 1,
      loading: true,
      frameHint: '',
    })
    showToast(`已切换到第 ${page} P${pageInfo?.title ? `：${pageInfo.title}` : ''}`, 'info')
  }, [patchTab, showToast])

  const switchPlayerVariant = useCallback((variant) => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab?.video) return
    const nextVariant = variant || (tab.playerVariant === 'aid' ? 'bvid' : 'aid')
    const page = Math.max(1, Number(tab.video.page) || 1)
    const pageInfo = (tab.media?.pages || []).find((item) => Number(item.page) === page)
    patchTab(tab.id, {
      playerVariant: nextVariant,
      playerVariantLocked: true,
      embedUrl: embedUrlFor(tab.kind, tab.video, tab.url, 0, {
        page,
        aid: tab.media?.aid,
        cid: pageInfo?.cid || tab.media?.cid,
        variant: nextVariant,
      }),
      frameKey: tab.frameKey + 1,
      loading: true,
      frameHint: '',
    })
    showToast(nextVariant === 'aid' ? '已改用 aid/cid 播放器地址' : '已改用 bvid 播放器地址', 'info')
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
    const target = watchUrlFor(tab.kind, tab.video, tab.media, tab.url, tab.video?.page)
    window.open(target, '_blank', 'noopener,noreferrer')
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

  // 「让 AI 一起看」：把这一页的正文 / 视频字幕读出来送进对话。
  // 之前浏览器里没有任何 AI 入口，字幕读到了也没人用。
  const [watchBusy, setWatchBusy] = useState(false)
  const askAiAboutPage = useCallback(async () => {
    const tab = tabs.find((item) => item.id === activeId)
    const url = tab?.url || ''
    if (!url) { showToast('先打开一个页面', 'warn'); return }
    if (watchBusy) return
    setWatchBusy(true)
    try {
      const data = await readUrlApi(url)
      const media = data?.media || null
      const lines = Array.isArray(media?.transcriptLines) ? media.transcriptLines : []
      const body = String(data?.source?.text || '').trim()
      const transcript = lines.map((line) => `[${line.start}s] ${line.text}`).join('\n').slice(0, 12000)
      const payloadText = [
        `这是我在看的页面：${data?.source?.title || tab?.title || url}`,
        `链接：${url}`,
        transcript ? `字幕（带时间戳）：\n${transcript}` : (body ? `正文摘录：\n${body.slice(0, 12000)}` : ''),
        transcript || body ? '请先概括它讲了什么，再给出 3 个关键点，最后提 1 个我可以立刻验证的问题。' : '我没能读到正文或字幕，请告诉我这个页面可能讲了什么，并给我一份需要我补充的清单。',
      ].filter(Boolean).join('\n\n')
      onNavigate?.('chat', { prompt: payloadText })
      if (!transcript && !body) showToast('没读到正文/字幕，已让 AI 先给出补充清单', 'warn')
    } catch (err) {
      showToast(err?.message || '读取失败，稍后再试', 'warn')
    } finally {
      setWatchBusy(false)
    }
  }, [activeId, onNavigate, showToast, tabs, watchBusy])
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
              ref={addressRef}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="输入网址或直接搜关键词，例如「贝叶斯 后验直观解释」"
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
              className="browser-icon-btn browser-ai-btn"
              onClick={askAiAboutPage}
              disabled={!active?.url || watchBusy}
              title="让 AI 一起看这一页（会自动读取正文或视频字幕）"
              aria-label="让 AI 一起看这一页"
            >
              {watchBusy ? <span className="browser-addr-pulse" /> : <Sparkles size={14} />}
            </button>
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
                title={panelOpen ? '收起 AI 伴看' : '打开 AI 伴看（只在打开时占宽）'}
                aria-label={panelOpen ? '收起 AI 伴看' : '打开 AI 伴看'}
              >
                {panelOpen ? <PanelRightClose size={14} /> : <Sparkles size={14} />}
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
            onFrameLoad={(tabId) => {
              clearWatchdog(tabId)
              patchTab(tabId, { loading: false, frameHint: '' })
            }}
            onSwitchMode={(mode) => switchMode(active.id, mode)}
            onDismissHint={() => patchTab(active.id, { frameHint: '' })}
            onSelectPage={selectVideoPage}
            onSwitchPlayer={switchPlayerVariant}
            onReload={reload}
            onChangeVideo={changeVideo}
            onReaderRetry={() => loadReader(active.id, active.url, { fresh: true })}
            onReaderSelection={() => setSelectedText(readSelection())}
            onOpenExternal={() => openExternal(active)}
          />
        </div>

        {toast?.text ? (
          <div className={`browser-statusbar is-${toast.tone}`} role="status" aria-live="polite">
            <span>{toast.text}</span>
            <button type="button" onClick={() => showToast('', 'info', 1)} aria-label="关闭提示"><X size={11} /></button>
          </div>
        ) : null}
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
    </div>
  )
}