import assert from 'node:assert/strict'
import { createOutputNode } from '../app/src/lib/canvas-graph.js'

const existing = [{ id: 'a', title: '已有', body: '', kind: 'text', x: 0, y: 0, w: 224 }]
const node = createOutputNode(existing, { title: '专家组结论', body: '保留证据链。' }, { id: () => 'new', now: () => '2026-11-24T00:00:00.000Z' })
assert.equal(node.kind, 'text')
assert.equal(node.title, '专家组结论')
assert.equal(node.body, '保留证据链。')
assert.equal(node.w, 224)
assert.equal(node.x, 244)
assert.equal(node.y, 0)
assert.equal(node.createdAt, '2026-11-24T00:00:00.000Z')
assert.equal(createOutputNode([], { title: '专家组输出' }).title, '专家组输出')
assert.equal(createOutputNode([], { body: '' }), null)
console.log('team-output: ok')

{
  const { buildSupervisorSynthesisPrompt } = await import('../functions/teamchat.mjs')
  const prompt = buildSupervisorSynthesisPrompt({
    supervisor: { name: '大总管' },
    message: '整理三份资料',
    plan: { reason: '并行' },
    results: [{
      teamName: 'A 组', memberNames: ['甲'], task: '查资料', synthesis: '结论见 https://example.org/a',
      links: [{ url: 'https://example.org/a', ok: false, status: 404, reason: '' }],
    }],
  })
  assert.match(prompt, /链接实测：https:\/\/example\.org\/a → 不可达\(404\)/)
  assert.match(prompt, /不可达」的链接不得作为依据引用/)
  console.log('supervisor link verdict block ok')
}
