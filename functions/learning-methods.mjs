/**
 * Evidence-based study methods for COISLE lessons and expert-team tutoring.
 * The catalog is shared by cloud functions, the local server and the web client.
 * Directives only change the teaching sequence, never the evidence standard.
 */

export const STUDY_METHODS = [
  {
    id: 'retrieval-practice',
    name: '主动回忆',
    short: '先闭卷写出，再看讲解',
    steps: ['先不看材料写出已知与不确定点', '再对照材料补全缺口', '最后用自己的话复述一次'],
    directive: '在讲解前先给一个闭卷回忆任务（写出你已知的 2–3 点与一个不确定点）；学习者提交后再讲解，并在结尾再要一次不看材料的复述。',
    evidence: {
      level: 'A',
      summary: '测试效应在多种材料和间隔下稳定存在；Dunlosky 等综述评为高效用。',
      citations: [
        { authors: 'Roediger & Karpicke', year: 2006, title: 'Test-enhanced learning', doi: '10.1111/j.1467-9280.2006.01693.x' },
        { authors: 'Dunlosky et al.', year: 2013, title: 'Improving students’ learning with effective learning techniques', doi: '10.1177/1529100612453266' },
      ],
    },
  },
  {
    id: 'spaced-practice',
    name: '间隔练习',
    short: '拉开复习间隔，而不是一次学完',
    steps: ['今天完成一次短测', '隔 1–2 天再测一次', '一周后再混合复习'],
    directive: '把本轮内容拆成 2–3 个短时段，并明确下一次复习的时间点（今天/1–2 天后/一周后）；不要用一次长时间灌输代替间隔。',
    evidence: {
      level: 'A',
      summary: '间隔效应在大量实验与元分析中稳定；比集中练习更利于长期保持。',
      citations: [
        { authors: 'Cepeda et al.', year: 2006, title: 'Distributed practice in verbal recall tasks', doi: '10.1037/0033-2909.132.3.354' },
        { authors: 'Dunlosky et al.', year: 2013, title: 'Effective learning techniques', doi: '10.1177/1529100612453266' },
      ],
    },
  },
  {
    id: 'interleaving',
    name: '交错练习',
    short: '混合相近题型，训练辨别',
    steps: ['同时呈现两类相近问题', '先判断该用哪种方法', '再分别求解并比较'],
    directive: '练习阶段混合至少两类相近题型或概念，要求学习者先判断“这题属于哪类、为什么”，再作答；不要按同一题型连续刷。',
    evidence: {
      level: 'B',
      summary: '交错对迁移与辨别有帮助，但对初学者难度更高，需要配合反馈。',
      citations: [
        { authors: 'Rohrer & Taylor', year: 2007, title: 'The shuffling of mathematics problems improves learning', doi: '10.1007/s11251-006-9009-6' },
        { authors: 'Kornell & Bjork', year: 2008, title: 'Learning concepts and categories', doi: '10.1111/j.1467-9280.2008.02127.x' },
      ],
    },
  },
  {
    id: 'self-explanation',
    name: '自我解释',
    short: '每一步都问“为什么成立”',
    steps: ['读完一步先停', '解释这一步为什么成立', '指出一个适用边界或反例'],
    directive: '每讲完一个关键步骤，先让学习者解释“这一步为什么成立、换成什么条件会失效”，再继续下一步；讲解中保留一个反例。',
    evidence: {
      level: 'A',
      summary: '自我解释能提升原理理解，尤其在需要推理的材料上。',
      citations: [
        { authors: 'Chi et al.', year: 1994, title: 'Eliciting self-explanations improves understanding', doi: '10.1207/s1532690xci1204_1' },
      ],
    },
  },
  {
    id: 'elaborative-interrogation',
    name: '追问为什么',
    short: '对每个事实追问原因',
    steps: ['陈述一个事实', '问“为什么是这样”', '用材料中的机制回答'],
    directive: '不要只给结论：对每个关键事实追问一次“为什么”，并要求学习者用材料里的机制回答，而不是复述术语。',
    evidence: {
      level: 'A',
      summary: '追问为什么属于高效用方法，能促进整合性理解。',
      citations: [
        { authors: 'Dunlosky et al.', year: 2013, title: 'Effective learning techniques', doi: '10.1177/1529100612453266' },
      ],
    },
  },
  {
    id: 'worked-example',
    name: '样例渐隐',
    short: '先看完整样例，再逐步撤掉步骤',
    steps: ['完整样例', '半完成样例', '独立完成同类题'],
    directive: '对新手先给一个完整 worked example，再给一个只留最后一步的半完成样例，最后才让学习者独立解题；每一步说明依据。',
    evidence: {
      level: 'B',
      summary: '样例效应对新手的初始学习有效，需随能力提升逐步撤除。',
      citations: [
        { authors: 'Sweller & Cooper', year: 1985, title: 'The use of worked examples as a substitute for problem solving', doi: '10.1207/s1532690xci0201_3' },
      ],
    },
  },
  {
    id: 'error-analysis',
    name: '错因归类',
    short: '把错误分成概念/计算/审题',
    steps: ['标出错因类别', '写一条可验证的修正规则', '用新题验证修正'],
    directive: '批改时不要只判对错：先标出错因类别（概念/计算/审题/表达），再给一条可验证的修正规则，最后用一道新题验证修正是否生效。',
    evidence: {
      level: 'B',
      summary: '针对错误归因的反馈比单纯分数更有效，但需要具体、可执行。',
      citations: [
        { authors: 'Hattie & Timperley', year: 2007, title: 'The power of feedback', doi: '10.3102/003465430298487' },
      ],
    },
  },
  {
    id: 'dual-coding',
    name: '双编码',
    short: '文字 + 图式/结构图同时编码',
    steps: ['用一句话概括', '画出结构或流程', '用图回讲文字'],
    directive: '重要概念同时给文字与可画出的结构（流程/层级/对比表），并让学习者用图复述；不要只堆文字。',
    evidence: {
      level: 'B',
      summary: '多媒体原则与双编码支持图文结合，但装饰性图片无益。',
      citations: [
        { authors: 'Mayer', year: 2009, title: 'Multimedia Learning (2nd ed.)' },
      ],
    },
  },
  {
    id: 'deliberate-practice',
    name: '刻意练习',
    short: '锁定一个弱点反复练并即时反馈',
    steps: ['选一个具体弱点', '短时高强度重复', '每次立刻反馈并调整'],
    directive: '把训练锁定在一个可观察的弱点上，短时重复并每次立刻给反馈；不要泛泛“多练”。',
    evidence: {
      level: 'B',
      summary: '刻意练习强调明确目标、即时反馈与重复，但解释专家差异需谨慎。',
      citations: [
        { authors: 'Ericsson, Krampe & Tesch-Römer', year: 1993, title: 'The role of deliberate practice in the acquisition of expert performance', doi: '10.1037/0033-295X.100.3.363' },
      ],
    },
  },
  {
    id: 'calibration',
    name: '元认知校准',
    short: '先预测正确率，再对照结果',
    steps: ['作答前预测把握', '提交后对照实际', '校准下一次预测'],
    directive: '每题作答前让学习者给一个 0–100% 的把握度，提交后对照实际结果，指出高估/低估并调整下一次预测。',
    evidence: {
      level: 'A',
      summary: '校准训练能减少“以为自己会了”的错觉，改善学习决策。',
      citations: [
        { authors: 'Dunlosky & Rawson', year: 2012, title: 'Overconfidence produces underachievement', doi: '10.1037/a0026542' },
      ],
    },
  },
  {
    id: 'predict-observe-explain',
    name: '预测—观察—解释',
    short: '先预测结果，再做实验/推导',
    steps: ['写出预测与理由', '观察结果/推导', '解释差异'],
    directive: '在给出结果前，先让学习者预测会发生什么并写理由；再展示结果，最后解释预测与结果的差异。',
    evidence: {
      level: 'B',
      summary: 'POE 促进科学推理与概念冲突处理，适合实验与机制类材料。',
      citations: [
        { authors: 'White & Gunstone', year: 1992, title: 'Probing Understanding' },
      ],
    },
  },
  {
    id: 'contrastive-cases',
    name: '对比案例',
    short: '并排比较相似与不同',
    steps: ['给出两个相似案例', '标出关键差异', '抽象出判别规则'],
    directive: '用两个相似但关键条件不同的案例并排对比，让学习者标出差异并抽象出判别规则；避免只讲单个正例。',
    evidence: {
      level: 'B',
      summary: '对比案例有助于抽象概念与迁移，需保证关键差异清晰。',
      citations: [
        { authors: 'Schwartz & Bransford', year: 1998, title: 'A time for telling', doi: '10.1207/s1532690xci1604_4' },
      ],
    },
  },
  {
    id: 'feynman',
    name: '费曼讲解',
    short: '讲给外行听，暴露空洞',
    steps: ['用大白话讲一遍', '标出卡住的词', '回到材料补洞再讲'],
    directive: '让学习者用大白话把概念讲给一个外行听，标出讲不清的词，再回到材料补洞后重讲；不要用术语掩盖空洞。',
    evidence: {
      level: 'C',
      summary: '作为自我解释/教学式学习的组合技巧有效，但缺少独立的强实验证据。',
      citations: [
        { authors: 'Chi et al.', year: 1994, title: 'Self-explanation (mechanism overlap)', doi: '10.1207/s1532690xci1204_1' },
      ],
    },
  },
  {
    id: 'sq3r',
    name: 'SQ3R 阅读',
    short: '浏览—提问—阅读—复述—复习',
    steps: ['浏览结构', '把标题变成问题', '阅读并回答', '复述', '间隔复习'],
    directive: '阅读材料时先浏览结构并把标题改写成问题，再阅读回答，最后不看材料复述并安排复习；不要从第一行逐字读起。',
    evidence: {
      level: 'C',
      summary: 'SQ3R 包含有效的检索与提问成分，但整体证据弱于其组成方法。',
      citations: [
        { authors: 'Robinson', year: 1946, title: 'Effective Study' },
        { authors: 'Dunlosky et al.', year: 2013, title: 'Effective learning techniques', doi: '10.1177/1529100612453266' },
      ],
    },
  },
]

export const STUDY_METHOD_IDS = STUDY_METHODS.map((method) => method.id)
const BY_ID = new Map(STUDY_METHODS.map((method) => [method.id, method]))

export function normalizeStudyMethods(input) {
  const list = Array.isArray(input) ? input : []
  const seen = new Set()
  const ids = []
  for (const raw of list) {
    const id = String(raw || '').trim().slice(0, 60)
    if (!id || seen.has(id) || !BY_ID.has(id)) continue
    seen.add(id)
    ids.push(id)
    if (ids.length >= 4) break
  }
  return ids
}

export function normalizeCustomMethods(input) {
  const list = Array.isArray(input) ? input : []
  return list.slice(0, 8).map((raw, index) => {
    const item = raw && typeof raw === 'object' ? raw : {}
    const steps = (Array.isArray(item.steps) ? item.steps : [])
      .map((step) => String(step || '').trim().slice(0, 160))
      .filter(Boolean)
      .slice(0, 6)
    return {
      id: String(item.id || `custom_${index + 1}`).slice(0, 80),
      name: String(item.name || '').trim().slice(0, 40),
      summary: String(item.summary || '').trim().slice(0, 160),
      steps,
      directive: String(item.directive || '').trim().slice(0, 500),
      citation: String(item.citation || '').trim().slice(0, 200),
      createdAt: String(item.createdAt || '').slice(0, 40),
    }
  }).filter((item) => item.name && (item.directive || item.steps.length))
}

export function normalizeMethodStats(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = {}
  for (const [rawId, raw] of Object.entries(src)) {
    const id = String(rawId || '').trim().slice(0, 80)
    if (!id || (!BY_ID.has(id) && !id.startsWith('custom_'))) continue
    const sessions = Math.max(0, Math.min(100000, Math.round(Number(raw?.sessions) || 0)))
    const total = Math.max(0, Math.min(1000000, Math.round(Number(raw?.total) || 0)))
    const correct = Math.max(0, Math.min(total, Math.round(Number(raw?.correct) || 0)))
    if (!sessions && !total) continue
    out[id] = { sessions, correct, total, lastAt: String(raw?.lastAt || '').slice(0, 40) }
  }
  return out
}

export function studyMethodPrompt(prefs = {}) {
  const ids = normalizeStudyMethods(prefs?.studyMethods)
  const customs = normalizeCustomMethods(prefs?.customMethods)
  if (!ids.length && !customs.length) return ''
  const lines = []
  const picked = ids.map((id) => BY_ID.get(id)).filter(Boolean)
  if (picked.length) {
    lines.push('学习法策略（本轮必须按顺序执行；只改变教学流程，不降低证据标准）：')
    picked.forEach((method, index) => {
      lines.push(`${index + 1}. ${method.name}（证据 ${method.evidence.level}）：${method.directive}`)
    })
  }
  if (customs.length) {
    lines.push('学习者自定义学习法（同样必须执行）：')
    customs.slice(0, 3).forEach((method, index) => {
      const steps = method.steps.length ? ` 步骤：${method.steps.join(' → ')}` : ''
      lines.push(`${index + 1}. ${method.name}${method.summary ? `：${method.summary}` : ''}${method.directive ? `。${method.directive}` : ''}${steps}`)
    })
  }
  const stats = prefs?.methodStats && typeof prefs.methodStats === 'object' ? prefs.methodStats : {}
  const weak = picked.filter((method) => {
    const stat = stats[method.id]
    return stat && Number(stat.total) >= 3 && Number(stat.correct) / Math.max(1, Number(stat.total)) < 0.5
  })
  if (weak.length) {
    lines.push(`最近这些学习法正确率偏低：${weak.map((method) => method.name).join('、')}。本轮至少换一种表征（先完整样例，再半完成样例，最后独立题），不要重复同一种低效流程。`)
  }
  lines.push('共同底线：方法不能替代事实核查；缺少依据时明确写「缺乏依据」，不编造文献、数字或结论。')
  return lines.join('\n').slice(0, 1600)
}
export const PRESCRIPTION_ACTIONS = {
  'retrieval-practice': { title: '先闭卷回忆，再看答案', hint: '从到期卡开始，先写出来，再对照材料补缺。', action: { label: '开始回忆', view: 'cards', payload: { review: true } } },
  'spaced-practice': { title: '今天只做短测，1–2 天后再测', hint: '把一次长复习拆成两次短复习，间隔比时长更重要。', action: { label: '去闪卡', view: 'cards', payload: { review: true } } },
  'interleaving': { title: '混合两类题，各做 1 道', hint: '先判断题型再作答，训练辨别而不是机械重复。', action: { label: '让导师出混合题', view: 'chat', payload: { prompt: '请给我两类相近题各一道；先让我判断题型与理由，再逐题反馈。' } } },
  'self-explanation': { title: '每一步都解释“为什么成立”', hint: '讲完一步先停，让你说出机制与失效条件。', action: { label: '开始自我解释', view: 'chat', payload: { prompt: '请按自我解释法带我学一个概念：每讲一步都停下来问我为什么成立，以及什么条件下会失效。' } } },
  'elaborative-interrogation': { title: '对每个事实追问一次“为什么”', hint: '用材料里的机制回答，而不是复述术语。', action: { label: '开始追问', view: 'chat', payload: { prompt: '请用追问为什么的方式讲今天的内容：每给一个事实就问我为什么，并只依据我给的材料。' } } },
  'worked-example': { title: '完整样例 → 半完成样例 → 独立题', hint: '样例逐步撤除，别一上来就硬做。', action: { label: '要一组样例', view: 'chat', payload: { prompt: '请给一个完整样例、一个只留最后一步的半完成样例，最后再给我一道独立题。' } } },
  'error-analysis': { title: '把最近一题的错误归类', hint: '概念 / 计算 / 审题 / 表达，各写一条修正规则。', action: { label: '开始错因分析', view: 'chat', payload: { prompt: '请让我描述最近一道错题，然后帮我把错因归到概念/计算/审题/表达，并给一条可验证的修正规则。' } } },
  'dual-coding': { title: '把今日概念画成结构图', hint: '文字 + 图式同时编码，再用图复述。', action: { label: '去思维导图', view: 'mindmap' } },
  'deliberate-practice': { title: '锁定一个弱点做 3 轮短练', hint: '每轮立刻反馈，下一轮只改一个点。', action: { label: '开始刻意练习', view: 'chat', payload: { prompt: '请帮我锁定一个可观察的弱点，做 3 轮短练；每轮立刻反馈，下一轮只改一个点。' } } },
  'calibration': { title: '作答前先写把握度', hint: '提交后对照实际，标出高估或低估。', action: { label: '开始校准', view: 'chat', payload: { prompt: '请按元认知校准法出题：每题作答前都要我先写 0–100% 的把握度，提交后对照实际并指出偏差。' } } },
  'predict-observe-explain': { title: '先预测，再看结果，再解释差异', hint: '预测写理由，结果出来后再对照。', action: { label: '开始 POE', view: 'chat', payload: { prompt: '请用预测—观察—解释法带我学一个机制：先让我预测并写理由，再给结果，最后解释差异。' } } },
  'contrastive-cases': { title: '并排比较两个相近案例', hint: '标出关键差异，再抽象出判别规则。', action: { label: '要对比案例', view: 'chat', payload: { prompt: '请给两个相似但关键条件不同的案例，让我标出差异并抽象出判别规则。' } } },
  'feynman': { title: '用大白话讲给外行听', hint: '讲不清的词就是缺口，回到材料补洞。', action: { label: '开始费曼讲解', view: 'chat', payload: { prompt: '请让我用大白话把今天的概念讲给你听，标出我讲不清的词，再让我回材料补洞后重讲。' } } },
  'sq3r': { title: '标题变问题，再读再复述', hint: '先浏览结构、把标题改写成问题，再阅读回答。', action: { label: '打开资料库', view: 'vault' } },
}

export function studyPrescription(prefs = {}, { limit = 3 } = {}) {
  const ids = normalizeStudyMethods(prefs?.studyMethods).slice(0, limit)
  const customs = normalizeCustomMethods(prefs?.customMethods).slice(0, 1)
  const rows = []
  for (const id of ids) {
    const method = BY_ID.get(id)
    if (!method) continue
    const plan = PRESCRIPTION_ACTIONS[id] || {}
    rows.push({
      id,
      name: method.name,
      level: method.evidence.level,
      title: plan.title || method.short,
      hint: plan.hint || method.steps.slice(0, 2).join(' → '),
      action: plan.action || { label: '开始学习', view: 'chat', payload: { prompt: `请按「${method.name}」带我学习今天的内容。` } },
    })
  }
  for (const method of customs) {
    rows.push({
      id: method.id,
      name: method.name,
      level: 'C',
      title: method.summary || method.name,
      hint: method.steps.length ? method.steps.join(' → ') : method.directive.slice(0, 70),
      action: { label: '按我的方法开始', view: 'chat', payload: { prompt: `请严格按我的自定义学习法「${method.name}」执行：${method.directive || method.steps.join(' → ')}。` } },
    })
  }
  return rows
}
