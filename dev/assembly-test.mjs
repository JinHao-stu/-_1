/**
 * 组装层单测：零依赖、零网络，node dev/assembly-test.mjs 直接跑。
 * 重点覆盖三个漏洞的回归：截断/L0 证据不得独撑、未盖戳新原子降级为推论、
 * 冲突并列不平均；外加防御式归一化与确定性（同输入两次同结果）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_WINDOW_CHARS,
  EVIDENCE_TIERS,
  assemble,
  buildWritingPlan,
  extractFactAtoms,
  fitEvidence,
  isSoleSupportEligible,
  markInference,
  mergeConflicts,
  normalizeEvidence,
  pickEvidenceTier,
  verifyCitationConservation,
} from '../functions/assembly.mjs'

/* 1. tier 在预算内确定性选择 */
test('pickEvidenceTier：预算越大 tier 越高，mustQuote 禁 L0', () => {
  assert.equal(pickEvidenceTier({ budgetChars: 50 }), 'L0')
  assert.equal(pickEvidenceTier({ budgetChars: 200 }), 'L1')
  assert.equal(pickEvidenceTier({ budgetChars: DEFAULT_WINDOW_CHARS }), 'L2')
  assert.equal(pickEvidenceTier({ budgetChars: 100, mustQuote: true }), 'L1', '必须给原文引用时宁超预算也不回落到摘要')
  assert.equal(pickEvidenceTier({ budgetChars: 2000, fullTextChars: 1500 }), 'L3')
  assert.equal(pickEvidenceTier({ budgetChars: 2000, fullTextChars: 0 }), 'L2', '全文长度未知不默认拉全文')
})

/* 2. 非法 tier / 畸形预算不崩 */
test('pickEvidenceTier：垃圾预算确定性回落到 L0', () => {
  for (const junk of [undefined, null, NaN, 'abc', {}, [], -999]) {
    assert.equal(pickEvidenceTier({ budgetChars: junk }), 'L0')
  }
})

/* 3. 截断要记 truncatedAt */
test('fitEvidence：超预算截断并记 truncatedAt', () => {
  const evidence = { id: 'e1', summary: '摘要', span: 'span 原文片段', window: '窗'.repeat(2000), fullText: '全'.repeat(5000) }
  const fit = fitEvidence(evidence, { budgetChars: 900 })
  assert.equal(fit.tier, 'L2')
  assert.equal(fit.excerpt.length, 900)
  assert.equal(fit.truncatedAt, 900, '截断点=保留长度，下游看得见信息丢失')
  const roomy = fitEvidence({ id: 'e2', window: '短窗口' }, { budgetChars: 900 })
  assert.equal(roomy.truncatedAt, null)
  assert.equal(fitEvidence(null, { budgetChars: 900 }).truncatedAt, null, '非对象证据不崩')
})

/* 4. 截断证据不得作唯一支撑 */
test('isSoleSupportEligible：截断或 L0 摘要都不能独撑', () => {
  assert.equal(isSoleSupportEligible({ id: 'e1', tier: 'L2', truncatedAt: null }), true)
  assert.equal(isSoleSupportEligible({ id: 'e1', tier: 'L2', truncatedAt: 900 }), false)
  assert.equal(isSoleSupportEligible({ id: 'e1', tier: 'L0', truncatedAt: null }), false)
  assert.equal(isSoleSupportEligible('e1'), false)
  assert.equal(isSoleSupportEligible(null), false)
})

/* 5. 未登记 evidenceId 在写作计划层被拒 */
test('buildWritingPlan：白名单只放已登记 id', () => {
  const index = normalizeEvidence([{ id: 'e1', window: 'w' }, { id: 'e2' }])
  const { ok, plan, unknownRefs } = buildWritingPlan(
    [{ id: 's1', title: '背景', evidenceIds: ['e1', 'ghost', 'e1'] }, '非对象节'],
    index,
  )
  assert.equal(ok, false)
  assert.deepEqual(plan[0].allowed, ['e1'])
  assert.deepEqual(plan[0].rejected, ['ghost'], '重复 id 去重、未登记的进 rejected')
  assert.deepEqual(unknownRefs, [{ sectionId: 's1', evidenceId: 'ghost' }])
  assert.ok(plan[1].id, '标量节也生成条目而不崩')
})

/* 6. 原子抽取：各类型齐全、稳定顺序、去重 */
test('extractFactAtoms：数字/百分比/等式/年份/URL/DOI/引文/比较词', () => {
  const text = [
    'https://example.com/a 与 DOI 10.1038/s41586-020-0270 相关。',
    '2020 年回收率超过 82，公式 E = mc^2，「原文引用内容」。',
    '独立占比 45%，转化率 12.5 高于 9，结论因此优于旧方案。',
  ].join('')
  const kinds = new Set(extractFactAtoms(text).map((a) => a.kind))
  for (const k of ['url', 'doi', 'year', 'percent', 'equation', 'citation', 'comparison', 'conclusion', 'number']) {
    assert.ok(kinds.has(k), `缺少 ${k} 原子`)
  }
  const once = extractFactAtoms('数值 3.2 与 3.2 重复出现')
  assert.equal(once.filter((a) => a.text === '3.2').length, 1, '重复原样只留一次')
  assert.deepEqual(extractFactAtoms(text), extractFactAtoms(text), '同一输入两次结果一致（含顺序）')
})

/* 7. 百分比不被 number 重复计账（重叠抑制） */
test('extractFactAtoms：重叠区间只保留最具体的一条', () => {
  const atoms = extractFactAtoms('效率达到 87.5%。')
  const covering = atoms.filter((a) => a.text.includes('87.5'))
  assert.equal(covering.length, 1, '同一数字不得既算 comparison 又算 percent/number')
  assert.equal(covering[0].kind, 'comparison')
})

/* 8. 未盖戳的新原子降级为推论（事实校验逃逸回归） */
test('verifyCitationConservation：合成拼出的新数字无戳即降级', () => {
  const result = verifyCitationConservation({
    draft: '两条来源相加效率提升 40%。',
    stampedAtoms: [{ text: '来源 A 效率提升 18%', evidence: [{ id: 'e1', tier: 'L2' }] }, { text: '来源 B 效率提升 22%', evidence: [{ id: 'e2', tier: 'L2' }] }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.supported.length, 0, '18%/22% 有戳也不许替代 40% 的戳')
  assert.equal(result.downgraded.length, 1)
  assert.equal(result.downgraded[0].reason, 'unstamped-atom')
  assert.match(result.downgraded[0].marked, /^（推论）/, '降级句必须带推论标记')
})

/* 9. 有戳且支撑合格 → supported；唯一支撑被截断 → 降级 */
test('verifyCitationConservation：截断证据不得作唯一支撑', () => {
  const draft = '回收率为 82%。'
  const stamped = [{ text: '回收率为 82%', evidence: [{ id: 'e1', tier: 'L2', truncatedAt: 900 }] }]
  const alone = verifyCitationConservation({ draft, stampedAtoms: stamped })
  assert.equal(alone.ok, false)
  assert.equal(alone.downgraded[0].reason, 'ineligible-sole-support')
  const withBackup = verifyCitationConservation({
    draft,
    stampedAtoms: [{ text: '回收率为 82%', evidence: [{ id: 'e1', tier: 'L2', truncatedAt: 900 }, { id: 'e2', tier: 'L2' }] }],
  })
  assert.equal(withBackup.ok, true, '有第二条未截断支撑即可')
  assert.deepEqual(withBackup.supported[0].evidenceIds, ['e1', 'e2'])
})

/* 10. markInference 幂等 */
test('markInference：幂等且对垃圾输入保守', () => {
  assert.equal(markInference('该方案更优'), '（推论）该方案更优')
  assert.equal(markInference(markInference('该方案更优')), markInference('该方案更优'))
  assert.equal(markInference(null), '（推论）')
})

/* 11. 冲突并列不平均、按 evidenceId 去重 */
test('mergeConflicts：分歧并列保留，同源改写不算两票', () => {
  const { merged, conflicts, conflictCount, averaged } = mergeConflicts([
    { claim: '回收率', value: '82%', evidenceId: 'e1' },
    { claim: '回收率', value: '82.5%（改写措辞）', evidenceId: 'e1' },
    { claim: '回收率', value: '91%', evidenceId: 'e2' },
    { claim: '样本量', value: '300', evidenceId: 'e3' },
  ])
  assert.equal(averaged, false)
  const rate = merged.find((m) => m.claim === '回收率')
  assert.equal(rate.variants.length, 2, 'e1 的重复登记按 evidenceId 折叠')
  assert.equal(rate.conflicting, true)
  assert.equal(rate.resolution, 'side-by-side')
  assert.deepEqual(rate.variants.map((v) => v.value), ['82%', '91%'], '两个值原样并列，无均值无投票')
  assert.equal(conflictCount, 1)
  assert.equal(merged.find((m) => m.claim === '样本量').conflicting, false)
})

/* 12. assemble 正常路径 */
test('assemble：证据齐备时出块并盖 verified', () => {
  const result = assemble({
    sections: [{ id: 's1', title: '结论', evidenceIds: ['e1'], draft: '回收率为 82% [e1]。', claims: [{ claim: '回收率', value: '82%', evidenceId: 'e1' }] }],
    evidence: [{ id: 'e1', summary: '摘要', window: '原文：回收率为 82%，样本量 300。' }],
    stamps: [{ text: '回收率为 82%', evidence: [{ id: 'e1', tier: 'L2' }] }],
    budget: { chars: 3000 },
  })
  assert.equal(result.ok, true)
  assert.equal(result.canDeliver, true)
  assert.equal(result.blocks.length, 1)
  assert.equal(result.blocks[0].status, 'verified')
  assert.deepEqual(result.blocks[0].evidenceIds, ['e1'])
  assert.equal(result.unsupported.length, 0)
  assert.equal(result.stats.supported, 1)
  assert.ok(result.stats.tiers.L2 >= 1)
  assert.ok(EVIDENCE_TIERS.includes('L0'))
})

/* 13. assemble 缺证阻断交付 + 未登记引用显式标出 */
test('assemble：未登记引用阻断交付，不强行发稿', () => {
  const result = assemble({
    sections: [{ id: 's1', evidenceIds: ['ghost'], draft: '回收率为 82% [ghost]。' }],
    evidence: [{ id: 'e1', window: 'w' }],
    stamps: [{ text: '回收率为 82%', evidence: [{ id: 'e1' }] }],
    budget: { chars: 2000 },
  })
  assert.equal(result.canDeliver, false)
  assert.equal(result.blocks[0].status, 'blocked')
  assert.ok(result.unsupported.some((u) => u.citation === 'ghost'))
  assert.match(result.note, /阻断/)
})

/* 14. assemble 小预算触发截断账 */
test('assemble：预算不足时 truncated 如实上报', () => {
  const result = assemble({
    sections: [{ id: 's1', evidenceIds: ['e1'], draft: '回收率为 82% [e1]。' }],
    evidence: [{ id: 'e1', summary: 's'.repeat(400), window: 'w'.repeat(4000) }],
    stamps: [{ text: '回收率为 82%', evidence: [{ id: 'e1', tier: 'L2' }] }],
    budget: { chars: 100 },
  })
  assert.equal(result.truncated.length, 1)
  assert.ok(result.truncated[0].truncatedAt <= 100)
  assert.equal(result.stats.withinBudget, true, '正文长度仍受预算约束')
})

/* 15. 畸形输入全链路不崩 */
test('assemble/merge/verify：垃圾输入返回保守结果而非异常', () => {
  const junk = { sections: 'x', evidence: { 0: 'a' }, stamps: [1, null, {}], budget: 'abc' }
  const result = assemble(junk)
  assert.ok(Array.isArray(result.blocks))
  assert.ok(Array.isArray(result.unsupported))
  assert.equal(typeof result.stats, 'object')
  assert.equal(mergeConflicts('nonsense').conflictCount, 0)
  assert.equal(verifyCitationConservation({ draft: 42, stampedAtoms: 'x' }).unsupported.length, 0)
  assert.equal(extractFactAtoms({}).length, 0)
  assert.equal(buildWritingPlan(undefined, undefined).plan.length, 0)
})

/* 16. 超长输入被封顶，整体确定性 */
test('assemble：同一输入两次结果逐字节一致，超长输入有上限', () => {
  const input = {
    sections: Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, evidenceIds: ['e1'], draft: `第 ${i} 节数值为 ${i + 1}%。` })),
    evidence: [{ id: 'e1', fullText: '很'.repeat(90000), window: '窗'.repeat(3000), claim: '回收率', value: '82%', summary: '摘要' }, 'junk-evidence'],
    stamps: Array.from({ length: 200 }, (_, i) => ({ text: `第 ${i} 节数值为 ${i + 1}%`, evidence: [{ id: 'e1', tier: 'L2' }] })),
    budget: { chars: 600 },
  }
  const a = JSON.stringify(assemble(input))
  const b = JSON.stringify(assemble(JSON.parse(JSON.stringify(input))))
  assert.equal(a, b, '确定性：同输入两次输出完全一致')
  const parsed = JSON.parse(a)
  assert.ok(parsed.blocks.length <= 64, '节数被 MAX_SECTIONS 封顶')
  assert.ok(parsed.stats.chars <= parsed.stats.budgetChars * 2, '输出规模受控')
})
