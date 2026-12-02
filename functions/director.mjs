/**
 * COISLE v6 · Director（唯一主循环的骨架）
 * ------------------------------------------------------------
 * 听见 → 理解 → 表态 → 推进 → 沉淀。
 * 关键立场：
 *  - 不让用户分类：模式/深度都由内部推断，用户只说自己的话。
 *  - 系统要有立场：可以鼓励、追问、反驳、承认不确定、陪伴。
 *  - 每轮只推进一个动作；候选 2–4 个，评分可解释；接近时最多给两个选择。
 *  - 纯函数优先：不直接调模型，能力通过 runMove 注入，方便测试与替换。
 */

export const STANCES = Object.freeze(['encourage', 'probe', 'pushback', 'uncertain', 'support', 'acknowledge'])

export const MOVES = Object.freeze(['explain', 'ask', 'research', 'simulate', 'quiz', 'note', 'capture_seed', 'retrieve', 'plan', 'rest', 'soothe', 'offer_break', 'offer_music'])

export const MOVE_COST = Object.freeze({
  explain: 1,
  ask: 1,
  research: 4,
  simulate: 2,
  quiz: 2,
  note: 1,
  capture_seed: 1,
  retrieve: 1,
  plan: 2,
  rest: 0,
  // 安抚与休息不烧预算；音乐是用户选项，成本记 1（要走一次检索）。
  soothe: 0,
  offer_break: 0,
  offer_music: 1,
})

const CONFUSION = /不懂|不会|卡住|卡在|搞混|迷糊|听不懂|看不明白|还是不明白|没懂|晕/
const IDEA = /我在想|我想到|我觉得|我认为|在我看来|是不是|能不能|有没有可能|假设|如果.*会怎样|有个想法|一个思路/
const ABSOLUTE = /一定|必然|所有|从来|永远|绝对|肯定|完全/
const CORRECTION = /不对|错了|不是这样|你说错|搞错/
const FACTUAL = /是什么|为什么|怎么|多少|区别|定义|证明|推导|原理/
// 明确要“被讲明白”的说法：这类请求的正确答案是讲，不是反问，也不是先去检索。
const LESSON = /讲讲|讲一下|讲透|系统讲|从头讲|仔细讲|教我|带我学|解释一下|怎么理解|如何理解|什么是|是什么|什么区别|怎么证|怎么求|推导一遍|证明一下|看不懂|没听懂|不会做|通俗点|简单点/
const TASK = /作业|截止|考试|复习|明天|今天|周[一二三四五六日]|deadline|ddl/i
const FRUSTRATION = /烦|累|焦虑|崩溃|不想学|学不下去|来不及|受不了|没动力|摆烂|放弃/
const AVOIDANCE = /随便|都行|不知道|无所谓|不想|不想动|学不动|没意思|无聊|休息|明天再说|刷手机|刷会|逃避|太难了|好难|算了/
const POSITIVE = /懂了|明白了|原来如此|会了|有点意思|有用|继续|再来|谢谢|清楚了/

const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0))

/**
 * 听见：只做结构化的信号提取，不调模型。
 * @returns {{text:string, confusion:boolean, idea:boolean, absolute:boolean, correction:boolean, factual:boolean, task:boolean, frustration:boolean, vague:boolean, question:boolean}}
 */
export function listen(input) {
  const text = String(input || '').trim()
  const signals = {
    text,
    confusion: CONFUSION.test(text),
    idea: IDEA.test(text),
    absolute: ABSOLUTE.test(text),
    correction: CORRECTION.test(text),
    factual: FACTUAL.test(text),
    lesson: LESSON.test(text),
    task: TASK.test(text),
    frustration: FRUSTRATION.test(text),
    vague: text.length > 0 && text.length <= 6,
    question: /[?？]|吗|呢|怎么|为什么|什么/.test(text),
  }
  return signals
}

/**
 * 跨轮读状态：不是只看这一句，而是看最近几条用户消息、概念作答历史。
 * 只用于调整讲法，不给用户贴“懒/笨”的标签，也不写进画像。
 */
export function readLearnerState({ messages = [], concept = null, now = Date.now() } = {}) {
  const recent = (Array.isArray(messages) ? messages : [])
    .filter((message) => message?.role === 'user' && message?.content)
    .slice(-8)
  const texts = recent.map((message) => String(message.content || '').trim()).filter(Boolean)
  const frustrationCount = texts.filter((text) => FRUSTRATION.test(text)).length
  const avoidanceCount = texts.filter((text) => AVOIDANCE.test(text)).length
  const positiveCount = texts.filter((text) => POSITIVE.test(text)).length
  const shortCount = texts.filter((text) => text.length <= 4).length
  const history = Array.isArray(concept?.history) ? concept.history : []
  let recentErrors = 0
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]?.correct === true) break
    recentErrors += 1
  }
  const motivation = (avoidanceCount >= 2 || frustrationCount >= 2)
    ? 'low'
    : positiveCount >= 2 ? 'high' : 'ok'
  return {
    motivation,
    frustrationCount,
    avoidanceCount,
    positiveCount,
    shortCount,
    recentErrors,
    evidence: [
      avoidanceCount ? `回避表达 ${avoidanceCount} 次` : '',
      frustrationCount ? `挫败表达 ${frustrationCount} 次` : '',
      positiveCount ? `正反馈 ${positiveCount} 次` : '',
      recentErrors ? `连续答错 ${recentErrors} 次` : '',
      shortCount >= 3 ? '连续短回复' : '',
    ].filter(Boolean),
    at: new Date(now).toISOString(),
  }
}

/**
 * 理解：把信号叠加到学习者状态上，得到「此刻该用什么姿态」。
 * 规则优先、可解释；后续可换成模型判断，但必须保留 reason。
 */
export function chooseStance(signals, twin = {}) {
  const recentErrors = Number(twin?.recentErrors) || 0
  const confidence = clamp01(twin?.confidence)
  const motivation = String(twin?.motivation || '')
  if (signals.correction) return { stance: 'acknowledge', reason: '用户指出错误，先接受并修正' }
  if (signals.frustration || motivation === 'low' || recentErrors >= 3) return { stance: 'support', reason: motivation === 'low' ? '最近多次回避/挫败，先接住情绪并降低门槛' : '情绪信号或连续出错，先降低负担' }
  if (motivation === 'high' && !signals.confusion) return { stance: 'encourage', reason: '最近连续正反馈，先肯定再加深一点' }
  if (signals.idea && signals.absolute) return { stance: 'pushback', reason: '想法里有绝对化表述，需要给反例' }
  if (signals.idea) return { stance: 'encourage', reason: '用户提出自己的想法，先肯定再展开' }
  if (signals.confusion) return { stance: 'probe', reason: '说了不懂，但还不知道卡在哪一层' }
  if (signals.vague || (signals.question && confidence < 0.4)) return { stance: 'probe', reason: '信息不足，先问一个能改变下一步的问题' }
  return { stance: confidence < 0.5 ? 'probe' : 'uncertain', reason: confidence < 0.5 ? '把握不足，先确认' : '没有明显信号，保持中性' }
}

/**
 * 推进：生成 2–4 个候选动作。候选不是随机的，每个都带来源与理由。
 */
export function proposeMoves(signals, stance, twin = {}, { budget = 10 } = {}) {
  const candidates = []
  const add = (move, reason, w = 1) => {
    if (!MOVES.includes(move)) return
    if (MOVE_COST[move] > budget) return
    if (candidates.some((item) => item.move === move)) return
    candidates.push({ move, reason, weight: w, cost: MOVE_COST[move] })
  }
  const mastery = Number(twin?.mastery) || 0
  const due = Number(twin?.dueCards) || 0

  // 情绪状态必须与认知动作成对出现：只安慰不教学，等于把学生留在卡住的地方。
  const affect = twin?.affect && typeof twin.affect === 'object' ? twin.affect : null
  if (affect && affect.state && affect.state !== 'steady') {
    if (affect.comfort) add(affect.comfort, `状态 ${affect.state}：先接住情绪（置信 ${affect.confidence ?? '?'}）`, 1.3)
    const cognitive = affect.cognitive?.move
    if (cognitive) add(cognitive, `安抚后立刻回到认知动作：${affect.cognitive.reason || '给一个能赢的小台阶'}`, 1.4)
  }

  if (signals.correction) add('note', '把纠正后的说法记下来，避免下次再错', 1.2)
  if (signals.frustration) add('ask', '先确认最卡的一步，不继续堆内容', 1.2)
  if (signals.frustration || twin?.motivation === 'low') {
    add('rest', '允许先停一下，给一个 2 分钟就能完成的最小动作', 1.3)
    add('quiz', '只做一道最小题，重建“我能做出来”的感觉', 1.1)
  }
  if (signals.confusion) {
    add('explain', '直接给一个更小的例子，换一种讲法', 1.1)
    add('quiz', '用一道最小题定位卡在哪', 1.0)
    if (mastery < 0.5) add('retrieve', '先补先修，而不是继续往前讲', 0.9)
    add('simulate', '用一个可操作的实验让抽象关系变具体', 0.8)
  }
  if (signals.idea) {
    add('capture_seed', '先把想法存下来，不打断思路', 1.15)
    add('research', '查一下这个方向已经有什么', 0.9)
    add('ask', '问一个能让想法更具体的问题', 0.85)
  }
  if (signals.factual && !signals.lesson) {
    add('research', '需要外部证据，不能凭印象回答', 1.2)
    add('explain', '先给直觉，再给证据', 0.9)
  }
  // 要听讲解时，先讲，再检查；反问一句会把人堵在原地。
  if (signals.lesson) {
    add('explain', '用户要的是被讲明白：先给一个能抓住的版本，再决定要不要展开', 1.3)
    add('quiz', '讲完立刻用一道最小题确认是否真的通了', 0.95)
    if (mastery < 0.4) add('retrieve', '先补上这块的前置，否则讲了也接不住', 0.85)
  }
  if (signals.task) {
    add('plan', '把截止拆成今天能完成的一步', 1.1)
    add('quiz', '先测一下现在的水平，再排计划', 0.9)
  }
  if (due > 0) add('quiz', `有 ${due} 张卡到期，先用最小复习接住遗忘点`, 1.0)

  if (!candidates.length) {
    add('ask', '先问一句，确认你想往哪走', 1)
    add('explain', '直接讲一个最小版本', 0.8)
  }
  return candidates.slice(0, 4)
}

/**
 * 评分：目标相关 × 学情匹配 × 预期收益 × 把握 − 打扰成本 − 延迟。
 * v1 用可解释权重，不引入黑箱；分数只用于排序与解释。
 */
export function rankMoves(candidates, { stance, twin = {}, budget = 10, signals = null } = {}) {
  const mastery = clamp01(twin?.mastery)
  const preference = twin?.preference || ''
  const stanceBoost = {
    encourage: { capture_seed: 1.2, ask: 1.1, explain: 1.05 },
    probe: { ask: 1.25, quiz: 1.15, explain: 0.95 },
    pushback: { explain: 1.2, research: 1.05, note: 1.0 },
    uncertain: { research: 1.2, explain: 0.95 },
    support: { rest: 1.35, quiz: 1.05, ask: 1.1, explain: 1.0 },
    acknowledge: { note: 1.25, explain: 1.05 },
  }[stance] || {}
  return candidates
    .map((candidate) => {
      const relevance = candidate.weight
      const fit = candidate.move === 'explain' ? (mastery < 0.5 ? 1.15 : 0.9) : candidate.move === 'quiz' ? (mastery > 0.5 ? 1.1 : 1) : 1
      const preferenceFit = preference && candidate.move === preference ? 1.1 : 1
      // 明确要讲解时，把 explain 抬上来、把“先反问”压下去；否则用户会觉得一直在被审问。
      const lessonFit = signals?.lesson
        ? ({ explain: 1.35, quiz: 1.05, ask: 0.8, research: 0.85 }[candidate.move] || 1)
        : 1
      const stanceFit = (stanceBoost[candidate.move] || 1) * lessonFit
      const cost = candidate.cost ? 1 - Math.min(0.4, candidate.cost / (budget * 2)) : 1
      const score = relevance * fit * preferenceFit * stanceFit * cost
      return { ...candidate, score: Math.round(score * 1000) / 1000, why: `${candidate.reason}（匹配度 ${fit.toFixed(2)}，姿态 ${stance}）` }
    })
    .sort((a, b) => b.score - a.score)
}

/** 分数接近时给用户最多两个选项；否则直接选第一个。 */
export function decide(ranked, { threshold = 0.08 } = {}) {
  if (!ranked.length) return { move: null, options: [], reason: '没有可用动作' }
  const [first, second] = ranked
  if (second && first.score - second.score <= threshold) {
    return { move: first.move, options: [first, second], reason: '两个动作接近，交给用户选' }
  }
  return { move: first.move, options: [], reason: first.why }
}

export function createEpisode({ id = '', seedId = '', at = new Date().toISOString(), depth = 1 } = {}) {
  return { id: id || `ep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, seedId, startedAt: at, depth, turns: [], status: 'open' }
}

/**
 * 一轮循环。runMove 由调用方注入；不注入时只返回决策，便于测试。
 */
export async function tick({ episode = createEpisode(), input = '', twin = {}, budget = 10, runMove = null, now = new Date() } = {}) {
  const signals = listen(input)
  const stanceInfo = chooseStance(signals, twin)
  const stance = stanceInfo.stance
  const candidates = proposeMoves(signals, stance, twin, { budget })
  const ranked = rankMoves(candidates, { stance, twin, budget })
  const decision = decide(ranked)
  const turn = { at: now.toISOString(), input: signals.text.slice(0, 500), stance, stanceReason: stanceInfo.reason, move: decision.move, options: decision.options.map((item) => item.move), reason: decision.reason }
  const nextEpisode = { ...episode, turns: [...(episode.turns || []), turn].slice(-50), status: 'open' }
  if (!decision.move || typeof runMove !== 'function') return { episode: nextEpisode, signals, stance: stanceInfo, decision, output: null }
  const output = await runMove(decision.move, { signals, stance, episode: nextEpisode, now })
  return { episode: nextEpisode, signals, stance: stanceInfo, decision, output }
}