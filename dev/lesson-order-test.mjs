import assert from 'node:assert/strict'
import test from 'node:test'
import { frontloadExperiment } from '../functions/lesson.mjs'

const block = (type, extra = {}) => ({ type, ...extra })

test('frontloads the first interactive experiment after the summary and lab library', () => {
  const blocks = [
    block('prose', { variant: 'summary', md: '结论' }),
    block('lab_library', { title: '实验库' }),
    block('prose', { md: '长讲解' }),
    block('steps'),
    block('sim', { engine: 'clt' }),
    block('quiz'),
  ]
  const out = frontloadExperiment(blocks)
  // 规则改过：以前 lab_library 会被顶到最前当"固定片头"，站长反馈"问什么都先甩一排内置实验"。
  // 现在提前的是**这一节自己的**交互块，目录留在它自己在的位置，不再压在主实验前面。
  assert.deepEqual(out.map((item) => item.type), ['prose', 'sim', 'lab_library', 'prose', 'steps', 'quiz'])
  assert.notEqual(out[1].type, 'lab_library', '实验库目录不得充当每节课的固定开场')
})

test('the lesson experiment comes first even when the catalog was listed before it', () => {
  const blocks = [block('prose', { variant: 'summary' }), block('lab_library'), block('game', { game: 'plinko' })]
  const out = frontloadExperiment(blocks)
  assert.deepEqual(out.map((item) => item.type), ['prose', 'game', 'lab_library'])
})

test('prefers a game over a simulation when both exist', () => {
  const blocks = [block('prose', { variant: 'summary' }), block('sim'), block('prose'), block('game', { game: 'plinko' })]
  const out = frontloadExperiment(blocks)
  assert.equal(out[1].type, 'game')
})

test('keeps order when there is no interactive block', () => {
  const blocks = [block('prose', { variant: 'summary' }), block('prose'), block('quiz')]
  assert.deepEqual(frontloadExperiment(blocks).map((item) => item.type), ['prose', 'prose', 'quiz'])
})
