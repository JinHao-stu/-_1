import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { extractEvidenceClaims } from '../app/src/lib/evidence-claims.js'

test('assistant claims are bounded, deduplicated, and paired with every verified URL', () => {
  const urls = ['https://a.test/one', 'https://b.test/two']
  const claims = extractEvidenceClaims([
    '该方案把准确率提升 12.5%。',
    '该方案把准确率提升 12.5%。',
    '```python\nconst noise = true\n```',
    '随机闲聊没有可核验结论。',
    '实验样本量不足，不能建立因果关系。',
  ].join('\n\n'), urls)
  assert.deepEqual(claims.map((claim) => claim.text), [
    '该方案把准确率提升 12.5%。',
    '实验样本量不足，不能建立因果关系。',
  ].flatMap((text) => [text, text]))
  assert.equal(claims[0].url, 'https://a.test/one')
  assert.equal(claims[1].url, 'https://b.test/two')
  assert.equal(claims.at(-1).url, 'https://b.test/two')
  assert.ok(claims.every((claim) => /^c\d+$/u.test(claim.id)))
})

test('claim extraction caps URL pairs and ignores links in markdown code', () => {
  const content = Array.from({ length: 12 }, (_, index) => `结论 ${index + 1} 提升了 ${index + 1}%`).join('\n\n')
  const claims = extractEvidenceClaims(content, ['https://a.test', 'https://b.test'], 6, 4)
  assert.equal(claims.length, 4)
  assert.equal(claims.filter((claim) => claim.url === 'https://a.test').length, 2)
  assert.equal(extractEvidenceClaims('没有 URL 的结论 12%。', []).length, 0)
})

// 浏览器实测抓到的两处崩溃回归锁（没有 DOM 测试框架，就锁源码形态）：
// 结构化 evidence 被当成 React 子节点会抛 Minified React error #31，缺 shapes 的 figure 会读 undefined.map。
test('block renderers never hand a structured evidence object to React', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const frame = fs.readFileSync(path.join(root, 'app/src/components/ui/blocks/BlockFrame.jsx'), 'utf8')
  assert.ok(frame.includes('function evidenceLabel('), 'BlockFrame 缺少 evidenceLabel：结构化证据会直接把对象交给 React')
  assert.ok(/<Tag tone="accent" title="证据或数据来源">\{evidenceText\}<\/Tag>/.test(frame), '证据必须渲染成拼好的字符串')
  assert.ok(!/\{evidence\}<\/Tag>/.test(frame), '不允许再把原始 evidence 直接塞进 Tag')
  assert.ok(frame.includes("Array.isArray(evidence)"), 'evidenceLabel 必须处理数组行')

  const doc = fs.readFileSync(path.join(root, 'app/src/components/ui/UiDocument.jsx'), 'utf8')
  assert.ok(doc.includes('const shapes = Array.isArray(block.shapes)'), 'FigureBlock 必须先看 shapes 再渲染')
  assert.ok(doc.includes('if (!shapes.length)'), '缺形状的 figure 要自己降级，不能抛给错误边界')
  assert.ok(!doc.includes('block.shapes.map('), 'figure 不能再无条件读 block.shapes.map')
  assert.ok(doc.includes('className="ui-block-actions"') && doc.includes('aria-label="看这一块的证据链"'), '块级证据入口要存在且可被键盘聚焦')
})

test('block actions stay reachable without hover', () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '../app/src/components/ui/blocks/blocks.css'), 'utf8')
  const touch = css.slice(css.indexOf('@media (hover: none)'))
  assert.ok(touch.includes('.ui-block-actions'), '触屏必须有常驻的动作行，否则手机上永远点不到「看证据」')
  assert.ok(/\.ui-block-actions[^}]*pointer-events:\s*auto/.test(touch), '触屏规则要放开 pointer-events')
})
