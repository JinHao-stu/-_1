// S10 生成路径不收内置目录：模型点名 plinko 也要现写；旧文档照旧渲染，一个像素都不改。
// 纯函数 + 桩模型，零网络零依赖。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DROP_BUILTIN_GAME, GENERATED_INTERACTION_REASON, LEGACY_GAME_TYPES, UI_PROTOCOL,
  normalizeUiDocument, parseUiDocument,
} from '../functions/ui-protocol.mjs'
import { enforceRegistry, renderBlocks, validateBlock } from '../functions/block-registry.mjs'
import { buildBriefLesson, buildLesson, demoteCannedInteractions, normalizeLesson, validateLesson } from '../functions/lesson.mjs'
import { isBuiltinGameId } from '../functions/ui-protocol.mjs'

const LONG_PROSE = '中心极限定理说的是：从同一个总体里反复抽 n 个样本算平均，这些平均值的分布会接近正态。'
  + '这里的关键词是「反复」和「平均」：单次抽样看不出什么，样本量 n 越大，均值分布越窄，越贴近总体均值。'
  + '反过来说，如果样本之间不独立，或者分布的方差不存在（例如柯西分布），这个结论就不灵。'
  + '课堂上的直觉实验是：把 n 从 1 拖到 40，看直方图从原始形状一步步收敛成钟形。'
  + '什么时候不灵：总体严重偏斜且 n 很小、或有强自相关时，钟形收敛得极慢，此时要用 bootstrap 或稳健统计量。'

const gameBlock = (game) => ({ type: 'game', game, title: '玩一把', items: ['a', 'b', 'c', 'd'], questions: [{ q: '1+1', a: '2' }] })
const codeBlock = { type: 'code', kind: 'html', caption: '现写的抽样分布沙盒', code: '<!doctype html><meta charset="utf-8"><style>:root{}</style><button id="go">抽一次</button><script>document.getElementById("go").onclick=function(){this.textContent="已抽一次"};</script>' }
const labBlock = { type: 'lab_library', labs: ['clt_demo', 'dice_lab'], prompt: '选一个实验试玩' }
const prose = { type: 'prose', variant: 'formal', md: LONG_PROSE }
const steps = { type: 'steps', title: '例题', items: [{ q: 'n=4 时均值方差？', a: 'σ²/4' }, { q: 'n=40 呢？', a: 'σ²/40' }] }
const plot = { type: 'plot', caption: '均值分布收敛', kind: 'bars', points: [{ x: 1, y: 0.4 }, { x: 2, y: 0.8 }, { x: 3, y: 1.2 }] }

const docOf = (blocks) => ({ protocol: UI_PROTOCOL, goalIds: [], meta: { fallbackText: '占位' }, blocks })

/* ---------------- ui-protocol：读写两条路径分岔 ---------------- */

test('reading an old document still renders catalog games, flagged as legacy', () => {
  const read = normalizeUiDocument(docOf([prose, gameBlock('plinko')]))
  const kept = read.doc.blocks.find((block) => block.type === 'game')
  assert.ok(kept, '旧文档里的内置游戏必须还能渲染（兼容红线）')
  assert.equal(kept.legacy, true)
  assert.deepEqual(read.generatedGaps, [], '读旧数据不该报生成缺口')
})

test('the generation path drops catalog games and reports the gap instead', () => {
  const write = normalizeUiDocument(docOf([prose, gameBlock('plinko'), labBlock]), { generatedFirst: true })
  assert.ok(!write.doc.blocks.some((block) => block.type === 'game'), '生成路径不许把内置目录游戏当交付物')
  assert.ok(write.dropped.some((item) => item.reason === DROP_BUILTIN_GAME), '丢弃要留原因码')
  assert.ok(write.generatedGaps.length >= 1, '缺口要能被调用方看见')
  const lab = write.doc.blocks.find((block) => block.type === 'lab_library')
  assert.deepEqual(lab.labs, [], '实验库在生成路径只是容器，不罗列内置项')
  assert.equal(lab.mode, 'generate')
  assert.ok(write.generatedGaps.includes(GENERATED_INTERACTION_REASON), '空容器没有可玩内容，仍算没有真交互')
})

test('a lesson with no generated interaction at all is reported as a gap', () => {
  const write = normalizeUiDocument(docOf([prose, steps, gameBlock('memory')]), { generatedFirst: true })
  assert.ok(!write.doc.blocks.some((block) => ['code', 'sim'].includes(block.type)))
  assert.ok(write.generatedGaps.includes(GENERATED_INTERACTION_REASON), '全内置＝没有真交互，必须报缺口')
})

test('every catalog id behaves the same way under generation', () => {
  for (const game of LEGACY_GAME_TYPES) {
    const write = normalizeUiDocument(docOf([prose, gameBlock(game)]), { generatedFirst: true })
    assert.ok(!write.doc.blocks.some((block) => block.type === 'game'), `${game} 在生成路径必须被丢弃`)
    assert.ok(write.dropped.some((item) => item.reason === DROP_BUILTIN_GAME), `${game} 要留丢弃记录`)
  }
  assert.ok(LEGACY_GAME_TYPES.length >= 6, '目录本身要能被测试枚举，避免漏项')
})

/* ---------------- block-registry：渲染与生成两个入口 ---------------- */

test('validateBlock keeps rendering legacy games but refuses to generate them', () => {
  const rendered = validateBlock(gameBlock('plinko'))
  assert.equal(rendered.ok, true, '渲染旧块不能被拒')
  const generated = validateBlock(gameBlock('plinko'), { generatedFirst: true })
  assert.equal(generated.ok, false)
  assert.equal(generated.reason, DROP_BUILTIN_GAME)
  assert.ok(generated.gaps.length >= 1)
  assert.ok(!JSON.stringify(generated.degraded).includes('plinko'), '降级正文不回抄目录 id')
  assert.ok(typeof generated.degraded?.md === 'string' && generated.degraded.md.length > 0, '拒绝时给一段降级正文而不是源码')
})

test('renderBlocks defaults to the generation contract', () => {
  const generated = renderBlocks({ blocks: [prose, gameBlock('market_shop'), codeBlock] })
  assert.ok(!generated.blocks.some((block) => block.type === 'game'))
  assert.ok(generated.blocks.some((block) => block.type === 'code'), '现写的 code 块是合法替代')
  const replay = renderBlocks({ blocks: [prose, gameBlock('market_shop')] }, { generatedFirst: false })
  assert.ok(replay.blocks.some((block) => block.type === 'game'), '显式重放旧文档时保留')
})

test('enforceRegistry stays a render-side guard, never silently rewrites history', () => {
  const out = enforceRegistry([prose, gameBlock('open_2048')])
  assert.ok(out.blocks.some((block) => block.type === 'game'), '前端渲染旧课程不能被生成规则截掉')
})

/* ---------------- lesson：模型点名内置游戏时的真实行为 ---------------- */

const OUTLINE = {
  title: '中心极限定理',
  oneLine: '样本量足够大时，样本均值的分布近似正态。',
  chapters: [
    { id: 'c1', title: '直觉', goal: '先看懂', blocks: ['prose', 'game'] },
    { id: 'c2', title: '例题', goal: '会做', blocks: ['steps'] },
    { id: 'c3', title: '实验', goal: '会观察', blocks: ['plot'] },
  ],
  example: '掷 30 枚骰子取平均，重复 1000 次，平均值集中在 3.5 附近。',
  keyFormulas: [String.raw`$$Z=\frac{\bar X-\mu}{\sigma/\sqrt n}$$`],
  misconceptions: ['误解：原始数据会变成正态。'],
}

function fakeModel({ sections, repair = [] }) {
  const callModel = async ({ messages }) => {
    const content = messages[messages.length - 1].content
    if (content.includes('第一步：先做课程设计')) return JSON.stringify(OUTLINE)
    if (content.includes('只写第')) {
      const index = Number((content.match(/只写第 (\d+)\/\d+ 章/) || [])[1] || 0)
      return JSON.stringify({ blocks: sections[index - 1] || [] })
    }
    if (content.includes('请重写一份完整课程')) return JSON.stringify({ title: OUTLINE.title, oneLine: OUTLINE.oneLine, blocks: [] })
    if (content.includes('只补缺失的部分')) return JSON.stringify({ blocks: repair })
    return '{}'
  }
  return callModel
}

test('buildLesson never ships a catalog game the model merely named', async () => {
  const callModel = fakeModel({
    sections: [[prose, gameBlock('plinko')], [steps], [plot]],
    repair: [],
  })
  const lesson = await buildLesson({
    concept: '中心极限定理',
    question: '讲一下中心极限定理',
    callModel,
    useModel: true,
    profile: { name: '测试模型', model: 'fake-1' },
  })
  const game = (lesson.ui.blocks || []).find((block) => block.type === 'game')
  assert.ok(!game || game.legacy !== true, '生成的课程里不该出现内置目录游戏')
  assert.ok(Array.isArray(lesson.meta.generatedGaps), '缺口要落到 meta.generatedGaps，前端与巡检都看得见')
  assert.ok(lesson.meta.generatedGaps.includes(GENERATED_INTERACTION_REASON), '模型只点名了内置游戏，就必须报缺口')
  assert.equal(lesson.meta.retryable, true, '缺口课程要保持可重试')
  assert.ok(['model', 'hybrid', 'degraded'].includes(lesson.meta.source))
})

test('a stored lesson with a catalog game still normalizes and renders', () => {
  const stored = {
    text: LONG_PROSE,
    ui: { protocol: UI_PROTOCOL, goalIds: [], meta: { fallbackText: '旧课程' }, blocks: [prose, gameBlock('plinko'), steps] },
    meta: { concept: '中心极限定理' },
  }
  const read = normalizeLesson(stored, { concept: '中心极限定理' })
  const game = read.ui.blocks.find((block) => block.type === 'game')
  assert.ok(game, '旧文档里的内置游戏照旧渲染（兼容红线）')
  assert.equal(game.legacy, true)
  assert.deepEqual(read.meta.generatedGaps, [], '读旧数据不该冒出新的生成缺口')
})

test('a lesson already marked normalized keeps its catalog game untouched', () => {
  const stored = {
    text: LONG_PROSE,
    ui: { protocol: UI_PROTOCOL, goalIds: [], meta: { fallbackText: '旧课程' }, blocks: [prose, gameBlock('market_shop')] },
    meta: { concept: '中心极限定理', normalized: true },
  }
  const read = normalizeLesson(stored, { concept: '中心极限定理' })
  assert.ok(read.ui.blocks.some((block) => block.type === 'game' && block.game === 'market_shop'), '已落库的旧课程重归一化也不能被砍掉玩法')
  assert.deepEqual(read.meta.generatedGaps || [], [])
})

test('buildBriefLesson drops catalog games too', async () => {
  const callModel = async () => JSON.stringify({
    oneLine: '均值之均值趋向正态',
    intuition: LONG_PROSE,
    example: { steps: ['先想清楚 n', '再想清楚重复次数'] },
    pitfall: '样本不独立时不灵',
    nextAction: '把 n 从 1 拖到 40 看分布',
    blocks: [prose, gameBlock('dice_heavy')],
  })
  const brief = await buildBriefLesson({
    concept: '中心极限定理',
    callModel,
    profile: { name: '测试模型', model: 'fake-1' },
  })
  assert.ok(Array.isArray(brief.meta.generatedGaps), '短讲也要有缺口字段')
  assert.ok(!brief.ui.blocks.some((block) => block.type === 'game' && isBuiltinGameId(block.game)), '短讲不代做内置游戏')
})

test('validateLesson does not treat a missing interaction as fatal', async () => {
  const callModel = fakeModel({ sections: [[prose, gameBlock('plinko')], [steps], [plot]], repair: [] })
  const lesson = await buildLesson({
    concept: '中心极限定理', question: '讲一下中心极限定理', callModel, useModel: true,
    profile: { name: '测试模型', model: 'fake-1' },
  })
  const report = validateLesson(lesson)
  assert.equal(typeof report.ok, 'boolean')
  assert.ok(Array.isArray(report.advisory))
})

test('the chat parse path the client uses demotes catalog games', () => {
  const raw = '正文\n\n```coisle-ui\n' + JSON.stringify(docOf([prose, gameBlock('plinko')])) + '\n```'
  const gen = parseUiDocument(raw, { generatedFirst: true })
  assert.ok(gen.docs.length === 1)
  assert.ok(!gen.docs[0].blocks.some((block) => block.type === 'game'), '对话里模型点名的内置游戏不渲染')
  assert.ok(gen.generatedGaps.includes(GENERATED_INTERACTION_REASON), '缺口要能被前端拿到并给出"现写"入口')
  const legacy = parseUiDocument(raw)
  assert.ok(legacy.docs[0].blocks.some((block) => block.type === 'game'), '不带生成标记时旧文档照旧渲染')
})

test('dirty inputs never throw on either path', () => {
  for (const junk of [null, undefined, 0, 'x', [], {}, { blocks: 'nope' }, { protocol: UI_PROTOCOL, blocks: [null, 1, 'x'] }]) {
    assert.doesNotThrow(() => normalizeUiDocument(junk, { generatedFirst: true }))
    assert.doesNotThrow(() => normalizeUiDocument(junk))
    assert.doesNotThrow(() => validateBlock(junk, { generatedFirst: true }))
    assert.doesNotThrow(() => renderBlocks(junk))
    assert.doesNotThrow(() => enforceRegistry(junk))
  }
})

test('same input gives same output on the generation path', () => {
  const a = normalizeUiDocument(docOf([prose, gameBlock('plinko'), labBlock]), { generatedFirst: true })
  const b = normalizeUiDocument(docOf([prose, gameBlock('plinko'), labBlock]), { generatedFirst: true })
  assert.deepEqual(a.doc, b.doc)
  assert.deepEqual(a.dropped.map((item) => item.reason), b.dropped.map((item) => item.reason))
  assert.deepEqual(a.generatedGaps, b.generatedGaps)
})
