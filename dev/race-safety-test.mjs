import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application } from '../functions/routes.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const { build } = await import('../app/node_modules/rolldown/dist/index.mjs')

function deferred() {
  let resolve
  let reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

async function settle() {
  for (let i = 0; i < 80; i += 1) await Promise.resolve()
}

function createHookHost() {
  const slots = []
  let cursor = 0
  let cleanups = null
  const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  const host = {
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], (value) => {
        slots[index] = typeof value === 'function' ? value(slots[index]) : value
      }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { current: initial }
      return slots[index]
    },
    useEffect(effect, deps) {
      const index = cursor++
      const previous = slots[index]
      if (previous && (!deps || sameDeps(previous.deps, deps))) return
      previous?.cleanup?.()
      const cleanup = effect()
      slots[index] = { deps, cleanup }
      if (typeof cleanup === 'function') cleanups?.push(cleanup)
    },
    useMemo(factory, deps) {
      const index = cursor++
      if (!slots[index] || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, value: factory() }
      return slots[index].value
    },
    useCallback(callback, deps) {
      const index = cursor++
      if (!slots[index] || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, value: callback }
      return slots[index].value
    },
    createContext(value) { return { Provider: 'provider', value } },
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), ...(children.length ? { children } : {}) } }
    },
  }
  return {
    host,
    render(component, props = {}) {
      cursor = 0
      cleanups = []
      try {
        const tree = component(props)
        return { tree, cleanups }
      } finally {
        cleanups = null
      }
    },
  }
}

const reactModule = `
const host = () => globalThis.__hookHost
export const useState = (...args) => host().useState(...args)
export const useRef = (...args) => host().useRef(...args)
export const useEffect = (...args) => host().useEffect(...args)
export const useMemo = (...args) => host().useMemo(...args)
export const useCallback = (...args) => host().useCallback(...args)
export const useId = () => 'id'
export const useLayoutEffect = (...args) => host().useEffect(...args)
export const createContext = (...args) => host().createContext(...args)
export const useContext = (context) => context.value
export const createElement = (...args) => host().createElement(...args)
export default { createElement }
`

const apiNames = [
  'API_BASE',
  'CLOUD',
  'addAdminOwner',
  'addCardsApi',
  'addMemoryApi',
  'addTeamSourceApi',
  'addTeamTaskApi',
  'answerAssessment',
  'api',
  'apiUrl',
  'appendEventsApi',
  'askAgentApi',
  'callMcpTool',
  'checkEvidence',
  'clearAdminCache',
  'clearRunsApi',
  'clearTeamChat',
  'coachAct',
  'coachDismiss',
  'createAssessment',
  'createExperienceApi',
  'createNoteApi',
  'createPlugin',
  'createProjectApi',
  'createSeedApi',
  'createSkillApi',
  'deleteCardApi',
  'deleteCommunityApi',
  'deleteConversationApi',
  'deleteExperienceApi',
  'deleteMcpApi',
  'deleteMemoryApi',
  'deleteNoteApi',
  'deletePlugin',
  'deleteProjectApi',
  'deleteSeedApi',
  'deleteSkillApi',
  'deleteTeamApi',
  'deleteTeamSourceApi',
  'deleteTeamTaskApi',
  'deleteTextbook',
  'desensitizeExperienceApi',
  'disableAdminSite',
  'disableAdminTotp',
  'discoverSkillsApi',
  'dreamApi',
  'enableAdminTotp',
  'exportExperiencePackApi',
  'extractFileApi',
  'feedbackExperienceApi',
  'getAdminAuth',
  'getAdminIdentity',
  'getAdminLogs',
  'getAdminOwners',
  'getAdminRestrictions',
  'getAdminSite',
  'getAdminToken',
  'getAdminUsageSeries',
  'getAdminUser',
  'getAdminUsers',
  'getAssessmentDue',
  'getCanvas',
  'getCards',
  'getCoachToday',
  'getCommitment',
  'getCommunity',
  'getConfig',
  'getConversation',
  'getConversations',
  'getEvents',
  'getExperiences',
  'getHealth',
  'getJson',
  'getMarketCatalog',
  'getMcp',
  'getMemory',
  'getMyUsage',
  'getNote',
  'getPendingAssessment',
  'getPlan',
  'getProjects',
  'getRuns',
  'getSeeds',
  'getSignals',
  'getSkills',
  'getSocial',
  'getTeamApps',
  'getTeamChat',
  'getTeamSourceApi',
  'getTeamSources',
  'getTeamTasks',
  'getTeams',
  'getTextbookChapter',
  'getTextbooks',
  'getTwin',
  'getVault',
  'getWeeklyReview',
  'getWorkflows',
  'importCommunityApi',
  'importExperiencePackApi',
  'importMcpApi',
  'importNotesApi',
  'importPlanApi',
  'importPlugin',
  'ingestTextbook',
  'installMarket',
  'learnGithub',
  'listMcpTools',
  'listPlugins',
  'listProfileModels',
  'logRunApi',
  'loginAdmin',
  'loginUrl',
  'patchProjectApi',
  'patchRunApi',
  'patchSeedApi',
  'patchTeamChatMeta',
  'patchTeamTaskApi',
  'patchTwinApi',
  'pickFolder',
  'promoteSeedApi',
  'publishCommunityApi',
  'rateSocialApi',
  'readUrlApi',
  'recomputeTwin',
  'recordCommitmentSessionApi',
  'recordFocusSession',
  'recordMasteryApi',
  'removeAdminOwner',
  'revealPath',
  'reviewCardApi',
  'rotateAdminPassword',
  'runAdminDiagnose',
  'runTeamApi',
  'saveAdminSite',
  'saveAdminSitePolicy',
  'saveCanvasApi',
  'saveCommitmentApi',
  'saveConfigApi',
  'saveConversationApi',
  'saveDonateApi',
  'saveMasteryApi',
  'saveNoteApi',
  'savePlanApi',
  'saveTeamApi',
  'saveWorkflowsApi',
  'searchMarket',
  'sendTeamChat',
  'setAdminToken',
  'setAdminUserRestriction',
  'setupAdminTotp',
  'streamChat',
  'streamTeamChat',
  'synthesizeBoundResearch',
  'teamBrowserApi',
  'testAdminSite',
  'testMcpConnection',
  'testProfile',
  'toggleStarApi',
  'transcribeAudio',
  'updateCardApi',
  'updateExperienceApi',
  'updateMcpApi',
  'updateMemoryApi',
  'updatePlugin',
  'updateSkillApi',
  'updateTeamApi',
  'verifyAdversarial',
  'voteCommunityApi',
  'webReadApi',
  'webSearchApi',
  'wikiApi',
]
const apiModule = `
${apiNames.map((name) => `export const ${name} = (...args) => globalThis.__api?.${name}?.(...args)`).join('\n')}
`

async function loadFrontend(entry, kind) {
  const result = await build({
    input: fileURLToPath(new URL(entry, import.meta.url)),
    platform: 'node',
    output: { format: 'esm' },
    transform: { jsx: 'react' },
    logLevel: 'silent',
    plugins: [{
      name: 'race-test-runtime',
      resolveId(id, importer) {
        if (id === 'react') return { id: 'react', external: false }
        if (/\.css$/.test(id)) return { id: 'style', external: false }
        if (id === 'lucide-react') return { id: 'icons', external: false }
        if (/components\/(ui\/|bits\/)/.test(id)) return { id: 'component', external: false }
        if (/lib\/exporters\.js$/.test(id)) return { id: 'exporters', external: false }
        if (id === './api.js' || /lib\/api\.js$/.test(id)) return { id: 'api', external: false }
        if (/lib\/app-context\.jsx$/.test(id) && kind === 'canvas' && importer?.endsWith('CanvasView.jsx')) return { id: 'app-context', external: false }
        // Vite 的 ?url / ?raw 与 OCR worker 依赖在这套裸 rolldown 里无法解析，测试里用空模块顶替。
        if (/[?&](url|raw)(\b|$)/.test(id) || /tesseract|pdf\.worker/.test(id)) return { id: `stub:${id}`, external: false }
        return null
      },
      load(id) {
        if (id.startsWith('stub:')) return 'export default ""'
        if (id === 'react') return reactModule
        if (id === 'api') return apiModule
        if (id === 'app-context') return 'export const useApp = () => globalThis.__canvasApp'
        if (id === 'style') return ''
        if (id === 'exporters') return 'export const exportDoc = async () => {}; export const exportMarkdown = () => {}; export const exportPdf = () => {}'
        if (id === 'icons') {
          const names = ['Activity', 'AlarmClock', 'AlertCircle', 'AlertTriangle', 'Archive', 'ArchiveRestore', 'ArrowDown', 'ArrowDownRight', 'ArrowDownToLine', 'ArrowLeft', 'ArrowRight', 'ArrowRightLeft', 'ArrowUp', 'ArrowUpRight', 'AtSign', 'BadgeCheck', 'Bell', 'BellOff', 'BellRing', 'Bold', 'BookMarked', 'BookOpen', 'BookOpenCheck', 'Bookmark', 'Bot', 'Brain', 'BrainCircuit', 'Brush', 'Cable', 'CalendarCheck', 'CalendarCheck2', 'CalendarClock', 'CalendarDays', 'Camera', 'Captions', 'Castle', 'ChartLine', 'Check', 'CheckCircle2', 'ChevronDown', 'ChevronLeft', 'ChevronRight', 'ChevronUp', 'ChevronsLeft', 'ChevronsRight', 'Circle', 'CircleCheck', 'CircleDot', 'Clapperboard', 'ClipboardCheck', 'ClipboardList', 'ClipboardPaste', 'Clock3', 'Cloud', 'Code2', 'Coffee', 'Coins', 'Columns2', 'Command', 'Compass', 'Cookie', 'Copy', 'CornerDownLeft', 'Database', 'Diamond', 'DoorOpen', 'Download', 'Eraser', 'ExternalLink', 'Eye', 'EyeOff', 'Figma', 'FileCheck2', 'FileCode2', 'FileJson', 'FileMusic', 'FilePlus2', 'FileText', 'FileUp', 'Fingerprint', 'Flag', 'Flame', 'FlaskConical', 'Focus', 'Folder', 'FolderClosed', 'FolderOpen', 'FolderPlus', 'FolderTree', 'Frame', 'Gamepad2', 'Gauge', 'GitBranch', 'Github', 'Globe', 'Globe2', 'GraduationCap', 'Grid3x3', 'GripVertical', 'Hand', 'Hash', 'Heading2', 'Heart', 'HelpCircle', 'Highlighter', 'History', 'Home', 'Image', 'ImageIcon', 'Import', 'Inbox', 'Info', 'Italic', 'KeyRound', 'Languages', 'Layers', 'Layers3', 'LayoutGrid', 'LayoutTemplate', 'Library', 'Lightbulb', 'Link2', 'List', 'ListChecks', 'ListTodo', 'ListTree', 'ListVideo', 'Loader2', 'Lock', 'LockKeyhole', 'LogIn', 'LogOut', 'Map', 'Maximize2', 'Menu', 'MessageCircle', 'MessageCircleQuestion', 'MessageSquare', 'MessageSquarePlus', 'MessageSquareQuote', 'MessagesSquare', 'Mic', 'Minimize2', 'Minus', 'MinusCircle', 'Moon', 'MoonStar', 'MoreHorizontal', 'MousePointer2', 'Music', 'Music2', 'Network', 'NotebookPen', 'NotebookText', 'Package', 'PackagePlus', 'Palette', 'PanelLeft', 'PanelRight', 'PanelRightClose', 'Paperclip', 'Pause', 'PenLine', 'PenTool', 'Pencil', 'PencilLine', 'Phone', 'PhoneOutgoing', 'Pin', 'PinOff', 'Play', 'Plug', 'PlugZap', 'Plus', 'Presentation', 'Puzzle', 'QrCode', 'Quote', 'ReceiptText', 'Redo2', 'RefreshCw', 'Reply', 'RotateCcw', 'RotateCw', 'Route', 'Save', 'ScrollText', 'Search', 'Send', 'Server', 'Settings', 'Settings2', 'Share2', 'ShieldAlert', 'ShieldCheck', 'ShieldQuestion', 'Sigma', 'SkipBack', 'SkipForward', 'Slack', 'SlidersHorizontal', 'Sparkles', 'Sprout', 'Square', 'SquarePen', 'Star', 'Stethoscope', 'StickyNote', 'Sun', 'Table2', 'Tags', 'Target', 'ThumbsDown', 'ThumbsUp', 'Timer', 'Trash2', 'TrendingUp', 'Trophy', 'Type', 'Undo2', 'Upload', 'User', 'UserRound', 'Users', 'UsersRound', 'Volume2', 'VolumeX', 'Wand2', 'WandSparkles', 'WifiOff', 'Workflow', 'Wrench', 'X', 'XCircle', 'Zap', 'ZoomIn', 'ZoomOut']
          return names.map((name) => `export const ${name} = () => null`).join('\n')
        }
        if (id === 'component') return 'export const Btn = () => null; export const EmptyState = () => null; export const IconBtn = () => null; export default () => null'
        return null
      },
    }],
  })
  const directory = mkdtempSync(join(tmpdir(), `coisle-${kind}-`))
  // rolldown 可能额外产出 runtime 分片：所有分片都要落盘，入口才能 import 到。
  const chunks = result.output.filter((output) => output.type === 'chunk')
  const entryChunk = chunks.find((output) => output.isEntry) || chunks[0]
  for (const chunk of chunks) writeFileSync(join(directory, chunk.fileName), chunk.code)
  const filename = join(directory, entryChunk.fileName)
  try {
    return await import(pathToFileURL(filename).href)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

// 这套测试在 node 里跑组件：浏览器全局对象要补齐，否则 effect 里的 window.* 直接抛错。
globalThis.window = globalThis.window || {
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  location: { href: '', protocol: 'http:', hostname: 'localhost', search: '' },
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
}
if (!globalThis.localStorage) {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: (key) => { store.delete(key) },
  }
}
globalThis.__hookHost = createHookHost().host
const { AppProvider } = await loadFrontend('../app/src/lib/app-context.jsx', 'app')
const { default: CanvasView } = await loadFrontend('../app/src/views/canvas/CanvasView.jsx', 'canvas')

const concept = (name = '极限', attempts = 0, correctCount = 0) => ({
  id: 'limits', name, prerequisites: [], attempts, correctCount, examGoal: 0.8,
  examDueDate: '', lastAttemptAt: '', history: [], updatedAt: '',
})
const basePlan = () => ({
  revision: 1,
  courses: [{ id: 'course-1', name: '最新课程' }],
  assignments: [], todos: [], checkins: [],
  mastery: { version: 1, concepts: [concept()], updatedAt: '' },
  attemptIds: [], cardReviewIds: [], updatedAt: '2026-11-24T10:00:00.000Z',
})
const card = (id) => ({ id, front: `卡片 ${id}`, back: '答案', tags: ['极限'], srs: { reps: 0, due: '', ease: 2.5, interval: 0, lapses: 0 } })

function installApi(overrides = {}) {
  const plan = basePlan()
  const cards = [card('card-a'), card('card-b')]
  const api = {
    getConfig: async () => ({ version: 'test', profiles: [], prefs: {} }),
    getVault: async () => ({ root: '', notes: [], stats: {} }),
    getCards: async () => ({ items: cards, reviews: [], stats: {} }),
    getConversations: async () => [],
    getMemory: async () => [],
    getRuns: async () => [],
    getSkills: async () => [],
    getExperiences: async () => [],
    listPlugins: async () => [],
    getPlan: async () => plan,
    getTeams: async () => ({ teams: [], runs: [], presets: [], chats: [] }),
    getSocial: async () => ({ stars: 0, starred: false, rating: {} }),
    getCanvas: async () => ({ version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } }),
    getWorkflows: async () => ({ version: 1, workflows: [] }),
    getMcp: async () => ({ version: 1, servers: [] }),
    getSignals: async () => ({ signals: [] }),
    savePlanApi: async (next) => next,
    saveCanvasApi: async (next) => next,
    ...overrides,
  }
  globalThis.__api = api
  return api
}

async function mountApp() {
  const hooks = createHookHost()
  globalThis.__hookHost = hooks.host
  hooks.render(AppProvider, { children: null })
  await settle()
  return () => hooks.render(AppProvider, { children: null }, false).tree.props.value
}

function masteryAt(plan, attempts, correct, at, revision) {
  return {
    revision,
    mastery: {
      version: 1,
      concepts: [{ ...concept('极限', attempts, correct), lastAttemptAt: at, history: [{ at, correct: correct > 0 }], updatedAt: at }],
      updatedAt: at,
    },
  }
}

test('an older quiz response cannot overwrite a newer server-applied attempt', async () => {
  const older = deferred()
  const newer = deferred()
  installApi({ recordMasteryApi: (_id, _correct, requestId) => requestId === 'older' ? older.promise : newer.promise })
  await settle()
  await mountApp()
  const context = await mountApp()
  const current = () => context()
  const oldRequest = current().recordMastery('limits', true, 'older')
  const newRequest = current().recordMastery('limits', false, 'newer')
  newer.resolve(masteryAt(null, 1, 0, '2026-11-24T10:00:02.000Z', 3))
  await newRequest
  older.resolve(masteryAt(null, 1, 1, '2026-11-24T10:00:01.000Z', 2))
  await oldRequest
  const record = current().plan.mastery.concepts[0]
  assert.equal(record.attempts, 1)
  assert.equal(record.correctCount, 0)
  assert.equal(record.lastAttemptAt, '2026-11-24T10:00:02.000Z')
})

test('an older card-review response cannot overwrite a newer server-applied attempt', async () => {
  const older = deferred()
  const newer = deferred()
  installApi({ reviewCardApi: (id) => id === 'card-a' ? older.promise : newer.promise })
  await settle()
  await mountApp()
  const context = await mountApp()
  const current = () => context()
  const oldRequest = current().reviewCard('card-a', 3, 'limits')
  const newRequest = current().reviewCard('card-b', 0, 'limits')
  newer.resolve({
    ...masteryAt(null, 1, 0, '2026-11-24T10:00:04.000Z', 4),
    card: card('card-b'), data: { items: [card('card-a'), card('card-b')], reviews: [], stats: {} },
  })
  await newRequest
  older.resolve({
    ...masteryAt(null, 1, 1, '2026-11-24T10:00:03.000Z', 3),
    card: card('card-a'), data: { items: [card('card-a'), card('card-b')], reviews: [], stats: {} },
  })
  await oldRequest
  const record = current().plan.mastery.concepts[0]
  assert.equal(record.attempts, 1)
  assert.equal(record.correctCount, 0)
  assert.equal(record.lastAttemptAt, '2026-11-24T10:00:04.000Z')
})

test('legacy mastery responses without revisions still honor request order', async () => {
  const older = deferred()
  const newer = deferred()
  installApi({ recordMasteryApi: (_id, _correct, requestId) => requestId === 'older' ? older.promise : newer.promise })
  await settle()
  await mountApp()
  const context = await mountApp()
  const current = () => context()
  const oldRequest = current().recordMastery('limits', true, 'older')
  const newRequest = current().recordMastery('limits', false, 'newer')
  newer.resolve(masteryAt(null, 1, 0, '2026-11-24T10:00:06.000Z', undefined))
  await newRequest
  older.resolve(masteryAt(null, 1, 1, '2026-11-24T10:00:05.000Z', undefined))
  await oldRequest
  assert.equal(current().plan.mastery.concepts[0].correctCount, 0)
  assert.equal(current().plan.mastery.concepts[0].lastAttemptAt, '2026-11-24T10:00:06.000Z')
})

test('concept edits use the mastery-only endpoint instead of replacing the captured plan', async () => {
  const calls = []
  installApi({
    savePlanApi: async (next) => { calls.push(['plan', next]); return next },
    saveMasteryApi: async (mastery) => {
      calls.push(['mastery', mastery])
      return { ...basePlan(), revision: 2, mastery: { version: 1, concepts: [concept(' edited ', 2, 1)], updatedAt: '' } }
    },
  })
  const current = await mountApp()
  const saved = await current().saveMastery({ version: 1, concepts: [concept(' edited ', 0, 0)], updatedAt: '' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'mastery')
  assert.equal(saved.concepts[0].attempts, 2)
  assert.equal(current().plan.revision, 2)
  assert.equal(current().plan.courses[0].name, '最新课程')
})

test('an older canvas save response cannot replace a newer optimistic or saved document', async () => {
  const older = deferred()
  const newer = deferred()
  installApi({ saveCanvasApi: (next) => next.nodes[0].title === 'A' ? older.promise : newer.promise })
  await settle()
  await mountApp()
  const current = await mountApp()
  const doc = (title) => ({ version: 1, nodes: [{ id: title, kind: 'text', title, body: title, x: 0, y: 0 }], edges: [], view: { x: 0, y: 0, zoom: 1 } })
  const oldRequest = current().saveCanvas(doc('A'))
  const newRequest = current().saveCanvas(doc('B'))
  assert.equal(current().canvas.nodes[0].title, 'B')
  newer.resolve(doc('B'))
  await newRequest
  older.resolve(doc('A'))
  await oldRequest
  assert.equal(current().canvas.nodes[0].title, 'B')
})

test('canvas unmount drains its pending write after the active save instead of starting a concurrent write', async () => {
  const saves = []
  const releases = []
  let active = 0
  let maxActive = 0
  globalThis.__canvasApp = {
    canvas: { version: 1, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } },
    notes: [], cards: { items: [] }, offline: false, status: 'ready',
    saveCanvas: (doc) => {
      saves.push(doc)
      active += 1
      maxActive = Math.max(maxActive, active)
      const wait = deferred()
      releases.push(wait)
      wait.promise.finally(() => { active -= 1 }).catch(() => {})
      return wait.promise.then(() => doc)
    },
  }
  const hooks = createHookHost()
  globalThis.__hookHost = hooks.host
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  const timers = []
  globalThis.setTimeout = (callback) => { timers.push(callback); return timers.length }
  globalThis.clearTimeout = () => {}
  try {
    const mounted = hooks.render(CanvasView, {})
    let rendered = hooks.render(CanvasView, { payload: { title: 'A', body: 'A' } })
    await new Promise((resolve) => setImmediate(resolve))
    while (timers.length) timers.shift()()
    await settle()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(saves.length, 1)

    const renderedB = hooks.render(CanvasView, { payload: { title: 'B', body: 'B' } })
    await new Promise((resolve) => setImmediate(resolve))
    while (timers.length) timers.shift()()
    await settle()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(saves.length, 1, 'B must remain queued while A is in flight')
    mounted.cleanups.forEach((cleanup) => cleanup())
    await settle()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(maxActive, 1, 'unmount must not bypass the serialized queue')
    releases[0].resolve(saves[0])
    await settle()
    assert.equal(saves.length, 2)
    assert.equal(saves[1].nodes.at(-1).title, 'B')
    releases[1]?.resolve(saves[1])
    await settle()
    assert.equal(maxActive, 1)
  } finally {
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
})

function planDb(initial) {
  const row = { owner_id: 'owner', doc_key: 'plan', content: initial, updated_at: '2026-11-24T09:00:00.000Z' }
  let injectConflict = true
  const matches = (filters) => filters.every(([key, value]) => row[key] === value)
  const db = {
    from(table) {
      assert.equal(table, 'coisle_docs')
      let filters = []
      let operation = 'select'
      let patch = null
      const query = {
        select() { return query },
        eq(key, value) { filters.push([key, value]); return query },
        limit() { return query },
        update(value) { operation = 'update'; patch = value; return query },
        then(resolve, reject) {
          try {
            if (operation === 'select') return resolve({ data: matches(filters) ? [{ ...row }] : [], error: null })
            if (operation === 'update' && matches(filters)) {
              if (injectConflict) {
                injectConflict = false
                row.content = {
                  ...row.content,
                  revision: 2,
                  courses: [{ id: 'course-latest', name: '并发客户端的最新课程' }],
                  mastery: { version: 1, concepts: [concept('极限', 4, 3)], updatedAt: '2026-11-24T10:00:00.000Z' },
                  attemptIds: ['intervening-attempt'],
                }
                row.updated_at = '2026-11-24T10:00:00.000Z'
                return resolve({ data: [], error: null })
              }
              Object.assign(row, patch)
              return resolve({ data: [{ ...row }], error: null })
            }
            return resolve({ data: [], error: null })
          } catch (error) {
            if (reject) return reject(error)
            throw error
          }
        },
      }
      return query
    },
  }
  return db
}

test('cloud concept edit retries CAS and preserves an intervening attempt plus the latest plan fields', async () => {
  const initial = {
    ...basePlan(),
    courses: [{ id: 'course-old', name: '旧课程' }],
    attemptIds: ['existing-attempt'],
  }
  const db = planDb(initial)
  const handle = application({
    db,
    requireUser: (ctx) => ctx.user,
    BackendError: class BackendError extends Error {},
    getEnv: () => '',
  })
  const response = await handle({
    user: { id: 'owner' },
    request: new Request('https://example.test/functions/v1/app/api/plan/mastery', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mastery: { version: 1, concepts: [{ ...concept('极限 edited', 0, 0), examGoal: 0.9 }] } }),
    }),
  })
  const data = await response.json()
  assert.equal(response.status, 200, JSON.stringify(data))
  const edited = data.mastery.concepts[0]
  assert.equal(edited.name, '极限 edited')
  assert.equal(edited.examGoal, 0.9)
  assert.equal(edited.attempts, 4)
  assert.equal(edited.correctCount, 3)
  assert.deepEqual(data.attemptIds, ['intervening-attempt'])
  assert.equal(data.courses[0].name, '并发客户端的最新课程')
  assert.equal(data.revision, 3)
})
