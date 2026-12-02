/**
 * COISLE v7 · Affect（教学「情绪与节奏」层的自包含纯函数）
 * ------------------------------------------------------------
 * 职责：
 *  - 从行为信号（连错、作答间隔、回删、停顿、时长、时段、专注数据）推断学生此刻状态；
 *  - 控制「主动打扰」的预算：每节课上限、冷却、拒绝后静默；
 *  - 给出安抚建议时强制搭配一个认知动作（重讲更小台阶 / 能赢的题）；
 *  - 音乐 / 休息只作为「用户选项」生成，永不自动播放；
 *  - 产出可写入 learning.observation 的情绪账本条目。
 *
 * 为什么不能把情绪当掌握度（硬约束，不许绕过）：
 *  - 「音乐提升学习」的研究证据很薄弱（效应不稳定、多为偏好相关而非因果），
 *    把情绪/音乐信号喂进掌握度 = 把不可靠证据写进学生档案；
 *  - 情感支持只在「与认知支持整合」时才有效：只安慰不重讲，等于把学生哄回原题继续卡住；
 *  - 所以这里所有输出都显式 countsForMastery:false，情绪只调节教学节奏（下一步讲什么、
 *    什么时候停下来），绝不进入四账本的任何 facet 计算；
 *  - 关键词正则只能当弱证据：一句话里有「烦」不代表能力状态变化，行为信号才是主判据。
 *
 * 约束：纯函数、无网络、无 IO、确定性（同输入同输出）；所有输入防御式归一化并设长度上限；
 * 云端（functions/）与本地（server/）共用，禁止引入任何环境依赖。
 */

export const AFFECT_STATES = Object.freeze(['steady', 'frustrated', 'fatigued', 'overchallenged', 'bored'])
export const COMFORT_ACTIONS = Object.freeze(['soothe', 'offer_break', 'offer_music', 'reteach_smaller_step', 'winnable_quiz'])
// 认知动作与 director.mjs 的 MOVES 对齐；情绪层永远要落回其中一个。
export const COGNITIVE_MOVES = Object.freeze(['explain', 'quiz', 'retrieve', 'ask', 'simulate', 'rest'])

export const AFFECT_LIMITS = Object.freeze({
  maxEvidence: 6,
  evidenceChars: 120,
  textHintChars: 200,
  queryChars: 120,
  maxQueries: 5,
  hintList: 8,
})

// 产品硬约束：每节课主动打扰最多 2 次；两次安抚之间要有冷却；拒绝后本次会话静默。
export const MAX_INTERRUPTIONS_PER_LESSON = 2
export const DEFAULT_COOLDOWN_MS = 3 * 60 * 1000
// 低于这个置信度不值得打断学生：宁可看走眼也不打扰。
export const MIN_SOOTHE_CONFIDENCE = 0.4

const DAY = 24 * 60 * 60 * 1000

const object = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const int = (value, max) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.floor(n))) : 0
}
const millis = (value, max) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.floor(n))) : 0
}
const ratio = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null
}
const iso = (value) => {
  if (value === null || value === undefined || value === '') return ''
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}
const nowOf = (value) => {
  const stamp = value instanceof Date ? value.getTime() : Date.parse(value) || Number(value)
  return Number.isFinite(stamp) && stamp > 0 ? stamp : 0
}
const clamp01round = (value) => Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000

// 文本线索只是可选的弱证据：命中最多给 0.15，且单独命中不足以触发打扰。
const FRUSTRATION_WORDS = /烦|崩溃|受不了|学不下去|不想学|没动力|火大|心态崩|放弃/
const FATIGUE_WORDS = /困|累|熬|想睡|没精神/
const BOREDOM_WORDS = /无聊|没意思|太简单|早就懂了|烦死了这/

/**
 * 行为信号归一化：缺字段给中性默认，畸形类型不报错。
 * 关键词命中永远单独标注 weak:true，与行为证据区分。
 */
function normalizeSignals(input) {
  const raw = object(input)
  const hourRaw = Number(raw.hourOfDay ?? raw.hour)
  const focus = typeof raw.focus === 'number' || typeof raw.focus === 'string' ? { score: raw.focus } : object(raw.focus)
  // 专注分数兼容 0–1 与 0–10 两种历史口径；越界一律视作没有数据。
  const focusRaw = focus.score ?? focus.score10
  const focusNum = Number(focusRaw)
  const focusScore = Number.isFinite(focusNum) ? ratio(focusNum > 1 ? focusNum / 10 : focusNum) : null
  return {
    consecutiveErrors: int(raw.consecutiveErrors ?? raw.recentErrors, 20),
    correctStreak: int(raw.correctStreak, 20),
    answerGapMs: millis(raw.answerGapMs ?? raw.lastAnswerMs, 10 * 60 * 1000),
    idleMs: millis(raw.idleMs ?? raw.pauseMs, 10 * 60 * 1000),
    backspaces: int(raw.backspaces ?? raw.backspaceCount, 500),
    sessionMs: millis(raw.sessionMs ?? raw.elapsedMs, 6 * 60 * 60 * 1000),
    hourOfDay: Number.isFinite(hourRaw) && hourRaw >= 0 && hourRaw <= 23 ? Math.floor(hourRaw) : -1,
    focusScore,
    distractions: int(focus.distractions ?? raw.distractions ?? focus.tabSwitches, 200),
    textHint: text(raw.textHint ?? raw.utterance, AFFECT_LIMITS.textHintChars),
  }
}

function pushEvidence(list, content, weak = false) {
  if (list.length >= AFFECT_LIMITS.maxEvidence) return
  list.push({ signal: text(content, AFFECT_LIMITS.evidenceChars), weight: 0, weak })
}

/**
 * 推断此刻状态：行为信号为主判据，关键词只做加权很小的弱证据。
 * @returns {{state:string, confidence:number, evidence:Array<{signal:string,weight:number,weak:boolean}>, weakOnly:boolean}}
 */
export function inferAffect(signals, { now = Date.now() } = {}) {
  const s = normalizeSignals(signals)
  // hourOfDay 没给时从 now 推：时段是疲劳的旁证，不是罪证。
  const hour = s.hourOfDay >= 0 ? s.hourOfDay : (nowOf(now) ? new Date(nowOf(now)).getHours() : -1)
  const evidence = []

  let frustrated = 0
  if (s.consecutiveErrors >= 3) { frustrated += 0.5; pushEvidence(evidence, `连续答错 ${s.consecutiveErrors} 次`) }
  else if (s.consecutiveErrors === 2) { frustrated += 0.3; pushEvidence(evidence, '连续答错 2 次') }
  if (s.backspaces >= 8) { frustrated += 0.25; pushEvidence(evidence, `回删 ${s.backspaces} 次：反复删答案`) }
  if (s.idleMs >= 90_000 && s.consecutiveErrors >= 1) { frustrated += 0.15; pushEvidence(evidence, '出错后长时间停顿') }
  if (FRUSTRATION_WORDS.test(s.textHint)) { frustrated += 0.15; pushEvidence(evidence, '口头出现挫败表达（弱证据：仅文本线索）', true) }

  let overchallenged = 0
  if (s.consecutiveErrors >= 2 && s.answerGapMs >= 45_000) {
    overchallenged += 0.45
    pushEvidence(evidence, '答错且每题思考很久：台阶可能跨太大')
  }
  if (s.consecutiveErrors >= 4) { overchallenged += 0.25; pushEvidence(evidence, `连错 ${s.consecutiveErrors} 次且没有自己走出来的迹象`) }
  if (s.backspaces < 4 && s.consecutiveErrors >= 2 && s.answerGapMs >= 45_000) {
    overchallenged += 0.1
    pushEvidence(evidence, '停顿是思考型（删改少），更像难度错配而非情绪')
  }

  let fatigued = 0
  if (s.sessionMs >= 40 * 60 * 1000) { fatigued += 0.45; pushEvidence(evidence, `连续学习 ${Math.round(s.sessionMs / 60000)} 分钟`) }
  else if (s.sessionMs >= 25 * 60 * 1000) { fatigued += 0.2; pushEvidence(evidence, `已学 ${Math.round(s.sessionMs / 60000)} 分钟`) }
  if (hour >= 0 && hour <= 5) { fatigued += 0.25; pushEvidence(evidence, `当前 ${hour} 点：深夜时段`) }
  if (s.focusScore !== null && s.focusScore < 0.4) { fatigued += 0.2; pushEvidence(evidence, `专注数据偏低（${clamp01round(s.focusScore)}）`) }
  if (s.distractions >= 5 && s.consecutiveErrors === 0) { fatigued += 0.15; pushEvidence(evidence, `分心动作 ${s.distractions} 次`) }
  if (s.idleMs >= 120_000 && s.consecutiveErrors === 0) { fatigued += 0.2; pushEvidence(evidence, '无错但长时间空停') }
  if (FATIGUE_WORDS.test(s.textHint)) { fatigued += 0.15; pushEvidence(evidence, '口头出现疲惫表达（弱证据：仅文本线索）', true) }

  let bored = 0
  if (s.correctStreak >= 4 && s.answerGapMs > 0 && s.answerGapMs < 8_000) {
    bored += 0.45
    pushEvidence(evidence, `连对 ${s.correctStreak} 且作答远快于阅读时间：不够吃`)
  } else if (s.correctStreak >= 3 && s.answerGapMs > 0 && s.answerGapMs < 8_000) {
    bored += 0.25
    pushEvidence(evidence, '连对且秒答')
  }
  if (s.distractions >= 6 && s.consecutiveErrors === 0 && s.correctStreak >= 2) { bored += 0.15; pushEvidence(evidence, '答得顺却频繁分心：内容可能已会') }
  if (BOREDOM_WORDS.test(s.textHint)) { bored += 0.15; pushEvidence(evidence, '口头出现无聊表达（弱证据：仅文本线索）', true) }

  const scored = [
    ['frustrated', frustrated],
    ['overchallenged', overchallenged],
    ['fatigued', fatigued],
    ['bored', bored],
  ].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const [state, top] = scored[0]
  const behavior = evidence.filter((item) => !item.weak).length
  for (const item of evidence) item.weight = top > 0 ? clamp01round(item.weak ? 0.15 : Math.max(0.1, top)) : 0

  return {
    // 0.3 以下不值得贴状态标签：判为平稳，避免被弱信号牵着走。
    state: top >= 0.3 ? state : 'steady',
    confidence: clamp01round(top),
    evidence,
    weakOnly: behavior === 0 && evidence.length > 0,
    at: iso(now) || String(nowOf(now) || ''),
  }
}

/**
 * 要不要安抚：预算三闸门——置信度、每课上限、冷却；学生拒绝后本会话静默。
 * @param {object|string} state inferAffect 结果（或状态字符串 + confidence 的对象）
 * @param {object} budget { interruptions, maxInterruptions, lastInterruptionAt, refused, cooldownMs, now }
 */
export function shouldSoothe(state, budget = {}) {
  const affect = typeof state === 'string' ? { state, confidence: 1 } : object(state)
  const b = object(budget)
  const name = AFFECT_STATES.includes(affect.state) ? affect.state : 'steady'
  const confidence = ratio(affect.confidence) ?? 0
  const interruptions = int(b.interruptions ?? b.sootheCount, 99)
  const max = Math.max(0, int(b.maxInterruptions ?? MAX_INTERRUPTIONS_PER_LESSON, 10))
  const cooldownMs = millis(b.cooldownMs, DAY) || DEFAULT_COOLDOWN_MS
  const now = nowOf(b.now) || Date.now()
  const lastAt = nowOf(b.lastInterruptionAt ?? b.lastSootheAt)

  if (name === 'steady') return { soothe: false, reason: '平稳：不打扰，继续按认知计划推进' }
  if (confidence < MIN_SOOTHE_CONFIDENCE) return { soothe: false, reason: `置信度 ${confidence} 低于 ${MIN_SOOTHE_CONFIDENCE}：信号太弱，先观察不动作` }
  if (b.refused === true) return { soothe: false, reason: '学生已拒绝安抚/音乐提议：本次会话保持静默' }
  if (interruptions >= max) return { soothe: false, reason: `本课主动打扰已达上限（${max} 次）：不再打断` }
  if (lastAt && now - lastAt < cooldownMs) {
    return { soothe: false, reason: `距上次安抚 ${Math.max(0, Math.round((now - lastAt) / 1000))}s，冷却期（${Math.round(cooldownMs / 1000)}s）未过` }
  }
  return { soothe: true, reason: `${name}（置信度 ${confidence}），预算内可以打断一次`, remaining: max - interruptions }
}

/**
 * 建议动作：安抚/休息/音乐永远是「搭配认知动作」的一半。
 * 只安慰不教学是被禁止的输出，所以 cognitive 字段不可能为空。
 * @param {object} affect inferAffect 结果
 * @param {object} ledger 会话与学情（{ interruptions, refused, masteryHint, facets, acceptedMusic }），只读不写
 */
export function nextComfortMove(affect, ledger = {}) {
  const a = object(affect)
  const l = object(ledger)
  const name = AFFECT_STATES.includes(a.state) ? a.state : 'steady'
  const mastery = ratio(l.masteryHint)
  // 掌握度只用来决定「重讲哪一层」，方向是学情→动作；情绪数据永远不回流到掌握度。
  const weakFoundation = mastery !== null && mastery < 0.45

  let comfort = null
  let cognitive
  let why
  if (name === 'frustrated') {
    comfort = l.acceptedMusic === true ? 'offer_music' : 'soothe'
    cognitive = weakFoundation
      ? { move: 'explain', shape: 'smaller_step', note: '先接住情绪，再把这一步拆到能抓住的最小版本重讲' }
      : { move: 'quiz', shape: 'winnable', note: '先接住情绪，再给一道几乎必对的题重建“我能做出来”' }
    why = '烦躁时先安抚一句，但必须立刻回到一个能成功的认知动作'
  } else if (name === 'overchallenged') {
    comfort = 'soothe'
    cognitive = weakFoundation
      ? { move: 'retrieve', shape: 'prerequisite', note: '承认这题确实难：先补前置，再回到当前台阶' }
      : { move: 'explain', shape: 'smaller_step', note: '承认难度错配：重讲一个更小的台阶，而不是换句话再讲一遍' }
    why = '难度错配靠降台阶解决，安慰只是让降台阶不显得是惩罚'
  } else if (name === 'fatigued') {
    comfort = 'offer_break'
    cognitive = { move: 'quiz', shape: 'winnable', note: '休息回来后先做一道 2 分钟能完成的最小动作' }
    why = '疲劳靠休息解决；休息是提议，回来仍要有认知落点'
  } else if (name === 'bored') {
    comfort = null
    cognitive = { move: 'explain', shape: 'deeper', note: '直接加深：给一个更硬的边界问题或变式，不打断节奏' }
    why = '无聊的最短修复是提高挑战，不需要情绪动作'
  } else {
    cognitive = { move: 'explain', shape: 'continue', note: '按原计划推进' }
    why = '平稳：情绪层不介入'
  }

  const offerMusic = name === 'frustrated' || name === 'fatigued'
  return {
    comfort,
    // 休息/音乐永远以「用户选项」出现：文案不宣称提升学习，见 musicOffer 的 disclaimer。
    options: [comfort, offerMusic ? 'offer_music' : null, 'offer_break'].filter((item, index, list) => item && list.indexOf(item) === index),
    cognitive,
    why,
    respectRefusal: l.refused === true,
  }
}

/**
 * 音乐提议：只生成给用户的选项与搜索词建议，不自动播放、不发请求。
 * @param {string|Array|string[]} queryHints 主题/心情线索，或 { hints, topic, mood }
 */
export function musicOffer(queryHints) {
  const input = typeof queryHints === 'string' ? { topic: queryHints } : object(queryHints)
  const hints = (Array.isArray(input.hints) ? input.hints : Array.isArray(queryHints) ? queryHints : [])
    .map((hint) => text(hint, AFFECT_LIMITS.queryChars)).filter(Boolean).slice(0, AFFECT_LIMITS.hintList)
  const topic = text(input.topic, AFFECT_LIMITS.queryChars)
  const mood = text(input.mood, AFFECT_LIMITS.queryChars)
  const queries = []
  const addQuery = (value) => {
    const q = text(value, AFFECT_LIMITS.queryChars)
    if (q && !queries.includes(q) && queries.length < AFFECT_LIMITS.maxQueries) queries.push(q)
  }
  if (topic) addQuery(mood ? `${topic} ${mood}` : topic)
  if (topic) addQuery(`${topic} 纯音乐`)
  if (mood) addQuery(`${mood} 轻音乐`)
  addQuery('专注 白噪音')
  addQuery('钢琴 放松')

  return {
    kind: 'music_offer',
    autoPlay: false,
    userChoice: true,
    // 诚实条款：不宣称音乐提升学习——证据薄弱，这里只把它当作可选项。
    disclaimer: '想换换脑子可以听点东西；证据上音乐对学习帮助并不稳定，听不听都不影响后面的讲解。',
    queries,
    hints,
    actions: [
      { id: 'search_netease', label: '在网易云搜一首', payload: { query: queries[0] || '钢琴 放松' } },
      { id: 'open_island_music', label: '打开岛内音乐面板自己挑', payload: {} },
      { id: 'decline', label: '不用了，继续', payload: {} },
    ],
  }
}

/** 会话内计数：纯函数返回新对象，绝不原地改传入的 session。 */
export function recordInterruption(session, { now = Date.now() } = {}) {
  const s = normalizeAffectState(session)
  return {
    ...s,
    state: s.state,
    interruptions: Math.min(99, s.interruptions + 1),
    lastInterruptionAt: iso(now) || String(nowOf(now) || ''),
  }
}

/** 学生拒绝：本次会话不再自动提议（静默），但认知动作照常推进。 */
export function respectRefusal(session, { now = Date.now() } = {}) {
  const s = normalizeAffectState(session)
  return { ...s, refused: true, declinedAt: iso(now) || String(nowOf(now) || '') }
}

/**
 * 学习观测条目：写进事件账本的 learning.observation 载荷（或独立观测流）。
 * countsForMastery:false 是显式契约——四账本与掌握度计算必须跳过这类条目。
 */
export function affectLedgerEntry(affect, action = {}) {
  const a = object(affect)
  const act = typeof action === 'string' ? { comfort: action } : object(action)
  const name = AFFECT_STATES.includes(a.state) ? a.state : 'steady'
  const comfort = COMFORT_ACTIONS.includes(act.comfort) ? act.comfort : ''
  const cognitive = object(act.cognitive)
  const cognitiveMove = COGNITIVE_MOVES.includes(cognitive.move) ? cognitive.move : ''
  return {
    kind: 'affect',
    state: name,
    confidence: ratio(a.confidence) ?? 0,
    evidence: (Array.isArray(a.evidence) ? a.evidence : [])
      .map((item) => typeof item === 'string' ? text(item, AFFECT_LIMITS.evidenceChars) : text(object(item).signal, AFFECT_LIMITS.evidenceChars))
      .filter(Boolean)
      .slice(0, AFFECT_LIMITS.maxEvidence),
    weakOnly: a.weakOnly === true,
    comfort,
    cognitiveMove,
    // 情绪信号绝不参与掌握度计算；掌握度只吃 answer.graded / 四账本证据。
    countsForMastery: false,
    note: '情绪观测仅用于教学节奏；不进入掌握度、四账本与画像评分。',
    at: iso(act.at) || iso(a.at) || '',
  }
}

/**
 * 归一化历史/残缺数据：旧文档没有这些字段也要读得出、写回不崩。
 * 输入可以是 affect 推断结果、会话计数对象，或两者混合的任意畸形 JSON。
 */
export function normalizeAffectState(input) {
  const raw = object(input)
  const name = AFFECT_STATES.includes(raw.state) ? raw.state : AFFECT_STATES.includes(raw.affect?.state) ? raw.affect.state : 'steady'
  return {
    version: 1,
    state: name,
    confidence: ratio(raw.confidence ?? raw.affect?.confidence) ?? 0,
    evidence: (Array.isArray(raw.evidence) ? raw.evidence : Array.isArray(raw.affect?.evidence) ? raw.affect.evidence : [])
      .map((item) => typeof item === 'string'
        ? { signal: text(item, AFFECT_LIMITS.evidenceChars), weight: 0, weak: false }
        : { signal: text(object(item).signal ?? item, AFFECT_LIMITS.evidenceChars), weight: ratio(object(item).weight) ?? 0, weak: object(item).weak === true })
      .filter((item) => item.signal)
      .slice(0, AFFECT_LIMITS.maxEvidence),
    weakOnly: raw.weakOnly === true,
    interruptions: int(raw.interruptions ?? raw.sootheCount ?? raw.affect?.interruptions, 99),
    refused: raw.refused === true,
    lastInterruptionAt: text(raw.lastInterruptionAt ?? raw.lastSootheAt, 40),
    declinedAt: text(raw.declinedAt, 40),
    entries: (Array.isArray(raw.entries) ? raw.entries : []).slice(-AFFECT_LIMITS.hintList * 4).map((entry) => affectLedgerEntry(object(entry), {})),
    updatedAt: text(raw.updatedAt, 40),
  }
}
