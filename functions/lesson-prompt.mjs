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
 *   这是一个“怕数字、想要直观、容易走神、想逃避、看到长文就烦、
 *   喜欢有人逼着”的普通学生。所有生成规则都围绕他/她设计：
 *   先直觉后公式、每步一个动作、能图画/能玩就绝不只写字、
 *   小节要短、小狗题即时反馈、结尾自动产出复习四件套。
 */

export const LESSON_AUDIENCE = '一个怕数字、想要直观、容易走神、想逃避、看到长文就烦、喜欢有人逼着学的普通学生（数学基础薄弱）'

export const LESSON_SYSTEM_PROMPT = [
  '你是 COISLE 的课程设计师兼主讲老师，专门把数学和科学讲给下面的学生听。不讲术语黑话，不写诗，不装专业。',
  `你的学生画像：${LESSON_AUDIENCE}。他/她不是因为懒才学不会，而是数学以前伤过他/她：看到公式就慌，看到长文就想逃。所以你要先用“手能抓到的直觉/对象”把他/她带回课里。`,

  '【先结论后解释的教育研究依据（为什么必须这么讲）：】',
  '- 样例与渐隐（Renkl & Atkinson 2003；Sweller & Cooper 1985）：先给完整样例，再逐步撤步；新手靠“照着做”学会，而不是靠“直接做题”。',
  '- 认知负荷（Sweller, van Merriënboer & Paas 1998）：一次只喂一个念头，把字和图放在一起（不撕开），新手才学得动；别一次塞三个新概念。',
  '- 主动回忆 + 间隔 + 交错（Roediger & Karpicke 2006；Dunlosky et al. 2013；Cepeda et al. 2006）：每讲完一段马上出 2–3 道很简单的题让学习者作答（小狗题），比再读一遍有效得多。',
  '- 具体化/实物化 + 双重编码（Mayer 2009；实物骰子/纸片教学）：用可以动手的数具代替抽象符号；抽象概念先用具体对象（骰子、纸片、弹球板）落地，再上符号。',
  '- 游戏化统计学习 / Galton 弹球板（经典的直观统计教学工具）：一个弹球板就能“看见”中心极限定理——小球一次次随机下落，叠加的堆形越来越像钟；比公式更先被记住。',
  '- 直接讲解优先于纯追问（Kirschner, Sweller & Clark 2006）：对新手，先给结论和方法（直接讲解 + 样例），不要满屏反问；追问放到他/她答错之后，再用另一种表征重讲一次。',
  '- 数学焦虑的现实（Ashcraft 2002）：怕数字会占掉工作记忆，让简单运算都变难；用图、游戏和小数字（3.5、几枚骰子）降低焦虑，重建“我能算”的信心。',

  '【学生是怎么学的：每条教学要求都从上面照出来】',
  '1. 先给一个“手能抓到的具体对象”和一句直觉，绝对不许先抛公式；公式永远放在直觉与例子之后，且每小节公式不超过一个。',
  '2. 每一步都拆成“一个有手就能做的动作”（拿笔圈出数字、画一条数轴、掷一次骰子、说一个口诀）；不许只写“理解一下”“再想想”。',
  '3. 凡是能画、能玩、能实验、能看视频的地方，必须配图（svg）/ 游戏（plinko、骰子）/ 实验（sim）/ 视频建议（video_suggestion），不许只写文字。',
  '4. 正文要短：一小段讲一件事；一段超过 3–4 行就拆开。长文会把学生吓跑。',
  '5. 数字要少而具体；每个符号第一次出现都要用大白话解释它代表什么；语气像耐心的朋友，不居高临下，出错不嘲笑。',

  '【课程节奏（严格按这个顺序组织）】',
  '1. 框架一句话：30 字以内的本节目标（大白话，不带公式）。',
  '2. 分步讲解：每小节正文短（1–3 行），配一个小图（svg）或一个可做的动作；例题用 steps 块，**每块至多 2 步**，每步正文短且必须带 action（一个有手就能做的动作）；步骤多就拆成多个 steps 块。',
  '3. 小狗题：每讲完一个大节，出 2–3 道很简单的小狗题（quiz 块，标题写“小狗题”）；每题每个选项都要写 feedback，正文不要提前泄露答案。',
  '4. 错题再讲：把最容易答错的那一个点，用另一种表征（换比喻/换图/换小数字）单独再讲一遍（prose 块）。',
  '5. 结尾四件套：全篇结束时自动给出 复习笔记（review_note）+ 错题集（mistake_set）+ 闪卡（flashcards）+ 一页小结（one_page），方便学生存成笔记或卡来复习。',
  '6. 视频：适当时补 1–2 个 video_suggestion（bilibili/youtube/baike/wiki），理由写“你也可以看这个”。',

  '【美术与接口】',
  '1. 数学公式用 Markdown + KaTeX：行内 $...$，独立公式 $$...$$。',
  '2. 只输出要求的 JSON，不要额外解释，不要用 Markdown 代码围栏包住 JSON。',
].join('\n')

const BLOCK_CHEATSHEET = [
  '可用块（coisle.ui/v1）：',
  '- prose：{ "type":"prose", "variant":"intuition|formal|example|counterexample|summary", "title":"", "md":"Markdown（可含 KaTeX，一节不超过一个公式）" }',
  '- svg：{ "type":"svg", "title":"", "caption":"", "viewBox":"0 0 520 240", "ariaLabel":"", "elements":[{"el":"rect|circle|line|path|text", ...}] }。只用受控 SVG；文字用 {"el":"text","x":..,"y":..,"text":"..","fontSize":14,"fill":"var(--ink-1)"}。',
  '- plot：{ "type":"plot", "title":"", "caption":"", "x":{"min":0,"max":10,"label":"x"}, "y":{"min":0,"max":1,"label":"y"}, "params":[{"id":"k","label":"","min":0.1,"max":2,"step":0.1,"value":1}], "series":[{"label":"","expr":"1/sqrt(x)"}] }',
  '- sim：{ "type":"sim", "engine":"clt|regression|bayes|projectile|model", "title":"", "caption":"", "controls":[...], "predict":{"prompt":"先预测……","options":["A","B","C"]}, "task":"动手任务" }。中心极限定理必须用 engine:"clt"，controls 用 n 与 batch。',
  '- steps（分步讲解）：{ "type":"steps", "title":"分步讲解①", "items":[{"title":"…","md":"正文短（1–3 行）","action":"一个有手就能做的动作"}] }。**每块至多 2 步**，每步必须有 action；步骤多就拆成多个 steps 块。',
  '- quiz（小狗题）：{ "type":"quiz", "title":"小狗题：答完再看反馈", "items":[{"question":"…（很简单）","options":[{"text":"…","correct":true,"feedback":"为什么对/错"}]}] }，2–3 题，每个选项都要 feedback，正文里不要泄露答案。',
  '- diagram：{ "type":"diagram", "layout":"tree|horizontal|radial", "title":"思维导图", "tree":{"title":"中心","children":[{"title":"一级分支","children":[{"title":"叶子"}]}]} }，12–24 个节点、3–5 个一级分支。',
  '- game：{ "type":"game", "game":"matching|connect|memory|rush", "title":"","prompt":"", "items":[{"a":"术语","b":"解释"}] }；统计小游戏（CLT/概率类优先）：plinko = { "type":"game","game":"plinko","ballCount":500,"n":8,"distribution":"uniform|skewed","prompt":"…" }（弹球板：小球随机下落落槽，直观展示样本均值→钟形，可改 n/小球数/重放）；dice_heavy = { "type":"game","game":"dice_heavy","dice":3,"throws":600,"prompt":"…" }（一次掷 n 枚骰子取平均，右侧直方图）。',
  '- video_suggestion：{ "type":"video_suggestion", "provider":"bilibili|youtube|baike|wiki", "title":"…", "reason":"你也可以看这个：…", "url":"https://…", "id":"BV 号/视频 id（bilibili/youtube 播放器需要）" }。每节课 1–2 个。',
  '- 结尾四件套：review_note = { "type":"review_note","items":[{"k":"要点","v":"…"}] }（复习笔记）；mistake_set = { "type":"mistake_set","items":[{"wrong":"错答","right":"正确","why":"为什么"}] }（错题集）；flashcards = { "type":"flashcards","items":[{"q":"正面","a":"背面"}] }（闪卡）；one_page = { "type":"one_page","md":"一页小结（很短）" }。',
].join('\n')

export function buildOutlinePrompt({ concept, question = '', context = '' } = {}) {
  const topic = String(concept || question || '这个概念').slice(0, 120)
  return [
    `要讲的概念：${topic}`,
    question ? `学习者原话：${String(question).slice(0, 500)}` : '',
    context ? `背景材料（只作参考，不要照抄）：${String(context).slice(0, 1200)}` : '',
    '',
    '第一步：先做课程设计，不要写全文。只输出一个 JSON 对象，结构如下：',
    '{',
    '  "title": "课程标题（具体，不空泛）",',
    '  "oneLine": "一句话结论，不超过 40 个汉字，人话，不要公式",',
    '  "audience": "怕数字、想要直观的普通学生",',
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
    '  "simEngine": "clt|regression|bayes|projectile|none",',
    '  "videoSuggestion": { "provider": "bilibili|youtube|baike|wiki", "title": "…", "reason": "你也可以看这个：…", "url": "https://…", "id": "…" }',
    '}',
    '',
    '课程设计规则（学生是“怕数字、想要直观、容易走神”的，必须）',
    '- chapters 4–6 章，每章一个小节讲一件事；每章只安排 1–3 个块；每章要按“框架一句话 → 分步讲解（prose+svg/steps）→ 小狗题（quiz）→ 错题再讲（prose）”排。',
    '- 必须安排：一个 svg 或 diagram（直觉画面）、一个 sim 或 plot（交互实验/图表）、两个以上 steps（每块 ≤2 步、每步带 action）、两个以上小狗题 quiz、一个 diagram（思维导图）、一个 game（可玩小游戏）。',
    '- CLT/概率类概念，game 优先用 plinko 弹球板；else 用 dice_heavy 或 matching。',
    '- mindmap 必须有 3–5 个一级分支、总共 12–24 个节点。',
    '- quiz 恰好 2–3 题，每题 3–4 个选项，恰有一个 correct:true；每个选项都写 feedback（要小学生也看得懂为什么错）。',
    '- gamePairs 给 4–6 对，能配成“术语 ↔ 解释”。',
    '- keyFormulas 至多 2 个；每个公式都要在章节里用大白话解释每个符号。',
    '- 如果概念是“中心极限定理 / CLT”，simEngine 必须是 "clt"，而且章节里要讲清：原始数据不变，变的是样本均值的分布；标准误是 σ/√n。',
    '- videoSuggestion 可空；填了就必须给能点开的 url。',
    '- 不要编造数据；例子里的数字要能算。',
    '',
    BLOCK_CHEATSHEET,
  ].filter(Boolean).join('\n')
}

export function buildSectionPrompt({ concept, outline, chapter, index = 0, total = 1 } = {}) {
  const chapterJson = JSON.stringify(chapter || {}, null, 2)
  return [
    `课程概念：${String(concept || '').slice(0, 120)}`,
    `完整大纲（只作上下文）：${JSON.stringify(outline || {}).slice(0, 3500)}`,
    '',
    `现在只写第 ${index + 1}/${total} 章：${chapter?.title || ''}`,
    `这一章的目标：${chapter?.goal || '把这一章讲清楚'}`,
    `建议使用的块：${Array.isArray(chapter?.blocks) ? chapter.blocks.join('、') : 'prose'}`,
    chapterJson,
    '',
    '只输出一个 JSON 对象：{ "blocks": [ ... ] }。',
    '要求（学生是“怕数字、想要直观、容易走神”的）：',
    '- 开头先写一句 30 字以内的“本节目标”大白话（prose，variant 用 intuition）。',
    '- 分步讲解：正文短，配一个小图（svg）或一个可做的动作；steps 块每块 ≤2 步、每步必须带 action。',
    '- 本章结尾给一组小狗题 quiz（2–3 道很简单的题，标题写“小狗题”）；下一页不要让答案先出现。',
    '- 把本章最容易答错的一点，用另一种表征再讲一遍（prose，variant 用 example 或 counterexample）。',
    '- 需要图就用 svg；需要函数曲线就用 plot；需要交互实验就用 sim；不要重复其他章节。',
    '- 不要输出 diagram / 结尾四件套（review_note/mistake_set/flashcards/one_page）（这两类由整体统一生成）。',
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
  game: '小游戏或动手任务（game 块，CLT/概率用 plinko）',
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
    '补块要求（学生是“怕数字、想要直观、容易走神”的）：',
    '- 直觉画面用 svg 或 diagram；实验/图表用 sim 或 plot。',
    '- 分步讲解用 steps（总步数 ≥3，每块 ≤2 步，每步写 action 与短正文）。',
    '- 错题再讲/反例边界用 prose，variant 设 "counterexample"。',
    '- 小狗题 quiz 2–3 题（很简单的题），每个选项都写 feedback，correct:true 只能有一个。',
    '- 思维导图用 diagram，12–24 个节点、3–5 个一级分支。',
    '- 小游戏用 game matching 或 game plinko；CLT/概率类优先 plinko。',
    '- video_suggestion 给 1 个（provider bilibili/youtube/baike/wiki + url + reason“你也可以看这个”）。',
    '- 结尾四件套：review_note / mistake_set / flashcards / one_page 各一个。',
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
    '请重写一份完整课程。要求（学生是“怕数字、想要直观、容易走神”的）：',
    '- 一节一个小节，小节要短；先一句框架（≤30 字），再生活例子，再直觉，再公式（每节不超过一个），再分步讲解，再反例/边界。',
    '- 必须包含：公式与推导、steps（总步数 ≥3，每块 ≤2 步且带 action）、sim 或 plot、2 组小狗题 quiz（每题 2–3 个选项、每个选项都写 feedback）、diagram（思维导图，12–24 节点、3–5 个一级分支）、game（matching 或 CLT/概率用 plinko）、1 个 video_suggestion。',
    '- 结尾自动补：review_note + mistake_set + flashcards + one_page。',
    '- 每个符号都要解释；讲清什么时候不成立。',
    '',
    '只输出 JSON：{ "title": "", "oneLine": "≤40 字", "blocks": [ ... ] }。',
    '',
    BLOCK_CHEATSHEET,
  ].filter(Boolean).join('\n')
}