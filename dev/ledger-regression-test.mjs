import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'

const { matchIntent, runIntentKey } = await import('../app/src/lib/intents.js')
const { buildFailedAssistantMessage } = await import('../app/src/lib/chat-output.js')
const { isAllowedMediaUrl } = await import('../functions/video-meta.mjs')
const { createEventQueue } = await import('../app/src/lib/event-log.js')
const { createAssessmentProbe, normalizeAssessment, publicProbe } = await import('../functions/assessment.mjs')
const { normalizeMastery } = await import('../functions/mastery.mjs')
const { seedPlan, importPlanItems } = await import('../functions/plan.mjs')

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')

test('全局 AI 能识别“删除专家团 名字”并带出团队名', () => {
  const intent = matchIntent('删除专家团 Ledger测试团')
  assert.equal(intent?.target, 'teams')
  assert.equal(intent?.payload?.deleteTeamName, 'Ledger测试团')
  const action = runIntentKey('delete_team', 'Ledger测试团')
  assert.equal(action?.payload?.deleteTeamName, 'Ledger测试团')
})

test('失败消息必须结束 streaming，避免界面永远“生成中”', () => {
  const failed = buildFailedAssistantMessage({ id: 'm1', parsed: { text: '半截' }, error: '网络失败' })
  assert.equal(failed.streaming, false)
  assert.equal(failed.content, '半截')
})

test('B 站媒体地址白名单只接受 https 的 bilibili 媒体域', () => {
  assert.equal(isAllowedMediaUrl('https://upos-sz-mirror08c.bilivideo.com/a.mp4'), true)
  assert.equal(isAllowedMediaUrl('http://upos-sz-mirror08c.bilivideo.com/a.mp4'), false)
  assert.equal(isAllowedMediaUrl('https://evil.example.com/a.mp4'), false)
  assert.equal(isAllowedMediaUrl('https://bilivideo.com.evil.com/a.mp4'), false)
})

test('聊天链路保留队列、停止内容、重生成替换、多专家与现场游戏入口', () => {
  const chat = read('../app/src/views/chat/ChatView.jsx')
  const composer = read('../app/src/views/chat/Composer.jsx')
  assert.match(composer, /composer-queue/)
  assert.match(composer, /onSendQueued/)
  assert.match(chat, /setQueued\(\(current\) => current\.filter/)
  assert.match(chat, /已停止生成 · 已保留当前内容/)
  assert.match(chat, /const stop = \(\) => \{[\s\S]*updateMessage\(live\.assistantId/)
  assert.match(chat, /streaming: false/)
  assert.match(chat, /replaceId: lastAssistant\.id/)
  assert.match(chat, /collabPlan/)
  assert.match(chat, /customGame/)
  assert.match(chat, /sanitizeGameHtml/)
  assert.match(chat, /wantsCollab/)
  assert.match(chat, /msg\.ui\.map\(/)
})

test('课程画像不再硬编码“怕数字”，且视频建议会解析真实 id', () => {
  const lesson = read('../functions/lesson.mjs')
  assert.doesNotMatch(lesson, /怕数字、想要直观、容易走神/)
  // 新契约：代码不再造视频建议（连 videoIdFromUrl 一起删掉），真实链接仍必须过核验。
  assert.doesNotMatch(lesson, /videoIdFromUrl|makeVideoSuggestion/)
  assert.match(lesson, /verifyLessonMedia/)
  const prompt = read('../functions/lesson-prompt.mjs')
  assert.doesNotMatch(prompt, /怕数字、想要直观的普通学生/)
})

test('知栖落盘接口在本地与云端都存在', () => {
  const local = read('../server/index.js')
  const cloud = read('../functions/routes.mjs')
  assert.match(local, /\/api\/palace\/state/)
  assert.match(cloud, /path === '\/api\/palace\/state'/)
  assert.match(cloud, /DOC_KEYS\.palace/)
})

test('事件 flush 只删已发送 id，确认事件单独保存', async () => {
  const map = new Map()
  const storage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  }
  const queue = createEventQueue({
    storage,
    send: async (events) => { await new Promise((resolve) => setTimeout(resolve, 5)); return { appended: events.length } },
  })
  queue.enqueue({ type: 'during' })
  const flushing = queue.flush()
  queue.enqueue({ type: 'after' })
  await flushing
  assert.equal(queue.pendingCount(), 1, 'await 期间入队的事件必须保留')
  assert.equal(queue.confirmed().length, 1, '已发送事件进入确认列表')
})

test('考核探针公开 createdAt/ageSec 且不泄漏答案', () => {
  const created = createAssessmentProbe({}, {
    question: '1+1=?',
    options: [{ text: '2', correct: true }, { text: '3' }],
  })
  const probe = publicProbe(normalizeAssessment(created.doc).probes[0])
  assert.ok(probe.createdAt > 0)
  assert.ok(probe.ageSec >= 0)
  assert.equal(probe.options.some((option) => 'correct' in option), false)
})

test('掌握记录拆出即时/提示依赖/迁移/延迟四项', () => {
  const state = normalizeMastery({ concepts: [{
    id: 'x', name: 'X', attempts: 3, correctCount: 2,
    history: [
      { at: '2026-11-29T10:00:00Z', correct: true, surface: 'quiz' },
      { at: '2026-11-30T10:00:00Z', correct: false, surface: 'quiz', hintUsed: true },
      { at: '2026-11-30T11:00:00Z', correct: true, surface: 'quiz', transfer: true, delayed: true },
    ],
  }] })
  const facets = state.concepts[0].facets
  assert.equal(facets.hintDependency, 0.3333)
  assert.equal(facets.transfer, 1)
  assert.equal(facets.retention, 1)
})

test('计划导入按内容幂等并推进 revision', () => {
  const first = importPlanItems(seedPlan(), [{ kind: 'todo', text: '读一章', due: '2026-12-02' }])
  const second = importPlanItems(first.doc, [{ kind: 'todo', text: '读一章', due: '2026-12-02' }])
  assert.equal(second.doc.todos.filter((item) => item.text === '读一章').length, 1)
  assert.equal(second.doc.revision, first.doc.revision + 1)
})


test('前测与后测不泄漏正确答案，降级课里也不带任何题块', async () => {
  const { buildLessonFallback, normalizeLesson } = await import('../functions/lesson.mjs')
  const { UI_PROTOCOL } = await import('../functions/ui-protocol.mjs')
  const lesson = normalizeLesson({
    text: '',
    ui: {
      protocol: UI_PROTOCOL,
      blocks: [
        {
          type: 'diagnostic',
          title: '前测',
          items: [{
            question: '先验概率指的是什么？',
            options: [{ text: '看到证据之前的信念', correct: true, feedback: '对' }, { text: '最后算出的概率', feedback: '那是后验' }],
          }],
        },
        {
          type: 'post_check',
          title: '后测',
          items: [{
            question: '证据变多时后验会怎样？',
            options: [{ text: '越来越被证据主导', correct: true, feedback: '对' }, { text: '始终等于先验', feedback: '不对' }],
          }],
        },
      ],
    },
    meta: { concept: '贝叶斯定理', oneLine: '证据会改写信念', title: '贝叶斯定理' },
  }, { concept: '贝叶斯定理', source: 'model' })
  const diagnostic = lesson.ui.blocks.find((block) => block.type === 'diagnostic')
  const postCheck = lesson.ui.blocks.find((block) => block.type === 'post_check')
  assert.ok(diagnostic && postCheck, '模型给的前测与后测必须保留')
  assert.equal(JSON.stringify(diagnostic).includes('"correct"'), false, '前测不得泄漏正确项')
  assert.equal(JSON.stringify(postCheck).includes('"correct"'), false, '后测不得泄漏正确项')

  // 降级课不再带任何可泄漏答案的题块：宁缺不假。
  const fallback = buildLessonFallback('贝叶斯定理')
  assert.equal(fallback.meta.source, 'degraded')
  assert.ok(!fallback.ui.blocks.some((block) => ['quiz', 'diagnostic', 'post_check'].includes(block.type)),
    '降级课里不该出现题块')
})
