import assert from 'node:assert/strict'
import test from 'node:test'
import { adversarialVerify } from '../functions/verification.mjs'

const claim = '咖啡因会降低睡眠质量'
const support = (host, sentence = '研究表明咖啡因会降低睡眠质量。') => ({
  title: `${host} 研究`, url: `https://${host}/study`, snippet: sentence, evidenceLevel: 'L2',
})

test('adversarial verification passes only with independent, traceable support', () => {
  const result = adversarialVerify(claim, { sources: [support('a.example'), support('b.example')] })
  assert.equal(result.verdict, 'supported')
  assert.equal(result.rounds.length, 3)
  assert.equal(result.rounds.every((round) => round.status === 'pass'), true)
  assert.equal(result.supportingSources.length, 2)
})

test('a single source cannot pass the independence round', () => {
  const result = adversarialVerify(claim, { sources: [support('a.example')] })
  assert.equal(result.verdict, 'insufficient_evidence')
  assert.equal(result.rounds[1].status, 'fail')
})

test('local notes never count as external evidence', () => {
  const result = adversarialVerify(claim, { sources: [], localNotes: [{ path: 'a.md' }] })
  assert.equal(result.verdict, 'insufficient_provenance')
  assert.equal(result.notesIgnored, 1)
  assert.match(result.note, /本地笔记/)
})

test('a negated source is surfaced as conflict instead of being averaged away', () => {
  const result = adversarialVerify(claim, {
    sources: [support('a.example', '研究显示咖啡因不会降低睡眠质量。'), support('b.example')],
  })
  assert.equal(result.verdict, 'conflicted')
  assert.equal(result.conflictingSources.length, 1)
})

test('sources without http(s) snippets are discarded', () => {
  const result = adversarialVerify(claim, { sources: [{ url: 'javascript:alert(1)', snippet: claim }] })
  assert.equal(result.verdict, 'insufficient_provenance')
  assert.equal(result.sources.length, 0)
})