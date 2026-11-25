import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const sessionModule = await import('../app/src/lib/lesson-session.js').catch(() => ({}))
const { buildMasteryLessonContext, normalizeMastery, recordMasteryAttempt } = await import('../app/src/lib/mastery.js')

const NOW = new Date('2026-11-24T10:00:00Z')
const quiz = (id, prompt) => ({
  id,
  prompt,
  rubric: '清楚说明定义、适用条件，并给出一个正确例子。',
})

function fixture({ weak = false, mastered = false, withCard = false } = {}) {
  const mastery = normalizeMastery({ concepts: [
    {
      id: 'limits', name: '极限', subject: '数学', examName: '高数期末', examGoal: 0.8,
      attempts: mastered ? 3 : weak ? 4 : 0,
      correctCount: mastered ? 3 : weak ? 1 : 0,
      lastAttemptAt: mastered || weak ? NOW.toISOString() : '',
    },
    { id: 'derivative', name: '导数', subject: '数学', prerequisites: ['limits'] },
  ] }, NOW)
  const context = buildMasteryLessonContext(mastery, 'limits', {
    notes: [{ path: '数学/极限.md', title: '极限', tags: ['数学'], content: '极限是逼近过程；例题说明 ε-δ 定义。' }],
    cards: withCard ? [{ id: 'card-limits', front: '什么是极限？', back: '描述无限逼近的过程。', tags: ['数学', '极限'], notePath: '数学/极限.md' }] : [],
  }, NOW)
  return { mastery, context }
}

function fakeAssistant(overrides = {}) {
  const calls = []
  const assistant = {
    calls,
    async diagnose() {
      return { prerequisites: [], focus: '先校准极限定义，再练习迁移。' }
    },
    async teach() {
      return { points: [
        { title: '直觉', body: '## 极限\n极限描述无限逼近。来源：[[数学/极限.md]]。', understandingCheck: '用自己的话解释逼近与等于的区别。' },
        { title: '边界', body: '极限描述趋势，不等于函数在该点的取值。', understandingCheck: '说出一个极限存在但函数不连续的例子。' },
      ] }
    },
    async practice(request) {
      const count = Math.min(5, Math.max(1, Number(request.count) || 2))
      return { questions: Array.from({ length: count }, (_, index) => quiz(`q${index + 1}`, `第 ${index + 1} 题：解释极限`)) }
    },
    async grade(request) {
      return {
        correct: !String(request.answer).includes('错误'),
        score: String(request.answer).includes('错误') ? 0.2 : 0.9,
        feedback: String(request.answer).includes('错误') ? '把接近误解成等于。' : '定义和例子都正确。',
      }
    },
    ...overrides,
  }
  for (const method of ['diagnose', 'teach', 'practice', 'grade']) {
    if (typeof assistant[method] !== 'function') continue
    const implementation = assistant[method]
    assistant[method] = async (request, options) => {
      if (!calls.some((call) => call.method === method && call.request === request)) {
        calls.push({ method, request })
      }
      return implementation(request, options)
    }
  }
  return assistant
}

function memoryStorage(initial = null) {
  let value = initial ? JSON.parse(JSON.stringify(initial)) : null
  let failed = false
  return {
    get fail() { return failed },
    set fail(next) { failed = next },
    load: () => value ? JSON.parse(JSON.stringify(value)) : null,
    save: (snapshot) => {
      if (failed) throw new Error('浏览器存储不可用')
      value = JSON.parse(JSON.stringify(snapshot))
    },
  }
}

function create(options = {}) {
  assert.equal(typeof sessionModule.createLessonSession, 'function', 'lesson session controller must exist')
  const data = options.fixture || fixture()
  let sequence = 0
  const records = []
  const reviews = []
  const controller = sessionModule.createLessonSession({
    mastery: data.mastery,
    context: data.context,
    assistant: options.assistant || fakeAssistant(),
    recordMastery: async (conceptId, correct, requestId) => {
      records.push({ conceptId, correct, requestId })
      if (options.recordError) throw new Error('学习结果保存失败')
      return recordMasteryAttempt(data.mastery, conceptId, { correct, at: NOW }, NOW)
    },
    reviewCard: async (id, grade, conceptId) => {
      reviews.push({ id, grade, conceptId })
      if (options.reviewError) throw new Error('卡片评分保存失败')
      return { id, grade }
    },
    storage: options.storage || memoryStorage(),
    now: () => NOW,
    makeId: () => `request_${++sequence}`,
    ...options,
  })
  return { controller, records, reviews, data }
}

async function acknowledgeLesson(controller) {
  let snapshot = controller.getSnapshot()
  while (snapshot.phase === 'teaching') {
    await controller.acknowledgePoint()
    snapshot = controller.getSnapshot()
    if (snapshot.phase === 'teaching') await Promise.resolve()
  }
}

test('automatic session diagnoses, teaches from context, generates practice and records model-graded answers', async () => {
  const assistant = fakeAssistant()
  const { controller, records } = create({ assistant })
  await controller.start()
  let snapshot = controller.getSnapshot()

  assert.deepEqual(assistant.calls.map((call) => call.method), ['diagnose', 'teach'])
  assert.equal(snapshot.phase, 'teaching')
  assert.equal(snapshot.questions.length, 0)
  assert.equal(snapshot.lessonPoints.length, 2)
  assert.match(snapshot.lesson, /数学\/极限\.md/)
  assert.equal(assistant.calls[0].request.context.concept.subject, '数学')
  assert.equal(assistant.calls[0].request.context.concept.examGoal, 0.8)
  assert.equal(assistant.calls[0].request.context.sources[0].path, '数学/极限.md')

  await acknowledgeLesson(controller)
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'practice')
  assert.equal(snapshot.questions.length, 2)

  await controller.submitAnswer('极限不是等于，而是无限逼近。')
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'feedback')
  assert.equal(snapshot.answers.length, 1)
  assert.equal(snapshot.answers[0].grade.correct, true)
  assert.deepEqual(records, [{ conceptId: 'limits', correct: true, requestId: 'request_1' }])

  await controller.continueLesson()
  assert.equal(controller.getSnapshot().phase, 'practice')
  await controller.submitAnswer('这是一个错误回答')
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.answers[1].grade.correct, false)
  assert.equal(records[1].correct, false, 'only the model grade may determine correctness')
  assert.equal(snapshot.adaptation, 'targeted-review')
  assert.ok(assistant.calls.filter((call) => call.method === 'teach').length >= 2, 'a weak answer triggers targeted re-teaching')
  await acknowledgeLesson(controller)
  assert.equal(controller.getSnapshot().questions.length, 3, 'remediation adds exactly one verification question')
  await controller.submitAnswer('这次给出正确解释')
  await controller.continueLesson()
  assert.equal(controller.getSnapshot().phase, 'complete')
})

test('weak evidence uses targeted existing-card review before a slower five-question lesson', async () => {
  const assistant = fakeAssistant({
    async diagnose() {
      return { prerequisites: [{ id: 'limits', status: 'weak', reason: '近期证据显示概念混淆' }], focus: '修复极限与等于的混淆' }
    },
  })
  const { controller, records, reviews } = create({ fixture: fixture({ weak: true, withCard: true }), assistant })
  await controller.start()
  let snapshot = controller.getSnapshot()

  assert.equal(snapshot.phase, 'card-review')
  assert.equal(snapshot.mode, 'remediation')
  assert.equal(snapshot.targetedCards.length, 1)
  assert.equal(assistant.calls.some((call) => call.method === 'teach'), false)

  await controller.gradeCard('card-limits', 1)
  await acknowledgeLesson(controller)
  snapshot = controller.getSnapshot()
  assert.deepEqual(reviews, [{ id: 'card-limits', grade: 1, conceptId: 'limits' }])
  assert.equal(snapshot.phase, 'practice')
  assert.equal(snapshot.questions.length, 5)
  assert.equal(records.length, 0, 'card review owns its server-side mastery write; the session must not double-record it')
})

test('already mastered concepts fast-forward without model calls and identify the next unlocked concept', async () => {
  const assistant = fakeAssistant()
  const { controller, records } = create({ fixture: fixture({ mastered: true }), assistant })
  await controller.start()
  const snapshot = controller.getSnapshot()

  assert.equal(snapshot.phase, 'complete')
  assert.equal(snapshot.adaptation, 'fast-forwarded')
  assert.equal(snapshot.nextConceptId, 'derivative')
  assert.equal(assistant.calls.length, 0)
  assert.equal(records.length, 0)
})

test('failed practice generation is visible and retryable without repeating diagnosis or teaching', async () => {
  let attempts = 0
  const assistant = fakeAssistant({
    async practice(request) {
      attempts += 1
      if (attempts === 1) throw new Error('练习生成超时')
      return { questions: [quiz('q1', '解释极限'), quiz('q2', '给出极限例子')] }
    },
  })
  const { controller } = create({ assistant })
  await controller.start()
  await acknowledgeLesson(controller)
  let snapshot = controller.getSnapshot()

  assert.equal(snapshot.phase, 'error')
  assert.equal(snapshot.error.operation, 'practice')
  assert.match(snapshot.error.message, /超时/)
  assert.ok(snapshot.lesson)

  await controller.retry()
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'practice')
  assert.equal(attempts, 2)
  assert.equal(assistant.calls.filter((call) => call.method === 'diagnose').length, 1)
  assert.equal(assistant.calls.filter((call) => call.method === 'teach').length, 1)
})

test('failed targeted re-teaching retries without regrading or replacing the recorded answer', async () => {
  let teaches = 0
  const assistant = fakeAssistant({
    async teach() {
      teaches += 1
      if (teaches === 2) throw new Error('针对性讲解生成失败')
      return { points: [{ title: '定向复习', body: `针对性讲解 ${teaches}`, understandingCheck: '解释正确关系。' }] }
    },
    async grade() { return { correct: false, score: 0.2, feedback: '概念混淆' } },
  })
  const { controller, records } = create({ assistant })
  await controller.start()
  await acknowledgeLesson(controller)
  await controller.submitAnswer('错误回答')
  let snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'error')
  assert.equal(snapshot.error.operation, 'reteach')
  assert.equal(snapshot.answers.length, 1)
  assert.equal(records.length, 1)
  const questions = snapshot.questions

  await controller.retry()
  await acknowledgeLesson(controller)
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'practice')
  assert.equal(snapshot.answers.length, 1)
  assert.equal(snapshot.questions.length, 3)
  assert.equal(snapshot.questions[2].prompt.includes('复验'), true)
  assert.match(snapshot.lesson, /针对性讲解 3/)
})

test('invalid model grades never record mastery and failed saves retry the same answer identity', async () => {
  let gradeAttempts = 0
  let saveAttempts = 0
  const assistant = fakeAssistant({
    async grade() {
      gradeAttempts += 1
      if (gradeAttempts === 1) return { correct: true, score: 1, feedback: { malformed: true } }
      return { correct: true, score: 1, feedback: '正确' }
    },
  })
  const { controller, records } = create({
    assistant,
    recordMastery: async (conceptId, correct, requestId) => {
      records.push({ conceptId, correct, requestId })
      saveAttempts += 1
      if (saveAttempts === 1) throw new Error('学习结果保存失败')
      return recordMasteryAttempt(fixture().mastery, conceptId, { correct, at: NOW }, NOW)
    },
  })
  await controller.start()
  await acknowledgeLesson(controller)
  await controller.submitAnswer('我的答案')
  let snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'error')
  assert.equal(snapshot.error.operation, 'grade')
  assert.equal(records.length, 0)

  await controller.retry()
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'error')
  assert.equal(snapshot.error.operation, 'record')
  assert.equal(snapshot.pendingGrade.correct, true)
  assert.equal(snapshot.draftAnswer, '我的答案')

  await controller.retry()
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'feedback')
  assert.equal(snapshot.answers.length, 1)
  assert.deepEqual(records.map((record) => record.requestId), ['request_1', 'request_1'])
})

test('mastery saves are timeout-bounded and retry with the same request identity', async () => {
  let attempts = 0
  const records = []
  const { controller } = create({
    callTimeoutMs: 10,
    recordMastery: async (conceptId, correct, requestId) => {
      records.push({ conceptId, correct, requestId })
      attempts += 1
      if (attempts === 1) return new Promise(() => {})
      return recordMasteryAttempt(fixture().mastery, conceptId, { correct, at: NOW }, NOW)
    },
  })
  await controller.start()
  await acknowledgeLesson(controller)
  await controller.submitAnswer('真实答案')
  let snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'error')
  assert.equal(snapshot.error.operation, 'record')
  assert.match(snapshot.error.message, /超时/)
  const requestId = snapshot.pendingAttempt.requestId

  await controller.retry()
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'feedback')
  assert.deepEqual(records.map((record) => record.requestId), [requestId, requestId])
})

test('cancelling a pending save keeps the stable identity for an idempotent resume', async () => {
  let attempts = 0
  let markSaveStarted
  const saveStarted = new Promise((resolve) => { markSaveStarted = resolve })
  const records = []
  const { controller } = create({
    recordMastery: async (conceptId, correct, requestId) => {
      records.push({ conceptId, correct, requestId })
      attempts += 1
      if (attempts === 1) {
        markSaveStarted()
        return new Promise(() => {})
      }
      return recordMasteryAttempt(fixture().mastery, conceptId, { correct, at: NOW }, NOW)
    },
  })
  await controller.start()
  await acknowledgeLesson(controller)
  const submitting = controller.submitAnswer('取消时正在保存的答案')
  await saveStarted
  controller.cancel()
  await submitting
  assert.equal(controller.getSnapshot().phase, 'cancelled')
  const requestId = controller.getSnapshot().pendingAttempt.requestId

  await controller.resume()
  assert.equal(controller.getSnapshot().phase, 'feedback')
  assert.deepEqual(records.map((record) => record.requestId), [requestId, requestId])
})

test('card review failures remain visible and retry the same card grade', async () => {
  let attempts = 0
  const { controller, reviews } = create({
    fixture: fixture({ weak: true, withCard: true }),
    assistant: fakeAssistant({ async diagnose() { return { prerequisites: [{ id: 'limits', status: 'weak', reason: '证据不足' }], focus: '极限' } } }),
    reviewCard: async (id, grade, conceptId) => {
      reviews.push({ id, grade, conceptId })
      attempts += 1
      if (attempts === 1) throw new Error('卡片评分保存失败')
      return { id, grade }
    },
  })
  await controller.start()
  await controller.gradeCard('card-limits', 2)
  let snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'error')
  assert.equal(snapshot.error.operation, 'card-review')

  await controller.retry()
  await acknowledgeLesson(controller)
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'practice')
  assert.deepEqual(reviews.map((review) => review.grade), [2, 2])
})

test('resume state survives serialization and does not repeat completed generation', async () => {
  const storage = memoryStorage()
  const assistant = fakeAssistant()
  const first = create({ storage, assistant }).controller
  await first.start()
  await acknowledgeLesson(first)
  const saved = storage.load()
  assert.equal(saved.phase, 'practice')

  const resumedAssistant = fakeAssistant()
  const second = create({ storage, assistant: resumedAssistant }).controller
  assert.equal(second.getSnapshot().sessionId, saved.sessionId)
  await second.resume()
  assert.equal(second.getSnapshot().phase, 'practice')
  assert.equal(resumedAssistant.calls.length, 0)
  await second.submitAnswer('正确解释')
  assert.equal(second.getSnapshot().answers.length, 1)
})

test('malformed persisted session fields are sanitized before resume rendering', async () => {
  const storage = memoryStorage()
  await create({ storage }).controller.start()
  await acknowledgeLesson(create({ storage }).controller)
  const saved = storage.load()
  saved.context.concept.name = { injected: true }
  saved.pendingGrade = { correct: 'yes', score: {}, feedback: { injected: true } }
  saved.error = { message: { injected: true }, operation: {} }
  saved.answers = [{ questionId: 'q1', answer: '答案', grade: { correct: {}, score: {}, feedback: {} }, recorded: true }]
  storage.save(saved)

  const snapshot = create({ storage }).controller.getSnapshot()
  assert.equal(typeof snapshot.context.concept.name, 'string')
  assert.equal(snapshot.pendingGrade.feedback, undefined)
  assert.equal(typeof snapshot.error.message, 'string')
  assert.equal(snapshot.answers.length, 0, 'invalid persisted grades must not become learning evidence')
})

test('persistence failures are visible and retryable while in-memory learning remains intact', async () => {
  const storage = memoryStorage()
  storage.fail = true
  const { controller } = create({ storage })
  await controller.start()
  await acknowledgeLesson(controller)
  let snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'practice')
  assert.match(snapshot.persistenceError, /存储/)

  storage.fail = false
  await controller.retry()
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.persistenceError, '')
  assert.equal(storage.load().sessionId, snapshot.sessionId)
})

test('cancellation aborts an in-flight model request and leaves a resumable bounded session', async () => {
  const assistant = fakeAssistant({
    async diagnose(_request, { signal }) {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
  })
  const { controller } = create({ assistant })
  const starting = controller.start()
  await Promise.resolve()
  controller.cancel()
  await starting
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'cancelled')
  assert.equal(snapshot.cancelled, true)
})

test('cancelled diagnosis resumes diagnosis rather than skipping to teaching', async () => {
  const { controller } = create()
  controller.cancel()
  assert.equal(controller.getSnapshot().phase, 'cancelled')
  await controller.resume()
  await acknowledgeLesson(controller)
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'practice')
  assert.ok(snapshot.diagnosis.focus, 'diagnosis must run before teaching')
  assert.match(snapshot.lesson, /极限/)
})

test('cancelled targeted card review resumes at the remaining card', async () => {
  const { controller } = create({
    fixture: fixture({ weak: true, withCard: true }),
    assistant: fakeAssistant({ async diagnose() { return { prerequisites: [{ id: 'limits', status: 'weak', reason: '证据不足' }], focus: '极限' } } }),
  })
  await controller.start()
  controller.cancel()
  await controller.resume()
  assert.equal(controller.getSnapshot().phase, 'card-review')
  assert.equal(controller.getSnapshot().cardIndex, 0)
})

test('cancelling model grading preserves the answer and resumes the same save attempt', async () => {
  let attempts = 0
  const assistant = fakeAssistant({
    async grade(_request, { signal }) {
      attempts += 1
      if (attempts === 1) return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      return { correct: true, score: 1, feedback: '正确' }
    },
  })
  const { controller, records } = create({ assistant })
  await controller.start()
  await acknowledgeLesson(controller)
  const submitting = controller.submitAnswer('保留我的真实答案')
  await Promise.resolve()
  await Promise.resolve()
  controller.cancel()
  await submitting
  const cancelled = controller.getSnapshot()
  assert.equal(cancelled.draftAnswer, '保留我的真实答案')
  const requestId = cancelled.pendingAttempt.requestId

  await controller.resume()
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'feedback')
  assert.equal(snapshot.answers[0].answer, '保留我的真实答案')
  assert.equal(records.length, 1)
  assert.equal(records[0].requestId, requestId)
})

test('a concept that becomes locked while a session is open cannot bypass prerequisites', async () => {
  const data = fixture()
  data.mastery = normalizeMastery({ ...data.mastery, concepts: data.mastery.concepts.map((concept) => concept.id === 'limits' ? { ...concept, prerequisites: ['missing'] } : concept) })
  const assistant = fakeAssistant()
  const { controller } = create({ fixture: data, assistant })
  await controller.start()
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'error')
  assert.match(snapshot.error.message, /前置/)
  assert.equal(assistant.calls.length, 0)
})

test('assistant adapter uses the JSON model boundary, selected profile and abort signal', async () => {
  assert.equal(typeof sessionModule.createLessonAssistant, 'function')
  const requests = []
  const assistant = sessionModule.createLessonAssistant(async (body, { signal }) => {
    requests.push({ body, signal })
    return { json: { prerequisites: [], focus: '校准概念' } }
  }, { profileId: 'profile-exam' })
  const controller = new AbortController()
  const result = await assistant.diagnose({ context: fixture().context, evidence: { current: 'limits' } }, { signal: controller.signal })
  assert.equal(result.focus, '校准概念')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].body.profileId, 'profile-exam')
  assert.equal(requests[0].body.messages[0].role, 'user')
  assert.equal(requests[0].signal, controller.signal)
  assert.match(requests[0].body.system, /先修诊断器/)

  let gradingPrompt = ''
  const grader = sessionModule.createLessonAssistant(async (body) => {
    gradingPrompt = body.messages[0].content
    return { json: { correct: true, score: 1, feedback: '正确' } }
  })
  await grader.grade({ context: fixture().context, question: quiz('q1', '解释极限'), answer: '无限逼近', rubric: '定义正确', lesson: '讲解' })
  const gradingInput = JSON.parse(gradingPrompt)
  assert.equal(gradingInput.concept.subject, '数学')
  assert.equal(gradingInput.answer, '无限逼近')

  const malformed = sessionModule.createLessonAssistant(async () => ({ text: 'not JSON' }))
  await assert.rejects(malformed.teach({ context: fixture().context }), /JSON/)
})

test('session limits bound questions, model calls and elapsed time', () => {
  assert.equal(typeof sessionModule.LESSON_SESSION_LIMITS, 'object')
  assert.equal(sessionModule.LESSON_SESSION_LIMITS.maxQuestions, 5)
  assert.equal(sessionModule.LESSON_SESSION_LIMITS.maxModelCalls, 12)
  assert.equal(sessionModule.LESSON_SESSION_LIMITS.maxDurationMs, 15 * 60 * 1000)
  assert.ok(sessionModule.LESSON_SESSION_LIMITS.callTimeoutMs <= 60 * 1000)
})

test('dismissal persists separately from cancellation and a new selection starts a fresh run', async () => {
  const storage = memoryStorage()
  const first = create({ storage }).controller
  await first.start()
  first.cancel()
  first.dismiss()
  const saved = storage.load()
  assert.equal(saved.cancelled, true)
  assert.equal(saved.dismissed, true)

  const assistant = fakeAssistant()
  const second = create({ storage, assistant, conceptId: 'limits' }).controller
  assert.equal(second.getSnapshot().phase, 'idle')
  assert.notEqual(second.getSnapshot().sessionId, saved.sessionId)
  await second.start()
  assert.equal(second.getSnapshot().phase, 'teaching')
  assert.equal(assistant.calls.some((call) => call.method === 'diagnose'), true)
})

test('point-by-point teaching persists progress and gates practice on every acknowledgment', async () => {
  const storage = memoryStorage()
  const assistant = fakeAssistant()
  const { controller } = create({ storage, assistant })
  await controller.start()
  let snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'teaching')
  assert.equal(snapshot.pointIndex, 0)
  assert.equal(snapshot.pointsAcknowledged, 0)
  assert.deepEqual(snapshot.lessonPoints.map((point) => point.title), ['直觉', '边界'])
  assert.equal(assistant.calls.some((call) => call.method === 'practice'), false)

  controller.acknowledgePoint()
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.pointIndex, 1)
  assert.equal(snapshot.pointsAcknowledged, 1)
  assert.equal(snapshot.phase, 'teaching')
  assert.equal(storage.load().pointIndex, 1)
  assert.equal(assistant.calls.some((call) => call.method === 'practice'), false)

  const resumed = create({ storage, assistant: fakeAssistant() }).controller
  await resumed.resume()
  assert.equal(resumed.getSnapshot().phase, 'teaching')
  assert.equal(resumed.getSnapshot().pointIndex, 1)
  await resumed.acknowledgePoint()
  assert.equal(resumed.getSnapshot().phase, 'practice')
  assert.equal(resumed.getSnapshot().pointsAcknowledged, 2)
})

test('malformed structured teaching is retryable without beginning practice', async () => {
  let attempts = 0
  const assistant = fakeAssistant({
    async teach() {
      attempts += 1
      if (attempts === 1) return { lesson: '旧的整段讲解不能绕过逐点确认' }
      return { points: [{ title: '定义', body: '极限是逼近过程。', understandingCheck: '说明逼近与等于的区别。' }] }
    },
  })
  const { controller } = create({ assistant })
  await controller.start()
  assert.equal(controller.getSnapshot().phase, 'error')
  assert.equal(controller.getSnapshot().error.operation, 'teach')
  assert.equal(assistant.calls.some((call) => call.method === 'practice'), false)
  await controller.retry()
  assert.equal(controller.getSnapshot().phase, 'teaching')
  assert.equal(controller.getSnapshot().lessonPoints.length, 1)
  assert.equal(assistant.calls.some((call) => call.method === 'practice'), false)
})

test('a wrong final answer receives one new verification question and a second wrong answer finishes as needing review', async () => {
  const base = fakeAssistant()
  const assistant = fakeAssistant({
    ...base,
    async diagnose() { return { prerequisites: [{ id: 'limits', status: 'weak', reason: '证据不足' }], focus: '极限' } },
  })
  const { controller, records } = create({ fixture: fixture({ weak: true }), assistant })
  await controller.start()
  await acknowledgeLesson(controller)
  for (let index = 0; index < 4; index += 1) {
    await controller.submitAnswer('正确解释')
    if (index < 3) await controller.continueLesson()
  }
  await controller.continueLesson()
  await controller.submitAnswer('最后一次错误回答')
  let snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'teaching', snapshot.error?.message)
  assert.equal(snapshot.verificationUsed, false)
  assert.equal(snapshot.questions.length, 5)
  assert.equal(snapshot.answers.length, 5)

  await acknowledgeLesson(controller)
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'practice')
  assert.equal(snapshot.verificationUsed, true)
  assert.equal(snapshot.questions.length, 6, 'only one remediation question may exceed the initial maximum')
  assert.match(snapshot.questions[5].prompt, /复验/)
  await controller.submitAnswer('复验仍然是错误回答')
  snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'complete')
  assert.equal(snapshot.adaptation, 'needs-review')
  assert.equal(snapshot.answers.length, 6)
  assert.equal(snapshot.answers[5].grade.correct, false)
  assert.equal(records.length, 6)
  assert.equal(assistant.calls.filter((call) => call.method === 'teach').length, 2)
  assert.ok(snapshot.modelCalls <= 12)
})

test('cancelling after targeted re-teach resumes point gating and still requires verification', async () => {
  const storage = memoryStorage()
  const { controller } = create({
    storage,
    assistant: fakeAssistant({ async grade() { return { correct: false, score: 0.2, feedback: '概念混淆' } } }),
  })
  await controller.start()
  await acknowledgeLesson(controller)
  await controller.submitAnswer('错误回答')
  assert.equal(controller.getSnapshot().phase, 'teaching')
  assert.equal(controller.getSnapshot().reteachingUsed, true)
  controller.cancel()

  const resumed = create({ storage, assistant: fakeAssistant() }).controller
  await resumed.resume()
  assert.equal(resumed.getSnapshot().phase, 'teaching')
  assert.equal(resumed.getSnapshot().pointIndex, 0)
  await acknowledgeLesson(resumed)
  assert.equal(resumed.getSnapshot().phase, 'practice')
  assert.equal(resumed.getSnapshot().questions.length, 3)
  assert.equal(resumed.getSnapshot().verificationUsed, true)
})

test('a wrong verification stays needing review even if returned mastery is above target', async () => {
  const mastered = normalizeMastery({ concepts: [
    { id: 'limits', name: '极限', attempts: 3, correctCount: 3, lastAttemptAt: NOW.toISOString() },
  ] }, NOW)
  let saves = 0
  const { controller } = create({
    fixture: fixture({ weak: true }),
    recordMastery: async () => {
      saves += 1
      return saves === 2 ? mastered : fixture({ weak: true }).mastery
    },
  })
  await controller.start()
  await acknowledgeLesson(controller)
  await controller.submitAnswer('错误回答')
  await acknowledgeLesson(controller)
  await controller.submitAnswer('复验依然错误')
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'complete')
  assert.equal(snapshot.adaptation, 'needs-review')
  assert.equal(snapshot.verificationResult, false)
})

test('card-review returned mastery fast-forwards without teaching, practice or duplicate recording', async () => {
  const mastered = normalizeMastery({ concepts: [
    { id: 'limits', name: '极限', examGoal: 0.8, attempts: 3, correctCount: 3, lastAttemptAt: NOW.toISOString() },
    { id: 'derivative', name: '导数', prerequisites: ['limits'] },
  ] }, NOW)
  const assistant = fakeAssistant()
  const { controller, records, reviews } = create({
    fixture: fixture({ weak: true, withCard: true }),
    assistant,
    reviewCard: async (id, grade, conceptId) => {
      reviews.push({ id, grade, conceptId })
      return { card: { id }, mastery: mastered }
    },
  })
  await controller.start()
  await controller.gradeCard('card-limits', 3)
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'complete', snapshot.error?.message)
  assert.equal(snapshot.adaptation, 'fast-forwarded')
  assert.equal(reviews.length, 1)
  assert.equal(records.length, 0)
  assert.equal(assistant.calls.filter((call) => call.method === 'teach').length, 0)
  assert.equal(assistant.calls.filter((call) => call.method === 'practice').length, 0)
})

test('card-only review responses re-check synced mastery before teaching', async () => {
  const data = fixture({ weak: true, withCard: true })
  const assistant = fakeAssistant()
  const { controller, records } = create({ fixture: data, assistant })
  await controller.start()
  controller.syncMastery(normalizeMastery({ concepts: [
    { id: 'limits', name: '极限', attempts: 3, correctCount: 3, lastAttemptAt: NOW.toISOString() },
    { id: 'derivative', name: '导数', prerequisites: ['limits'] },
  ] }, NOW))
  await controller.gradeCard('card-limits', 3)
  assert.equal(controller.getSnapshot().phase, 'complete')
  assert.equal(controller.getSnapshot().adaptation, 'fast-forwarded')
  assert.equal(records.length, 0)
  assert.equal(assistant.calls.some((call) => call.method === 'teach'), false)
})

test('cancellation during teaching prevents a later practice step even if transport ignores abort', async () => {
  let release
  let started
  const teachingStarted = new Promise((resolve) => { started = resolve })
  const assistant = fakeAssistant({
    async diagnose() { return { prerequisites: [], focus: '极限' } },
    async teach() {
      started()
      return new Promise((resolve) => { release = () => resolve({ points: [{ title: '定义', body: '极限', understandingCheck: '解释极限' }] }) })
    },
  })
  const { controller } = create({ assistant })
  const starting = controller.start()
  await teachingStarted
  controller.cancel()
  release()
  await starting
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'cancelled')
  assert.equal(snapshot.cancelled, true)
  assert.equal(assistant.calls.some((call) => call.method === 'practice'), false)
  assert.equal(snapshot.questions.length, 0)
})

test('cancelled point teaching resumes at the saved point without repeating the model call', async () => {
  const storage = memoryStorage()
  const first = create({ storage }).controller
  await first.start()
  first.acknowledgePoint()
  first.cancel()
  const assistant = fakeAssistant()
  const resumed = create({ storage, assistant }).controller
  await resumed.resume()
  const snapshot = resumed.getSnapshot()
  assert.equal(snapshot.phase, 'teaching')
  assert.equal(snapshot.pointIndex, 1)
  assert.equal(snapshot.cancelled, false)
  assert.equal(assistant.calls.length, 0)
  await resumed.acknowledgePoint()
  assert.equal(resumed.getSnapshot().phase, 'practice')
})

test('path UI starts the session and the session uses existing model, mastery and card-review boundaries', () => {
  const plan = fs.readFileSync(new URL('../app/src/views/plan/PlanView.jsx', import.meta.url), 'utf8')
  const mastery = fs.readFileSync(new URL('../app/src/components/MasteryPanel.jsx', import.meta.url), 'utf8')
  const component = fs.readFileSync(new URL('../app/src/components/LessonSession.jsx', import.meta.url), 'utf8')
  assert.match(plan, /lessonSession/)
  assert.match(plan, /<LessonSession/)
  assert.match(mastery, /onStartSession/)
  assert.doesNotMatch(mastery, /onNavigate\?\.\('chat'/)
  assert.match(component, /recordMastery/)
  assert.match(component, /reviewCard/)
  assert.match(component, /api\('\/api\/ai\/json'/)
  assert.match(component, /StudyMethodPicker/)
  assert.match(component, /METHOD RECEIPT/)
  assert.match(component, /onScheduleReview/)
  assert.match(component, /methodStats/)
  assert.match(plan, /scheduleReview/)
})

test('study methods are stored in the snapshot and can be updated live', () => {
  const { controller } = create({ studyMethods: ['retrieval-practice'] })
  assert.deepEqual(controller.getSnapshot().methods, ['retrieval-practice'])
  controller.syncMethods(['spaced-practice', 'error-analysis'])
  assert.deepEqual(controller.getSnapshot().methods, ['spaced-practice', 'error-analysis'])
})
