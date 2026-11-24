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
