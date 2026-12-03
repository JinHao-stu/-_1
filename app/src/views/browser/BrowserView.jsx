import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { holdEmbedSlot } from '../../lib/embed-schedule.js'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft, ArrowRight, ChevronDown, ClipboardList, Compass, ExternalLink, History, PanelRightClose,
  Plus, RotateCw, Search, Sparkles, Star, Wand2, X,
} from 'lucide-react'
import PageFrame from './PageFrame.jsx'
import CompanionPanel from './CompanionPanel.jsx'
import TaskMode from './TaskMode.jsx'
import { AiBrowseBar, HistoryPanel, SearchHome, SearchResults } from './SearchView.jsx'
import { useApp } from '../../lib/app-context.jsx'
import { api, CLOUD, readUrlApi, webSearchApi } from '../../lib/api.js'
import { streamChatWithReasoning } from '../../components/chat/chat-stream.js'
import { collectImportedVideos } from '../../lib/plan-import.js'
import {
  BROWSE_SYSTEM, MAX_TABS, browsePlanFor, classifyAddressInput, classifyUrl, clearHistory,
  embedUrlFor, extractiveSummary, highlightQuote, hostOf, isLikelyBlocked, loadFavorites, loadHistory,
  matchVideoNote, normalizeUrl, recordHistory, resolveBrowserInput, sameVideoUrl, saveFavorites, secondsLabel,
  selectionInside, watchUrlFor,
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
    search: null,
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
const AI_PHASES = {
  planning: '正在拆解问题',
  searching: '正在站内检索',
  reading: '正在读网页正文',
  summarizing: '正在写带来源的摘要',
  single: '正在读当前页',
  paused: 'AI 已停手',
  done: 'AI 浏览完成',
}

function aiNotice(phase) {
  if (phase === 'planning') return '先给搜索计划；你可以随时接管。'
  if (phase === 'searching') return '结果会留在 COISLE，不跳到外部搜索引擎。'
  if (phase === 'reading') return '只用服务端阅读模式读 1–2 页，第三方脚本不会在我们的页面里跑。'
  if (phase === 'summarizing') return '摘要只依据读到的正文，并标注来源编号。'
  if (phase === 'single') return '只读当前标签页，不跳转、不继续翻页。'
  if (phase === 'paused') return 'AI 不会继续操作；你可以自己点开链接，或让它只读当前页。'
  if (phase === 'done') return '没读到的部分会明确标出，不假装看过。'
  return 'AI 浏览'
}

function planPatch(plan, id, status) {
  if (!plan?.steps) return plan
  return {
    ...plan,
    steps: plan.steps.map((step) => (step.id === id ? { ...step, status } : step)),
  }
}

const EMPTY_AI = {
  active: false,
  phase: 'idle',
  phaseLabel: '',
  notice: '',
  takeover: false,
  showDetail: false,
  plan: null,
  query: '',
  sources: [],
  pages: [],
  summary: '',
  error: '',
}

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
      search: tab.search ? { ...tab.search, loading: false } : null,
    })),
    activeId: TAB_CACHE.activeId || TAB_CACHE.tabs[0].id,
  }
}

export default function BrowserView({ payload, onConsumePayload, onNavigate }) {
  const [externalApp, setExternalApp] = useState('default')
  const { notes, activeProfile } = useApp()
  const initialRef = useRef()
  if (initialRef.current === undefined) initialRef.current = restoreCachedTabs()
  const [tabs, setTabs] = useState(() => initialRef.current?.tabs || [blankTab()])
  const [activeId, setActiveId] = useState(() => initialRef.current?.activeId || tabs[0].id)
  const [address, setAddress] = useState('')
  const [favorites, setFavorites] = useState(() => loadFavorites())
  const [history, setHistory] = useState(() => loadHistory())
  const [favOpen, setFavOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [plusOpen, setPlusOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [taskOpen, setTaskOpen] = useState(false)
  const [selectedText, setSelectedText] = useState('')
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches)
  const [mobilePane, setMobilePane] = useState('page')
  const [ai, setAi] = useState(EMPTY_AI)
  const [toast, showToast] = useToast()

  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const readerRef = useRef(null)
  const addressRef = useRef(null)
  const searchInputRef = useRef(null)
  const readerTokens = useRef(new Map())
  const readerCache = useRef(new Map())
  const watchdogs = useRef(new Map())
  const aiRun = useRef({ token: 0, controller: null })

  const active = tabs.find((tab) => tab.id === activeId) || tabs[0]

  const patchAi = useCallback((patch) => {
    setAi((prev) => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }))
  }, [])

  useEffect(() => {
    TAB_CACHE = { tabs, activeId }
  }, [tabs, activeId])

  useEffect(() => {
    setAddress(active?.url || (active?.kind === 'search' ? active.search?.query || '' : ''))
  }, [active?.id, active?.url, active?.kind, active?.search?.query])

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
    try { aiRun.current.controller?.abort() } catch { /* ignore */ }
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

  // 进入浏览器视图就先占额度（同一面重复进入复用，不重复计入分钟额度）。
  useEffect(() => { holdEmbedSlot('browser') }, [])

  const openUrl = useCallback(async (tabId, raw, { push = true, hidx = null, preferReader = false } = {}) => {
    // 地址栏既接受网址也接受搜索词：不像网址的输入交给站内搜索。
    const resolved = resolveBrowserInput(raw)
    const url = resolved?.url || normalizeUrl(raw)
    if (!url) { showToast('请输入网址或搜索关键词', 'warn'); return }
    /*
     * 外部网页是最容易把界面拖死的嵌入面：iframe 长连接、看门狗、阅读器抓取会同时跑。
     * 所以加载前先向全站调度层要额度；批不下来就在标签页里写清原因与倒计时，
     * 而不是默默转圈，也不把已经开着的页面顶掉。
     */
    const slot = await holdEmbedSlot('browser')
    if (!slot.allowed) {
      const wait = Math.ceil((slot.retryAfterMs || 0) / 1000)
      const hint = `${slot.reason || '浏览器面暂未放行'}${wait > 0 ? `（约 ${wait} 秒后可再开）` : ''}`
      setTabs((prev) => prev.map((tab) => (tab.id === tabId ? { ...tab, loading: false, readerLoading: false, frameHint: hint, notice: hint } : tab)))
      showToast(hint, 'warn')
      return
    }
    const info = classifyUrl(url)
    const host = hostOf(url)
    const shortlink = info.kind === 'shortlink'
    // 普通网页一律先 iframe 直开；站点用 X-Frame-Options / CSP 拒绝时，
    // 等服务端读取结果回来再自动降级到阅读模式。
    const mode = shortlink || preferReader ? 'reader' : 'embed'
    const embedUrl = info.kind === 'bilibili' || info.kind === 'youtube'
      ? embedUrlFor(info.kind, info.video, url)
      : url
    const baseTitle = info.kind === 'bilibili' ? 'B 站视频' : info.kind === 'youtube' ? 'YouTube 视频' : host || '新标签页'
    setTabs((prev) => prev.map((tab) => {
      if (tab.id !== tabId) return tab
      let nextHistory = tab.history
      let index = tab.hidx
      if (hidx != null && hidx >= 0 && hidx < tab.history.length) {
        index = hidx
      } else if (push) {
        nextHistory = [...tab.history.slice(0, tab.hidx + 1), url]
        index = nextHistory.length - 1
      }
      return {
        ...tab,
        url,
        host,
        kind: info.kind,
        video: info.video || null,
        embedUrl,
        mode,
        notice: shortlink ? '正在解析短链接…' : (preferReader ? '由搜索结果打开：先用阅读模式读取正文，可随时切回内嵌。' : ''),
        title: baseTitle,
        loading: mode === 'embed',
        readerLoading: true,
        error: '',
        metaError: '',
        source: null,
        media: null,
        search: null,
        frameKey: tab.frameKey + 1,
        frameHint: '',
        playerVariant: 'bvid',
        playerVariantLocked: false,
        forceEmbed: false,
        history: nextHistory,
        hidx: index,
      }
    }))
    if (push) setHistory(recordHistory({ url, title: baseTitle, host }))
    loadReader(tabId, url)
    if (mode === 'embed') armWatchdog(tabId, url, host)
    else clearWatchdog(tabId)
  }, [armWatchdog, clearWatchdog, loadReader, showToast])

  const addTab = useCallback((raw = '') => {
    if (tabsRef.current.length >= MAX_TABS) {
      showToast(`最多同时打开 ${MAX_TABS} 个标签页`, 'warn')
      return null
    }
    const tab = blankTab()
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
    setMobilePane('page')
    if (raw) openUrl(tab.id, raw)
    return tab
  }, [openUrl, showToast])

  const openInNewTab = useCallback((raw, options = {}) => {
    const tab = addTab()
    if (tab) openUrl(tab.id, raw, options)
    return tab
  }, [addTab, openUrl])

  const openSmart = useCallback((raw) => {
    const current = tabsRef.current
    const currentTab = current.find((tab) => tab.id === activeIdRef.current)
    if (!currentTab || (!currentTab.url && currentTab.kind !== 'search')) {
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
    if (!tab || tab.kind === 'search') return
    const target = tab.hidx + direction
    if (target < 0 || target >= tab.history.length) return
    openUrl(tab.id, tab.history[target], { push: false, hidx: target })
  }, [openUrl])

  const reload = useCallback(() => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab) return
    if (tab.kind === 'search' && tab.search?.query) {
      runSearchRef.current?.(tab.id, tab.search.query)
      return
    }
    if (!tab.url) return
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

  const openExternal = useCallback(async (tab) => {
    if (!tab?.url) return
    const target = watchUrlFor(tab.kind, tab.video, tab.media, tab.url, tab.video?.page)
    if (!CLOUD) {
      try {
        await api('/api/browser/open', { method: 'POST', body: { url: target, app: externalApp } })
        showToast(`已用${externalApp === 'default' ? '默认浏览器' : externalApp}打开`, 'success')
        return
      } catch { /* fall back to window.open */ }
    }
    window.open(target, '_blank', 'noopener,noreferrer')
  }, [externalApp, showToast])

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

  // -------------------------------------------------------------------------
  // 站内搜索
  // -------------------------------------------------------------------------
  const runSearch = useCallback(async (tabId, rawQuery) => {
    const query = String(rawQuery || '').trim().slice(0, 300)
    if (!query) return null
    clearWatchdog(tabId)
    patchTab(tabId, {
      url: '',
      host: '',
      kind: 'search',
      video: null,
      embedUrl: '',
      mode: 'search',
      title: `搜索：${query}`,
      loading: false,
      readerLoading: false,
      error: '',
      metaError: '',
      notice: '',
      source: null,
      media: null,
      frameKey: 0,
      frameHint: '',
      search: { query, loading: true, results: [], error: '', engine: '', at: '' },
      history: [],
      hidx: -1,
    })
    try {
      const data = await webSearchApi({ query, limit: 6 })
      const failed = data?.ok === false
      patchTab(tabId, {
        search: {
          query,
          loading: false,
          results: Array.isArray(data?.results) ? data.results : [],
          error: failed ? String(data?.error || '检索通道全部失败') : '',
          engine: String(data?.engine || ''),
          at: String(data?.at || new Date().toISOString()),
        },
      })
      return {
        ok: !failed,
        results: Array.isArray(data?.results) ? data.results : [],
        engine: data?.engine || '',
        error: failed ? String(data?.error || '检索通道全部失败') : '',
      }
    } catch (error) {
      const message = String(error?.message || '检索失败').slice(0, 220)
      patchTab(tabId, { search: { query, loading: false, results: [], error: message, engine: '', at: '' } })
      return { ok: false, results: [], error: message }
    }
  }, [clearWatchdog, patchTab])

  const runSearchRef = useRef(runSearch)
  runSearchRef.current = runSearch

  const runSearchSmart = useCallback((query) => {
    const current = tabsRef.current.find((tab) => tab.id === activeIdRef.current)
    if (!current) return
    let tabId = current.id
    if (current.url && tabsRef.current.length < MAX_TABS) {
      const tab = blankTab()
      setTabs((prev) => [...prev, tab])
      setActiveId(tab.id)
      tabId = tab.id
    }
    runSearch(tabId, query)
  }, [runSearch])

  const startSearchTab = useCallback((query, { search = true } = {}) => {
    const current = tabsRef.current.find((tab) => tab.id === activeIdRef.current)
    if (current?.kind === 'search') {
      if (search) runSearch(current.id, query)
      return current.id
    }
    if (tabsRef.current.length >= MAX_TABS) {
      if (current && search) runSearch(current.id, query)
      return current?.id || null
    }
    const tab = blankTab()
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
    if (search) runSearch(tab.id, query)
    return tab.id
  }, [runSearch])

  // -------------------------------------------------------------------------
  // AI 浏览：计划 → 检索 → 读 1–2 页 → 带来源摘要；可随时接管
  // -------------------------------------------------------------------------
  const abortAi = useCallback(() => {
    try { aiRun.current.controller?.abort() } catch { /* ignore */ }
    aiRun.current.controller = null
  }, [])

  const buildAiContext = (query, sources, pages) => {
    const sourceLines = sources.map((source) => (
      `[来源 ${source.index}] ${source.title || source.url}\n链接：${source.url}\n搜索摘要：${String(source.snippet || '').slice(0, 400)}`
    )).join('\n\n')
    const pageLines = pages.map((page) => (
      page.ok
        ? `【已读 · 来源 ${page.index}】${page.title || page.url}\n链接：${page.url}\n正文：\n${String(page.text || '').slice(0, 4200)}`
        : `【读取失败 · 来源 ${page.index}】${page.title || page.url}\n链接：${page.url}\n失败原因：${page.error || '未知'}`
    )).join('\n\n---\n\n')
    return `用户问题：${query}\n\n搜索结果（编号与摘要一一对应）：\n${sourceLines || '（没有搜索结果）'}\n\n已读取的正文：\n${pageLines || '（没有读到任何正文）'}`
  }

  const readPagesForAi = useCallback(async (sources, token) => {
    const pages = []
    const candidates = sources.filter((source) => /^https?:\/\//i.test(source.url)).slice(0, 2)
    for (const source of candidates) {
      if (aiRun.current.token !== token) return pages
      try {
        const data = await readUrlApi(source.url)
        if (aiRun.current.token !== token) return pages
        pages.push({
          index: source.index,
          url: source.url,
          title: data?.source?.title || source.title,
          text: data?.source?.text || '',
          chars: Number(data?.source?.chars) || 0,
          ok: Boolean(String(data?.source?.text || '').trim()),
          error: String(data?.source?.text || '').trim() ? '' : '服务端没有读到正文（可能需要登录或由脚本渲染）',
        })
      } catch (error) {
        if (aiRun.current.token !== token) return pages
        pages.push({
          index: source.index,
          url: source.url,
          title: source.title,
          text: '',
          chars: 0,
          ok: false,
          error: String(error?.message || '读取失败').slice(0, 180),
        })
      }
      patchAi({ pages: [...pages] })
    }
    return pages
  }, [patchAi])

  const summarizeForAi = useCallback(async (query, sources, pages, token, controller) => {
    if (aiRun.current.token !== token) return
    patchAi({ phase: 'summarizing', phaseLabel: AI_PHASES.summarizing, notice: aiNotice('summarizing') })
    const context = buildAiContext(query, sources, pages)
    let summary = ''
    let note = ''
    try {
      await streamChatWithReasoning({
        messages: [{ role: 'user', content: context }],
        system: BROWSE_SYSTEM,
        profileId: activeProfile?.id,
        temperature: 0.4,
        maxTokens: 1100,
      }, {
        onDelta: (text) => { summary += text; patchAi({ summary }) },
        signal: controller.signal,
      })
      if (!summary.trim()) throw new Error('模型返回了空内容')
    } catch (error) {
      if (error?.name === 'AbortError' || aiRun.current.token !== token) return
      summary = extractiveSummary({ query, results: sources, pages })
      note = `模型不可用（${String(error?.message || error).slice(0, 120)}），已改用抽取式摘要。`
    }
    if (aiRun.current.token !== token) return
    patchAi({
      phase: 'done',
      phaseLabel: AI_PHASES.done,
      notice: note || aiNotice('done'),
      summary,
      error: '',
    })
  }, [activeProfile?.id, patchAi])

  const finishAiBrowse = useCallback(async ({ query, sources, token, controller, pages = null }) => {
    if (aiRun.current.token !== token) return
    patchAi({
      phase: 'reading',
      phaseLabel: AI_PHASES.reading,
      notice: aiNotice('reading'),
      plan: planPatch(planPatch(planPatch(planPatch(ai.plan || browsePlanFor(query), 'plan', 'done'), 'search', 'done'), 'read', 'running'), 'summary', 'pending'),
    })
    const read = pages || await readPagesForAi(sources, token)
    if (aiRun.current.token !== token) return
    patchAi({ plan: planPatch(ai.plan || browsePlanFor(query), 'read', 'done') })
    await summarizeForAi(query, sources, read, token, controller)
  }, [ai.plan, patchAi, readPagesForAi, summarizeForAi])

  const startAiBrowse = useCallback(async (rawQuery, { single = null } = {}) => {
    const query = String(rawQuery || '').trim().slice(0, 300)
    if (!query) return
    abortAi()
    const token = (aiRun.current.token || 0) + 1
    aiRun.current.token = token
    const controller = new AbortController()
    aiRun.current.controller = controller

    if (single) {
      patchAi({
        ...EMPTY_AI,
        active: true,
        phase: 'single',
        phaseLabel: AI_PHASES.single,
        notice: aiNotice('single'),
        showDetail: true,
        query,
        sources: [single],
        plan: {
          query,
          steps: [
            { id: 'plan', label: `只读当前页：${single.title || single.url}`, status: 'done' },
            { id: 'search', label: '不检索、不跳转，避免替你做选择', status: 'done' },
            { id: 'read', label: '读取当前页正文（服务端阅读模式）', status: 'running' },
            { id: 'summary', label: '给出带来源的摘要', status: 'pending' },
          ],
        },
      })
      await finishAiBrowse({ query, sources: [single], token, controller })
      return
    }

    const tabId = startSearchTab(query, { search: false })
    setPlusOpen(false)
    patchAi({
      ...EMPTY_AI,
      active: true,
      phase: 'planning',
      phaseLabel: AI_PHASES.planning,
      notice: aiNotice('planning'),
      showDetail: true,
      query,
      plan: browsePlanFor(query),
    })
    await new Promise((resolve) => setTimeout(resolve, 260))
    if (aiRun.current.token !== token) return
    patchAi({
      phase: 'searching',
      phaseLabel: AI_PHASES.searching,
      notice: aiNotice('searching'),
      plan: planPatch(browsePlanFor(query), 'search', 'running'),
    })
    const search = tabId ? await runSearch(tabId, query) : null
    if (aiRun.current.token !== token) return
    const results = search?.results || []
    if (!results.length) {
      patchAi({
        phase: 'done',
        phaseLabel: '没有搜到结果',
        notice: '检索没有返回可用结果；没有正文可读，所以不会生成摘要。',
        error: search?.error || '没有搜到可用结果',
        plan: planPatch(browsePlanFor(query), 'search', 'done'),
      })
      return
    }
    const sources = results.slice(0, 5).map((item, index) => ({
      index: index + 1,
      title: item.title || item.url,
      url: item.url,
      snippet: item.snippet || '',
      domain: item.domain || hostOf(item.url),
    }))
    patchAi({
      sources,
      plan: planPatch(planPatch(browsePlanFor(query), 'search', 'done'), 'read', 'running'),
    })
    await finishAiBrowse({ query, sources, token, controller })
  }, [abortAi, finishAiBrowse, patchAi, runSearch, startSearchTab])

  const takeoverAi = useCallback(() => {
    // 让所有在途步骤失效：不只是 abort 请求，还换 token，
    // 已经拿到的搜索结果保留，但 AI 不会再往下读/写摘要。
    aiRun.current.token = (aiRun.current.token || 0) + 1
    abortAi()
    patchAi({
      takeover: true,
      phase: 'paused',
      phaseLabel: AI_PHASES.paused,
      notice: aiNotice('paused'),
      showDetail: true,
    })
  }, [abortAi, patchAi])

  const resumeAi = useCallback(() => {
    const current = ai
    if (!current.query) return
    setAi((prev) => ({ ...prev, takeover: false }))
    if (current.summary) {
      patchAi({ phase: 'done', phaseLabel: AI_PHASES.done, notice: '上一轮摘要已保留；可以重新开始一次 AI 浏览。', takeover: false })
      return
    }
    if (current.sources?.length) {
      abortAi()
      const token = (aiRun.current.token || 0) + 1
      aiRun.current.token = token
      const controller = new AbortController()
      aiRun.current.controller = controller
      setAi((prev) => ({ ...prev, takeover: false, active: true }))
      finishAiBrowse({ query: current.query, sources: current.sources, token, controller, pages: current.pages?.length ? current.pages : null })
      return
    }
    startAiBrowse(current.query)
  }, [abortAi, ai, finishAiBrowse, patchAi, startAiBrowse])

  const stopAi = useCallback(() => {
    aiRun.current.token = (aiRun.current.token || 0) + 1
    abortAi()
    patchAi({ active: false, takeover: false, phase: 'done', phaseLabel: AI_PHASES.done })
  }, [abortAi, patchAi])

  const readCurrentWithAi = useCallback(async () => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (!tab?.url) { showToast('先打开一个网页（搜索页没有正文），再让它读当前页', 'info'); return }
    const source = tab.source
    if (String(source?.text || '').trim()) {
      startAiBrowse(source.title || tab.title || tab.url, {
        single: { index: 1, title: source.title || tab.title || tab.url, url: tab.url, snippet: '', text: source.text, ok: true, chars: source.chars || String(source.text).length },
      })
      return
    }
    startAiBrowse(tab.title || tab.url, {
      single: { index: 1, title: tab.title || tab.url, url: tab.url, snippet: '', text: '', ok: false, error: '正文还没有读取完成' },
    })
  }, [showToast, startAiBrowse])

  const toggleAiDetail = useCallback(() => patchAi((prev) => ({ showDetail: !prev.showDetail })), [patchAi])

  // -------------------------------------------------------------------------
  // 地址栏提交 / 搜索框
  // -------------------------------------------------------------------------
  const submitAddress = useCallback((raw) => {
    const input = String(raw ?? address).trim()
    if (!input) return
    abortAi()
    setAi((prev) => ({ ...prev, active: false, takeover: false, showDetail: false }))
    const kind = classifyAddressInput(input)
    if (kind.type === 'url' && kind.value) {
      const current = tabsRef.current.find((tab) => tab.id === activeIdRef.current)
      if (current?.kind === 'search') openUrl(current.id, kind.value)
      else openSmart(kind.value)
      return
    }
    runSearchSmart(kind.value || input)
  }, [abortAi, address, openSmart, openUrl, runSearchSmart])

  const submitFromHome = useCallback((query) => {
    abortAi()
    setAi((prev) => ({ ...prev, active: false, takeover: false, showDetail: false }))
    runSearchSmart(query)
  }, [abortAi, runSearchSmart])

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
    if (tab.kind === 'search') return <Search size={11} />
    if (!tab.url) return <Compass size={11} />
    if (tab.kind === 'bilibili') return <span className="browser-tab-glyph">B</span>
    if (tab.kind === 'youtube') return <span className="browser-tab-glyph">YT</span>
    if (tab.kind === 'pdf') return <span className="browser-tab-glyph">PDF</span>
    if (tab.mode === 'reader') return <span className="browser-tab-glyph">读</span>
    return <span className="browser-tab-glyph">{(tab.host || 'W').slice(0, 1).toUpperCase()}</span>
  }
  const addressMark = active?.kind === 'search' ? '搜'
    : active?.kind === 'bilibili' ? 'B站'
      : active?.kind === 'youtube' ? 'YT'
        : active?.kind === 'pdf' ? 'PDF'
          : active?.mode === 'reader' ? '读' : ''

  const openAiSource = useCallback((url) => {
    if (!url) return
    openInNewTab(url, { preferReader: true })
  }, [openInNewTab])

  const aiForBar = { ...ai, onOpenSource: openAiSource }

  const body = (() => {
    if (active?.kind === 'search') {
      return (
        <>
          {active.search?.query ? (
            <SearchResults
              query={active.search.query}
              search={active.search}
              aiState={ai}
              aiBusy={['planning', 'searching', 'reading', 'summarizing', 'single'].includes(ai.phase)}
              onOpen={(url, options = {}) => openInNewTab(url, { preferReader: !options.embed })}
              onReadOne={(item) => startAiBrowse(item.title || item.url, {
                single: { index: 1, title: item.title || item.url, url: item.url, snippet: item.snippet || '', text: '', ok: false, error: '尚未读取' },
              })}
              onAi={(query) => startAiBrowse(query)}
              onRetry={() => runSearch(active.id, active.search.query)}
            />
          ) : (
            <SearchHome
              query={active.search?.query || ''}
              favorites={favorites}
              onOpenFavorite={(url) => openInNewTab(url, { preferReader: false })}
              onQuery={submitFromHome}
              onAi={(query) => startAiBrowse(query)}
              aiBusy={['planning', 'searching', 'reading', 'summarizing'].includes(ai.phase)}
            />
          )}
        </>
      )
    }
    if (!active?.url) {
      return (
        <SearchHome
          favorites={favorites}
          onOpenFavorite={(url) => openInNewTab(url, { preferReader: false })}
          onQuery={submitFromHome}
          onAi={(query) => startAiBrowse(query)}
          aiBusy={['planning', 'searching', 'reading', 'summarizing'].includes(ai.phase)}
        />
      )
    }
    return (
      <PageFrame
        tab={active}
        readerRef={readerRef}
        favorites={favorites}
        onOpenFavorite={(url) => openInNewTab(url, { preferReader: false })}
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
    )
  })()

  return (
    <div className={`browser-view${showCompanion ? ' is-companion-open' : ''}${isMobile ? ` is-mobile pane-${mobilePane}` : ''}`}>
      <div className="browser-shell glass">
        <div className="browser-tabs" role="tablist" aria-label="浏览器标签页">
          <button type="button" className="browser-brand" onClick={() => addTab()} title="新标签页" aria-label="新标签页">
            <Compass size={14} />
          </button>
          <div className="browser-tab-strip">
            <AnimatePresence initial={false}>
              {tabs.map((tab) => (
                <motion.div
                  key={tab.id}
                  layout
                  initial={{ opacity: 0, scale: 0.86, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                  className={`browser-tab${tab.id === activeId ? ' is-on' : ''}`}
                  role="tab"
                  aria-selected={tab.id === activeId}
                >
                  <button type="button" className="browser-tab-main" onClick={() => { setActiveId(tab.id); setMobilePane('page') }} title={tab.title || tab.url || '新标签页'}>
                    {tabMark(tab)}
                    <span className="browser-tab-title">{tabLabel(tab)}</span>
                    {tab.kind === 'search' && tab.search?.loading ? <span className="browser-tab-spinner" aria-hidden="true" /> : null}
                  </button>
                  <button type="button" className="browser-tab-close" onClick={() => closeTab(tab.id)} aria-label="关闭标签页">
                    <X size={10} />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <div className="browser-plus-wrap">
            <motion.button
              type="button"
              className={`browser-new-tab${plusOpen ? ' is-on' : ''}`}
              onClick={() => setPlusOpen((open) => !open)}
              disabled={tabs.length >= MAX_TABS}
              whileTap={{ scale: 0.84 }}
              whileHover={{ scale: 1.08 }}
              title={`新标签页（最多 ${MAX_TABS} 个）`}
              aria-label="新标签页"
              aria-expanded={plusOpen}
            >
              <Plus size={13} />
            </motion.button>
            <AnimatePresence>
              {plusOpen ? (
                <>
                  <button type="button" className="browser-plus-scrim" onClick={() => setPlusOpen(false)} aria-label="关闭新标签菜单" />
                  <motion.div
                    className="browser-plus-menu"
                    initial={{ opacity: 0, scale: 0.82, y: -8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.88, y: -4 }}
                    transition={{ type: 'spring', stiffness: 480, damping: 30 }}
                  >
                    <motion.button type="button" whileTap={{ scale: 0.96 }} onClick={() => { setPlusOpen(false); addTab() }}>
                      <Compass size={13} /> <span>新标签页<small>空白页，可搜索或输入网址</small></span>
                    </motion.button>
                    <motion.button type="button" whileTap={{ scale: 0.96 }} onClick={() => { setPlusOpen(false); addressRef.current?.focus() }}>
                      <Search size={13} /> <span>搜索<small>在地址栏输入一句话</small></span>
                    </motion.button>
                    <motion.button type="button" whileTap={{ scale: 0.96 }} onClick={() => { setPlusOpen(false); const q = address.trim(); if (q) startAiBrowse(q); else addressRef.current?.focus() }}>
                      <Wand2 size={13} /> <span>AI 浏览<small>计划 → 检索 → 读 1–2 页 → 摘要</small></span>
                    </motion.button>
                  </motion.div>
                </>
              ) : null}
            </AnimatePresence>
          </div>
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
              disabled={!active || active.kind === 'search' || active.hidx >= active.history.length - 1}
              title="前进"
              aria-label="前进"
            >
              <ArrowRight size={14} />
            </button>
            <button type="button" className="browser-icon-btn" onClick={reload} disabled={!active?.url && active?.kind !== 'search'} title="刷新" aria-label="刷新">
              <RotateCw size={13} className={active?.loading || active?.search?.loading ? 'ui-spin' : undefined} />
            </button>
          </div>

          <form
            className="browser-address-wrap"
            onSubmit={(event) => { event.preventDefault(); submitAddress() }}
          >
            <span className="browser-addr-mark" aria-hidden="true">
              {active?.readerLoading || active?.search?.loading
                ? <span className="browser-addr-pulse" />
                : (addressMark || <Search size={11} />)}
            </span>
            <input
              className="browser-address"
              ref={addressRef}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="搜索或输入网址，例如：梯度下降为什么震荡 / bilibili.com/video/BV…"
              aria-label="地址栏：搜索或输入网址"
              inputMode="search"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {address ? (
              <button type="button" className="browser-addr-clear" onClick={() => setAddress('')} aria-label="清空地址栏">
                <X size={11} />
              </button>
            ) : null}
            <button type="button" className="browser-addr-ai" onClick={() => { const q = address.trim(); if (q) startAiBrowse(q) }} disabled={!address.trim()} title="AI 浏览：先计划，再检索、读 1–2 页并给带来源摘要">
              <Wand2 size={12} />
            </button>
          </form>

          <div className="browser-actions">
            <button
              type="button"
              className={`browser-icon-btn browser-task-btn${taskOpen ? ' is-on' : ''}`}
              onClick={() => setTaskOpen(true)}
              title="任务模式：查完、读完，排成可执行的下一步"
              aria-label="打开浏览器任务模式"
            >
              <ClipboardList size={14} />
            </button>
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
              <button type="button" className="browser-icon-btn browser-fav-toggle" onClick={() => { setFavOpen((open) => !open); setHistoryOpen(false) }} title="收藏夹" aria-label="收藏夹">
                <ChevronDown size={12} />
              </button>
              {favOpen ? (
                <>
                  <button type="button" className="browser-fav-scrim" onClick={() => setFavOpen(false)} aria-label="关闭收藏夹" />
                  <div className="browser-fav-pop">
                    <div className="browser-fav-pop-head"><Star size={11} /> 收藏夹 · {favorites.length}</div>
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
                    )) : <p className="browser-fav-empty">还没有收藏。打开页面后点地址栏右侧的星标。</p>}
                  </div>
                </>
              ) : null}
            </div>
            <div className="browser-fav-wrap">
              <button type="button" className={`browser-icon-btn${historyOpen ? ' is-on' : ''}`} onClick={() => { setHistoryOpen((open) => !open); setFavOpen(false) }} title="历史记录" aria-label="历史记录">
                <History size={14} />
              </button>
              {historyOpen ? (
                <>
                  <button type="button" className="browser-fav-scrim" onClick={() => setHistoryOpen(false)} aria-label="关闭历史记录" />
                  <div className="browser-fav-pop">
                    <HistoryPanel
                      history={history}
                      onOpen={(url) => { setHistoryOpen(false); openSmart(url) }}
                      onClear={() => { clearHistory(); setHistory([]) }}
                    />
                  </div>
                </>
              ) : null}
            </div>
            {!CLOUD ? (
              <select className="browser-app-select" value={externalApp} onChange={(event) => setExternalApp(event.target.value)} aria-label="系统浏览器" title="选择系统浏览器">
                <option value="default">默认</option>
                <option value="chrome">Chrome</option>
                <option value="firefox">Firefox</option>
                <option value="cloak">CloakBrowser</option>
                <option value="edge">Edge</option>
                <option value="safari">Safari</option>
              </select>
            ) : null}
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

        <AiBrowseBar
          ai={aiForBar}
          onTakeover={takeoverAi}
          onResume={resumeAi}
          onStop={stopAi}
          onReadCurrent={readCurrentWithAi}
          onToggleDetail={toggleAiDetail}
          onOpenSource={openAiSource}
          onOpenSearchTab={() => {
            const searchTab = tabsRef.current.find((tab) => tab.kind === 'search')
            if (searchTab) { setActiveId(searchTab.id); setMobilePane('page') } else if (ai.query) startSearchTab(ai.query)
          }}
        />

        <div className="browser-body">
          {body}
        </div>

        {toast?.text ? (
          <div className={`browser-statusbar is-${toast.tone}`} role="status" aria-live="polite">
            <span>{toast.text}</span>
            <button type="button" onClick={() => showToast('', 'info', 1)} aria-label="关闭提示"><X size={11} /></button>
          </div>
        ) : null}
      </div>

      <TaskMode
        open={taskOpen}
        onClose={() => setTaskOpen(false)}
        onNavigate={onNavigate}
        showToast={showToast}
      />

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