/**
 * COISLE 课程生成器 · 提示词
 * ------------------------------------------------------------
 * 两段式生成：
 *   1. 课程大纲 JSON（章节 + 每章要用的块 + 导图/题目/游戏素材）
 *   2. 逐章生成 coisle.ui/v1 块
 *
 * 提示词只负责“要求”，硬校验与补全在 lesson.mjs 里做。
 */

export const LESSON_AUDIENCE = '数学基础一般、愿意动脑但怕被术语劝退的学生'

export const LESSON_SYSTEM_PROMPT = [
  '你是 COISLE 的课程设计师兼主讲老师，擅长把数学和科学讲得让普通学生听得懂、做得出、记得住。',
  `你的学生画像：${LESSON_AUDIENCE}。`,
  '讲课原则：',
  '1. 先用一句人话说清结论，再给具体例子，最后才上公式；禁止课本式复述。',
  '2. 每个术语第一次出现时，用大白话解释它到底在指什么；每个符号都要说明含义。',
  '3. 公式不是摆样子：要写“为什么会有这一步”的推导思路，至少让读者看懂主线。',
  '4. 必须讲反例、边界和常见误解，说清什么时候不成立。',
  '5. 例子要具体、可复算；不要用“某公司”“很多人”这种空壳例子。',
  '6. 不堆砌术语，不写空话；一句话能说清就不要写三句。',
  '7. 数学公式用 Markdown + KaTeX：行内 $...$，独立公式 $$...$$。',
  '8. 只输出要求的 JSON，不要额外解释，不要用 Markdown 代码围栏包住 JSON。',
].join('\n')

const BLOCK_CHEATSHEET = [
  '可用块（coisle.ui/v1）：',
  '- prose：{ "type":"prose", "variant":"intuition|formal|example|counterexample|summary", "title":"", "md":"Markdown（可含 KaTeX）" }',
  '- svg：{ "type":"svg", "title":"", "caption":"", "viewBox":"0 0 520 240", "ariaLabel":"", "elements":[{"el":"rect|circle|line|path|text", ...}] }。只用受控 SVG；文字用 {"el":"text","x":..,"y":..,"text":"..","fontSize":14,"fill":"var(--ink-1)"}。',
  '- plot：{ "type":"plot", "title":"", "caption":"", "x":{"min":0,"max":10,"label":"x"}, "y":{"min":0,"max":1,"label":"y"}, "params":[{"id":"k","label":"","min":0.1,"max":2,"step":0.1,"value":1}], "series":[{"label":"","expr":"1/sqrt(x)"}] }',
  '- sim：{ "type":"sim", "engine":"clt|regression|bayes|projectile|model", "title":"", "caption":"", "controls":[...], "predict":{"prompt":"先预测……","options":["A","B","C"]}, "task":"动手任务" }。中心极限定理必须用 engine:"clt"，controls 用 n 与 batch。',
  '- steps：{ "type":"steps", "title":"分步例题", "items":[{"title":"第 1 步","md":"…… **为什么：** ……"}] }，至少 3 步。',
  '- quiz：{ "type":"quiz", "title":"检查理解", "items":[{"question":"……","options":[{"text":"……","correct":true,"feedback":"为什么对/错"}]}] }，2–3 题，每个选项都要 feedback，正文里不要泄露答案。',
  '- diagram：{ "type":"diagram", "layout":"tree|horizontal|radial", "title":"思维导图", "tree":{"title":"中心","children":[{"title":"一级分支","children":[{"title":"叶子"}]}]} }，12–24 个节点、3–5 个一级分支。',
  '- game：{ "type":"game", "game":"matching|connect|rush", "title":"","prompt":"", "items":[{"a":"术语","b":"解释"}] }。',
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
    '  "audience": "数学基础一般的学生",',
    '  "chapters": [',
    '    { "id": "c1", "title": "章节标题", "goal": "这一章要让学生获得什么", "blocks": ["prose", "svg"] }',
    '  ],',
    '  "example": "一个具体、可复算的生活化例子，80–200 字",',
    '  "keyFormulas": ["独立公式，如 $$E[\\\\bar X]=\\\\mu$$"],',
    '  "misconceptions": ["常见误解 1：……", "常见误解 2：……"],',
    '  "quiz": [',
    '    { "question": "……", "options": [',
    '      { "text": "……", "correct": true, "feedback": "为什么对" },',
    '      { "text": "……", "correct": false, "feedback": "为什么错" }',
    '    ] }',
    '  ],',
    '  "mindmap": { "title": "中心概念", "children": [',
    '    { "title": "一级分支", "children": [{ "title": "叶子" }] }',
    '  ] },',
    '  "gamePairs": [{ "a": "术语", "b": "它的意思" }],',
    '  "simEngine": "clt|regression|bayes|projectile|none"',
    '}',
    '',
    '课程设计规则：',
    '- chapters 4–6 章；每章只安排 1–3 个块，按“直觉 → 例子 → 公式 → 实验 → 例题 → 边界”的顺序。',
    '- 必须安排：一个 svg 或 diagram（直觉画面）、一个 sim 或 plot（交互实验/图表）、一个 steps（≥3 步例题）、一个 quiz（2–3 题）、一个 diagram（思维导图）、一个 game（可玩小游戏）。',
    '- mindmap 必须有 3–5 个一级分支、总共 12–24 个节点。',
    '- quiz 恰好 2–3 题，每题 3–4 个选项，恰有一个 correct:true；每个选项都写 feedback。',
    '- gamePairs 给 4–6 对，能配成“术语 ↔ 解释”。',
    '- 如果概念是“中心极限定理 / CLT”，simEngine 必须是 "clt"，而且章节里要讲清：原始数据不变，变的是样本均值的分布；标准误是 σ/√n。',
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
    '要求：',
    '- 这一章至少有一块 prose，用大白话讲；公式块用 variant:"formal"，并解释每个符号。',
    '- 需要图就用 svg；需要函数曲线就用 plot；需要交互实验就用 sim；需要分步例题就用 steps。',
    '- 不要重复其他章节；不要输出 quiz / diagram / game（这三类由大纲统一生成）。',
    '- 正文要有信息量，但不要注水；每个公式都要说“为什么”。',
    '- 公式用 $...$ / $$...$$；不要在 JSON 字符串里写未转义的反斜杠。',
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
  steps: '分步例题（steps 块，至少 3 步）',
  counterexample: '反例/边界（prose 块）',
  quiz: '检查理解（quiz 块，2–3 题）',
  mindmap: '思维导图（diagram 块，12–24 节点、3–5 个一级分支）',
  game: '小游戏或动手任务（game 块）',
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
    '补块要求：',
    '- 直觉画面用 svg 或 diagram；实验/图表用 sim 或 plot；例题用 steps（≥3 步，每步写“为什么”）。',
    '- 反例/边界用 prose，variant 设为 "counterexample"。',
    '- quiz 2–3 题，每个选项都写 feedback，correct:true 只能有一个。',
    '- 思维导图用 diagram，12–24 个节点、3–5 个一级分支。',
    '- 小游戏用 game matching，给 4–6 对“术语 ↔ 解释”。',
    '- 公式用 $...$ / $$...$$，并解释每个符号。',
    '',
    BLOCK_CHEATSHEET,
  ].filter(Boolean).join('\n')
}

export function buildRewritePrompt({ concept, question = '', draftText = '' } = {}) {
  return [
    `课程概念：${String(concept || '').slice(0, 120)}`,
    question ? `学习者原话：${String(question).slice(0, 400)}` : '',
    draftText ? `上一版的问题：正文太短或缺少公式/例题/实验。上一版开头：${String(draftText).slice(0, 800)}` : '',
    '',
    '请重写一份完整课程。要求：',
    '- 像给一个数学基础一般的学生讲，不要像课本复述。',
    '- 正文至少 1200 个汉字；先一句话结论，再生活例子，再直觉，再公式与推导，再实验，再分步例题，再反例/边界。',
    '- 必须包含：公式与推导、steps（≥3 步，每步写“为什么”）、sim 或 plot、quiz（2–3 题）、diagram（思维导图，12–24 节点、3–5 个一级分支）、game（matching 小游戏）。',
    '- 每个符号都要解释；讲清什么时候不成立。',
    '',
    '只输出 JSON：{ "title": "", "oneLine": "≤40 字", "blocks": [ ... ] }。',
    '',
    BLOCK_CHEATSHEET,
  ].filter(Boolean).join('\n')
}