/**
 * 块级重生成校验边界单测（GUI.REGEN → G2 那条边）
 * ------------------------------------------------------------
 * 零依赖、零网络：node dev/atom-diff-test.mjs 直接跑。
 * 重点锁住四类行为：
 *   1) 只改配色/字号/布局/措辞 → cosmeticOnly 且允许沿用旧查证戳；
 *   2) 引入新事实原子（多一个数字、多一条统计量宣称）→ 必须重查；
 *   3) 删掉数字不算 cosmetic（防「删不利证据」蒙混）；来源换了必须重查；
 *   4) 排版数字（CSS 颜色、整数坐标、viewBox、px 值）不得被当成事实原子。
 * 外加防御式归一化（畸形输入不抛）与确定性（同输入两次 deepEqual）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ATOM_CHANNELS,
  COSMETIC_RULES,
  MAX_ATOMS_PER_BLOCK,
  MAX_BLOCKS,
  MAX_DIFF_LIST,
  REUSE_REASONS,
  blockAtoms,
  diffAtoms,
  evidenceRefs,
  explainReuseDecision,
  mayReuseStamps,
  regenerationPlan,
  stripCosmetic,
} from '../functions/atom-diff.mjs'
import { normalizeUiDocument } from '../functions/ui-protocol.mjs'

/* 共用素材：一条已盖戳的 prose 块 */
const STAMPED = [{ text: '回收率为 82%', evidence: [{ id: 'e1', tier: 'L2', truncatedAt: null }] }]
const proseBlock = (md, extra = {}) => ({ type: 'prose', id: 'p1', md, evidence: '数据来源：校内问卷', ...extra })

/* ---------------------- 1. blockAtoms ---------------------- */

test('blockAtoms：prose/plot/figure/steps/quiz/table 都能抽出事实原子', () => {
  const keys = (b) => blockAtoms(b).map((a) => a.key)
  assert.ok(keys(proseBlock('回收率为 82%，样本 240 例。')).includes('percent:82%'))
  assert.ok(keys(proseBlock('2016 年测得 3.2 mol/L。')).includes('year:2016'))
  assert.ok(keys({ type: 'plot', id: 'g1', caption: '曲线', series: [{ points: [[1, 2.4]] }] }).includes('number:2.4'))
  assert.ok(keys({ type: 'figure', id: 'g2', caption: '柱状', series: [{ name: '回收率', value: 82 }] }).includes('number:82'))
  assert.ok(keys({ type: 'steps', id: 's1', items: [{ title: '第一步', md: '移项得 x = 5' }] }).length > 0)
  assert.ok(keys({ type: 'quiz', id: 'q1', items: [{ question: '正确率多少？', options: [{ text: '90%', feedback: '对' }] }] }).includes('percent:90%'))
  assert.ok(keys({ type: 'table', id: 't1', rows: [['样本', 37], ['均值', 4.5]] }).includes('number:37'))
})

test('blockAtoms：与 assembly 同一原子口径（key 由 factKey 生成，kind 复用其词表）', () => {
  const atoms = blockAtoms(proseBlock('本批样品的回收率为 87.5%。'))
  const percent = atoms.find((a) => a.kind === 'percent')
  assert.ok(percent, `应抽到 percent 原子，实际 ${JSON.stringify(atoms)}`)
  assert.equal(percent.key, `percent:${percent.text.toLowerCase().replace(/\s+/g, '')}`)
  assert.ok(ATOM_CHANNELS.includes(percent.channel))
  // 带比较词的句子按 assembly 的优先级归到 comparison，不另立词表。
  assert.ok(blockAtoms(proseBlock('效率达到 87.5%。')).some((a) => a.kind === 'comparison'))
})

test('blockAtoms：CSS 颜色 #1a2b3c 与坐标 x=120/viewBox/px 不当事实原子', () => {
  const code = [
    '<style>.box{background:#1a2b3c;border-radius:8px;font-size:14px;padding:12px}</style>',
    '<svg viewBox="0 0 320 200"><rect x="120" y="40" width="60" height="20"/></svg>',
    'el.setAttribute("cx", 160); box.style.width = "48px"; // 坐标 x=120',
    'for (let i = 0; i < 60; i++) requestAnimationFrame(draw)',
  ].join('\n')
  const atoms = blockAtoms({ type: 'code', id: 'c1', code, caption: '改配色与坐标' })
  assert.deepEqual(atoms, [], `排版数字不该产生原子，实际拿到 ${JSON.stringify(atoms)}`)
  assert.equal(stripCosmetic('宽度 120px，颜色 #1a2b3c，圆角 var(--radius)').includes('120'), false, '颜色与 CSS 量纲在正文里也不算事实')
  assert.equal(stripCosmetic('坐标 x=120 width="60"', { scope: 'code' }).includes('120'), false)
  assert.ok(stripCosmetic('移项得 x = 5').includes('5'), '正文里的数学结论不能被当成坐标抹掉')
})

test('blockAtoms：code 块额外抽数字常量、量纲与统计量宣称', () => {
  const atoms = blockAtoms({
    type: 'code',
    id: 'c2',
    code: 'const g = 9.8; const n = 240; el.textContent = "通过率 100%"; const v = 3.6 m/s;',
  })
  const texts = atoms.map((a) => a.text)
  assert.ok(texts.some((t) => t.includes('100%')), '100% 这类宣称必须被抓到')
  assert.ok(texts.includes('240'), '数字常量要进原子集合')
  assert.ok(texts.includes('9.8'))
  assert.ok(atoms.some((a) => a.channel === 'code'))
  const same = blockAtoms({ type: 'code', id: 'c2', code: 'const g = 9.8; el.textContent = "通过率 98%";' })
  assert.equal(diffAtoms({ type: 'code', code: 'const g = 9.8; el.textContent = "通过率 100%";' }, { type: 'code', code: same[0] ? 'const g = 9.8; el.textContent = "通过率 98%";' : '' }).cosmeticOnly, false)
})

test('blockAtoms：轴域 min/max 与 step 不算数据，points/values 才算', () => {
  const atoms = blockAtoms({
    type: 'plot',
    id: 'g3',
    caption: '拖动阻尼 k 看包络线',
    x: { min: 0, max: 10, label: 't' },
    params: [{ id: 'k', min: 0, max: 1, step: 0.05, label: '阻尼 k' }],
    series: [{ label: 'A=1', expr: 'exp(-k*x)*cos(2*x)' }],
    points: [[2, 6.5]],
  })
  const texts = atoms.map((a) => a.text)
  assert.ok(texts.includes('6.5'), '数据点是事实原子')
  for (const junk of ['10', '0.05']) assert.equal(texts.includes(junk), false, `${junk} 是画布/滑块参数，不该当事实`)
})

test('blockAtoms：畸形输入不抛且结果可用', () => {
  const junk = [null, undefined, 42, '纯文字没有数字', [], ['a'], () => 1, Symbol('s'), true, { type: null }, { type: 'prose', md: null }, { type: 'prose', items: [null, 3, {}] }]
  for (const value of junk) {
    const atoms = blockAtoms(value)
    assert.ok(Array.isArray(atoms))
    for (const atom of atoms) assert.ok(atom.key && typeof atom.text === 'string')
  }
  const huge = blockAtoms({ type: 'prose', id: 'big', md: `数值 ${'9 '.repeat(20000)} 结尾` })
  assert.ok(huge.length <= MAX_ATOMS_PER_BLOCK, '原子数量必须封顶')
})

test('blockAtoms：同一输入两次结果 deepEqual（确定性）', () => {
  const block = { type: 'figure', id: 'f', caption: '回收率 82%', evidence: 'WHO 2023 报告', series: [{ value: 82 }, { value: 79 }] }
  assert.deepEqual(blockAtoms(block), blockAtoms(block))
})

/* ---------------------- 2. evidenceRefs ---------------------- */

test('evidenceRefs：结构化 id、URL、正文角标与自由文本来源行都进引用集合', () => {
  assert.deepEqual(evidenceRefs({ evidenceIds: ['e2', 'e1'] }), ['id:e1', 'id:e2'])
  assert.deepEqual(evidenceRefs({ url: 'https://a.example/x' }), ['url:https://a.example/x'])
  assert.ok(evidenceRefs({ md: '回收率 82% [e7]。' }).includes('cite:e7'))
  assert.ok(evidenceRefs({ evidence: '数据来源：WHO 2023 报告' }).length === 1)
  assert.deepEqual(evidenceRefs(null), [])
  assert.deepEqual(evidenceRefs({ code: 'arr[i] + arr[j]' }), [], 'JS 下标不能被读成引用角标')
})

/* ---------------------- 3. diffAtoms ---------------------- */

test('diffAtoms：只改标题/配色/字号 → cosmeticOnly 为真', () => {
  const before = { type: 'plot', id: 'g', title: '回收率曲线', caption: '八成回收', color: 'amber', span: 8, code: 'x.style.color="#112233"' , md: '回收率为 82%。' }
  const after = { type: 'plot', id: 'g', title: '回收率趋势（新配色）', caption: '八成回收', color: 'teal', span: 12, code: 'x.style.color="#aabbcc"', md: '本文的回收率为 82%。' }
  const diff = diffAtoms(before, after)
  assert.equal(diff.cosmeticOnly, true, `只改样式与措辞不该新增原子：${JSON.stringify(diff.added)}`)
  assert.deepEqual(diff.added, [])
  assert.ok(diff.unchanged.some((a) => a.key === 'percent:82%'))
})

test('diffAtoms：新增一个数字 → added 含该原子且不再 cosmetic', () => {
  const diff = diffAtoms(proseBlock('回收率为 82%。'), proseBlock('回收率为 82%，样本 240 例。'))
  assert.equal(diff.cosmeticOnly, false)
  assert.deepEqual(diff.added.map((a) => a.key), ['number:240'])
  assert.deepEqual(diff.removed, [])
})

test('diffAtoms：删掉一个数字不算 cosmetic（防删不利证据）', () => {
  const diff = diffAtoms(proseBlock('回收率为 82%，样本 240 例。'), proseBlock('回收率为 82%。'))
  assert.equal(diff.cosmeticOnly, false, '删除事实同样不能蒙过校验边界')
  assert.deepEqual(diff.removed.map((a) => a.key), ['number:240'])
  assert.deepEqual(diff.added, [])
})

test('diffAtoms：输入可以是原子数组、块对象或纯文本', () => {
  assert.equal(diffAtoms(['增长 3 倍'], ['增长 3 倍', '共 5 项']).cosmeticOnly, false)
  assert.equal(diffAtoms('回收率 82%', '回收率 82%').cosmeticOnly, true)
  assert.equal(diffAtoms(proseBlock('回收率为 82%。'), proseBlock('回收率为 82%。')).unchanged.length, 1)
  const diff = diffAtoms(null, { atoms: 'not-an-array' })
  assert.equal(diff.cosmeticOnly, true, '抽不出原子时按无新增处理，但由 mayReuseStamps 兜住')
})

test('diffAtoms：三段列表各自封顶，超长文本不炸', () => {
  const before = { type: 'prose', id: 'p', md: '' }
  const after = { type: 'prose', id: 'p', md: Array.from({ length: 400 }, (_, i) => `第 ${i + 1} 项`).join('，') }
  const diff = diffAtoms(before, after)
  assert.ok(diff.added.length <= MAX_DIFF_LIST && diff.added.length > 100)
  assert.equal(diff.cosmeticOnly, false)
})

/* ---------------------- 4. mayReuseStamps ---------------------- */

test('mayReuseStamps：只改样式且引用未变、戳已覆盖 → 可复用', () => {
  const decision = mayReuseStamps(
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidence: '数据来源：校内问卷', title: '结果' },
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidence: '数据来源：校内问卷', title: '结果一览', span: 12, code: 'a{color:#0f0f0f}' },
    { stamps: STAMPED },
  )
  assert.equal(decision.reuse, true, decision.explanation)
  assert.equal(decision.reason, REUSE_REASONS.COSMETIC_ONLY)
  assert.deepEqual(decision.mustReverify, [])
  assert.equal(decision.evidenceChanged, false)
})

test('mayReuseStamps：added 非空 → 不可复用，mustReverify 给出要重查的原子', () => {
  const decision = mayReuseStamps(
    proseBlock('回收率为 82%。'),
    proseBlock('回收率为 82%，样本 240 例。'),
    { stamps: STAMPED },
  )
  assert.equal(decision.reuse, false)
  assert.equal(decision.reason, REUSE_REASONS.NEW_ATOMS)
  assert.deepEqual(decision.mustReverify.map((a) => a.key), ['number:240'])
  assert.match(explainReuseDecision(decision), /新增/)
})

test('mayReuseStamps：换了 evidenceId → 即使文字没变也不可复用', () => {
  const decision = mayReuseStamps(
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidenceIds: ['e1'] },
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidenceIds: ['e9'] },
    { stamps: STAMPED },
  )
  assert.equal(decision.reuse, false)
  assert.equal(decision.reason, REUSE_REASONS.EVIDENCE_CHANGED)
  assert.equal(decision.evidenceChanged, true)
  assert.deepEqual(decision.mustReverify.map((a) => a.key), ['percent:82%'])
  assert.match(explainReuseDecision(decision), /来源换了/)
})

test('mayReuseStamps：改写来源行也算来源变化', () => {
  const decision = mayReuseStamps(
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidence: '数据来源：校内问卷' },
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidence: '数据来源：园区台账' },
    { stamps: STAMPED },
  )
  assert.equal(decision.reason, REUSE_REASONS.EVIDENCE_CHANGED)
})

test('mayReuseStamps：注册表要求来源的块缺 evidence → 直接不可复用', () => {
  const decision = mayReuseStamps(
    { type: 'figure', id: 'f1', caption: '回收率 82%', evidence: '校内问卷', series: [{ name: '回收率', value: 82 }] },
    { type: 'figure', id: 'f1', caption: '回收率 82%', series: [{ name: '回收率', value: 82 }] },
    { stamps: [...STAMPED, { text: '回收率 82', evidence: [{ id: 'e1' }] }] },
  )
  assert.equal(decision.reuse, false)
  assert.equal(decision.reason, REUSE_REASONS.MISSING_EVIDENCE)
  assert.ok(decision.mustReverify.length >= 1)
})

test('mayReuseStamps：没带旧戳 / 原子无戳 / 支撑不合格分别给出理由码', () => {
  const same = proseBlock('回收率为 82%。')
  assert.equal(mayReuseStamps(same, same, {}).reason, REUSE_REASONS.NO_STAMPS)
  assert.equal(mayReuseStamps(same, same, { stamps: [] }).reason, REUSE_REASONS.NO_STAMPS)
  const unstamped = mayReuseStamps(
    proseBlock('回收率为 82%。'),
    proseBlock('回收率为 82%。'),
    { stamps: [{ text: '样本 240 例', evidence: [{ id: 'e1' }] }] },
  )
  assert.equal(unstamped.reason, REUSE_REASONS.UNSTAMPED_ATOMS)
  assert.deepEqual(unstamped.mustReverify.map((a) => a.key), ['percent:82%'])
  const weak = mayReuseStamps(same, same, { stamps: [{ text: '回收率为 82%', evidence: [{ id: 'e1', tier: 'L0', truncatedAt: null }] }] })
  assert.equal(weak.reason, REUSE_REASONS.INELIGIBLE_SUPPORT, 'L0 摘要不得独撑')
  const truncated = mayReuseStamps(same, same, { stamps: [{ text: '回收率为 82%', evidence: [{ id: 'e1', tier: 'L2', truncatedAt: 30 }] }] })
  assert.equal(truncated.reason, REUSE_REASONS.INELIGIBLE_SUPPORT)
})

test('mayReuseStamps：只删不增 → 允许沿用旧戳但打出 droppedFacts 警示', () => {
  const decision = mayReuseStamps(
    proseBlock('回收率为 82%，样本 240 例。'),
    proseBlock('回收率为 82%。'),
    { stamps: STAMPED },
  )
  assert.equal(decision.reuse, true)
  assert.equal(decision.droppedFacts, true)
  assert.equal(decision.reviewRequired, true)
  assert.equal(decision.reason, REUSE_REASONS.ATOMS_REMOVED)
  assert.match(explainReuseDecision(decision), /删掉了 1 条旧事实/)
})

test('mayReuseStamps：文字搬进必须挂来源的可视化载体 → type_changed 要重查', () => {
  const decision = mayReuseStamps(
    { type: 'prose', id: 'b1', md: '回收率为 82%。', evidence: '数据来源：校内问卷' },
    { type: 'figure', id: 'b1', caption: '回收率为 82%。', shape: 'bar', evidence: '数据来源：校内问卷' },
    { stamps: STAMPED },
  )
  assert.equal(decision.reuse, false)
  assert.ok(decision.reasons.includes(REUSE_REASONS.TYPE_CHANGED), JSON.stringify(decision.reasons))
  assert.equal(decision.typeChanged, true)
})

test('mayReuseStamps：原子超预算无法逐条对账 → 保守判不可复用', () => {
  const big = { type: 'prose', id: 'p9', md: Array.from({ length: 400 }, (_, i) => `第 ${i + 1} 项`).join('，'), evidence: '来源行' }
  const decision = mayReuseStamps(big, big, { stamps: [{ text: '第 1 项', evidence: [{ id: 'e1' }] }] })
  assert.equal(decision.reuse, false)
  assert.ok(decision.reasons.includes(REUSE_REASONS.ATOM_BUDGET_EXCEEDED))
})

test('mayReuseStamps：新块没有前身 → 整块重查', () => {
  const decision = mayReuseStamps(null, proseBlock('回收率为 82%。'), { stamps: STAMPED })
  assert.equal(decision.reuse, false)
  assert.equal(decision.reason, REUSE_REASONS.NO_PREVIOUS_BLOCK)
  assert.deepEqual(decision.mustReverify.map((a) => a.key), ['percent:82%'])
})

test('mayReuseStamps：畸形输入绝不抛，一律保守判不可复用', () => {
  const junk = [null, undefined, 42, 'string', [], {}, { type: 'prose' }, Symbol('x'), () => 1]
  for (const before of junk) {
    for (const after of junk) {
      for (const stamps of [undefined, null, 'x', 42, {}, { stamps: 'x' }, [null, 3, {}, { text: null }]]) {
        const decision = mayReuseStamps(before, after, { stamps })
        assert.equal(typeof decision.reuse, 'boolean')
        assert.equal(typeof decision.reason, 'string')
        assert.ok(Array.isArray(decision.mustReverify))
        assert.ok(Array.isArray(decision.reasons) && decision.reasons.length <= MAX_DIFF_LIST)
        if (!after || typeof after !== 'object') assert.equal(decision.reuse, false)
      }
    }
  }
})

test('mayReuseStamps：同一输入两次结果 deepEqual', () => {
  const a = proseBlock('回收率为 82%。')
  const b = proseBlock('回收率为 82%，样本 240 例。')
  assert.deepEqual(mayReuseStamps(a, b, { stamps: STAMPED }), mayReuseStamps(a, b, { stamps: STAMPED }))
})

/* ---------------------- 5. regenerationPlan ---------------------- */

test('regenerationPlan：混合场景逐块出决策并汇总 stats', () => {
  const previous = [
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidence: '数据来源：校内问卷' },
    { type: 'prose', id: 'p2', md: '回收率为 82%。', evidence: '数据来源：校内问卷' },
    { type: 'figure', id: 'f1', caption: '回收率 82%', evidence: '校内问卷', series: [{ name: '回收率', value: 82 }] },
  ]
  const next = [
    { type: 'prose', id: 'p1', md: '回收率为 82%。', evidence: '数据来源：校内问卷', title: '换个标题', span: 12 },
    { type: 'prose', id: 'p2', md: '回收率为 82%，样本 240 例。', evidence: '数据来源：校内问卷' },
    { type: 'figure', id: 'f1', caption: '回收率 82%', series: [{ name: '回收率', value: 82 }] },
    { type: 'prose', id: 'p3', md: '成本下降 3 倍。', evidence: '数据来源：校内问卷' },
  ]
  const plan = regenerationPlan(next, previous, [...STAMPED, { text: '回收率 82', evidence: [{ id: 'e1' }] }, { text: '成本下降 3 倍', evidence: [{ id: 'e1' }] }])
  assert.equal(plan.plan.length, 4)
  assert.deepEqual(plan.plan.map((d) => d.blockId), ['p1', 'p2', 'f1', 'p3'])
  assert.equal(plan.plan[0].reuse, true)
  assert.equal(plan.plan[1].reuse, false)
  assert.deepEqual(plan.plan[1].mustReverify.map((a) => a.key), ['number:240'])
  assert.equal(plan.plan[2].reason, REUSE_REASONS.MISSING_EVIDENCE)
  assert.equal(plan.plan[3].reason, REUSE_REASONS.NO_PREVIOUS_BLOCK)
  assert.equal(plan.stats.blocks, 4)
  assert.equal(plan.stats.matched, 3)
  assert.equal(plan.stats.unmatched, 1)
  assert.equal(plan.stats.reusable, 1)
  assert.equal(plan.stats.mustReverifyBlocks, 3)
  assert.equal(plan.stats.missingEvidence, 1)
  assert.equal(plan.stats.atomsAdded, 2, '240 与 p3 的新原子')
  assert.equal(plan.ok, false)
})

test('regenerationPlan：块 id 优先匹配，缺 id 时按下标回落', () => {
  const previous = [{ type: 'prose', md: '回收率为 82%。', evidence: '数据来源：校内问卷' }]
  const next = [{ type: 'prose', id: 'renamed', md: '回收率为 82%。', evidence: '数据来源：校内问卷' }]
  const plan = regenerationPlan(next, previous, { stamps: STAMPED })
  assert.equal(plan.stats.matched, 1, '没有 id 时应按下标认回旧块')
  assert.equal(plan.plan[0].reuse, true, plan.plan[0].explanation)
  assert.equal(plan.plan[0].blockId, 'renamed')
})

test('regenerationPlan：块数封顶、垃圾输入不抛且返回同一形状', () => {
  const many = Array.from({ length: MAX_BLOCKS + 40 }, (_, i) => ({ type: 'prose', id: `b${i}`, md: `值 ${i + 1}` }))
  assert.equal(regenerationPlan(many, [], []).plan.length, MAX_BLOCKS)
  for (const junk of [null, undefined, 42, 'x', {}, [null, 1, {}]]) {
    const plan = regenerationPlan(junk, junk, junk)
    assert.ok(Array.isArray(plan.plan))
    assert.ok(plan.plan.length <= MAX_BLOCKS)
    assert.equal(plan.stats.blocks, plan.plan.length)
    assert.equal(plan.ok, plan.stats.mustReverifyBlocks === 0)
    for (const d of plan.plan) assert.equal(typeof d.reuse, 'boolean')
  }
  assert.equal(regenerationPlan(null, null, null).plan.length, 0)
  const broken = regenerationPlan([{ type: 'prose', md: '回收率 82%' }], null, 'not-stamps')
  assert.equal(broken.ok, false)
  assert.equal(broken.plan[0].reason, REUSE_REASONS.NO_PREVIOUS_BLOCK, '没有旧块时首要理由是整块重查')
  assert.ok(broken.plan[0].mustReverify.length >= 1)
  const emptyStamps = regenerationPlan([{ type: 'prose', id: 'p', md: '回收率 82%' }], [{ type: 'prose', id: 'p', md: '回收率 82%' }], [])
  assert.equal(emptyStamps.plan[0].reason, REUSE_REASONS.NO_STAMPS)
})

test('regenerationPlan：同一输入两次结果 deepEqual', () => {
  const next = [proseBlock('回收率为 82%。'), { type: 'code', id: 'c', code: 'const n = 240;' }]
  const prev = [proseBlock('回收率为 82%。'), { type: 'code', id: 'c', code: 'const n = 240;' }]
  const once = regenerationPlan(next, prev, STAMPED)
  assert.deepEqual(regenerationPlan(next, prev, STAMPED), once)
})

/* ---------------------- 6. explainReuseDecision ---------------------- */

test('explainReuseDecision：给出人话，且垃圾输入也只是一句话', () => {
  const cosmetic = mayReuseStamps(proseBlock('回收率为 82%。'), { type: 'prose', id: 'p1', md: '回收率为 82%。', title: '新标题', evidence: '数据来源：校内问卷' }, { stamps: STAMPED })
  assert.match(explainReuseDecision(cosmetic), /沿用原查证戳/)
  const added = mayReuseStamps(proseBlock('回收率为 82%。'), proseBlock('回收率为 82%，样本 240 例。'), { stamps: STAMPED })
  assert.match(explainReuseDecision(added), /新增了 1 条事实原子.*必须重查/)
  for (const junk of [null, undefined, 42, 'x', [], {}, { reuse: 'yes' }]) {
    const line = explainReuseDecision(junk)
    assert.equal(typeof line, 'string')
    assert.ok(line.length > 0 && line.length <= 240, line)
  }
})

/* ---------------------- 7. 常量与导出 ---------------------- */

test('常量与规则表已导出且冻结，规则都带作用域与「为什么」注释', () => {
  assert.ok(Object.isFrozen(COSMETIC_RULES) && COSMETIC_RULES.length >= 8)
  for (const [name, re, scope, why] of COSMETIC_RULES) {
    assert.equal(typeof name, 'string')
    assert.ok(re instanceof RegExp)
    assert.ok(['all', 'code'].includes(scope), `${name} 缺少作用域标记`)
    assert.ok(why.length >= 6, `${name} 缺少理由说明`)
  }
  assert.ok(Object.isFrozen(REUSE_REASONS))
  for (const value of [MAX_ATOMS_PER_BLOCK, MAX_BLOCKS, MAX_DIFF_LIST]) assert.ok(Number.isInteger(value) && value > 0)
  assert.equal(Object.isFrozen(ATOM_CHANNELS), true)
})

// S10 之后生成路径不再收内置目录游戏：game→code 换了载体，但两边都没有事实原子，
// 按注册表规则仍算可复用（只有换进"必须挂来源"的载体才强制重查）。这里把两条都钉住。
{
  const before = { id: 'g1', type: 'game', game: 'plinko' }
  const after = { id: 'g1', type: 'code', kind: 'html', caption: '现写', code: '<html><body><script>/* 现写的抽样分布沙盒 */</script></body></html>' }
  const stamps = [{ id: 's1', text: '约 82%', claim: '约 82%', evidenceIds: ['e1'], level: 'L2' }]
  const moved = regenerationPlan([after], [before], stamps)
  assert.equal(moved.plan[0].typeChanged, true)
  assert.equal(moved.plan[0].reuse, true, '没有事实原子换载体不强制重查')
  const intoEvidenceRequired = regenerationPlan(
    [{ id: 'f1', type: 'figure', caption: '回收率柱状图', shape: 'rect', attrs: { x: 120, y: 40, fill: '#1a2b3c' } }],
    [{ id: 'f1', type: 'prose', md: '回收率 82%，样本 240 例。' }],
    [{ id: 's2', text: '回收率 82%', claim: '回收率 82%', evidenceIds: ['e1'], level: 'L2' }],
  )
  assert.equal(intoEvidenceRequired.plan[0].typeChanged, true)
  assert.ok(intoEvidenceRequired.plan[0].reasons.includes('type_changed'), '事实搬进必须挂来源的载体必须重查')
  assert.equal(intoEvidenceRequired.plan[0].reuse, false)
  const legacyRead = normalizeUiDocument({ protocol: 'coisle.ui/v1', blocks: [before] })
  assert.ok(legacyRead.doc.blocks.some((block) => block.type === 'game'), '读旧文档仍保留 game 块（兼容红线）')
}
