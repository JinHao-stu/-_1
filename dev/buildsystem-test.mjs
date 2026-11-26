import assert from 'node:assert/strict'
import test from 'node:test'

// ai.js 顶部会读取浏览器环境；这里给出最小桩，便于在 Node 里验证提示词预算。
globalThis.window = { location: { search: '', pathname: '/', href: '' }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }
globalThis.localStorage = globalThis.window.localStorage
globalThis.document = { documentElement: { style: { setProperty() {} } }, querySelector: () => null, addEventListener() {} }

const { buildSystem, buildSystemBounded } = await import('../app/src/lib/ai.js')

const note = (i) => ({ title: `笔记${i}`, path: `n${i}.md`, tags: ['统计'], body: '内容'.repeat(200) })

test('default prompt keeps identity, protocols and notes', () => {
  const { system, manifest } = buildSystemBounded({ mode: 'guide', notes: [note(1), note(2)] })
  assert.ok(system.includes('你是 COISLE 共屿'))
  assert.ok(system.includes('coisle-cards'))
  assert.ok(system.includes('[[笔记1]]'))
  assert.equal(manifest.dropped.length, 0)
})

test('tight budget drops notes first but keeps must-keep rules', () => {
  const { system, manifest } = buildSystemBounded({ mode: 'guide', notes: [note(1), note(2), note(3)] }, { limitTokens: 40 })
  assert.ok(system.includes('你是 COISLE 共屿'))
  assert.ok(system.includes('coisle-cards'))
  assert.equal(system.includes('[[笔记1]]'), false)
  assert.ok(manifest.dropped.some((id) => id.startsWith('note:')))
})

test('buildSystem still returns a plain string', () => {
  const text = buildSystem({ mode: 'teach' })
  assert.equal(typeof text, 'string')
  assert.ok(text.includes('COISLE'))
})