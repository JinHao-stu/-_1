import assert from 'node:assert/strict'
import test from 'node:test'
import {
  UI_BLOCK_TYPES,
  UI_MODEL_PROTOCOL,
  UI_PROTOCOL,
  evaluateExpression,
  normalizeUiDocument,
  videoRefFromUrl,
  parseUiDocument,
  validateBlocksForServer,
  validateExpression,
} from '../functions/ui-protocol.mjs'

const quiz = {
  type: 'quiz',
  items: [{
    question: 'p 值是什么？',
    options: [
      { text: '原假设为真的概率', correct: false, feedback: '不是' },
      { text: '数据在原假设下的反常程度', correct: true, feedback: '对' },
    ],
    kTag: 'K3',
  }],
}

test('valid document keeps blocks and strips quiz answers', () => {
  const { doc, dropped } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'prose', variant: 'intuition', md: '先看直觉' }, quiz],
  })
  assert.equal(doc.blocks.length, 2)
  const quizBlock = doc.blocks[1]
  assert.deepEqual(quizBlock.answers, [1])
  assert.equal(JSON.stringify(quizBlock).includes('"correct"'), false)
  assert.equal(dropped.length, 0)
})

test('unknown and invalid blocks degrade to prose without killing the document', () => {
  const { doc, dropped } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'script', code: 'alert(1)' }, { type: 'prose', md: '正文' }],
  })
  // 未知块不再直接丢弃：降级成 prose（保留文字摘要），其余块不受影响。
  assert.equal(doc.blocks.length, 2)
  assert.equal(doc.blocks[0].type, 'prose')
  assert.equal(doc.blocks[1].type, 'prose')
  assert.equal(doc.blocks[1].md, '正文')
  assert.equal(dropped[0].reason, 'unknown_type')
})

test('block count is capped', () => {
  const blocks = Array.from({ length: 10 }, (_, i) => ({ type: 'prose', md: `段落${i}` }))
  const { doc, dropped } = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks })
  assert.equal(doc.blocks.length, 6)
  assert.ok(dropped.some((item) => item.reason === 'over_limit'))
})

test('figure only accepts whitelisted shapes', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'figure', shapes: [{ type: 'script', x: 1 }, { type: 'circle', cx: 10, cy: 10, r: 5 }] }],
  })
  assert.equal(doc.blocks[0].shapes.length, 1)
  assert.equal(doc.blocks[0].shapes[0].type, 'circle')
})

test('video keeps only whitelisted hosts in the url but stays playable', () => {
  // 非白名单链接不能留在块里（前端会拿它做「打开原页」），但视频本身按 id 还能播，
  // 所以剥掉 url 而不是整块丢弃。
  const bad = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks: [{ type: 'video', provider: 'youtube', id: 'x', url: 'https://evil.example/watch?v=x' }] })
  assert.equal(bad.doc.blocks[0].url, '')
  assert.equal(bad.dropped.length, 0)
  const good = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks: [{ type: 'video', provider: 'youtube', id: 'abc', url: 'https://www.youtube.com/watch?v=abc', checkpoints: [{ t: 10, ask: '这里为什么？' }] }] })
  assert.equal(good.doc.blocks[0].type, 'video')
  assert.equal(good.doc.blocks[0].url, 'https://www.youtube.com/watch?v=abc')
  assert.equal(good.doc.blocks[0].checkpoints.length, 1)
})

test('parseUiDocument strips the fence and preserves surrounding text', () => {
  const source = `先给你一个直觉。\n\n\`\`\`coisle-ui\n${JSON.stringify({ protocol: UI_PROTOCOL, blocks: [{ type: 'prose', md: '正文' }] })}\n\`\`\`\n\n最后一句。`
  const { text, docs, dropped } = parseUiDocument(source)
  assert.equal(docs.length, 1)
  assert.equal(dropped.length, 0)
  assert.ok(text.includes('先给你一个直觉'))
  assert.ok(text.includes('最后一句'))
  assert.equal(text.includes('coisle-ui'), false)
})

test('bad JSON is dropped but text survives', () => {
  const source = '正文\n```coisle-ui\n{not json}\n```'
  const { text, docs, dropped } = parseUiDocument(source)
  assert.equal(docs.length, 0)
  assert.equal(dropped[0].reason, 'bad_json')
  assert.ok(text.includes('正文'))
})

test('server validation returns normalized doc and rejects garbage', () => {
  assert.equal(validateBlocksForServer([{ type: 'prose', md: 'x' }]).ok, true)
  assert.equal(validateBlocksForServer([]).ok, false)
})
// ------------------------------------------------------------------
// v7 新块：svg / icon / diagram / plot / image / game / sim model
// ------------------------------------------------------------------

test('v7 block list includes the new generative blocks', () => {
  for (const type of ['svg', 'icon', 'diagram', 'plot', 'image']) {
    assert.ok(UI_BLOCK_TYPES.includes(type), `${type} should be whitelisted`)
  }
})

test('svg only keeps whitelisted elements and attributes', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{
      type: 'svg',
      viewBox: '0 0 100 100',
      title: '受控矢量图',
      elements: [
        { el: 'script', text: 'alert(1)' },
        { el: 'foreignObject', children: [{ el: 'rect', x: 0, y: 0, width: 1, height: 1 }] },
        { el: 'rect', x: 10, y: 10, width: 20, height: 20, onclick: 'alert(1)', fill: 'url(https://evil.example/x)', stroke: 'var(--accent)' },
        { el: 'path', d: 'M0 0 L10 10', fill: 'none', stroke: '#abc' },
        { el: 'path', d: 'M0 0 <script>alert(1)</script>' },
        { el: 'text', x: 5, y: 5, text: 'hello', fill: 'var(--ink-1)' },
        { el: 'rect', x: 0, y: 0, width: 5, height: 5, fill: 'var(--danger)' },
      ],
    }],
  })
  const block = doc.blocks[0]
  assert.equal(block.type, 'svg')
  assert.equal(block.title, '受控矢量图')
  const serialized = JSON.stringify(block)
  assert.equal(serialized.includes('script'), false)
  assert.equal(serialized.includes('foreignObject'), false)
  assert.equal(serialized.includes('onclick'), false)
  assert.equal(serialized.includes('evil.example'), false)
  assert.equal(serialized.includes('--danger'), false)
  assert.ok(serialized.includes('var(--accent)'))
  assert.ok(serialized.includes('hello'))
})

test('svg gradient references only resolve to ids defined in the same block', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{
      type: 'svg',
      elements: [
        { el: 'defs', children: [{ el: 'linearGradient', id: 'g1', children: [{ el: 'stop', offset: '0%', stopColor: '#fff' }, { el: 'stop', offset: '1', stopColor: 'var(--accent)' }] }] },
        { el: 'rect', x: 0, y: 0, width: 10, height: 10, fill: 'url(#g1)' },
        { el: 'rect', x: 0, y: 0, width: 10, height: 10, fill: 'url(#missing)' },
      ],
    }],
  })
  const elements = doc.blocks[0].elements
  assert.equal(elements[0].children[0].el, 'linearGradient')
  assert.equal(elements[1].attrs.fill, 'url(#g1)')
  assert.equal(elements[2].attrs.fill, undefined)
})

test('icon accepts the path shorthand and rejects non-SVG content', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [
      { type: 'icon', label: '箭头', path: 'M12 2 L22 22' },
      { type: 'icon', elements: [{ el: 'script', text: 'x' }] },
    ],
  })
  assert.equal(doc.blocks.length, 1)
  assert.equal(doc.blocks[0].elements.length, 1)
  assert.equal(doc.blocks[0].elements[0].attrs.stroke, 'currentColor')
})

test('diagram normalizes a tree, caps depth and maps horizontal layout', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{
      type: 'diagram',
      layout: 'horizontal',
      tree: {
        title: '根',
        children: [
          { title: 'A', children: [{ title: 'A1' }] },
          { title: 'B' },
          { title: '', children: [{ title: 'bad' }] },
        ],
      },
    }],
  })
  const block = doc.blocks[0]
  assert.equal(block.layout, 'balanced')
  assert.equal(block.tree.id, 'd0')
  assert.equal(block.tree.children.length, 2)
  assert.equal(block.tree.children[0].children[0].title, 'A1')
})

test('plot keeps valid expressions, drops unsafe ones and rejects reserved param ids', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{
      type: 'plot',
      x: { min: 0, max: 5 },
      params: [{ id: 'sin', min: 0, max: 1, value: 0.5 }, { id: 'k', min: 0, max: 2, value: 1 }],
      series: [
        { label: 'sin', expr: 'sin(x)' },
        { expr: 'constructor.constructor("alert(1)")' },
        { expr: 'x)' },
        { expr: 'k*x' },
      ],
    }],
  })
  const block = doc.blocks[0]
  assert.equal(block.type, 'plot')
  assert.equal(block.series.length, 2)
  assert.equal(block.params.length, 1)
  assert.equal(block.params[0].id, 'k')
  assert.equal(block.xMin, 0)
  assert.equal(block.xMax, 5)
})

test('expression evaluator is safe and handles Math functions', () => {
  assert.equal(evaluateExpression('2*sin(pi/2)+x', { x: 1 }), 3)
  assert.ok(Math.abs(evaluateExpression('exp(-0.2*x)*cos(2*x)', { x: 1 }) - Math.exp(-0.2) * Math.cos(2)) < 1e-12)
  assert.equal(validateExpression('process.exit()'), false)
  assert.equal(validateExpression('window["alert"](1)'), false)
  assert.equal(validateExpression('a.constructor'), false)
  assert.equal(validateExpression('sin('), false)
  assert.ok(Number.isNaN(evaluateExpression('1/0')))
  assert.ok(Number.isNaN(evaluateExpression('unknownVar + 1')))
})

test('image accepts https and sanitized inline SVG data URLs only', () => {
  const good = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [
      { type: 'image', src: 'https://example.com/a.png', alt: '示意图' },
      {
        type: 'image',
        src: `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>')}`,
        alt: '内联图',
      },
    ],
  })
  assert.equal(good.doc.blocks.length, 2)
  assert.ok(good.doc.blocks[1].src.startsWith('data:image/svg+xml'))

  const bad = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'image', src: 'http://example.com/a.png' }],
  })
  assert.equal(bad.doc, null)

  const malicious = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{
      type: 'image',
      src: `data:image/svg+xml;utf8,${encodeURIComponent('<svg onload="alert(1)"><script>alert(1)</script></svg>')}`,
    }],
  })
  assert.equal(malicious.doc, null)

  const pngData = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'image', src: 'data:image/png;base64,iVBORw0KGgo=' }],
  })
  assert.equal(pngData.doc, null)
})

test('game supports memory, connect and rush with validated items', () => {
  const memory = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'game', game: 'memory', items: [{ a: '线粒体', b: '供能' }, { a: '核糖体', b: '翻译' }] }],
  })
  assert.equal(memory.doc.blocks[0].items.length, 2)

  const missingPair = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'game', game: 'memory', items: [{ a: '只有左边' }] }],
  })
  assert.equal(missingPair.doc, null)

  const rush = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{
      type: 'game',
      game: 'rush',
      timeLimitSec: 15,
      questions: [
        { question: '2+2=?', options: [{ text: '3', correct: false }, { text: '4', correct: true }] },
        { question: '3*3=?', options: [{ text: '9', correct: true }, { text: '6', correct: false }] },
      ],
    }],
  })
  assert.equal(rush.doc.blocks[0].questions.length, 2)
  assert.equal(rush.doc.blocks[0].questions[0].options.filter((option) => option.correct).length, 1)

  const noAnswer = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'game', game: 'rush', questions: [{ question: 'q', options: [{ text: 'a' }, { text: 'b' }] }] }],
  })
  assert.equal(noAnswer.doc, null)

  const unknown = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'game', game: 'chess', items: ['a', 'b'] }],
  })
  assert.equal(unknown.doc, null)
})

test('sim model engine validates the declarative model expressions', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{
      type: 'sim',
      engine: 'model',
      title: '阻尼振动',
      controls: [{ id: 'k', label: '阻尼', min: 0, max: 1, step: 0.05, value: 0.2 }],
      model: {
        var: 't',
        range: { min: 0, max: 10, samples: 120 },
        series: [{ label: '位移', y: 'exp(-k*t)*cos(2*t)' }],
      },
    }],
  })
  assert.equal(doc.blocks[0].engine, 'model')
  assert.equal(doc.blocks[0].model.series.length, 1)

  const bad = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'sim', engine: 'model', model: { series: [{ y: 'alert(1)' }] } }],
  })
  assert.equal(bad.doc, null)
})

test('unknown blocks degrade to prose and fallbackText is always available', () => {
  const { doc, dropped } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'hologram', md: '降级文字' }, { type: 'prose', md: '正文仍然保留' }],
  })
  assert.equal(doc.blocks.length, 2)
  assert.equal(doc.blocks[0].type, 'prose')
  assert.equal(doc.blocks[0].md, '降级文字')
  assert.equal(doc.blocks[1].type, 'prose')
  assert.equal(dropped[0].reason, 'unknown_type')
  assert.ok(doc.meta.fallbackText.includes('正文仍然保留'))
})

test('prompt examples are valid coisle.ui/v1 documents', () => {
  const fences = [...UI_MODEL_PROTOCOL.matchAll(/```coisle-ui\s*([\s\S]*?)```/g)]
  assert.ok(fences.length >= 4, 'prompt should include a skeleton and 3 examples')
  for (const [, body] of fences) {
    const parsed = JSON.parse(body)
    const { doc } = normalizeUiDocument(parsed)
    assert.ok(doc, 'each prompt example must normalize to a document')
    assert.ok(doc.meta.fallbackText)
  }
})

test('quiz answers survive empty options and multiple quiz blocks', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [
      {
        type: 'quiz',
        items: [{
          question: 'Q1',
          options: [{ text: '' }, { text: 'B', correct: true }, { text: 'C' }],
        }],
      },
      {
        type: 'quiz',
        items: [{
          question: 'Q2',
          options: [{ text: 'X' }, { text: 'Y', correct: true }],
        }],
      },
    ],
  })
  assert.deepEqual(doc.blocks[0].answers, [0])
  assert.deepEqual(doc.blocks[1].answers, [1])
  assert.equal(doc.blocks[0].options, undefined)
  assert.equal(doc.blocks[0].items[0].options.length, 2)
})

test('quiz without a correct option records null instead of guessing', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'quiz', items: [{ question: 'Q', options: [{ text: 'A' }, { text: 'B' }] }] }],
  })
  assert.deepEqual(doc.blocks[0].answers, [null])
})

test('video blocks survive embed URLs and recover the id from the query', () => {
  assert.deepEqual(videoRefFromUrl('https://player.bilibili.com/player.html?bvid=BV1yaxKedn2U&autoplay=0'), { provider: 'bilibili', id: 'BV1yaxKedn2U' })
  assert.deepEqual(videoRefFromUrl('https://www.bilibili.com/video/BV1yaxKedn2U/?spm_id_from=333'), { provider: 'bilibili', id: 'BV1yaxKedn2U' })
  assert.deepEqual(videoRefFromUrl('https://m.bilibili.com/video/BV1yaxKedn2U'), { provider: 'bilibili', id: 'BV1yaxKedn2U' })
  assert.deepEqual(videoRefFromUrl('https://www.youtube.com/embed/dQw4w9WgXcQ'), { provider: 'youtube', id: 'dQw4w9WgXcQ' })
  assert.deepEqual(videoRefFromUrl('https://example.com/video/BV1yaxKedn2U'), {})

  // 模型只给播放器链接、没写 id 时，也必须留下一个能播的 video 块。
  const { doc, dropped } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'video', url: 'https://player.bilibili.com/player.html?bvid=BV1yaxKedn2U', title: '极限' }],
  })
  assert.equal(dropped.length, 0)
  assert.equal(doc.blocks[0].provider, 'bilibili')
  assert.equal(doc.blocks[0].id, 'BV1yaxKedn2U')
})

test('open-source sandbox games are kept and stat game ranges match the UI', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [
      { type: 'game', game: 'open_2048', prompt: '合成到 2048' },
      { type: 'game', game: 'math_defender' },
      { type: 'game', game: 'plinko', ballCount: 99999, n: 8 },
      { type: 'game', game: 'dice_heavy', throws: 20 },
    ],
  })
  assert.equal(doc.blocks[0].game, 'open_2048')
  assert.equal(doc.blocks[1].game, 'math_defender')
  // 协议层不能放行前端会静默重夹的参数区间。
  assert.equal(doc.blocks[2].ballCount, 2000)
  assert.equal(doc.blocks[3].throws, 200)
})

test('video suggestions must come from the provider they claim', () => {
  const fake = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'video_suggestion', provider: 'bilibili', title: '伪装成 B 站的链接', url: 'https://evil.example/watch' }],
  })
  assert.equal(fake.doc, null)
  const real = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'video_suggestion', provider: 'bilibili', title: '真链接', url: 'https://www.bilibili.com/video/BV1yaxKedn2U' }],
  })
  assert.equal(real.doc.blocks[0].url, 'https://www.bilibili.com/video/BV1yaxKedn2U')
})

test('unknown blocks keep their links instead of dropping the material', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'reading_list', title: '延伸材料', md: '先看这两篇', url: 'https://example.org/a', items: [{ url: 'https://example.org/b' }] }],
  })
  assert.match(doc.blocks[0].md, /https:\/\/example\.org\/a/)
  assert.match(doc.blocks[0].md, /https:\/\/example\.org\/b/)
})
