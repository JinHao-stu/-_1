import assert from 'node:assert/strict'
import test from 'node:test'
import { splitMath } from '../app/src/lib/math-syntax.js'

const mathOf = (parts) => parts.filter((part) => part.type === 'math')

test('multiline $$ becomes one block math (not empty)', () => {
  const parts = splitMath('$$\nE = mc^2\n$$')
  const math = mathOf(parts)
  assert.equal(math.length, 1)
  assert.equal(math[0].text ?? math[0].tex, 'E = mc^2')
  assert.equal(math[0].block, true)
})

test('\\\\[ ... \\\\] multiline is supported', () => {
  const parts = splitMath('\\[\na + b = c\n\\]')
  const math = mathOf(parts)
  assert.equal(math.length, 1)
  assert.equal(math[0].tex, 'a + b = c')
  assert.equal(math[0].block, true)
})

test('\\\\( x \\\\) with spaces is inline math', () => {
  const parts = splitMath('设 \\( x + y \\) 为未知量')
  const math = mathOf(parts)
  assert.equal(math.length, 1)
  assert.equal(math[0].tex, 'x + y')
  assert.equal(math[0].block, false)
})

test('$ x $ with spaces is inline math; currency is not', () => {
  assert.equal(mathOf(splitMath('所以 $ x $ 成立')).length, 1)
  assert.equal(mathOf(splitMath('价格 $5-$10 元')).length, 0)
  assert.equal(mathOf(splitMath('成本$100，售价$150')).length, 0)
})

test('$$...$$ with trailing text keeps the rest', () => {
  const parts = splitMath('$$E=mc^2$$，其中 E 是能量')
  const math = mathOf(parts)
  assert.equal(math.length, 1)
  assert.equal(math[0].tex, 'E=mc^2')
  const text = parts.filter((part) => part.type === 'text').map((part) => part.text).join('')
  assert.ok(text.includes('其中'))
})

test('inline code is protected from math parsing', () => {
  const parts = splitMath('`\\(x\\)` 与 $y$')
  assert.equal(parts.some((part) => part.type === 'code' && part.text === '\\(x\\)'), true)
  assert.equal(mathOf(parts).length, 1)
})

test('escaped dollar stays text', () => {
  const parts = splitMath('价格 \\$5，不是公式')
  assert.equal(mathOf(parts).length, 0)
})

test('unclosed $$ is left as text instead of swallowing the rest', () => {
  const parts = splitMath('$$\nE=mc^2\n后续段落')
  assert.equal(mathOf(parts).length, 0)
  assert.ok(parts.map((part) => part.text || '').join('').includes('后续段落'))
})