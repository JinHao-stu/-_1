// ============================================================
// COISLE Labs · 内置实验注册表
// 纯数据模块：不引用任何 React / DOM，可被 ChatView、AI 提示词与服务端复用。
// 协议：coisle.lab/v1
// ============================================================

export const LAB_PROTOCOL = 'coisle.lab/v1'

// 沙箱 iframe 的消息白名单（与 InteractiveLab.jsx 中的桥实现保持一致）
export const LAB_BRIDGE_PROTOCOL = {
  channel: LAB_PROTOCOL,
  sandbox: 'allow-scripts',
  iframeToParent: ['ready', 'height', 'event'],
  parentToIframe: ['init', 'ping', 'reset'],
  emit: 'window.__coisleLab.emit(name, payload)',
  note: 'No same-origin, no DOM access, no network. Height is clamped by the parent.',
}

export const LAB_KINDS = ['simulation', 'chart', 'html']

export const LAB_KIND_LABELS = {
  simulation: '交互模拟',
  chart: '可调图表',
  html: '沙箱页面',
}

export const LAB_DERIVE_LABELS = {
  clt: '中心极限定理',
  regression: '线性回归',
  bayes: '贝叶斯更新',
  projectile: '抛体运动',
  model: '声明式模型',
  custom: '自定义实验',
}

// derive 别名 → 规范名。模型可以写 normal / central-limit / linear-regression 等。
export const DERIVE_ALIASES = {
  clt: 'clt',
  normal: 'clt',
  'central-limit': 'clt',
  central_limit: 'clt',
  sampling: 'clt',
  regression: 'regression',
  'linear-regression': 'regression',
  linear_regression: 'regression',
  ols: 'regression',
  bayes: 'bayes',
  bayesian: 'bayes',
  posterior: 'bayes',
  projectile: 'projectile',
  motion: 'projectile',
  kinematics: 'projectile',
  // 声明式"参数 → 模型 → 曲线"：这是 S10 之后模型自己写实验的正路，
  // 以前表里没有它，任何自建模型都会被渲染成 UNSUPPORTED 文本框。
  model: 'model',
  declarative: 'model',
  'model-sim': 'model',
  model_sim: 'model',
  formulas: 'model',
  expression: 'model',
  expressions: 'model',
  // 历史写法：旧课程里写过的自建 labId 也归到声明式模型，不再掉进不支持
  'custom-learning-curve': 'model',
  'custom-model': 'model',
  'self-built': 'model',
}

// ------------------------------------------------------------
// 内置实验 1 · 中心极限定理
// ------------------------------------------------------------
const CLT_LAB = {
  protocol: LAB_PROTOCOL,
  id: 'clt',
  title: '中心极限定理：让偏态长成钟形',
  subtitle: '从右偏的指数分布中反复抽取样本，亲眼看样本均值的分布如何随 n 收敛到正态。',
  kind: 'simulation',
  derive: 'clt',
  controls: [
    { id: 'n', label: '样本量 n', min: 1, max: 200, step: 1, value: 5 },
    { id: 'batch', label: '每轮抽样组数', min: 100, max: 1200, step: 100, value: 800, unit: '组' },
  ],
  questions: [
    {
      id: 'clt-q1',
      prompt: '把样本量 n 从 5 调到 50，样本均值的直方图会发生什么变化？',
      hint: '先在心里选一个答案，再拖动 n，最后揭晓。',
      options: [
        { text: '更宽、更偏，长尾更明显', correct: false, feedback: '样本量越大，均值的随机波动反而越小，直方图不会变宽。' },
        { text: '更窄、更接近钟形，中心仍在 μ = 1 附近', correct: true, feedback: '正是这样：标准误变成 σ/√n，形状趋近正态。' },
        { text: '形状完全不变，只是柱子的高度变了', correct: false, feedback: 'n 改变的是“样本均值”的抽样分布，不只是高度。' },
      ],
      reveal: '中心极限定理：样本均值的标准差是 σ/√n。n 从 5 增加到 50 时，标准误缩小到约原来的 1/√10，直方图明显变窄，并贴合正态曲线。',
    },
    {
      id: 'clt-q2',
      prompt: '原分布 σ = 1。当 n = 100 时，样本均值的标准差（标准误）大约是多少？',
      hint: '不用精确计算，估计数量级即可。',
      options: [
        { text: '约 1', correct: false, feedback: '那是单个观测的标准差；取均值会把波动平均掉。' },
        { text: '约 0.1', correct: true, feedback: 'σ/√n = 1/10 = 0.1。' },
        { text: '约 0.01', correct: false, feedback: '这是 n = 10000 时的量级。' },
        { text: '约 2', correct: false, feedback: '取均值不会让波动变大。' },
      ],
      reveal: '标准误 = σ/√n = 1/√100 = 0.1。样本量翻四倍，标准误才减半——这就是“精度与成本”的平方根关系。',
    },
  ],
  explanation:
    '中心极限定理并不要求原始数据是正态的。只要样本相互独立、方差有限，样本均值的分布在 n 增大时会趋近正态，中心是总体均值 μ，尺度是标准误 σ/√n。\n\n注意差别的层级：原始数据仍然是右偏的指数分布；变正态的是“每次取 n 个再求平均”得到的统计量分布。\n\n练习：把 n 调到 1，直方图会退回原始偏态；逐步增大 n，观察偏度读数向 0 靠近的那一刻。',
}

// ------------------------------------------------------------
// 内置实验 2 · 线性回归
// ------------------------------------------------------------
const REGRESSION_LAB = {
  protocol: LAB_PROTOCOL,
  id: 'regression',
  title: '最小二乘回归：拟合一条会说话的线',
  subtitle: '拖动数据点，或调节真实斜率、噪声与曲率；观察拟合线、残差、R² 和假设检查如何响应。',
  kind: 'simulation',
  derive: 'regression',
  controls: [
    { id: 'slope', label: '真实斜率', min: -2, max: 2, step: 0.1, value: 0.8 },
    { id: 'intercept', label: '真实截距', min: -2, max: 4, step: 0.1, value: 1 },
    { id: 'noise', label: '噪声 σ', min: 0, max: 2, step: 0.05, value: 0.6 },
    { id: 'curve', label: '曲率（制造非线性）', min: 0, max: 1, step: 0.05, value: 0 },
  ],
  questions: [
    {
      id: 'reg-q1',
      prompt: '把一个点拖到远离其他点的位置（离群点）。R² 和拟合斜率通常会怎样？',
      hint: '先拖动一个点，再揭晓。',
      options: [
        { text: 'R² 下降，斜率可能被明显拉偏', correct: true, feedback: '离群点有高杠杆，会同时拉低拟合优度并影响系数。' },
        { text: 'R² 上升，因为数据更“分散”了', correct: false, feedback: '分散不等于可解释；离群点通常让残差平方和变大。' },
        { text: '完全不受影响', correct: false, feedback: '最小二乘对离群点很敏感，这正是需要检查影响点的原因。' },
      ],
      reveal: '最小二乘最小化残差平方和，误差被平方放大，因此远离趋势的点影响很大。看「假设检查」里的离群点提示，以及斜率标准误是否变大。',
    },
    {
      id: 'reg-q2',
      prompt: '把「曲率」调大后，线性拟合的 R² 可能仍然不低。为什么仍不能直接相信这条直线？',
      hint: '观察残差线是否呈现系统性弯曲。',
      options: [
        { text: 'R² 只衡量线性解释比例，残差有结构就可能漏掉了非线性项', correct: true, feedback: '正确：R² 高不等于模型设定正确，要看残差图。' },
        { text: '因为 R² 永远不可信', correct: false, feedback: 'R² 是有用的描述量，只是不能替代假设检查。' },
        { text: '因为曲率越大 R² 一定越高', correct: false, feedback: '并不一定；关键是残差是否呈系统性模式。' },
      ],
      reveal: 'R² 比较的是“用均值预测”与“用直线预测”的误差，它不会自动告诉你直线是不是对的形状。残差图呈 U 形或弧形，就是线性假设可疑的信号。',
    },
  ],
  explanation:
    '最小二乘用一条直线 ŷ = a + bx 最小化残差平方和 Σ(y − ŷ)²。斜率 b 表示 x 每增加 1 个单位，y 的平均变化估计。\n\nR² 是模型解释的方差比例，接近 1 说明直线拟合得好；但它对非线性、异方差和离群点都不敏感。所以要看残差：是否随机散布在 0 附近？是否有个别点远离？是否随 x 变宽？\n\n本实验的「假设检查」会提示三类常见问题：离群/强影响点、残差弯曲（线性假设可疑）、异方差（残差方差随 x 变化）。警告不是判决书，而是让你停一下、再判断。',
}

// ------------------------------------------------------------
// 内置实验 3 · 贝叶斯更新
// ------------------------------------------------------------
const BAYES_LAB = {
  protocol: LAB_PROTOCOL,
  id: 'bayes',
  title: '贝叶斯更新：阳性结果有多可信？',
  subtitle: '先验、灵敏度与假阳性率共同决定后验。拖动滑块，看基础率怎样改变一个“99% 准确”的检测。',
  kind: 'chart',
  derive: 'bayes',
  controls: [
    { id: 'prior', label: '基础率 / 先验', min: 0.1, max: 90, step: 0.1, value: 1, unit: '%', scale: 'log' },
    { id: 'sensitivity', label: '灵敏度 P(+|病)', min: 50, max: 100, step: 1, value: 99, unit: '%' },
    { id: 'falsePositive', label: '假阳性率 P(+|健康)', min: 0.5, max: 50, step: 0.5, value: 5, unit: '%' },
  ],
  questions: [
    {
      id: 'bayes-q1',
      prompt: '某病基础率 1%，检测灵敏度 99%，假阳性率 5%。一个人检测阳性，他真正患病的概率最接近？',
      hint: '用默认参数想 10 秒，再点「揭晓结果」，看右侧曲线和人数条。',
      options: [
        { text: '约 95%', correct: false, feedback: '这是把 P(+|病) 误当成了 P(病|+)。方向反了。' },
        { text: '约 50%', correct: false, feedback: '仍然高估了。健康人远多于病人，假阳性会被放大。' },
        { text: '约 17%', correct: true, feedback: '正确：0.99×0.01 / (0.99×0.01 + 0.05×0.99) ≈ 16.7%。' },
        { text: '约 1%', correct: false, feedback: '阳性证据其实把概率从 1% 抬高了不少，只是没有到 95%。' },
      ],
      reveal: '每 10,000 人：病人 100 人，其中约 99 人阳性；健康人 9,900 人，其中约 495 人假阳性。阳性者共约 594 人，真正患病约 99 人 → 99/594 ≈ 16.7%。',
    },
    {
      id: 'bayes-q2',
      prompt: '保持基础率与灵敏度不变，把假阳性率从 5% 降到 1%，后验概率会？',
      hint: '先移动滑块再揭晓。',
      options: [
        { text: '明显上升', correct: true, feedback: '假阳性少了，阳性结果更有区分度，似然比 LR+ 从约 20 升到约 99。' },
        { text: '基本不变', correct: false, feedback: '后验对假阳性率很敏感，尤其在低基础率下。' },
        { text: '下降', correct: false, feedback: '更低的假阳性率意味着更少的误报，后验应上升。' },
      ],
      reveal: '低基础率场景里，假阳性人数常与真阳性人数同量级。降低假阳性率相当于提高证据的似然比，后验会显著上升。',
    },
  ],
  explanation:
    '贝叶斯公式：P(病|+) = P(+|病)P(病) / [P(+|病)P(病) + P(+|健康)P(健康)]。\n\n直觉上，后验同时受“证据有多强”（似然比 LR+ = 灵敏度 / 假阳性率）和“事先有多可能”（先验/基础率）影响。基础率极低时，即使检测很准，阳性也可能大部分来自健康人的假阳性——这就是基础率谬误。\n\n右侧曲线显示：固定检测参数，后验概率如何随先验变化。竖线是你当前的位置。',
}

// ------------------------------------------------------------
// 内置实验 4 · 抛体运动
// ------------------------------------------------------------
const PROJECTILE_LAB = {
  protocol: LAB_PROTOCOL,
  id: 'projectile',
  title: '抛体运动：角度、射程与最高点',
  subtitle: '调节初速度、发射角与重力，观察无空气阻力下的轨迹、射程与飞行时间。',
  kind: 'simulation',
  derive: 'projectile',
  controls: [
    { id: 'speed', label: '初速度 v₀', min: 10, max: 60, step: 1, value: 25, unit: 'm/s' },
    { id: 'angle', label: '发射角 θ', min: 5, max: 85, step: 1, value: 45, unit: '°' },
    { id: 'gravity', label: '重力 g', min: 1.6, max: 20, step: 0.1, value: 9.81, unit: 'm/s²' },
  ],
  questions: [
    {
      id: 'proj-q1',
      prompt: '固定初速度、忽略空气阻力，把发射角从 30° 改成 60°，射程会？',
      hint: '先猜，再拖动角度看读数。',
      options: [
        { text: '60° 明显更远', correct: false, feedback: '互补角的射程相同；60° 只是飞得更高。' },
        { text: '30° 明显更远', correct: false, feedback: '30° 与 60° 的射程其实一样（水平射程 ∝ sin 2θ）。' },
        { text: '两者射程相同', correct: true, feedback: 'sin 60° = sin 120°，所以射程相同；45° 才是最大射程。' },
      ],
      reveal: '射程 R = v₀² sin(2θ)/g。θ 与 90°−θ 给出相同的 sin(2θ)，因此 30° 和 60° 射程相同；最高点在 60° 时更高。',
    },
    {
      id: 'proj-q2',
      prompt: '同样的初速度与角度，在月球（g ≈ 1.6 m/s²）上发射，射程约为地球的多少倍？',
      hint: '射程与 g 成反比。',
      options: [
        { text: '约 1.6 倍', correct: false, feedback: '这是把 g 的数值当成了倍数。' },
        { text: '约 3.7 倍', correct: false, feedback: '3.7 是火星重力与地球的比值，不是月球。' },
        { text: '约 6 倍', correct: true, feedback: '9.81 / 1.62 ≈ 6.06，射程约 6 倍。' },
        { text: '约 0.16 倍', correct: false, feedback: '方向反了：重力更小，飞得更远。' },
      ],
      reveal: 'R ∝ 1/g。月球重力约为地球的 1/6，所以射程约为 6 倍。点击「月球」快捷按钮可直接切换参数。',
    },
  ],
  explanation:
    '在忽略空气阻力、地面平坦且 g 恒定的理想模型中：x(t) = v₀cosθ·t，y(t) = v₀sinθ·t − ½gt²。\n\n射程 R = v₀²sin(2θ)/g；最大高度 H = (v₀sinθ)²/(2g)；飞行时间 T = 2v₀sinθ/g。固定 v₀ 时，45° 给出最大射程，互补角射程相同。\n\n现实中的空气阻力会缩短射程，并使最优角度低于 45°——这是模型边界，不是公式失效。',
}

export const BUILTIN_LABS = {
  clt: CLT_LAB,
  regression: REGRESSION_LAB,
  bayes: BAYES_LAB,
  projectile: PROJECTILE_LAB,
}

export const BUILTIN_LAB_IDS = Object.keys(BUILTIN_LABS)

export function getBuiltinLab(id) {
  const key = String(id || '').trim()
  return Object.prototype.hasOwnProperty.call(BUILTIN_LABS, key) ? BUILTIN_LABS[key] : null
}

export function listBuiltinLabs() {
  return BUILTIN_LAB_IDS.map((id) => BUILTIN_LABS[id])
}

// 按主题挑实验。
// 之前 ChatView.openLab 直接 getBuiltinLab('clt')，所以不管问什么学科，
// 弹出来的永远是中心极限定理——这是用户最直接的"写死"体验。
// 这里用关键词打分，命中越多越优先；一个都不命中才回落到默认实验。
const LAB_MATCH_KEYWORDS = {
  clt: ['中心极限', '样本均值', '抽样', '正态', '钟形', 'clt', 'central limit', 'sampling', 'normal distribution', '标准误'],
  regression: ['回归', '最小二乘', '拟合', '散点', '相关性', 'ols', 'regression', 'linear fit', 'slope', '斜率'],
  bayes: ['贝叶斯', '后验', '先验', '条件概率', '概率更新', 'bayes', 'posterior', 'prior', 'likelihood'],
  projectile: ['抛体', '斜抛', '平抛', '抛物线', '运动学', '初速度', '加速度', 'projectile', 'kinematics', 'trajectory'],
}

export function scoreBuiltinLabs(text) {
  const haystack = String(text || '').toLowerCase()
  return BUILTIN_LAB_IDS
    .map((id) => {
      const hits = (LAB_MATCH_KEYWORDS[id] || []).filter((kw) => haystack.includes(kw.toLowerCase()))
      // 长关键词更有区分度（"中心极限"比"正态"更具体）
      const score = hits.reduce((sum, kw) => sum + (kw.length >= 4 ? 3 : 2), 0)
      return { id, score, hits }
    })
    .sort((a, b) => b.score - a.score)
}

export function pickBuiltinLab(text, fallbackId = 'clt') {
  const ranked = scoreBuiltinLabs(text)
  const best = ranked[0]
  if (best && best.score > 0) return BUILTIN_LABS[best.id]
  if (fallbackId == null) return null
  return BUILTIN_LABS[fallbackId] || BUILTIN_LABS[BUILTIN_LAB_IDS[0]]
}

export function isBuiltinLabId(value) {
  return Boolean(getBuiltinLab(value))
}

/**
 * v12：按问题/概念选实验（与 functions/lesson.mjs 的 pickLessonExperiment 对齐）。
 * 任何入口（快捷按钮、工具调用、课程块）都应先过这里，而不是固定 clt。
 */
export function pickLabForText(text, fallback = 'clt') {
  const value = String(text || '')
  if (/经济|供需|供给|需求|价格|定价|利润|成本|预算|税收|市长|开店/.test(value)) return fallback
  if (/中心极限|中央极限|\bclt\b|样本均值|抽样/i.test(value)) return 'clt'
  if (/线性回归|回归分析|regression|\bols\b|拟合|残差/i.test(value)) return 'regression'
  if (/贝叶斯|bayes|后验|先验|阳性|基础率/i.test(value)) return 'bayes'
  if (/抛体|平抛|斜抛|projectile|运动学|轨迹|角度/i.test(value)) return 'projectile'
  return fallback
}

const DERIVE_QUESTIONS = {
  clt: CLT_LAB.questions,
  regression: REGRESSION_LAB.questions,
  bayes: BAYES_LAB.questions,
  projectile: PROJECTILE_LAB.questions,
}

// 自定义 spec 没带题目时，沿用内置实验的预测题，保证“先预测再揭晓”。
export function defaultQuestionsFor(derive) {
  return DERIVE_QUESTIONS[derive] || []
}

// 每个内置 derive 可被 spec.controls 覆盖的滑块 id（ChatView / 模型提示词共用）
export const BUILTIN_CONTROL_IDS = {
  clt: ['n', 'batch'],
  regression: ['slope', 'intercept', 'noise', 'curve'],
  bayes: ['prior', 'sensitivity', 'falsePositive'],
  projectile: ['speed', 'angle', 'gravity'],
}

// ------------------------------------------------------------
// 给模型的协议提示：可粘贴进 ai.js 的 system prompt
// ------------------------------------------------------------
export const LAB_MODEL_PROTOCOL = `## 可选：交互实验
当用户正在学习一个适合“动手调参数”的概念时，可以在回复最末尾追加一个代码块，语言标记为 coisle-lab，内容是严格 JSON：
\`\`\`coisle-lab
{"protocol":"coisle.lab/v1","id":"regression-demo","title":"实验标题","subtitle":"一句话说明","kind":"simulation","derive":"regression","controls":[{"id":"noise","label":"噪声 σ","min":0,"max":2,"step":0.05,"value":0.6}],"questions":[{"prompt":"先预测……","options":[{"text":"A","correct":false,"feedback":"为什么错"},{"text":"B","correct":true,"feedback":"为什么对"}],"reveal":"揭晓后的解释"}],"explanation":"原理说明"}
\`\`\`
规则：
- 优先使用内置 derive：clt / regression / bayes / projectile。id 可直接用内置 id（clt、regression、bayes、projectile）。
- controls 只能覆盖该 derive 已有的滑块：clt=[n,batch]；regression=[slope,intercept,noise,curve]；bayes=[prior,sensitivity,falsePositive]；projectile=[speed,angle,gravity]。其他 id 会被忽略。
- questions 1–2 道，每道 2–4 个选项，恰有一个 correct；必须给 reveal。
- 一次最多 1 个实验；不要重复正文。
- kind="html" 仅在需要自定义视觉时使用。HTML 在 sandbox iframe 中运行（allow-scripts、无 same-origin），不能读取父页面或发网络请求；高度用 window.__coisleLab.emit 或自动上报。
- 实验用于探索，不用于打分或羞辱。`

export default BUILTIN_LABS