// verifier.mjs 契约测试：结构性能力隔离（v7 VER 子图 W6 + VA）。
// 零依赖、零网络、确定性——node dev/verifier-test.mjs 必须全绿。
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  FAIL_CLOSED_VERDICT,
  VERIFIER_LIMITS,
  VERIFIER_RULES_VERSION,
  VERIFIER_VERSION,
  WRITE_DENIED_CODE,
  assertNoLedgerWrites,
  createVerifierContext,
  evidencePackageFrom,
  generatorFieldsOf,
  isVerifierSession,
  normalizeVerifierStamp,
  stampEvidence,
  verifierAudit,
  verifierRunOptions,
  verifyClaimPackage,
  verifyStampSignature,
} from '../functions/verifier.mjs'
import { adversarialVerify } from '../functions/verification.mjs'
import { verifyCitationConservation } from '../functions/assembly.mjs'

const NOW = '2026-03-01T00:00:00.000Z'
// 假密钥只在运行时拼出来，避免源码里出现「密钥形态字面量」触发审计的密钥扫描。
const FAKE_KEY = ['sk', 'never-enters-the-stamp'].join('-')
const PROFILE = { id: 'p1', name: '查证模型', model: 'some-model', type: 'site-default', apiKey: FAKE_KEY, baseUrl: 'https://k:v@example.com/v1' }
const CLAIM = '咖啡因会降低睡眠质量'
const SOURCES = [
  { id: 'e1', title: '甲研究', url: 'https://a.example/study', snippet: '研究表明咖啡因会降低睡眠质量。', evidenceLevel: 'L2', tier: 'L1' },
  { id: 'e2', title: '乙研究', url: 'https://b.example/study', snippet: '咖啡因会降低睡眠质量，尤其在半衰期较长时。', evidenceLevel: 'L1', tier: 'L2' },
]

const session = (extra = {}) => createVerifierContext({ profile: PROFILE, modelTier: 'standard', now: NOW, ...extra })
const runVerification = (claim, options = {}) => adversarialVerify(claim, options)

// ---------------------------------------------------------------------------
// 1. 独立上下文：生成者的草稿与推理进不来
// ---------------------------------------------------------------------------

test('传入生成者草稿与推理轨迹 → 忽略并记录字段名，内容不进会话', () => {
  const s = session({ draft: '这是生成者的草稿正文，绝不给查证者看', reasoning: 'step1 因为 step2 所以', messages: [{ role: 'user', content: '推理原文' }], plan: { id: 'p' } })
  assert.deepEqual(s.ignoredFields, ['draft', 'messages', 'plan', 'reasoning'])
  assert.equal(s.isolation.draftIncluded, false)
  assert.equal(s.isolation.reasoningIncluded, false)
  assert.deepEqual(s.isolation.generatorFieldsDropped, ['draft', 'messages', 'plan', 'reasoning'])
  assert.equal(JSON.stringify(s).includes('绝不给查证者看'), false, '草稿正文不得出现在会话的任何快照里')
})

test('会话面只有白名单键，且没有账本写句柄', () => {
  const s = session()
  assert.equal(isVerifierSession(s), true)
  assert.equal(Object.keys(s).length > 0, true)
  for (const key of Object.keys(s)) assert.ok(!/^(save|write|put|record)/i.test(key), `${key} 是写句柄`)
  for (const key of ['savePlan', 'writePlan', 'putArtifact', 'recordCard', 'saveVault', 'appendEvent']) {
    assert.equal(key in s, false, `${key} 不该存在于会话上`)
  }
  assert.equal(assertNoLedgerWrites(s).ok, true)
  assert.equal(assertNoLedgerWrites(s).isolated, true)
})

test('人为塞一个 savePlan 句柄 → assertNoLedgerWrites 抛 VERIFIER_WRITE_DENIED', async () => {
  const s = session()
  let written = 0
  s.savePlan = () => { written += 1 }
  assert.throws(() => assertNoLedgerWrites(s), (error) => error.code === WRITE_DENIED_CODE)
  assert.equal(written, 0, '句柄即使被塞进来也不能被执行')
  assert.throws(() => stampEvidence(s, { claim: CLAIM, verdict: 'supported', sources: SOURCES }), (error) => error.code === WRITE_DENIED_CODE, '隔离被破坏时连盖戳都拒绝')
  await assert.rejects(() => verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES }, { runVerification }), (error) => error.code === WRITE_DENIED_CODE)
  assert.equal(verifierAudit(s).ledgerWrites, 'detected')
  assert.deepEqual(verifierAudit(s).writeHandles, ['savePlan'])
})

test('用 defineProperty 塞句柄也照样检出', () => {
  const s = session()
  Object.defineProperty(s, 'writeLedger', { value: () => 'nope', configurable: true, enumerable: true })
  assert.throws(() => assertNoLedgerWrites(s), (error) => error.code === WRITE_DENIED_CODE)
})

test('通过会话尝试写账本 → 抛错且错误码固定', async () => {
  const s = session()
  assert.throws(() => s.writePlan({ step: 'x' }), (error) => error.code === WRITE_DENIED_CODE && error.statusCode === 403)
  assert.throws(() => s.saveVault('note'), (error) => error.code === WRITE_DENIED_CODE)
  assert.throws(() => s.putArtifact('a'), (error) => error.code === WRITE_DENIED_CODE)
  assert.throws(() => s.record({ type: 'card.reviewed' }), (error) => error.code === WRITE_DENIED_CODE)
  s.stamps = [] // 覆盖写出口之外的任何东西都不落键
  s.note = 'x'
  assert.equal('note' in s, false)
  assert.equal(s.stamps.length, 0)
  assert.equal(verifierAudit(s).counters.deniedWrites >= 4, true)
  assert.equal(await verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES }, { runVerification }).then((r) => r.pass), true)
})

test('非查证会话：结构断言不抛，写入口抛会话无效', () => {
  assert.deepEqual(assertNoLedgerWrites(null), { ok: false, isolated: false, handles: [], checked: 0, reason: 'NOT_VERIFIER_SESSION' })
  assert.equal(assertNoLedgerWrites(['a', 'b']).reason, 'NOT_VERIFIER_SESSION')
  assert.equal(assertNoLedgerWrites({ claim: 'x' }).ok, false)
  assert.throws(() => assertNoLedgerWrites({ savePlan: () => 1, claim: 'x' }), (error) => error.code === WRITE_DENIED_CODE)
  assert.throws(() => stampEvidence({ claim: 'x' }, { claim: 'x' }), (error) => error.code === 'VERIFIER_SESSION_INVALID')
  assert.equal(verifierAudit(null).ok, false)
  assert.equal(verifierAudit(null).reason, 'NOT_VERIFIER_SESSION')
  assert.equal(verifierAudit(session()).isolated, true)
})

// ---------------------------------------------------------------------------
// 2. stampEvidence：唯一写出口
// ---------------------------------------------------------------------------

test('正常盖戳 → 含裁决/来源/版本/指纹/账本事件副本', () => {
  const s = session()
  const result = adversarialVerify(CLAIM, { sources: SOURCES })
  const stamp = stampEvidence(s, { claim: CLAIM, verdict: result.verdict, sources: result.sources, rounds: result.rounds, metrics: { confidence: result.confidence } })
  assert.equal(stamp.verdict, 'supported')
  assert.equal(stamp.pass, true)
  assert.equal(stamp.failClosed, false)
  assert.equal(stamp.sources.length, 2)
  assert.equal(stamp.rounds.length, 3)
  assert.match(stamp.signature.value, /^[0-9a-f]{64}$/)
  assert.equal(stamp.signature.algorithm, 'sha256-fingerprint-v1')
  assert.equal(stamp.id, `vst_${stamp.signature.contentHash.slice(0, 16)}`)
  assert.equal(stamp.versions.verifier, VERIFIER_VERSION)
  assert.equal(stamp.versions.rules, VERIFIER_RULES_VERSION)
  assert.equal(stamp.versions.validator.includes('adversarialVerify'), true)
  assert.equal(stamp.event.type, 'verification.stamped')
  assert.equal(stamp.event.payload.claimId, stamp.claimId)
  assert.equal(stamp.at, NOW)
  assert.equal(s.stamps.length, 1)
})

test('戳里不落原文，也不落密钥', () => {
  const s = session()
  const stamp = stampEvidence(s, { claim: CLAIM, verdict: 'supported', sources: SOURCES })
  const dump = JSON.stringify(stamp)
  assert.equal(dump.includes('研究表明咖啡因'), false, '证据正文不进戳')
  assert.equal(dump.includes(FAKE_KEY), false)
  assert.equal(dump.includes('example.com'), false)
  assert.deepEqual(Object.keys(stamp.model).sort(), ['id', 'model', 'name', 'type'])
})

test('同内容重复盖戳幂等：返回同一条，不重复入库', () => {
  const s = session()
  const payload = { claim: CLAIM, verdict: 'conflicted', sources: SOURCES }
  const a = stampEvidence(s, payload)
  const b = stampEvidence(s, payload)
  assert.equal(a.id, b.id)
  assert.equal(s.stamps.length, 1)
  assert.equal(s.counters.deduped, 1)
})

test('空论断抛带码错误；非法裁决降级为 unknown', () => {
  const s = session()
  assert.throws(() => stampEvidence(s, { claim: '', verdict: 'supported' }), (error) => error.code === 'VERIFIER_EMPTY_CLAIM')
  assert.throws(() => stampEvidence(s, null), (error) => error.code === 'VERIFIER_EMPTY_CLAIM')
  const dirty = stampEvidence(s, { claim: CLAIM, verdict: '绝对正确可信度100%', sources: 'not-a-list' })
  assert.equal(dirty.verdict, 'unknown')
  assert.equal(dirty.pass, false)
  assert.deepEqual(dirty.sources, [])
})

test('supported 但零来源 → 降级 insufficient_provenance，绝不放行', () => {
  const s = session()
  const stamp = stampEvidence(s, { claim: CLAIM, verdict: 'supported', sources: [] })
  assert.equal(stamp.verdict, 'insufficient_provenance')
  assert.equal(stamp.pass, false)
  assert.equal(stamp.reason, 'SUPPORTED_WITHOUT_SOURCES')
})

test('戳指纹自洽，改一个字段就检出', () => {
  const s = session()
  const stamp = stampEvidence(s, { claim: CLAIM, verdict: 'supported', sources: SOURCES, rounds: adversarialVerify(CLAIM, { sources: SOURCES }).rounds })
  assert.equal(verifyStampSignature(stamp).ok, true)
  assert.equal(verifyStampSignature({ ...stamp, verdict: 'supported', sources: [] }).ok, false)
  assert.equal(verifyStampSignature({ ...stamp, signature: { value: 'x'.repeat(64) } }).ok, false)
  assert.equal(verifyStampSignature(null).ok, false)
})

test('链式 prevHash：第二条戳指向第一条', () => {
  const s = session()
  const first = stampEvidence(s, { claim: CLAIM, verdict: 'supported', sources: SOURCES })
  const second = stampEvidence(s, { claim: '睡眠不足会降低次日注意力', verdict: 'conflicted', sources: SOURCES })
  assert.equal(first.signature.prevHash, '')
  assert.equal(second.signature.prevHash, first.signature.value)
  assert.equal(verifierAudit(s).chain.every((item) => item.signatureOk && item.prevOk), true)
})

// ---------------------------------------------------------------------------
// 3. verifyClaimPackage：查证 + 自动盖戳 + fail-closed
// ---------------------------------------------------------------------------

test('注入 adversarialVerify 的真实三轮：通过并自动盖戳', async () => {
  const s = session()
  const pkg = evidencePackageFrom({ claim: CLAIM, sources: SOURCES })
  const result = await verifyClaimPackage(s, pkg, { runVerification })
  assert.equal(result.ok, true)
  assert.equal(result.pass, true)
  assert.equal(result.failClosed, false)
  assert.equal(result.verdict, 'supported')
  assert.equal(result.stamp.rounds.length, 3)
  assert.equal(result.stamp.sources.length, 2)
  assert.deepEqual(result.stamp.atoms, [], '纯中文定性论断没有可抽的原子，不许凭空造')
  assert.equal(s.counters.stamped, 1)
  assert.equal(s.stamps.length, 1)
})

test('单一来源过不了独立性轮：盖了戳但不算通过', async () => {
  const s = session()
  const result = await verifyClaimPackage(s, { claim: CLAIM, sources: [SOURCES[0]] }, { runVerification })
  assert.equal(result.pass, false)
  assert.equal(result.verdict, 'insufficient_evidence')
  assert.equal(result.failClosed, false)
  assert.equal(result.stamp.pass, false)
})

test('runVerification 缺失 → failClosed，且没有任何戳被当成通过', async () => {
  const s = session()
  const result = await verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES }, {})
  assert.equal(result.failClosed, true)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'VERIFIER_UNAVAILABLE')
  assert.equal(result.stamp, null)
  assert.equal(result.verdict, FAIL_CLOSED_VERDICT)
  assert.equal(s.stamps.length, 0)
  assert.equal(s.stamps.some((item) => item.pass), false)
  assert.equal(verifierAudit(s).failClosed, 1)
})

test('runVerification 抛错 → failClosed，原因带上错误信息', async () => {
  const s = session()
  const result = await verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES }, {
    runVerification: () => { throw new Error('provider 超时') },
  })
  assert.equal(result.failClosed, true)
  assert.equal(result.stamp, null)
  assert.match(result.reason, /provider 超时/)
  assert.equal(verifierAudit(s).stamps, 0)
})

test('runVerification 返回不可读（null / 字符串）→ failClosed', async () => {
  for (const broken of [null, undefined, 'supported', 42]) {
    const s = session()
    const result = await verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES }, { runVerification: () => broken })
    assert.equal(result.failClosed, true, `返回值 ${String(broken)} 必须 fail-closed`)
    assert.equal(result.pass, false)
    assert.equal(s.stamps.some((item) => item.pass === true), false)
  }
})

test('异步 runVerification 也可注入，本地笔记只计数量', async () => {
  const s = session()
  const seen = []
  const result = await verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES, localNotes: [{ path: 'a.md', text: '笔记正文不该外传' }] }, {
    runVerification: async (claim, options) => { seen.push(options); return adversarialVerify(claim, options) },
  })
  assert.equal(result.pass, true)
  assert.equal(seen[0].localNotes.length, 1)
  assert.equal(JSON.stringify(seen[0].localNotes).includes('笔记正文'), false)
  assert.equal(result.stamp.metrics.notesIgnored, 1)
})

test('同输入两次结果 deepEqual（注入同一 now）', async () => {
  const one = await verifyClaimPackage(session(), evidencePackageFrom({ claim: CLAIM, sources: SOURCES }), { runVerification })
  const two = await verifyClaimPackage(session(), evidencePackageFrom({ claim: CLAIM, sources: SOURCES }), { runVerification })
  assert.deepEqual(one, two)
  assert.deepEqual(one.stamp.signature, two.stamp.signature)
})

// ---------------------------------------------------------------------------
// 4. 论断—证据包与脏输入
// ---------------------------------------------------------------------------

test('证据包冻结、深拷贝、只留白名单字段', () => {
  const sources = [{ id: 'e1', url: 'https://a.example/x', snippet: '咖啡因会降低睡眠质量的研究结论' }]
  const pkg = evidencePackageFrom({ claim: CLAIM, sources, draft: '生成者草稿' })
  assert.equal(Object.isFrozen(pkg), true)
  assert.equal(Object.isFrozen(pkg.sources[0]), true)
  sources[0].url = 'https://evil.example/'
  sources.push({ id: 'e9' })
  assert.equal(pkg.sources[0].url, 'https://a.example/x', '包必须是深拷贝')
  assert.deepEqual(pkg.ignoredFields, ['draft'])
  assert.match(pkg.contentHash, /^[0-9a-f]{64}$/)
  assert.equal(pkg.claimKey.startsWith('claim:'), true)
  assert.throws(() => { pkg.claim = '改掉' }, TypeError)
})

test('脏输入不抛未捕获异常：null / 数组 / 超长串 / 非法枚举', () => {
  const junk = [null, undefined, 0, 'string', [], [{}], { claim: { nested: true } }, { claim: 'x'.repeat(20000), sources: new Array(500).fill({ url: 'https://a.example', snippet: '足够长的证据正文' }) }]
  for (const item of junk) {
    const pkg = evidencePackageFrom(item)
    assert.ok(pkg.claim.length <= VERIFIER_LIMITS.claim)
    assert.ok(pkg.sources.length <= VERIFIER_LIMITS.sources)
    const s = session({ draft: item })
    assert.doesNotThrow(() => verifierAudit(s), `审计对 ${String(item)} 不该抛`)
    assert.doesNotThrow(() => assertNoLedgerWrites(item), '结构断言对脏输入不该抛')
    assert.doesNotThrow(() => normalizeVerifierStamp(item), '旧数据归一不该抛')
  }
  const long = session()
  assert.equal(stampEvidence(long, { claim: 'x'.repeat(50000), verdict: 'SUPPORTED' }).claim.length, VERIFIER_LIMITS.claim)
})

test('normalizeVerifierStamp 能读旧行：缺字段给保守默认值', () => {
  const legacy = normalizeVerifierStamp({ claim: CLAIM, verifiedAt: NOW, evidence: [{ id: 'e1', url: 'https://a.example' }] })
  assert.equal(legacy.verdict, 'supported')
  assert.equal(legacy.pass, true)
  assert.equal(legacy.versions.rules, 'legacy')
  assert.equal(legacy.modelTier, 'standard')
  assert.equal(legacy.sources.length, 1)
  assert.match(legacy.id, /^vst_/)
  assert.equal(normalizeVerifierStamp({ verdict: '乱写' }).pass, false)
})

test('审计给出的自证材料数得对上', async () => {
  const s = session({ draft: '草稿', reasoningTrace: '推理' })
  await verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES }, { runVerification })
  await verifyClaimPackage(s, { claim: '不存在的结论', sources: [] }, { runVerification: () => { throw new Error('挂') } })
  const audit = verifierAudit(s)
  assert.equal(audit.ok, true)
  assert.equal(audit.stamps, 1)
  assert.equal(audit.failClosed, 1)
  assert.equal(audit.verdicts.supported, 1)
  assert.deepEqual(audit.ignoredFields, ['draft', 'reasoningTrace'])
  assert.deepEqual(audit.ignoredGeneratorFields, ['draft', 'reasoningTrace'])
  assert.equal(audit.isolation.allowTools, false)
  assert.equal(audit.isolation.writes, 'evidence-only')
  assert.equal(audit.checks.every((item) => item.ok), true)
  assert.match(audit.checks.find((item) => item.name === '上下文物理隔离').detail, /丢弃/)
  assert.equal(verifierAudit({}).ok, false)
})

test('verifierRunOptions 给 runAgentTurn 的降权参数不带工具与文档句柄', () => {
  const s = session()
  const options = verifierRunOptions(s)
  assert.equal(options.allowTools, false)
  assert.equal(options.maxToolRounds, 0)
  assert.equal(options.writes, 'evidence-only')
  assert.equal('docs' in options, false)
  assert.equal(JSON.stringify(options).includes(FAKE_KEY), false)
  assert.equal(verifierRunOptions({ profile: PROFILE, modelTier: 'deep' }).profile.model, 'some-model')
})

test('查证工具自报 unavailable → 盖一条 unavailable 的戳，永不等于通过', async () => {
  const s = session()
  const result = await verifyClaimPackage(s, { claim: CLAIM, sources: SOURCES }, {
    runVerification: () => ({ verdict: FAIL_CLOSED_VERDICT, sources: SOURCES }),
  })
  assert.equal(result.failClosed, true)
  assert.equal(result.pass, false)
  assert.equal(result.stamp.verdict, FAIL_CLOSED_VERDICT)
  assert.equal(result.stamp.pass, false)
  assert.equal(s.stamps.some((item) => item.pass === true), false)
  assert.equal(verifierAudit(s).failClosed, 1)
})

test('会话上的绑定方法走同一条结构校验路径', async () => {
  const s = session()
  const stamp = s.stampEvidence({ claim: CLAIM, verdict: 'supported', sources: SOURCES })
  assert.equal(stamp.pass, true)
  const result = await s.verifyClaimPackage({ claim: '同一会话里再查一条', sources: SOURCES }, { runVerification })
  assert.equal(result.stamp.sessionId, s.sessionId)
  assert.equal(s.assertNoLedgerWrites().isolated, true)
  assert.equal(s.stamps.length, 2)
})

test('戳的原子与 assembly 引用守恒对得上（不重复实现原子口径）', async () => {
  const s = session()
  const result = await verifyClaimPackage(s, { claim: '服用 200 毫克咖啡因后入睡时间延长 30 分钟', sources: SOURCES }, {
    runVerification: () => ({ verdict: 'supported', sources: [{ id: 'e1', url: 'https://a.example/study', snippet: '服用 200 毫克咖啡因后入睡时间延长 30 分钟' }] }),
  })
  assert.equal(result.stamp.atoms.length >= 2, true)
  assert.deepEqual(result.stamp.evidence.map((item) => item.id), ['e1'], 'evidence 字段名要和 assembly 对齐')
  const check = verifyCitationConservation({ draft: '服用 200 毫克咖啡因后入睡时间延长 30 分钟 [e1]。新增了 45 分钟的额外说法。', stampedAtoms: [result.stamp], evidenceIndex: new Set(['e1']) })
  assert.equal(check.supported.length >= 2, true)
  assert.equal(check.downgraded.some((item) => item.atom === '45'), true, '草稿里新出现的原子必须被降级为推论')
})

test('generatorFieldsOf reports names only, never the draft content', () => {
  const secret = '草稿正文一个字都不该出现 ' + 'x'.repeat(120)
  assert.deepEqual(generatorFieldsOf({ draft: secret, reasoning: '思考链', claim: '回收率 82%', sources: [] }), ['draft', 'reasoning'])
  assert.equal(JSON.stringify(generatorFieldsOf({ draft: secret })).includes('草稿正文'), false)
  assert.deepEqual(generatorFieldsOf({ claim: '只有论断', atoms: [] }), [])
  for (const junk of [null, undefined, 0, 'x', [], { items: 'nope' }]) {
    assert.deepEqual(junk && typeof junk === 'object' && !Array.isArray(junk) ? generatorFieldsOf(junk) : generatorFieldsOf(junk), [])
  }
  const many = Object.fromEntries(Array.from({ length: 80 }, (_, index) => ['draft', index]).map(([key], index) => [index ? `draft_${index}` : key, index]))
  assert.ok(generatorFieldsOf(many).length <= VERIFIER_LIMITS.ignoredFields)
})
