import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BLOCK_SPECS, DESIGN_MODULES, GRID_COLUMNS, RENDER_TOOL_PROTOCOL,
  blockSpec, enforceRegistry, layoutBlocks, readMe, registryProtocol, renderBlocks, validateBlock,
} from '../functions/block-registry.mjs'

const code = '<div style="padding:8px">拖动滑块看变化</div><input type="range" min="1" max="9" value="5">'

test('注册表覆盖全部协议块类型，没有漏网的', async () => {
  const { UI_BLOCK_TYPES } = await import('../functions/ui-protocol.mjs')
  const missing = UI_BLOCK_TYPES.filter((type) => !blockSpec(type))
  assert.deepEqual(missing, [], `这些块类型没有注册表条目：${missing.join(', ')}`)
})

test('提示词清单由注册表生成，两者不会漂移', () => {
  const protocol = registryProtocol()
  for (const type of Object.keys(BLOCK_SPECS)) assert.ok(protocol.includes(`- ${type}：`), `${type} 没出现在生成的协议里`)
  assert.match(protocol, /render_block/)
  assert.match(protocol, /read_me/)
})

test('read_me 只给被点名的模块，非法模块返回可用清单而不是瞎猜', () => {
  const one = readMe(['style'])
  assert.equal(one.ok, true)
  assert.match(one.text, /CSS 变量/)
  assert.ok(!one.text.includes('## chart'))
  const bogus = readMe(['nonsense'])
  assert.equal(bogus.ok, false)
  assert.match(bogus.hint, /layout/)
  assert.equal(readMe(['style', 'style', 'chart', 'sim', 'game']).modules.length, 4, '模块数有上限')
})

test('可视化块缺图注即降级为文字，不留空壳', () => {
  const result = validateBlock({ type: 'plot', series: [{ name: 'y', expr: 'x^2' }] })
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'caption_required')
  assert.equal(result.degraded.type, 'prose')
})

test('承载事实的块必须有来源，防止好看的假图', () => {
  const noSource = validateBlock({ type: 'plot', caption: '回收率曲线', series: [{ name: 'y', expr: 'x' }] })
  assert.equal(noSource.ok, false)
  assert.equal(noSource.reason, 'evidence_required')
  assert.ok(noSource.degraded, '降级后仍保留文字，不丢材料')
  const withSource = validateBlock({
    type: 'plot',
    caption: '回收率曲线',
    evidence: 'https://example.org/report',
    series: [{ name: '回收率', expr: 'x' }],
  })
  assert.equal(withSource.ok, true)
})

test('现场生成块要求图注但不要求来源（它不承载外部事实）', () => {
  const ok = validateBlock({ type: 'code', kind: 'html', caption: '拖动参数看曲线', code })
  assert.equal(ok.ok, true)
  assert.equal(ok.block.span, 12)
  assert.equal(ok.block.cost, 5)
  const missing = validateBlock({ type: 'code', kind: 'html', code })
  assert.equal(missing.reason, 'caption_required')
})

test('未知块类型降级为文字并保留链接', () => {
  const result = validateBlock({ type: 'hologram', url: 'https://example.org/x', caption: '看不懂的块' })
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'unknown_type')
  assert.match(result.degraded.md, /https:\/\/example\.org\/x/)
})

test('排版分配：满宽交互块不被挤半，超行自动换行', () => {
  const blocks = [
    { type: 'prose', md: '一段话。' },
    { type: 'sim', engine: 'clt', caption: '抽样实验', controls: [], predict: null },
    { type: 'prose', md: '另一段话。' },
  ]
  const laid = layoutBlocks(blocks)
  assert.equal(laid[0].span, 8)
  assert.equal(laid[1].span, 12)
  assert.equal(laid[1].gridRow, 0)
  assert.ok(laid.every((block) => block.span >= 3 && block.span <= GRID_COLUMNS))
})

test('renderBlocks 汇总降级与丢弃原因，且不会因为一个坏块丢掉整答', () => {
  const result = renderBlocks({
    blocks: [
      { type: 'prose', md: '正文保留。' },
      { type: 'code', kind: 'html', code },
      { type: 'code', kind: 'html', caption: '这个会渲染', code },
    ],
  })
  assert.equal(result.canDeliver, true)
  assert.equal(result.dropped.length, 1)
  assert.equal(result.dropped[0].reason, 'caption_required')
  assert.equal(result.blocks.length, 3, '坏块降级为文字而不是消失')
  assert.ok(result.blocks.some((block) => block.type === 'prose' && /缺了一句说明/.test(block.md)), '降级文字要说明为什么降级')
  const degradedBlock = result.blocks.find((block) => block.type === 'prose' && /缺了一句说明/.test(block.md))
  assert.ok(!degradedBlock.md.includes('拖动滑块看变化'), '代码块降级时不许把源码当正文吐给用户')
})

test('数组输入与畸形输入都不抛异常', () => {
  for (const input of [null, undefined, [], 'x', { blocks: [null, 1, {}, { type: 'code' }] }]) {
    const result = renderBlocks(input)
    assert.ok(Array.isArray(result.blocks))
    assert.ok(Array.isArray(result.dropped))
  }
})

test('双工具契约写清了 render_block 与 read_me 的顺序', () => {
  assert.match(RENDER_TOOL_PROTOCOL, /先 `read_me` 取对应模块/)
  assert.match(RENDER_TOOL_PROTOCOL, /coisle-ui/)
  assert.match(RENDER_TOOL_PROTOCOL, /最多两个满宽交互块/)
  assert.ok(Object.keys(DESIGN_MODULES).every((module) => DESIGN_MODULES[module].length > 20))
})

test('渲染前的注册表执行：缺图注或缺来源的块降级为文字并给出原因', () => {
  const result = enforceRegistry([
    { type: 'prose', md: '正文。' },
    { type: 'plot', series: [{ name: 'y', expr: 'x' }], caption: '曲线' },
    { type: 'plot', series: [{ name: 'z', expr: 'x' }], caption: '另一条曲线', evidence: 'https://example.org/data' },
    { type: 'code', kind: 'html', caption: '交互', code: '<div>可以操作的面板</div>' },
  ])
  assert.equal(result.dropped.length, 1)
  assert.equal(result.dropped[0].reason, 'evidence_required')
  assert.ok(result.blocks.every((block) => block.span >= 3 && block.span <= GRID_COLUMNS))
  assert.equal(enforceRegistry(null).blocks.length, 0)
})
