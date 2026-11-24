import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMathSegments } from '../app/src/lib/math.js'

test('mixed text parser separates inline and block formulas without leaving dollar delimiters', () => {
  const segments = parseMathSegments('已知 $\\sum u_n$ 收敛，则 $$\\sum |u_n|$$ 不一定。')
  assert.deepEqual(segments.map((segment) => segment.type), ['text', 'inline', 'text', 'block', 'text'])
  assert.equal(segments[1].tex, '\\sum u_n')
  assert.equal(segments[3].tex, '\\sum |u_n|')
  assert.equal(segments.some((segment) => segment.text?.includes('$')), false)
})

test('parser leaves escaped and currency-looking dollars as ordinary text', () => {
  assert.deepEqual(parseMathSegments('价格 \\$5 与 $5 都保留'), [{ type: 'text', text: '价格 $5 与 $5 都保留' }])
})
