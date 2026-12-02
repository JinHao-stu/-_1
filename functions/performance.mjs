// ============================================================
// 活动表现 · 游戏 / 实验 / 视频完成度如何进账本
// ------------------------------------------------------------
// 图里 LB4 写的是「游戏与实验与视频完成度作为 transfer 证据」，
// 但按证据强度必须分层，否则账本会被低价值动作灌满：
//   - 只看视频：不算任何掌握证据（没有回忆行为），只记参与度；
//   - 游戏 / 实验：默认算即时表现（immediate），只有生成时明确标了
//     transfer（换了情境、换了表征的同概念任务）且达到通过线才算迁移；
//   - 一切都要绑定 conceptId，否则只记参与度，不改掌握度。
// 本模块只做确定性判定，不打分不推理；写账本仍走 applyMasteryAttempt 的校验。
// ============================================================

export const ACTIVITY_KINDS = Object.freeze(['game', 'lab', 'sim', 'video', 'teachback'])
export const ACTIVITY_LIMITS = Object.freeze({ conceptId: 100, note: 240, items: 40 })

const PASS_SCORE = 0.6

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const ratio = (value) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(1, n))
}

/**
 * 把一次活动转成学习观测。
 * 返回 `countsForMastery:false` 的情况绝不写账本，只进参与度事件。
 */
export function observationFromActivity(input = null, now = new Date()) {
  // null / 数组 / 原始值都要能吃下：账本入口不接受任何抛错。
  const safe = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const kind = ACTIVITY_KINDS.includes(text(safe.kind, 20)) ? text(safe.kind, 20) : ''
  const conceptId = text(safe.conceptId, ACTIVITY_LIMITS.conceptId)
  const score = ratio(safe.score)
  const explicitPass = typeof safe.passed === 'boolean' ? safe.passed : null
  const passed = explicitPass ?? (score === null ? null : score >= PASS_SCORE)
  const itemKind = text(safe.itemKind, 20)

  if (!kind) return { ok: false, reason: '未知活动类型', countsForMastery: false }
  if (!conceptId) return { ok: false, reason: '活动没有绑定概念，只记参与度', countsForMastery: false, kind }
  if (passed === null) return { ok: false, reason: '缺少通过判定或分数，无法记账', countsForMastery: false, kind, conceptId }

  // 只看视频没有回忆行为：按学习科学不算掌握证据，只算曝光。
  if (kind === 'video') {
    return {
      ok: false,
      countsForMastery: false,
      kind,
      conceptId,
      reason: '观看行为本身不构成回忆证据；请做完看后的检查题再记账',
      engagement: { watched: passed },
    }
  }

  // 迁移证据必须由生成方明确标记：玩个通用小游戏不能算迁移。
  const transfer = itemKind === 'transfer' && passed === true
  const delayed = itemKind === 'delayed' && passed === true
  if (itemKind === 'transfer' && !transfer) {
    return {
      ok: true,
      countsForMastery: true,
      kind,
      conceptId,
      correct: false,
      meta: { surface: kind, itemKind: 'immediate', hintUsed: safe.hintUsed === true, transfer: false, delayed: false },
      note: text('标了迁移但未达通过线，按即时表现记录', ACTIVITY_LIMITS.note),
      at: now.toISOString(),
    }
  }

  return {
    ok: true,
    countsForMastery: true,
    kind,
    conceptId,
    correct: passed === true,
    meta: {
      surface: kind,
      itemKind: delayed ? 'delayed' : transfer ? 'transfer' : 'immediate',
      hintUsed: safe.hintUsed === true,
      transfer,
      delayed,
    },
    score,
    note: text(safe.note || '', ACTIVITY_LIMITS.note),
    at: now.toISOString(),
  }
}

/** 归一化历史活动：缺字段与脏数据一律安全处理。 */
export function normalizeActivities(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const items = (Array.isArray(source.items) ? source.items : [])
    .slice(0, ACTIVITY_LIMITS.items)
    .map((item) => ({
      id: text(item?.id, 80),
      kind: ACTIVITY_KINDS.includes(text(item?.kind, 20)) ? text(item.kind, 20) : '',
      conceptId: text(item?.conceptId, ACTIVITY_LIMITS.conceptId),
      score: ratio(item?.score),
      passed: typeof item?.passed === 'boolean' ? item.passed : null,
      counted: item?.counted === true,
      at: text(item?.at, 40),
    }))
    .filter((item) => item.id && item.kind)
  return { version: 1, items, updatedAt: text(source.updatedAt, 40) }
}

export function activityDigest(input) {
  const state = normalizeActivities(input)
  const counted = state.items.filter((item) => item.counted)
  return {
    total: state.items.length,
    counted: counted.length,
    byKind: state.items.reduce((acc, item) => {
      acc[item.kind] = (acc[item.kind] || 0) + 1
      return acc
    }, {}),
    videoOnly: state.items.filter((item) => item.kind === 'video' && !item.counted).length,
  }
}
