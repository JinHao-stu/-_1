/**
 * COISLE v7 · 生成式界面协议 coisle.ui/v1
 * ------------------------------------------------------------
 * 模型输出 JSON 块，前端按白名单渲染。安全规则：
 *  - 只允许白名单块；未知块丢弃并记录；
 *  - 不接收任意 HTML/JS；
 *  - svg/icon 只接受受控 SVG 子集（白名单标签/属性/颜色），禁止 script、
 *    foreignObject、事件属性、href/style/外链；
 *  - plot/sim 表达式使用自带解析器求值，绝不 eval；只允许数字、变量、
 *    运算符和白名单数学函数；
 *  - quiz 的正确项在解析时剥离，交给服务端保管；
 *  - 视频只允许白名单域名，点击后才加载；图片只允许 https 或内联 SVG data URL。
 * 解析失败不阻断正文：协议块被剥离，剩余 Markdown 照常显示。
 */

export const UI_PROTOCOL = 'coisle.ui/v1'
export const UI_BLOCK_TYPES = Object.freeze([
  'prose', 'figure', 'svg', 'icon', 'diagram', 'plot', 'image',
  'sim', 'game', 'quiz', 'steps', 'compare', 'video',
  'video_suggestion', 'review_note', 'mistake_set', 'flashcards', 'one_page',
  // v12 向后兼容新增：实验库入口与严格老师的作业/日程卡。
  // 旧客户端遇到未知块会按协议丢弃，不影响正文。
  'lab_library', 'plan_tasks', 'diagnostic', 'post_check',
  // 交互图表向后兼容新增：三维曲面/散点。旧客户端会按 unknown_type 丢弃该块。
  'plot3d',
  // 现场生成：模型写代码，前端沙箱渲染。替代「再多加一个白名单组件」的老路。
  'code',
])

/**
 * 代码块约束： kinds 只放三种能安全渲染的形态；正文有上限；
 * 外部脚本只允许公共 CDN，禁止拿到同源能力、父窗口、cookie、剪贴板与 service worker。
 * 真正的隔离在前端沙箱（不给 allow-same-origin），这里的规则是把明显越界的内容先挡掉。
 */
export const CODE_LIMITS = Object.freeze({
  chars: 24000,
  kinds: ['html', 'svg', 'mermaid'],
  cdn: ['cdn.jsdelivr.net', 'unpkg.com', 'esm.sh', 'cdnjs.cloudflare.com'],
})
const CODE_FORBIDDEN = [
  [/allow-same-origin/i, '沙箱同源'],
  [/window\s*\.\s*parent\b|\bparent\s*\.\s*document|\bparent\s*\.\s*postMessage/i, '父窗口访问'],
  [/\btop\s*\.\s*location\b/i, '顶层跳转'],
  [/document\s*\.\s*cookie/i, 'cookie'],
  [/navigator\s*\.\s*(clipboard|geolocation|mediaDevices|userMedia)/i, '设备能力'],
  [/serviceWorker/i, '后台脚本'],
  [/localStorage|sessionStorage/i, '宿主存储'],
]

export const UI_MODEL_PROTOCOL = [
  '## 生成式界面 coisle.ui/v1（优先使用）',
  '当“讲一段文字”不足以表达时（需要动手、对比、分步、看图示、玩一局），在回复**最末尾**追加一个代码块，语言标记为 coisle-ui，内容严格 JSON。',
  '整条回复只允许一种附加协议：用了 coisle-ui 就不要再输出 coisle-cards 或 coisle-lab（前端按 coisle-ui > coisle-cards > coisle-lab 只渲染一种）。',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","meta":{"fallbackText":"一句话说明这张图/交互展示了什么"},"blocks":[{"type":"prose","variant":"intuition","md":"一句直觉"}]}',
  '```',
  '最多 6 个块，按阅读顺序排列；每块都可以带 title / caption / evidence（证据或数据来源）。meta.fallbackText 必填。',
  '### 块类型与何时使用',
  '- prose：补充讲解（markdown），variant 取 intuition/formal/example/counterexample/summary。',
  '- svg：受控 SVG 矢量图，用于几何图解、流程示意、坐标示意、自绘图表、图标组合。elements 只允许 g/defs/linearGradient/stop/rect/circle/ellipse/line/polyline/path/text；属性只允许几何、fill/stroke/font/opacity/transform；禁止 script、foreignObject、事件属性、href、style、外链。颜色用 var(--accent)/var(--ink-1)/var(--bg-2) 或十六进制，保证亮暗主题都好看。',
  '- icon：单个矢量图标，elements 同上，viewBox 默认 "0 0 24 24"，size 取 sm/md/lg；也可用 path 简写。',
  '- diagram：思维导图/概念图。tree 为 {"title":"中心","children":[{"title":"分支"}]}，layout 取 tree（纵向）/horizontal（横向）/radial（放射）/left；节点可点击折叠。适合概念结构、分类、因果、解题路径。',
  '- plot：函数/数据曲线。series 每条给 expr（变量 x 与参数 id），可带 params 滑块让用户调参；支持多条曲线。也可给 points:[[x,y],…] 生成可拖动控制点的曲线（前端会启动交互坐标系：缩放/平移/拖点/添加函数）。只画真实可计算的函数或题面数据。',
  '- plot3d：三维曲面或三维散点。expr 为 z=f(x,y)（变量 x、y），mode 取 surface（曲面）/scatter（散点），x/y 给定义域 {min,max}，可带 params；points:[[x,y,z],…] 可直接画三维散点。用于多变量函数、地形、回归残差、参数空间。',
  '- code：当场生成的交互（受控之外的形态）。kind 取 html（自包含 HTML/CSS/JS 应用、可操作的大型游戏与实验）/svg（复杂手绘矢量图，允许 <defs> 渐变等标准 SVG）/mermaid（流程图、时序、状态机、甘特）。必须给 caption 说明它展示什么；可给 title、height、loadingMessages。规则：单文件自包含、不请求同源数据、外部脚本只允许 cdn.jsdelivr.net / unpkg.com / esm.sh / cdnjs.cloudflare.com、不得读写宿主存储或父窗口、必须能在无网络时降级显示。需要让用户操作并回传结果时，在代码里调用父页面注入的 COISLE.send(text)。',
  '- 视觉纪律（code 与 svg 都适用）：颜色用 CSS 变量（--accent/--ink-1/--ink-2/--bg-1/--bg-2/--line），不要写死只适配亮色的十六进制；字重只用 400/500；标题 sentence case；不要渐变、外阴影、模糊（流式渲染会闪）；每个图必须有图注与数据来源行；交互元素要有可见焦点态。',
  '- image：只接受 https 图片或内联 SVG data URL；加载失败会显示 alt 与说明。',
  '- sim：交互实验容器。engine 取 model（声明式“参数 → 模型 → 曲线”：给 params、model.var、model.range、model.series 的 x/y 表达式），或 clt/regression/bayes/projectile（历史容器，只保证算法在跑，controls/predict/task 必须由你按本题现写，不许照抄固定参数）。覆盖物理、统计、经济等可用公式表达的模型，例如抛体 x=v0*cos(a)*t、y=v0*sin(a)*t-0.5*g*t^2；指数增长 y=a*exp(r*t)；线性供需 y=a-b*x。要演示的东西不在这些模型里，就写 code 块（kind=html）现做一个。',
  '- game：⚠️ 历史兼容块，只用于渲染 v7 之前生成的旧课程，新回答不要再输出它。要让学生玩，就用 code 块（kind=html）现写一局可操作的游戏：目标、操作、判定、得分、重开都写在代码里；需要大作品就走分步生成（/api/game/jobs）。服务端遇到目录里的内置游戏 id 会直接丢弃并记为缺口，不会替你换成一个能玩的内置游戏。',
  '- quiz：主动考核（正确项会被服务端剥离），每个选项必须写 feedback。',
  '- steps：分步例题；compare：对比表；video：有真实 B 站/YouTube 链接或 BV 号/视频 id 时优先给可播放 video 块（provider + id + url），站内会直接起播放器；没有真实链接时改用 video_suggestion，绝不编造视频 id。',
  '- 需要视频时先调 search_video 拿真实 bvid：命中就给 video 块；未命中就如实说「没查到」，可以改给搜索页链接，绝不编造视频 id。',
  '- video_suggestion：视频/百科建议。provider 取 bilibili/youtube（播放器）/baike/wiki（百科页链接），给 title、reason（“你也可以看这个：…”）与 https url；bilibili/youtube 另给 id（BV 号等）用于播放器。每节课建议 1–2 个。',
  '- review_note 复习笔记（items:[{k,v}]）；mistake_set 错题集（items:[{wrong,right,why}]）；flashcards 闪卡（items:[{q,a}]）；one_page 一页小结（md，很短）。结尾四件套：复习笔记 + 错题集 + 闪卡 + 一页小结。',
  '- lab_library：实验库入口卡，只是一个**容器**（标题 + 一句怎么玩的话）。新回答不要填 labs 列表——里面放的是你这一节现生成的实验，不是内置清单；服务端会把生成路径里的 labs 列表清空。旧课程里写死的 clt/regression/bayes/projectile/market_shop/plinko_challenge 仍然照旧打开。',
  '- plan_tasks：严格老师的强制练习 / 课后作业 / 背诵任务与日程（items:[{title,kind,due,start,minutes,course,note}]）。只展示与加入现有计划，不新增后端路由。',
  '### 硬规则',
  '- 能画就画：概念关系、结构、几何、函数、数据、流程，优先用 svg/diagram/plot/sim，不要只写文字。',
  '- 用户明确要求“画图 / 矢量图 / 思维导图 / 结构图 / 图表 / 小游戏 / 实验 / 交互”时，必须输出对应块（svg / diagram / plot / sim / code）；游戏与实验一律用 code 块（kind=html）现写，只在正文里描述而没有块，视为未完成。',
  '- 用户要求“思维导图”时用 diagram 块，不要在正文里用缩进列表冒充导图。',
  '- 禁止编造数据：图中的数值、曲线、统计量必须来自题面、已知公式或明示假设；示意图标 caption 为“示意”，不要伪造精确数据。',
  '- 一次回复最多 6 块；正文能讲清的小点不要堆块；除 code 块外不要在正文里输出 HTML 或脚本，code 块里的代码也必须自包含、不碰宿主。',
  '- svg/diagram/plot/image 必须给 title 或 caption；交互块要写清楚让用户先预测/先操作。',
  '- 表达式只允许数字、变量、+ - * / ^ %、括号和函数 sin cos tan asin acos atan exp log ln sqrt abs min max pow floor ceil round sign clamp；不要写 JS，不要用 Math.xxx。',
  '### 示例 1：矢量图 + 图标',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","meta":{"fallbackText":"用直角三角形说明勾股定理"},"blocks":[{"type":"svg","title":"勾股定理","caption":"两直角边平方和等于斜边平方","viewBox":"0 0 320 200","ariaLabel":"直角三角形三边 a、b、c","elements":[{"el":"path","d":"M40 160 L40 40 L280 160 Z","fill":"var(--bg-2)","stroke":"var(--accent)","strokeWidth":2},{"el":"rect","x":40,"y":144,"width":16,"height":16,"fill":"none","stroke":"var(--accent)"},{"el":"text","x":18,"y":108,"text":"a","fontSize":18,"fill":"var(--ink-1)"},{"el":"text","x":160,"y":186,"text":"b","fontSize":18,"textAnchor":"middle","fill":"var(--ink-1)"},{"el":"text","x":176,"y":88,"text":"c","fontSize":18,"fill":"var(--accent)"}]},{"type":"icon","label":"结论","size":"md","viewBox":"0 0 24 24","elements":[{"el":"circle","cx":12,"cy":12,"r":9,"fill":"none","stroke":"var(--accent)","strokeWidth":2},{"el":"path","d":"M8 12 L11 15 L16 9","fill":"none","stroke":"var(--accent)","strokeWidth":2}]}]}',
  '```',
  '### 示例 2：思维导图',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","meta":{"fallbackText":"光合作用的光反应与暗反应结构"},"blocks":[{"type":"diagram","layout":"radial","title":"光合作用","caption":"点击节点可折叠","tree":{"title":"光合作用","children":[{"title":"光反应","children":[{"title":"水的光解"},{"title":"ATP / NADPH"}]},{"title":"暗反应","children":[{"title":"CO₂ 固定"},{"title":"卡尔文循环"}]}]}}]}',
  '```',
  '### 示例 3：函数图像 + 参数滑块',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","meta":{"fallbackText":"用阻尼振动曲线比较两个振幅"},"blocks":[{"type":"plot","title":"阻尼振动","caption":"拖动阻尼 k，观察包络线变化","x":{"min":0,"max":10,"label":"t"},"params":[{"id":"k","label":"阻尼 k","min":0,"max":1,"step":0.05,"value":0.2}],"series":[{"label":"A=1","expr":"exp(-k*x)*cos(2*x)"},{"label":"A=0.5","expr":"0.5*exp(-k*x)*cos(2*x)"}]}]}',
  '```',
  '### 示例 4：可拖点的实验数据曲线',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","meta":{"fallbackText":"拖动三个控制点，观察成本曲线的弯曲变化"},"blocks":[{"type":"plot","title":"成本曲线拟合","caption":"拖动圆点改数据，曲线实时重算；可继续添加函数","x":{"min":0,"max":10},"series":[{"label":"实验数据","color":"amber","points":[[1,2.4],[4,5.1],[7,9.8]]},{"label":"参考","expr":"0.4*x+2","color":"blue"}]}]}',
  '```',
  '### 示例 5：三维曲面',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","meta":{"fallbackText":"旋转观察 z=sin(x)cos(y) 的三维曲面"},"blocks":[{"type":"plot3d","title":"驻点与波动","caption":"拖动旋转、滚轮缩放；曲面的谷底与峰顶在同一高度交替","mode":"surface","expr":"sin(x)*cos(y)","x":{"min":-6,"max":6},"y":{"min":-6,"max":6}}]}',
  '```',
].join('\n')

export const UI_LIMITS = Object.freeze({
  maxBlocks: 6,
  prose: 4000,
  steps: 6,
  compareRows: 8,
  compareCols: 4,
  figureShapes: 40,
  svgElements: 120,
  svgDepth: 6,
  diagramNodes: 60,
  diagramChildren: 12,
  plotSeries: 4,
  plotSamples: 400,
  gameItems: 10,
  imageData: 200000,
  text: 400,
  quizItems: 6,
  videoCheckpoints: 10,
  mistakeRows: 10,
  flashCards: 20,
  plinkoBalls: 2000,
  plinkoRows: 16,
  diceDice: 12,
  diceThrows: 2000,
  planTasks: 20,
  labLibrary: 16,
})

const FIGURE_SHAPES = new Set(['rect', 'circle', 'line', 'path', 'polyline', 'text'])

// ------------------------------------------------------------------
// 内置小游戏目录（S10：历史兼容，只读不写）
// ------------------------------------------------------------------
// 这份清单以前是「模型选游戏、前端出内容」的白名单：模型只要写 game:"plinko"，
// 画面、规则、反馈全是本地预先写好的——那就是用户要拆掉的"垃圾内置"。
// 现在它只剩一个用途：把改动之前生成的旧文档渲染出来（兼容红线，不能开天窗）。
// 生成路径一律走 normalizeUiDocument(blocks, { generatedFirst: true })，
// 那里遇到目录里的 id 会丢弃并记 generatedGaps，由模型现写 code 块（html/svg/mermaid）
// 或 /api/game/jobs 的分步生成流水线承担，绝不静默换成内置游戏。
export const LEGACY_GAME_TYPES = Object.freeze([
  'ordering', 'matching', 'sorting', 'memory', 'connect', 'rush',
  'plinko', 'dice_heavy', 'market_shop', 'mayor', 'plinko_challenge',
])

// 内置开源沙箱游戏：前端 games/open-source.js 有实现。同样只在读旧数据时渲染。
export const OPEN_GAME_TYPES = Object.freeze(['open_2048', 'open_hanoi', 'open_nim', 'open_life', 'math_defender'])

/** 内置游戏 id 全集：渲染器用它判断"这是历史目录"，生成器用它拒绝目录。 */
export const BUILTIN_GAME_IDS = Object.freeze([...LEGACY_GAME_TYPES, ...OPEN_GAME_TYPES])

export function isBuiltinGameId(value) {
  return BUILTIN_GAME_IDS.includes(String(value ?? '').trim())
}

/** 生成路径丢弃内置交互时的稳定原因码（写进 dropped/generatedGaps，供事件与 UI 复用）。 */
export const DROP_BUILTIN_GAME = 'builtin_game_not_generated'
export const GENERATED_INTERACTION_REASON = 'builtin_interaction_requires_generation'

const GAME_TYPES = LEGACY_GAME_TYPES

const text = (value, max = UI_LIMITS.text) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
// Markdown 字段保留换行，只清掉除 \n 外的控制字符。
const blockText = (value, max) => String(value ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
  .trim()
  .slice(0, max)
const num = (value, min, max, fallback = 0) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function withMeta(block, source) {
  if (!block || !source || typeof source !== 'object') return block
  const title = text(source.title, 120)
  const caption = text(source.caption || source.description || source.note, 300)
  const evidence = text(source.evidence || source.source, 200)
  if (title) block.title = title
  if (caption) block.caption = caption
  if (evidence) block.evidence = evidence
  return block
}

// ------------------------------------------------------------------
// 受控数学表达式：手写 tokenizer + 递归下降，不用 eval / Function
// ------------------------------------------------------------------

const EXPR_CONSTANTS = Object.freeze({ pi: Math.PI, e: Math.E, tau: Math.PI * 2 })
const EXPR_FUNCTIONS = Object.freeze({
  sin: { fn: Math.sin, min: 1, max: 1 },
  cos: { fn: Math.cos, min: 1, max: 1 },
  tan: { fn: Math.tan, min: 1, max: 1 },
  asin: { fn: Math.asin, min: 1, max: 1 },
  acos: { fn: Math.acos, min: 1, max: 1 },
  atan: { fn: Math.atan, min: 1, max: 1 },
  atan2: { fn: Math.atan2, min: 2, max: 2 },
  exp: { fn: Math.exp, min: 1, max: 1 },
  log: { fn: Math.log, min: 1, max: 1 },
  ln: { fn: Math.log, min: 1, max: 1 },
  log10: { fn: Math.log10, min: 1, max: 1 },
  log2: { fn: Math.log2, min: 1, max: 1 },
  sqrt: { fn: Math.sqrt, min: 1, max: 1 },
  abs: { fn: Math.abs, min: 1, max: 1 },
  min: { fn: Math.min, min: 1, max: 8 },
  max: { fn: Math.max, min: 1, max: 8 },
  pow: { fn: Math.pow, min: 2, max: 2 },
  floor: { fn: Math.floor, min: 1, max: 1 },
  ceil: { fn: Math.ceil, min: 1, max: 1 },
  round: { fn: Math.round, min: 1, max: 1 },
  sign: { fn: Math.sign, min: 1, max: 1 },
  hypot: { fn: Math.hypot, min: 1, max: 8 },
  clamp: { fn: (v, lo, hi) => Math.min(hi, Math.max(lo, v)), min: 3, max: 3 },
})

const EXPR_MAX_LENGTH = 240
const EXPR_MAX_TOKENS = 256
const EXPR_MAX_NODES = 300
const EXPR_CACHE = new Map()
const RESERVED_NAMES = new Set(['__proto__', 'prototype', 'constructor'])

function exprTokens(source) {
  const tokens = []
  let index = 0
  while (index < source.length) {
    const ch = source[index]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { index += 1; continue }
    const rest = source.slice(index)
    if (/[0-9.]/.test(ch)) {
      const match = rest.match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/)
      if (!match) throw new Error('bad_number')
      tokens.push({ type: 'num', value: Number(match[0]) })
      index += match[0].length
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/)
      tokens.push({ type: 'name', value: match[0] })
      index += match[0].length
      continue
    }
    if (rest.startsWith('**')) { tokens.push({ type: 'op', value: '^' }); index += 2; continue }
    if ('+-*/^%(),'.includes(ch)) { tokens.push({ type: 'op', value: ch }); index += 1; continue }
    throw new Error('bad_character')
  }
  if (tokens.length > EXPR_MAX_TOKENS) throw new Error('too_many_tokens')
  return tokens
}

function exprAst(source) {
  const tokens = exprTokens(source)
  let pos = 0
  let nodes = 0
  const node = (value) => {
    nodes += 1
    if (nodes > EXPR_MAX_NODES) throw new Error('too_complex')
    return value
  }
  const peek = () => tokens[pos]
  const next = () => tokens[pos++]
  const expect = (value) => {
    const token = next()
    if (!token || token.type !== 'op' || token.value !== value) throw new Error('expected_token')
  }
  const parsePrimary = () => {
    const token = next()
    if (!token) throw new Error('unexpected_end')
    if (token.type === 'num') return node({ k: 'num', v: token.value })
    if (token.type === 'name') {
      const follow = peek()
      if (follow && follow.type === 'op' && follow.value === '(') {
        next()
        const args = []
        if (!(peek() && peek().type === 'op' && peek().value === ')')) {
          for (;;) {
            args.push(parseAdd())
            const sep = peek()
            if (sep && sep.type === 'op' && sep.value === ',') { next(); continue }
            break
          }
        }
        expect(')')
        const spec = EXPR_FUNCTIONS[token.value]
        if (!spec) throw new Error('unknown_function')
        if (args.length < spec.min || args.length > spec.max) throw new Error('bad_arity')
        return node({ k: 'call', name: token.value, args })
      }
      return node({ k: 'var', name: token.value })
    }
    if (token.type === 'op' && token.value === '(') {
      const inner = parseAdd()
      expect(')')
      return inner
    }
    throw new Error('unexpected_token')
  }
  const parseUnary = () => {
    const token = peek()
    if (token && token.type === 'op' && (token.value === '-' || token.value === '+')) {
      next()
      return node({ k: 'unary', op: token.value, arg: parseUnary() })
    }
    return parsePower()
  }
  const parsePower = () => {
    const base = parsePrimary()
    const token = peek()
    if (token && token.type === 'op' && token.value === '^') {
      next()
      return node({ k: 'binary', op: '^', left: base, right: parseUnary() })
    }
    return base
  }
  const parseMul = () => {
    let left = parseUnary()
    for (;;) {
      const token = peek()
      if (token && token.type === 'op' && (token.value === '*' || token.value === '/' || token.value === '%')) {
        next()
        left = node({ k: 'binary', op: token.value, left, right: parseUnary() })
      } else return left
    }
  }
  const parseAdd = () => {
    let left = parseMul()
    for (;;) {
      const token = peek()
      if (token && token.type === 'op' && (token.value === '+' || token.value === '-')) {
        next()
        left = node({ k: 'binary', op: token.value, left, right: parseMul() })
      } else return left
    }
  }
  const ast = parseAdd()
  if (pos !== tokens.length) throw new Error('trailing_tokens')
  return ast
}

function evalAst(ast, scope) {
  if (ast.k === 'num') return ast.v
  if (ast.k === 'var') {
    if (Object.prototype.hasOwnProperty.call(scope, ast.name)) {
      const value = scope[ast.name]
      return typeof value === 'number' && Number.isFinite(value) ? value : NaN
    }
    if (Object.prototype.hasOwnProperty.call(EXPR_CONSTANTS, ast.name)) return EXPR_CONSTANTS[ast.name]
    return NaN
  }
  if (ast.k === 'unary') {
    const value = evalAst(ast.arg, scope)
    return ast.op === '-' ? -value : value
  }
  if (ast.k === 'binary') {
    const a = evalAst(ast.left, scope)
    const b = evalAst(ast.right, scope)
    switch (ast.op) {
      case '+': return a + b
      case '-': return a - b
      case '*': return a * b
      case '/': return a / b
      case '%': return a % b
      case '^': return a ** b
      default: return NaN
    }
  }
  if (ast.k === 'call') {
    const spec = EXPR_FUNCTIONS[ast.name]
    if (!spec) return NaN
    return spec.fn(...ast.args.map((arg) => evalAst(arg, scope)))
  }
  return NaN
}

/** 编译表达式（不执行）——失败抛错。 */
export function compileExpression(source) {
  const src = String(source ?? '').trim()
  if (!src || src.length > EXPR_MAX_LENGTH) throw new Error('bad_expression')
  const cached = EXPR_CACHE.get(src)
  if (cached) return cached
  const ast = exprAst(src)
  const fn = (scope = {}) => evalAst(ast, scope)
  if (EXPR_CACHE.size > 400) EXPR_CACHE.clear()
  EXPR_CACHE.set(src, fn)
  return fn
}

export function validateExpression(source) {
  try { compileExpression(source); return true } catch { return false }
}

/** 求值；任何结构/定义域问题都返回 NaN，由渲染器跳过该采样点。 */
export function evaluateExpression(source, scope = {}) {
  try {
    const value = compileExpression(source)(scope)
    return Number.isFinite(value) ? value : NaN
  } catch {
    return NaN
  }
}

// ------------------------------------------------------------------
// 受控 SVG 子集
// ------------------------------------------------------------------

const SVG_TAGS = new Set(['g', 'defs', 'linearGradient', 'stop', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'path', 'text'])
const SVG_NUMERIC_ATTRS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'dx', 'dy'])
const SVG_ATTR_ALIASES = {
  'stroke-width': 'strokeWidth',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'fill-opacity': 'fillOpacity',
  'stroke-opacity': 'strokeOpacity',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
  'text-anchor': 'textAnchor',
  'dominant-baseline': 'dominantBaseline',
  'letter-spacing': 'letterSpacing',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  'gradient-units': 'gradientUnits',
}
const SVG_BLOCKED_ATTRS = new Set(['href', 'xlink:href', 'src', 'style', 'class', 'xmlns', 'xmlns:xlink', 'filter', 'mask', 'clip-path', 'clipPath', 'data'])
const SAFE_CSS_VARS = new Set([
  '--accent', '--accent-2', '--accent-soft', '--accent-2-soft',
  '--ink-0', '--ink-1', '--ink-2', '--ink-3',
  '--bg-0', '--bg-1', '--bg-2', '--line', '--line-strong',
  '--sem-mastered', '--sem-learning', '--sem-unverified', '--sem-warn', '--sem-info',
])

function svgAttrName(key) {
  const raw = String(key ?? '')
  return SVG_ATTR_ALIASES[raw] || SVG_ATTR_ALIASES[raw.toLowerCase()] || raw
}

function collectSvgIds(elements, ids = new Set(), depth = 0) {
  if (depth > UI_LIMITS.svgDepth + 1) return ids
  for (const element of Array.isArray(elements) ? elements : []) {
    if (!element || typeof element !== 'object') continue
    const candidates = element.attrs && typeof element.attrs === 'object' ? { ...element, ...element.attrs } : element
    if (typeof candidates.id === 'string' && /^[A-Za-z][\w-]{0,40}$/.test(candidates.id)) ids.add(candidates.id)
    if (Array.isArray(element.children)) collectSvgIds(element.children, ids, depth + 1)
  }
  return ids
}

function normalizePaint(value, ids) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (/^none$/i.test(raw)) return 'none'
  if (/^transparent$/i.test(raw)) return 'transparent'
  if (/^currentcolor$/i.test(raw)) return 'currentColor'
  if (/^#[0-9a-f]{3,8}$/i.test(raw)) return raw
  if (/^rgba?\(\s*[\d.%\s,/]+\)$/i.test(raw)) return raw
  if (/^hsla?\(\s*[\d.%\s,/deg]+\)$/i.test(raw)) return raw
  const cssVar = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(raw)
  if (cssVar) {
    const name = cssVar[1].toLowerCase()
    return SAFE_CSS_VARS.has(name) ? `var(${name})` : ''
  }
  const ref = /^url\(\s*#([A-Za-z][\w-]{0,40})\s*\)$/.exec(raw)
  if (ref && ids.has(ref[1])) return `url(#${ref[1]})`
  return ''
}

function normalizePoints(value) {
  const raw = String(value ?? '').slice(0, 4000)
  if (!/^[\s\d.,+-]+$/.test(raw)) return ''
  const numbers = raw.match(/-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g)
  if (!numbers || numbers.length < 4 || numbers.length % 2 !== 0 || numbers.length > 200) return ''
  return numbers.map((n) => num(n, -100000, 100000)).join(' ')
}

function normalizePathData(value) {
  const raw = String(value ?? '').slice(0, 4000)
  if (!/^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/.test(raw)) return ''
  if (!/[MmLlHhVvCcSsQqTtAaZz]/.test(raw)) return ''
  if ((raw.match(/[MmLlHhVvCcSsQqTtAaZz]/g) || []).length > 240) return ''
  return raw.replace(/\s+/g, ' ').trim()
}

function normalizeTransform(value) {
  const raw = String(value ?? '').trim()
  if (!raw || raw.length > 300) return ''
  const pattern = /([A-Za-z]+)\(([^()]*)\)/g
  const out = []
  let index = 0
  let match
  while ((match = pattern.exec(raw))) {
    if (raw.slice(index, match.index).trim() !== '') return ''
    if (!['translate', 'rotate', 'scale', 'matrix', 'skewX', 'skewY'].includes(match[1])) return ''
    const args = match[2].trim()
    if (!/^[-\d.,\s]+$/.test(args)) return ''
    const numbers = args.split(',').map((part) => Number(part.trim()))
    if (!numbers.length || numbers.some((n) => !Number.isFinite(n) || Math.abs(n) > 10000)) return ''
    out.push(`${match[1]}(${numbers.join(' ')})`)
    index = pattern.lastIndex
  }
  if (!out.length || raw.slice(index).trim() !== '') return ''
  return out.join(' ')
}

function normalizeSvgElement(raw, depth, state) {
  if (!raw || typeof raw !== 'object' || depth > UI_LIMITS.svgDepth || state.count >= UI_LIMITS.svgElements) return null
  const tag = String(raw.el ?? raw.tag ?? raw.type ?? '').trim()
  if (!SVG_TAGS.has(tag)) return null

  const merged = Object.create(null)
  if (raw.attrs && typeof raw.attrs === 'object') {
    for (const [key, value] of Object.entries(raw.attrs)) merged[key] = value
  }
  for (const [key, value] of Object.entries(raw)) {
    if (['el', 'tag', 'type', 'attrs', 'children', 'text'].includes(key)) continue
    if (!(key in merged)) merged[key] = value
  }

  const element = { el: tag, attrs: Object.create(null) }
  for (const [key, value] of Object.entries(merged)) {
    const name = svgAttrName(key)
    if (/^on/i.test(name) || SVG_BLOCKED_ATTRS.has(name)) continue
    if (SVG_NUMERIC_ATTRS.has(name)) {
      const n = Number(value)
      if (Number.isFinite(n)) element.attrs[name] = Math.max(-100000, Math.min(100000, n))
      continue
    }
    if (name === 'points') {
      const normalized = normalizePoints(value)
      if (normalized) element.attrs.points = normalized
      continue
    }
    if (name === 'd') {
      const normalized = normalizePathData(value)
      if (normalized) element.attrs.d = normalized
      continue
    }
    if (name === 'transform') {
      const normalized = normalizeTransform(value)
      if (normalized) element.attrs.transform = normalized
      continue
    }
    if (name === 'id') {
      if (/^[A-Za-z][\w-]{0,40}$/.test(String(value))) element.attrs.id = String(value)
      continue
    }
    if (name === 'fill' || name === 'stroke' || name === 'stopColor') {
      const normalized = normalizePaint(value, state.ids)
      if (normalized) element.attrs[name] = normalized
      continue
    }
    if (name === 'fillOpacity' || name === 'strokeOpacity' || name === 'opacity' || name === 'stopOpacity') {
      const n = Number(value)
      element.attrs[name] = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0
      continue
    }
    if (name === 'strokeWidth') {
      const n = Number(value)
      element.attrs.strokeWidth = Number.isFinite(n) ? Math.max(0, Math.min(40, n)) : 1
      continue
    }
    if (name === 'strokeDasharray') {
      if (/^[\d.,\s]{0,80}$/.test(String(value))) element.attrs.strokeDasharray = String(value)
      continue
    }
    if (name === 'strokeLinecap') {
      if (['butt', 'round', 'square'].includes(String(value))) element.attrs.strokeLinecap = String(value)
      continue
    }
    if (name === 'strokeLinejoin') {
      if (['miter', 'round', 'bevel'].includes(String(value))) element.attrs.strokeLinejoin = String(value)
      continue
    }
    if (name === 'fontSize') {
      const n = Number(value)
      element.attrs.fontSize = Number.isFinite(n) ? Math.max(4, Math.min(96, n)) : 12
      continue
    }
    if (name === 'fontWeight') {
      const n = Number(value)
      if (Number.isFinite(n)) element.attrs.fontWeight = Math.max(100, Math.min(900, Math.round(n)))
      else if (['normal', 'bold'].includes(String(value))) element.attrs.fontWeight = String(value)
      continue
    }
    if (name === 'textAnchor') {
      if (['start', 'middle', 'end'].includes(String(value))) element.attrs.textAnchor = String(value)
      continue
    }
    if (name === 'dominantBaseline') {
      if (['auto', 'middle', 'hanging', 'central', 'text-after-edge', 'text-before-edge'].includes(String(value))) element.attrs.dominantBaseline = String(value)
      continue
    }
    if (name === 'letterSpacing') {
      const n = Number(value)
      if (Number.isFinite(n)) element.attrs.letterSpacing = Math.max(-10, Math.min(20, n))
      continue
    }
    if (name === 'offset') {
      if (/^\d{1,3}%$/.test(String(value))) element.attrs.offset = String(value)
      else {
        const n = Number(value)
        if (Number.isFinite(n)) element.attrs.offset = Math.max(0, Math.min(1, n))
      }
      continue
    }
    if (name === 'gradientUnits') {
      if (['userSpaceOnUse', 'objectBoundingBox'].includes(String(value))) element.attrs.gradientUnits = String(value)
    }
  }

  if (tag === 'text' && typeof raw.text === 'string') element.text = text(raw.text, 200)
  if (['g', 'defs', 'linearGradient'].includes(tag) && Array.isArray(raw.children)) {
    element.children = []
    for (const child of raw.children.slice(0, UI_LIMITS.svgElements)) {
      const normalized = normalizeSvgElement(child, depth + 1, state)
      if (normalized) element.children.push(normalized)
      if (state.count >= UI_LIMITS.svgElements) break
    }
  }
  state.count += 1
  return element
}

function normalizeSvgElements(rawElements) {
  const ids = collectSvgIds(rawElements)
  const state = { count: 0, ids }
  const elements = []
  for (const raw of (Array.isArray(rawElements) ? rawElements : []).slice(0, UI_LIMITS.svgElements)) {
    const normalized = normalizeSvgElement(raw, 0, state)
    if (normalized) elements.push(normalized)
    if (state.count >= UI_LIMITS.svgElements) break
  }
  return elements
}

function normalizeViewBox(value, fallbackWidth = 320, fallbackHeight = 200) {
  const parseNumbers = (raw) => String(raw).trim().split(/[\s,]+/).map(Number)
  let numbers = null
  if (typeof value === 'string') numbers = parseNumbers(value)
  else if (value && typeof value === 'object') {
    numbers = [value.minX ?? value.x ?? 0, value.minY ?? value.y ?? 0, value.width ?? value.w, value.height ?? value.h]
  }
  if (!numbers || numbers.length !== 4 || numbers.some((n) => !Number.isFinite(n))) {
    return `0 0 ${fallbackWidth} ${fallbackHeight}`
  }
  const [x, y] = [Math.max(-10000, Math.min(10000, numbers[0])), Math.max(-10000, Math.min(10000, numbers[1]))]
  const width = Math.max(16, Math.min(2000, numbers[2] || fallbackWidth))
  const height = Math.max(16, Math.min(2000, numbers[3] || fallbackHeight))
  return `${x} ${y} ${width} ${height}`
}

function normalizeSvg(block) {
  const source = Array.isArray(block.elements) ? block.elements : Array.isArray(block.svg?.elements) ? block.svg.elements : []
  const elements = normalizeSvgElements(source)
  if (!elements.length) return null
  return withMeta({
    type: 'svg',
    viewBox: normalizeViewBox(block.viewBox || block.svg?.viewBox),
    ariaLabel: text(block.ariaLabel || block.alt || block.title, 160) || '矢量图示',
    elements,
  }, block)
}

function normalizeIcon(block) {
  let source = Array.isArray(block.elements) ? block.elements : Array.isArray(block.svg?.elements) ? block.svg.elements : []
  if (!source.length && typeof block.path === 'string') {
    source = [{ el: 'path', d: block.path, fill: 'none', stroke: 'currentColor', strokeWidth: 2 }]
  }
  const elements = normalizeSvgElements(source)
  if (!elements.length) return null
  return withMeta({
    type: 'icon',
    viewBox: normalizeViewBox(block.viewBox || block.svg?.viewBox, 24, 24),
    size: ['sm', 'md', 'lg'].includes(block.size) ? block.size : 'md',
    label: text(block.label || block.name, 80),
    elements,
  }, block)
}

// ------------------------------------------------------------------
// 旧 figure / 思维导图 / 图表 / 图片
// ------------------------------------------------------------------

function normalizeProse(block) {
  const variant = ['intuition', 'formal', 'example', 'counterexample', 'summary'].includes(block.variant) ? block.variant : 'intuition'
  const md = blockText(block.md, UI_LIMITS.prose)
  return md ? withMeta({ type: 'prose', variant, md }, block) : null
}

function normalizeFigure(block) {
  const shapes = (Array.isArray(block.shapes) ? block.shapes : []).slice(0, UI_LIMITS.figureShapes).reduce((out, shape) => {
    if (!shape || !FIGURE_SHAPES.has(shape.type)) return out
    const item = { type: shape.type }
    for (const key of ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'width', 'height', 'rx']) {
      if (shape[key] !== undefined) item[key] = num(shape[key], -10000, 10000)
    }
    if (shape.type === 'path' && typeof shape.d === 'string') item.d = normalizePathData(shape.d)
    if (shape.type === 'polyline' && typeof shape.points === 'string') item.points = normalizePoints(shape.points)
    if (shape.type === 'text') {
      item.text = text(shape.text, 200)
      item.x = num(shape.x, -10000, 10000)
      item.y = num(shape.y, -10000, 10000)
      if (shape.fontSize !== undefined) item.fontSize = num(shape.fontSize, 6, 72, 12)
      if (typeof shape.fill === 'string' && /^#[0-9a-f]{3,8}$/i.test(shape.fill)) item.fill = shape.fill
    }
    out.push(item)
    return out
  }, [])
  if (!shapes.length) return null
  const kind = block.kind === 'chart' ? 'chart' : 'svg'
  return withMeta({ type: 'figure', kind, width: num(block.width, 100, 1200, 560), height: num(block.height, 80, 800, 320), shapes }, block)
}

function normalizeDiagramNode(raw, depth, state) {
  if (!raw || typeof raw !== 'object' || depth > 5 || state.count >= UI_LIMITS.diagramNodes) return null
  const title = text(raw.title ?? raw.text ?? raw.name ?? raw.label, 120)
  if (!title) return null
  const node = { id: `d${state.count}`, title, children: [] }
  state.count += 1
  const rawChildren = Array.isArray(raw.children) ? raw.children : Array.isArray(raw.nodes) ? raw.nodes : []
  for (const child of rawChildren.slice(0, UI_LIMITS.diagramChildren)) {
    const normalized = normalizeDiagramNode(child, depth + 1, state)
    if (normalized) node.children.push(normalized)
    if (state.count >= UI_LIMITS.diagramNodes) break
  }
  return node
}

function normalizeDiagram(block) {
  const tree = normalizeDiagramNode(block.tree || block.root || block.nodes, 0, { count: 0 })
  if (!tree) return null
  const layoutMap = {
    horizontal: 'balanced', balanced: 'balanced', radial: 'radial', left: 'left',
    tree: 'tree', org: 'org', timeline: 'timeline', fishbone: 'fishbone',
  }
  return withMeta({
    type: 'diagram',
    layout: layoutMap[block.layout] || 'tree',
    interactive: block.interactive !== false,
    tree,
  }, block)
}

function normalizeControls(list, limit = 8) {
  return (Array.isArray(list) ? list : []).slice(0, limit).reduce((out, control) => {
    const id = text(control?.id, 40)
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(id) || RESERVED_NAMES.has(id)) return out
    if (Object.prototype.hasOwnProperty.call(EXPR_FUNCTIONS, id) || Object.prototype.hasOwnProperty.call(EXPR_CONSTANTS, id)) return out
    let min = num(control.min, -1e6, 1e6, 0)
    let max = num(control.max, -1e6, 1e6, 1)
    if (max <= min) max = min + 1
    const step = num(control.step, 1e-6, 1e6, (max - min) / 100)
    out.push({
      id,
      label: text(control.label, 60) || id,
      min,
      max,
      step,
      value: Math.max(min, Math.min(max, num(control.value, -1e6, 1e6, min))),
    })
    return out
  }, [])
}

function normalizeAxis(raw, fallbackMin, fallbackMax) {
  const source = raw && typeof raw === 'object' ? raw : {}
  let min = num(source.min, -1e6, 1e6, fallbackMin)
  let max = num(source.max, -1e6, 1e6, fallbackMax)
  if (max <= min) max = min + 1
  return { min, max, label: text(source.label, 40) }
}

function normalizeColorToken(value) {
  const raw = String(value ?? '').trim()
  if (['accent', 'rose', 'blue', 'green', 'amber', 'violet', 'teal', 'ink'].includes(raw)) return raw
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw
  return ''
}

function normalizePlotPoints(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, 60) : []
  const points = []
  for (const item of list) {
    const x = Number(Array.isArray(item) ? item[0] : item?.x)
    const y = Number(Array.isArray(item) ? item[1] : item?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) continue
    points.push({ x, y })
  }
  return points
}

function normalizePlotSeries(raw, index) {
  const source = typeof raw === 'string' ? { expr: raw } : raw
  const expr = text(source?.expr ?? source?.expression ?? source?.y, 240)
  const points = normalizePlotPoints(source?.points ?? source?.data)
  const validExpr = Boolean(expr) && validateExpression(expr)
  if (!validExpr && points.length < 2) return null
  const lift = Number(source?.lift)
  return {
    label: text(source?.label ?? source?.name, 60) || `曲线 ${index + 1}`,
    expr: validExpr ? expr : '',
    color: normalizeColorToken(source?.color),
    ...(points.length >= 2 ? { points } : {}),
    ...(Number.isFinite(lift) ? { lift: num(lift, -1e6, 1e6, 0) } : {}),
  }
}

function normalizeModelSeries(raw, index) {
  if (!raw || typeof raw !== 'object') return null
  const y = text(raw.y ?? raw.expr ?? raw.expression, 240)
  const x = raw.x !== undefined ? text(raw.x, 240) : ''
  if (!y || !validateExpression(y)) return null
  if (x && !validateExpression(x)) return null
  return {
    label: text(raw.label ?? raw.name, 60) || `曲线 ${index + 1}`,
    y,
    x: x || '',
    color: normalizeColorToken(raw.color),
  }
}

function normalizePlot(block) {
  const xAxis = normalizeAxis(block.x || block.domain || { min: block.xMin, max: block.xMax }, -10, 10)
  const hasYBounds = block.y && typeof block.y === 'object'
    && block.y.min !== undefined && block.y.max !== undefined
  const yAxis = hasYBounds ? normalizeAxis(block.y, -1, 1) : null
  const samples = num(block.samples ?? block.x?.samples, 40, UI_LIMITS.plotSamples, 160)
  let rawSeries = Array.isArray(block.series) ? block.series : []
  if (!rawSeries.length && (block.expr || block.expression)) rawSeries = [{ expr: block.expr || block.expression }]
  const series = rawSeries.slice(0, UI_LIMITS.plotSeries).map(normalizePlotSeries).filter(Boolean)
  if (!series.length) return null
  return withMeta({
    type: 'plot',
    xMin: xAxis.min,
    xMax: xAxis.max,
    xLabel: xAxis.label,
    yMin: yAxis?.min ?? null,
    yMax: yAxis?.max ?? null,
    yLabel: yAxis?.label || text(block.yLabel, 40),
    samples,
    grid: block.grid !== false,
    params: normalizeControls(block.params, 6),
    series,
  }, block)
}

function normalize3DPoints(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, 300) : []
  const points = []
  for (const item of list) {
    const x = Number(Array.isArray(item) ? item[0] : item?.x)
    const y = Number(Array.isArray(item) ? item[1] : item?.y)
    const z = Number(Array.isArray(item) ? item[2] : item?.z)
    if (![x, y, z].every(Number.isFinite)) continue
    if ([x, y, z].some((value) => Math.abs(value) > 1e6)) continue
    points.push({ x, y, z })
  }
  return points
}

function normalizePlot3D(block) {
  const exprSource = typeof block.expr === 'string'
    ? block.expr
    : typeof block.z === 'string' ? block.z : typeof block.f === 'string' ? block.f : ''
  const expr = text(exprSource, 240)
  const mode = block.mode === 'scatter' ? 'scatter' : 'surface'
  const xAxis = normalizeAxis(block.x || block.domain?.x || { min: block.xMin, max: block.xMax }, -5, 5)
  const yAxis = normalizeAxis(block.y || block.domain?.y || { min: block.yMin, max: block.yMax }, -5, 5)
  const points = normalize3DPoints(block.points)
  const validExpr = Boolean(expr) && validateExpression(expr)
  if (!validExpr && points.length < 1) return null
  const zMin = Number(block.zMin)
  const zMax = Number(block.zMax)
  return withMeta({
    type: 'plot3d',
    mode,
    expr: validExpr ? expr : '',
    points,
    xMin: xAxis.min,
    xMax: xAxis.max,
    xLabel: xAxis.label,
    yMin: yAxis.min,
    yMax: yAxis.max,
    yLabel: yAxis.label,
    zMin: Number.isFinite(zMin) ? num(zMin, -1e6, 1e6, 0) : null,
    zMax: Number.isFinite(zMax) ? num(zMax, -1e6, 1e6, 0) : null,
    res: num(block.res, 6, 40, 26),
    grid: block.grid !== false,
    params: normalizeControls(block.params, 6),
  }, block)
}

function sanitizeInlineSvgDataUrl(source) {
  const comma = source.indexOf(',')
  if (comma < 0) return ''
  const metadata = source.slice(0, comma).toLowerCase()
  if (!metadata.startsWith('data:image/svg+xml')) return ''
  const payload = source.slice(comma + 1)
  let svg = ''
  try {
    if (metadata.includes(';base64')) {
      svg = typeof atob === 'function' ? atob(payload) : ''
    } else {
      svg = decodeURIComponent(payload)
    }
  } catch {
    return ''
  }
  if (!svg || svg.length > UI_LIMITS.imageData) return ''
  if (/<\s*(script|foreignObject|iframe|object|embed|style|use|image|animate|set|handler)\b/i.test(svg)) return ''
  if (/\son[a-z]+\s*=/i.test(svg)) return ''
  if (/(?:href|src|xlink:href)\s*=/i.test(svg)) return ''
  if (/javascript:|data:text\/html|xml-stylesheet/i.test(svg)) return ''
  // 允许 url(#id) 形式的渐变引用；其余 url(...) 一律拒绝。
  if (/url\s*\(/i.test(svg.replace(/url\(\s*#[A-Za-z][\w-]*\s*\)/g, ''))) return ''
  return source.slice(0, UI_LIMITS.imageData)
}

function normalizeImageSrc(value) {
  const raw = String(value ?? '').trim()
  if (!raw || raw.length > UI_LIMITS.imageData) return ''
  if (/^data:image\/svg\+xml/i.test(raw)) return sanitizeInlineSvgDataUrl(raw)
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return ''
    if (!url.hostname || url.username || url.password) return ''
    return raw.slice(0, 2000)
  } catch {
    return ''
  }
}

function normalizeImage(block) {
  const src = normalizeImageSrc(block.src || block.url)
  if (!src) return null
  const width = block.width !== undefined ? num(block.width, 64, 1200, 640) : null
  const height = block.height !== undefined ? num(block.height, 64, 1200, 360) : null
  return withMeta({
    type: 'image',
    src,
    alt: text(block.alt, 200) || '图片',
    width,
    height,
  }, block)
}

// ------------------------------------------------------------------
// sim / game
// ------------------------------------------------------------------

function normalizeSim(block) {
  const engines = ['clt', 'regression', 'bayes', 'projectile', 'model']
  const engine = engines.includes(block.engine) ? block.engine : null
  if (!engine) return null
  const controls = normalizeControls(block.controls, 10)
  const predict = block.predict && typeof block.predict === 'object'
    ? { prompt: text(block.predict.prompt, 200), options: (block.predict.options || []).slice(0, 4).map((option) => text(option, 100)).filter(Boolean) }
    : null
  if (engine === 'model') {
    const model = normalizeModelSpec(block.model || {
      series: block.series,
      var: block.var,
      range: block.range,
      samples: block.samples,
      xLabel: block.xLabel,
      yLabel: block.yLabel,
      y: block.y,
    })
    if (!model) return null
    return withMeta({ type: 'sim', engine: 'model', model, controls, predict, task: text(block.task, 200) }, block)
  }
  return withMeta({ type: 'sim', engine, controls, predict, task: text(block.task, 200) }, block)
}

export function normalizeModelSpec(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const rawVar = String(source.var || source.variable || '').trim()
  const varName = /^[A-Za-z_][A-Za-z0-9_]{0,20}$/.test(rawVar)
    && !RESERVED_NAMES.has(rawVar)
    && !Object.prototype.hasOwnProperty.call(EXPR_FUNCTIONS, rawVar)
    && !Object.prototype.hasOwnProperty.call(EXPR_CONSTANTS, rawVar)
    ? rawVar
    : 't'
  const rangeAxis = normalizeAxis(source.range || source.domain || source.t, 0, 10)
  const samples = num(source.samples ?? source.range?.samples, 20, UI_LIMITS.plotSamples, 120)
  let rawSeries = Array.isArray(source.series) ? source.series : []
  if (!rawSeries.length && (source.y || source.expr || source.expression)) rawSeries = [source]
  const series = rawSeries.slice(0, UI_LIMITS.plotSeries).map(normalizeModelSeries).filter(Boolean)
  if (!series.length) return null
  const hasYRange = source.yRange && typeof source.yRange === 'object'
    && source.yRange.min !== undefined && source.yRange.max !== undefined
  const yAxis = hasYRange ? normalizeAxis(source.yRange, -1, 1) : null
  return {
    var: varName,
    range: { min: rangeAxis.min, max: rangeAxis.max, samples },
    series,
    xLabel: text(source.xLabel || source.axes?.x, 40),
    yLabel: text(source.yLabel || source.axes?.y, 40),
    yMin: yAxis?.min ?? null,
    yMax: yAxis?.max ?? null,
  }
}

function normalizeRushQuestion(raw) {
  if (!raw || typeof raw !== 'object') return null
  const question = text(raw.question || raw.prompt || raw.text, 300)
  if (!question) return null
  const options = []
  for (const option of (Array.isArray(raw.options) ? raw.options : []).slice(0, 4)) {
    const label = text(option?.text ?? option, 240)
    if (!label) continue
    options.push({ text: label, correct: option?.correct === true })
  }
  if (options.length < 2) return null
  let correctIndex = options.findIndex((option) => option.correct)
  if (correctIndex < 0) {
    const answer = Number(raw.answer)
    if (Number.isInteger(answer) && answer >= 0 && answer < options.length) correctIndex = answer
  }
  if (correctIndex < 0) return null
  return {
    question,
    options: options.map((option, index) => ({ text: option.text, correct: index === correctIndex })),
    feedback: text(raw.feedback || raw.explain, 200),
  }
}

function normalizeGame(block) {
  // 目录内 id → 旧文档的渲染路径。新内容不该走到这里：generatedFirst 时
  // normalizeUiDocument 会先把这种块丢弃并记进 generatedGaps。
  if (!GAME_TYPES.includes(block.game) && !OPEN_GAME_TYPES.includes(block.game)) return null
  // 内置开源沙箱游戏：只需要选题目，素材由前端游戏库自带。
  if (OPEN_GAME_TYPES.includes(block.game)) {
    return withMeta({
      type: 'game',
      game: block.game,
      prompt: text(block.prompt, 300),
    }, block)
  }
  if (block.game === 'rush') {
    const questions = (Array.isArray(block.questions) ? block.questions : Array.isArray(block.items) ? block.items : [])
      .slice(0, 6)
      .map(normalizeRushQuestion)
      .filter(Boolean)
    if (!questions.length) return null
    return withMeta({
      type: 'game',
      game: 'rush',
      prompt: text(block.prompt, 300),
      timeLimitSec: num(block.timeLimitSec, 5, 120, 20),
      lives: num(block.lives, 1, 5, 3),
      questions,
    }, block)
  }
  if (block.game === 'plinko') {
    return withMeta({
      type: 'game',
      game: 'plinko',
      ballCount: Math.round(num(block.ballCount ?? block.balls ?? block.drops, 50, UI_LIMITS.plinkoBalls, 600)),
      n: Math.round(num(block.n ?? block.rows ?? block.pegs, 2, UI_LIMITS.plinkoRows, 8)),
      distribution: block.distribution === 'skewed' ? 'skewed' : 'uniform',
      prompt: text(block.prompt, 300),
    }, block)
  }
  if (block.game === 'dice_heavy') {
    return withMeta({
      type: 'game',
      game: 'dice_heavy',
      dice: Math.round(num(block.dice ?? block.n, 1, UI_LIMITS.diceDice, 3)),
      throws: Math.round(num(block.throws ?? block.batch ?? block.rounds, 200, UI_LIMITS.diceThrows, 800)),
      prompt: text(block.prompt, 300),
    }, block)
  }
  // v12：真实沙箱 HTML 小游戏。HTML 由前端内置游戏库生成，模型只选择游戏与参数，
  // 不接受任意 HTML，因此这里只保留可白名单化的字段。
  if (block.game === 'market_shop' || block.game === 'mayor') {
    return withMeta({
      type: 'game',
      game: block.game,
      mode: block.game === 'mayor' || block.mode === 'mayor' ? 'mayor' : 'shop',
      targetProfit: Math.round(num(block.targetProfit ?? block.target, 20, 100000, 260)),
      rounds: Math.round(num(block.rounds, 1, 30, 14)),
      prompt: text(block.prompt, 300),
    }, block)
  }
  if (block.game === 'plinko_challenge') {
    return withMeta({
      type: 'game',
      game: 'plinko_challenge',
      ballCount: Math.round(num(block.ballCount ?? block.balls ?? block.drops, 5, 60, 15)),
      n: Math.round(num(block.n ?? block.rows ?? block.pegs, 4, UI_LIMITS.plinkoRows, 9)),
      targetScore: Math.round(num(block.targetScore ?? block.target, 10, 500, 30)),
      prompt: text(block.prompt, 400),
    }, block)
  }
  const pairRequired = ['matching', 'connect', 'memory'].includes(block.game)
  const maxItems = block.game === 'connect' ? 6 : UI_LIMITS.gameItems
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, maxItems).reduce((out, item) => {
    if (typeof item === 'string') {
      const label = text(item, 120)
      if (label && !pairRequired) out.push({ a: label, b: '' })
    } else if (item && typeof item === 'object') {
      const a = text(item.a || item.left || item.text || item.term, 120)
      const b = text(item.b || item.right || item.definition || item.match, 120)
      if (a && (!pairRequired || b)) out.push({ a, b })
    }
    return out
  }, [])
  if (!items.length) return null
  return withMeta({
    type: 'game',
    game: block.game,
    rounds: Math.max(1, Math.min(10, Number(block.rounds) || items.length || 3)),
    prompt: text(block.prompt, 300),
    items,
  }, block)
}

// ------------------------------------------------------------------
// quiz / steps / compare / video
// ------------------------------------------------------------------

function normalizeQuiz(block, type = 'quiz') {
  const outAnswers = []
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, UI_LIMITS.quizItems).reduce((out, item) => {
    const question = text(item?.question, 500)
    let correctIndex = null
    const options = (Array.isArray(item?.options) ? item.options : []).slice(0, 4).reduce((opts, option) => {
      const label = text(option?.text, 300)
      if (!label) return opts
      opts.push({ text: label, feedback: text(option.feedback, 300) })
      if (option.correct === true && correctIndex === null) correctIndex = opts.length - 1
      return opts
    }, [])
    if (!question || options.length < 2) return out
    out.push({
      question,
      options,
      kTag: text(item.kTag, 8),
      timeLimitSec: Math.max(0, Math.min(1800, Number(item.timeLimitSec) || 0)),
    })
    outAnswers.push(correctIndex)
    return out
  }, [])
  if (!items.length) return null
  return withMeta({ type, items, answers: outAnswers }, block)
}
function normalizeSteps(block) {
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, UI_LIMITS.steps).map((item) => ({
    title: text(item?.title, 120),
    md: blockText(item?.md, 1200),
    action: text(item?.action ?? item?.do ?? item?.动手, 200),
  })).filter((item) => item.title || item.md || item.action)
  return items.length ? withMeta({ type: 'steps', items }, block) : null
}

function normalizeCompare(block) {
  const columns = (Array.isArray(block.columns) ? block.columns : []).slice(0, UI_LIMITS.compareCols).map((column) => text(column, 80)).filter(Boolean)
  const rows = (Array.isArray(block.rows) ? block.rows : []).slice(0, UI_LIMITS.compareRows).map((row) => (
    (Array.isArray(row) ? row : []).slice(0, columns.length || UI_LIMITS.compareCols).map((cell) => text(cell, 300))
  )).filter((row) => row.length)
  return columns.length && rows.length ? withMeta({ type: 'compare', columns, rows }, block) : null
}

// 视频域名按后缀判断：player.bilibili.com / m.bilibili.com / www.youtube-nocookie 都要认，
// 否则模型给出嵌入地址时整块被静默丢弃，聊天里就「什么都不显示」。
const isVideoHost = (host) => {
  const name = String(host || '').toLowerCase()
  return ['bilibili.com', 'b23.tv', 'youtube.com', 'youtu.be', 'youtube-nocookie.com']
    .some((root) => name === root || name.endsWith(`.${root}`))
}

/** 从视频链接反解 provider 与播放 id（BV 号可能在路径里，也可能在 bvid= 查询参数里）。 */
export function videoRefFromUrl(value) {
  let url = null
  try { url = new URL(String(value || '')) } catch { return {} }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return {}
  if (!isVideoHost(url.hostname)) return {}
  const host = url.hostname.toLowerCase()
  if (host.includes('bilibili.com') || host.endsWith('b23.tv')) {
    const bv = url.searchParams.get('bvid') || (url.pathname.match(/BV[0-9A-Za-z]{10}/) || [])[0] || ''
    return bv ? { provider: 'bilibili', id: text(bv, 40) } : {}
  }
  const vid = url.searchParams.get('v')
    || (url.pathname.startsWith('/embed/') ? url.pathname.split('/')[2] : '')
    || (host === 'youtu.be' ? url.pathname.slice(1) : '')
  return vid ? { provider: 'youtube', id: text(vid, 40) } : {}
}

function normalizeVideo(block) {
  const fromUrl = videoRefFromUrl(block.url)
  const declared = block.provider === 'bilibili' || block.provider === 'youtube' ? block.provider : ''
  const provider = declared || fromUrl.provider || ''
  if (!provider) return null
  const id = text(block.id, 120) || (fromUrl.provider === provider ? fromUrl.id : '')
  if (!id) return null
  const safeUrl = isVideoHost((() => { try { return new URL(String(block.url || '')).hostname } catch { return '' } })())
    ? text(block.url, 500) : ''
  const checkpoints = (Array.isArray(block.checkpoints) ? block.checkpoints : []).slice(0, UI_LIMITS.videoCheckpoints).map((point) => ({
    t: num(point?.t, 0, 86400, 0),
    ask: text(point?.ask, 200),
  })).filter((point) => point.ask)
  return withMeta({ type: 'video', provider, id, url: safeUrl, checkpoints, verified: block.verified === true, author: text(block.author, 120) }, block)
}

// ------------------------------------------------------------------
// video_suggestion（视频/百科建议）与结尾四件套
// ------------------------------------------------------------------

const VIDEO_SUGGESTION_PROVIDERS = new Set(['bilibili', 'youtube', 'baike', 'wiki'])

// 建议链接的域名必须与 provider 对得上：否则模型给任何 https 站点都能伪装成「B 站视频」。
const SUGGESTION_HOSTS = {
  bilibili: ['bilibili.com', 'b23.tv'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  baike: ['baike.baidu.com'],
  wiki: ['wikipedia.org'],
}

function suggestionHostMatches(provider, url) {
  try {
    const host = new URL(String(url || '')).hostname.toLowerCase()
    return (SUGGESTION_HOSTS[provider] || []).some((root) => host === root || host.endsWith(`.${root}`))
  } catch { return false }
}

function normalizeVideoSuggestion(block) {
  const provider = VIDEO_SUGGESTION_PROVIDERS.has(block.provider) ? block.provider : ''
  const title = text(block.title || block.name || block.label, 120)
  if (!provider || !title) return null
  const url = String(block.url || '').trim()
  const urlOk = /^https:\/\//i.test(url) && url.length <= 500 && suggestionHostMatches(provider, url)
  const id = text(block.id ?? block.bvid ?? block.videoId, 120)
  // 百科/词条型必须有链接；播放器型至少有链接或视频 id 之一。
  if (provider === 'baike' || provider === 'wiki') {
    if (!urlOk) return null
  } else if (!urlOk && !id) {
    return null
  }
  const checkpoints = (Array.isArray(block.checkpoints) ? block.checkpoints : []).slice(0, UI_LIMITS.videoCheckpoints).map((point) => ({
    t: num(point?.t, 0, 86400, 0),
    ask: text(point?.ask, 200),
  })).filter((point) => point.ask)
  return withMeta({
    type: 'video_suggestion',
    provider,
    title,
    reason: text(block.reason || block.why, 300) || '你也可以看这个：换一种表达，可能一下就通了。',
    url: urlOk ? url : '',
    id,
    checkpoints,
  }, block)
}

/**
 * 现场生成的代码块。与受控 SVG 子集不同，这里允许模型写真正的 HTML/SVG/Mermaid，
 * 安全靠「沙箱不给同源 + 外部脚本白名单 + 明显越界模式拒绝」三层，而不是靠组件白名单。
 * 没写 caption/title 的代码块会被降级：用户看到的必须是一句能懂的话，不是一块黑框。
 */
function normalizeCode(block) {
  const kind = CODE_LIMITS.kinds.includes(text(block.kind, 20).toLowerCase()) ? text(block.kind, 20).toLowerCase() : ''
  const raw = typeof block.code === 'string' ? block.code : ''
  if (!kind || raw.trim().length < 24) return null
  if (raw.length > CODE_LIMITS.chars) return null
  for (const [pattern, label] of CODE_FORBIDDEN) if (pattern.test(raw)) return null
  const external = [...raw.matchAll(/<script[^>]+src\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1])
  for (const src of external) {
    let host = ''
    try { host = new URL(src).hostname } catch { return null }
    if (!CODE_LIMITS.cdn.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) return null
  }
  const caption = text(block.caption || block.title || block.description, 200)
  if (!caption) return null
  const loading = (Array.isArray(block.loadingMessages) ? block.loadingMessages : [])
    .map((item) => text(item, 60))
    .filter(Boolean)
    .slice(0, 4)
  return withMeta({
    type: 'code',
    kind,
    code: raw.slice(0, CODE_LIMITS.chars),
    caption,
    title: text(block.title, 120),
    height: num(block.height, 120, 1600, kind === 'mermaid' ? 360 : 480),
    loadingMessages: loading.length ? loading : ['正在生成这个交互…'],
  }, block)
}

function normalizeReviewNote(block) {
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, 12).map((item) => (
    item && typeof item === 'object'
      ? { k: text(item.k ?? item.key ?? item.q, 80), v: text(item.v ?? item.value ?? item.a, 300) }
      : { k: '', v: text(item, 300) }
  )).filter((item) => item.v)
  if (!items.length) return null
  return withMeta({ type: 'review_note', items }, block)
}

function normalizeMistakeSet(block) {
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, UI_LIMITS.mistakeRows).map((item) => (
    item && typeof item === 'object'
      ? {
          wrong: text(item.wrong ?? item.mistake ?? item.q, 200),
          right: text(item.right ?? item.correct ?? item.a, 200),
          why: text(item.why ?? item.reason ?? item.tip, 300),
        }
      : null
  )).filter((item) => item && item.wrong)
  if (!items.length) return null
  return withMeta({ type: 'mistake_set', items }, block)
}

function normalizeFlashcards(block) {
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, UI_LIMITS.flashCards).map((item) => (
    item && typeof item === 'object'
      ? { q: text(item.q ?? item.front, 300), a: text(item.a ?? item.back, 400) }
      : null
  )).filter((item) => item && item.q && item.a)
  if (!items.length) return null
  return withMeta({ type: 'flashcards', items }, block)
}

function normalizeOnePage(block) {
  const md = blockText(block.md, UI_LIMITS.prose)
  if (!md) return null
  return withMeta({ type: 'one_page', md }, block)
}

// ------------------------------------------------------------------
// v12：实验库入口 / 严格老师作业与日程
// ------------------------------------------------------------------

function normalizeLabLibrary(block, options = {}) {
  const ids = (Array.isArray(block.labs) ? block.labs : Array.isArray(block.items) ? block.items : [])
    .slice(0, UI_LIMITS.labLibrary)
    .map((item) => (typeof item === 'string' ? item : item?.id))
    .map((id) => text(id, 60))
    .filter(Boolean)
  // 生成路径：实验库只作为**容器**出现——它不罗列内置实验，也不替用户决定玩哪个，
  // 里面的内容由模型现写（sim 的参数/曲线，或 code 的整页应用）或学习者自己的材料填。
  // 旧文档仍然带 labs 列表，照旧渲染（兼容红线）。
  if (options.generatedFirst) {
    return withMeta({
      type: 'lab_library',
      labs: [],
      mode: 'generate',
      prompt: text(block.prompt, 300) || '这一节的实验要现生成：先预测，再动手调参数，最后把结果写回账本。',
    }, block)
  }
  return withMeta({
    type: 'lab_library',
    labs: ids,
    mode: 'catalog',
    prompt: text(block.prompt, 300) || '选一个实验，先预测、再动手、最后观察变化；每个实验都能直接试玩。',
  }, block)
}

function normalizePlanTasks(block) {
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, UI_LIMITS.planTasks).reduce((out, item) => {
    if (!item || typeof item !== 'object') return out
    const title = text(item.title ?? item.text ?? item.task, 240)
    if (!title) return out
    const kind = ['practice', 'homework', 'recitation', 'review', 'todo', 'assignment'].includes(item.kind)
      ? item.kind
      : 'todo'
    out.push({
      title,
      kind,
      due: /^\d{4}-\d{2}-\d{2}$/.test(String(item.due || '')) ? String(item.due) : '',
      start: /^\d{1,2}:\d{2}$/.test(String(item.start || '')) ? String(item.start) : '',
      minutes: Math.round(num(item.minutes, 5, 240, 25)),
      course: text(item.course, 80),
      note: text(item.note, 300),
    })
    return out
  }, [])
  if (!items.length) return null
  return withMeta({
    type: 'plan_tasks',
    strict: block.strict !== false,
    note: text(block.note, 500) || '这些任务必须完成；没交作业不进入下一课。',
    items,
  }, block)
}

// ------------------------------------------------------------------
// 文档归一化
// ------------------------------------------------------------------

function buildFallbackText(blocks, meta) {
  const explicit = blockText(meta?.fallbackText, 2000)
  if (explicit) return explicit
  const pieces = []
  for (const block of blocks) {
    if (!block) continue
    if (block.type === 'prose') { pieces.push(block.md); continue }
    if (block.type === 'steps') {
      pieces.push(...block.items.map((item) => [item.title, item.md].filter(Boolean).join('：')))
      continue
    }
    if (block.type === 'compare') {
      pieces.push(block.rows.map((row) => row.join(' | ')).join('\n'))
      continue
    }
    if (block.type === 'quiz') {
      pieces.push(...block.items.map((item) => item.question))
      continue
    }
    if (block.type === 'plan_tasks') {
      pieces.push(...block.items.map((item) => `${item.title}${item.due ? `（${item.due}）` : ''}`))
      continue
    }
    if (block.type === 'game' && block.game === 'rush') {
      pieces.push(...block.questions.map((item) => item.question))
      continue
    }
    if (block.type === 'diagram' && block.tree) {
      const walk = (node, depth = 0) => {
        pieces.push(`${'  '.repeat(Math.min(4, depth))}- ${node.title}`)
        for (const child of node.children || []) walk(child, depth + 1)
      }
      walk(block.tree)
      continue
    }
    const label = block.title || block.caption || block.label
    if (label) pieces.push(label)
  }
  const joined = blockText(pieces.filter(Boolean).join('\n\n'), 2000)
  return joined || '生成式界面暂不可用，请参考正文。'
}

/**
 * 归一化一份 UI 文档。返回 { doc, dropped, generatedGaps }；doc 为 null 表示整份不可用。
 *
 * options.generatedFirst = true 时按**生成路径**处理：
 *  - 命中内置游戏目录的 game 块一律丢弃，原因记 DROP_BUILTIN_GAME；
 *  - lab_library 收成空容器（内容由模型填）；
 *  - 文档里没有任何现生成的交互（code 块 / 模型自写的 sim）时，
 *    generatedGaps 里带上 GENERATED_INTERACTION_REASON，调用方据此产出"可重试的降级结果"。
 * 默认（不传）= 读取已落库的旧文档：内置游戏照旧渲染，一个像素都不改。
 */
export function normalizeUiDocument(input, options = {}) {
  const generatedFirst = options?.generatedFirst === true
  const raw = Array.isArray(input) ? input[0] : input
  if (!raw || typeof raw !== 'object' || raw.protocol !== UI_PROTOCOL) {
    return { doc: null, dropped: [], generatedGaps: [] }
  }
  const dropped = []
  const blocks = []
  const list = Array.isArray(raw.blocks) ? raw.blocks.slice(0, UI_LIMITS.maxBlocks * 2) : []
  for (const [index, block] of list.entries()) {
    if (blocks.length >= UI_LIMITS.maxBlocks) { dropped.push({ index, type: block?.type || 'unknown', reason: 'over_limit' }); continue }
    let normalized = null
    switch (block?.type) {
      case 'prose': normalized = normalizeProse(block); break
      case 'figure': normalized = normalizeFigure(block); break
      case 'svg': normalized = normalizeSvg(block); break
      case 'icon': normalized = normalizeIcon(block); break
      case 'diagram': normalized = normalizeDiagram(block); break
      case 'plot': normalized = normalizePlot(block); break
      case 'plot3d': normalized = normalizePlot3D(block); break
      case 'code': normalized = normalizeCode(block); break
      case 'image': normalized = normalizeImage(block); break
      case 'sim': normalized = normalizeSim(block); break
      case 'game': {
        if (generatedFirst && isBuiltinGameId(block?.game)) {
          dropped.push({ index, type: 'game', reason: DROP_BUILTIN_GAME, game: text(block?.game, 40) })
          break
        }
        normalized = normalizeGame(block)
        if (normalized && isBuiltinGameId(normalized.game)) normalized.legacy = true
        break
      }
      case 'quiz': normalized = normalizeQuiz(block); break
      case 'diagnostic': normalized = normalizeQuiz(block, 'diagnostic'); break
      case 'post_check': normalized = normalizeQuiz(block, 'post_check'); break
      case 'steps': normalized = normalizeSteps(block); break
      case 'compare': normalized = normalizeCompare(block); break
      case 'video': normalized = normalizeVideo(block); break
      case 'video_suggestion': normalized = normalizeVideoSuggestion(block); break
      case 'review_note': normalized = normalizeReviewNote(block); break
      case 'mistake_set': normalized = normalizeMistakeSet(block); break
      case 'flashcards': normalized = normalizeFlashcards(block); break
      case 'one_page': normalized = normalizeOnePage(block); break
      case 'lab_library': normalized = normalizeLabLibrary(block, options); break
      case 'plan_tasks': normalized = normalizePlanTasks(block); break
      default: {
        const kind = text(block?.type || 'unknown', 40)
        dropped.push({ index, type: kind, reason: 'unknown_type' })
        // 降级成文字时不能把材料本身丢掉：链接是用户要点开看的东西，必须留在正文里。
        const keptLinks = [
          typeof block?.url === 'string' && /^https?:\/\//i.test(block.url.trim()) ? block.url.trim().slice(0, 300) : '',
          ...(Array.isArray(block?.items) ? block.items : []).slice(0, 8).map((item) => (
            typeof item?.url === 'string' && /^https?:\/\//i.test(item.url.trim()) ? item.url.trim().slice(0, 300) : ''
          )),
        ].filter(Boolean)
        normalized = normalizeProse({
          type: 'prose',
          variant: 'summary',
          title: text(block?.title || `未支持的块：${kind}`, 120),
          md: blockText([
            text(block?.md || block?.caption || block?.text || '当前版本无法渲染这个块，已保留文字摘要。', 1200),
            keptLinks.length ? `可打开的链接：\n${keptLinks.map((link) => `- ${link}`).join('\n')}` : '',
          ].filter(Boolean).join('\n\n'), 2000),
        })
      }
    }
    if (normalized) blocks.push(normalized)
    else if (!dropped.some((item) => item.index === index)) dropped.push({ index, type: block?.type || 'unknown', reason: 'invalid' })
  }
  // 生成路径的"还缺什么"：交互必须由模型现写（code 块，或自带参数/任务的 sim）。
  // 只出现内置目录游戏 = 用模板冒充生成，这里如实标成缺口而不是假装交付了。
  const generatedGaps = []
  if (generatedFirst) {
    const hasGeneratedInteraction = blocks.some((block) => block.type === 'code'
      || (block.type === 'sim' && Array.isArray(block.controls) && block.controls.length > 0))
    const neededInteraction = dropped.some((item) => item.reason === DROP_BUILTIN_GAME)
    if (neededInteraction && !hasGeneratedInteraction) generatedGaps.push(GENERATED_INTERACTION_REASON)
  }
  if (!blocks.length) return { doc: null, dropped, generatedGaps }
  return {
    doc: {
      protocol: UI_PROTOCOL,
      goalIds: (Array.isArray(raw.goalIds) ? raw.goalIds : []).slice(0, 6).map((id) => text(id, 80)).filter(Boolean),
      blocks,
      meta: {
        bloom: ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'].includes(raw.meta?.bloom) ? raw.meta.bloom : '',
        fallbackText: buildFallbackText(blocks, raw.meta),
      },
    },
    dropped,
    generatedGaps,
  }
}

/** 渲染器用这个判断「这一格是历史内置目录，新内容请现生成」。 */
export function isLegacyInteractionBlock(block) {
  return Boolean(block) && block.type === 'game' && isBuiltinGameId(block.game)
}

const FENCE = /```(?:coisle-ui|coisle\.ui)\s*([\s\S]*?)```/gi

/** 从模型文本中剥离 UI 围栏；坏块丢弃，正文保留。 */
export function parseUiDocument(value, options = {}) {
  const source = String(value ?? '')
  const docs = []
  const dropped = []
  const generatedGaps = []
  let match
  let count = 0
  while ((match = FENCE.exec(source)) && count < 2) {
    count += 1
    try {
      const parsed = JSON.parse(match[1].trim())
      const result = normalizeUiDocument(parsed, options)
      if (result.doc) docs.push(result.doc)
      dropped.push(...result.dropped)
      generatedGaps.push(...(result.generatedGaps || []))
    } catch {
      dropped.push({ index: count, type: 'unparseable', reason: 'bad_json' })
    }
  }
  FENCE.lastIndex = 0
  return {
    text: source.replace(FENCE, '').replace(/\n{3,}/g, '\n\n').trim(),
    docs,
    dropped,
    generatedGaps: [...new Set(generatedGaps)],
  }
}

/** 服务端二次校验：只检查结构与安全，不依赖前端 registry。 */
export function validateBlocksForServer(blocks, options = {}) {
  const { doc, dropped, generatedGaps } = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks }, options)
  return { ok: Boolean(doc), doc, dropped, generatedGaps }
}