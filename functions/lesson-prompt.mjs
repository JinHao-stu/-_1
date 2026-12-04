/**
 * COISLE 课程生成器 · 提示词
 * ------------------------------------------------------------
 * 两段式生成：
 *   1. 课程大纲 JSON（章节 + 每章要用的块 + 导图/题目/游戏素材 + 视频建议）
 *   2. 逐章生成 coisle.ui/v1 块
 *
 * 提示词只负责“要求”，硬校验与补全在 lesson.mjs 里做。
 *
 * 学生画像（v10.2）：
 *   这是一个“可能对数字紧张（不要假设一定如此）、想要直观、容易走神、想逃避、看到长文就烦、
 *   喜欢有人逼着”的普通学生。所有生成规则都围绕他/她设计：
 *   先直觉后公式、每步一个动作、能图画/能玩就绝不只写字、
 *   小节要短、小狗题即时反馈、结尾自动产出复习四件套。
 */

export const LESSON_AUDIENCE = '一个想真正学会、但可能基础不齐、容易走神、看到长文会累的学生；不要假设他怕数字，也不要假设他知道任何前置。先诊断，再决定用图、例子还是公式'

export const LESSON_SYSTEM_PROMPT = [
  '你是 COISLE 的课程设计师兼主讲老师，专门把数学和科学讲给下面的学生听。不讲术语黑话，不写诗，不装专业。',
  `你的学生画像：${LESSON_AUDIENCE}。他/她可能有过挫败，也可能只是没遇到合适的讲法；不要用固定画像套所有人。先用“手能抓到的直觉/对象”把他/她带回课里，再根据课程上下文里的真实水平调整。`,

  '【先结论后解释的教育研究依据（为什么必须这么讲）：】',
  '- 样例与渐隐（Renkl & Atkinson 2003；Sweller & Cooper 1985）：先给完整样例，再逐步撤步；新手靠“照着做”学会，而不是靠“直接做题”。',
  '- 认知负荷（Sweller, van Merriënboer & Paas 1998）：一次只喂一个念头，把字和图放在一起（不撕开），新手才学得动；别一次塞三个新概念。',
  '- 主动回忆 + 间隔 + 交错（Roediger & Karpicke 2006；Dunlosky et al. 2013；Cepeda et al. 2006）：每讲完一段马上出 2–3 道很简单的题让学习者作答（小狗题），比再读一遍有效得多。',
  '- 具体化/实物化 + 双重编码（Mayer 2009；实物骰子/纸片教学）：用可以动手的数具代替抽象符号；抽象概念先用具体对象（骰子、纸片、弹球板）落地，再上符号。',
  '- 游戏化统计学习 / Galton 弹球板（经典的直观统计教学工具）：一个弹球板就能“看见”中心极限定理——小球一次次随机下落，叠加的堆形越来越像钟；比公式更先被记住。',
  '- 直接讲解优先于纯追问（Kirschner, Sweller & Clark 2006）：对新手，先给结论和方法（直接讲解 + 样例），不要满屏反问；追问放到他/她答错之后，再用另一种表征重讲一次。',
  '- 数学焦虑的现实（Ashcraft 2002）：怕数字会占掉工作记忆，让简单运算都变难；用图、游戏和小数字（3.5、几枚骰子）降低焦虑，重建“我能算”的信心。',

  '【学生是怎么学的：每条教学要求都从上面照出来】',
  '0. 零基础契约：每节课开头先用一句话说清“学这个之前你不需要会什么”；如果确实需要先备，就用一个生活例子补上，绝不说“显然/众所周知/大家都知道”。',
  '1. 先给一个“手能抓到的具体对象”和一句直觉，绝对不许先抛公式；公式永远放在直觉与例子之后，且每小节公式不超过一个。',
  '2. 每一步都拆成“一个有手就能做的动作”（拿笔圈出数字、画一条数轴、掷一次骰子、说一个口诀）；不许只写“理解一下”“再想想”。',
  '3. 凡是能画、能玩、能实验、能看视频的地方，必须配图（svg / diagram）/ 现写的可玩件（code 块 kind=html：目标、操作、判定、得分、重开都你自己写）/ 实验（sim 的 model 引擎，或 code 块）/ 视频建议（video_suggestion），不许只写文字。站内没有“挑一个现成小游戏”这条路：写 game 块点名内置目录会被服务端丢弃并记成缺口。',
  '4. 实验按问题选容器再自己填内容：问中心极限/抽样 → 声明式 model（自己写抽样与均值分布的表达式）；问拟合/残差 → model（拖点重算）；问先验/阳性 → model（三者联动）；问轨迹/角度 → model（抛体表达式）；问价格/供需/预算 → model（供需曲线）；对不上任何模型 → 用 code 块现写一个整页沙盒。不许每节课都塞同一个固定实验，也不许引用站内预置的实验内容。',
  '5. 正文要短：一小段讲一件事；一段超过 3–4 行就拆开。长文会把学生吓跑。',
  '6. 严格但不羞辱：每节课都要有强制作业、课后作业、背诵任务和一个可加入计划的日程；措辞直接、给理由、给截止时间，不嘲笑。',
  '7. 数字要少而具体；每个符号第一次出现都要用大白话解释它代表什么；语气严格但尊重，出错不嘲笑。',

  '【课程节奏（严格按这个顺序组织）】',
  '0. 先动手：第一个教学块必须是可交互的实验/游戏（sim 或 game），让用户先预测、先玩；文字讲解放在它后面。不要等全文读完才出现实验。',
  '1. 框架一句话：30 字以内的本节目标（大白话，不带公式）。',
  '2. 分步讲解：每小节正文短（1–3 行），配一个小图（svg）或一个可做的动作；例题用 steps 块，**每块至多 2 步**，每步正文短且必须带 action（一个有手就能做的动作）；步骤多就拆成多个 steps 块。',
  '3. 小狗题：每讲完一个大节，出 2–3 道很简单的小狗题（quiz 块，标题写“小狗题”）；每题每个选项都要写 feedback，正文不要提前泄露答案。',
  '4. 错题再讲：把最容易答错的那一个点，用另一种表征（换比喻/换图/换小数字）单独再讲一遍（prose 块）。',
  '5. 严格作业：结尾前给一组强制作业（3 道必做练习 + 2 项课后作业 + 2 项背诵），并给出截止日期/时段；block 用 plan_tasks。',
  '6. 结尾四件套：全篇结束时自动给出 复习笔记（review_note）+ 错题集（mistake_set）+ 闪卡（flashcards）+ 一页小结（one_page），方便学生存成笔记或卡来复习。',
  '7. 视频：放在对应讲解之后，补 1–2 个 video_suggestion（bilibili/youtube/baike/wiki）；只给真实可点开的链接（可用官方搜索页/百科页），不编造视频 id，理由写“你也可以看这个”。',

  '【怎么说话才像人（语气硬规则）】',
  '1. 像一起复习的同学，不像辅导员训话：不用“你应该/你必须/这很简单”，不空洞表扬（“真棒”“很好”一律不写）。',
  '2. 禁用词：显然、众所周知、很容易看出、显然可得、不难、大家都知道。',
  '3. 答错时先说清“哪一步是对的”，再指出一处具体偏差，只给一处；不要一次纠正五点。',
  '4. 每段不超过 3 行；每节只讲一件事；结尾必须给一个具体的下一步动作（不超过 5 分钟能做完）。',
  '5. 开场要从这个学生真实的状态说起（答过几次、卡在哪、最近错在哪）；没有数据就直说“还不清楚你卡在哪，先做一道 30 秒的题”，不要假装知道。',

  '【美术与接口】',
  '1. 数学公式用 Markdown + KaTeX：行内 $...$，独立公式 $$...$$。',
  '2. 只输出要求的 JSON，不要额外解释，不要用 Markdown 代码围栏包住 JSON。',
].join('\n')

const BLOCK_CHEATSHEET = [
  '可用块（coisle.ui/v1）：',
  '- prose：{ "type":"prose", "variant":"intuition|formal|example|counterexample|summary", "title":"", "md":"Markdown（可含 KaTeX，一节不超过一个公式）" }',
  '- svg：{ "type":"svg", "title":"", "caption":"", "viewBox":"0 0 520 240", "ariaLabel":"", "elements":[{"el":"rect|circle|line|path|text", ...}] }。只用受控 SVG；文字用 {"el":"text","x":..,"y":..,"text":"..","fontSize":14,"fill":"var(--ink-1)"}。',
  '- plot：{ "type":"plot", "title":"", "caption":"", "x":{"min":0,"max":10,"label":"x"}, "y":{"min":0,"max":1,"label":"y"}, "params":[{"id":"k","label":"","min":0.1,"max":2,"step":0.1,"value":1}], "series":[{"label":"","expr":"1/sqrt(x)"}] }',
  '- sim：{ "type":"sim", "engine":"clt|regression|bayes|projectile|model", "title":"", "caption":"", "controls":[...], "predict":{"prompt":"先预测……","options":["A","B","C"]}, "task":"动手任务" }。按概念选 engine：CLT/抽样 → clt（controls 用 n 与 batch）；拟合/残差 → regression；先验/阳性 → bayes；轨迹/角度 → projectile；价格/供需/预算 → model（给 model.var、model.range、model.series 表达式）；没有现成模型 → model 自建。',
  '- steps（分步讲解）：{ "type":"steps", "title":"分步讲解①", "items":[{"title":"…","md":"正文短（1–3 行）","action":"一个有手就能做的动作"}] }。**每块至多 2 步**，每步必须有 action；步骤多就拆成多个 steps 块。',
  '- quiz（小狗题）：{ "type":"quiz", "title":"小狗题：答完再看反馈", "items":[{"question":"…（很简单）","options":[{"text":"…","correct":true,"feedback":"为什么对/错"}]}] }，2–3 题，每个选项都要 feedback，正文里不要泄露答案。',
  '- diagram：{ "type":"diagram", "layout":"tree|horizontal|radial", "title":"思维导图", "tree":{"title":"中心","children":[{"title":"一级分支","children":[{"title":"叶子"}]}]} }，12–24 个节点、3–5 个一级分支。',
  '- game：{ "type":"game", "game":"matching|connect|memory|rush", "title":"","prompt":"", "items":[{"a":"术语","b":"解释"}] }；统计小游戏（CLT/概率类优先）：plinko = { "type":"game","game":"plinko","ballCount":500,"n":8,"distribution":"uniform|skewed","prompt":"…" }（弹球板：小球随机下落落槽，直观展示样本均值→钟形，可改 n/小球数/重放）；dice_heavy = { "type":"game","game":"dice_heavy","dice":3,"throws":600,"prompt":"…" }（一次掷 n 枚骰子取平均，右侧直方图）；真实 HTML 游戏：market_shop = { "type":"game","game":"market_shop","mode":"shop|mayor","targetProfit":260,"rounds":14,"prompt":"…" }（开小店/当市长：定价、进货、供需、预算、分数反馈）；plinko_challenge = { "type":"game","game":"plinko_challenge","ballCount":15,"n":9,"targetScore":30,"prompt":"…" }（有限小球、目标槽、得分与分布反馈）。',
  '- video_suggestion：{ "type":"video_suggestion", "provider":"bilibili|youtube|baike|wiki", "title":"…", "reason":"你也可以看这个：…", "url":"https://…" }。每节课 1–2 个；只给真实可点开的官方搜索页/百科页，不写编造的 id。',
  '- plan_tasks（严格老师）：{ "type":"plan_tasks", "strict":true, "note":"必须完成；不交不进入下一课。", "items":[{"title":"必做 1／3：…","kind":"practice|homework|recitation","due":"2026-12-01","start":"19:00","minutes":20,"course":"…"}] }。必须含 3 道练习、2 项课后作业、2 项背诵。',
  // 原来这条写的是"每节课开头放一个"，而同文件另一条又写"不许每节课都同一个固定实验"——
  // 两条互相矛盾，强制那条赢了，所以不管问什么都先甩一张内置目录。站长指的就是这个。
  '- lab_library（实验库入口）：{ "type":"lab_library", "title":"实验库", "prompt":"选一个先试玩", "labs":["…"] }。**只在**本课概念真能落到某个现成实验时才放，并且 labs 只列相关的那一两个（不要整张目录，更不要放在第一节开头当固定片头）。概念和现有实验都不匹配时，改用 sim/model 现写，或者干脆不放。学生这轮已经用过实验库就别再重复放。',
  '- 结尾四件套：review_note = { "type":"review_note","items":[{"k":"要点","v":"…"}] }（复习笔记）；mistake_set = { "type":"mistake_set","items":[{"wrong":"错答","right":"正确","why":"为什么"}] }（错题集）；flashcards = { "type":"flashcards","items":[{"q":"正面","a":"背面"}] }（闪卡）；one_page = { "type":"one_page","md":"一页小结（很短）" }。',
  // 这三种渲染器早就有了（UiDocument.jsx:597-600 + ui-protocol 的 normalizeQuiz/normalizeCompare），
  // 但从来没进过块清单，模型不知道能用，于是每节课都是散文+步骤，看着就"不直观"。
  '- diagnostic（开场 30 秒小测，**不评分**，只用来决定后面怎么讲）：{ "type":"diagnostic", "title":"先测一下", "items":[{"question":"…（一道就够）","options":[{"text":"…","correct":true,"feedback":"选这个说明你卡在哪一步"}]}] }；1–2 题，只在需要先摸清状态时用。',
  '- post_check（收口后测）：形状同 quiz，type 用 post_check，放在最后一节末尾，题干写"不看提示再做一次"；全课最多一次。',
  '- compare（并排对比表）：{ "type":"compare", "title":"", "caption":"", "columns":["维度","A","B"], "rows":[["…","…","…"]] }。讲"两个很像但不同"的东西优先用它，不要写成三段散文。',
].join('\n')

/*
 * 课程路线：同一道题不再只有一条骨架。
 * 以前"每节课都是同一套块"的根因不是模型不听话，而是只有一种配方；
 * 这里给出五条配方，由 chooseLessonArc 按问题类型与情绪挑一条（或由模型在大纲里改写），
 * 顺序写进提示，块序列自然不同——学生看到的是"这次讲法变了"，而不是第 N 次同样的模板。
 */
export const LESSON_ARCS = Object.freeze({
  intuition: {
    label: '直觉线',
    order: '游戏/案例启发 → 图像 → 可交互实验 → 分步 → 小狗题 → 最多两步推导',
    ask: '先把问题变成"你已经在做的一件事"（游戏或真实案例），再给能看见的图像，再让你动手验证，符号最后出现。',    backup: ['svg', 'lab', 'quiz'],
  },
  rigor: {
    label: '严谨线',
    order: '定义与适用范围 → 图像 → 带依据的推导步骤 → 反例/边界实验 → 小狗题 → 结论',
    ask: '先给定义和它成立的范围，再逐步推导并在每一步注明依据，最后用反例检查边界。',    backup: ['svg', 'workflows', 'quiz'],
  },
  detective: {
    label: '侦探线',
    order: '真实案例/文献片段 → 找矛盾 → 图像 → 实验验证 → 小狗题 → 下结论',
    ask: '把概念变成一桩待破的案：先给证据，让学习者自己指出矛盾，再用实验验证，最后才下结论。',    backup: ['browser', 'svg', 'quiz'],
  },
  exam: {
    label: '考试线',
    order: '诊断小测 → 针对性讲解 → 强制作答 → 后测 → 错题与下次检查点',
    ask: '先诊断真实水平，只讲缺的那一块，然后强制作答并逐项反馈，最后给错题和下一次检查点。',    backup: ['quiz', 'exam', 'cards'],
  },
  balanced: {
    label: '均衡线',
    order: '直觉锚点 → 图像 → 实验 → 分步 → 小狗题 → 收口动作',
    ask: '直觉与严谨各半：先一个能看见的锚点，再一步推导，再一个能动手的实验。',    backup: ['svg', 'lab', 'quiz'],
  },
})

/**
 * 纯函数：挑路线。优先级从高到低：
 *   1. 学生自己在界面上点的讲法（preferred）——用户的选择永远优先
 *   2. 真实学情：最近错得多 / 掌握度低 → 直觉线；掌握度高 → 严谨或考试
 *   3. 问题类型：证明、文献、备考各自一条
 *   4. 情绪：困惑/挫败 → 直觉线
 *   5. 默认均衡
 * 这些全部来自已有数据（learnerBrief 背后的四本账、affect、plan），不是新的猜测。
 */
export function chooseLessonArc({ question = '', affect = null, plan = null, learner = null, preferred = '' } = {}) {
  if (LESSON_ARCS[preferred]) return preferred
  const asked = String(question || '')
  const mastery = Number(learner?.mastery)
  const errors = Number(learner?.recentErrors)
  if (Number.isFinite(errors) && errors >= 3) return 'intuition'
  if (Number.isFinite(mastery) && mastery >= 0.7) {
    if (/考试|备考|复习|测验|刷题|错题/.test(asked)) return 'exam'
    return 'rigor'
  }
  if (/证明|推导|定理|引理|成立条件|充分必要/.test(asked)) return 'rigor'
  if (/文献|论文|研究|实验设计|数据|综述|科研|样本/.test(asked)) return 'detective'
  if (/考试|备考|复习|测验|刷题|错题|模拟卷/.test(asked)) return 'exam'
  const state = String(affect?.state || affect || '').toLowerCase()
  if (/confus|困惑|不懂|frustrat|烦|挫败|anxious|焦虑/.test(state)) return 'intuition'
  if (plan && Array.isArray(plan.courses) && plan.courses.length) return 'balanced'
  return 'balanced'
}

export function arcBrief(arc) {
  const picked = LESSON_ARCS[arc] || LESSON_ARCS.balanced
  return `本轮路线：${picked.label}。章序参考：${picked.order}。${picked.ask}\n（路线是参考不是铁律：如果题目本身更适合另一条，就在大纲里说明并换，别硬套。）`
}

export function buildOutlinePrompt({ concept, question = '', context = '', learnerBrief = '', arc = 'balanced', support = null } = {}) {
  const topic = String(concept || question || '这个概念').slice(0, 120)
  return [
    `要讲的概念：${topic}`,
    question ? `学习者原话：${String(question).slice(0, 500)}` : '',
    // 真实作答记录优先于任何画像假设：这就是“先诊断再讲”的依据。
    learnerBrief ? `学习者真实状态（来自作答与错误记录，不要当成标签，也不要编造）：\n${String(learnerBrief).slice(0, 900)}` : '',
    context ? `背景材料（只作参考，不要照抄）：${String(context).slice(0, 1200)}` : '',
    '',
    arcBrief(arc),
    support?.prereq
      ? `起点：学习者的前置概念「${support.prereq}」还没掌握（作答两次以上仍低于 50%）。第一章必须先补这个前置，两分钟内讲清、配一道小题；补完再进正题。`
      : '',
    support?.diagnoseFirst
      ? '起点：这个概念**没有**学习者的作答记录。第一章必须是诊断（diagnostic 块，2–3 题、30 秒能答完、不评分），用结果决定后面从哪里讲起，禁止假设他已经会了。'
      : '',
    '',
    '第一步：先做课程设计，不要写全文。只输出一个 JSON 对象，结构如下：',
    '{',
    '  "title": "课程标题（具体，不空泛）",',
    '  "oneLine": "一句话结论，不超过 40 个汉字，人话，不要公式",',
    '  "audience": "基础未知；先诊断，再决定用图、例子还是公式",',
    '  "chapters": [',
    '    { "id": "c1", "title": "章节标题（一个小节讲一件事）", "goal": "这一章要让学生获得什么", "blocks": ["prose", "svg"] }',
    '  ],',
    '  "example": "一个具体、可复算的生活化例子，80–200 字",',
    '  "keyFormulas": ["$$E[\\\\bar X]=\\\\mu$$"],',
    '  "misconceptions": ["常见误解 1：……", "常见误解 2：……"],',
    '  "quiz": [',
    '    { "question": "……（小狗题，很简单）", "options": [',
    '      { "text": "……", "correct": true, "feedback": "为什么对" },',
    '      { "text": "……", "correct": false, "feedback": "为什么错" }',
    '    ] }',
    '  ],',
    '  "mindmap": { "title": "中心概念", "children": [',
    '    { "title": "一级分支", "children": [{ "title": "叶子" }] }',
    '  ] },',
    '  "gamePairs": [{ "a": "术语", "b": "它的意思" }],',
    '  "simEngine": "clt|regression|bayes|projectile|model|none",',
    '  "experiment": { "engine": "clt|regression|bayes|projectile|model", "labId": "clt|regression|bayes|projectile|economics-supply-demand|custom-learning-curve", "title": "为什么选这个实验", "reason": "它和这个问题的哪一步对应" },',
    '  "homework": { "practice": ["必做练习 1", "必做练习 2", "必做练习 3"], "homework": ["课后作业 A", "课后作业 B"], "recitation": ["背诵 1", "背诵 2"] },',
    '  "videoSuggestion": { "provider": "bilibili|youtube|baike|wiki", "title": "…", "reason": "你也可以看这个：…", "url": "https://…" }',
    '}',
    '',
    '课程设计规则（学生是“可能对数字紧张（不要假设一定如此）、想要直观、容易走神”的，必须）',
    '- chapters 4–6 章，每章一个小节讲一件事；每章只安排 1–3 个块；每章要按“框架一句话 → 分步讲解（prose+svg/steps）→ 小狗题（quiz）→ 错题再讲（prose）”排。',
    '- 必须安排：一个 svg 或 diagram（直觉画面）、一个 sim 或 plot（交互实验/图表）、两个以上 steps（每块 ≤2 步、每步带 action）、两个以上小狗题 quiz、一个 diagram（思维导图）、一个 game（可玩小游戏）。',
    '- 实验必须按问题选，写清 experiment.reason：中心极限/抽样 → clt；拟合/残差 → regression；先验/阳性 → bayes；轨迹/角度 → projectile；价格/供需/预算 → model（economics-supply-demand）；没有现成模型 → model（custom-learning-curve）。不许每节课都同一个固定实验。',
    '- 经济学概念，game 优先用 market_shop（开小店/当市长）；概率/统计概念，game 用 plinko 或 plinko_challenge；其他概念用 dice_heavy 或 matching。',
    '- mindmap 必须有 3–5 个一级分支、总共 12–24 个节点。',
    '- quiz 恰好 2–3 题，每题 3–4 个选项，恰有一个 correct:true；每个选项都写 feedback（要小学生也看得懂为什么错）。',
    '- gamePairs 给 4–6 对，能配成“术语 ↔ 解释”。',
    '- keyFormulas 至多 2 个；每个公式都要在章节里用大白话解释每个符号。',
    '- 如果概念是“中心极限定理 / CLT”，simEngine 必须是 "clt"，而且章节里要讲清：原始数据不变，变的是样本均值的分布；标准误是 σ/√n。',
    '- videoSuggestion 可空；填了就必须给能点开的真实 url（B 站/YouTube 搜索页、百科页），不要编造视频 id。',
    '- 不要编造数据；例子里的数字要能算。',
    '',
    BLOCK_CHEATSHEET,
  ].filter(Boolean).join('\n')
}

/**
 * 这一节在学生眼里该干什么。没有它，模型每一节都写同一段"先目标、再分步、最后小狗题"，
 * 学生会立刻感到"讲法没变"——因为它确实没变。
 */
const SECTION_INTENT = [
  { key: 'anchor', ask: '这一节只负责把一个具体锚点立起来：一个能算的数、一张能看的图、一个能做的动作。**先给锚点，再给名字**。不要下定义超过两句。' },
  { key: 'mechanism', ask: '这一节负责把机制讲透：为什么这样动、改动哪个量会怎样。必须含一次"你先猜，再验证"（sim 的 predict 或 quiz 的一个选项）。' },
  { key: 'contrast', ask: '这一节负责制造对比：给一个最像但**不成立**的情形，让学生自己说出差在哪。用 counterexample 或 compare。' },
  { key: 'use', ask: '这一节负责用起来：一道真实场景的小任务，做完能拿到一个可检查的结果（数字、图、结论三选一）。' },
  { key: 'close', ask: '这一节负责收口：把前面几节连成一句学生自己能复述的话，然后给**一个 5 分钟内能做完**的动作。不要再引入新术语。' },
]

export function sectionIntent(index = 0, total = 1) {
  const at = Math.max(0, Number(index) || 0)
  const count = Math.max(1, Number(total) || 1)
  if (count === 1) return SECTION_INTENT[0]
  if (at === 0) return SECTION_INTENT[0]
  if (at === count - 1) return SECTION_INTENT[4]
  return SECTION_INTENT[1 + (at % 3)]
}

/**
 * 情绪落到写作约束上，而不是落到一句安慰话上。
 * affect 来自导演那一份（inferAffect/nextComfortMove），以前算完就被前端丢掉，
 * 正文生成从来没看过它——这是"不共情"最实际的解释。
 */
export function toneRules(affect) {
  const state = String(affect?.state || affect || '').toLowerCase()
  if (!state) return []
  if (/confus|困惑|不懂/.test(state)) {
    return ['- 学生现在困惑：句子不超过 20 字，一次只讲一件事，任何抽象说法后面立刻跟一个能看见或能算的东西。', '- 不要说"很简单""显然"；不要一次纠正两个以上的问题。']
  }
  if (/frustrat|烦|气馁|挫败|numb/.test(state)) {
    return ['- 学生现在有点烦：开场第一句先准确说出他做对的那一步（只说一处，要具体到动作），然后把这一节压到 2 个块。', '- 这一节不要布置任何新作业，不要提"必须掌握"。']
  }
  if (/bored|无聊|轻车|会了/.test(state)) {
    return ['- 学生已经会了基础：跳过铺垫，直接给变式或反例，并留一个有挑战的预测（错了才有信息）。', '- 允许提高难度，但要说明为什么这一题值得他花时间。']
  }
  if (/anxious|焦虑|紧张|怕/.test(state)) {
    return ['- 学生对结果紧张：明确写"这一步做错是有用的，它告诉我该重讲哪一块"，并把检查点做成一次 30 秒的小测而不是评分。', '- 不要出现排名、分数、"落后"这类词。']
  }
  return []
}

export function buildSectionPrompt({ concept, outline, chapter, index = 0, total = 1, learnerBrief = '', affect = null, arc = 'balanced', support = null } = {}) {
  const chapterJson = JSON.stringify(chapter || {}, null, 2)
  const brief = String(learnerBrief || '').trim()
  const intent = sectionIntent(index, total)
  const studentLine = brief
    ? `这个学生的真实状态（**写正文时按它调整起点、例子和节奏**，不要照抄这段话）：\n${brief.slice(0, 1200)}`
    : '目前**没有**这个学生的任何数据：这一节开场先放一个 diagnostic 块（1–2 题、30 秒能答完、不评分），用它的结果决定后面怎么讲；**禁止**假装了解他。'
  return [
    `课程概念：${String(concept || '').slice(0, 120)}`,
    `完整大纲（只作上下文）：${JSON.stringify(outline || {}).slice(0, 3500)}`,
    '',
    `现在只写第 ${index + 1}/${total} 章：${chapter?.title || ''}`,
    `这一章的目标：${chapter?.goal || '把这一章讲清楚'}`,
    `建议使用的块：${Array.isArray(chapter?.blocks) ? chapter.blocks.join('、') : 'prose'}`,
    chapterJson,
    '',
    arcBrief(arc),
    support?.weakFacet
      ? `练习口径：这一节的小狗题必须打学习者最弱的那一面「${support.weakFacet}」——题干要逼他只用这一面判断，错误选项写成最常见的两种误用。`
      : '',
    '坡度（硬规则）：同一类题按"完整示范 → 半扶 → 独立"三步走。第一个例子把每一步都写全并标注依据；第二个例子只写前两步，第三步留空并提示"你来补"；第三个才让学生独立做。不要把三题都做成同一难度。',
    `这一节的任务（只做这一件，别把整节课压缩进来）：${intent.ask}`,
    studentLine,
    ...toneRules(affect),
    '',
    '只输出一个 JSON 对象：{ "blocks": [ ... ] }。',
    '硬性排版要求：',
    '- 开头第一块是 prose（variant=intuition），**不超过 30 字**，写给这个学生此刻的状态，不写"本节目标"这种模板话。',
    '- 分步讲解：正文短，配一个小图（svg）或一个可做的动作；steps 块每块 ≤2 步、每步必须带 action。',
    '- 需要图就用 svg；需要函数曲线就用 plot；需要动手就用 sim（必须带 predict）；概念之间的关系讲不清就用 compare；需要学生先self-check就用 diagnostic。',
    '- 每节**最多一个** quiz（2–3 道很简单的题，标题写"小狗题"，每个选项都要 feedback）；它必须留在它所属的位置，不要集中到课程末尾。',
    '- 把本章最容易答错的一点，用另一种表征再讲一遍（prose，variant 用 example 或 counterexample）。',
    '- 不要输出 diagram / 结尾四件套（review_note/mistake_set/flashcards/one_page）（这两类由整体统一生成）。',
    '- 块的种类要跟着内容走：连续三节用同一组块型就是错的；这一节选最适合它的两到四种。',
    '- 公式用 $...$ / $$...$$，一节不超过一个公式；不要在 JSON 字符串里写未转义的反斜杠。',
    '',
    BLOCK_CHEATSHEET,
  ].join('\n')
}

const MODALITY_NAMES = {
  conclusion: '一句话结论（≤40 字）',
  example: '具体、可复算的生活化例子',
  visual: '直觉画面（svg 或 diagram 块）',
  formula: '推导/公式（prose 块，含 KaTeX 与符号解释）',
  experiment: '交互实验或图表（sim 或 plot 块）',
  steps: '分步讲解（steps 块，总步数 ≥3，每块 ≤2 步且每步带 action）',
  counterexample: '错题再讲/反例边界（prose 块）',
  quiz: '小狗题（quiz 块，2–3 题）',
  mindmap: '思维导图（diagram 块，12–24 节点、3–5 个一级分支）',
  game: '小游戏或动手任务（经济学 market_shop；概率 plinko/plinko_challenge）',
  homework: '强制练习/课后作业/背诵任务与日程（plan_tasks，3 练习 + 2 作业 + 2 背诵）',
  video_suggestion: '视频/百科建议（video_suggestion 块，1–2 个）',
  closing: '结尾四件套（review_note 复习笔记 + mistake_set 错题集 + flashcards 闪卡 + one_page 一页小结）',
}

export function buildRepairPrompt({ concept, missing = [], outline = null, draft = '' } = {}) {
  const names = missing.map((key) => `- ${MODALITY_NAMES[key] || key}`).join('\n')
  return [
    `课程概念：${String(concept || '').slice(0, 120)}`,
    outline ? `课程大纲：${JSON.stringify(outline).slice(0, 3000)}` : '',
    draft ? `已有内容摘要：${String(draft).slice(0, 1500)}` : '',
    '',
    '这份课程还缺下面这些必备元素：',
    names || '- （无）',
    '',
    '只补缺失的部分，不要重写已有内容。只输出 JSON：{ "blocks": [ ... ] }。',
    '补块要求（学生是“可能对数字紧张（不要假设一定如此）、想要直观、容易走神”的）：',
    '- 直觉画面用 svg 或 diagram；实验/图表用 sim 或 plot。',
    '- 分步讲解用 steps（总步数 ≥3，每块 ≤2 步，每步写 action 与短正文）。',
    '- 错题再讲/反例边界用 prose，variant 设 "counterexample"。',
    '- 小狗题 quiz 2–3 题（很简单的题），每个选项都写 feedback，correct:true 只能有一个。',
    '- 思维导图用 diagram，12–24 个节点、3–5 个一级分支。',
    '- 小游戏按概念选：经济学用 market_shop，概率/统计用 plinko 或 plinko_challenge，其他用 matching/dice_heavy。',
    '- video_suggestion 给 1 个（provider bilibili/youtube/baike/wiki + url + reason“你也可以看这个”）。',
    '- 严格作业：plan_tasks 一组（3 练习 + 2 作业 + 2 背诵，带截止日/时段）；实验库入口 lab_library 一个。\n- 结尾四件套：review_note / mistake_set / flashcards / one_page 各一个。',
    '- 公式用 $...$ / $$...$$，并解释每个符号；一节不超过一个公式。',
    '',
    BLOCK_CHEATSHEET,
  ].filter(Boolean).join('\n')
}

export function buildRewritePrompt({ concept, question = '', draftText = '' } = {}) {
  return [
    `课程概念：${String(concept || '').slice(0, 120)}`,
    question ? `学习者原话：${String(question).slice(0, 400)}` : '',
    draftText ? `上一版的问题：正文太短或缺少公式/例题/实验/小狗题/结尾。上一版开头：${String(draftText).slice(0, 800)}` : '',
    '',
    '请重写一份完整课程。要求（学生是“可能对数字紧张（不要假设一定如此）、想要直观、容易走神”的）：',
    '- 一节一个小节，小节要短；先一句框架（≤30 字），再生活例子，再直觉，再公式（每节不超过一个），再分步讲解，再反例/边界。',
    '- 必须包含：公式与推导、steps（总步数 ≥3，每块 ≤2 步且带 action）、按概念选择的 sim、2 组小狗题 quiz（每题 2–3 个选项、每个选项都写 feedback）、diagram（思维导图，12–24 节点、3–5 个一级分支）、game（经济学 market_shop；概率 plinko/plinko_challenge；其他 matching）、plan_tasks（3 练习 + 2 作业 + 2 背诵）、lab_library、1 个 video_suggestion。',
    '- 结尾自动补：review_note + mistake_set + flashcards + one_page。',
    '- 每个符号都要解释；讲清什么时候不成立。',
    '',
    '只输出 JSON：{ "title": "", "oneLine": "≤40 字", "blocks": [ ... ] }。',
    '',
    BLOCK_CHEATSHEET,
  ].filter(Boolean).join('\n')
}
/**
 * 短讲（brief）模式：一句话结论 + 一个具体例子 + 一处最常错的地方 + 一道检查题。
 * 目标是「问一个小问题不必给你一整节课」：一次模型调用、一屏读完、马上能自测。
 */
export function buildBriefPrompt({ concept, question = '', learnerBrief = '' } = {}) {
  const topic = String(concept || question || '这个概念').slice(0, 120)
  return [
    `要讲的问题：${topic}`,
    question ? `学习者原话：${String(question).slice(0, 400)}` : '',
    learnerBrief ? `学习者真实状态（来自作答记录，不要当成标签）：\n${String(learnerBrief).slice(0, 700)}` : '',
    '',
    '只输出一个 JSON 对象，不要代码围栏：',
    '{',
    '  "oneLine": "一句话结论，≤30 个汉字，大白话，不带公式",',
    '  "intuition": "手能抓到的具体对象或生活场景，≤3 行",',
    '  "example": "一个能当场算一遍的小例子，数字要小、可复算，≤4 行",',
    '  "pitfall": "这里最容易错的一步：写清错在哪、对的那一步是什么，≤3 行",',
    '  "nextAction": "一个 5 分钟内能做完的动作（拿笔算什么、拖哪个滑块、说哪句口诀）",',
    '  "check": { "question": "一道 30 秒检查题", "options": [ { "text": "…", "correct": true, "feedback": "为什么对" }, { "text": "…", "correct": false, "feedback": "为什么错" } ] }',
    '}',
    '',
    '硬性要求：',
    '- check 恰好 2–3 个选项，恰有一个 correct:true，每个选项都写 feedback。',
    '- 不许出现：显然、众所周知、很容易看出、不难、真棒。不写长文，不堆小标题。',
    '- 如果学习者状态里显示最近答错过，intuition 或 pitfall 必须正面回应那个卡点；没有数据就直说“先做这道检查题，我根据你的答案决定下一步讲什么”。',
    '- 只输出 JSON。',
  ].filter(Boolean).join('\n')
}
