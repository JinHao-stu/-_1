import assert from 'node:assert/strict'
import test from 'node:test'
import { CODE_LIMITS, UI_BLOCK_TYPES, UI_MODEL_PROTOCOL, normalizeUiDocument } from '../functions/ui-protocol.mjs'

const doc = (blocks, meta = {}) => normalizeUiDocument({ protocol: 'coisle.ui/v1', meta: { fallbackText: '说明', ...meta }, blocks })

test('code 块进入协议白名单，模型协议里也写清了怎么用', () => {
  assert.ok(UI_BLOCK_TYPES.includes('code'))
  const text = String(UI_MODEL_PROTOCOL)
  assert.match(text, /kind 取 html/)
  assert.match(text, /视觉纪律/)
  assert.match(text, /COISLE\.send/)
})

test('自包含 HTML 交互通过校验并保留图注与尺寸', () => {
  const result = doc([{
    type: 'code',
    kind: 'html',
    title: '供需弹性实验',
    caption: '拖动价格看需求量怎么变',
    height: 520,
    code: '<style>.box{padding:8px}</style><div class="box">价格 <input type="range" min="1" max="10" value="5"></div><script>document.querySelector("input").addEventListener("input",()=>{})</' + 'script>',
  }])
  assert.equal(result.dropped.length, 0)
  assert.equal(result.doc.blocks[0].type, 'code')
  assert.equal(result.doc.blocks[0].kind, 'html')
  assert.equal(result.doc.blocks[0].caption, '拖动价格看需求量怎么变')
  assert.equal(result.doc.blocks[0].height, 520)
})

test('没有图注的代码块不许出现：黑框不是教学', () => {
  const result = doc([{ type: 'code', kind: 'html', code: '<div style="padding:12px">一个没有说明的交互面板</div>' }])
  assert.ok(result.dropped.some((item) => item.type === 'code'))
  assert.ok(!result.doc || !result.doc.blocks.some((block) => block.type === 'code'), '整份文档要么没有这块，要么为 null')
})

test('越界能力一律拒绝：宿主存储、父窗口、顶层跳转、后台脚本', () => {
  const forbidden = [
    '<script>localStorage.setItem("a","1")</' + 'script><div>需要一段足够长的说明文字来通过最小长度限制</div>',
    '<script>parent.document.body.innerHTML=""</' + 'script><div>这里放一段足够长的说明文字以通过长度检查</div>',
    '<script>top.location="https://evil.example"</' + 'script><div>这里放一段足够长的说明文字以通过长度检查</div>',
    '<script>navigator.clipboard.writeText("x")</' + 'script><div>这里放一段足够长的说明文字以通过长度检查</div>',
    '<script>navigator.serviceWorker.register("/x")</' + 'script><div>这里放一段足够长的说明文字以通过长度检查</div>',
  ]
  for (const code of forbidden) {
    const result = doc([{ type: 'code', kind: 'html', caption: '示意交互', code }])
    assert.ok(result.dropped.some((item) => item.type === 'code'), `应拒绝：${code.slice(0, 40)}`)
  }
})

test('外部脚本只允许公共 CDN，其它域名拒绝', () => {
  const allowed = doc([{ type: 'code', kind: 'html', caption: '用 CDN 画一条曲线', code: '<script src="https://cdn.jsdelivr.net/npm/chart.js"></script><canvas id="c"></canvas><div>说明文字要足够长以通过最小长度限制检查</div>' }])
  assert.equal(allowed.dropped.length, 0)
  const blocked = doc([{ type: 'code', kind: 'html', caption: '可疑来源', code: '<script src="https://evil.example/payload.js"></script><div>说明文字要足够长以通过最小长度限制检查</div>' }])
  assert.ok(blocked.dropped.some((item) => item.type === 'code'))
})

test('代码块有体积上限，超了宁可丢弃也不拖垮页面', () => {
  const huge = `<div style="padding:4px">${'x'.repeat(CODE_LIMITS.chars + 100)}</div>`
  const result = doc([{ type: 'code', kind: 'html', caption: '超大产物', code: huge }])
  assert.ok(result.dropped.some((item) => item.type === 'code'))
})

test('mermaid 与 svg 两种 kind 都能通过，未知 kind 拒绝', () => {
  const mermaid = doc([{ type: 'code', kind: 'mermaid', caption: '委派流程', code: 'flowchart TD\n  A[用户提问] --> B[Lead 判断]\n  B --> C[并行 worker]' }])
  assert.equal(mermaid.doc.blocks[0].kind, 'mermaid')
  const svg = doc([{ type: 'code', kind: 'svg', caption: '手绘矢量示意', code: '<svg viewBox="0 0 100 60" xmlns="http://www.w3.org/2000/svg"><circle cx="30" cy="30" r="12" fill="#7c4dc4"/></svg>' }])
  assert.equal(svg.doc.blocks[0].kind, 'svg')
  const bogus = doc([{ type: 'code', kind: 'pdf', caption: '不该存在', code: '<div>这段代码长度足够通过最小校验了哈哈哈</div>' }])
  assert.ok(bogus.dropped.some((item) => item.type === 'code'))
})

test('旧客户端不受影响：未知块仍然降级为文字而不是整答丢弃', () => {
  const result = doc([
    { type: 'prose', md: '正文照常显示。' },
    { type: 'time_machine', caption: '旧版本不认识的块', url: 'https://example.org/source' },
  ])
  assert.ok(result.doc.blocks.some((block) => block.type === 'prose'))
  assert.ok(result.dropped.some((item) => item.type === 'time_machine'))
})
