// S19/W14 证据抽屉后端：纯函数门禁，零网络零依赖。
// 关键纪律：没戳就说没戳；截断/低层级证据不能独撑；回放只列真实落账的动作。
import test from 'node:test'
import assert from 'node:assert/strict'
import { TRACE_LIMITS, autoVerifyPlan, explainTrace, rateLimit, runAutoVerify, traceDigest, traceEvidence } from '../functions/evidence-trace.mjs'
import { createVerifierContext, evidencePackageFrom, stampEvidence } from '../functions/verifier.mjs'

const CLAIM = '间隔重复能把长期保持率提高约三成'
const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60000).toISOString()

/** 用真的 verifier 会话造一条真戳，保证抽屉读的是实际落库的形状。 */
function realStamp(claim = CLAIM, verdict = 'supported') {
  const session = createVerifierContext({ modelTier: 'standard', now: at(10) })
  const pkg = evidencePackageFrom({
    claim,
    sources: [
      { id: 's1', url: 'https://journals.example.org/a', title: '间隔练习研究 A', level: 'L1', chars: 900 },
      { id: 's2', url: 'https://proceedings.example.org/b', title: '间隔练习研究 B', level: 'L1', chars: 1200 },
    ],
  })
  return stampEvidence(session, {
    claimId: pkg.claimId,
    claimKey: pkg.claimKey,
    claim: pkg.claim,
    verdict,
    sources: pkg.sources,
    atoms: pkg.atoms,
    rounds: [{ round: 1, name: '来源覆盖', status: 'pass' }, { round: 2, name: '独立来源一致性', status: 'pass' }, { round: 3, name: '引用完整性', status: 'pass' }],
    metrics: { confidence: 0.9 },
    at: at(10),
  })
}

const sourceEvent = (minutesAgo = 30, extra = {}, claimId = '') => ({
  type: 'evidence.linked',
  at: at(minutesAgo),
  actor: 'agent',
  payload: { claimId, evidenceId: extra.id || `e${minutesAgo}`, url: extra.url || `https://journals.example.org/paper-${minutesAgo}`, title: extra.title || `研究 ${minutesAgo}`, tier: extra.tier || 'L2', truncatedAt: extra.truncatedAt || 0, chars: extra.chars ?? 1400 },
})

test('a stamped claim reports verified with sources and a replayable chain', () => {
  const stamp = realStamp()
  const trace = traceEvidence({
    claim: CLAIM,
    claimId: stamp.claimId,
    now: NOW,
    messages: [{ id: 'a1', role: 'assistant', meta: { stamps: [stamp] } }],
    events: [
      { type: 'claim.created', at: at(40), actor: 'agent', payload: { claimId: stamp.claimId, claim: CLAIM } },
      sourceEvent(35, {}, stamp.claimId),
      sourceEvent(34, { id: 'e2', url: 'https://proceedings.example.org/b', title: '研究 B', tier: 'L1' }, stamp.claimId),
      { type: 'verification.stamped', at: at(10), actor: 'agent', payload: { claimId: stamp.claimId, verdict: 'supported', pass: true, sources: 2, atoms: 3, model: 'fake-1' } },
      { type: 'assembly.drafted', at: at(9), actor: 'agent', payload: { claimId: stamp.claimId, sections: 4, note: '按节注册证据' } },
    ],
  })
  assert.equal(trace.verdict, 'verified')
  assert.equal(trace.verified, true)
  assert.equal(trace.stamps.length, 1)
  assert.equal(trace.stamps[0].signatureOk, true, '真戳必须能通过自己的签名校验')
  assert.equal(trace.sources.length, 3, '同一个 URL 的戳来源与事件来源要并成一条')
  assert.ok(trace.sources.some((row) => row.url === 'https://journals.example.org/paper-35'))
  assert.ok(trace.replay.length >= 4)
  assert.equal(trace.replay[0].type, 'claim.created', '回放按时间正序')
  assert.ok(trace.replay.some((row) => row.type === 'verification.stamped' && /三轮都过/.test(row.why)))
  assert.deepEqual(trace.missingSteps, [])
  assert.match(explainTrace(trace), /\d+ 次通过/)
})

test('truncated or low-tier evidence can never be the sole support', () => {
  const trace = traceEvidence({
    claim: CLAIM,
    now: NOW,
    events: [
      sourceEvent(20, { tier: 'L0', truncatedAt: 4000, chars: 4000 }),
      sourceEvent(19, { tier: 'L1', chars: 80 }),
    ],
  })
  assert.equal(trace.verdict, 'sources_only')
  assert.equal(trace.eligibleSources, 0)
  assert.equal(trace.ineligibleSupport, true)
  assert.equal(trace.sources[0].truncated, true)
  assert.match(trace.note, /摘要或被截断/)
})

test('a claim with sources but no stamp is never presented as verified', () => {
  const trace = traceEvidence({ claim: CLAIM, now: NOW, events: [sourceEvent(15)] })
  assert.equal(trace.verified, false)
  assert.equal(trace.stamps.length, 0)
  assert.ok(trace.missingSteps.some((line) => /还没有查证戳/.test(line)))
  assert.match(trace.note, /有出处/)
})

test('a stamped-but-failed claim is reported as a hypothesis, not a fact', () => {
  const stamp = realStamp(CLAIM, 'insufficient_evidence')
  const trace = traceEvidence({ claim: CLAIM, claimId: stamp.claimId, now: NOW, messages: [{ role: 'assistant', meta: { stamps: [stamp] } }] })
  assert.equal(trace.verified, false)
  assert.equal(trace.verdict, 'verified_failed')
  assert.match(trace.note, /都没过/)
})

test('tampered stamps surface as a broken chain instead of silently passing', () => {
  const honest = realStamp(CLAIM, 'insufficient_evidence')
  // 篡改被签名覆盖的裁决字段：把「没过」改成「supported」，论断原文不动，保证仍能匹配上。
  const tampered = { ...honest, verdict: 'supported', pass: true }
  const stamp = honest
  const trace = traceEvidence({ claim: CLAIM, claimId: stamp.claimId, now: NOW, messages: [{ role: 'assistant', meta: { stamps: [tampered] } }] })
  assert.equal(trace.verdict, 'signature_broken')
  assert.equal(trace.verified, false)
  assert.equal(trace.stamps[0].signatureOk, false)
  assert.equal(traceDigest(trace).signatureBroken, 1)
  assert.match(trace.note, /签名链对不上/)
})

test('replay only lists whitelisted actions and ignores other claims', () => {
  const stamp = realStamp()
  const trace = traceEvidence({
    claim: CLAIM,
    claimId: stamp.claimId,
    conceptId: 'concept_spacing',
    now: NOW,
    messages: [{ role: 'assistant', meta: { stamps: [stamp] } }],
    events: [
      { type: 'answer.graded', at: at(5), actor: 'user', payload: { correct: true } },
      { type: 'model.completed', at: at(6), actor: 'agent', payload: { chars: 900 } },
      { type: 'ui.regen.needs_reverify', at: at(4), actor: 'agent', payload: { conceptId: 'concept_spacing', note: '新增了 1 条事实原子' } },
      { type: 'verification.stamped', at: at(3), actor: 'agent', payload: { claimId: 'clm_other', verdict: 'supported', pass: true } },
      { type: 'learning.observation', at: at(2), actor: 'user', payload: { conceptId: 'concept_spacing', countsForMastery: true } },
    ],
  })
  const types = trace.replay.map((row) => row.type)
  assert.ok(!types.includes('model.completed'), '非链路事件不进回放')
  assert.ok(!types.includes('answer.graded'), '未列入白名单的事件不进回放')
  assert.ok(types.includes('ui.regen.needs_reverify'), '按概念对得上的动作要进回放')
  assert.ok(types.includes('learning.observation'))
  assert.ok(!types.includes('verification.stamped'), '别人论断的戳不能被挂到这条链上')
})

test('events outside the replay window are dropped', () => {
  const old = { type: 'assembly.blocked', at: new Date(NOW - (TRACE_LIMITS.windowHours + 5) * 3600000).toISOString(), actor: 'agent', payload: { claim: CLAIM, reason: '证据不足' } }
  const trace = traceEvidence({ claim: CLAIM, now: NOW, events: [old] })
  assert.equal(trace.replay.length, 0)
  assert.ok(trace.missingSteps.some((line) => /决策回放为空/.test(line)))
})

test('the stamp store dedupes the same stamp across message, event and request', () => {
  const stamp = realStamp()
  const trace = traceEvidence({
    claim: CLAIM,
    claimId: stamp.claimId,
    now: NOW,
    messages: [{ role: 'assistant', meta: { stamps: [stamp] } }],
    inline: [stamp],
    events: [{ type: 'verification.stamped', at: at(10), actor: 'agent', payload: { stamp, claimId: stamp.claimId, verdict: 'supported', pass: true } }],
  })
  assert.equal(trace.stamps.length, 1)
})

/* --------------------------- 限流 --------------------------- */

test('a stamp for another sentence is adjacent, never this claim\'s verification', () => {
  const stamp = realStamp('另一句被核过的话')
  const trace = traceEvidence({
    claim: CLAIM,
    now: NOW,
    messages: [{ role: 'assistant', meta: { stamps: [stamp] } }],
    stamps: [stamp],
    evidence: [{ id: 'ex', url: 'https://x.example.org/e', title: 'E', tier: 'L2', chars: 900 }],
  })
  assert.equal(trace.stamps.length, 0, '别句的戳不能算到本句头上')
  assert.equal(trace.verified, false)
  assert.equal(trace.adjacentStamps.length, 1)
  assert.equal(trace.adjacentStamps[0].signatureOk, true)
  assert.ok(trace.missingSteps.some((line) => /核的是别的句子/.test(line)))
})

test('the adjacent list stays empty once this claim has its own stamp', () => {
  const stamp = realStamp()
  const trace = traceEvidence({ claim: CLAIM, claimId: stamp.claimId, now: NOW, messages: [{ role: 'assistant', meta: { stamps: [stamp] } }] })
  assert.equal(trace.stamps.length, 1)
  assert.deepEqual(trace.adjacentStamps, [])
})

test('sources recorded inside a stamp still show up in the drawer', () => {
  const stamp = realStamp()
  const trace = traceEvidence({ claim: CLAIM, claimId: stamp.claimId, now: NOW, messages: [{ role: 'assistant', meta: { stamps: [stamp] } }] })
  assert.equal(trace.sources.length, 2, '戳里落的来源必须列出来')
  assert.ok(trace.sources.every((row) => row.url.startsWith('https://')))
  assert.ok(!trace.missingSteps.some((line) => /没有任何可点开的来源/.test(line)))
})

/* ---------------- 交付前自动盖戳 ---------------- */

const EV = [{ id: 'e1', url: 'https://x.example.org/a', title: '校内问卷', tier: 'L2', fullText: '本学期发放问卷 300 份，实际回收 246 份，回收率 82%，有效样本 240 例。' }]
const SECTIONS = [{ title: '回收率', claims: [{ text: '问卷回收率 82%，样本 240 例', evidence: ['e1'] }] }]

test('autoVerifyPlan pairs claims with the evidence they cite', () => {
  const plan = autoVerifyPlan({ sections: SECTIONS, evidence: EV })
  assert.equal(plan.pending.length, 1)
  assert.equal(plan.pending[0].sources[0].id, 'e1')
  assert.deepEqual(plan.skipped, [])
})

test('claims without source text are skipped, never faked', () => {
  const plan = autoVerifyPlan({
    sections: [{ claims: [{ text: '一句没有来源的断言', evidence: ['missing'] }, { text: '另一句裸断言' }] }],
    evidence: [],
  })
  assert.equal(plan.pending.length, 0)
  assert.deepEqual(plan.skipped.map((row) => row.reason), ['no_source_text', 'no_source_text'])
})

test('already-passed stamps are not re-stamped', () => {
  const stamp = realStamp()
  const plan = autoVerifyPlan({
    sections: [{ claims: [{ text: CLAIM, claimId: stamp.claimId }] }],
    evidence: [{ id: 'e9', claim: CLAIM, fullText: '间隔重复组的长期保持率约 82%。', tier: 'L1' }],
    stamps: [{ ...stamp, pass: true }],
  })
  assert.equal(plan.pending.length, 0, '已有通过的戳就不重复盖')
})

test('the pending list is capped and the rest is reported', () => {
  const sections = [{ claims: Array.from({ length: 20 }, (_, index) => ({ text: `结论第 ${index + 1} 条带 8${index}% 的数字`, evidence: ['e1'] })) }]
  const plan = autoVerifyPlan({ sections, evidence: EV, cap: 6 })
  assert.equal(plan.pending.length, 6)
  assert.ok(plan.skipped.some((row) => row.reason === 'over_cap'))
})

test('runAutoVerify produces signature-valid stamps and never throws', async () => {
  const verification = await import('../functions/verification.mjs')
  const out = await runAutoVerify({ sections: [{ claims: [{ text: '回收率 82%，样本 240 例', evidence: ['e1'] }] }], evidence: EV }, { runVerification: verification.adversarialVerify })
  assert.equal(out.stamps.length, 1)
  const { verifyStampSignature } = await import('../functions/verifier.mjs')
  assert.equal(verifyStampSignature(out.stamps[0]).ok, true, '自动盖的戳必须自证签名')
  assert.equal(typeof out.stamps[0].verdict, 'string')
  const noVerifier = await runAutoVerify({ sections: SECTIONS, evidence: EV }, {})
  assert.equal(noVerifier.stamps.length, 0)
  assert.ok(noVerifier.failures.every((row) => row.reason === 'no_verifier'))
  const broken = await runAutoVerify({ sections: SECTIONS, evidence: EV }, { runVerification: () => { throw new Error('boom') } })
  assert.equal(broken.stamps.length, 0)
  assert.equal(broken.failures.length, 1, '单条核验抛错只进 failures，不炸整批')
})

test('autoVerifyPlan survives garbage', () => {
  for (const junk of [null, undefined, 'x', [], { sections: 'nope', evidence: 5, stamps: {} }]) {
    const plan = autoVerifyPlan(junk)
    assert.deepEqual(plan.pending, [])
    assert.ok(Array.isArray(plan.skipped))
  }
})

test('rate limiting downgrades with a reason instead of throwing', () => {
  let state = null
  const results = []
  for (let index = 0; index < TRACE_LIMITS.rateMax + 3; index += 1) {
    const out = rateLimit(state, { now: NOW, max: 4, windowMs: 60000 })
    state = out.state
    results.push(out)
  }
  assert.deepEqual(results.slice(0, 4).map((item) => item.allowed), [true, true, true, true])
  assert.equal(results[4].allowed, false)
  assert.equal(results[4].remaining, 0)
  assert.ok(results[4].retryAfterMs > 0 && results[4].retryAfterMs <= 60000)
  assert.match(results[4].reason, /每分钟 4 次/)
  assert.equal(results[6].state.deniedTotal, 3, '超限次数要能被站长看见')
  const afterWindow = rateLimit(state, { now: NOW + 61000, max: 4 })
  assert.equal(afterWindow.allowed, true, '窗口过后自动恢复，不需要人工解锁')
})

test('rate limit survives garbage state', () => {
  for (const junk of [null, undefined, 'x', 42, [], { count: 'lots', windowStart: 'now' }]) {
    const out = rateLimit(junk, { now: NOW, max: 2 })
    assert.equal(typeof out.allowed, 'boolean')
    assert.ok(Number.isFinite(out.state.count) && Number.isFinite(out.state.windowStart))
  }
})

/* --------------------------- 脏输入 --------------------------- */

test('dirty inputs never throw and never invent evidence', () => {
  for (const junk of [null, undefined, 0, 'x', [], {}, { claim: null, events: 'nope', messages: 5, stamps: {} }]) {
    const trace = traceEvidence(junk)
    assert.equal(trace.version, 1)
    assert.deepEqual(trace.sources, [])
    assert.deepEqual(trace.stamps, [])
    assert.deepEqual(trace.replay, [])
    assert.ok(['no_claim', 'no_evidence'].includes(trace.verdict))
    assert.ok(trace.missingSteps.length >= 1)
    assert.ok(typeof trace.note === 'string' && trace.note.length > 4)
  }
})

test('oversized and hostile payloads are bounded', () => {
  const trace = traceEvidence({
    claim: CLAIM,
    now: NOW,
    events: Array.from({ length: 5000 }, (_, index) => sourceEvent(index + 1, { url: `https://x.example.org/${index}` })),
    messages: [{ role: 'assistant', meta: { stamps: Array.from({ length: 500 }, () => realStamp()) } }],
    blockEvidence: Array.from({ length: 400 }, (_, index) => `来源 ${index}`),
  })
  assert.ok(trace.sources.length <= TRACE_LIMITS.sources)
  assert.ok(trace.stamps.length <= TRACE_LIMITS.stamps)
  assert.ok(trace.replay.length <= TRACE_LIMITS.replay)
})

test('block evidence strings join the source list', () => {
  const trace = traceEvidence({ claim: CLAIM, now: NOW, blockEvidence: ['校内问卷 2026-05', { id: 'art-9', url: 'https://x.example.org/q', title: '班级台账', tier: 'L2', chars: 800 }] })
  assert.equal(trace.sources.length, 2)
  assert.ok(trace.sources.some((item) => item.id === 'art-9'))
})

test('same input gives byte-identical output', () => {
  const stamp = realStamp()
  const input = { claim: CLAIM, claimId: stamp.claimId, conceptId: 'c1', now: NOW, messages: [{ role: 'assistant', meta: { stamps: [stamp] } }], events: [sourceEvent(3), { type: 'verification.stamped', at: at(2), actor: 'agent', payload: { claimId: stamp.claimId, verdict: 'supported', pass: true } }] }
  assert.deepEqual(traceEvidence(input), traceEvidence(JSON.parse(JSON.stringify(input))))
  assert.deepEqual(traceDigest(traceEvidence(input)), traceDigest(traceEvidence(input)))
})
