import React, { Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import { motion } from 'framer-motion'
import {
  Home, Network, MessagesSquare, Layers, Users, ReceiptText, Settings, User,
  Bot, Brain, Plus, WifiOff, RefreshCw, CalendarDays, Frame, Workflow, Globe2, ShieldCheck, Castle, Compass, MoonStar, Lock,
} from 'lucide-react'
import DriftWall from '../components/bits/comp/DriftWall.jsx'
import SideRail from '../components/SideRail.jsx'
import MobileDock from '../components/MobileDock.jsx'
import ScrollAxis from '../components/ScrollAxis.jsx'
import CoisleMark from '../components/CoisleMark.jsx'
import RuntimeBoundary from '../components/RuntimeBoundary.js'
import NotificationBell from '../components/NotificationBell.jsx'
import GlobalAssistant from '../components/GlobalAssistant.jsx'
import SessionStrip from '../components/SessionStrip.jsx'
import CommandPaletteHost from '../motion/CommandPaletteHost.jsx'
import '../styles/global-focus.css'
import SwipeToast from '../components/bits/micro/SwipeToast.jsx'
import IslandBar, { DEFAULT_AGENTS } from './IslandBar.jsx'
import { islandStore } from '../components/island/island-store.js'
import { dueReminders, markFired } from '../lib/reminders.js'
import { readShareFromLocation, sharePrompt, stripShareFromLocation } from '../lib/share-link.js'
import SupervisorChat from '../components/SupervisorChat.jsx'
import ChatView from './chat/ChatView.jsx'
const VaultView = React.lazy(() => import('./vault/VaultView.jsx'))
const PalaceView = React.lazy(() => import('./palace/PalaceView.jsx'))
const CanvasView = React.lazy(() => import('./canvas/CanvasView.jsx'))
const BrowserView = React.lazy(() => import('./browser/BrowserView.jsx'))
const DreamView = React.lazy(() => import('./dream/DreamView.jsx'))
const MindMapView = React.lazy(() => import('./mindmap/MindMapView.jsx'))
const WorkflowsView = React.lazy(() => import('./workflows/WorkflowsView.jsx'))
const CardsView = React.lazy(() => import('./cards/CardsView.jsx'))
const PlanView = React.lazy(() => import('./plan/PlanView.jsx'))
const RegionView = React.lazy(() => import('./region/RegionView.jsx'))
const CommonsView = React.lazy(() => import('./commons/CommonsView.jsx'))
const CommunityView = React.lazy(() => import('./community/CommunityView.jsx'))
const ReceiptView = React.lazy(() => import('./receipt/ReceiptView.jsx'))
const SettingsView = React.lazy(() => import('./settings/SettingsView.jsx'))
const ProfileView = React.lazy(() => import('./profile/ProfileView.jsx'))
const AdminView = React.lazy(() => import('./admin/AdminView.jsx'))
import Stepper from '../components/Stepper.jsx'
import StudyLock from '../components/growth/StudyLock.jsx'
import { useApp } from '../lib/app-context.jsx'
import { getAdminIdentity } from '../lib/api.js'
import { api, appendEventsApi } from '../lib/api.js'
import { focusTimer } from '../lib/focus-timer.js'
import { commitmentLock } from '../lib/commitment-lock.js'
import { readScoped, removeScoped, setOwnerScope, writeScoped } from '../lib/owner-scope.js'
import { cx, useToast } from './shared.js'

const VIEWS = ['chat', 'vault', 'palace', 'canvas', 'browser', 'mindmap', 'workflows', 'cards', 'plan', 'teams', 'commons', 'dream', 'community', 'receipt', 'settings', 'profile', 'admin']
// 「承诺」锁住的娱乐 / 非学习入口；「严格」只放行学习入口。
const LEISURE_VIEWS = new Set(['dream', 'community', 'commons'])
const STRICT_LEARNING_VIEWS = new Set(['chat', 'vault', 'palace', 'canvas', 'browser', 'mindmap', 'workflows', 'cards', 'plan', 'teams'])
const VIEW_LABELS = {
  chat: '对话', vault: '笔记与图谱', palace: '知栖', canvas: '画布', browser: '浏览器', mindmap: '思维导图',
  workflows: '工作流', cards: '闪卡', plan: '伴学计划', teams: '专家团', commons: '经验', dream: '梦境',
  community: '知识社区', receipt: '学习回执', settings: '设置', profile: '个人主页', admin: '站长管理', new: '新对话',
}

export default function Shell({ pendingPrompt = null, onPromptConsumed = null }) {
  const { status, statusError, config, vault, offline, saveConfig, activeProfile, cloud, needsLogin, login } = useApp()
  const [view, setView] = useState('chat')
  const [payload, setPayload] = useState(null)
  const [chatKey, setChatKey] = useState(0)
  const [railWidth, setRailWidth] = useState(() => {
    try { return Math.max(76, Math.min(280, Number(readScoped('coisle.railWidth')) || 206)) } catch { return 206 }
  })
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try { return readScoped('coisle.railCollapsed') === '1' } catch { return false }
  })
  const [railAuto, setRailAuto] = useState(() => {
    try { return readScoped('coisle.railAuto') === '1' } catch { return false }
  })
  const [railHover, setRailHover] = useState(false)
  const [railDragging, setRailDragging] = useState(false)
  const [customAgents, setCustomAgents] = useState(() => {
    try { const saved = JSON.parse(readScoped('coisle.agents.v1') || '[]'); return Array.isArray(saved) ? saved : [] } catch { return [] }
  })
  const [agentId, setAgentId] = useState(() => {
    try { return readScoped('coisle.agent') || 'general' } catch { return 'general' }
  })
  // undefined = 身份仍在确认；null = 接口缺失/失败（本地无该接口时同样落到这里）
  const [adminIdentity, setAdminIdentity] = useState(undefined)
  const [theme, setTheme] = useState(() => {
    try { return readScoped('coisle.theme') || 'light' } catch { return 'light' }
  })
  const [toast, showToast] = useToast()
  const lock = useSyncExternalStore(commitmentLock.subscribe, commitmentLock.getSnapshot, commitmentLock.getSnapshot)
  const [lockWake, setLockWake] = useState(0)
  const strictLocked = lock.status === 'active' && lock.level === 'strict'
  const commitLocked = lock.status === 'active' && lock.level === 'commit'

  useEffect(() => {
    const open = () => setSupervisorOpen(true)
    const close = () => setSupervisorOpen(false)
    window.addEventListener('coisle:supervisor-open', open)
    window.addEventListener('coisle:supervisor-close', close)
    return () => {
      window.removeEventListener('coisle:supervisor-open', open)
      window.removeEventListener('coisle:supervisor-close', close)
    }
  }, [])

  // 站内分享：链接片段里带着摘要；导入后立即从地址栏移除，避免刷新重复发送。
  useEffect(() => {
    const data = readShareFromLocation()
    if (!data) return
    stripShareFromLocation()
    setChatPrompt({
      id: `share_${Date.now().toString(36)}`,
      text: sharePrompt(data),
      shareTitle: data.title,
      draftOnly: true,
    })
    setView('chat')
    showToast(`已把站内分享《${data.title}》放进输入框；确认后再发送给模型`, 'info')
  }, [showToast])

  // 本机提醒：每 20 秒检查一次；到点用灵动岛响铃 + 应用内提示。
  useEffect(() => {
    const tick = () => {
      const due = dueReminders()
      for (const item of due) {
        markFired(item.id)
        islandStore.ring(`提醒：${item.text}`)
        showToast(`提醒：${item.text}`, 'info', 9000)
      }
    }
    tick()
    const timer = window.setInterval(tick, 20000)
    return () => window.clearInterval(timer)
  }, [showToast])

  useEffect(() => {
    const onLock = (event) => {
      const detail = event?.detail
      if (detail?.status === 'aborted' && detail.level === 'strict') {
        showToast('已紧急退出严格模式：不扣分、不写画像。', 'warn')
      }
    }
    window.addEventListener('coisle:commitment-lock', onLock)
    return () => window.removeEventListener('coisle:commitment-lock', onLock)
  }, [showToast])
  const [onboardOpen, setOnboardOpen] = useState(() => {
    // 从开屏直接带着问题进来时，先把问题接住；引导留到下次冷启动。
    if (pendingPrompt?.text) return false
    try { return !localStorage.getItem('coisle.onboarded') } catch { return false }
  })

  // 已有模型或笔记的老用户，不再被首跑引导挡住整站。
  useEffect(() => {
    if (!onboardOpen || status !== 'ready') return
    const hasProfile = (config?.profiles || []).length > 0
    const hasNotes = (vault?.notes || []).length > 0
    if (!hasProfile && !hasNotes) return
    setOnboardOpen(false)
    try { localStorage.setItem('coisle.onboarded', '1') } catch { /* ignore */ }
  }, [onboardOpen, status, config, vault])
  const [morphOpen, setMorphOpen] = useState(false)
  const [morphGone, setMorphGone] = useState(false)
  const [assistantSignal, setAssistantSignal] = useState(0)
  const [chatPrompt, setChatPrompt] = useState(null)
  const [supervisorOpen, setSupervisorOpen] = useState(false)

  useEffect(() => {
    // 某些浏览器在聚焦离屏按钮时会把 overflow:hidden 的窗口横向滚动，强制归零
    requestAnimationFrame(() => {
      const backdrop = document.querySelector('.app-backdrop')
      if (backdrop) { backdrop.scrollLeft = 0; backdrop.scrollTop = 0 }
    })
  }, [view, payload])

  useEffect(() => {
    let alive = true
    api('/api/me')
      .then((data) => {
        if (!alive) return
        setOwnerScope(data?.user?.id || '')
        focusTimer.setOwner(data?.user?.id || '')
        setTheme(readScoped('coisle.theme') || 'light')
        setRailWidth(Math.max(76, Math.min(280, Number(readScoped('coisle.railWidth')) || 206)))
        setRailCollapsed(readScoped('coisle.railCollapsed') === '1')
        setRailAuto(readScoped('coisle.railAuto') === '1')
        try {
          const saved = JSON.parse(readScoped('coisle.agents.v1') || '[]')
          setCustomAgents(Array.isArray(saved) ? saved : [])
        } catch { setCustomAgents([]) }
        setAgentId(readScoped('coisle.agent') || 'general')
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try { writeScoped('coisle.theme', theme) } catch { /* ignore */ }
  }, [theme])

  // 设置页的「灯绳」直接改 documentElement；这里同步 React 状态，避免下一次渲染把它覆盖回去
  useEffect(() => {
    const onTheme = (event) => {
      const next = event?.detail?.theme
      if (next === 'light' || next === 'dark') setTheme(next)
    }
    window.addEventListener('coisle:theme', onTheme)
    return () => window.removeEventListener('coisle:theme', onTheme)
  }, [])

  useEffect(() => {
    let alive = true
    getAdminIdentity()
      .then((data) => { if (alive) setAdminIdentity(data && typeof data === 'object' ? data : null) })
      .catch(() => { if (alive) setAdminIdentity(null) })
    return () => { alive = false }
  }, [])

  // 站长身份：云端 /api/admin/identity 返回 { isAdmin, isOwner }；
  // 兼容返回 authenticated 的部署。只有明确为 true 才展示任何管理入口。
  const adminGranted = adminIdentity?.isOwner === true
  const adminReady = adminIdentity !== undefined

  useEffect(() => {
    const clearHash = () => {
      try { history.replaceState(null, '', `${window.location.pathname}${window.location.search}`) } catch { /* ignore */ }
    }
    const sync = () => {
      if (typeof window === 'undefined' || window.location.hash !== '#admin') return
      if (strictLocked) {
        clearHash()
        showToast('严格模式进行中：先完成当前任务或紧急退出。', 'warn')
        setLockWake((value) => value + 1)
        return
      }
      if (adminGranted) { setView('admin'); setPayload(null); return }
      if (adminReady) {
        clearHash()
        setView('chat')
        showToast('无权访问：仅站长可进入管理面板', 'warn')
      }
    }
    sync()
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [adminGranted, adminReady, showToast, strictLocked])

  useEffect(() => {
    const shortcut = (event) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'a') return
      event.preventDefault()
      if (strictLocked) {
        showToast('严格模式进行中：先完成当前任务或紧急退出。', 'warn')
        setLockWake((value) => value + 1)
        return
      }
      if (!adminGranted) { showToast('无权访问：仅站长可进入管理面板', 'warn'); return }
      try { window.location.hash = 'admin' } catch { /* ignore */ }
      setView('admin')
      setPayload(null)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [adminGranted, showToast, strictLocked])

  useEffect(() => {
    let raf2
    const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setMorphOpen(true)) })
    const t = setTimeout(() => setMorphGone(true), 1150)
    return () => { cancelAnimationFrame(raf1); if (raf2) cancelAnimationFrame(raf2); clearTimeout(t) }
  }, [])

  /*
   * 长任务记录器。有些卡顿只在真人的前台标签页里出现（隐藏标签会暂停 rAF，
   * 自动化环境测不出来），所以这里把证据落到站点自己的事件日志里：
   * 下次谁点动了什么卡住，日志里就有毫秒数与触发元素，不用靠用户描述。
   */
  useEffect(() => {
    let last = 0
    const report = (payload) => {
      const now = Date.now()
      // 一次会话最多留几条，别把日志刷成噪音
      if (now - last < 4000) return
      last = now
      try { appendEventsApi([{ type: 'ui.longtask', actor: 'system', payload }]).catch(() => {}) } catch { /* 日志失败不能拖垮界面 */ }
    }
    let observer = null
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > 350) report({ ms: Math.round(entry.duration), via: 'longtask', target: String(entry.name || '').slice(0, 40) })
        }
      })
      observer.observe({ entryTypes: ['longtask'] })
    } catch { /* 不支持就退回帧间隔 */ }
    let prev = performance.now()
    let raf = 0
    const loop = () => {
      const now = performance.now()
      const gap = now - prev
      prev = now
      // 只在页面真的可见时判帧：隐藏标签 rAF 被浏览器暂停，gap 大不代表卡
      if (document.visibilityState === 'visible' && gap > 500) {
        const active = document.activeElement
        report({ ms: Math.round(gap), via: 'framegap', target: String(active?.className || active?.tagName || '').slice(0, 60) })
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => { if (raf) cancelAnimationFrame(raf); observer?.disconnect?.() }
  }, [])

  /*
   * 自治区开关由站长在站点策略里控制，/api/health 会把结果带下来。
   * 这里只负责"入口消失"；真正的关闭发生在服务端（/region/api/* 一律 410），
   * 所以即使有人直接敲 /region/index.html 也只剩一块关停提示。
   */
  const [regionEnabled, setRegionEnabled] = useState(true)
  useEffect(() => {
    let alive = true
    api('/api/health').then((data) => {
      if (alive && data && data.regionEnabled === false) setRegionEnabled(false)
    }).catch(() => { /* 读不到就保持可见：不能因为一次探测失败把功能藏掉 */ })
    return () => { alive = false }
  }, [])

  // 全站锁：严格模式只放行学习入口；承诺模式锁娱乐/非学习入口。
  const lockBlocks = (id) => {
    if (id === 'teams' && !regionEnabled) return true
    if (!id || id === 'new') return false
    if (strictLocked) return !STRICT_LEARNING_VIEWS.has(id)
    if (commitLocked) return LEISURE_VIEWS.has(id)
    return false
  }

  const denyLocked = (id) => {
    const label = VIEW_LABELS[id] || id
    if (id === 'teams' && !regionEnabled) {
      showToast('自治区已由站长关闭。恢复入口在管理面板 → 站点管理。', 'warn')
      return
    }
    if (strictLocked) {
      showToast(`严格模式进行中：「${label}」暂不可用。先完成当前任务，或通过练习题解锁。`, 'warn')
      setLockWake((value) => value + 1)
      return
    }
    showToast(`承诺专注进行中：「${label}」已锁定。先完成本次专注，或在个人主页紧急退出。`, 'warn')
  }

  const navigate = (next, nextPayload = null) => {
    if (!VIEWS.includes(next)) return
    if (lockBlocks(next)) { denyLocked(next); return }
    if (next !== 'admin' && typeof window !== 'undefined' && window.location.hash === '#admin') {
      try { history.replaceState(null, '', `${window.location.pathname}${window.location.search}`) } catch { /* ignore */ }
    }
    if (next === 'chat' && nextPayload?.newChat) {
      setChatKey((k) => k + 1)
      setChatPrompt(null)
      onPromptConsumed?.()
      clearLastConversation()
    }
    if (next === 'chat' && nextPayload?.prompt) {
      setChatPrompt({
        id: `inject_${Date.now().toString(36)}`,
        text: String(nextPayload.prompt),
        conceptId: String(nextPayload.conceptId || '').slice(0, 120),
        conceptName: String(nextPayload.conceptName || '').slice(0, 160),
      })
      setView('chat')
      setPayload(null)
      return
    }
    setView(next)
    setPayload(nextPayload)
  }

  const clearLastConversation = () => {
    // ChatView 既写过 scoped key，也写过裸 key；两边都清，否则重新挂载时会把
    // 上一段对话读回来，看起来像「点加号闪退 / 新对话没生效」。
    try { removeScoped('coisle.lastConv') } catch { /* ignore */ }
    try { localStorage.removeItem('coisle.lastConv') } catch { /* ignore */ }
  }

  const newChat = () => {
    setChatKey((k) => k + 1)
    setView('chat')
    setPayload(null)
    setChatPrompt(null)
    onPromptConsumed?.()
    clearLastConversation()
  }

  const onItem = (id) => {
    if (lockBlocks(id)) { denyLocked(id); return }
    if (id !== 'admin' && typeof window !== 'undefined' && window.location.hash === '#admin') {
      try { history.replaceState(null, '', `${window.location.pathname}${window.location.search}`) } catch { /* ignore */ }
    }
    if (id === 'new') { newChat(); return }
    if (id === 'admin') {
      if (!adminGranted) {
        // 防御：入口本不应渲染；即使被脚本触发也不放行
        showToast('无权访问：仅站长可进入管理面板', 'warn')
        navigate('settings')
        return
      }
      try { window.location.hash = 'admin' } catch { /* ignore */ }
      setView('admin')
      setPayload(null)
      return
    }
    if (id === view) return
    setView(id)
    setPayload(null)
  }

  const MOBILE_QUERY = '(max-width: 760px) and (hover: none) and (pointer: coarse)'
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY)
    const read = () => setIsMobile(mq.matches)
    read()
    mq.addEventListener('change', read)
    return () => mq.removeEventListener('change', read)
  }, [])

  const sidebarItems = [
    { id: 'new', icon: Plus, label: '新对话', active: false },
    { id: 'chat', icon: MessagesSquare, label: '对话', active: view === 'chat' },
    { id: 'vault', icon: Network, label: '笔记与图谱', active: view === 'vault' },
    { id: 'palace', icon: Castle, label: '知栖', active: view === 'palace' },
    { id: 'canvas', icon: Frame, label: '画布', active: view === 'canvas' },
    { id: 'browser', icon: Compass, label: '浏览器', active: view === 'browser' },
    { id: 'mindmap', icon: Brain, label: '思维导图', active: view === 'mindmap' },
    { id: 'workflows', icon: Workflow, label: '工作流', active: view === 'workflows' },
    { id: 'cards', icon: Layers, label: '闪卡', active: view === 'cards' },
    { id: 'plan', icon: CalendarDays, label: '伴学计划', active: view === 'plan' },
    ...(regionEnabled ? [{ id: 'teams', icon: Bot, label: '专家团', active: view === 'teams' }] : []),
    { id: 'commons', icon: Users, label: '经验', active: view === 'commons' },
    { id: 'dream', icon: MoonStar, label: '梦境', active: view === 'dream' },
    { id: 'community', icon: Globe2, label: '知识社区', active: view === 'community' },
    { id: 'receipt', icon: ReceiptText, label: '学习回执', active: view === 'receipt' },
    { id: 'settings', icon: Settings, label: '设置', active: view === 'settings' },
    ...(adminGranted ? [{ id: 'admin', icon: ShieldCheck, label: '站长管理', active: view === 'admin' }] : []),
    { id: 'profile', icon: User, label: '个人主页', active: view === 'profile' },
  ]
  // 锁定态只改导航呈现；真正拦截在 onItem / navigate 里。
  const navItems = sidebarItems.map((item) => (lockBlocks(item.id)
    ? { ...item, icon: Lock, label: `${item.label} · 锁定` }
    : item))

  const profiles = config?.profiles || []
  const agents = [...DEFAULT_AGENTS, ...customAgents.map((a) => ({ ...a, icon: Bot }))]
  const selectedAgent = agents.find((a) => a.id === agentId) || agents[0]

  const importAgents = (list) => {
    if (!Array.isArray(list) || !list.length) {
      showToast('导入失败：请选择 COISLE 专家 JSON', 'warn')
      return
    }
    const normalized = list
      .filter((a) => a && a.name && a.instructions)
      .map((a, i) => ({
        id: `custom_${Date.now().toString(36)}_${i}`,
        name: String(a.name).slice(0, 40),
        desc: String(a.desc || a.description || '导入的专家').slice(0, 80),
        instructions: String(a.instructions).slice(0, 4000),
      }))
    if (!normalized.length) { showToast('没有可导入的专家（需要 name + instructions）', 'warn'); return }
    const next = [...customAgents, ...normalized]
    setCustomAgents(next)
    try { writeScoped('coisle.agents.v1', JSON.stringify(next)) } catch { /* ignore */ }
    showToast(`已导入 ${normalized.length} 位专家`, 'success')
  }

  const effectiveCollapsed = railAuto ? !railHover : railCollapsed
  const railEfectiveWidth = effectiveCollapsed ? 66 : railWidth
  const EXPANDED_MIN = 160

  const rememberExpandedWidth = (w) => {
    if (w >= EXPANDED_MIN) {
      try { writeScoped('coisle.railExpandedWidth', String(w)) } catch { /* ignore */ }
    }
  }

  const expandRail = () => {
    let next = railWidth
    if (next < EXPANDED_MIN) {
      try { next = Math.max(EXPANDED_MIN, Number(readScoped('coisle.railExpandedWidth')) || 206) } catch { next = 206 }
    }
    setRailWidth(next)
    setRailCollapsed(false)
    try { writeScoped('coisle.railWidth', String(next)) } catch { /* ignore */ }
  }

  const toggleRail = () => {
    const wasAuto = railAuto
    const currentlyCollapsed = wasAuto ? !railHover : railCollapsed
    if (wasAuto) {
      // 自动收展时点「收起/展开」视为一次明确的手动选择：先退出自动模式。
      setRailAuto(false)
      setRailHover(false)
      try { writeScoped('coisle.railAuto', '0') } catch { /* ignore */ }
    }
    if (currentlyCollapsed) {
      expandRail()
      try { writeScoped('coisle.railCollapsed', '0') } catch { /* ignore */ }
      return
    }
    rememberExpandedWidth(railWidth)
    setRailCollapsed(true)
    try { writeScoped('coisle.railCollapsed', '1') } catch { /* ignore */ }
  }

  const toggleRailAuto = () => {
    const next = !railAuto
    setRailAuto(next)
    setRailHover(false)
    try { writeScoped('coisle.railAuto', next ? '1' : '0') } catch { /* ignore */ }
  }

  const startRailDrag = (e) => {
    if (e.button !== undefined && e.button !== 0) return
    e.preventDefault()
    const startX = e.clientX
    const startWidth = effectiveCollapsed ? 66 : railWidth
    let latest = Math.max(76, startWidth)
    let expanded = !effectiveCollapsed
    setRailDragging(true)
    try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
    if (railAuto) {
      setRailAuto(false)
      try { writeScoped('coisle.railAuto', '0') } catch { /* ignore */ }
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const move = (ev) => {
      latest = Math.max(76, Math.min(320, startWidth + ev.clientX - startX))
      if (!expanded) { expanded = true; setRailCollapsed(false) }
      setRailWidth(latest)
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      setRailDragging(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      rememberExpandedWidth(latest)
      try {
        writeScoped('coisle.railWidth', String(latest))
        writeScoped('coisle.railCollapsed', '0')
      } catch { /* ignore */ }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  const onSelectProfile = async (id) => {
    try {
      await saveConfig({ activeProfileId: id })
      const p = profiles.find((x) => x.id === id)
      showToast(`已切换到 ${p?.model || '模型'}`, 'success')
    } catch (err) {
      showToast(err.message || '切换失败', 'warn')
    }
  }

  const renderView = () => {
    if (status === 'loading') {
      return (
        <div className="ui-empty" style={{ height: '100%' }}>
          <RefreshCw size={22} className="ui-spin" color="var(--accent)" />
          <div className="serif-display" style={{ fontSize: 22, marginTop: 8 }}>{cloud ? '正在连接云端工作台…' : '正在读取本地工作台…'}</div>
          <div className="ui-muted">{cloud ? '笔记、闪卡与对话从你的 Qoder 账号加载。' : '笔记、闪卡与对话都从本机加载。'}</div>
        </div>
      )
    }
    if (status === 'error') {
      return (
        <div className="ui-empty" style={{ height: '100%' }}>
          <WifiOff size={24} color="var(--sem-warn)" />
          <div className="serif-display" style={{ fontSize: 24 }}>{cloud ? '云端服务连接失败' : '本地服务连接失败'}</div>
          <div className="ui-muted">{statusError}</div>
          <div className="ui-mono">{cloud ? window.location.host : 'cd coisle/app && npm run dev'}</div>
          <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={() => window.location.reload()}>重试</button>
        </div>
      )
    }
    switch (view) {
      case 'chat': return null
      case 'vault': return <VaultView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      case 'palace': return <PalaceView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      case 'canvas': return <CanvasView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      case 'browser': return <BrowserView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      case 'mindmap': return <MindMapView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      case 'workflows': return <WorkflowsView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      case 'cards': return <CardsView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      case 'plan': return <PlanView payload={payload} onConsumePayload={() => setPayload(null)} onNavigate={navigate} />
      // 旧版专家团界面已下线：这里只保留自治区（TeamsView 里的 RunCard 仍被对话与全局 AI 复用）
      case 'teams': return (
        <RegionView
          cloud={cloud}
          theme={theme}
          onNavigate={navigate}
        />
      )
      case 'commons': return <CommonsView />
      case 'dream': return <DreamView onNavigate={navigate} />
      case 'community': return <CommunityView onNavigate={navigate} />
      case 'receipt': return <ReceiptView onNavigate={navigate} />
      case 'settings': return <SettingsView payload={payload} onConsumePayload={() => setPayload(null)} canAdmin={adminGranted} />
      case 'admin': return <AdminView canAdmin={adminGranted} onBack={() => navigate('chat')} />
      case 'profile': return <ProfileView onNavigate={navigate} />
      default: return null
    }
  }

  const out = [0.22, 1, 0.36, 1]

  if (cloud && (needsLogin || status === 'offline' || status === 'error')) {
    return (
      <div className="app-backdrop" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div className="glass" style={{ maxWidth: 460, padding: '34px 32px', textAlign: 'center' }}>
          <CoisleMark size={44} />
          <div className="serif-display" style={{ fontSize: 26, marginTop: 16 }}>
            {needsLogin ? '登录 Qoder 使用云端版' : '云端暂时不可用'}
          </div>
          <p className="ui-muted" style={{ marginTop: 10, lineHeight: 1.8 }}>
            {needsLogin
              ? 'COISLE 已部署在云端：笔记、闪卡、对话与公共 API 都按 Qoder 账号同步。登录后不会再出现本地降级数据。'
              : (statusError || '请检查网络后重试。')}
          </p>
          <div style={{ marginTop: 18, display: 'flex', gap: 10, justifyContent: 'center' }}>
            {needsLogin
              ? <button type="button" className="ui-btn ui-btn-primary ui-btn-md" onClick={login}>登录 Qoder</button>
              : <button type="button" className="ui-btn ui-btn-primary ui-btn-md" onClick={() => window.location.reload()}>重试</button>}
          </div>
          <div className="ui-mono" style={{ marginTop: 16, fontSize: 11, opacity: 0.7 }}>{window.location.host}</div>
        </div>
      </div>
    )
  }

  return (
    <div className="app-backdrop">
      <div className="aurora-blob aurora-a" aria-hidden="true" />
      <div className="aurora-blob aurora-b" aria-hidden="true" />
      <div className="aurora-blob aurora-c" aria-hidden="true" />

      <DriftWall density={2} className="app-drift" />

      <motion.div
        className="app-window"
        initial={{ opacity: 0, y: 18, scale: 0.992 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: out }}
      >
        <div className="window-chrome">
          <NotificationBell onNavigate={navigate} />
        </div>

        <motion.div
          className="model-pill-wrap"
          initial={{ opacity: 0, y: -14, x: '-50%' }}
          animate={{ opacity: 1, y: 0, x: '-50%' }}
          transition={{ delay: 0.26, duration: 0.45, ease: out }}
        >
          <IslandBar
            profiles={profiles}
            activeId={config?.activeProfileId}
            onSelectModel={onSelectProfile}
            agent={selectedAgent}
            agents={agents}
            onSelectAgent={(a) => { setAgentId(a.id); try { writeScoped('coisle.agent', a.id) } catch { /* ignore */ } }}
            onManage={() => navigate('settings')}
            onCreate={() => navigate('settings', { addProfile: true })}
            onImportAgent={importAgents}
            onOpenAssistant={() => setAssistantSignal((n) => n + 1)}
            onOpenBrowser={(url) => navigate('browser', { url })}
            offline={offline}
          />
        </motion.div>

        <motion.aside
          className="app-rail"
          initial={{ x: -22, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ delay: 0.2, duration: 0.45, ease: out }}
          onMouseEnter={() => { if (railAuto) setRailHover(true) }}
          onMouseLeave={() => { if (railAuto) setRailHover(false) }}
        >
          <SideRail
            items={navItems}
            onItem={onItem}
            theme={theme}
            width={railEfectiveWidth}
            collapsed={effectiveCollapsed}
            dragging={railDragging}
            onToggleCollapse={toggleRail}
            auto={railAuto}
            onToggleAuto={toggleRailAuto}
            onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          />
        </motion.aside>

        <div
          className="rail-resize"
          onPointerDown={startRailDrag}
          onDoubleClick={() => {
            setRailWidth(206)
            setRailCollapsed(false)
            try {
              writeScoped('coisle.railWidth', '206')
              writeScoped('coisle.railCollapsed', '0')
            } catch { /* ignore */ }
          }}
          title="拖动调整侧栏宽度 · 双击恢复"
          style={{ left: 16 + railEfectiveWidth }}
        />

        <motion.main
          className="app-main"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.28, duration: 0.55, ease: out }}
          style={{ paddingLeft: effectiveCollapsed ? 92 : railEfectiveWidth + 32 }}
        >
          {/* 对话常驻挂载：切换设置/笔记时不再卸载 ChatView，避免恢复对话与发送请求竞态。 */}
          <div className="chat-persist-pane" style={{ display: view === 'chat' ? 'block' : 'none', height: '100%' }}>
            <RuntimeBoundary label="对话" variant="view" resetKey={`chat-${chatKey}`}>
              <ChatView
                key={chatKey}
                onNavigate={navigate}
                agent={selectedAgent}
                pendingPrompt={chatPrompt || pendingPrompt}
                onPromptConsumed={() => { setChatPrompt(null); onPromptConsumed?.() }}
              />
            </RuntimeBoundary>
          </div>
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 10, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 0.4, ease: out }}
            style={{ height: '100%', display: view === 'chat' ? 'none' : 'block', overflowY: 'auto' }}
          >
            <Suspense fallback={<div className="ui-muted" style={{ padding: 32, textAlign: 'center' }}>正在打开…</div>}>
              <RuntimeBoundary label={VIEW_LABELS[view] || '页面'} variant="view" resetKey={view}>
                {renderView()}
              </RuntimeBoundary>
            </Suspense>
          </motion.div>
        </motion.main>

        <SessionStrip view={view} onNavigate={navigate} />

        {isMobile && (
          <MobileDock
            items={navItems}
            onItem={onItem}
            onAssistant={() => setAssistantSignal((n) => n + 1)}
          />
        )}

        <ScrollAxis view={view} />
      </motion.div>

      <Stepper
        open={onboardOpen}
        onClose={() => {
          setOnboardOpen(false)
          try { localStorage.setItem('coisle.onboarded', '1') } catch { /* ignore */ }
        }}
        onNavigate={(target) => {
          setOnboardOpen(false)
          try { localStorage.setItem('coisle.onboarded', '1') } catch { /* ignore */ }
          navigate(target)
        }}
      />

      {!morphGone && <div className={cx('coisle-morph', morphOpen && 'is-open')} />}

      {offline && (
        <div
          style={{
            position: 'fixed', right: 34, bottom: 84, zIndex: 150,
            display: 'inline-flex', alignItems: 'center', gap: 7,
            padding: '6px 12px', borderRadius: 99, fontSize: 11,
            background: 'var(--sem-warn-soft)', color: 'var(--sem-warn)',
            border: '1px solid var(--sem-warn-soft)', fontFamily: 'var(--font-mono)',
            backdropFilter: 'blur(16px)',
          }}
        >
          <WifiOff size={11} /> 本地服务未连接 · 降级模式
        </div>
      )}

      <RuntimeBoundary label="专注锁" variant="card">
        <StudyLock wakeSignal={lockWake} onNavigate={navigate} />
      </RuntimeBoundary>

      <SwipeToast toast={toast} />

      {/* 全局命令面板：⌘K 搜索对话 / 笔记 / 闪卡 / 专家，并执行动作 */}
      <CommandPaletteHost onNavigate={navigate} />

<RuntimeBoundary label="全局助手" variant="card">
        <GlobalAssistant view={view} onNavigate={navigate} openSignal={assistantSignal} />
      </RuntimeBoundary>

      <SupervisorChat
        open={supervisorOpen}
        onClose={() => setSupervisorOpen(false)}
        onNavigateTeam={(teamId) => { setSupervisorOpen(false); navigate('teams', { teamId }) }}
      />
    </div>
  )
}