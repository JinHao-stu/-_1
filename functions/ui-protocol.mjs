/**
 * COISLE v6 · 生成式界面协议 coisle.ui/v1
 * ------------------------------------------------------------
 * 模型输出 JSON 块，前端按白名单渲染。安全规则：
 *  - 只允许 8 种块；未知块丢弃并记录；
 *  - 不接收任意 HTML/JS；figure 只允许固定 SVG 形状；
 *  - quiz 的正确项在解析时剥离，交给服务端保管；
 *  - 视频只允许白名单域名，点击后才加载。
 * 解析失败不阻断正文：协议块被剥离，剩余 Markdown 照常显示。
 */

export const UI_PROTOCOL = 'coisle.ui/v1'
export const UI_BLOCK_TYPES = Object.freeze(['prose', 'figure', 'sim', 'game', 'quiz', 'steps', 'compare', 'video'])

export const UI_MODEL_PROTOCOL = [
  '## 可选：生成式界面 coisle.ui/v1',
  '当“讲一段文字”不足以表达时（需要动手、对比、分步、看视频），在回复最末尾追加一个代码块，语言标记为 coisle-ui，内容严格 JSON：',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","blocks":[',
  '  {"type":"prose","variant":"intuition","md":"一句直觉"},',
  '  {"type":"sim","engine":"bayes","controls":[{"id":"prior","min":0.001,"max":0.5,"step":0.001,"value":0.01}],"predict":{"prompt":"先猜：先验变大后后验会怎样？","options":["上升","下降"]}},',
  '  {"type":"quiz","items":[{"question":"题干","options":[{"text":"A","feedback":"为什么错"},{"text":"B","correct":true,"feedback":"为什么对"}],"kTag":"K3","timeLimitSec":120}]}',
  ']}',
  '```',
  '规则：最多 6 个块；只允许 prose/figure/sim/game/quiz/steps/compare/video；不要输出 HTML 或脚本；',
  'sim 的 engine 只能是 clt/regression/bayes/projectile；quiz 必须给每个选项写 feedback，正确项用 correct:true 标记（渲染前会被剥离，服务端判分）；',
  'video 只给 youtube 或 bilibili 的 id；图省事时不要用它，正文能讲清就不要堆块。',
].join('\n')
export const UI_LIMITS = Object.freeze({
  maxBlocks: 6,
  prose: 4000,
  steps: 6,
  compareRows: 8,
  compareCols: 4,
  figureShapes: 40,
  text: 400,
  quizItems: 6,
  videoCheckpoints: 10,
})

const VIDEO_HOSTS = ['youtube.com', 'www.youtube.com', 'youtu.be', 'bilibili.com', 'www.bilibili.com', 'b23.tv']
const FIGURE_SHAPES = new Set(['rect', 'circle', 'line', 'path', 'polyline', 'text'])

const text = (value, max = UI_LIMITS.text) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const num = (value, min, max, fallback = 0) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function normalizeProse(block) {
  const variant = ['intuition', 'formal', 'example', 'counterexample', 'summary'].includes(block.variant) ? block.variant : 'intuition'
  const md = text(block.md, UI_LIMITS.prose)
  return md ? { type: 'prose', variant, md } : null
}

function normalizeFigure(block) {
  const shapes = (Array.isArray(block.shapes) ? block.shapes : []).slice(0, UI_LIMITS.figureShapes).reduce((out, shape) => {
    if (!shape || !FIGURE_SHAPES.has(shape.type)) return out
    const item = { type: shape.type }
    for (const key of ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'width', 'height', 'rx']) {
      if (shape[key] !== undefined) item[key] = num(shape[key], -10000, 10000)
    }
    if (shape.type === 'path' && typeof shape.d === 'string') item.d = text(shape.d, 2000)
    if (shape.type === 'polyline' && typeof shape.points === 'string') item.points = text(shape.points, 2000)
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
  return { type: 'figure', kind, width: num(block.width, 100, 1200, 560), height: num(block.height, 80, 800, 320), shapes }
}

function normalizeSim(block) {
  const engines = ['clt', 'regression', 'bayes', 'projectile']
  const engine = engines.includes(block.engine) ? block.engine : null
  if (!engine) return null
  const controls = (Array.isArray(block.controls) ? block.controls : []).slice(0, 10).reduce((out, control) => {
    const id = text(control?.id, 40)
    if (!id) return out
    out.push({
      id,
      label: text(control.label, 60),
      min: num(control.min, -1e6, 1e6, 0),
      max: num(control.max, -1e6, 1e6, 1),
      step: num(control.step, 1e-6, 1e6, 0.1),
      value: num(control.value, -1e6, 1e6, 0),
    })
    return out
  }, [])
  const predict = block.predict && typeof block.predict === 'object'
    ? { prompt: text(block.predict.prompt, 200), options: (block.predict.options || []).slice(0, 4).map((option) => text(option, 100)).filter(Boolean) }
    : null
  return { type: 'sim', engine, controls, predict, task: text(block.task, 200) }
}

function normalizeGame(block) {
  const games = ['ordering', 'matching', 'sorting']
  if (!games.includes(block.game)) return null
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, 10).reduce((out, item) => {
    if (typeof item === 'string') {
      const label = text(item, 120)
      if (label) out.push({ a: label, b: '' })
    } else if (item && typeof item === 'object') {
      const a = text(item.a || item.left || item.text, 120)
      const b = text(item.b || item.right || '', 120)
      if (a) out.push({ a, b })
    }
    return out
  }, [])
  if (!items.length) return null
  return { type: 'game', game: block.game, rounds: Math.max(1, Math.min(10, Number(block.rounds) || 3)), prompt: text(block.prompt, 300), items }
}

function normalizeQuiz(block, answers) {
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, UI_LIMITS.quizItems).reduce((out, item, index) => {
    const question = text(item?.question, 500)
    const options = (Array.isArray(item?.options) ? item.options : []).slice(0, 4).reduce((opts, option, optionIndex) => {
      const label = text(option?.text, 300)
      if (!label) return opts
      opts.push({ text: label, feedback: text(option.feedback, 300) })
      if (option.correct === true && answers[index] === undefined) answers[index] = optionIndex
      return opts
    }, [])
    if (!question || options.length < 2) return out
    out.push({
      question,
      options,
      kTag: text(item.kTag, 8),
      timeLimitSec: Math.max(0, Math.min(1800, Number(item.timeLimitSec) || 0)),
    })
    return out
  }, [])
  if (!items.length) return null
  return { type: 'quiz', items, answers: items.map((_, index) => answers[index] ?? null) }
}

function normalizeSteps(block) {
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, UI_LIMITS.steps).map((item) => ({
    title: text(item?.title, 120),
    md: text(item?.md, 1200),
  })).filter((item) => item.title || item.md)
  return items.length ? { type: 'steps', items } : null
}

function normalizeCompare(block) {
  const columns = (Array.isArray(block.columns) ? block.columns : []).slice(0, UI_LIMITS.compareCols).map((column) => text(column, 80)).filter(Boolean)
  const rows = (Array.isArray(block.rows) ? block.rows : []).slice(0, UI_LIMITS.compareRows).map((row) => (
    (Array.isArray(row) ? row : []).slice(0, columns.length || UI_LIMITS.compareCols).map((cell) => text(cell, 300))
  )).filter((row) => row.length)
  return columns.length && rows.length ? { type: 'compare', columns, rows } : null
}

function normalizeVideo(block) {
  const provider = block.provider === 'bilibili' ? 'bilibili' : block.provider === 'youtube' ? 'youtube' : null
  if (!provider) return null
  const id = text(block.id, 120)
  const urlHost = (() => {
    try { return new URL(String(block.url || '')).hostname.toLowerCase() } catch { return '' }
  })()
  if (!id || (block.url && !VIDEO_HOSTS.includes(urlHost))) return null
  const checkpoints = (Array.isArray(block.checkpoints) ? block.checkpoints : []).slice(0, UI_LIMITS.videoCheckpoints).map((point) => ({
    t: num(point?.t, 0, 86400, 0),
    ask: text(point?.ask, 200),
  })).filter((point) => point.ask)
  return { type: 'video', provider, id, url: block.url ? text(block.url, 500) : '', checkpoints }
}

/**
 * 归一化一份 UI 文档。返回 { doc, dropped }；doc 为 null 表示整份不可用。
 */
export function normalizeUiDocument(input) {
  const raw = Array.isArray(input) ? input[0] : input
  if (!raw || typeof raw !== 'object' || raw.protocol !== UI_PROTOCOL) return { doc: null, dropped: [] }
  const dropped = []
  const answers = {}
  const blocks = []
  const list = Array.isArray(raw.blocks) ? raw.blocks.slice(0, UI_LIMITS.maxBlocks * 2) : []
  for (const [index, block] of list.entries()) {
    if (blocks.length >= UI_LIMITS.maxBlocks) { dropped.push({ index, type: block?.type || 'unknown', reason: 'over_limit' }); continue }
    let normalized = null
    switch (block?.type) {
      case 'prose': normalized = normalizeProse(block); break
      case 'figure': normalized = normalizeFigure(block); break
      case 'sim': normalized = normalizeSim(block); break
      case 'game': normalized = normalizeGame(block); break
      case 'quiz': normalized = normalizeQuiz(block, answers); break
      case 'steps': normalized = normalizeSteps(block); break
      case 'compare': normalized = normalizeCompare(block); break
      case 'video': normalized = normalizeVideo(block); break
      default: dropped.push({ index, type: block?.type || 'unknown', reason: 'unknown_type' })
    }
    if (normalized) blocks.push(normalized)
    else if (!dropped.some((item) => item.index === index)) dropped.push({ index, type: block?.type || 'unknown', reason: 'invalid' })
  }
  if (!blocks.length) return { doc: null, dropped }
  return {
    doc: {
      protocol: UI_PROTOCOL,
      goalIds: (Array.isArray(raw.goalIds) ? raw.goalIds : []).slice(0, 6).map((id) => text(id, 80)).filter(Boolean),
      blocks,
      meta: {
        bloom: ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'].includes(raw.meta?.bloom) ? raw.meta.bloom : '',
        fallbackText: text(raw.meta?.fallbackText, 2000),
      },
    },
    dropped,
  }
}

const FENCE = /```(?:coisle-ui|coisle\.ui)\s*([\s\S]*?)```/gi

/** 从模型文本中剥离 UI 围栏；坏块丢弃，正文保留。 */
export function parseUiDocument(value) {
  const source = String(value ?? '')
  const docs = []
  const dropped = []
  let match
  let count = 0
  while ((match = FENCE.exec(source)) && count < 2) {
    count += 1
    try {
      const parsed = JSON.parse(match[1].trim())
      const result = normalizeUiDocument(parsed)
      if (result.doc) docs.push(result.doc)
      dropped.push(...result.dropped)
    } catch {
      dropped.push({ index: count, type: 'unparseable', reason: 'bad_json' })
    }
  }
  FENCE.lastIndex = 0
  return {
    text: source.replace(FENCE, '').replace(/\n{3,}/g, '\n\n').trim(),
    docs,
    dropped,
  }
}

/** 服务端二次校验：只检查结构与安全，不依赖前端 registry。 */
export function validateBlocksForServer(blocks) {
  const { doc, dropped } = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks })
  return { ok: Boolean(doc), doc, dropped }
}