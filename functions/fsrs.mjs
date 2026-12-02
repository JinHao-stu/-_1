/**
 * FSRS-6 DSR 调度器（纯函数模块 · 零依赖 · 零网络 · 确定性）。
 *
 * 用 Difficulty / Stability / Retrievability 三量替换 mastery.mjs 里
 * 「120 天固定半衰期」的指数衰减。所有公式取自公开的开源 FSRS 实现
 * （open-spaced-repetition/fsrs-rs、ts-fsrs、fsrs4anki），不做在线训练，
 * 不做任何假装拟合。所有导出函数对畸形输入做防御式归一化，绝不抛出异常。
 *
 * 与文档存储的契约：卡片新增可选字段 card.srs.fsrs（本模块的 state），
 * 旧字段 ease / interval / due / reps / lapses 原样保留，normalize 读不到
 * DSR 字段时自动走 fromLegacy，保证向后兼容红线。
 */

export const FSRS_ALGORITHM = 'fsrs6-dsr'
export const FSRS_STATE_VERSION = 1

/**
 * FSRS-5/6 官方开源默认权重（19 个参数 w[0]..w[18]）。
 * 来源：open-spaced-repetition/fsrs-rs 的 DEFAULT_PARAMETERS（FSRS-5 集）、
 * ts-fsrs 的 fsrs5_default_params、fsrs4anki 的 w 数组，三处数值一致、公开可查。
 */
export const DEFAULT_PARAMETERS = [
  0.4025, 1.1838, 3.173, 15.691,   // w[0..3]  初始 stability（rating 1..4）
  7.1949, 0.5345,                  // w[4..5]  初始 difficulty 的指数衰减
  2.6612,                          // w[6]     difficulty 的 rating 斜率
  0.0238,                          // w[7]     difficulty 均值回归权重
  1.6381, 0.1346, 1.0165,          // w[8..10] recall stability 增长项
  2.1252, 2.8314, 0.0039, 0.0607,  // w[11..14] forget stability
  0.164, 1.042,                    // w[15..16] hard 惩罚 / easy 奖励
  0.0001, 0.794,                   // w[17..18] 当日（短期）复习系数
]
export const DEFAULT_PARAMETERS_SOURCE = 'open-spaced-repetition/fsrs-rs DEFAULT_PARAMETERS (FSRS-5) · ts-fsrs fsrs5_default_params · fsrs4anki'

/**
 * 幂律遗忘曲线常数（公开可查，fsrs-rs 源码 constants）。
 * DECAY = -0.5；FACTOR = 0.9^(1/DECAY) - 1 ≈ 0.234568，
 * 构造保证 t = S 时 R 恰为 0.9（stability 的定义即「90% 记住的保持天数」）。
 * 说明：任务提示中的 FACTOR≈0.9127 在官方仓库中查无此值，此处采用可核对的 0.234568；
 * 衰减指数取 DECAY（负值）而非 -DECAY，否则 R 会随时间上升，与「遗忘」矛盾。
 */
export const DECAY = -0.5
export const FACTOR = Math.pow(0.9, 1 / DECAY) - 1

export const DAY = 24 * 60 * 60 * 1000
export const MIN_STABILITY = 0.1
export const MAX_STABILITY = 36500
export const MIN_DIFFICULTY = 1
export const MAX_DIFFICULTY = 10
export const MIN_INTERVAL_DAYS = 1
export const MAX_INTERVAL_DAYS = 36500
export const DEFAULT_DESIRED_RETENTION = 0.9
export const MIN_DESIRED_RETENTION = 0.5
export const MAX_DESIRED_RETENTION = 0.99
export const PARAMETER_COUNT = 19
export const MAX_PARAMETER_INPUT = 64
export const MAX_HISTORY_INPUT = 1000
export const MIN_FIT_SAMPLES = 20
/** fitParameters 对 w[8] 的单次相对调整上限（有界启发式，非训练）。 */
export const MAX_FIT_RELATIVE_CHANGE = 0.05
/** 旧体系（mastery.mjs 的指数衰减）没有半衰期字段时的默认值。 */
export const LEGACY_DEFAULT_HALF_LIFE_DAYS = 120
/** 半衰期 ↔ stability 的换算系数：两者都在「R=0.9 的时刻」对齐，即 S = h·(-ln 0.9)/ln 2。 */
const HALF_LIFE_TO_STABILITY = -Math.log(0.9) / Math.LN2

// ---------- 防御式归一化原语 ----------
const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const finite = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
const num = (value, fallback) => {
  const n = finite(value)
  return n === null ? fallback : n
}
const clampNum = (value, min, max) => Math.max(min, Math.min(max, value))
const round6 = (value) => {
  const n = finite(value)
  return n === null ? null : Math.round(n * 1e6) / 1e6
}
const toDate = (value) => {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value
  const n = finite(value)
  if (n !== null) {
    const d = new Date(n)
    if (Number.isFinite(d.getTime())) return d
  }
  const s = typeof value === 'string' ? value.trim() : ''
  if (s) {
    const d = new Date(s)
    if (Number.isFinite(d.getTime())) return d
  }
  return new Date()
}
const parseTime = (value) => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const t = Date.parse(value.trim())
    return Number.isFinite(t) ? t : null
  }
  return null
}
const daysBetween = (fromValue, toDateValue) => {
  const from = parseTime(fromValue)
  if (from === null) return 0
  return Math.max(0, (toDate(toDateValue).getTime() - from) / DAY)
}
/** rating 归一到 1..4（Again/Hard/Good/Easy）；非法值回落到 3（Good），不抛异常。 */
const clampRating = (value) => {
  const n = finite(value)
  if (n === null) return 3
  const r = Math.round(n)
  return r < 1 ? 1 : r > 4 ? 4 : r
}
const clampRetention = (value) => {
  const n = finite(value)
  if (n === null) return DEFAULT_DESIRED_RETENTION
  return clampNum(n, MIN_DESIRED_RETENTION, MAX_DESIRED_RETENTION)
}
/** 参数数组：截断到上限长度、逐项缺省回落，长度恒为 PARAMETER_COUNT。 */
export function normalizeParameters(input) {
  const raw = Array.isArray(input) ? input.slice(0, MAX_PARAMETER_INPUT) : []
  return DEFAULT_PARAMETERS.map((fallback, index) => {
    const n = finite(raw[index])
    return n === null ? fallback : n
  })
}

// ---------- DSR 核心公式（逐条对应开源实现） ----------
/** S0(rating) = w[rating-1]（fsrs-rs init_stability）。 */
const initStability = (parameters, rating) =>
  clampNum(parameters[clampRating(rating) - 1], MIN_STABILITY, MAX_STABILITY)

/** D0(rating) = w4 - e^{w5(rating-1)} + 1，夹在 [1,10]（fsrs-rs init_difficulty）。 */
function initDifficulty(parameters, rating) {
  const r = clampRating(rating)
  return clampNum(parameters[4] - Math.exp(parameters[5] * (r - 1)) + 1, MIN_DIFFICULTY, MAX_DIFFICULTY)
}

/** R(t) = (1 + FACTOR·t/S)^DECAY，t、S 单位都是天；夹在 (0,1]。 */
function retrievabilityAt(stability, elapsedDays) {
  const s = clampNum(num(stability, MIN_STABILITY), MIN_STABILITY, MAX_STABILITY)
  const t = Math.max(0, num(elapsedDays, 0))
  return clampNum(Math.pow(1 + FACTOR * t / s, DECAY), 0, 1)
}

/** 间隔反解：t = S·(R^(1/DECAY) - 1)/FACTOR（由衰减公式直接解出，含 dr=0.9 ⇒ t=S 的自检）。 */
function intervalFromStability(stability, desiredRetention) {
  const s = clampNum(num(stability, MIN_STABILITY), MIN_STABILITY, MAX_STABILITY)
  const dr = clampRetention(desiredRetention)
  const raw = s * (Math.pow(dr, 1 / DECAY) - 1) / FACTOR
  if (!Number.isFinite(raw)) return MIN_INTERVAL_DAYS
  return clampNum(Math.round(raw), MIN_INTERVAL_DAYS, MAX_INTERVAL_DAYS)
}

/** recall 增长式：S' = S·(1 + e^{w8}·(11-D)·S^{-w9}·(e^{(1-R)w10}-1)·hard/easy 修正)（fsrs-rs next_recall_stability）。 */
function recallStability(parameters, difficulty, stability, retrievability, rating) {
  const bonus = rating === 2 ? parameters[15] : rating === 4 ? parameters[16] : 1
  const growth = Math.exp(parameters[8])
    * (11 - clampNum(difficulty, MIN_DIFFICULTY, MAX_DIFFICULTY))
    * Math.pow(clampNum(stability, MIN_STABILITY, MAX_STABILITY), -parameters[9])
    * (Math.exp((1 - retrievability) * parameters[10]) - 1)
    * bonus
  return stability * (1 + Math.max(0, growth))
}

/** forget 更新式：S' = w11·D^{-w12}·((S+1)^{w13}-1)·e^{(1-R)w14}，并保证「忘记必不升」（fsrs-rs next_forget_stability）。 */
function forgetStability(parameters, difficulty, stability, retrievability) {
  const raw = parameters[11]
    * Math.pow(clampNum(difficulty, MIN_DIFFICULTY, MAX_DIFFICULTY), -parameters[12])
    * (Math.pow(clampNum(stability, MIN_STABILITY, MAX_STABILITY) + 1, parameters[13]) - 1)
    * Math.exp((1 - retrievability) * parameters[14])
  return Math.min(raw, stability)
}

/** 当日短期复习：S' = S·e^{w17(rating-3+w18)}（fsrs-rs next_short_term_stability，仅 elapsed<1 天启用）。 */
function shortTermStability(parameters, stability, rating) {
  return stability * Math.exp(parameters[17] * (clampRating(rating) - 3 + parameters[18]))
}

/** D' = 均值回归：w7·D0(4) + (1-w7)·(D - w6(rating-3))，夹在 [1,10]（fsrs-rs next_difficulty）。 */
function nextDifficulty(parameters, difficulty, rating) {
  const deltaD = -parameters[6] * (clampRating(rating) - 3)
  const candidate = clampNum(difficulty + deltaD, MIN_DIFFICULTY, MAX_DIFFICULTY)
  return clampNum(parameters[7] * initDifficulty(parameters, 4) + (1 - parameters[7]) * candidate, MIN_DIFFICULTY, MAX_DIFFICULTY)
}

// ---------- state 归一化与旧数据迁移 ----------
/** 把任意 DSR state 归一化成规范结构；识别不出 DSR（无 stability 数值）返回 null。 */
export function normalizeState(input) {
  const src = object(input)
  const stability = finite(src.stability)
  if (stability === null) return null
  const reps = Math.max(0, Math.floor(num(src.reps, 0)))
  const lapses = Math.max(0, Math.floor(num(src.lapses, 0)))
  const lastReviewMs = parseTime(src.lastReviewAt || src.last_review || src.lastReviewed)
  const dueMs = parseTime(src.due)
  return {
    stability: round6(clampNum(stability, MIN_STABILITY, MAX_STABILITY)),
    difficulty: round6(clampNum(num(src.difficulty, initDifficulty(DEFAULT_PARAMETERS, 3)), MIN_DIFFICULTY, MAX_DIFFICULTY)),
    reps,
    lapses,
    desiredRetention: clampRetention(src.desiredRetention),
    lastReviewAt: lastReviewMs === null ? '' : new Date(lastReviewMs).toISOString(),
    ...(dueMs === null ? {} : { due: new Date(dueMs).toISOString() }),
    interval: Math.max(0, Math.floor(num(src.interval, 0))),
    algorithm: typeof src.algorithm === 'string' ? src.algorithm.slice(0, 40) : '',
    version: FSRS_STATE_VERSION,
  }
}

/**
 * 旧数据 → DSR。优先级：显式 halfLifeDays > card.srs.halfLifeDays >
 * card.srs.interval（旧 SM-2 排期近似「R≈0.9 的到期天数」）> 120 天默认半衰期（mastery.mjs 常数）。
 * difficulty 无法从旧数据推断，取中性值 D0(3)。反向无损见 toLegacy。
 */
export function fromLegacy(input) {
  const { card, halfLifeDays } = object(input)
  const src = object(card)
  const srs = object(src.srs)
  let stability
  const explicitHalfLife = finite(halfLifeDays) ?? finite(srs.halfLifeDays)
  if (explicitHalfLife !== null && explicitHalfLife > 0) {
    stability = clampNum(explicitHalfLife * HALF_LIFE_TO_STABILITY, MIN_STABILITY, MAX_STABILITY)
  } else {
    const interval = finite(srs.interval)
    stability = interval !== null && interval > 0
      // 旧 SM-2 的 interval 就是「下次大致到期日」，视为当前 stability 的观测近似。
      ? clampNum(interval, MIN_STABILITY, MAX_STABILITY)
      : clampNum(LEGACY_DEFAULT_HALF_LIFE_DAYS * HALF_LIFE_TO_STABILITY, MIN_STABILITY, MAX_STABILITY)
  }
  const lastMs = parseTime(srs.lastReviewed || srs.due || src.updatedAt)
  return {
    stability: round6(stability),
    difficulty: round6(initDifficulty(DEFAULT_PARAMETERS, 3)),
    reps: Math.max(0, Math.floor(num(srs.reps, 0))),
    lapses: Math.max(0, Math.floor(num(srs.lapses, 0))),
    desiredRetention: DEFAULT_DESIRED_RETENTION,
    lastReviewAt: lastMs === null ? '' : new Date(lastMs).toISOString(),
    ...((() => { const t = parseTime(srs.due); return t === null ? {} : { due: new Date(t).toISOString() } })()),
    interval: Math.max(0, Math.floor(num(srs.interval, 0))),
    algorithm: 'legacy',
    version: FSRS_STATE_VERSION,
  }
}

/** DSR → 旧兼容字段（半衰期在 R=0.9 交点对齐：h = S / 0.1520 = S·ln2/(-ln0.9)）。 */
export function toLegacy(input) {
  const { state } = object(input)
  const normalized = normalizeState(state) || normalizeState(object(state).fsrs) || fromLegacy({ card: state })
  const stability = clampNum(num(normalized.stability, MIN_STABILITY), MIN_STABILITY, MAX_STABILITY)
  const halfLifeDays = round6(stability / HALF_LIFE_TO_STABILITY)
  const interval = Math.max(MIN_INTERVAL_DAYS, Math.round(stability))
  return {
    halfLifeDays,
    interval,
    ease: 2.5, // 兼容占位：SM-2 的 ease 在 DSR 下不再参与调度，保留字段防旧渲染读取 undefined。
    reps: normalized.reps,
    lapses: normalized.lapses,
    due: normalized.due || normalized.lastReviewAt || '',
    lastReviewed: normalized.lastReviewAt,
  }
}

/** 读卡片：优先嵌套 DSR（card.srs.fsrs / card.fsrs），否则走 fromLegacy，保证旧库直接可读。 */
function readCardState(card) {
  const src = object(card)
  const direct = normalizeState(src)
  if (direct) return direct
  const nested = normalizeState(object(src.fsrs || src.dsr || object(src.srs).fsrs))
  if (nested) return nested
  return fromLegacy({ card: src })
}

// ---------- 导出 API ----------

/**
 * 首次复习初始化：S0 = w[rating-1]，D0 = w4 - e^{w5(rating-1)} + 1（均为公式，非拍脑袋常数表）。
 * 传入已有 DSR state 且 reps>0 时原样归一化返回（幂等），不做二次初始化。
 */
export function initializeState(input) {
  const { rating = 3, elapsedDays = 0, reps = 0, state = null, parameters = null, now } = object(input)
  const p = normalizeParameters(parameters)
  const existing = normalizeState(state) || normalizeState(object(state).fsrs)
  if (existing && existing.reps > 0 && Math.floor(num(reps, existing.reps)) === existing.reps) return existing
  const r = clampRating(rating)
  const at = toDate(now)
  const stability = clampNum(initStability(p, r), MIN_STABILITY, MAX_STABILITY)
  const interval = intervalFromStability(stability, DEFAULT_DESIRED_RETENTION)
  return {
    stability: round6(stability),
    difficulty: round6(initDifficulty(p, r)),
    reps: 1,
    lapses: r === 1 ? 1 : 0,
    desiredRetention: DEFAULT_DESIRED_RETENTION,
    lastReviewAt: at.toISOString(),
    due: new Date(at.getTime() + interval * DAY).toISOString(),
    interval,
    algorithm: FSRS_ALGORITHM,
    version: FSRS_STATE_VERSION,
    ...(elapsedDays ? { firstElapsedDays: round6(Math.max(0, num(elapsedDays, 0))) } : {}),
  }
}

/**
 * 一次复习后的 DSR 更新。state 来源：card 本身、card.srs.fsrs、card.fsrs，
 * 都没有则按旧数据 fromLegacy。elapsedDays 缺省由 lastReviewAt 与 now 推算。
 * 分支：elapsed<1 且 rating≥2 → 短期公式；rating=1 → forget 公式（必不升）；其余 → recall 公式。
 */
export function nextState(input) {
  try {
    const { card, rating = 3, elapsedDays, now, parameters = null, desiredRetention } = object(input)
    const p = normalizeParameters(parameters)
    const at = toDate(now)
    const base = readCardState(card)
    const r = clampRating(rating)
    const supplied = finite(elapsedDays)
    const t = supplied !== null ? Math.max(0, supplied) : daysBetween(base.lastReviewAt, at)
    const stabilityBefore = clampNum(base.stability, MIN_STABILITY, MAX_STABILITY)
    const retrievability = retrievabilityAt(stabilityBefore, t)
    let stability
    if (t < 1 && r >= 2) stability = shortTermStability(p, stabilityBefore, r)
    else if (r === 1) stability = forgetStability(p, base.difficulty, stabilityBefore, retrievability)
    else stability = recallStability(p, base.difficulty, stabilityBefore, retrievability, r)
    stability = clampNum(stability, MIN_STABILITY, MAX_STABILITY)
    const difficulty = clampNum(nextDifficulty(p, base.difficulty, r), MIN_DIFFICULTY, MAX_DIFFICULTY)
    const dr = clampRetention(desiredRetention ?? base.desiredRetention)
    const interval = intervalFromStability(stability, dr)
    return {
      stability: round6(stability),
      difficulty: round6(difficulty),
      reps: base.reps + 1,
      lapses: base.lapses + (r === 1 ? 1 : 0),
      desiredRetention: dr,
      lastReviewAt: at.toISOString(),
      due: new Date(at.getTime() + interval * DAY).toISOString(),
      interval,
      retrievabilityAtReview: round6(retrievability),
      elapsedDaysAtReview: round6(t),
      algorithm: FSRS_ALGORITHM,
      version: FSRS_STATE_VERSION,
    }
  } catch {
    // 理论上不可达（所有入口都已归一化）；兜底返回一份中性 DSR，绝不把异常抛给路由层。
    return initializeState({ rating: 3, now })
  }
}

/** 由 stability 反推目标留存率下的间隔天数；夹在 [1, 36500]。desiredRetention 是用户可调落点。 */
export function nextInterval(input) {
  const { state, desiredRetention = DEFAULT_DESIRED_RETENTION } = object(input)
  const normalized = normalizeState(state) || readCardState(state)
  return intervalFromStability(normalized.stability, desiredRetention)
}

/** 此刻的预估回忆率 R：刚复习完（t=0）为 1，随时间单调下降，t=S 时为 0.9。 */
export function rateNow(input) {
  const { state, now } = object(input)
  const normalized = normalizeState(state) || readCardState(state)
  return round6(retrievabilityAt(normalized.stability, daysBetween(normalized.lastReviewAt, toDate(now))))
}

/**
 * 长期习惯化的护栏值（可选函数，依据说明）：
 * FSRS 官方公式没有「习惯收敛点」，recall 增长项含 S^{-w9}，随 S 增大而趋近 0 但恒为正，
 * 理论上稳定度无界缓增。因此本函数不发明收敛模型，只返回工程上真正的上限护栏
 * min(stability, MAX_STABILITY)（与排期间隔 36500 天上限同源），供巡检展示。
 */
export function stabilityAfterHabit(input) {
  const { state } = object(input)
  const normalized = normalizeState(state) || readCardState(state)
  return round6(Math.min(normalized.stability, MAX_STABILITY))
}

/**
 * 诚实的粗校准：绝不做梯度训练。按历史「预测回忆率 vs 实际回忆成败」的平均误差，
 * 对 recall 增长基数 w[8] 做一次 ±MAX_FIT_RELATIVE_CHANGE（5%）以内的有界乘法修正；
 * 样本不足（< MIN_FIT_SAMPLES）时原样返回 initial。calibrated 恒为 false。
 * history 条目：{ rating | correct, elapsedDays?, stability?, predictedRetrievability? }，超长截断。
 */
export function fitParameters(history = [], { initial = DEFAULT_PARAMETERS } = {}) {
  const base = normalizeParameters(initial)
  const rows = (Array.isArray(history) ? history : []).slice(0, MAX_HISTORY_INPUT)
  let samples = 0
  let predictedSum = 0
  let outcomeSum = 0
  for (const raw of rows) {
    const entry = object(raw)
    const rating = finite(entry.rating)
    const outcome = entry.correct === true ? 1 : entry.correct === false ? 0
      : rating !== null ? (clampRating(rating) >= 3 ? 1 : 0) : null
    if (outcome === null) continue
    const predictedExplicit = finite(entry.predictedRetrievability ?? entry.predicted)
    const stability = finite(entry.stability)
    const elapsed = finite(entry.elapsedDays)
    const predicted = predictedExplicit !== null
      ? clampNum(predictedExplicit, 0, 1)
      : stability !== null && elapsed !== null ? retrievabilityAt(stability, elapsed) : null
    if (predicted === null) continue
    samples += 1
    predictedSum += predicted
    outcomeSum += outcome
  }
  const evidence = { samples, minSamples: MIN_FIT_SAMPLES }
  if (samples < MIN_FIT_SAMPLES) {
    return { parameters: base, calibrated: false, evidence: { ...evidence, reason: '样本不足，未做任何调整', adjustment: 0 } }
  }
  const predictedMean = predictedSum / samples
  const observedMean = outcomeSum / samples
  const error = clampNum(observedMean - predictedMean, -1, 1)
  const delta = clampNum(error * 0.25, -MAX_FIT_RELATIVE_CHANGE, MAX_FIT_RELATIVE_CHANGE)
  const multiplier = round6(1 + delta)
  const parameters = [...base]
  parameters[8] = round6(base[8] * multiplier)
  return {
    parameters,
    calibrated: false,
    evidence: {
      ...evidence,
      predictedRetrievability: round6(predictedMean),
      observedRecall: round6(observedMean),
      error: round6(error),
      adjustedIndex: 8,
      multiplier,
      bounded: true,
      maxRelativeChange: MAX_FIT_RELATIVE_CHANGE,
      method: '有界线性启发式 · 非梯度训练 · 非真正参数拟合',
    },
  }
}

/** 给用户/巡检看的短解释：只报调度模型数值，不下「你掌握了」这类结论。 */
export function explain(input) {
  try {
    const { card, now, desiredRetention } = object(input)
    const at = toDate(now)
    const state = readCardState(card)
    const retrievability = retrievabilityAt(state.stability, daysBetween(state.lastReviewAt, at))
    const dr = clampRetention(desiredRetention ?? state.desiredRetention)
    const interval = intervalFromStability(state.stability, dr)
    const due = state.lastReviewAt
      ? new Date(Date.parse(state.lastReviewAt) + interval * DAY).toISOString()
      : state.due || at.toISOString()
    return {
      stability: round6(state.stability),
      difficulty: round6(state.difficulty),
      retrievability: round6(retrievability),
      desiredRetention: dr,
      intervalDays: interval,
      due,
      reps: state.reps,
      lapses: state.lapses,
      text: `距上次复习约 ${round6(daysBetween(state.lastReviewAt, at))} 天，当前预估回忆率 ${Math.round(retrievability * 100)}%；`
        + `记忆稳定度约 ${round6(state.stability)} 天、难度 ${round6(state.difficulty)}/10。`
        + `按目标留存率 ${Math.round(dr * 100)}%，下次安排在 ${due.slice(0, 10)}。`
        + '以上只是排期模型的数值估计，不代表你对该内容的掌握程度。',
    }
  } catch {
    return { stability: null, difficulty: null, retrievability: null, desiredRetention: DEFAULT_DESIRED_RETENTION, intervalDays: null, due: '', text: '这张卡的状态数据无法读取，排期模型暂无法给出估计。' }
  }
}
