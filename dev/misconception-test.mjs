import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONSTRAINT_IDS,
  INDEPENDENT_MIN_GAP_MS,
  MISCONCEPTION_LIMITS,
  REMEDY_TABLE,
  confirmByRule,
  misconceptionDigest,
  normalizeAnswer,
  normalizeMisconceptions,
  promote,
  proposeCandidate,
  remedyFor,
  reopen,
  resolve,
  violationsFor,
} from '../functions/misconception.mjs'

const T0 = new Date('2026-11-01T10:00:00Z')
const at = (hours) => new Date(T0.getTime() + hours * 3_600_000)

/** 走一遍「模型提议 + 第二次规则命中观测」，拿到一条 active 记录 */
function activeState(extra = {}) {
  const proposed = proposeCandidate({}, {
    conceptId: 'quad',
    label: '忽略负根',
    source: 'model',
    signature: { optionIds: ['o2'] },
    constraints: ['sign_direction'],
    evidence: { requestId: 'r1', quizId: 'q1', optionId: 'o2', correct: false, at: T0.toISOString(), conceptId: 'quad' },
  }, T0)
  const promoted = promote(proposed.state, {
    candidateId: proposed.item.id,
    observation: { requestId: 'r2', quizId: 'q2', optionId: 'o2', correct: false, at: at(2).toISOString(), conceptId: 'quad' },
    now: at(2),
  })
  return { ...promoted, id: proposed.item.id, ...extra }
}

// ---------- normalizeMisconceptions ----------

test('normalizeMisconceptions never throws on missing or malformed input', () => {
  for (const junk of [undefined, null, 42, 'x', [], {}, { items: null }, { items: [null, 7, {}] }, { misconceptions: 'nope' }]) {
    const doc = normalizeMisconceptions(junk)
    assert.equal(doc.version, 1)
    assert.ok(Array.isArray(doc.items))
  }
  // 全部条目无效时得到空账本而不是崩溃
  assert.deepEqual(normalizeMisconceptions({ items: [null, 42, {}] }).items, [])
})

test('normalizeMisconceptions reads legacy shapes: strings, confirmed flags, object maps, status aliases', () => {
  const legacy = {
    misconceptions: [
      '把方差当成标准差',
      { hypothesis: '认为 p 值就是原假设为真的概率', confirmed: true, evidence: [{ requestId: 'old1', correct: false, at: T0.toISOString() }] },
      { code: 'K9', label: '忽略定义域', status: 'dismissed' },
    ],
  }
  const doc = normalizeMisconceptions(legacy)
  assert.equal(doc.items.length, 3)
  assert.equal(doc.items[0].status, 'candidate')
  assert.equal(doc.items[1].status, 'active', 'confirmed:true 旧字段应读成 active')
  assert.ok(doc.items[1].observations.length === 1)
  assert.equal(doc.items[2].status, 'resolved', 'dismissed 别名应映射到 resolved')

  const mapped = normalizeMisconceptions({ misconceptions: { K1: { label: '符号丢负号', count: 3 } } })
  assert.equal(mapped.items[0].id, 'K1')
  assert.equal(mapped.items[0].label, '符号丢负号')
})

test('normalizeMisconceptions enforces length caps on items, text and observations', () => {
  const many = { items: Array.from({ length: MISCONCEPTION_LIMITS.items + 40 }, (_, i) => ({ id: `mc_${i}`, conceptId: 'c', label: `L${i}` })) }
  assert.equal(normalizeMisconceptions(many).items.length, MISCONCEPTION_LIMITS.items)
  const long = normalizeMisconceptions({ items: [{ id: 'a', conceptId: 'c', label: 'x'.repeat(900), constraints: Array.from({ length: 50 }, (_, i) => `c${i}`) }] })
  assert.ok(long.items[0].label.length <= MISCONCEPTION_LIMITS.label)
  assert.ok(long.items[0].constraints.length <= MISCONCEPTION_LIMITS.constraints)
  const obs = { items: [{ id: 'a', conceptId: 'c', label: 'x', observations: Array.from({ length: 200 }, (_, i) => ({ requestId: `r${i}`, correct: false, at: T0.toISOString() })) }] }
  assert.equal(normalizeMisconceptions(obs).items[0].observations.length, MISCONCEPTION_LIMITS.observations)
})

// ---------- proposeCandidate ----------

test('model proposals always land as candidate, never active', () => {
  const r = proposeCandidate({}, {
    conceptId: 'limit', label: '极限可以代入', source: 'model',
    evidence: { requestId: 'm1', quizId: 'q1', correct: false, at: T0.toISOString() },
  }, T0)
  assert.equal(r.item.status, 'candidate')
  assert.equal(r.state.items[0].status, 'candidate')
})

test('source omitted or bogus is treated as model, still candidate', () => {
  const r = proposeCandidate({}, { conceptId: 'limit', label: '幻觉误解' })
  assert.equal(r.item.status, 'candidate')
  assert.equal(r.item.source, 'model')
})

test('teacher source may go straight to active because a human is the independent verifier', () => {
  const r = proposeCandidate({}, { conceptId: 'quad', label: '开平方只写正根', source: 'teacher', constraints: ['SIGN_Direction'], now: T0.toISOString() })
  assert.equal(r.item.status, 'active')
  assert.ok(r.item.activatedAt)
  assert.equal(r.item.history[0].reason.includes('teacher'), true)
  assert.deepEqual(r.item.constraints, ['sign_direction'], '约束 id 需规范化且保留可审计性')
})

test('duplicate proposals merge observations instead of forking state', () => {
  const first = proposeCandidate({}, {
    conceptId: 'quad', label: '忽略负根', source: 'model', signature: { optionIds: ['o2'] },
    evidence: { requestId: 'r1', quizId: 'q1', optionId: 'o2', correct: false, at: T0.toISOString() },
  }, T0)
  const again = proposeCandidate(first.state, {
    conceptId: 'quad', label: '忽略负根', source: 'model', signature: { optionIds: ['o2'] },
    evidence: { requestId: 'r1', quizId: 'q1', optionId: 'o2', correct: false, at: T0.toISOString() },
  }, at(1))
  assert.equal(again.state.items.length, 1)
  assert.equal(again.changed, false)
  assert.equal(again.item.observations.length, 1, '同 requestId 的观测不重复记录')
})

// ---------- confirmByRule ----------

test('confirmByRule matches wrong-option signatures deterministically', () => {
  const candidate = { conceptId: 'quad', label: '忽略负根', signature: { optionIds: ['o2'] }, constraints: [] }
  const hit = confirmByRule({ candidate, observation: { optionId: 'o2', correct: false, conceptId: 'quad' } })
  assert.equal(hit.confirmed, true)
  assert.equal(hit.matchedRule, 'wrong_option')
  const miss = confirmByRule({ candidate, observation: { optionId: 'o3', correct: false, conceptId: 'quad' } })
  assert.equal(miss.confirmed, false)
  assert.ok(miss.reason)
  const right = confirmByRule({ candidate, observation: { optionId: 'o2', correct: true, conceptId: 'quad' } })
  assert.equal(right.confirmed, false, '答对绝不能确认为误解复现')
  const otherConcept = confirmByRule({ candidate, observation: { optionId: 'o2', correct: false, conceptId: 'series' } })
  assert.equal(otherConcept.confirmed, false, '跨概念不比对签名')
})

test('normalizeAnswer powers answer-pattern matching across formats', () => {
  assert.equal(normalizeAnswer('６．０'), normalizeAnswer('6'))
  assert.equal(normalizeAnswer('+6'), '6')
  const candidate = { conceptId: 'arith', label: '漏负号', signature: { answer: '-6' } }
  const hit = confirmByRule({ candidate, observation: { answer: '−6', correct: false, conceptId: 'arith' } })
  assert.equal(hit.confirmed, true)
  assert.equal(hit.matchedRule, 'answer_pattern')
})

test('confirmByRule falls back to shared constraints and rejects junk input', () => {
  const candidate = { conceptId: 'f', label: '漏前提', constraints: ['condition_missing'], signature: {} }
  const hit = confirmByRule({ candidate, observation: { constraints: ['condition_missing'], correct: false, conceptId: 'f' } })
  assert.equal(hit.matchedRule, 'same_constraint')
  assert.doesNotThrow(() => confirmByRule())
  assert.equal(confirmByRule({ candidate: null, observation: null }).confirmed, false)
})

// ---------- promote ----------

test('promote requires a second observation: the first one is only recorded', () => {
  const proposed = proposeCandidate({}, {
    conceptId: 'quad', label: '忽略负根', source: 'model', signature: { optionIds: ['o2'] },
  }, T0)
  const first = promote(proposed.state, {
    candidateId: proposed.item.id,
    observation: { requestId: 'r1', quizId: 'q1', optionId: 'o2', correct: false, at: T0.toISOString(), conceptId: 'quad' },
    now: at(1),
  })
  assert.equal(first.promoted, false, '没有先前观测时不能凭单次观测晋级')
  assert.equal(first.item.observations.length, 1)
})

test('promote activates on rule-matched second observation and records observations[]', () => {
  const r = activeState()
  assert.equal(r.promoted, true)
  assert.equal(r.item.status, 'active')
  assert.equal(r.item.observations.length, 2)
  assert.deepEqual(r.item.observations.map((o) => o.requestId), ['r1', 'r2'])
  assert.ok(r.item.history.some((h) => h.to === 'active' && h.reason.includes('wrong_option')))
})

test('promote is idempotent on same requestId and refuses already-active items', () => {
  const r = activeState()
  const dup = promote(r.state, {
    candidateId: r.id,
    observation: { requestId: 'r2', quizId: 'q9', optionId: 'o2', correct: false, at: at(9).toISOString(), conceptId: 'quad' },
    now: at(9),
  })
  assert.equal(dup.promoted, false, '重复 requestId 幂等忽略')
  const again = promote(r.state, {
    candidateId: r.id,
    observation: { requestId: 'r3', quizId: 'q3', optionId: 'o2', correct: false, at: at(5).toISOString(), conceptId: 'quad' },
    now: at(5),
  })
  assert.equal(again.promoted, false)
  assert.equal(again.reason.includes('active'), true)
})

test('promote accepts an independent second observation without rule match, but not same-request/same-question/too-close ones', () => {
  const proposed = proposeCandidate({}, {
    conceptId: 'quad', label: '忽略负根', source: 'model', signature: { optionIds: ['o2'] },
    evidence: { requestId: 'a1', quizId: 'qA', optionId: 'o2', correct: false, at: T0.toISOString(), conceptId: 'quad' },
  }, T0)
  const id = proposed.item.id
  // 不同选项（签名未命中）+ 不同题目 + 不同 requestId + 间隔足够 → 独立观测晋级
  const indep = promote(proposed.state, {
    candidateId: id,
    observation: { requestId: 'a2', quizId: 'qB', optionId: 'o3', correct: false, at: at(3).toISOString(), conceptId: 'quad' },
    now: at(3),
  })
  assert.equal(indep.promoted, true)
  assert.equal(indep.item.history.at(-1).reason, '独立第二次观测确认')

  // 间隔不足阈值 → 不晋
  const tooClose = proposeCandidate({}, {
    conceptId: 'quad', label: '另一条', source: 'model', signature: { optionIds: ['o9'] },
    evidence: { requestId: 'b1', quizId: 'qX', optionId: 'o9', correct: false, at: T0.toISOString(), conceptId: 'quad' },
  }, T0)
  const close = promote(tooClose.state, {
    candidateId: tooClose.item.id,
    observation: { requestId: 'b2', quizId: 'qY', optionId: 'o7', correct: false, at: new Date(T0.getTime() + INDEPENDENT_MIN_GAP_MS - 60_000).toISOString(), conceptId: 'quad' },
    now: at(1),
  })
  assert.equal(close.promoted, false)

  // 不同 requestId 但同题目 → 不算独立
  const sameQuiz = promote(tooClose.state, {
    candidateId: tooClose.item.id,
    observation: { requestId: 'b3', quizId: 'qX', optionId: 'o7', correct: false, at: at(6).toISOString(), conceptId: 'quad' },
    now: at(6),
  })
  assert.equal(sameQuiz.promoted, false)

  // 同一 requestId（重复提交） → 不晋
  const sameReq = promote(tooClose.state, {
    candidateId: tooClose.item.id,
    observation: { requestId: 'b1', quizId: 'qZ', optionId: 'o7', correct: false, at: at(6).toISOString(), conceptId: 'quad' },
    now: at(6),
  })
  assert.equal(sameReq.promoted, false)
})

test('promote records a correct answer but does not promote', () => {
  const proposed = proposeCandidate({}, {
    conceptId: 'quad', label: '忽略负根', source: 'model', signature: { optionIds: ['o2'] },
    evidence: { requestId: 'c1', quizId: 'q1', optionId: 'o2', correct: false, at: T0.toISOString(), conceptId: 'quad' },
  }, T0)
  const r = promote(proposed.state, {
    candidateId: proposed.item.id,
    observation: { requestId: 'c2', quizId: 'q2', correct: true, at: at(4).toISOString(), conceptId: 'quad' },
    now: at(4),
  })
  assert.equal(r.promoted, false)
  assert.equal(r.item.status, 'candidate')
})

// ---------- resolve ----------

test('resolve rejects when only immediate/near-transfer evidence exists', () => {
  const r = activeState()
  const onlyOne = resolve(r.state, {
    misconceptionId: r.id,
    evidence: { transfer: { requestId: 't1', quizId: 'qt', correct: true, at: at(10).toISOString() } },
    now: at(11),
  })
  assert.equal(onlyOne.resolved, false)
  assert.equal(onlyOne.item.status, 'active')
  assert.ok(onlyOne.reason.includes('缺一'))
})

test('resolve needs transfer + delayed both correct with a believable gap', () => {
  const r = activeState()
  const ok = resolve(r.state, {
    misconceptionId: r.id,
    evidence: {
      transfer: { requestId: 't1', quizId: 'qt', correct: true, at: at(10).toISOString() },
      delayed: { requestId: 'd1', quizId: 'qd', correct: true, at: at(34).toISOString() },
    },
    now: at(34),
  })
  assert.equal(ok.resolved, true)
  assert.equal(ok.item.status, 'resolved')
  assert.equal(ok.item.resolution.transferRequestId, 't1')

  // 间隔不足 20 小时 → 只是二次背题
  const tooSoon = resolve(r.state, {
    misconceptionId: r.id,
    evidence: {
      transfer: { requestId: 't2', quizId: 'qt', correct: true, at: at(10).toISOString() },
      delayed: { requestId: 'd2', quizId: 'qd', correct: true, at: at(12).toISOString() },
    },
    now: at(12),
  })
  assert.equal(tooSoon.resolved, false)

  // 延迟证据答错 → 不 resolved
  const wrongLate = resolve(r.state, {
    misconceptionId: r.id,
    evidence: {
      transfer: { requestId: 't3', quizId: 'qt', correct: true, at: at(10).toISOString() },
      delayed: { requestId: 'd3', quizId: 'qd', correct: false, at: at(40).toISOString() },
    },
    now: at(40),
  })
  assert.equal(wrongLate.resolved, false)

  // 同一 requestId 冒充两类证据 → 拒绝
  const sameRid = resolve(r.state, {
    misconceptionId: r.id,
    evidence: {
      transfer: { requestId: 't4', quizId: 'qt', correct: true, at: at(10).toISOString() },
      delayed: { requestId: 't4', quizId: 'qd', correct: true, at: at(40).toISOString() },
    },
    now: at(40),
  })
  assert.equal(sameRid.resolved, false)
})

// ---------- reopen ----------

test('reopen reactivates a resolved misconception and preserves full history', () => {
  const r = activeState()
  const done = resolve(r.state, {
    misconceptionId: r.id,
    evidence: {
      transfer: { requestId: 't1', quizId: 'qt', correct: true, at: at(10).toISOString() },
      delayed: { requestId: 'd1', quizId: 'qd', correct: true, at: at(34).toISOString() },
    },
    now: at(34),
  })
  assert.equal(done.resolved, true)
  const back = reopen(done.state, {
    misconceptionId: r.id,
    observation: { requestId: 'r9', quizId: 'q9', optionId: 'o2', correct: false, at: at(60).toISOString(), conceptId: 'quad' },
    now: at(60),
  })
  assert.equal(back.reopened, true)
  assert.equal(back.item.status, 'active')
  assert.equal(back.item.reopenCount, 1)
  assert.equal(back.item.observations.length, 3, '重开必须保留历史观测而不是删除')
  assert.ok(back.item.history.some((h) => h.from === 'active' && h.to === 'resolved'))
  assert.ok(back.item.history.some((h) => h.from === 'resolved' && h.to === 'active'))

  // 非 resolved 状态不能重开；答对也不能重开
  assert.equal(reopen(back.state, { misconceptionId: r.id, observation: { requestId: 'x', quizId: 'qx', optionId: 'o2', correct: false, conceptId: 'quad' }, now: at(61) }).reopened, false)
  assert.equal(reopen(done.state, { misconceptionId: r.id, observation: { requestId: 'r10', quizId: 'q10', correct: true, at: at(61).toISOString(), conceptId: 'quad' }, now: at(61) }).reopened, false)
})

// ---------- violationsFor ----------

test('violationsFor only reports active misconceptions from wrong answers', () => {
  const active = activeState()
  const proposed = proposeCandidate(active.state, {
    conceptId: 'quad', label: '候选幻觉', source: 'model', signature: { optionIds: ['o2'] },
    evidence: { requestId: 'z0', quizId: 'q0', optionId: 'o2', correct: false, at: T0.toISOString(), conceptId: 'quad' },
  }, at(1))
  // 造第二条 active（不同 id：不同 label/signature）但签名指向 o5
  const second = proposeCandidate(proposed.state, {
    conceptId: 'quad', label: '移项不变号', source: 'teacher', signature: { optionIds: ['o5'] }, constraints: ['procedure_order'],
  }, at(2))
  const violations = violationsFor(second.state, {
    conceptId: 'quad',
    answers: [
      { requestId: 'a1', quizId: 'qa', optionId: 'o2', correct: false, conceptId: 'quad' },
      { requestId: 'a2', quizId: 'qb', optionId: 'o5', correct: false, conceptId: 'quad' },
      { requestId: 'a3', quizId: 'qc', optionId: 'o1', correct: true, conceptId: 'quad' },
    ],
  })
  const ids = violations.map((v) => v.misconceptionId)
  assert.ok(ids.includes(active.id), 'active 且签名命中 → 报告违规')
  assert.ok(ids.includes(second.item.id))
  assert.ok(!ids.includes(proposed.item.id), 'candidate（未被确认的模型幻觉）不得驱动反馈')
  assert.equal(violations.every((v) => v.viaRequestId !== 'a3'), true, '答对的观测不产生违规')
  assert.ok(violations.every((v) => CONSTRAINT_IDS.includes(v.constraint) || v.constraint === 'unclassified'))
  assert.ok(violations.length <= MISCONCEPTION_LIMITS.violations)
})

test('violationsFor is deterministic and bounded for repeated answers', () => {
  const r = activeState()
  const answers = Array.from({ length: 60 }, (_, i) => ({ requestId: `a${i}`, quizId: 'qa', optionId: 'o2', correct: false, conceptId: 'quad' }))
  const once = violationsFor(r.state, { conceptId: 'quad', answers })
  const twice = violationsFor(r.state, { conceptId: 'quad', answers })
  assert.deepEqual(once, twice)
  assert.equal(once.length, 1, '同误解同约束去重')
})

// ---------- remedyFor ----------

test('remedyFor maps constraint sets through the audit table, stable under input order', () => {
  const violations = [
    { misconceptionId: 'm1', constraint: 'boundary_ignored' },
    { misconceptionId: 'm2', constraint: 'sign_direction' },
  ]
  const a = remedyFor(violations, { concept: { id: 'quad', name: '一元二次方程' } })
  const b = remedyFor([...violations].reverse(), { concept: { id: 'quad', name: '一元二次方程' } })
  assert.deepEqual(a, b, '同一违规集合输出必须一致')
  assert.deepEqual(a.actions.map((x) => x.constraint), ['boundary_ignored', 'sign_direction'])
  assert.equal(a.actions.every((x) => x.fromTable), true)
  assert.equal(a.actions[0].remedy, REMEDY_TABLE.boundary_ignored.remedy, '补救动作必须来自映射表而不是写死课程结构')
  assert.ok(a.actions[1].instruction.includes('一元二次方程'))
  assert.deepEqual(a.actions[0].misconceptionIds, ['m1'])
  // 未知约束走显式兜底，不猜病因
  const unknown = remedyFor([{ misconceptionId: 'mX', constraint: 'telekinesis' }], {})
  assert.equal(unknown.actions[0].fromTable, false)
  assert.equal(unknown.actions[0].remedy, 'reexplain_teachback')
  assert.doesNotThrow(() => remedyFor(null))
  assert.deepEqual(remedyFor([], {}).actions, [])
})

// ---------- misconceptionDigest ----------

test('misconceptionDigest reports counts, top-3 by frequency and average promotion latency', () => {
  const a = activeState()
  const withP2 = proposeCandidate(a.state, { conceptId: 'series', label: '级数收敛即有界', source: 'model' }, at(3))
  const done = resolve(withP2.state, {
    misconceptionId: a.id,
    evidence: {
      transfer: { requestId: 't1', quizId: 'qt', correct: true, at: at(10).toISOString() },
      delayed: { requestId: 'd1', quizId: 'qd', correct: true, at: at(34).toISOString() },
    },
    now: at(34),
  })
  const digest = misconceptionDigest(done.state, at(35))
  assert.equal(digest.total, 2)
  assert.deepEqual(digest.byStatus, { candidate: 1, active: 0, resolved: 1 })
  assert.equal(digest.top.length, 2)
  assert.equal(digest.top[0].hits >= digest.top[1].hits, true, '按出现频次降序')
  // a：createdAt T0 → activatedAt at(2) ⇒ 2 小时
  assert.equal(digest.avgPromoteHours, 2)

  const empty = misconceptionDigest({}, T0)
  assert.equal(empty.total, 0)
  assert.equal(empty.avgPromoteHours, null)
  assert.deepEqual(empty.top, [])
})

// ---------- 全局纪律 ----------

test('pipeline is deterministic: identical inputs produce identical states', () => {
  const run = () => {
    const proposed = proposeCandidate({}, {
      conceptId: 'quad', label: '忽略负根', source: 'model', signature: { optionIds: ['o2'] }, constraints: ['sign_direction'],
      evidence: { requestId: 'r1', quizId: 'q1', optionId: 'o2', correct: false, at: T0.toISOString(), conceptId: 'quad' },
    }, T0)
    const promoted = promote(proposed.state, {
      candidateId: proposed.item.id,
      observation: { requestId: 'r2', quizId: 'q2', optionId: 'o2', correct: false, at: at(2).toISOString(), conceptId: 'quad' },
      now: at(2),
    })
    const resolved = resolve(promoted.state, {
      misconceptionId: promoted.item.id,
      evidence: {
        transfer: { requestId: 't1', quizId: 'qt', correct: true, at: at(10).toISOString() },
        delayed: { requestId: 'd1', quizId: 'qd', correct: true, at: at(34).toISOString() },
      },
      now: at(34),
    })
    const back = reopen(resolved.state, {
      misconceptionId: promoted.item.id,
      observation: { requestId: 'r9', quizId: 'q9', optionId: 'o2', correct: false, at: at(60).toISOString(), conceptId: 'quad' },
      now: at(60),
    })
    return {
      state: back.state,
      violations: violationsFor(back.state, { conceptId: 'quad', answers: [{ requestId: 'a1', quizId: 'qa', optionId: 'o2', correct: false, conceptId: 'quad' }] }),
      digest: misconceptionDigest(back.state, at(61)),
    }
  }
  assert.deepEqual(run(), run())
})

test('functions never mutate their input document', () => {
  const base = normalizeMisconceptions({ items: [{ id: 'm1', conceptId: 'quad', label: 'x', status: 'candidate', signature: { optionIds: ['o2'] }, observations: [{ requestId: 'r1', quizId: 'q1', optionId: 'o2', correct: false, at: T0.toISOString() }] }] })
  const snapshot = JSON.stringify(base)
  promote(base, { candidateId: 'm1', observation: { requestId: 'r2', quizId: 'q2', optionId: 'o2', correct: false, at: at(2).toISOString() }, now: at(2) })
  proposeCandidate(base, { conceptId: 'y', label: 'z', source: 'model' }, at(3))
  violationsFor(base, { conceptId: 'quad', answers: [{ optionId: 'o2', correct: false }] })
  misconceptionDigest(base, at(4))
  assert.equal(JSON.stringify(base), snapshot)
})

test('every export survives adversarial input without throwing', () => {
  const junk = [undefined, null, NaN, 0, '', 'str', [], {}, { items: [{ id: 1, conceptId: 2, label: 3, status: {}, observations: {}, signature: 4 }] }]
  for (const j of junk) {
    assert.doesNotThrow(() => normalizeMisconceptions(j))
    assert.doesNotThrow(() => proposeCandidate(j, j))
    assert.doesNotThrow(() => promote(j, j))
    assert.doesNotThrow(() => confirmByRule({ candidate: j, observation: j }))
    assert.doesNotThrow(() => resolve(j, j))
    assert.doesNotThrow(() => reopen(j, j))
    assert.doesNotThrow(() => violationsFor(j, j))
    assert.doesNotThrow(() => remedyFor(j, j))
    assert.doesNotThrow(() => misconceptionDigest(j))
  }
})

test('items list respects the cap through repeated proposals', () => {
  let s = normalizeMisconceptions({})
  for (let i = 0; i < MISCONCEPTION_LIMITS.items + 30; i += 1) {
    s = proposeCandidate(s, { conceptId: `c${i}`, label: `误解 ${i}`, source: 'model' }, at(i / 10)).state
  }
  assert.ok(s.items.length <= MISCONCEPTION_LIMITS.items)
  const ids = new Set(s.items.map((item) => item.id))
  assert.equal(ids.size, s.items.length, '截断后仍不得有重复 id')
})
