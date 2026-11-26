import assert from 'node:assert/strict'
import test from 'node:test'
import { parseUiDocument, normalizeUiDocument, UI_PROTOCOL, validateBlocksForServer } from '../functions/ui-protocol.mjs'

const quiz = {
  type: 'quiz',
  items: [{
    question: 'p 值是什么？',
    options: [
      { text: '原假设为真的概率', correct: false, feedback: '不是' },
      { text: '数据在原假设下的反常程度', correct: true, feedback: '对' },
    ],
    kTag: 'K3',
  }],
}

test('valid document keeps blocks and strips quiz answers', () => {
  const { doc, dropped } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'prose', variant: 'intuition', md: '先看直觉' }, quiz],
  })
  assert.equal(doc.blocks.length, 2)
  const quizBlock = doc.blocks[1]
  assert.deepEqual(quizBlock.answers, [1])
  assert.equal(JSON.stringify(quizBlock).includes('"correct"'), false)
  assert.equal(dropped.length, 0)
})

test('unknown and invalid blocks are dropped without killing the document', () => {
  const { doc, dropped } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'script', code: 'alert(1)' }, { type: 'prose', md: '正文' }],
  })
  assert.equal(doc.blocks.length, 1)
  assert.equal(doc.blocks[0].type, 'prose')
  assert.equal(dropped[0].reason, 'unknown_type')
})

test('block count is capped', () => {
  const blocks = Array.from({ length: 10 }, (_, i) => ({ type: 'prose', md: `段落${i}` }))
  const { doc, dropped } = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks })
  assert.equal(doc.blocks.length, 6)
  assert.ok(dropped.some((item) => item.reason === 'over_limit'))
})

test('figure only accepts whitelisted shapes', () => {
  const { doc } = normalizeUiDocument({
    protocol: UI_PROTOCOL,
    blocks: [{ type: 'figure', shapes: [{ type: 'script', x: 1 }, { type: 'circle', cx: 10, cy: 10, r: 5 }] }],
  })
  assert.equal(doc.blocks[0].shapes.length, 1)
  assert.equal(doc.blocks[0].shapes[0].type, 'circle')
})

test('video requires a whitelisted host', () => {
  const bad = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks: [{ type: 'video', provider: 'youtube', id: 'x', url: 'https://evil.example/watch?v=x' }] })
  assert.equal(bad.doc, null)
  const good = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks: [{ type: 'video', provider: 'youtube', id: 'abc', url: 'https://www.youtube.com/watch?v=abc', checkpoints: [{ t: 10, ask: '这里为什么？' }] }] })
  assert.equal(good.doc.blocks[0].type, 'video')
  assert.equal(good.doc.blocks[0].checkpoints.length, 1)
})

test('parseUiDocument strips the fence and preserves surrounding text', () => {
  const source = `先给你一个直觉。\n\n\`\`\`coisle-ui\n${JSON.stringify({ protocol: UI_PROTOCOL, blocks: [{ type: 'prose', md: '正文' }] })}\n\`\`\`\n\n最后一句。`
  const { text, docs, dropped } = parseUiDocument(source)
  assert.equal(docs.length, 1)
  assert.equal(dropped.length, 0)
  assert.ok(text.includes('先给你一个直觉'))
  assert.ok(text.includes('最后一句'))
  assert.equal(text.includes('coisle-ui'), false)
})

test('bad JSON is dropped but text survives', () => {
  const source = '正文\n```coisle-ui\n{not json}\n```'
  const { text, docs, dropped } = parseUiDocument(source)
  assert.equal(docs.length, 0)
  assert.equal(dropped[0].reason, 'bad_json')
  assert.ok(text.includes('正文'))
})

test('server validation returns normalized doc and rejects garbage', () => {
  assert.equal(validateBlocksForServer([{ type: 'prose', md: 'x' }]).ok, true)
  assert.equal(validateBlocksForServer([]).ok, false)
})