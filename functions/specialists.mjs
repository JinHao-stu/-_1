/**
 * 专家名单与执行器。
 * ------------------------------------------------------------
 * 站长的要求：全站的每个能力（视频、思维导图、SVG、实验、测验、考试、游戏、音乐、限时考试）
 * 都要"有人负责"，在需要时为这一次讲授做贡献。
 *
 * 以前这些能力散在一条超长提示词里，靠模型自觉；现在每个能力是**一条数据**：
 *   id / label / blockType / 提示词 / 超时 / 输出形状
 * 加一个能力只加一条，不改执行器、不改分支——这就是"不写死"的具体样子。
 *
 * 执行器 runSpecialist 只负责：拼上下文 → 调一次模型 → 用 ui-protocol 归一化 → 失败返回 null。
 * 任何一个专家失败都不影响其他专家，也不影响主讲老师。
 */
const BASE_SPECIALISTS = [
  {
    id: 'video',
    label: '视频',
    blockType: 'video_suggestion',
    timeoutMs: 12000,
    ask: '给 1–2 个真实可点开的视频/百科页（bilibili/youtube/baike/wiki 的官方搜索页或条目页），不编造 id；title 用视频站上的真实叫法，reason 写"你也可以看这个：…"。只输出 JSON 数组。',
  },
  {
    id: 'mindmap',
    label: '思维导图',
    blockType: 'diagram',
    timeoutMs: 15000,
    ask: '把概念整理成一张思维导图：layout=tree，12–24 个节点、3–5 个一级分支，保留因果或层级关系。只输出一个 JSON 对象。',
  },
  {
    id: 'svg',
    label: '示意图',
    blockType: 'svg',
    timeoutMs: 15000,
    ask: '画一张**能说明机制**的示意图（不是装饰）：viewBox 0 0 520 240，受控元素 rect/circle/line/path/text，文字用 fontSize 13–14、fill var(--ink-1)。只输出一个 JSON 对象。',
  },
  {
    id: 'lab',
    children: ['svg'],
    label: '可交互实验',
    blockType: 'sim',
    timeoutMs: 18000,
    ask: '设计一个可动手的实验：engine 按概念选（clt/regression/bayes/projectile/model），必须带 predict（先预测）与 task（动手任务）；参数要真的能改变结果。只输出一个 JSON 对象。',
  },
  {
    id: 'game',
    children: ['quiz'],
    label: 'HTML 小游戏',
    blockType: 'code',
    timeoutMs: 20000,
    ask: '现写一局自包含的 HTML 小游戏（单个 code 块，kind=html）：目标、操作、判定、得分、重开都在里面，配色用 CSS 变量，caption 写清它在练什么。不要用站内预置游戏。只输出一个 JSON 对象。',
  },
  {
    id: 'quiz',
    label: '检查题',
    blockType: 'quiz',
    timeoutMs: 12000,
    ask: '出 2–3 道很简单的检查题（标题写"小狗题"），每题 2–4 个选项、每个选项都要 feedback；如果已知学生最弱的一面，错项要写这一面最常见的两种误用。只输出一个 JSON 对象。',
  },
  {
    id: 'exam',
    label: '模拟考',
    blockType: 'quiz',
    timeoutMs: 15000,
    ask: '出 3 道限时考题（timeLimitSec 60–180），难度递进；不给答案，feedback 只写"对在哪/错在哪"。只输出一个 JSON 对象。',
  },
  {
    id: 'music',
    label: '放松音频',
    blockType: 'prose',
    timeoutMs: 8000,
    ask: '给一条"累了可以听 3 分钟"的建议：只写一句具体推荐（曲风/场景/时长），不要链接、不要编造曲名。输出一个 prose 块。',
  },
  {
    id: 'timer',
    label: '计时器',
    blockType: 'steps',
    timeoutMs: 8000,
    ask: '给一个"现在就做"的限时动作：一步，5 分钟内能完成，写清做什么、几分钟、做完看什么。输出一个 steps 块（1 步）。',
  },
  {
    id: 'research',
    children: ['browser'],
    label: '科研连接',
    blockType: 'prose',
    timeoutMs: 15000,
    ask: '把这个概念连到真实研究：一段 3–5 行的 prose（variant=example），说明它在哪类研究里出现、研究者真正关心的问题是什么；不确定就写"我不确定具体文献"，不要编造引用。',
  },
]

/*
 * 模块专家：站里每个能"为这节课出产东西"的模块，都要有一位负责人。
 * 键就是 Shell.jsx 里的模块 id —— 模块与专家一一对应，测试会核对 VIEWS，
 * 新加模块却没给专家，测试直接失败（而不是像以前那样悄悄没有）。
 * 这是"数据驱动"与"写死在代码里"的区别：名单是数据，覆盖性由测试保证。
 */
export const MODULE_SPECIALISTS = Object.freeze({
  vault: { label: '笔记资料', blockType: 'prose', timeoutMs: 14000, ask: '从学习者的笔记库里找 2–3 段与概念直接相关的材料，写成一段 prose（variant=example），每段前标出笔记标题；找不到就如实说"你的笔记里没有直接相关的"。' },
  palace: { children: ['mindmap'], label: '知识图谱', blockType: 'diagram', timeoutMs: 15000, ask: '把概念放进他已有的知识结构里：产出一张 diagram（radial），中心是概念，一圈是前置与相关概念，只保留已有节点，不发明新概念。' },
  canvas: { label: '白板推导', blockType: 'svg', timeoutMs: 16000, ask: '用白板的方式把推导画出来：svg 里逐步标数字 1→2→3，每步一句短语，箭头连起来，让人一眼看出先后。' },
  browser: { label: '资料检索', blockType: 'prose', timeoutMs: 15000, ask: '给 2 条真实可打开的资料（优先官方文档/百科），写成 prose 并在句末标出链接；不确定的链接不要给。' },
  workflows: { label: '可复现步骤', blockType: 'steps', timeoutMs: 14000, ask: '把"怎么自己做一遍"写成可复现步骤：每步一个动作 + 一个检查点（做完怎么知道对了），最多 4 步。' },
  cards: { label: '闪卡', blockType: 'flashcards', timeoutMs: 10000, ask: '把关键区分做成 5–8 张闪卡：正面一个具体问题，背面一句答案；不许出现"解释一下"这种空泛正面。' },
  plan: { label: '学习排期', blockType: 'plan_tasks', timeoutMs: 12000, ask: '给这节课配 3 个 15 分钟内能做完的练习，排进未来三天；每一项写清做什么、多久、什么时候检查。' },
  teams: { label: '专家分歧', blockType: 'prose', timeoutMs: 16000, ask: '呈现这个结论上两种不同立场（例如理论派 vs 工程派）各一句最强论证，再给一句"分歧的关键在哪"；不许和稀泥。' },
  commons: { label: '真实经验', blockType: 'prose', timeoutMs: 14000, ask: '给一个真实场景里的经验教训（谁在什么情况下踩过什么坑），写成 prose（variant=counterexample），不要编造人名与机构。' },
  dream: { label: '联想类比', blockType: 'prose', timeoutMs: 12000, ask: '给一个跨领域的类比（生活/工程/自然界任选其一），要求类比在**同一个机制**上成立，并指出类比在哪里失效。' },
  community: { label: '常见误区', blockType: 'prose', timeoutMs: 14000, ask: '列出这个主题上最常见的两个误解，每个用一句话写"错在哪"，再给一句正确说法。' },
  receipt: { label: '复盘清单', blockType: 'steps', timeoutMs: 10000, ask: '给一张课后复盘清单：三步，每步一个问题（今天学会了什么/还卡在哪/下次先做什么），5 分钟能写完。' },
})

export const MODULE_SPECIALIST_IDS = Object.freeze(Object.keys(MODULE_SPECIALISTS))

export const SPECIALISTS = Object.freeze([
  ...BASE_SPECIALISTS,
  ...Object.entries(MODULE_SPECIALISTS)
    .filter(([id]) => !BASE_SPECIALISTS.some((item) => item.id === id))
    .map(([id, item]) => ({ id, ...item })),
])

/*
 * 委派预算：深度最多 2 层（统筹 → 专家 → 子代理）、每个专家最多 2 个子代理、
 * 单个阶段最多 8 次调用。削减顺序是**先子代理、再备份重试**，主交付永远优先——
 * 预算收紧只会少一些锦上添花，不会让课变差。
 */
export const SPECIALIST_LIMITS = Object.freeze({ maxDepth: 2, maxChildren: 2, maxPerPhase: 8 })

export const SPECIALIST_IDS = Object.freeze(SPECIALISTS.map((item) => item.id))

export function specialistById(id) {
  return SPECIALISTS.find((item) => item.id === id) || null
}

/** 把模型输出整理成"一个块"：既接受 {type:...}，也接受包了一层的 {block:{...}}。 */
export function toBlock(raw, blockType) {
  const pick = raw && typeof raw === 'object' ? (raw.block && typeof raw.block === 'object' ? raw.block : raw) : null
  if (!pick || typeof pick !== 'object') return null
  if (!pick.type) return null
  // 专家只能产出自己那一种块：防止"视频专家"给你一段散文
  if (blockType && pick.type !== blockType && !(blockType === 'code' && pick.type === 'code')) return null
  return pick
}

/**
 * 跑一个专家。ctx: { concept, question, context, learnerBrief, weakFacet }
 * deps: { callModel }  —— 失败返回 null，绝不抛。
 */
export async function runSpecialist(id, ctx = {}, deps = {}) {
  const spec = specialistById(id)
  if (!spec || typeof deps.callModel !== 'function') return null
  const prompt = [
    `概念：${String(ctx.concept || ctx.question || '').slice(0, 120)}`,
    ctx.question ? `学习者原话：${String(ctx.question).slice(0, 300)}` : '',
    ctx.learnerBrief ? `学情：${String(ctx.learnerBrief).slice(0, 400)}` : '',
    ctx.weakFacet ? `他最弱的一面：${String(ctx.weakFacet).slice(0, 40)}` : '',
    ctx.context ? `材料：${String(ctx.context).slice(0, 900)}` : '',
    '',
    `你只负责"${spec.label}"这一件事，不要讲课、不要解释思路。`,
    spec.ask,
  ].filter(Boolean).join('\n')
  try {
    const answer = await deps.callModel({
      system: '你是一个只做单一交付物的专家。只输出要求的 JSON，不要多余文字，不要 Markdown 围栏。',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.5,
      maxTokens: spec.blockType === 'code' ? 4000 : 1600,
      timeoutMs: spec.timeoutMs,
    })
    let parsed = null
    try { parsed = JSON.parse(String(answer || '').trim().replace(/^```json\s*|```$/g, '')) } catch { return null }
    return toBlock(parsed, spec.blockType)
  } catch {
    return null
  }
}

/**
 * 带备份的专家：主专家失败（超时/类型不对/空输出）时，用"最小交付"再试一次。
 * 站长要求"很多角色都要有备份"——备份不是另一个模型，而是同一位专家改用最省的产出，
 * 这样多一次调用也不会把单请求推过 60 秒（备份提示词只要求 1 个最小交付）。
 */
export async function runSpecialistWithBackup(id, ctx = {}, deps = {}) {
  const primary = await runSpecialist(id, ctx, deps)
  if (primary) return primary
  const spec = specialistById(id)
  if (!spec || typeof deps.callModel !== 'function') return null
  const prompt = [
    `概念：${String(ctx.concept || ctx.question || '').slice(0, 80)}`,
    `你只负责"${spec.label}"，只要**一个最小可用**的交付物，不求完整。`,
    spec.ask,
  ].filter(Boolean).join('\n')
  try {
    const answer = await deps.callModel({
      system: '只输出要求的 JSON，不要多余文字，不要 Markdown 围栏。',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.4,
      maxTokens: spec.blockType === 'code' ? 1800 : 700,
      timeoutMs: Math.min(10000, spec.timeoutMs),
    })
    let parsed = null
    try { parsed = JSON.parse(String(answer || '').trim().replace(/^```json\s*|```$/g, '')) } catch { return null }
    return toBlock(parsed, spec.blockType)
  } catch {
    return null
  }
}


/**
 * 带委派树的专家：主交付 → （失败时）≤2 个声明的子代理 → （仍空时）最小交付重试。
 * 深度≥2 的专家不能再往下委派；子代理数量由 SPECIALIST_LIMITS 截断。
 */
export async function runSpecialistTree(id, ctx = {}, deps = {}, depth = 1) {
  const primary = await runSpecialist(id, ctx, deps)
  if (primary) return primary
  const spec = specialistById(id)
  const children = Array.isArray(spec?.children) ? spec.children.slice(0, SPECIALIST_LIMITS.maxChildren) : []
  if (depth < SPECIALIST_LIMITS.maxDepth && children.length) {
    const kids = await Promise.all(children.map((child) => runSpecialist(child, ctx, deps)))
    const first = kids.find(Boolean)
    if (first) return first
  }
  return runSpecialistWithBackup(id, ctx, deps)
}
