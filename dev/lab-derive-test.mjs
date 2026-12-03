// 回归：模型自己写的声明式实验必须真的画出来，而不是掉进 UNSUPPORTED 文本框。
// 真实故障（用户截图）：卡片显示「这个实验声明了 custom，但当前组件没有对应的仿真」，
// 因为 derive 别名表里没有 model，任何自建模型都被归成 custom → 无渲染分支。
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { DERIVE_ALIASES, LAB_DERIVE_LABELS } from '../app/src/components/labs/registry.js'
import { evaluateExpression, normalizeModelSpec } from '../functions/ui-protocol.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')

test('derive 别名表认得声明式模型与历史自建 id', () => {
  for (const alias of ['model', 'declarative', 'model-sim', 'model_sim', 'expression', 'custom-learning-curve', 'custom-model', 'self-built']) {
    assert.equal(DERIVE_ALIASES[alias], 'model', `${alias} 应归一到 model`)
  }
  assert.equal(LAB_DERIVE_LABELS.model, '声明式模型')
  // 老引擎不能被顺手改掉
  assert.equal(DERIVE_ALIASES.clt, 'clt')
  assert.equal(DERIVE_ALIASES.projectile, 'projectile')
})

test('normalizeModelSpec 的契约：结构不完整的拒掉，表达式越界的求成 NaN', () => {
  const ok = normalizeModelSpec({
    var: 'x',
    range: { min: 0, max: 10 },
    series: [{ label: '标准误', y: '1/sqrt(x)' }],
  })
  assert.ok(ok, '合法声明式模型不该被判空')
  assert.equal(ok.var, 'x')
  assert.equal(ok.series.length, 1)

  // 结构问题：拒
  for (const junk of [null, undefined, 'x', [], {}, { series: [] }, { var: 'x', series: [{ y: '' }] }]) {
    assert.equal(normalizeModelSpec(junk), null, `${JSON.stringify(junk)} 必须被拒`)
  }
  // 变量名不合法时不是拒绝，而是回落到默认自变量：界面仍要能画，不能整块消失
  const fallback = normalizeModelSpec({ var: '1x', series: [{ y: 'x' }] })
  assert.ok(fallback && /^[A-Za-z_]/.test(fallback.var), '非法 var 应回落成合法名')

  // 表达式安全边界：未知标识符求成 NaN（渲染器跳过该点），绝不做出属性访问或注入
  for (const bad of ['constructor', 'this', 'this.constructor', '{}.constructor', '__proto__', 'alert(1)', 'x+constructor']) {
    assert.ok(Number.isNaN(evaluateExpression(bad, { x: 2 })), `${bad} 必须求成 NaN`)
  }
  assert.equal(evaluateExpression('x*2', { x: 2 }), 4)
  assert.equal(evaluateExpression('1/sqrt(x)', { x: 4 }), 0.5)
})

test('lab 渲染器有声明式模型分支（曾经只有四个内置引擎）', () => {
  const text = fs.readFileSync(path.join(ROOT, 'app/src/components/labs/InteractiveLab.jsx'), 'utf8')
  assert.ok(/lab\.model && \(lab\.derive === 'model' \|\| lab\.derive === 'custom'\)/.test(text), 'LabRenderer 必须有 model 分支')
  assert.ok(text.includes('function ModelLab('), 'ModelLab 组件必须存在')
  assert.ok(text.includes('<SimModelBlock block={block} />'), 'ModelLab 必须复用 sim 那一份渲染器，不另写求值')
  assert.ok(/return \{[\s\S]*?controls,\s*model,\s*html,/.test(text), 'normalizeLab 必须把 model 带出去（以前直接丢掉）')
  assert.ok(text.includes("import { normalizeModelSpec } from '../../lib/ui-protocol.js'"), 'lab 与 sim 必须共用同一份规格校验')
})

test('UNSUPPORTED 只在真的没有可渲染内容时出现', () => {
  const text = fs.readFileSync(path.join(ROOT, 'app/src/components/labs/InteractiveLab.jsx'), 'utf8')
  const chain = text.slice(text.indexOf('let body'), text.indexOf('return (', text.indexOf('let body')))
  const order = chain.indexOf('ModelLab')
  const unsupported = chain.indexOf('UnsupportedLab')
  assert.ok(order > 0 && unsupported > order, 'model 分支必须排在 UNSUPPORTED 兜底之前')
})
