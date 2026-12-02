import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

import {
  buildHomeworkSchedule,
  buildLesson,
  buildLessonFallback,
  extractConcept,
  buildBriefLesson,
  handleLessonRequest,
  lessonDepth,
  LESSON_LIMITS,
  needsLesson,
  normalizeLesson,
  pickLessonExperiment,
  validateLesson,
  verifyLessonMedia,
} from '../functions/lesson.mjs'
import { UI_PROTOCOL } from '../functions/ui-protocol.mjs'
import { plinkoTrial, diceMeanTrial, mulberry32 } from '../functions/stat-games.mjs'
import { getGameHtml, listGames } from '../app/src/components/labs/games/index.js'

// 旧版内置课程现在只作为测试夹具存在：产品代码不再生产它，
// 但结构校验（块字段、SVG 写法、导图节点 id、视频域名白名单）仍需要真实形状的样本。
const LEGACY_LESSONS = JSON.parse(readFileSync(new URL('./fixtures/legacy-lessons.json', import.meta.url), 'utf8'))
const legacyLesson = (key, options = {}) => normalizeLesson(
  JSON.parse(JSON.stringify(LEGACY_LESSONS[key])),
  { concept: LEGACY_LESSONS[key].concept, source: 'model', ...options },
)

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
  const lesson = legacyLesson('clt')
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
  const lesson = legacyLesson('clt')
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

  // 例题（分步讲解）：总步数 ≥3，每块 ≤2 步，每步说明为什么、带一个动作。
  const stepsBlocks = lesson.ui.blocks.filter((block) => block.type === 'steps')
  const stepsItems = stepsBlocks.flatMap((block) => block.items || [])
  assert.ok(stepsItems.length >= 3, `总步数只有 ${stepsItems.length}`)
  assert.ok(stepsBlocks.every((block) => (block.items || []).length <= 2), 'steps 每块应 ≤2 步')
  assert.ok(stepsItems.every((item) => /为什么/.test(item.md)), '每步要说明为什么')
  assert.ok(stepsItems.every((item) => item.action && item.action.length >= 4), '每步要带 action（一个有手就能做的动作）')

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

test('buildLesson 无模型时如实降级，不塞内置课', async () => {
  const lesson = await buildLesson({ concept: '中心极限定理' })
  assert.equal(lesson.meta.source, 'degraded')
  assert.equal(lesson.meta.reason, 'no_model')
  assert.equal(lesson.meta.retryable, true)
  assert.equal(validateLesson(lesson).ok, false, '一节没生成的课不该被判定为可用')
  assert.ok(!lesson.ui.blocks.some((block) => ['sim', 'game', 'plot', 'diagram'].includes(block.type)), '不许凭空造实验、游戏、图')
  assert.match(lesson.text, /不会用预先写好的模板冒充/)
})

test('handleLessonRequest 无模型时返回降级说明而不是完整课程', async () => {
  const lesson = await handleLessonRequest({
    body: { question: '讲一下中心极限定理' },
    useModel: false,
  })
  assert.equal(lesson.meta.request.concept, '中心极限定理')
  assert.equal(lesson.meta.source, 'degraded')
  assert.equal(validateLesson(lesson).ok, false)
  assert.ok(!lesson.ui.blocks.some((block) => block.type === 'sim'))
})

test('宽泛学科名不压过问题里的具体概念', async () => {
  const lesson = await handleLessonRequest({
    body: { concept: '数学', question: '讲一下中心极限定理' },
    useModel: false,
  })
  assert.equal(lesson.meta.request.concept, '中心极限定理')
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

test('normalizeLesson 只整理结构，不再凭空补内置块', () => {
  const repaired = normalizeLesson({
    text: '太短',
    ui: { protocol: UI_PROTOCOL, blocks: [{ type: 'prose', md: '这是一段很短的讲解。' }] },
  }, { concept: '导数' })

  const report = validateLesson(repaired)
  assert.deepEqual(typesOf(repaired), ['prose'], '不许被塞进 svg/sim/steps/quiz/diagram/game')
  assert.equal(report.ok, false, '只有一段短正文不该算一节课')
  assert.ok(report.advisory.includes('quiz') && report.advisory.includes('example'), '缺什么要说出来')
  assert.ok(!repaired.meta.repaired.some((key) => ['quiz', 'sim', 'game', 'steps', 'diagram', 'svg'].includes(key)),
    '只允许补元信息，不许把内容块当成修补项')
})

test('normalizeLesson 对完整课程是幂等的，不重复加块', () => {
  const fallback = legacyLesson('clt')
  const again = normalizeLesson(fallback, { concept: '中心极限定理' })
  assert.equal(validateLesson(again).ok, true)
  assert.equal(again.ui.blocks.length, fallback.ui.blocks.length)
  assert.deepEqual(again.meta.repaired, [])
  assert.deepEqual(blockOf(again, 'quiz').answers, blockOf(fallback, 'quiz').answers)
})

test('缺导图时不再凭空造导图，只列为建议', () => {
  const repaired = normalizeLesson({
    text: '',
    ui: {
      protocol: UI_PROTOCOL,
      blocks: [{ type: 'prose', variant: 'formal', md: LONG_PROSE }, stepsBlock(3), plotBlock],
    },
  }, { concept: '中心极限定理', outline: OUTLINE })
  assert.equal(blockOf(repaired, 'diagram'), undefined, '模型没给导图就不该出现一张机器造的导图')
  assert.ok(validateLesson(repaired).advisory.includes('mindmap'), '缺导图要说出来，由模型或老师决定补不补')
})

test('非 CLT 概念也能得到完整 fallback', () => {
  const lesson = legacyLesson('quantum')
  assert.equal(validateLesson(lesson).ok, true)
  assert.ok(typesOf(lesson).includes('sim'))
  assert.ok(lesson.text.length >= 800)
})

// ------------------------------------------------------------------
// 模型两段式
// ------------------------------------------------------------------

test('模型路径：缺口只让模型补一次，补不上也不塞内置块', async () => {
  const { calls, callModel } = fakeModel({
    sections: [
      [{ type: 'prose', variant: 'formal', md: LONG_PROSE }],
      [stepsBlock(3)],
      [plotBlock],
    ],
    repair: [],
  })
  const lesson = await buildLesson({
    concept: '中心极限定理',
    question: '讲一下中心极限定理',
    callModel,
    useModel: true,
    profile: { name: '测试模型', model: 'fake-1' },
  })

  const __report = validateLesson(lesson)
  assert.equal(lesson.meta.stages.outline, true)
  assert.equal(lesson.meta.stages.repair, false, '已经能用就不该再追着清单让模型补块')
  assert.ok(__report.advisory.includes('quiz'), '模型没补上就只记为建议')
  const types = typesOf(lesson)
  // 关键新契约：模型没给的实验/游戏/导图，绝不再由代码凭空塞进来。
  assert.ok(!types.includes('sim') && !types.includes('game') && !types.includes('diagram'),
    `出现了内置块：${types.filter((type) => ['sim', 'game', 'diagram'].includes(type)).join(',')}`)
  assert.equal(lesson.meta.model.name, '测试模型')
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
  assert.ok(calls.some((call) => call.includes('请重写一份完整课程')))
})

test('模型连续失败时明确报错，不再冒充完整课程', async () => {
  let attempts = 0
  const callModel = async () => {
    attempts += 1
    throw new Error('upstream down')
  }
  await assert.rejects(
    () => buildLesson({ concept: '中心极限定理', callModel }),
    (error) => error.code === 'LESSON_MODEL_FAILED' && /upstream down/.test(error.message),
  )
  assert.equal(attempts, 2) // 大纲阶段超时/失败后重试一次
})

test('模型给的实验保留，不再被内置 clt 覆盖', () => {
  // 直接测结构整理这一层：以前中心极限概念会把 sim 换成内置 clt，现在还给模型的。
  const lesson = normalizeLesson({
    text: '',
    ui: {
      protocol: UI_PROTOCOL,
      blocks: [
        { type: 'prose', variant: 'formal', md: LONG_PROSE },
        stepsBlock(3),
        plotBlock,
        {
          type: 'sim',
          engine: 'bayes',
          title: '先验怎么被证据拉动',
          caption: '拖动先验概率，看后验怎么变',
          controls: [{ id: 'prior', label: '基础率', min: 0.1, max: 90, step: 0.1, value: 1 }],
          predict: { prompt: '先预测：灵敏度拉高后后验会怎么变？', options: ['几乎不变', '明显升高', '反而下降'] },
        },
      ],
    },
  }, { concept: '中心极限定理' })
  const sims = lesson.ui.blocks.filter((block) => block.type === 'sim')
  assert.equal(sims.length, 1)
  assert.equal(sims[0].engine, 'bayes', '不许替换成内置 clt')
  assert.equal(lesson.meta.experiment.suggested, false, '模型已给实验，就只作建议不覆盖')
})

test('分节全失败时如实降级，不拼一节假课', async () => {
  const callModel = async ({ messages }) => {
    const content = messages[messages.length - 1].content
    if (content.includes('第一步：先做课程设计')) return JSON.stringify(OUTLINE)
    return '这不是 JSON'
  }
  const lesson = await buildLesson({ concept: '中心极限定理', callModel })
  assert.equal(lesson.meta.source, 'degraded')
  assert.equal(lesson.meta.reason, 'outline_recovery_quality_gate')
  assert.equal(lesson.meta.stages.sections, 0)
  assert.equal(validateLesson(lesson).ok, false, '分节全失败不该被当成一节可用的课')
  assert.ok(!lesson.ui.blocks.some((block) => ['sim', 'game', 'diagram'].includes(block.type)),
    '失败时也不塞内置实验、游戏或导图')
  assert.match(lesson.text, /不会用预先写好的模板冒充/)
})
test('导图节点带确定性 id，前端 DiagramBlock 才不会丢弃', async () => {
  const lesson = legacyLesson('clt')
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
  const lesson = legacyLesson('any')
  const svg = blockOf(lesson, 'svg')
  assert.ok(Array.isArray(svg.elements) && svg.elements.length >= 4)
  assert.ok(svg.elements.every((el) => {
    const box = el.attrs || el
    return el.el && (box.x !== undefined || box.cx !== undefined || box.x1 !== undefined)
  }))
})

test('所有课程块具备 UiDocument 渲染所需字段', () => {
  const lesson = legacyLesson('clt')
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
    if (block.type === 'game') {
      if (block.game === 'plinko') {
        assert.ok(Number.isInteger(block.n) && block.n >= 2, 'plinko.n 必须是整数层数')
        assert.ok(Number.isInteger(block.ballCount) && block.ballCount >= 1, 'plinko.ballCount 必须是整数')
        assert.ok(['uniform', 'skewed'].includes(block.distribution), `plinko.distribution=${block.distribution}`)
        assert.ok(block.title)
      } else if (block.game === 'dice_heavy') {
        assert.ok(Number.isInteger(block.dice) && block.dice >= 1, 'dice_heavy.dice')
        assert.ok(Number.isInteger(block.throws) && block.throws >= 1, 'dice_heavy.throws')
      } else if (block.game === 'market_shop' || block.game === 'mayor') {
        assert.ok(['shop', 'mayor'].includes(block.mode), `market mode=${block.mode}`)
        assert.ok(Number.isInteger(block.targetProfit) && Number.isInteger(block.rounds))
      } else if (block.game === 'plinko_challenge') {
        assert.ok(Number.isInteger(block.ballCount) && block.ballCount >= 5)
        assert.ok(Number.isInteger(block.n) && block.n >= 4)
        assert.ok(Number.isInteger(block.targetScore) && block.targetScore >= 10)
      } else {
        assert.ok(Array.isArray(block.items) && block.items.length >= 3)
      }
    }
    if (block.type === 'video_suggestion') {
      assert.ok(['bilibili', 'youtube', 'baike', 'wiki'].includes(block.provider))
      assert.ok(block.title && block.reason)
      assert.ok(!block.url || block.url.startsWith('https://'))
    }
    if (block.type === 'review_note') assert.ok(Array.isArray(block.items) && block.items.length >= 1)
    if (block.type === 'mistake_set') assert.ok(Array.isArray(block.items) && block.items.every((item) => item.wrong && item.right && item.why))
    if (block.type === 'flashcards') assert.ok(Array.isArray(block.items) && block.items.every((item) => item.q && item.a))
    if (block.type === 'one_page') assert.ok(String(block.md || '').length > 20)
  }
  for (const needed of ['prose', 'svg', 'sim', 'steps', 'quiz', 'diagram', 'game', 'video_suggestion', 'review_note', 'mistake_set', 'flashcards', 'one_page']) {
    assert.ok(types.has(needed), `缺块：${needed}`)
  }
})

// ------------------------------------------------------------------
// v10.2 新节奏：plinko / video_suggestion / 分步动作 / 结尾四件套 / 学习档案
// ------------------------------------------------------------------

test('CLT fallback 含 plinko 弹球板块，结构与纯函数模拟都符合要求', () => {
  const lesson = legacyLesson('clt')
  const plinko = lesson.ui.blocks.find((block) => block.type === 'game' && block.game === 'plinko')
  assert.ok(plinko, '必须有 plinko 游戏块')
  assert.equal(plinko.type, 'game')
  assert.equal(plinko.game, 'plinko')
  assert.ok(Number.isInteger(plinko.n) && plinko.n >= 2 && plinko.n <= 16, `plinko.n=${plinko.n}`)
  assert.ok(Number.isInteger(plinko.ballCount) && plinko.ballCount >= 1, `plinko.ballCount=${plinko.ballCount}`)
  assert.ok(['uniform', 'skewed'].includes(plinko.distribution), `distribution=${plinko.distribution}`)
  assert.ok(plinko.title && plinko.prompt)
  assert.equal(blockOf(lesson, 'sim').engine, 'clt')

  // 纯函数模拟（确定性种子）：叠加后中间槽位明显占优 → 钟形。
  const random = mulberry32(1234)
  const trial = plinkoTrial({ ballCount: 4000, n: 10, distribution: 'uniform', random })
  assert.equal(trial.slots.length, 11)
  assert.equal(trial.slots.reduce((sum, count) => sum + count, 0), trial.total)
  const peak = Math.max(...trial.slots)
  assert.ok(peak / trial.total > 0.2, `中心槽位占比 ${(peak / trial.total).toFixed(3)} 太低`)
  assert.ok(trial.slots[0] < peak && trial.slots[trial.slots.length - 1] < peak, '两端应低于中心')
})

test('video_suggestion 块断言：provider/title/reason/url 齐全', () => {
  const lesson = legacyLesson('clt')
  const video = blockOf(lesson, 'video_suggestion')
  assert.ok(video, '必须有 video_suggestion 块')
  assert.ok(['bilibili', 'youtube', 'baike', 'wiki'].includes(video.provider), `provider=${video.provider}`)
  assert.ok(video.title && video.title.length >= 4)
  assert.match(video.reason, /你也可以看这个/)
  assert.ok(/^https:\/\//.test(video.url), `url=${video.url}`)
  // 新契约：模型路径没给视频建议时，不再由代码补一个；缺它只算建议，不算缺陷。
  const repaired = normalizeLesson({
    text: '',
    ui: { protocol: UI_PROTOCOL, blocks: [{ type: 'prose', md: '一段很短的话。' }] },
  }, { concept: '贝叶斯定理' })
  assert.equal(validateLesson(repaired).ok, false)
  assert.ok(!typesOf(repaired).includes('video_suggestion'), '不许凭空造一条视频建议')
  assert.ok(validateLesson(repaired).advisory.includes('video_suggestion'))
})

test('分步讲解：每块 ≤2 步、每步带动作、总步数 ≥3（CLT 内置课程）', () => {
  const lesson = legacyLesson('clt')
  const stepsBlocks = lesson.ui.blocks.filter((block) => block.type === 'steps')
  assert.ok(stepsBlocks.length >= 2, '分步讲解应拆成多个小 steps 块')
  for (const block of stepsBlocks) {
    assert.ok(block.items.length <= 2, `steps 块「${block.title}」含 ${block.items.length} 步`)
    for (const item of block.items) {
      assert.ok(typeof item.action === 'string' && item.action.length >= 4, `步骤「${item.title}」缺 action`)
      assert.ok(String(item.md || '').length >= 10, `步骤「${item.title}」正文太短`)
    }
  }
  const total = stepsBlocks.reduce((sum, block) => sum + block.items.length, 0)
  assert.ok(total >= 3, `总步数 ${total}`)
  assert.ok(lesson.text.includes('分步讲解'))
})

test('结尾小结/卡：复习笔记 + 错题集 + 闪卡 + 一页小结 + 视频建议齐全', () => {
  const lesson = legacyLesson('clt')
  const typeSet = new Set(typesOf(lesson))
  for (const type of ['review_note', 'mistake_set', 'flashcards', 'one_page', 'video_suggestion']) {
    assert.ok(typeSet.has(type), `缺 ${type}`)
  }
  const onePage = blockOf(lesson, 'one_page')
  assert.ok(String(onePage.md || '').length > 40, '一页小结太短')
  const cards = blockOf(lesson, 'flashcards')
  assert.ok(cards.items.length >= 4, `闪卡只有 ${cards.items.length} 张`)
  assert.ok(cards.items.every((item) => item.q && item.a))
  const notes = blockOf(lesson, 'review_note')
  assert.ok(notes.items.length >= 2)
  const mistakes = blockOf(lesson, 'mistake_set')
  assert.ok(mistakes.items.length >= 1 && mistakes.items.every((item) => item.wrong && item.right && item.why))
  // 结尾四件套应排在全篇末尾（最后一个块类别）。
  const lastTypes = new Set(lesson.ui.blocks.slice(-4).map((block) => block.type))
  assert.ok(lastTypes.has('one_page'), '一页小结应位于结尾')
})

test('learnerProfile 与 conclusion（长期项目归因）随课程返回', async () => {
  const lesson = legacyLesson('clt')
  const profile = lesson.meta.learnerProfile
  assert.ok(profile, '缺 learnerProfile')
  assert.ok(Array.isArray(profile.stickingPoints) && profile.stickingPoints.length >= 1, '缺卡点')
  assert.ok(Array.isArray(profile.representationPreference) && profile.representationPreference.length >= 1, '缺表征偏好')
  assert.ok(Array.isArray(profile.pastMistakes) && profile.pastMistakes.length >= 1, '缺往期易错项')
  assert.equal(profile.who.includes('怕数字'), false)
  assert.match(profile.who, /未知|先诊断/)
  assert.match(lesson.meta.conclusion, /如果你老是在/)
  assert.match(lesson.meta.conclusion, /项目/)
  // 模型路径返回也要带。
  const { callModel } = fakeModel({ sections: [[{ type: 'prose', md: '很短的介绍。' }], [stepsBlock(2)], [plotBlock]] })
  const viaModel = await buildLesson({ concept: '中心极限定理', question: '讲一下', callModel })
  assert.ok(viaModel.meta.learnerProfile, '模型路径缺 learnerProfile')
  assert.ok(viaModel.meta.conclusion, '模型路径缺 conclusion')
})

test('贝叶斯定理 fallback：分步 + 小狗题 + plinko + 结尾 + 档案一应俱全', () => {
  const lesson = legacyLesson('bayes')
  const report = validateLesson(lesson)
  assert.equal(report.ok, true)
  const types = typesOf(lesson)
  for (const type of ['prose', 'svg', 'steps', 'quiz', 'game', 'diagram', 'video_suggestion', 'review_note', 'mistake_set', 'flashcards', 'one_page']) {
    assert.ok(types.includes(type), `缺块 ${type}`)
  }
  // 概率类概念优先 plinko 弹球板。
  const game = lesson.ui.blocks.find((block) => block.type === 'game')
  assert.equal(game.game, 'plinko', `game=${game.game}`)
  // 小狗题：quiz 标题要表达“先答题后反馈”。
  const quiz = lesson.ui.blocks.find((block) => block.type === 'quiz')
  assert.match(quiz.title, /小狗题/)
  assert.ok(lesson.meta.learnerProfile && lesson.meta.conclusion)
})

test('dice_heavy 模拟：n 越大，样本均值标准差越小，且均值≈3.5', () => {
  const random = mulberry32(42)
  const single = diceMeanTrial({ dice: 1, throws: 6000, random })
  const heavy = diceMeanTrial({ dice: 8, throws: 6000, random })
  assert.ok(Math.abs(single.mean - 3.5) < 0.2, `单枚均值 ${single.mean}`)
  assert.ok(Math.abs(heavy.mean - 3.5) < 0.1, `8 枚均值 ${heavy.mean}`)
  assert.ok(heavy.sd < single.sd, `σ 应随 n 变小（${single.sd} vs ${heavy.sd}）`)
  assert.equal(heavy.counts.reduce((sum, count) => sum + count, 0), 6000)
})

// ------------------------------------------------------------------
// v12：实验选择 / HTML 游戏 / 严格作业 / 分段上限 / 实验库
// ------------------------------------------------------------------

test('v12 实验按问题选择容器：clt/regression/bayes/projectile/model/现生成 各就各位', () => {
  const clt = pickLessonExperiment('中心极限定理', '样本均值为什么近似正态')
  const reg = pickLessonExperiment('线性回归', '残差图怎么看')
  const bayes = pickLessonExperiment('贝叶斯定理', '阳性的后验怎么算')
  const proj = pickLessonExperiment('抛体运动', '45 度为什么最远')
  const econ = pickLessonExperiment('供需与定价', '价格和利润怎么定')
  const custom = pickLessonExperiment('量子纠缠', '什么是量子纠缠')

  assert.equal(clt.engine, 'clt')
  assert.equal(clt.labId, 'clt')
  assert.equal(reg.engine, 'regression')
  assert.equal(reg.labId, 'regression')
  assert.equal(bayes.engine, 'bayes')
  assert.equal(bayes.labId, 'bayes')
  assert.equal(proj.engine, 'projectile')
  assert.equal(proj.labId, 'projectile')
  assert.equal(econ.engine, 'model')
  assert.equal(econ.labId, 'economics-supply-demand')
  assert.equal(custom.engine, 'model')
  // S10 契约变更（原因写在这里，不是随手改断言）：这一格选的是**容器**，不是本机预先写好的实验内容。
  // 旧断言要求 picked.sim 里带现成的 controls/predict/task——那正是"每节课的实验长得一模一样"的来源，
  // 也是用户要拆掉的内置内容。现在 sim 恒为 null、needs='model'，内容由模型按本题现写
  // （sim 的 model 引擎或 code 整页应用）；对不上任何模型的问题落到现生成槽位。
  assert.equal(custom.labId, 'generate-on-demand')
  assert.equal(new Set([clt.engine, reg.engine, bayes.engine, proj.engine, econ.engine, custom.engine]).size >= 5, true)
  for (const picked of [clt, reg, bayes, proj, econ, custom]) {
    assert.ok(picked.reason && picked.reason.length >= 8, `${picked.labId} 缺选择理由`)
    assert.equal(picked.container, true, '只给容器，不给内容')
    assert.equal(picked.needs, 'model', '缺口要标明等模型填')
    assert.equal(picked.sim, null, '本机不代做实验内容')
    assert.equal(picked.slot.type, 'sim')
    assert.deepEqual(picked.slot.accept, ['sim', 'code'])
    assert.equal(picked.slot.legacyEngine, picked.engine, '老调用方仍能读到旧容器名')
    assert.equal(picked.slot.legacyLabId, picked.labId)
  }
})

test('v12 课程实验随概念变化，并且带实验库入口卡', () => {
  const clt = legacyLesson('clt')
  const bayes = legacyLesson('bayes')
  const econ = legacyLesson('econ')
  assert.equal(blockOf(clt, 'sim').engine, 'clt')
  assert.equal(blockOf(bayes, 'sim').engine, 'bayes')
  assert.equal(blockOf(econ, 'sim').engine, 'model')
  assert.notDeepEqual(clt.meta.experiment.labId, bayes.meta.experiment.labId)
  for (const lesson of [clt, bayes, econ]) {
    const library = lesson.ui.blocks.find((block) => block.type === 'lab_library')
    assert.ok(library, '缺 lab_library 实验库入口卡')
    assert.ok(library.labs.includes('clt'))
    assert.ok(library.labs.includes('market_shop'))
    assert.ok(library.labs.includes('plinko_challenge'))
    assert.ok(library.prompt)
  }
})

test('v12 至少两个真实 HTML 沙箱游戏，含目标/分数/反馈与概念', () => {
  const games = listGames()
  assert.ok(games.length >= 2)
  const market = getGameHtml('market_shop')
  const mayor = getGameHtml('mayor', { mode: 'mayor' })
  const plinko = getGameHtml('plinko_challenge')
  assert.match(market, /开一家小店/)
  assert.match(market, /目标：14 天把现金从 100 做到 260/)
  assert.match(market, /mk-score|s-cash/)
  assert.match(market, /利润/)
  assert.match(mayor, /当一年市长/)
  assert.match(mayor, /预算/)
  assert.match(plinko, /弹球板挑战/)
  assert.match(plinko, /目标槽/)
  assert.match(plinko, /pk-score/)
  assert.match(plinko, /二项分布/)
  for (const html of [market, mayor, plinko]) {
    assert.ok(html.includes('<canvas') || html.includes('需求曲线'), 'HTML 游戏应有真实交互画布/图表')
    assert.equal(/<script[^>]+src=/i.test(html), false, '沙箱游戏不得加载外部脚本')
    assert.equal(/https?:\/\//i.test(html), false, '沙箱游戏不得发网络请求/外链')
  }
  // 经济课用经营游戏；统计课用弹球挑战。
  const econ = legacyLesson('econ')
  const clt = legacyLesson('clt')
  assert.ok(econ.ui.blocks.some((block) => block.type === 'game' && block.game === 'market_shop'))
  assert.ok(clt.ui.blocks.some((block) => block.type === 'game' && block.game === 'plinko_challenge'))
})

test('v12 严厉老师：3 练习 + 2 作业 + 2 背诵，按课表排期并给出可导入 planItems', () => {
  const now = new Date('2026-11-29T09:00:00')
  const plan = {
    courses: [
      { name: '高等数学', weekday: 6, start: '19:00', end: '20:30' },
      { name: '大学物理', weekday: 7, start: '20:00', end: '21:30' },
    ],
    assignments: [{ title: '统计习题册 3.1', course: '统计学', due: '2026-12-01', status: 'todo' }],
  }
  const schedule = buildHomeworkSchedule({ concept: '中心极限定理', plan, now })
  const kinds = schedule.block.items.reduce((acc, item) => {
    acc[item.kind] = (acc[item.kind] || 0) + 1
    return acc
  }, {})
  assert.equal(kinds.practice, 3)
  assert.equal(kinds.homework, 2)
  assert.equal(kinds.recitation, 2)
  assert.equal(schedule.block.strict, true)
  assert.match(schedule.block.note, /强制作业/)
  assert.match(schedule.block.note, /课表/)
  assert.ok(schedule.block.items.every((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.due)))
  assert.ok(schedule.block.items.every((item) => /^\d{2}:\d{2}$/.test(item.start)))
  // 避开周六 19:00–20:30 的高数课。
  const sundayEvening = schedule.block.items.filter((item) => item.due === '2026-11-29' && item.start >= '20:00' && item.start < '21:30')
  assert.equal(sundayEvening.length, 0, '不应把任务排进已有课堂')
  assert.equal(schedule.planItems.length, 7)
  assert.ok(schedule.planItems.some((item) => item.kind === 'assignment'))
  assert.ok(schedule.planItems.filter((item) => item.kind === 'todo').every((item) => item.text && item.due))
  assert.equal(validateLesson({ ui: { protocol: UI_PROTOCOL, blocks: [schedule.block] } }).checklist.homework, true)

  // 新契约：作业安排仍然是一个可用能力（上面已验），但 normalizeLesson 不再凭空生成作业卡。
  const bare = normalizeLesson({
    text: '',
    ui: { protocol: UI_PROTOCOL, blocks: [{ type: 'prose', md: '一段很短的话。' }] },
  }, { concept: '供需与定价', plan, now })
  assert.equal(bare.meta.homework, undefined, '不该自动生成作业档案')
  assert.ok(!bare.ui.blocks.some((block) => block.type === 'plan_tasks'), '7 项内置作业卡不该凭空出现')
})

test('v12 渲染上限与分段：块数、单块正文、分段摘要都有硬约束', () => {
  const huge = '这是一段很长的讲解，用来测试前端不会被一个大块卡住。'.repeat(180)
  const many = Array.from({ length: 40 }, (_, index) => ({
    type: 'prose',
    variant: index % 2 ? 'intuition' : 'example',
    title: `段落 ${index + 1}`,
    md: `${huge}\n\n第 ${index + 1} 段。`,
  }))
  const lesson = normalizeLesson({
    text: '',
    ui: { protocol: UI_PROTOCOL, blocks: many },
    meta: { concept: '极限', title: '极限' },
  }, { concept: '极限', now: new Date('2026-11-29T09:00:00') })
  assert.ok(lesson.ui.blocks.length <= LESSON_LIMITS.maxBlocks, `块数 ${lesson.ui.blocks.length} 超上限`)
  for (const block of lesson.ui.blocks) {
    if (block.type === 'prose') {
      assert.ok(String(block.md || '').length <= LESSON_LIMITS.blockMd, `单块 ${block.title} 太长`)
    }
    if (block.type === 'steps') assert.ok((block.items || []).length <= 2)
  }
  assert.ok(lesson.text.length <= LESSON_LIMITS.textChars)
  assert.ok(Array.isArray(lesson.meta.segments) && lesson.meta.segments.length >= 2)
  assert.equal(lesson.meta.segments.reduce((sum, segment) => sum + segment.blocks, 0), lesson.ui.blocks.length)
  assert.equal(lesson.ui.meta.lesson.segmentSize, LESSON_LIMITS.blocksPerSegment)
  // 新契约：正文再多，没有主动回忆环节就不算一节可用的课，也不再靠内置块补成「完整」。
  assert.equal(validateLesson(lesson).ok, false)
})

test('v12 视频建议只给真实可核对的 host，不接受编造链接', () => {
  const lesson = legacyLesson('clt')
  const video = blockOf(lesson, 'video_suggestion')
  const host = new URL(video.url).hostname
  assert.ok(['search.bilibili.com', 'www.bilibili.com', 'zh.wikipedia.org', 'baike.baidu.com', 'www.youtube.com'].includes(host), host)
  assert.equal(video.id, '')
  // 模型给了不合法 host → 退回真实搜索/百科页，而不是照单全收。
  const repaired = normalizeLesson({
    text: '',
    ui: {
      protocol: UI_PROTOCOL,
      blocks: [{ type: 'prose', md: '一段很短的讲解，用来触发补全。' }],
    },
    meta: { concept: '中心极限定理' },
  }, {
    concept: '中心极限定理',
    outline: { videoSuggestion: { provider: 'youtube', title: '编造的视频', url: 'https://example.com/fake' } },
    now: new Date('2026-11-29T09:00:00'),
  })
  const invented = repaired.ui.blocks.find((block) => block.type === 'video_suggestion')
  // 新契约：模型给的假链接会被丢掉，但代码不再凭空补一条「建议看这个」。
  assert.ok(!invented || new URL(invented.url).hostname !== 'example.com', '编造链接不许留下')
  assert.ok(!invented, '没有真实链接时不再由代码造一条视频建议')
})

test('unverifiable video blocks degrade to a search page instead of a dead player', async () => {
  const ui = { protocol: 'coisle.ui/v1', meta: {}, blocks: [{ type: 'video', provider: 'bilibili', title: '模型编的标题', id: 'BV1fakeFAKE1', url: 'https://www.bilibili.com/video/BV1fakeFAKE1', checkpoints: [] }] }
  const downgraded = await verifyLessonMedia(ui, { concept: '极限', verify: async () => { throw new Error('BILIBILI_EMPTY') } })
  assert.equal(downgraded.downgraded, 1)
  assert.equal(ui.blocks[0].type, 'video_suggestion')
  assert.match(ui.blocks[0].url, /search\.bilibili\.com/)
  assert.equal(ui.blocks[0].verified, false)

  const ok = { protocol: 'coisle.ui/v1', meta: {}, blocks: [{ type: 'video', provider: 'bilibili', title: '模型编的标题', id: 'BV1yaxKedn2U', url: 'https://www.bilibili.com/video/BV1yaxKedn2U', checkpoints: [] }] }
  const verified = await verifyLessonMedia(ok, { concept: '极限', verify: async () => ({ title: '数学分析 01 极限的定义', author: '某老师' }) })
  assert.equal(verified.verified, 1)
  assert.equal(ok.blocks[0].title, '数学分析 01 极限的定义')
  assert.equal(ok.blocks[0].author, '某老师')
  assert.equal(ok.blocks[0].verified, true)

  const skipped = await verifyLessonMedia(ok, { concept: '极限', verify: null })
  assert.deepEqual(skipped, { verified: 0, downgraded: 0 })
})

// --------------------------------------------------------------------------
// 讲题分级与短讲（batch 2）
// --------------------------------------------------------------------------

test('narrow questions go brief, explicit course requests stay full', () => {
  assert.equal(lessonDepth({ question: '什么是极限' }), 'brief')
  assert.equal(lessonDepth({ question: '导数和微分什么区别？' }), 'brief')
  assert.equal(lessonDepth({ question: '讲一下中心极限定理' }), 'full')
  assert.equal(lessonDepth({ question: '我不懂，帮我从头讲贝叶斯' }), 'full')
  assert.equal(lessonDepth({ question: '随便聊点什么长的内容超过三十二个字符的问句呢呢呢' }), 'full')
  assert.equal(lessonDepth({ question: '什么是极限', depth: 'full' }), 'full')
  assert.equal(lessonDepth({ question: '讲一下中心极限定理', plan: { courses: [{ id: 'c1' }] } }), 'full')
})

test('brief lesson returns one screen with a check question', async () => {
  const lesson = await buildBriefLesson({
    concept: '极限',
    question: '什么是极限',
    learnerBrief: '概念 1 个；弱项 1 个；近期错误 2 次。\n- 极限：掌握度 30%，作答 4 次',
    callModel: async () => JSON.stringify({
      oneLine: '极限就是“越靠越近时，答案稳定在哪”。',
      intuition: '把 0.9, 0.99, 0.999 写成一列，它们一直在往 1 靠。',
      example: '算 (1+1/n)^n 前，先看 1/n：n=10 是 0.1，n=1000 是 0.001。',
      pitfall: '把“等于 1”和“无限接近 1”混为一谈。',
      nextAction: '拿笔算 1/n 到 n=100，写下你看到的趋势。',
      check: { question: '0.999… 无限下去是什么？', options: [{ text: '就是 1', correct: true, feedback: '极限值就是它稳定到的数。' }, { text: '比 1 小一点点', correct: false, feedback: '没有“一点点”这个位置。' }] },
    }),
    useModel: true,
  })
  assert.equal(lesson.meta.depth, 'brief')
  assert.equal(lesson.meta.source, 'model')
  const types = lesson.ui.blocks.map((block) => block.type)
  assert.ok(types.includes('prose') && types.includes('quiz') && types.includes('steps'))
  assert.ok(lesson.text.includes('越靠越近'))
  assert.equal(lesson.ui.blocks.filter((block) => block.type === 'prose').length, 3)
})

test('brief lesson degrades to a diagnostic question without a model', async () => {
  const lesson = await buildBriefLesson({ concept: '极限', question: '什么是极限', useModel: false })
  assert.equal(lesson.meta.depth, 'brief')
  assert.equal(lesson.meta.source, 'fallback')
  assert.equal(lesson.ui.blocks[0].type, 'quiz')
})

test('handleLessonRequest routes a narrow question to the brief path', async () => {
  let sawBriefPrompt = false
  const lesson = await handleLessonRequest({
    body: { question: '什么是极限' },
    profile: { name: 'p', model: 'm' },
    callModel: async (payload) => {
      sawBriefPrompt = /一句话结论/.test(payload.messages[0].content)
      return JSON.stringify({ oneLine: '逼近的稳定值。', intuition: '0.9, 0.99, 0.999 一直往 1 靠。', check: { question: '极限是什么？', options: [{ text: '稳定到的数', correct: true, feedback: '对' }, { text: '最大的数', correct: false, feedback: '不对' }] } })
    },
  })
  assert.equal(sawBriefPrompt, true)
  assert.equal(lesson.meta.request.depth, 'brief')
  assert.ok(lesson.ui.blocks.length >= 2)
})
