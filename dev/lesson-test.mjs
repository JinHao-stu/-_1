import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildLesson,
  buildLessonFallback,
  extractConcept,
  handleLessonRequest,
  needsLesson,
  normalizeLesson,
  validateLesson,
} from '../functions/lesson.mjs'
import { UI_PROTOCOL } from '../functions/ui-protocol.mjs'

const typesOf = (lesson) => lesson.ui.blocks.map((block) => block.type)
const blockOf = (lesson, type) => lesson.ui.blocks.find((block) => block.type === type)
const proseOf = (lesson) => lesson.ui.blocks.filter((block) => block.type === 'prose').map((block) => block.md || '').join('\n')

function countNodes(tree) {
  if (!tree) return 0
  return 1 + (tree.children || []).reduce((sum, child) => sum + countNodes(child), 0)
}

function stepsBlock(count = 3) {
  return {
    type: 'steps',
    title: '分步例题',
    items: Array.from({ length: count }, (_, index) => ({
      title: `第 ${index + 1} 步`,
      md: `这样做。**为什么：** 因为第 ${index + 1} 步只做一件事，便于检查。`,
    })),
  }
}

const plotBlock = {
  type: 'plot',
  title: '标准误随样本量下降',
  caption: 'σ=1 时，标准误是 1/√n。',
  x: { min: 1, max: 100, label: 'n' },
  series: [{ label: 'σ/√n', expr: '1/sqrt(x)' }],
}

const OUTLINE = {
  title: '中心极限定理',
  oneLine: '样本量足够大时，样本均值的分布近似正态。',
  chapters: [
    { id: 'c1', title: '直觉', goal: '先看懂', blocks: ['prose'] },
    { id: 'c2', title: '例题', goal: '会做', blocks: ['steps'] },
    { id: 'c3', title: '实验', goal: '会观察', blocks: ['plot'] },
  ],
  example: '掷 30 枚骰子取平均，重复 1000 次，平均值集中在 3.5 附近。',
  keyFormulas: [String.raw`$$Z=\frac{\bar X-\mu}{\sigma/\sqrt n}$$`],
  misconceptions: ['误解：原始数据会变成正态。'],
  quiz: [
    {
      question: '中心极限定理保证什么？',
      options: [
        { text: '样本均值近似正态', correct: true, feedback: '对，中心是 μ，尺度是 σ/√n。' },
        { text: '原始数据服从正态', correct: false, feedback: '原始数据的形状不变。' },
      ],
    },
    {
      question: 'σ=10、n=100 时标准误是多少？',
      options: [
        { text: '1', correct: true, feedback: '10/√100 = 1。' },
        { text: '10', correct: false, feedback: '那是单个观测的标准差。' },
        { text: '0.1', correct: false, feedback: '量级不对。' },
      ],
    },
  ],
  mindmap: {
    title: '中心极限定理',
    children: [
      { title: '是什么', children: [{ title: '样本均值' }, { title: '近似正态' }, { title: '标准误' }] },
      { title: '为什么', children: [{ title: '波动抵消' }, { title: '特征函数' }, { title: 'σ/√n' }] },
      { title: '怎么用', children: [{ title: '估概率' }, { title: '置信区间' }, { title: '假设检验' }] },
      { title: '何时失效', children: [{ title: '方差无穷' }, { title: '强相关' }, { title: 'n 太小' }] },
    ],
  },
  gamePairs: [
    { a: '标准误', b: 'σ/√n' },
    { a: 'μ', b: '钟形山的中心' },
    { a: '柯西分布', b: '让 CLT 失效的反例' },
  ],
}

const LONG_PROSE = String.raw`## 直觉与公式

` + '把样本均值想成很多次平均的结果；独立的小波动会互相抵消，平均值围绕 μ 起伏。'.repeat(32) + String.raw`

公式是 $Z=\frac{\bar X-\mu}{\sigma/\sqrt n}$，其中 $\bar X$ 是样本均值，$\mu$ 是总体均值，$\sigma$ 是总体标准差，$n$ 是样本量。`

const REPAIR_BLOCKS = [
  {
    type: 'svg',
    title: '直觉图：偏态变成钟形',
    viewBox: '0 0 120 80',
    ariaLabel: '一个示意钟形',
    elements: [{ el: 'circle', cx: 60, cy: 40, r: 24, stroke: 'var(--accent)', strokeWidth: 2, fill: 'none' }],
  },
  {
    type: 'quiz',
    title: '检查理解',
    items: [
      {
        question: 'CLT 说的是谁近似正态？',
        options: [
          { text: '样本均值', correct: true, feedback: '对。' },
          { text: '原始数据', correct: false, feedback: '原始数据的形状不变。' },
        ],
      },
      {
        question: '标准误怎么算？',
        options: [
          { text: 'σ/√n', correct: true, feedback: '对。' },
          { text: 'σ·√n', correct: false, feedback: '方向反了。' },
        ],
      },
    ],
  },
  { type: 'diagram', layout: 'horizontal', title: '思维导图', tree: OUTLINE.mindmap },
  {
    type: 'game',
    game: 'matching',
    title: '配对',
    items: OUTLINE.gamePairs,
  },
  {
    type: 'prose',
    variant: 'counterexample',
    md: '## 反例与边界\n\n柯西分布方差无穷，取平均不会变成正态。',
  },
]

function fakeModel({ sections, rewrite = null, repair = REPAIR_BLOCKS } = {}) {
  const calls = []
  const callModel = async ({ messages }) => {
    const content = messages[messages.length - 1].content
    calls.push(content)
    if (content.includes('第一步：先做课程设计')) return JSON.stringify(OUTLINE)
    if (content.includes('只写第')) {
      const index = [...content.matchAll(/只写第 (\d+)\/(\d+) 章/g)].map((match) => Number(match[1]))[0]
      const blocks = sections?.[index - 1] || []
      return JSON.stringify({ blocks })
    }
    if (content.includes('请重写一份完整课程')) {
      return JSON.stringify(rewrite || { title: OUTLINE.title, oneLine: OUTLINE.oneLine, blocks: [] })
    }
    if (content.includes('只补缺失的部分')) return JSON.stringify({ blocks: repair })
    return '{}'
  }
  return { calls, callModel }
}

// ------------------------------------------------------------------
// 意图识别
// ------------------------------------------------------------------

test('needsLesson 识别教学请求，放过普通聊天', () => {
  for (const question of [
    '讲一下中心极限定理',
    '讲讲导数',
    '教我贝叶斯定理',
    '什么是中心极限定理？',
    '这个我不懂',
    '推导一下勾股定理',
    'explain the central limit theorem',
  ]) {
    assert.equal(needsLesson(question), true, question)
  }
  for (const question of ['今天天气怎么样', '讲个笑话', '帮我写一段代码', '你好', '把这段笔记存一下']) {
    assert.equal(needsLesson(question), false, question)
  }
})

test('从问题里抽出概念', () => {
  assert.equal(extractConcept('讲一下中心极限定理'), '中心极限定理')
  assert.equal(extractConcept('什么是导数？'), '导数')
  assert.equal(extractConcept('教我贝叶斯定理'), '贝叶斯定理')
  assert.equal(extractConcept('讲讲量子纠缠'), '量子纠缠')
})

// ------------------------------------------------------------------
// 中心极限定理 fallback
// ------------------------------------------------------------------

test('CLT fallback 是可直接上线的完整课程', () => {
  const lesson = buildLessonFallback('中心极限定理')
  const report = validateLesson(lesson)
  assert.equal(report.ok, true)
  assert.deepEqual(report.missing, [])
  assert.equal(lesson.ui.protocol, UI_PROTOCOL)
  assert.ok(lesson.text.length >= 800, `正文只有 ${lesson.text.length} 字`)
  assert.ok([...lesson.meta.oneLine].length <= 40)

  const types = typesOf(lesson)
  for (const type of ['prose', 'svg', 'plot', 'sim', 'steps', 'quiz', 'diagram', 'game']) {
    assert.ok(types.includes(type), `缺少 ${type} 块`)
  }
  assert.ok(types.filter((type) => type === 'prose').length >= 2)
})

test('CLT fallback 的公式、实验、导图、题目符合硬要求', () => {
  const lesson = buildLessonFallback('中心极限定理')
  const prose = proseOf(lesson)
  const text = lesson.text

  // 公式：即使前端渲染失败，纯文本里也能读到。
  assert.match(text, /Z=\\frac\{\\bar X-\\mu\}\{\\sigma\/\\sqrt n\}/)
  assert.match(prose, /\\bar X_n=\\frac\{1\}\{n\}\\sum/)
  assert.match(prose, /标准误/)

  // 实验：必须用内置 clt engine，并带样本量/组数滑块与先预测。
  const sim = blockOf(lesson, 'sim')
  assert.equal(sim.engine, 'clt')
  assert.deepEqual(sim.controls.map((control) => control.id), ['n', 'batch'])
  assert.ok(sim.predict?.prompt)
  assert.ok(sim.task)

  // 例题：至少 3 步，每步说明为什么。
  const steps = blockOf(lesson, 'steps')
  assert.ok(steps.items.length >= 3)
  assert.ok(steps.items.every((item) => /为什么/.test(item.md)))

  // 思维导图：12–24 个节点、3–5 个一级分支。
  const diagram = blockOf(lesson, 'diagram')
  const nodes = countNodes(diagram.tree)
  assert.ok(nodes >= 12 && nodes <= 24, `导图节点数 ${nodes}`)
  assert.ok(diagram.tree.children.length >= 3 && diagram.tree.children.length <= 5)

  // 测验：2–3 题，答案被剥离，不提前泄露。
  const quiz = blockOf(lesson, 'quiz')
  assert.ok(quiz.items.length >= 2 && quiz.items.length <= 3)
  assert.equal(JSON.stringify(quiz).includes('"correct"'), false)
  assert.equal(quiz.answers.length, quiz.items.length)
  assert.ok(quiz.answers.every((answer) => Number.isInteger(answer)))
  assert.equal(lesson.text.includes('correct'), false)

  // 边界与误解要写到正文里。
  assert.match(text, /什么时候不灵|反例|误解/)
  assert.match(text, /原始数据/)
})

test('buildLesson 无模型时走 CLT fallback', async () => {
  const lesson = await buildLesson({ concept: '中心极限定理' })
  assert.equal(lesson.meta.source, 'fallback')
  assert.equal(lesson.meta.reason, 'no_model')
  assert.equal(validateLesson(lesson).ok, true)
  assert.equal(blockOf(lesson, 'sim').engine, 'clt')
})

test('handleLessonRequest 无模型也能返回完整课程', async () => {
  const lesson = await handleLessonRequest({
    body: { question: '讲一下中心极限定理' },
    useModel: false,
  })
  assert.equal(lesson.meta.request.concept, '中心极限定理')
  assert.equal(validateLesson(lesson).ok, true)
  assert.ok(lesson.ui.blocks.some((block) => block.type === 'sim' && block.engine === 'clt'))
})

test('宽泛学科名不压过问题里的具体概念', async () => {
  const lesson = await handleLessonRequest({
    body: { concept: '数学', question: '讲一下中心极限定理' },
    useModel: false,
  })
  assert.equal(lesson.meta.request.concept, '中心极限定理')
  assert.equal(blockOf(lesson, 'sim').engine, 'clt')
})

// ------------------------------------------------------------------
// 缺块补全与质量门
// ------------------------------------------------------------------

test('validateLesson 能指出缺失模态', () => {
  const bare = {
    text: '这里只有一段话。',
    ui: { protocol: UI_PROTOCOL, blocks: [{ type: 'prose', variant: 'intuition', md: '这里只有一段话。' }] },
  }
  const report = validateLesson(bare)
  assert.equal(report.ok, false)
  for (const key of ['visual', 'formula', 'experiment', 'steps', 'quiz', 'mindmap', 'game']) {
    assert.ok(report.missing.includes(key), `没有报出 ${key}`)
  }
})

test('normalizeLesson 用确定性模板补齐所有缺失模态', () => {
  const repaired = normalizeLesson({
    text: '太短',
    ui: { protocol: UI_PROTOCOL, blocks: [{ type: 'prose', md: '这是一段很短的讲解。' }] },
  }, { concept: '导数' })

  const report = validateLesson(repaired)
  assert.equal(report.ok, true)
  assert.deepEqual(report.missing, [])
  assert.ok(repaired.text.length >= 800)
  for (const key of ['conclusion', 'example', 'visual', 'formula', 'experiment', 'steps', 'counterexample', 'quiz', 'mindmap', 'game']) {
    assert.ok(repaired.meta.repaired.includes(key), `没有补 ${key}`)
  }
  const types = typesOf(repaired)
  for (const type of ['svg', 'plot', 'steps', 'quiz', 'diagram', 'game']) {
    assert.ok(types.includes(type), `缺少 ${type}`)
  }
  assert.equal(types.filter((type) => type === 'quiz').length, 1)
  assert.equal(types.filter((type) => type === 'steps').length, 1)
  assert.equal(types.filter((type) => type === 'diagram').length, 1)
})

test('normalizeLesson 对完整课程是幂等的，不重复加块', () => {
  const fallback = buildLessonFallback('中心极限定理')
  const again = normalizeLesson(fallback, { concept: '中心极限定理' })
  assert.equal(validateLesson(again).ok, true)
  assert.equal(again.ui.blocks.length, fallback.ui.blocks.length)
  assert.deepEqual(again.meta.repaired, [])
  assert.deepEqual(blockOf(again, 'quiz').answers, blockOf(fallback, 'quiz').answers)
})

test('缺导图时由课程章节树生成思维导图', () => {
  const repaired = normalizeLesson({
    text: '',
    ui: {
      protocol: UI_PROTOCOL,
      blocks: [{ type: 'prose', variant: 'formal', md: LONG_PROSE }, stepsBlock(3), plotBlock],
    },
  }, { concept: '中心极限定理', outline: OUTLINE })
  const diagram = blockOf(repaired, 'diagram')
  const nodes = countNodes(diagram.tree)
  assert.ok(nodes >= 12 && nodes <= 24, `导图节点数 ${nodes}`)
  assert.ok(diagram.tree.children.length >= 3 && diagram.tree.children.length <= 5)
  assert.ok(diagram.tree.children.every((branch) => /直觉|例题|实验/.test(branch.title) || branch.children.length >= 1))
  assert.equal(validateLesson(repaired).ok, true)
})

test('非 CLT 概念也能得到完整 fallback', () => {
  const lesson = buildLessonFallback('量子纠缠')
  assert.equal(validateLesson(lesson).ok, true)
  assert.ok(typesOf(lesson).includes('plot'))
  assert.ok(lesson.text.length >= 800)
})

// ------------------------------------------------------------------
// 模型两段式
// ------------------------------------------------------------------

test('模型路径：大纲 + 逐节，缺的模态让模型补一次', async () => {
  const { calls, callModel } = fakeModel({
    sections: [
      [{ type: 'prose', variant: 'formal', md: LONG_PROSE }],
      [stepsBlock(3)],
      [plotBlock],
    ],
  })
  const lesson = await buildLesson({
    concept: '中心极限定理',
    question: '讲一下中心极限定理',
    callModel,
    useModel: true,
    profile: { name: '测试模型', model: 'fake-1' },
  })

  const __report = validateLesson(lesson)
  assert.equal(__report.ok, true)
  assert.equal(lesson.meta.source, 'hybrid')
  assert.equal(lesson.meta.stages.outline, true)
  assert.equal(lesson.meta.stages.rewrite, false)
  assert.equal(lesson.meta.stages.repair, true)
  assert.ok(lesson.meta.missingBefore.includes('visual'))
  assert.ok(lesson.meta.missingBefore.includes('quiz'))
  assert.equal(lesson.meta.model.name, '测试模型')
  // CLT 必须落到内置 clt 实验。
  assert.equal(blockOf(lesson, 'sim').engine, 'clt')
  // 1 次大纲 + 3 次分节 + 1 次补缺。
  assert.equal(calls.length, 5)
  assert.ok(calls.some((call) => call.includes('只写第 1/3 章')))
})

test('质量门：正文太短时重写一次', async () => {
  const { calls, callModel } = fakeModel({
    sections: [
      [{ type: 'prose', md: '太短。' }],
      [{ type: 'prose', md: '还是很短。' }],
      [{ type: 'prose', md: '依旧短。' }],
    ],
    rewrite: {
      title: OUTLINE.title,
      oneLine: OUTLINE.oneLine,
      blocks: [
        {
          type: 'prose',
          variant: 'summary',
          md: '**一句话结论：** 样本量足够大时，样本均值的分布近似正态。\n\n**生活化例子：** 掷 30 枚骰子取平均。',
        },
        { type: 'prose', variant: 'formal', md: LONG_PROSE },
        stepsBlock(3),
        plotBlock,
      ],
    },
  })
  const lesson = await buildLesson({ concept: '中心极限定理', question: '讲一下', callModel })
  assert.equal(validateLesson(lesson).ok, true)
  assert.equal(lesson.meta.stages.rewrite, true)
  assert.ok(calls.some((call) => call.includes('像给一个数学基础一般的学生讲')))
})

test('模型连续失败时回落到 CLT fallback', async () => {
  let attempts = 0
  const callModel = async () => {
    attempts += 1
    throw new Error('upstream down')
  }
  const lesson = await buildLesson({ concept: '中心极限定理', callModel })
  assert.equal(lesson.meta.source, 'fallback')
  assert.match(lesson.meta.reason, /model_failed/)
  assert.equal(validateLesson(lesson).ok, true)
  assert.equal(attempts, 2) // 大纲阶段超时/失败后重试一次
})

test('模型给错实验时，CLT 会被替换成内置 clt 实验', async () => {
  const { callModel } = fakeModel({
    sections: [
      [{ type: 'prose', variant: 'formal', md: LONG_PROSE }],
      [stepsBlock(3)],
      [plotBlock],
    ],
    repair: [
      ...REPAIR_BLOCKS,
      { type: 'sim', engine: 'bayes', controls: [], predict: { prompt: '先预测', options: ['A', 'B'] } },
    ],
  })
  const lesson = await buildLesson({ concept: '中心极限定理', callModel })
  const sims = lesson.ui.blocks.filter((block) => block.type === 'sim')
  assert.ok(sims.length <= 1)
  assert.equal(sims[0].engine, 'clt')
})

test('分节全失败时，用已拿到的大纲兜底出完整课程', async () => {
  const callModel = async ({ messages }) => {
    const content = messages[messages.length - 1].content
    if (content.includes('第一步：先做课程设计')) return JSON.stringify(OUTLINE)
    return '这不是 JSON'
  }
  const lesson = await buildLesson({ concept: '中心极限定理', callModel })
  assert.equal(lesson.meta.source, 'hybrid')
  assert.equal(lesson.meta.reason, 'sections_failed_outline_recovered')
  assert.equal(lesson.meta.stages.sections, 0)
  assert.equal(validateLesson(lesson).ok, true)
  assert.ok(lesson.text.length >= 800)
  assert.equal(blockOf(lesson, 'sim').engine, 'clt')
})
test('导图节点带确定性 id，前端 DiagramBlock 才不会丢弃', async () => {
  const lesson = buildLessonFallback('中心极限定理')
  const diagram = blockOf(lesson, 'diagram')
  const walk = (node) => {
    assert.ok(node.id, `节点「${node.title}」缺 id`)
    for (const child of node.children || []) walk(child)
  }
  walk(diagram.tree)
  const ids = []
  const collect = (node) => { ids.push(node.id); for (const child of node.children || []) collect(child) }
  collect(diagram.tree)
  assert.equal(new Set(ids).size, ids.length)
})

test('SVG 块是扁平元素写法，属性可用', async () => {
  const lesson = buildLessonFallback('任意概念')
  const svg = blockOf(lesson, 'svg')
  assert.ok(Array.isArray(svg.elements) && svg.elements.length >= 4)
  assert.ok(svg.elements.every((el) => {
    const box = el.attrs || el
    return el.el && (box.x !== undefined || box.cx !== undefined || box.x1 !== undefined)
  }))
})

test('所有课程块具备 UiDocument 渲染所需字段', () => {
  const lesson = buildLessonFallback('中心极限定理')
  const types = new Set()
  for (const block of lesson.ui.blocks) {
    types.add(block.type)
    if (block.type === 'prose') assert.ok(String(block.md || '').length > 20)
    if (block.type === 'svg') assert.ok(Array.isArray(block.elements) && block.elements.length >= 4)
    if (block.type === 'sim') {
      assert.ok(block.engine)
      assert.ok(Array.isArray(block.controls))
    }
    if (block.type === 'plot') {
      assert.ok(Number.isFinite(block.xMin) && Number.isFinite(block.xMax))
      assert.ok(Array.isArray(block.series) && block.series.length >= 1)
      assert.ok(block.series.every((item) => item.expr))
    }
    if (block.type === 'steps') assert.ok(Array.isArray(block.items) && block.items.length >= 2)
    if (block.type === 'quiz') {
      assert.ok(Array.isArray(block.items) && block.items.length >= 2)
      for (const item of block.items) {
        assert.ok(item.question)
        assert.ok(Array.isArray(item.options) && item.options.length >= 2)
        assert.ok(item.options.every((option) => option.text))
      }
    }
    if (block.type === 'diagram') {
      assert.ok(block.tree?.id)
      assert.ok((block.tree.children || []).length >= 3)
    }
    if (block.type === 'game') assert.ok(Array.isArray(block.items) && block.items.length >= 3)
  }
  for (const needed of ['prose', 'svg', 'sim', 'steps', 'quiz', 'diagram', 'game']) {
    assert.ok(types.has(needed), `缺块：${needed}`)
  }
})
