import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'

const require = createRequire(new URL('../app/package.json', import.meta.url))
const { createServer } = await import(require.resolve('vite'))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const server = await createServer({
  root: fileURLToPath(new URL('../app', import.meta.url)),
  configFile: false,
  appType: 'custom',
  logLevel: 'silent',
  server: { middlewareMode: true },
  plugins: [{
    name: 'lesson-session-test-boundaries',
    enforce: 'pre',
    resolveId(source) {
      if (source.endsWith('/lib/app-context.jsx') || source === '../lib/app-context.jsx') return '\0lesson-test-app-context'
      if (source.endsWith('/lib/api.js') || source === '../lib/api.js') return '\0lesson-test-api'
    },
    load(id) {
      if (id === '\0lesson-test-app-context') return 'export const useApp = () => globalThis.__lessonTestApp'
      if (id === '\0lesson-test-api') return 'export const api = async () => ({ json: null })'
    },
  }],
})

test.after(async () => { await server.close() })

function storedLesson() {
  return {
    version: 1,
    sessionId: 'lesson-restored',
    conceptId: 'limits',
    phase: 'teaching',
    context: { concept: { id: 'limits', name: '极限', subject: '数学', examGoal: 0.8 }, sources: [], cards: [], prerequisites: [] },
    lessonPoints: [
      { title: '第一点', body: '**仅显示当前点**，极限是逼近。', understandingCheck: '解释逼近与等于。' },
      { title: '第二点', body: '后续点的正文不应提前显示。', understandingCheck: '说出一个反例。' },
    ],
    pointIndex: 0,
    pointsAcknowledged: 0,
    questions: [],
    answers: [],
    targetedCards: [],
    cancelled: false,
  }
}

function installStorage(snapshot) {
  globalThis.localStorage = {
    getItem: (key) => key === 'coisle.lesson-session.v1' && snapshot ? JSON.stringify(snapshot) : null,
    setItem: () => {},
  }
  globalThis.__lessonTestApp = {
    plan: { mastery: { concepts: [{ id: 'limits', name: '极限' }] }, courses: [] },
    notes: [],
    cards: { items: [] },
    config: { profiles: [] },
    canChat: false,
    offline: false,
    recordMastery: async () => {},
    reviewCard: async () => {},
  }
}

test('restored lesson dismissal stays closed when selection clears but a newly selected concept opens', async () => {
  const { shouldShowLessonSession } = await server.ssrLoadModule('/src/components/LessonSession.jsx')
  const restored = storedLesson()
  assert.equal(shouldShowLessonSession(null, restored, null), true)
  const dismissedId = restored.sessionId
  assert.equal(shouldShowLessonSession(null, restored, dismissedId), false, 'closing a restored cancelled session must not recreate it')
  assert.equal(shouldShowLessonSession('derivative', restored, dismissedId), true, 'a new explicit selection may open')
  assert.equal(shouldShowLessonSession(null, restored, dismissedId), false, 'clearing that selection must not reopen the dismissed session')
  assert.equal(shouldShowLessonSession(null, { ...restored, sessionId: 'lesson-new' }, dismissedId), true, 'a different restored run is not dismissed')
  assert.equal(shouldShowLessonSession(null, { ...restored, dismissed: true }, null), false, 'a persisted dismissal survives remounts')
  assert.equal(shouldShowLessonSession(null, null, dismissedId), false)
})

test('restored point lesson renders only the current Markdown point and an acknowledgment gate', async () => {
  installStorage(storedLesson())
  const { default: LessonSession } = await server.ssrLoadModule('/src/components/LessonSession.jsx')
  const html = renderToStaticMarkup(React.createElement(LessonSession, { conceptId: null, onClose: () => {} }))
  assert.match(html, /第一点/)
  assert.match(html, /<strong>仅显示当前点<\/strong>/)
  assert.match(html, /解释逼近与等于/)
  assert.doesNotMatch(html, /后续点的正文不应提前显示/)
  // 复述门现在是自由文本检索练习：没写复述就不能继续。
  assert.match(html, /textarea/)
  assert.match(html, /复述完了，继续下一点/)
})

test('dismissed restored lesson renders nothing until another concept is selected', async () => {
  installStorage(storedLesson())
  const { default: LessonSession, shouldShowLessonSession } = await server.ssrLoadModule('/src/components/LessonSession.jsx')
  const restored = storedLesson()
  const props = { conceptId: null, dismissedSessionId: restored.sessionId, onClose: () => {} }
  assert.equal(shouldShowLessonSession(props.conceptId, restored, props.dismissedSessionId), false)
  const html = renderToStaticMarkup(React.createElement(LessonSession, props))
  assert.equal(html, '')
})
