import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' } }
const { buildFailedAssistantMessage } = await import('../app/src/lib/chat-output.js')
const { buildSystem, normalizeQuizzes } = await import('../app/src/lib/ai.js')
const { selectReviewCards } = await import('../app/src/lib/review-scope.js')
const { exportDoc, exportPdf } = await import('../app/src/lib/exporters.js')

test('adaptive quiz metadata survives normalization and model context', () => {
  const [quiz] = normalizeQuizzes({ cards: [{
    type: 'quiz', question: '极限如何定义？', conceptId: 'concept_limits', topic: '极限',
    options: [
      { text: '无限接近', correct: true, feedback: '正确' },
      { text: '等于', correct: false, feedback: '再想一步' },
    ],
  }] })
  assert.equal(quiz.conceptId, 'concept_limits')
  assert.equal(quiz.topic, '极限')
  const system = buildSystem({ concept: { id: 'concept_limits', name: '极限', attempts: 2, mastery: 0.6 } })
  assert.match(system, /concept_limits/)
  assert.match(system, /当前学习概念/)
})

test('card review sends one server-owned mastery update with explicit concept routing', () => {
  const context = fs.readFileSync(new URL('../app/src/lib/app-context.jsx', import.meta.url), 'utf8')
  const cards = fs.readFileSync(new URL('../app/src/views/cards/CardsView.jsx', import.meta.url), 'utf8')
  const api = fs.readFileSync(new URL('../app/src/lib/api.js', import.meta.url), 'utf8')
  assert.match(api, /reviewCardApi = \(id, grade, conceptId, requestId\)/)
  assert.match(api, /body: \{ id, grade, conceptId, requestId \}/)
  assert.match(cards, /selectReviewCards\(due, payload\.topic(?:, \{[^}]*\})?\), payload\.conceptId/)
  assert.match(cards, /reviewCard\(current\.id, value, reviewConcept\)/)
  assert.doesNotMatch(context, /await recordMastery\(topic, grade >= 2\)/)
})

test('adaptive concept and quiz outcomes survive the full chat persistence path', () => {
  const shell = fs.readFileSync(new URL('../app/src/views/Shell.jsx', import.meta.url), 'utf8')
  const chat = fs.readFileSync(new URL('../app/src/views/chat/ChatView.jsx', import.meta.url), 'utf8')
  const quiz = fs.readFileSync(new URL('../app/src/views/chat/cards/QuizCard.jsx', import.meta.url), 'utf8')
  const context = fs.readFileSync(new URL('../app/src/lib/app-context.jsx', import.meta.url), 'utf8')
  const api = fs.readFileSync(new URL('../app/src/lib/api.js', import.meta.url), 'utf8')
  assert.match(shell, /conceptId: String\(nextPayload\.conceptId/)
  assert.match(shell, /conceptName: String\(nextPayload\.conceptName/)
  assert.match(chat, /concept: learningConcept/)
  assert.match(chat, /conceptId: m\.conceptId/)
  assert.match(chat, /conceptId: card\.conceptId \|\| msg\.conceptId/)
  assert.match(chat, /onOutcome=\{\(correct, requestId\) => recordQuizOutcome/)
  // 四账本要求 meta 一路透传到服务端；丢掉 meta 就是回到三列空账本。
  assert.match(chat, /return recordMastery\(conceptId, correct, requestId, \{/)
  assert.match(quiz, /onOutcome/)
  assert.match(quiz, /useEffect\(\(\) => \{\s*mountedRef\.current = true/)
  assert.match(quiz, /clearTimeout\(passTimerRef\.current\)/)
  assert.match(api, /recordMasteryApi = \(conceptId, correct, requestId, meta = \{\}\)/)
  assert.match(context, /api\.recordMasteryApi\(id, correct === true, attemptRequestId, meta\)/)
  assert.doesNotMatch(context, /saveMastery\(recordMasteryAttempt\(current, conceptId/)
})

test('mobile shell overrides require a coarse no-hover viewport', () => {
  const shell = fs.readFileSync(new URL('../app/src/views/Shell.jsx', import.meta.url), 'utf8')
  const css = fs.readFileSync(new URL('../app/src/styles/global.css', import.meta.url), 'utf8')
  assert.match(shell, /\(max-width: 760px\) and \(hover: none\) and \(pointer: coarse\)/)
  const mobileBlocks = [...css.matchAll(/@media \(max-width: 760px\) \{([\s\S]*?)\n\}/g)]
  const mobileShell = mobileBlocks.map((match) => match[1]).filter((body) => /\.app-main|\.app-window|\.window-chrome|\.model-pill-wrap|\.island-bar/.test(body))
  for (const body of mobileShell) {
    assert.doesNotMatch(body, /padding-left:\s*12px !important|border-radius:\s*0/)
  }
  assert.match(css, /@media \(max-width: 760px\) and \(hover: none\) and \(pointer: coarse\)/)
})

test('PDF export retains a usable print handle while disconnecting the opener', () => {
  const originalWindow = globalThis.window
  const originalDocument = globalThis.document
  const originalTimeout = globalThis.setTimeout
  const writes = []
  let printed = 0
  const printWindow = {
    opener: globalThis,
    document: {
      write: (html) => writes.push(html),
      close: () => {},
    },
    focus: () => {},
    print: () => { printed += 1 },
  }
  globalThis.window = {
    open: (_url, target, features) => String(features).includes('noopener') ? null : printWindow,
  }
  globalThis.document = { createElement: () => ({ click: () => {}, remove: () => {} }), body: { appendChild: () => {} } }
  globalThis.setTimeout = (callback) => { callback(); return 1 }
  try {
    exportPdf({ title: '学习回执', markdown: '## 已掌握\n\n保留内容' })
    assert.equal(printWindow.opener, null)
    assert.equal(printed, 1)
    assert.match(writes[0], /学习回执/)
    assert.match(writes[0], /已掌握/)
  } finally {
    globalThis.window = originalWindow
    globalThis.document = originalDocument
    globalThis.setTimeout = originalTimeout
  }
})

test('Word export creates a real DOCX package instead of renamed HTML', async () => {
  const originalDocument = globalThis.document
  const originalURL = globalThis.URL
  const originalTimeout = globalThis.setTimeout
  let downloaded = null
  globalThis.document = {
    createElement: () => ({
      click() {
        downloaded = { blob: globalThis.__exportBlob, filename: this.download }
      },
      remove: () => {},
    }),
    body: { appendChild: () => {} },
  }
  globalThis.URL = {
    createObjectURL: (blob) => { globalThis.__exportBlob = blob; return 'blob:coisle-test' },
    revokeObjectURL: () => {},
  }
  globalThis.setTimeout = (callback) => { callback(); return 1 }
  try {
    await exportDoc({ title: '学习报告', markdown: '## 已验证\n\n保留**重点**与`代码`，参见[来源](https://example.com/source)' })
    const bytes = new Uint8Array(await downloaded.blob.arrayBuffer())
    assert.equal(downloaded.filename, '学习报告.docx')
    assert.equal(downloaded.blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    assert.deepEqual([...bytes.slice(0, 2)], [0x50, 0x4b])
    const temporary = path.join(os.tmpdir(), `coisle-export-${process.pid}.docx`)
    fs.writeFileSync(temporary, bytes)
    try {
      const documentXml = execFileSync('unzip', ['-p', temporary, 'word/document.xml'], { encoding: 'utf8' })
      const relationships = execFileSync('unzip', ['-p', temporary, 'word/_rels/document.xml.rels'], { encoding: 'utf8' })
      const contentTypes = execFileSync('unzip', ['-p', temporary, '\\[Content_Types\\].xml'], { encoding: 'utf8' })
      assert.match(documentXml, /学习报告/)
      assert.match(documentXml, /已验证/)
      assert.match(documentXml, /保留/)
      assert.match(documentXml, /<w:b\/>/)
      assert.match(documentXml, /重点/)
      assert.match(documentXml, /Consolas/)
      assert.match(documentXml, /代码/)
      assert.match(documentXml, /<w:hyperlink\b/)
      assert.match(documentXml, /来源/)
      assert.match(relationships, /Target="https:\/\/example\.com\/source"/)
      assert.match(relationships, /TargetMode="External"/)
      assert.match(contentTypes, /wordprocessingml\.document\.main\+xml/)
    } finally {
      fs.rmSync(temporary, { force: true })
    }
  } finally {
    delete globalThis.__exportBlob
    globalThis.document = originalDocument
    globalThis.URL = originalURL
    globalThis.setTimeout = originalTimeout
  }
})

test('a failed stream keeps valid partial generative output and excludes it from later model context', () => {
  const message = buildFailedAssistantMessage({
    id: 'a1',
    parsed: {
      text: '已保留正文',
      cards: [{ type: 'flashcards', flashcards: [{ front: '问题', back: '答案' }] }],
      labs: [{ title: '实验' }],
      plan: { title: '学习计划', steps: [{ title: '第一步' }] },
    },
    reasoning: '部分推理', trace: [], error: '连接中断', createdAt: '2026-11-24T10:00:00Z',
  })

  assert.equal(message.id, 'a1')
  assert.equal(message.error, '连接中断')
  assert.equal(message.content, '已保留正文')
  assert.equal(message.cards.length, 1)
  assert.equal(message.labs.length, 1)
  assert.equal(message.plan.title, '学习计划')
  assert.equal(message.reasoning, '部分推理')
  assert.deepEqual(message.trace, [])
})

test('topic review never escapes into unrelated cards when the topic has no due cards', () => {
  const due = [
    { id: 'math', tags: ['数学'], notePath: '数学/极限.md' },
    { id: 'physics', tags: ['物理'], notePath: '物理/力学.md' },
  ]
  assert.deepEqual(selectReviewCards(due, '数学').map((card) => card.id), ['math'])
  assert.deepEqual(selectReviewCards(due, '不存在的主题'), [])
  assert.deepEqual(selectReviewCards(due, ''), due)
})

test('a failed stream with no content remains a normal error message', () => {
  const message = buildFailedAssistantMessage({ id: 'a2', parsed: { text: '', cards: [], labs: [], plan: null }, reasoning: '', trace: [], error: '网络失败', createdAt: '2026-11-24T10:00:00Z' })
  assert.equal(message.content, '')
  assert.deepEqual(message.cards, [])
  assert.deepEqual(message.labs, [])
  assert.equal(message.plan, null)
})

test('proactive quiz generation carries study methods and interleaving', () => {
  const island = fs.readFileSync(new URL('../app/src/components/IslandFocus.jsx', import.meta.url), 'utf8')
  const dock = fs.readFileSync(new URL('../app/src/components/GlobalFocusDock.jsx', import.meta.url), 'utf8')
  const ai = fs.readFileSync(new URL('../app/src/lib/ai.js', import.meta.url), 'utf8')
  for (const source of [island, dock]) {
    assert.match(source, /studyMethodPrompt\(config\?\.prefs\)/)
    assert.match(source, /mixTopics: \(config\?\.prefs\?\.studyMethods \|\| \[\]\)\.includes\('interleaving'\)/)
  }
  assert.match(ai, /本轮学习法要求/)
  assert.match(ai, /交错要求/)
})
