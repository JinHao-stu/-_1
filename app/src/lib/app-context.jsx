import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import * as api from './api.js'
import { CLOUD, loginUrl } from './api.js'
import { fallbackCards, fallbackNotes } from '../data/fallback.js'
import { activeProfileOf, hasAnyUsableProfile, normalizeCardEntries, normalizeDiagnosis } from './ai.js'
import { findCardReviewConcept, normalizeAttemptMeta, normalizeMastery, recordMasteryAttempt } from './mastery.js'
import { createConversationSaveQueue } from './chat-concurrency.js'
import { flushEvents, logEvent as enqueueEvent } from './event-log.js'
import {
  isRecord, normalizeCanvas, normalizeCard, normalizeCardsPayload, normalizeCollectionPayload, normalizeConfig,
  normalizeExperience, normalizeMemory, normalizeMcp, normalizeNote, normalizePlugin, normalizePlan,
  normalizeReview, normalizeRun, normalizeSignals, normalizeSkill, normalizeSocial, normalizeTeams,
  normalizeVault, normalizeWorkflows, normalizeOfflineState, shouldUseRecoveryWorkspace,
} from './runtime-data.js'

const AppCtx = createContext(null)
const LS_KEY = 'coisle.local.v4'

const EMPTY_STATS = {
  notes: 0, links: 0, unresolved: 0, tags: 0,
  total: 0, due: 0, reviewedToday: 0, addedThisWeek: 0, retention: null, heatmap: {},
}

const EXPERIENCE_PROTOCOL = 'coisle.experience-pack/v1'
const PLUGIN_INSTRUCTIONS_MAX = 20000

function pluginListFromPayload(payload) {
  if (Array.isArray(payload)) return payload
  if (Array.isArray(payload?.plugins)) return payload.plugins
  if (payload?.plugin && typeof payload.plugin === 'object') return [payload.plugin]
  if (payload?.pack) {
    if (Array.isArray(payload.pack)) return payload.pack
    if (Array.isArray(payload.pack.plugins)) return payload.pack.plugins
    if (payload.pack.plugin && typeof payload.pack.plugin === 'object') return [payload.pack.plugin]
  }
  if (payload && typeof payload === 'object' && payload.name && payload.instructions) return [payload]
  return []
}

function localPluginRecord(raw, source = 'local') {
  const now = new Date().toISOString()
  const permissions = Array.isArray(raw?.permissions)
    ? raw.permissions.map((p) => String(p || '').trim().slice(0, 100)).filter(Boolean).slice(0, 20)
    : []
  return {
    id: `plugin_local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: String(raw?.name || '').trim().slice(0, 100),
    description: String(raw?.description || '').trim().slice(0, 500),
    author: String(raw?.author || '本地用户').trim().slice(0, 120) || '本地用户',
    version: String(raw?.version || '1.0.0').trim().slice(0, 40) || '1.0.0',
    type: raw?.type === 'connector' ? 'connector' : 'prompt',
    instructions: String(raw?.instructions || '').replace(/\u0000/g, '').trim().slice(0, PLUGIN_INSTRUCTIONS_MAX),
    permissions: [...new Set(permissions)],
    enabled: raw?.enabled !== false,
    source: source === 'import' || source === 'github' ? source : 'local',
    createdAt: now,
    updatedAt: now,
  }
}

function experienceKey(title, solution) {
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '').replace(/[\p{P}\p{S}]/gu, '')
  return `${norm(title)}|${norm(solution)}`
}

function localExperienceFeedback(card, helpful) {
  const validations = (Number(card.validations) || 0) + 1
  const positiveFeedback = (Number(card.positiveFeedback) || 0) + (helpful ? 1 : 0)
  let status = card.status
  const ratio = validations ? positiveFeedback / validations : 0
  if (status !== 'seed' && status !== 'draft' && validations >= 3) {
    if (ratio >= 0.6) status = 'published'
    else if (ratio < 0.4) status = 'retired'
  }
  return { validations, positiveFeedback, status }
}

function readLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (!raw) return null
    return JSON.parse(raw)
  } catch { return null }
}

function writeLocal(payload) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(payload)) } catch { /* quota */ }
}

function offlineDefaults() {
  return {
    config: {
      version: 'offline', profiles: [], activeProfileId: null, vaultPath: '', prefs: { defaultMode: 'guide', style: 'balanced', explainStyle: 'auto', sttProfileId: '', sttModel: 'whisper-1', temperature: 0.7, maxTokens: 4096 },
      dataDir: '(未连接本地服务)', vaultRoot: '(本地降级数据)', versionLabel: 'offline',
    },
    notes: fallbackNotes,
    cards: fallbackCards,
    reviews: [],
    conversations: [],
    memory: [],
    skills: [],
    runs: [],
    experiences: [],
    plugins: [],
    plan: { version: 1, courses: [], assignments: [], todos: [], checkins: [], mastery: normalizeMastery({}) },
    teams: { teams: [], runs: [], presets: [], chats: [] },
    social: null,
    canvas: { version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } },
    workflows: { version: 1, workflows: [] },
    mcp: { version: 1, servers: [] },
  }
}

function offlineInitial() {
  return normalizeOfflineState(readLocal(), offlineDefaults())
}

const safeText = (value) => typeof value === 'string' ? value : ''

// Config sanitization exposes hasKey rather than secrets. Keep that capability
// flag through the generic runtime normalizer so research can identify every
// callable configured profile, not only the active one.
function normalizeAppConfig(input, base = {}) {
  const normalized = normalizeConfig(input, base)
  const source = Array.isArray(input?.profiles) ? input.profiles : (Array.isArray(base?.profiles) ? base.profiles : [])
  const keyState = new Map(source.map((profile) => [profile?.id, profile?.hasKey === true]))
  return {
    ...normalized,
    profiles: normalized.profiles.map((profile) => ({ ...profile, hasKey: keyState.get(profile.id) === true })),
  }
}

function revisionOf(value) {
  const revision = Number(value)
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : null
}

function isUnsafeMastery(current, incoming) {
  const byId = new Map(current.map((concept) => [concept.id, concept]))
  return incoming.some((concept) => {
    const previous = byId.get(concept.id)
    return previous && (concept.attempts < previous.attempts || concept.correctCount < previous.correctCount)
  })
}

function normalizeConversation(raw) {
  if (!isRecord(raw)) return null
  const conversation = {
    ...raw,
    id: safeText(raw.id),
    title: safeText(raw.title),
    createdAt: safeText(raw.createdAt),
    updatedAt: safeText(raw.updatedAt),
    preview: safeText(raw.preview),
  }
  if (Array.isArray(raw.messages)) {
    conversation.messages = raw.messages.filter(isRecord).map((message) => ({
      ...message,
      id: safeText(message.id),
      role: message.role === 'user' ? 'user' : 'assistant',
      content: safeText(message.content),
      display: safeText(message.display),
      cards: normalizeCardEntries(message.cards),
      diagnosis: normalizeDiagnosis(message.diagnosis) || undefined,
      meta: isRecord(message.meta) ? {
        ...message.meta,
        profile: safeText(message.meta.profile),
        model: safeText(message.meta.model),
        contextNotes: Array.isArray(message.meta.contextNotes)
          ? message.meta.contextNotes.filter(isRecord).map((note) => ({ ...note, path: safeText(note.path), title: safeText(note.title) }))
          : [],
      } : undefined,
    }))
  }
  return conversation
}

function normalizeConversations(data) {
  return normalizeCollectionPayload(data, 'conversations').map(normalizeConversation).filter(Boolean)
}

export function AppProvider({ children }) {
  const [status, setStatus] = useState('loading') // loading | ready | offline | error
  const [statusError, setStatusError] = useState(null)
  const [needsLogin, setNeedsLogin] = useState(false)
  const [config, setConfig] = useState(null)
  const [vault, setVault] = useState({ root: '', notes: [], stats: { ...EMPTY_STATS } })
  const [cards, setCards] = useState({ items: [], reviews: [], stats: { ...EMPTY_STATS } })
  const [conversations, setConversations] = useState([])
  const [memory, setMemory] = useState([])
  const [skills, setSkills] = useState([])
  const [plugins, setPlugins] = useState([])
  const [runs, setRuns] = useState([])
  const [experiences, setExperiences] = useState([])
  const [plan, setPlan] = useState(() => ({ version: 1, courses: [], assignments: [], todos: [], checkins: [], mastery: normalizeMastery({}) }))
  const [teamsData, setTeamsData] = useState({ teams: [], runs: [], tasks: [], sources: [], presets: [], chats: [] })
  const [social, setSocial] = useState(() => ({ stars: 0, starred: false, ticket: '', rating: { average: 0, count: 0, mine: 0 }, donate: { enabled: false, title: '支持 COISLE', note: '', qr: '' } }))
  const [canvas, setCanvas] = useState(() => ({ version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } }))
  const [workflows, setWorkflows] = useState(() => ({ version: 1, workflows: [] }))
  const [mcp, setMcp] = useState(() => ({ version: 1, servers: [] }))
  const [signals, setSignals] = useState(null)
  const offlineRef = useRef(false)
  const localRef = useRef(null)
  const snapshotRef = useRef({})
  const configRef = useRef(config)
  const configSaveRef = useRef(Promise.resolve())
  const conversationSavesRef = useRef(null)
  const reviewRequestsRef = useRef(new Map())
  const masteryRequestsRef = useRef({ sequence: 0, appliedRevision: -1, appliedSequence: 0 })
  const planRef = useRef(plan)
  const canvasRequestsRef = useRef(0)
  planRef.current = plan

  // 网络恢复时立刻重放离线事件；重放按 id 去重，不会因为多次 flush 重复写入。
  useEffect(() => {
    const onOnline = () => { flushEvents().catch(() => undefined) }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  const applyMasteryResult = useCallback((sequence, result, options = {}) => {
    const offline = options.offline === true
    if (!result?.mastery) return result?.mastery || null
    const state = masteryRequestsRef.current
    const revision = revisionOf(result.revision)
    if (!offline && sequence < state.appliedSequence) return null
    if (!offline && revision !== null && revision < state.appliedRevision) return null
    setPlan((current) => {
      const mastery = normalizeMastery(result.mastery)
      const currentRevision = revisionOf(current.revision)
      const currentMastery = normalizeMastery(current.mastery)
      const stale = !offline && (
        (revision !== null && currentRevision !== null && revision < currentRevision)
        || (revision === null && isUnsafeMastery(currentMastery.concepts, mastery.concepts))
      )
      if (stale) return current
      return normalizePlan({
        ...current,
        revision: revision ?? currentRevision ?? 0,
        mastery,
        attemptIds: Array.isArray(result.attemptIds) ? result.attemptIds : current.attemptIds,
        cardReviewIds: Array.isArray(result.cardReviewIds) ? result.cardReviewIds : current.cardReviewIds,
      })
    })
    if (!offline) {
      state.appliedSequence = Math.max(state.appliedSequence, sequence)
      if (revision !== null) state.appliedRevision = Math.max(state.appliedRevision, revision)
    }
    return result.mastery
  }, [])

  const persistOffline = useCallback(() => {
    if (!offlineRef.current) return
    writeLocal(snapshotRef.current)
  }, [])

  // 离线状态下每次状态变化都落盘；避免在 setState 之后读到旧闭包导致丢改动
  useEffect(() => {
    const snapshot = {
      config,
      notes: vault.notes,
      cards: cards.items,
      reviews: cards.reviews,
      conversations: localRef.current?.conversations || conversations,
      memory,
      skills,
      plugins,
      runs,
      experiences,
      plan,
      teams: teamsData,
      social,
      canvas,
      workflows,
      mcp,
    }
    snapshotRef.current = snapshot
    if (offlineRef.current) writeLocal(snapshot)
  }, [config, vault.notes, cards.items, cards.reviews, conversations, memory, skills, plugins, runs, experiences, plan, teamsData, social, canvas, workflows, mcp])

  if (!conversationSavesRef.current) {
    conversationSavesRef.current = createConversationSaveQueue(
      async (record) => {
        if (offlineRef.current) {
          localRef.current = {
            ...(localRef.current || {}),
            conversations: [
              { ...record, updatedAt: record.updatedAt, messageCount: record.messages?.length || 0, preview: record.preview },
              ...(localRef.current?.conversations || []).filter((c) => c.id !== record.id),
            ],
          }
          persistOffline()
          return
        }
        await api.saveConversationApi(record.id, record)
      },
      async (id) => {
        if (offlineRef.current) {
          localRef.current = { ...(localRef.current || {}), conversations: (localRef.current?.conversations || []).filter((c) => c.id !== id) }
          persistOffline()
          return
        }
        await api.deleteConversationApi(id)
      },
    )
  }

  const applyVault = (data) => {
    const next = normalizeVault(data)
    setVault({ ...next, stats: { ...EMPTY_STATS, ...next.stats } })
  }

  const applyCards = (data) => {
    if (!data) return
    const next = normalizeCardsPayload(data)
    setCards({ ...next, stats: { ...EMPTY_STATS, ...next.stats } })
  }

  useEffect(() => {
    let alive = true
    const initialMasteryRequest = masteryRequestsRef.current.sequence
    const initialCanvasRequest = canvasRequestsRef.current
    ;(async () => {
      try {
        const [cfg, vaultData, cardsData, convData, memoryData, runsData, skillsData, expData, pluginsData] = await Promise.all([
          api.getConfig(), api.getVault(), api.getCards(), api.getConversations(), api.getMemory(), api.getRuns(), api.getSkills(), api.getExperiences(), api.listPlugins(),
        ])
        if (!alive) return
        offlineRef.current = false
        setConfig(normalizeAppConfig(cfg))
        applyVault(vaultData)
        applyCards(cardsData)
        setConversations(normalizeConversations(convData))
        setMemory(normalizeCollectionPayload(memoryData, 'memory').map(normalizeMemory))
        setRuns(normalizeCollectionPayload(runsData, 'runs').map(normalizeRun))
        setSkills(normalizeCollectionPayload(skillsData, 'skills').map(normalizeSkill))
        setExperiences(normalizeCollectionPayload(expData, 'cards').map(normalizeExperience))
        setPlugins(normalizeCollectionPayload(pluginsData, 'plugins').map(normalizePlugin))
        setStatus('ready')
        flushEvents().catch(() => {})
        Promise.allSettled([api.getPlan(), api.getTeams(), api.getSocial(), api.getCanvas(), api.getWorkflows(), api.getMcp(), api.getSignals()]).then(([p, t, s, c, w, m, sig]) => {
          if (!alive) return
          if (p.status === 'fulfilled' && p.value && masteryRequestsRef.current.sequence === initialMasteryRequest) setPlan(normalizePlan(p.value))
          if (t.status === 'fulfilled' && t.value) setTeamsData(normalizeTeams(t.value))
          if (s.status === 'fulfilled' && s.value) setSocial(normalizeSocial(s.value))
          if (c.status === 'fulfilled' && c.value && canvasRequestsRef.current === initialCanvasRequest) setCanvas(normalizeCanvas(c.value))
          if (w.status === 'fulfilled' && w.value) setWorkflows(normalizeWorkflows(w.value))
          if (m.status === 'fulfilled' && m.value) setMcp(normalizeMcp(m.value))
          if (sig.status === 'fulfilled' && sig.value?.signals) setSignals(normalizeSignals(sig.value))
          else if (sig.status === 'rejected') setSignals({ signals: [], error: sig.reason?.message || '主动发现暂时不可用' })
        })
      } catch (err) {
        if (!alive) return
        const authFailed = err?.code === 'login_required' || err?.status === 401 || (CLOUD && err?.status === 403)
        const local = offlineInitial()
        offlineRef.current = true
        localRef.current = local
        setConfig(local.config)
        setVault({ root: local.config.vaultRoot, notes: local.notes, stats: { ...EMPTY_STATS, notes: local.notes.length } })
        setCards({ items: local.cards, reviews: local.reviews, stats: { ...EMPTY_STATS, total: local.cards.length, due: local.cards.length } })
        setConversations(normalizeConversations(local.conversations))
        setMemory(local.memory.map(normalizeMemory))
        setRuns(local.runs.map(normalizeRun))
        setSkills(local.skills.map(normalizeSkill))
        setExperiences(local.experiences.map(normalizeExperience))
        setPlugins(local.plugins.map(normalizePlugin))
        setPlan(local.plan)
        setTeamsData(local.teams)
        setSocial(local.social)
        setCanvas(local.canvas)
        setWorkflows(local.workflows)
        setMcp(local.mcp)
        setStatus('offline')
        setNeedsLogin(authFailed)
        setStatusError(authFailed
          ? (err?.status === 403
            ? '登录状态已失效或当前浏览器尚未登录。请重新登录 Qoder 后继续。'
            : '登录 Qoder 后即可把笔记、卡片和对话同步到云端，并使用 AI 对话。')
          : (CLOUD ? '云端服务暂时不可用：当前为本地降级数据，未连接云端。' : '本地服务未启动：当前为降级模式，数据只保存在浏览器。'))
      }
    })()
    return () => { alive = false }
  }, [])

  const refreshVault = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getVault()
    applyVault(data)
  }, [])

  const refreshCards = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getCards()
    applyCards(data)
  }, [])

  // 主动式信号：由后端根据真实状态计算，前端只负责挂载与提议
  const refreshSignals = useCallback(async () => {
    if (offlineRef.current) { setSignals(null); return }
    try {
      const data = await api.getSignals()
      setSignals(data && Array.isArray(data.signals) ? normalizeSignals(data) : null)
    } catch (err) {
      setSignals({ signals: [], error: err?.message || '主动发现暂时不可用' })
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => { refreshSignals() }, 600)
    return () => clearTimeout(timer)
  }, [vault.notes, cards, plan, teamsData, runs, refreshSignals])

  const refreshConversations = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getConversations()
    setConversations(normalizeConversations(data))
  }, [])

  const refreshMemory = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getMemory()
    setMemory(normalizeCollectionPayload(data, 'memory').map(normalizeMemory))
  }, [])

  const refreshRuns = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getRuns()
    setRuns(normalizeCollectionPayload(data, 'runs').map(normalizeRun))
  }, [])

  const refreshExperiences = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getExperiences()
    setExperiences(normalizeCollectionPayload(data, 'cards').map(normalizeExperience))
  }, [])

  const refreshPlugins = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.listPlugins()
    setPlugins(normalizeCollectionPayload(data, 'plugins').map(normalizePlugin))
  }, [])

  const refreshSkills = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getSkills()
    setSkills(normalizeCollectionPayload(data, 'skills').map(normalizeSkill).filter(Boolean))
  }, [])

  // 配置保存串行化：模型切换、设置页保存与新增配置并发时，后到的旧快照不会覆盖新的 activeProfileId。
  const saveConfig = useCallback((patch) => {
    const run = async () => {
      const base = configRef.current
      let optimistic = null
      if (!offlineRef.current && patch?.activeProfileId && base?.profiles?.some((profile) => profile.id === patch.activeProfileId)) {
        optimistic = normalizeAppConfig({ ...base, activeProfileId: patch.activeProfileId }, base)
        configRef.current = optimistic
        setConfig(optimistic)
      }
      if (offlineRef.current) {
        const next = normalizeAppConfig({ ...base, ...patch, profiles: patch.profiles || base?.profiles }, base)
        configRef.current = next
        setConfig(next)
        return next
      }
      let saved
      try {
        saved = normalizeAppConfig(await api.saveConfigApi(patch), base)
      } catch (error) {
        if (optimistic && configRef.current === optimistic) {
          configRef.current = base
          setConfig(base)
        }
        throw error
      }
      configRef.current = saved
      setConfig(saved)
      if (patch.vaultPath !== undefined) {
        try { await refreshVault() } catch { /* surfaced by settings */ }
      }
      return saved
    }
    const next = configSaveRef.current.then(run, run)
    configSaveRef.current = next.catch(() => {})
    return next
  }, [refreshVault])

  useEffect(() => { configRef.current = config }, [config])

  const saveNote = useCallback(async ({ path, oldPath, content, folder, title }) => {
    if (offlineRef.current) {
      setVault((v) => {
        const target = safeText(oldPath) || safeText(path)
        const nextPath = safeText(path) || target
        const notes = v.notes.map((n) => (n.path === target
          ? { ...n, path: nextPath || n.path, name: (nextPath || n.path).split('/').pop().replace(/\.md$/, ''), body: safeText(content), content: safeText(content) }
          : n))
        return { ...v, notes }
      })
      return { path: path || oldPath }
    }
    const result = await api.saveNoteApi({ path, oldPath, content, folder, title })
    setVault((v) => ({
      ...v,
      notes: v.notes.map((n) => (n.path === (oldPath || path) ? { ...n, path: safeText(result?.path) || n.path, body: safeText(content), content: safeText(content) } : n)),
    }))
    refreshVault().catch(() => {})
    return result
  }, [refreshVault])

  const createNote = useCallback(async ({ title, folder, content }) => {
    if (offlineRef.current) {
      const safe = String(title || '未命名笔记').replace(/[\\/:*?"<>|]/g, '-')
      const dir = safeText(folder)
      const rel = `${dir ? `${dir}/` : ''}${safe}.md`
      const body = typeof content === 'string' ? content : `# ${safe}\n\n`
      setVault((v) => ({
        ...v,
        notes: [...v.notes, { path: rel, name: safe, title: safe, folder: dir, tags: [], body, content: body, links: [], mtime: Date.now() }],
      }))
      return { path: rel, content: body }
    }
    const result = await api.createNoteApi({ title, folder, content })
    await refreshVault()
    return result
  }, [refreshVault])

  const loadNoteContent = useCallback(async (path) => {
    if (offlineRef.current) return null
    const data = await api.getNote(path)
    const note = isRecord(data) ? data : {}
    setVault((v) => ({
      ...v,
      notes: v.notes.map((n) => (n.path === path
        ? { ...n, content: safeText(note.content), body: safeText(note.content), title: safeText(note.title) || n.title, tags: Array.isArray(note.tags) ? note.tags.filter((tag) => typeof tag === 'string') : n.tags }
        : n)),
    }))
    return { ...note, content: safeText(note.content), title: safeText(note.title), tags: Array.isArray(note.tags) ? note.tags.filter((tag) => typeof tag === 'string') : [] }
  }, [])

  const deleteNote = useCallback(async (path) => {
    if (offlineRef.current) {
      setVault((v) => ({ ...v, notes: v.notes.filter((n) => n.path !== path) }))
      return { path, deleted: true }
    }
    const result = await api.deleteNoteApi({ path })
    await refreshVault()
    return result
  }, [refreshVault])

  const importNotes = useCallback(async (files) => {
    if (offlineRef.current) {
      const added = (Array.isArray(files) ? files.filter(isRecord) : []).map((f) => {
        const source = safeText(f.path) || safeText(f.name) || '导入'
        return normalizeNote({
          path: `导入/${source}`,
          name: source.replace(/\.md$/i, ''),
          title: source.replace(/\.md$/i, ''),
          folder: '导入',
          tags: [],
          body: safeText(f.content),
          content: safeText(f.content),
          links: [],
          mtime: Date.now(),
        })
      }).filter(Boolean)
      setVault((v) => ({ ...v, notes: [...v.notes, ...added] }))
      return added.map((a) => a.path)
    }
    const result = await api.importNotesApi(files)
    await refreshVault()
    return result.imported || []
  }, [refreshVault])

  const addCards = useCallback(async (items, source = 'manual') => {
    if (offlineRef.current) {
      const now = new Date().toISOString()
      const added = (Array.isArray(items) ? items : []).filter(isRecord).map((c, i) => ({
        id: `local_${Date.now()}_${i}`, front: safeText(c.front), back: safeText(c.back), notePath: safeText(c.notePath), tags: Array.isArray(c.tags) ? c.tags.filter((tag) => typeof tag === 'string') : [],
        source, createdAt: now, updatedAt: now, srs: { ease: 2.5, interval: 0, due: now, reps: 0, lapses: 0 },
      }))
      setCards((c) => ({ ...c, items: [...c.items, ...added], stats: { ...c.stats, total: c.items.length + added.length, due: c.stats.due + added.length } }))
      return { added }
    }
    const result = await api.addCardsApi(items, source)
    applyCards(result.data)
    return result
  }, [])

  const saveMastery = useCallback(async (next) => {
    const mastery = normalizeMastery(next)
    if (offlineRef.current) {
      setPlan((current) => ({ ...current, mastery }))
      return mastery
    }
    const sequence = ++masteryRequestsRef.current.sequence
    const data = normalizePlan(await api.saveMasteryApi(mastery))
    applyMasteryResult(sequence, data)
    return data.mastery
  }, [applyMasteryResult])

  const recordMastery = useCallback(async (conceptId, correct, requestId = '', meta = {}) => {
    const id = String(conceptId || '').trim()
    const attemptRequestId = String(requestId || '').trim().slice(0, 100)
      || `ma_${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`}`
    if (offlineRef.current) {
      setPlan((current) => {
        const state = normalizeMastery(current.mastery)
        const concept = state.concepts.find((item) => item.id === id || item.name === id) || null
        const applied = normalizeAttemptMeta({ ...meta, surface: meta.surface || 'quiz' }, concept)
        return { ...current, mastery: recordMasteryAttempt(current.mastery, id, { correct: correct === true, ...applied.meta }) }
      })
      persistOffline()
      return null
    }
    const sequence = ++masteryRequestsRef.current.sequence
    const result = await api.recordMasteryApi(id, correct === true, attemptRequestId, meta)
    applyMasteryResult(sequence, result)
    return result.mastery || null
  }, [applyMasteryResult, persistOffline])

  const reviewCard = useCallback(async (id, grade, conceptId = '') => {
    const target = cards.items.find((card) => card.id === id)
    const requestId = reviewRequestsRef.current.get(id) || `cr_${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`}`
    reviewRequestsRef.current.set(id, requestId)
    if (offlineRef.current) {
      setCards((c) => {
        const items = c.items.filter((x) => x.id !== id)
        const now = new Date()
        const due = new Date(now.getTime() + (grade === 0 ? 10 * 60 * 1000 : 24 * 60 * 60 * 1000))
        const updated = target ? { ...target, srs: { ...(target.srs || {}), due: due.toISOString(), reps: (target.srs?.reps || 0) + 1, lastGrade: grade } } : target
        const nextItems = updated ? [...items, updated].map(normalizeCard) : items
        return { ...c, items: nextItems, reviews: [...c.reviews, normalizeReview({ id: `r_${Date.now()}`, cardId: safeText(id), grade, at: now.toISOString() })], stats: { ...c.stats, due: Math.max(0, c.stats.due - 1), reviewedToday: c.stats.reviewedToday + 1 } }
      })
      setPlan((current) => {
        const concept = findCardReviewConcept(current.mastery, target, conceptId)
        return concept
          ? { ...current, mastery: recordMasteryAttempt(current.mastery, concept.id, { correct: grade >= 2 }) }
          : current
      })
      persistOffline()
      reviewRequestsRef.current.delete(id)
      return null
    }
    const sequence = ++masteryRequestsRef.current.sequence
    const result = await api.reviewCardApi(id, grade, conceptId, requestId)
    applyCards(result.data)
    applyMasteryResult(sequence, result)
    reviewRequestsRef.current.delete(id)
    return result.card
  }, [applyCards, applyMasteryResult, persistOffline, cards.items])

  const updateCard = useCallback(async (id, patch) => {
    if (offlineRef.current) {
      setCards((c) => ({ ...c, items: c.items.map((x) => (x.id === id ? normalizeCard({ ...x, ...(isRecord(patch) ? patch : {}) }) : x)) }))
      persistOffline()
      return
    }
    await api.updateCardApi(id, patch)
    await refreshCards()
  }, [refreshCards, persistOffline])

  const deleteCard = useCallback(async (id) => {
    if (offlineRef.current) {
      setCards((c) => ({ ...c, items: c.items.filter((x) => x.id !== id), stats: { ...c.stats, total: Math.max(0, c.stats.total - 1) } }))
      persistOffline()
      return
    }
    await api.deleteCardApi(id)
    await refreshCards()
  }, [refreshCards, persistOffline])

  // —— 经验卡：本地生命周期（创建候选 → 反馈晋级 → 导出/导入）——
  const addExperience = useCallback(async (input) => {
    if (offlineRef.current) {
      const now = new Date().toISOString()
      const card = {
        id: `local_exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title: String(input?.title || '').trim(),
        domain: String(input?.domain || '').trim(),
        trigger: String(input?.trigger || '').trim(),
        misconception: String(input?.misconception || '').trim(),
        solution: String(input?.solution || '').trim(),
        counterExample: String(input?.counterExample || '').trim(),
        boundary: String(input?.boundary || '').trim(),
        author: String(input?.author || '本地用户'),
        license: String(input?.license || 'CC BY-SA 4.0'),
        source: '本地',
        status: input?.status === 'draft' ? 'draft' : 'candidate',
        version: 1,
        validations: 0,
        positiveFeedback: 0,
        importedFrom: null,
        createdAt: now,
        updatedAt: now,
      }
      if (!card.title || !card.solution) throw new Error('标题与解法不能为空')
      setExperiences((list) => [card, ...list])
      return card
    }
    const card = normalizeExperience(await api.createExperienceApi(input))
    if (!card) throw new Error('经验卡数据无效')
    setExperiences((list) => [card, ...list.filter((c) => c.id !== card.id)])
    return card
  }, [])

  const updateExperience = useCallback(async (id, patch) => {
    if (offlineRef.current) {
      const target = experiences.find((c) => c.id === id)
      if (!target) throw new Error('经验卡不存在')
      const updated = {
        ...target,
        ...patch,
        id,
        version: (Number(target.version) || 1) + 1,
        updatedAt: new Date().toISOString(),
      }
      setExperiences((list) => list.map((c) => (c.id === id ? updated : c)))
      return updated
    }
    const card = normalizeExperience(await api.updateExperienceApi(id, patch))
    if (!card) throw new Error('经验卡数据无效')
    setExperiences((list) => list.map((c) => (c.id === id ? card : c)))
    return card
  }, [experiences])

  const deleteExperience = useCallback(async (id) => {
    if (offlineRef.current) {
      setExperiences((list) => list.filter((c) => c.id !== id))
      return { deleted: true }
    }
    const result = await api.deleteExperienceApi(id)
    setExperiences((list) => list.filter((c) => c.id !== id))
    return result
  }, [])

  const feedbackExperience = useCallback(async (id, helpful) => {
    if (offlineRef.current) {
      const target = experiences.find((c) => c.id === id)
      if (!target) throw new Error('经验卡不存在')
      const updated = {
        ...target,
        ...localExperienceFeedback(target, helpful),
        updatedAt: new Date().toISOString(),
      }
      setExperiences((list) => list.map((c) => (c.id === id ? updated : c)))
      return updated
    }
    const card = normalizeExperience(await api.feedbackExperienceApi(id, helpful))
    if (!card) throw new Error('经验卡数据无效')
    setExperiences((list) => list.map((c) => (c.id === id ? card : c)))
    return card
  }, [experiences])

  const importExperiencePack = useCallback(async (payload) => {
    if (offlineRef.current) {
      const pack = payload?.pack || payload
      if (!pack || pack.protocol !== EXPERIENCE_PROTOCOL) {
        throw new Error(`不支持的导入协议：需要 ${EXPERIENCE_PROTOCOL}`)
      }
      const incoming = Array.isArray(pack.cards) ? pack.cards : []
      const seen = new Set(experiences.map((c) => experienceKey(c.title, c.solution)))
      const now = new Date().toISOString()
      const origin = [pack.author || '未知作者', pack.exportedAt || '未知时间'].join(' · ')
      const addedCards = []
      let skipped = 0
      for (const raw of incoming) {
        const title = String(raw?.title || '').trim()
        const solution = String(raw?.solution || '').trim()
        if (!title || !solution) { skipped += 1; continue }
        const key = experienceKey(title, solution)
        if (seen.has(key)) { skipped += 1; continue }
        seen.add(key)
        addedCards.push({
          id: `local_imp_${Date.now().toString(36)}_${addedCards.length}`,
          title,
          domain: String(raw?.domain || '').trim(),
          trigger: String(raw?.trigger || '').trim(),
          misconception: String(raw?.misconception || '').trim(),
          solution,
          counterExample: String(raw?.counterExample || '').trim(),
          boundary: String(raw?.boundary || '').trim(),
          author: String(raw?.author || '未知作者'),
          license: String(raw?.license || 'CC BY-SA 4.0'),
          source: 'imported',
          status: 'candidate',
          version: 1,
          validations: 0,
          positiveFeedback: 0,
          importedFrom: origin,
          createdAt: now,
          updatedAt: now,
        })
      }
      if (addedCards.length) setExperiences((list) => [...addedCards, ...list])
      return { added: addedCards.length, skipped }
    }
    const result = await api.importExperiencePackApi(payload)
    await refreshExperiences()
    return result
  }, [experiences, refreshExperiences])

  const exportExperiencePack = useCallback(async () => {
    if (offlineRef.current) {
      return {
        protocol: EXPERIENCE_PROTOCOL,
        version: 1,
        exportedAt: new Date().toISOString(),
        author: 'local-user',
        cards: experiences
          .filter((c) => ['published', 'seed', 'candidate'].includes(c.status))
          .map((c) => ({ ...c })),
      }
    }
    return api.exportExperiencePackApi()
  }, [experiences])

  const saveConversation = useCallback(async (input) => {
    const record = normalizeConversation(input)
    if (!record || !record.id) throw new Error('对话数据无效')
    const summary = {
      id: record.id,
      title: record.title,
      createdAt: record.createdAt,
      updatedAt: new Date().toISOString(),
      messageCount: Array.isArray(record.messages) ? record.messages.length : 0,
      preview: (record.messages || []).filter((m) => m.role === 'user').slice(-1)[0]?.content.slice(0, 80) || '',
    }
    setConversations((list) => [summary, ...list.filter((c) => c.id !== record.id)])
    await conversationSavesRef.current.save({ ...record, ...summary })
    return summary
  }, [persistOffline])

  const loadConversation = useCallback(async (id) => {
    if (offlineRef.current) {
      return normalizeConversation((localRef.current?.conversations || []).find((c) => c.id === id))
    }
    return normalizeConversation(await api.getConversation(id))
  }, [])

  const deleteConversation = useCallback(async (id) => {
    setConversations((list) => list.filter((c) => c.id !== id))
    await conversationSavesRef.current.remove(id)
  }, [])

  const logRun = useCallback(async (run) => {
    const source = isRecord(run) ? run : {}
    const record = normalizeRun({ ...source, id: safeText(source.id) || `run_${Date.now().toString(36)}`, createdAt: safeText(source.createdAt) || new Date().toISOString() })
    setRuns((list) => [record, ...list].slice(0, 500))
    if (offlineRef.current) {
      persistOffline()
      return record
    }
    await api.logRunApi(record)
    return record
  }, [persistOffline])

  const logRunQuietly = useCallback(async (run) => {
    try { return await logRun(run) } catch { return null }
  }, [logRun])

  const updateRun = useCallback(async (id, patch) => {
    setRuns((list) => list.map((r) => (r.id === id ? normalizeRun({ ...r, ...(isRecord(patch) ? patch : {}) }) : r)))
    if (offlineRef.current) { persistOffline(); return }
    try { await api.patchRunApi(id, patch) } catch { /* best effort */ }
  }, [persistOffline])

  const addMemory = useCallback(async (item) => {
    if (offlineRef.current) {
      const rec = normalizeMemory({ ...(isRecord(item) ? item : {}), id: `mem_${Date.now()}`, createdAt: new Date().toISOString() })
      setMemory((list) => [rec, ...list])
      persistOffline()
      return rec
    }
    const rec = normalizeMemory(await api.addMemoryApi(item))
    if (!rec) throw new Error('记忆数据无效')
    setMemory((list) => [rec, ...list.filter((m) => m.id !== rec.id)])
    return rec
  }, [persistOffline])

  const updateMemory = useCallback(async (id, patch) => {
    setMemory((list) => list.map((m) => (m.id === id ? normalizeMemory({ ...m, ...(isRecord(patch) ? patch : {}) }) : m)))
    if (offlineRef.current) { persistOffline(); return }
    await api.updateMemoryApi(id, patch)
  }, [persistOffline])

  const addSkill = useCallback(async (item) => {
    if (offlineRef.current) {
      const rec = normalizeSkill({ ...(isRecord(item) ? item : {}), id: `skill_${Date.now()}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      setSkills((list) => [rec, ...list])
      return rec
    }
    const rec = normalizeSkill(await api.createSkillApi(item))
    if (!rec) throw new Error('技能数据无效')
    setSkills((list) => [rec, ...list.filter((s) => s.id !== rec.id)])
    return rec
  }, [])

  const updateSkill = useCallback(async (id, patch) => {
    setSkills((list) => list.map((s) => (s.id === id ? normalizeSkill({ ...s, ...(isRecord(patch) ? patch : {}) }) : s)))
    if (offlineRef.current) return
    await api.updateSkillApi(id, patch)
  }, [])

  const deleteSkill = useCallback(async (id) => {
    setSkills((list) => list.filter((s) => s.id !== id))
    if (offlineRef.current) return
    await api.deleteSkillApi(id)
  }, [])

  // —— 本地插件包：提示包 / 连接器清单（仅存储，不执行）——
  const addPlugin = useCallback(async (input) => {
    if (offlineRef.current) {
      const rec = localPluginRecord(input, input?.source)
      if (!rec.name || !rec.instructions) throw new Error('插件名称与指令不能为空')
      setPlugins((list) => [rec, ...list])
      return rec
    }
    const rec = normalizePlugin(await api.createPlugin(input))
    if (!rec) throw new Error('插件数据无效')
    setPlugins((list) => [rec, ...list.filter((p) => p.id !== rec.id)])
    return rec
  }, [])

  const updatePlugin = useCallback(async (id, patch) => {
    const previous = plugins.find((p) => p.id === id)
    const optimistic = previous ? normalizePlugin({ ...previous, ...(isRecord(patch) ? patch : {}) }) : null
    setPlugins((list) => list.map((p) => (p.id === id ? optimistic : p)))
    if (offlineRef.current) return optimistic
    try {
      const saved = normalizePlugin(await api.updatePlugin(id, patch))
      if (!saved) throw new Error('插件数据无效')
      setPlugins((list) => list.map((p) => (p.id === id ? saved : p)))
      return saved
    } catch (err) {
      if (previous) setPlugins((list) => list.map((p) => (p.id === id ? previous : p)))
      throw err
    }
  }, [plugins])

  const deletePlugin = useCallback(async (id) => {
    const previous = plugins.find((p) => p.id === id)
    const previousIndex = plugins.findIndex((p) => p.id === id)
    setPlugins((list) => list.filter((p) => p.id !== id))
    if (offlineRef.current) return { deleted: Boolean(previous) }
    try {
      return await api.deletePlugin(id)
    } catch (err) {
      if (previous) {
        setPlugins((list) => {
          if (list.some((p) => p.id === id)) return list
          const next = [...list]
          next.splice(Math.max(0, previousIndex), 0, previous)
          return next
        })
      }
      throw err
    }
  }, [plugins])

  const importPlugins = useCallback(async (payload) => {
    if (offlineRef.current) {
      const incoming = pluginListFromPayload(payload)
      if (!incoming.length) throw new Error('没有找到可导入的插件。请提供 { "version": 1, "plugins": [...] } 或插件数组。')
      const added = []
      let skipped = 0
      for (const raw of incoming.slice(0, 200)) {
        try {
          const rec = localPluginRecord(raw, 'import')
          if (!rec.name || !rec.instructions) throw new Error('缺少名称或指令')
          added.push(rec)
        } catch {
          skipped += 1
        }
      }
      if (!added.length) throw new Error('导入失败：没有有效插件')
      setPlugins((list) => [...added, ...list])
      return { imported: added.length, skipped, total: incoming.length, plugins: added }
    }
    const result = await api.importPlugin(payload)
    const imported = normalizeCollectionPayload(result, 'plugins').map(normalizePlugin).filter(Boolean)
    if (imported.length) {
      setPlugins((list) => [...imported, ...list.filter((p) => !imported.some((r) => r.id === p.id))])
    }
    try { await refreshPlugins() } catch { /* 导入已成功，刷新失败不阻断 */ }
    return result
  }, [refreshPlugins])

  const learnGithub = useCallback(async (url) => {
    if (offlineRef.current) {
      throw new Error('从 GitHub 学习需要本地服务在线，请先启动 npm run dev / npm start')
    }
    return api.learnGithub(url)
  }, [])

  const deleteMemory = useCallback(async (id) => {
    setMemory((list) => list.filter((m) => m.id !== id))
    if (offlineRef.current) { persistOffline(); return }
    await api.deleteMemoryApi(id)
  }, [persistOffline])

  // —— 伴学计划 ——
  const refreshPlan = useCallback(async () => {
    if (offlineRef.current) return
    setPlan(normalizePlan(await api.getPlan()))
  }, [])

  const savePlan = useCallback(async (next) => {
    if (offlineRef.current) { const data = normalizePlan(next); setPlan(data); return data }
    const data = normalizePlan(await api.savePlanApi(next))
    setPlan(data)
    return data
  }, [])

  const importPlan = useCallback(async (items) => {
    if (offlineRef.current) {
      const base = plan || {}
      const next = {
        ...base,
        courses: [...(base.courses || [])],
        assignments: [...(base.assignments || [])],
        todos: [...(base.todos || [])],
      }
      const imported = { courses: 0, assignments: 0, todos: 0 }
      const stamp = Date.now()
      for (const [i, item] of (Array.isArray(items) ? items.filter(isRecord) : []).entries()) {
        const id = `offline_${stamp}_${i}`
        if (item.kind === 'course') { next.courses.push({ id, weekday: 1, start: '08:00', end: '09:40', ...item }); imported.courses += 1 }
        else if (item.kind === 'assignment') { next.assignments.push({ id, status: 'todo', ...item }); imported.assignments += 1 }
        else if (item.kind === 'todo') { next.todos.push({ id, done: false, ...item }); imported.todos += 1 }
      }
      const data = normalizePlan(next)
      setPlan(data)
      return { imported }
    }
    const data = normalizePlan(await api.importPlanApi(items))
    setPlan(data)
    return data
  }, [plan])

  // —— 画布 ——
  const refreshCanvas = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getCanvas()
    setCanvas(normalizeCanvas(data))
  }, [])

  const saveCanvas = useCallback(async (next) => {
    const request = ++canvasRequestsRef.current
    const optimistic = normalizeCanvas(next)
    setCanvas(optimistic)
    if (offlineRef.current) return optimistic
    const data = normalizeCanvas(await api.saveCanvasApi(next))
    if (request === canvasRequestsRef.current) setCanvas(data)
    return data
  }, [])

  // —— 工作流 ——
  const refreshWorkflows = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getWorkflows()
    setWorkflows(normalizeWorkflows(data))
  }, [])

  const saveWorkflows = useCallback(async (next) => {
    const optimistic = normalizeWorkflows(next)
    setWorkflows(optimistic)
    if (offlineRef.current) return optimistic
    const data = normalizeWorkflows(await api.saveWorkflowsApi(next))
    setWorkflows(data)
    return data
  }, [])

  // —— MCP Server 导入 ——
  const importMcp = useCallback(async (config) => {
    if (offlineRef.current) throw new Error('MCP 导入需要连接服务端；离线模式不可用')
    const result = await api.importMcpApi(config)
    const servers = normalizeMcp(result).servers
    if (servers.length) {
      setMcp((doc) => ({
        version: 1,
        servers: [...servers, ...(doc?.servers || []).filter((s) => !servers.some((r) => r.id === s.id))],
      }))
    }
    return result
  }, [])

  const updateMcp = useCallback(async (id, patch) => {
    if (offlineRef.current) throw new Error('MCP 配置需要连接服务端；离线模式不可用')
    const saved = normalizeMcp({ servers: [await api.updateMcpApi(id, patch)] }).servers[0]
    if (!saved) throw new Error('MCP 配置数据无效')
    setMcp((doc) => ({ version: 1, servers: (doc?.servers || []).map((s) => (s.id === id ? saved : s)) }))
    return saved
  }, [])

  const deleteMcp = useCallback(async (id) => {
    if (offlineRef.current) throw new Error('MCP 配置需要连接服务端；离线模式不可用')
    await api.deleteMcpApi(id)
    setMcp((doc) => ({ version: 1, servers: (doc?.servers || []).filter((s) => s.id !== id) }))
  }, [])

  const executeMcp = useCallback(async (id, action, payload = {}, options = {}) => {
    if (offlineRef.current) throw new Error('MCP 执行需要连接服务端；离线模式不可用')
    if (action === 'test') return api.testMcpConnection(id, options)
    if (action === 'tools') return api.listMcpTools(id, options)
    if (action === 'call') return api.callMcpTool(id, payload, options)
    throw new Error('无效的 MCP 操作')
  }, [])

  // —— 专家团 ——
  const refreshTeams = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getTeams()
    setTeamsData(normalizeTeams(data))
  }, [])

  const saveTeam = useCallback(async (team) => {
    if (offlineRef.current) {
      const source = isRecord(team) ? team : {}
      const record = normalizeTeams({ teams: [{
        ...source,
        id: safeText(source.id) || `offline_team_${Date.now().toString(36)}`,
        createdAt: safeText(source.createdAt) || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }] }).teams[0]
      setTeamsData((prev) => ({
        ...prev,
        teams: [record, ...prev.teams.filter((t) => t.id !== record.id)],
      }))
      return record
    }
    const data = await api.saveTeamApi(team)
    const teams = normalizeCollectionPayload(data, 'teams').map((raw) => normalizeTeams({ teams: [raw] }).teams[0]).filter(Boolean)
    if (Array.isArray(data?.teams)) setTeamsData((prev) => ({ ...prev, teams }))
    return normalizeTeams({ teams: isRecord(data?.team) ? [data.team] : [] }).teams[0] || null
  }, [])

  const updateTeam = useCallback(async (id, patch) => {
    if (offlineRef.current) {
      let updated = null
      setTeamsData((prev) => ({
        ...prev,
        teams: prev.teams.map((t) => {
          if (t.id !== id) return t
          updated = normalizeTeams({ teams: [{ ...t, ...(isRecord(patch) ? patch : {}), id, updatedAt: new Date().toISOString() }] }).teams[0]
          return updated
        }),
      }))
      return updated
    }
    const data = await api.updateTeamApi(id, patch)
    const updated = normalizeTeams({ teams: isRecord(data?.team) ? [data.team] : [] }).teams[0]
    if (updated) setTeamsData((prev) => ({ ...prev, teams: prev.teams.map((t) => (t.id === id ? updated : t)) }))
    return updated || null
  }, [])

  const deleteTeam = useCallback(async (id) => {
    setTeamsData((prev) => ({ ...prev, teams: prev.teams.filter((t) => t.id !== id) }))
    if (offlineRef.current) return { deleted: true }
    try {
      return await api.deleteTeamApi(id)
    } catch (err) {
      await refreshTeams().catch(() => undefined)
      throw err
    }
  }, [refreshTeams])

  const runTeam = useCallback(async (payload) => {
    if (offlineRef.current) throw new Error('专家团需要本地服务或云端在线才能调用模型')
    const data = await api.runTeamApi(payload)
    const run = normalizeTeams({ runs: isRecord(data?.run) ? [data.run] : [] }).runs[0]
    if (run) {
      setTeamsData((prev) => ({ ...prev, runs: [run, ...prev.runs.filter((r) => r.id !== run.id)].slice(0, 30) }))
    }
    return run || null
  }, [])

  // —— 站点互动：星标 / 评分 / 打赏 ——
  const toggleStar = useCallback(async () => {
    if (offlineRef.current) {
      const base = social || { stars: 0, starred: false, ticket: '', rating: { average: 0, count: 0, mine: 0 }, donate: { enabled: false } }
      const starred = !base.starred
      const next = {
        ...base,
        starred,
        starredAt: starred ? new Date().toISOString() : '',
        stars: Math.max(0, (Number(base.stars) || 0) + (starred ? 1 : -1)),
        ticket: starred ? (base.ticket || `COISLE · 共屿入场券 #${String(Date.now()).slice(-6)}`) : base.ticket,
      }
      const safe = normalizeSocial(next)
      setSocial(safe)
      return safe
    }
    const data = normalizeSocial(await api.toggleStarApi())
    setSocial(data)
    return data
  }, [social])

  const rateSocial = useCallback(async (value) => {
    if (offlineRef.current) {
      const base = social || { stars: 0, starred: false, rating: { average: 0, count: 0, mine: 0 } }
      const mine = Math.max(1, Math.min(5, Math.round(value)))
      const prev = Number(base.rating?.mine) || 0
      const count = (base.rating?.count || 0) + (prev ? 0 : 1)
      const sum = (base.rating?.average || 0) * (base.rating?.count || 0) - prev + mine
      const next = { ...base, rating: { count, average: count ? Math.round((sum / count) * 10) / 10 : 0, mine } }
      const safe = normalizeSocial(next)
      setSocial(safe)
      return safe
    }
    const data = normalizeSocial(await api.rateSocialApi(value))
    setSocial(data)
    return data
  }, [social])

  const saveDonate = useCallback(async (payload) => {
    if (offlineRef.current) {
      const base = social || {}
      const next = normalizeSocial({ ...base, donate: { ...(base.donate || {}), ...(isRecord(payload) ? payload : {}) } })
      setSocial(next)
      return next.donate
    }
    const data = normalizeSocial(await api.saveDonateApi(payload))
    setSocial((prev) => normalizeSocial({ ...(prev || {}), donate: data.donate }))
    return data.donate
  }, [social])

  const activeProfile = useMemo(() => activeProfileOf(config), [config])
  const canChat = useMemo(() => hasAnyUsableProfile(config), [config])

  const login = useCallback(() => {
    window.location.href = loginUrl()
  }, [])

  const value = {
    status,
    statusError,
    needsLogin,
    login,
    logEvent: enqueueEvent,
    flushEvents,
    cloud: CLOUD && !shouldUseRecoveryWorkspace(status, needsLogin),
    offline: status === 'offline',
    config,
    activeProfile,
    canChat,
    notes: vault.notes,
    vault: { ...vault, root: vault.root || config?.vaultRoot || '' },
    cards,
    experiences,
    conversations,
    memory,
    skills,
    plugins,
    runs,
    plan,
    teams: teamsData,
    social,
    canvas,
    signals,
    refreshVault,
    refreshCards,
    refreshSignals,
    refreshExperiences,
    refreshConversations,
    refreshMemory,
    refreshRuns,
    refreshPlugins,
    refreshSkills,
    saveConfig,
    saveNote,
    createNote,
    loadNoteContent,
    deleteNote,
    importNotes,
    addCards,
    reviewCard,
    updateCard,
    deleteCard,
    addExperience,
    updateExperience,
    deleteExperience,
    feedbackExperience,
    importExperiencePack,
    exportExperiencePack,
    saveConversation,
    loadConversation,
    deleteConversation,
    logRun,
    logRunQuietly,
    updateRun,
    addMemory,
    updateMemory,
    deleteMemory,
    addSkill,
    updateSkill,
    deleteSkill,
    addPlugin,
    updatePlugin,
    deletePlugin,
    importPlugins,
    learnGithub,
    refreshPlan,
    savePlan,
    saveMastery,
    recordMastery,
    importPlan,
    refreshCanvas,
    saveCanvas,
    workflows,
    refreshWorkflows,
    saveWorkflows,
    mcp,
    importMcp,
    updateMcp,
    deleteMcp,
    executeMcp,
    refreshTeams,
    saveTeam,
    updateTeam,
    deleteTeam,
    runTeam,
    toggleStar,
    rateSocial,
    saveDonate,
  }

  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>
}

export function useApp() {
  const ctx = useContext(AppCtx)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}