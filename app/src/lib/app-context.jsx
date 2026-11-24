import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import * as api from './api.js'
import { CLOUD, loginUrl } from './api.js'
import { fallbackCards, fallbackNotes } from '../data/fallback.js'
import { activeProfileOf, hasUsableProfile } from './ai.js'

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

function offlineInitial() {
  const saved = readLocal()
  if (saved) return saved
  return {
    config: {
      version: 'offline', profiles: [], activeProfileId: null, vaultPath: '', prefs: { defaultMode: 'guide', style: 'balanced', temperature: 0.7, maxTokens: 2048 },
      dataDir: '(未连接本地服务)', vaultRoot: '(本地降级数据)', versionLabel: 'offline',
    },
    notes: fallbackNotes,
    cards: fallbackCards,
    reviews: [],
    conversations: [],
    memory: [],
    runs: [],
    experiences: [],
    plugins: [],
    plan: { version: 1, courses: [], assignments: [], todos: [], checkins: [] },
    teams: { teams: [], runs: [], presets: [] },
    social: null,
    canvas: { version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } },
    workflows: { version: 1, workflows: [] },
    mcp: { version: 1, servers: [] },
  }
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
  const [plan, setPlan] = useState(() => ({ version: 1, courses: [], assignments: [], todos: [], checkins: [] }))
  const [teamsData, setTeamsData] = useState({ teams: [], runs: [], presets: [], chats: [] })
  const [social, setSocial] = useState(() => ({ stars: 0, starred: false, ticket: '', rating: { average: 0, count: 0, mine: 0 }, donate: { enabled: false, title: '支持 COISLE', note: '', qr: '' } }))
  const [canvas, setCanvas] = useState(() => ({ version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } }))
  const [workflows, setWorkflows] = useState(() => ({ version: 1, workflows: [] }))
  const [mcp, setMcp] = useState(() => ({ version: 1, servers: [] }))
  const [signals, setSignals] = useState(null)
  const offlineRef = useRef(false)
  const localRef = useRef(null)
  const snapshotRef = useRef({})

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

  const applyVault = (data) => {
    setVault({ root: data.root || '', notes: data.notes || [], stats: { ...EMPTY_STATS, ...(data.stats || {}) } })
  }

  const applyCards = (data) => {
    if (!data) return
    setCards({
      items: data.cards || data.items || [],
      reviews: data.reviews || [],
      stats: { ...EMPTY_STATS, ...(data.stats || {}) },
    })
  }

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [cfg, vaultData, cardsData, convData, memoryData, runsData, skillsData, expData, pluginsData] = await Promise.all([
          api.getConfig(), api.getVault(), api.getCards(), api.getConversations(), api.getMemory(), api.getRuns(), api.getSkills(), api.getExperiences(), api.listPlugins(),
        ])
        if (!alive) return
        offlineRef.current = false
        setConfig(cfg)
        applyVault(vaultData)
        applyCards(cardsData)
        setConversations(convData?.conversations || [])
        setMemory(memoryData?.memory || [])
        setRuns(runsData?.runs || [])
        setSkills(skillsData?.skills || [])
        setExperiences(Array.isArray(expData?.cards) ? expData.cards : [])
        setPlugins(Array.isArray(pluginsData?.plugins) ? pluginsData.plugins : [])
        setStatus('ready')
        Promise.allSettled([api.getPlan(), api.getTeams(), api.getSocial(), api.getCanvas(), api.getWorkflows(), api.getMcp(), api.getSignals()]).then(([p, t, s, c, w, m, sig]) => {
          if (!alive) return
          if (p.status === 'fulfilled' && p.value) setPlan(p.value)
          if (t.status === 'fulfilled' && t.value) setTeamsData({ teams: t.value.teams || [], runs: t.value.runs || [], presets: t.value.presets || [], chats: t.value.chats || [] })
          if (s.status === 'fulfilled' && s.value) setSocial(s.value)
          if (c.status === 'fulfilled' && c.value) setCanvas(c.value)
          if (w.status === 'fulfilled' && w.value) setWorkflows(w.value)
          if (m.status === 'fulfilled' && m.value) setMcp(m.value)
          if (sig.status === 'fulfilled' && sig.value?.signals) setSignals(sig.value)
        })
      } catch (err) {
        if (!alive) return
        const authFailed = err?.code === 'login_required' || err?.status === 401 || (CLOUD && err?.status === 403)
        if (err?.code === 'OFFLINE' || authFailed) {
          const local = offlineInitial()
          offlineRef.current = true
          localRef.current = local
          setConfig(local.config)
          setVault({ root: local.config.vaultRoot, notes: local.notes, stats: { notes: local.notes.length, links: 0, unresolved: 0, tags: 0 } })
          setCards({ items: local.cards, reviews: local.reviews || [], stats: { ...EMPTY_STATS, total: local.cards.length, due: local.cards.length } })
          setConversations(local.conversations || [])
          setMemory(local.memory || [])
          setRuns(local.runs || [])
          setSkills(local.skills || [])
          setExperiences(local.experiences || [])
          setPlugins(local.plugins || [])
          setPlan(local.plan || { version: 1, courses: [], assignments: [], todos: [], checkins: [] })
          setTeamsData(local.teams || { teams: [], runs: [], presets: [], chats: [] })
          setSocial(local.social || null)
          setCanvas(local.canvas || { version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } })
          setWorkflows(local.workflows || { version: 1, workflows: [] })
          setMcp(local.mcp || { version: 1, servers: [] })
          setStatus('offline')
          setNeedsLogin(authFailed)
          setStatusError(authFailed
            ? (err?.status === 403
              ? '登录状态已失效或当前浏览器尚未登录。请重新登录 Qoder 后继续。'
              : '登录 Qoder 后即可把笔记、卡片和对话同步到云端，并使用 AI 对话。')
            : (CLOUD ? '云端服务暂时不可用：当前为演示数据，未连接云端。' : '本地服务未启动：当前为降级模式，数据只保存在浏览器。'))
        } else {
          setStatus('error')
          setStatusError(err.message || '加载失败')
        }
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
      setSignals(data && Array.isArray(data.signals) ? data : null)
    } catch {
      setSignals(null)
    }
  }, [])

  const refreshConversations = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getConversations()
    setConversations(data?.conversations || [])
  }, [])

  const refreshMemory = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getMemory()
    setMemory(data?.memory || [])
  }, [])

  const refreshRuns = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getRuns()
    setRuns(data?.runs || [])
  }, [])

  const refreshExperiences = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getExperiences()
    setExperiences(Array.isArray(data?.cards) ? data.cards : [])
  }, [])

  const refreshPlugins = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.listPlugins()
    setPlugins(Array.isArray(data?.plugins) ? data.plugins : [])
  }, [])

  const saveConfig = useCallback(async (patch) => {
    if (offlineRef.current) {
      const next = { ...config, ...patch, profiles: patch.profiles || config.profiles }
      setConfig(next)
      return next
    }
    const saved = await api.saveConfigApi(patch)
    setConfig(saved)
    if (patch.vaultPath !== undefined) {
      try { await refreshVault() } catch { /* surfaced by settings */ }
    }
    return saved
  }, [config, refreshVault])

  const saveNote = useCallback(async ({ path, oldPath, content, folder, title }) => {
    if (offlineRef.current) {
      setVault((v) => {
        const target = oldPath || path
        const notes = v.notes.map((n) => (n.path === target
          ? { ...n, path: path || n.path, name: (path || n.path).split('/').pop().replace(/\.md$/, ''), body: content, content }
          : n))
        return { ...v, notes }
      })
      return { path: path || oldPath }
    }
    const result = await api.saveNoteApi({ path, oldPath, content, folder, title })
    setVault((v) => ({
      ...v,
      notes: v.notes.map((n) => (n.path === (oldPath || path) ? { ...n, path: result.path, body: content, content } : n)),
    }))
    refreshVault().catch(() => {})
    return result
  }, [refreshVault])

  const createNote = useCallback(async ({ title, folder, content }) => {
    if (offlineRef.current) {
      const safe = String(title || '未命名笔记').replace(/[\\/:*?"<>|]/g, '-')
      const rel = `${folder ? `${folder}/` : ''}${safe}.md`
      const body = content ?? `# ${safe}\n\n`
      setVault((v) => ({
        ...v,
        notes: [...v.notes, { path: rel, name: safe, title: safe, folder: folder || '', tags: [], body, content: body, links: [], mtime: Date.now() }],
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
    setVault((v) => ({
      ...v,
      notes: v.notes.map((n) => (n.path === path
        ? { ...n, content: data.content, body: data.content, title: data.title || n.title, tags: data.tags || n.tags }
        : n)),
    }))
    return data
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
      const added = files.map((f) => ({
        path: `导入/${f.path || f.name}`,
        name: (f.path || f.name || '导入').replace(/\.md$/i, ''),
        title: (f.path || f.name || '导入').replace(/\.md$/i, ''),
        folder: '导入',
        tags: [],
        body: f.content,
        content: f.content,
        links: [],
        mtime: Date.now(),
      }))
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
      const added = items.map((c, i) => ({
        id: `local_${Date.now()}_${i}`, front: c.front, back: c.back, notePath: c.notePath || '', tags: c.tags || [],
        source, createdAt: now, updatedAt: now, srs: { ease: 2.5, interval: 0, due: now, reps: 0, lapses: 0 },
      }))
      setCards((c) => ({ ...c, items: [...c.items, ...added], stats: { ...c.stats, total: c.items.length + added.length, due: c.stats.due + added.length } }))
      return { added }
    }
    const result = await api.addCardsApi(items, source)
    applyCards(result.data)
    return result
  }, [])

  const reviewCard = useCallback(async (id, grade) => {
    if (offlineRef.current) {
      setCards((c) => {
        const items = c.items.filter((x) => x.id !== id)
        const target = c.items.find((x) => x.id === id)
        const now = new Date()
        const due = new Date(now.getTime() + (grade === 0 ? 10 * 60 * 1000 : 24 * 60 * 60 * 1000))
        const updated = target ? { ...target, srs: { ...(target.srs || {}), due: due.toISOString(), reps: (target.srs?.reps || 0) + 1, lastGrade: grade } } : target
        const nextItems = updated ? [...items, updated] : items
        return { ...c, items: nextItems, reviews: [...c.reviews, { id: `r_${Date.now()}`, cardId: id, grade, at: now.toISOString() }], stats: { ...c.stats, due: Math.max(0, c.stats.due - 1), reviewedToday: c.stats.reviewedToday + 1 } }
      })
      persistOffline()
      return null
    }
    const result = await api.reviewCardApi(id, grade)
    applyCards(result.data)
    return result.card
  }, [persistOffline])

  const updateCard = useCallback(async (id, patch) => {
    if (offlineRef.current) {
      setCards((c) => ({ ...c, items: c.items.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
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
    const card = await api.createExperienceApi(input)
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
    const card = await api.updateExperienceApi(id, patch)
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
    const card = await api.feedbackExperienceApi(id, helpful)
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

  const saveConversation = useCallback(async (record) => {
    const summary = {
      id: record.id,
      title: record.title,
      createdAt: record.createdAt,
      updatedAt: new Date().toISOString(),
      messageCount: record.messages?.length || 0,
      preview: (record.messages || []).filter((m) => m.role === 'user').slice(-1)[0]?.content?.slice(0, 80) || '',
    }
    setConversations((list) => [summary, ...list.filter((c) => c.id !== record.id)])
    if (offlineRef.current) {
      localRef.current = {
        ...(localRef.current || {}),
        conversations: [
          { ...record, updatedAt: summary.updatedAt, messageCount: summary.messageCount, preview: summary.preview },
          ...(localRef.current?.conversations || []).filter((c) => c.id !== record.id),
        ],
      }
      persistOffline()
      return summary
    }
    await api.saveConversationApi(record.id, record)
    return summary
  }, [persistOffline])

  const loadConversation = useCallback(async (id) => {
    if (offlineRef.current) {
      return (localRef.current?.conversations || []).find((c) => c.id === id) || null
    }
    return api.getConversation(id)
  }, [])

  const deleteConversation = useCallback(async (id) => {
    setConversations((list) => list.filter((c) => c.id !== id))
    if (offlineRef.current) {
      localRef.current = { ...(localRef.current || {}), conversations: (localRef.current?.conversations || []).filter((c) => c.id !== id) }
      persistOffline()
      return
    }
    await api.deleteConversationApi(id)
  }, [persistOffline])

  const logRun = useCallback(async (run) => {
    const record = { ...run, id: run.id || `run_${Date.now().toString(36)}`, createdAt: run.createdAt || new Date().toISOString() }
    setRuns((list) => [record, ...list].slice(0, 500))
    if (offlineRef.current) {
      persistOffline()
      return record
    }
    try { await api.logRunApi(record) } catch { /* 回执不是关键路径 */ }
    return record
  }, [persistOffline])

  const updateRun = useCallback(async (id, patch) => {
    setRuns((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)))
    if (offlineRef.current) { persistOffline(); return }
    try { await api.patchRunApi(id, patch) } catch { /* best effort */ }
  }, [persistOffline])

  const addMemory = useCallback(async (item) => {
    if (offlineRef.current) {
      const rec = { ...item, id: `mem_${Date.now()}`, createdAt: new Date().toISOString() }
      setMemory((list) => [rec, ...list])
      persistOffline()
      return rec
    }
    const rec = await api.addMemoryApi(item)
    setMemory((list) => [rec, ...list.filter((m) => m.id !== rec.id)])
    return rec
  }, [persistOffline])

  const updateMemory = useCallback(async (id, patch) => {
    setMemory((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)))
    if (offlineRef.current) { persistOffline(); return }
    await api.updateMemoryApi(id, patch)
  }, [persistOffline])

  const addSkill = useCallback(async (item) => {
    if (offlineRef.current) {
      const rec = { ...item, id: `skill_${Date.now()}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      setSkills((list) => [rec, ...list])
      return rec
    }
    const rec = await api.createSkillApi(item)
    setSkills((list) => [rec, ...list.filter((s) => s.id !== rec.id)])
    return rec
  }, [])

  const updateSkill = useCallback(async (id, patch) => {
    setSkills((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)))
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
    const rec = await api.createPlugin(input)
    setPlugins((list) => [rec, ...list.filter((p) => p.id !== rec.id)])
    return rec
  }, [])

  const updatePlugin = useCallback(async (id, patch) => {
    const previous = plugins.find((p) => p.id === id)
    setPlugins((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)))
    if (offlineRef.current) return previous ? { ...previous, ...patch } : null
    try {
      const saved = await api.updatePlugin(id, patch)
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
    if (Array.isArray(result?.plugins) && result.plugins.length) {
      setPlugins((list) => [...result.plugins, ...list.filter((p) => !result.plugins.some((r) => r.id === p.id))])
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
    setPlan(await api.getPlan())
  }, [])

  const savePlan = useCallback(async (next) => {
    if (offlineRef.current) { setPlan(next); return next }
    const data = await api.savePlanApi(next)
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
      for (const [i, item] of (items || []).entries()) {
        const id = `offline_${stamp}_${i}`
        if (item.kind === 'course') { next.courses.push({ id, weekday: 1, start: '08:00', end: '09:40', ...item }); imported.courses += 1 }
        else if (item.kind === 'assignment') { next.assignments.push({ id, status: 'todo', ...item }); imported.assignments += 1 }
        else if (item.kind === 'todo') { next.todos.push({ id, done: false, ...item }); imported.todos += 1 }
      }
      setPlan(next)
      return { imported }
    }
    const data = await api.importPlanApi(items)
    setPlan(data)
    return data
  }, [plan])

  // —— 画布 ——
  const refreshCanvas = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getCanvas()
    setCanvas(data)
  }, [])

  const saveCanvas = useCallback(async (next) => {
    setCanvas(next)
    if (offlineRef.current) return next
    const data = await api.saveCanvasApi(next)
    setCanvas(data)
    return data
  }, [])

  // —— 工作流 ——
  const refreshWorkflows = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getWorkflows()
    setWorkflows(data)
  }, [])

  const saveWorkflows = useCallback(async (next) => {
    setWorkflows(next)
    if (offlineRef.current) return next
    const data = await api.saveWorkflowsApi(next)
    setWorkflows(data)
    return data
  }, [])

  // —— MCP Server 导入 ——
  const importMcp = useCallback(async (config) => {
    if (offlineRef.current) throw new Error('MCP 导入需要连接服务端；离线模式不可用')
    const result = await api.importMcpApi(config)
    if (Array.isArray(result?.servers) && result.servers.length) {
      setMcp((doc) => ({
        version: 1,
        servers: [...result.servers, ...(doc?.servers || []).filter((s) => !result.servers.some((r) => r.id === s.id))],
      }))
    }
    return result
  }, [])

  const updateMcp = useCallback(async (id, patch) => {
    if (offlineRef.current) throw new Error('MCP 配置需要连接服务端；离线模式不可用')
    const saved = await api.updateMcpApi(id, patch)
    setMcp((doc) => ({ version: 1, servers: (doc?.servers || []).map((s) => (s.id === id ? saved : s)) }))
    return saved
  }, [])

  const deleteMcp = useCallback(async (id) => {
    if (offlineRef.current) throw new Error('MCP 配置需要连接服务端；离线模式不可用')
    await api.deleteMcpApi(id)
    setMcp((doc) => ({ version: 1, servers: (doc?.servers || []).filter((s) => s.id !== id) }))
  }, [])

  // —— 专家团 ——
  const refreshTeams = useCallback(async () => {
    if (offlineRef.current) return
    const data = await api.getTeams()
    setTeamsData({ teams: data.teams || [], runs: data.runs || [], presets: data.presets || [], chats: data.chats || [] })
  }, [])

  const saveTeam = useCallback(async (team) => {
    if (offlineRef.current) {
      const record = {
        ...team,
        id: team.id || `offline_team_${Date.now().toString(36)}`,
        createdAt: team.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      setTeamsData((prev) => ({
        ...prev,
        teams: [record, ...prev.teams.filter((t) => t.id !== record.id)],
      }))
      return record
    }
    const data = await api.saveTeamApi(team)
    if (data?.teams) setTeamsData((prev) => ({ ...prev, teams: data.teams }))
    return data?.team
  }, [])

  const updateTeam = useCallback(async (id, patch) => {
    if (offlineRef.current) {
      let updated = null
      setTeamsData((prev) => ({
        ...prev,
        teams: prev.teams.map((t) => {
          if (t.id !== id) return t
          updated = { ...t, ...patch, id, updatedAt: new Date().toISOString() }
          return updated
        }),
      }))
      return updated
    }
    const data = await api.updateTeamApi(id, patch)
    setTeamsData((prev) => ({ ...prev, teams: prev.teams.map((t) => (t.id === id ? data.team : t)) }))
    return data.team
  }, [])

  const deleteTeam = useCallback(async (id) => {
    setTeamsData((prev) => ({ ...prev, teams: prev.teams.filter((t) => t.id !== id) }))
    if (offlineRef.current) return { deleted: true }
    return api.deleteTeamApi(id)
  }, [])

  const runTeam = useCallback(async (payload) => {
    if (offlineRef.current) throw new Error('专家团需要本地服务或云端在线才能调用模型')
    const data = await api.runTeamApi(payload)
    if (data?.run) {
      setTeamsData((prev) => ({ ...prev, runs: [data.run, ...prev.runs.filter((r) => r.id !== data.run.id)].slice(0, 30) }))
    }
    return data?.run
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
      setSocial(next)
      return next
    }
    const data = await api.toggleStarApi()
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
      setSocial(next)
      return next
    }
    const data = await api.rateSocialApi(value)
    setSocial(data)
    return data
  }, [social])

  const saveDonate = useCallback(async (payload) => {
    if (offlineRef.current) {
      const base = social || {}
      const next = { ...base, donate: { ...(base.donate || {}), ...payload } }
      setSocial(next)
      return next.donate
    }
    const data = await api.saveDonateApi(payload)
    setSocial((prev) => ({ ...(prev || {}), donate: data.donate }))
    return data.donate
  }, [social])

  const activeProfile = useMemo(() => activeProfileOf(config), [config])
  const canChat = useMemo(() => hasUsableProfile(config), [config])

  const login = useCallback(() => {
    window.location.href = loginUrl()
  }, [])

  const value = {
    status,
    statusError,
    needsLogin,
    login,
    cloud: CLOUD,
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