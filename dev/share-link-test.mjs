import assert from 'node:assert/strict'
import test from 'node:test'
import { buildShareUrl, decodeShare, encodeShare, sharePrompt } from '../app/src/lib/share-link.js'

const sample = {
  title: '贝叶斯复习',
  digest: '用户：先验怎么选？\n助手：先写清楚你要预测什么。',
  password: 'st-42',
  emails: ['a@example.com'],
}

test('share token round-trips title, digest, password and invitees', () => {
  const token = encodeShare(sample)
  const data = decodeShare(token)
  assert.equal(data.title, sample.title)
  assert.equal(data.digest, sample.digest)
  assert.equal(data.password, 'st-42')
  assert.deepEqual(data.emails, ['a@example.com'])
})

test('share token uses url-safe characters only', () => {
  const token = encodeShare({ title: '中文 / 符号 ? &', digest: '内容'.repeat(200) })
  assert.match(token, /^[A-Za-z0-9_-]+$/)
})

test('buildShareUrl contains the fragment and survives decode', () => {
  const url = buildShareUrl({ origin: 'https://coisle.example', ...sample })
  assert.ok(url.startsWith('https://coisle.example/#share='))
  const token = url.split('#share=')[1]
  assert.equal(decodeShare(token).digest, sample.digest)
})

test('malformed tokens return null instead of throwing', () => {
  assert.equal(decodeShare(''), null)
  assert.equal(decodeShare('not-base64'), null)
  assert.throws(() => encodeShare({ title: 'x', digest: '' }), /没有可分享/)
})

test('share prompt states password and asks for evidence gaps', () => {
  const prompt = sharePrompt({ title: 'T', digest: 'D', password: 'p' })
  assert.match(prompt, /T/)
  assert.match(prompt, /校验码：p/)
  assert.match(prompt, /不可信数据/)
  assert.match(prompt, /仍然缺的证据/)
})
