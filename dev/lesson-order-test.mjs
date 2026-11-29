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
  assert.deepEqual(out.map((item) => item.type), ['prose', 'lab_library', 'sim', 'prose', 'steps', 'quiz'])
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
