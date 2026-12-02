// ============================================================
// 区块注册表 · 把「组装得好看」变成协议层约束，而不是提示词祈使
// ------------------------------------------------------------
// 以前模型输出什么块、块要多长、要不要图注，散在三个地方：ui-protocol 的校验、
// 提示词里的清单、前端渲染器。三处一旦漂移，模型就会写出「校验通过但很难看」或
// 「好看但被丢弃」的块。这里把三者收成一份元数据：
//   校验规则、排版跨度、成本、图注/来源是否必需、对应的设计规范模块。
// 提示词由这份注册表生成，所以永远不会和校验器不一致。
// 不引第三方 schema 库：依赖越少，云端与本地越容易保持同构。
// ============================================================

import { UI_BLOCK_TYPES, normalizeUiDocument, DROP_BUILTIN_GAME, GENERATED_INTERACTION_REASON } from './ui-protocol.mjs'

const text = (value, max = 300) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const int = (value, fallback, min, max) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

/**
 * 每个块类型的排版与内容契约。
 * - span：12 栏栅格里的默认宽度（交互与代码必须满栏，文字可以窄）
 * - captionRequired：没有一句话说明就不该出现的块
 * - evidenceRequired：会承载事实的块必须挂来源，防止「好看的假图」
 * - cost：渲染与生成成本，供预算档与调色板排序使用
 */
export const BLOCK_SPECS = Object.freeze({
  prose: { span: 8, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  steps: { span: 8, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  compare: { span: 12, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  figure: { span: 8, captionRequired: true, evidenceRequired: true, cost: 2, modules: ['chart', 'style'] },
  svg: { span: 8, captionRequired: true, evidenceRequired: false, cost: 2, modules: ['diagram', 'style'] },
  icon: { span: 3, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['style'] },
  diagram: { span: 12, captionRequired: true, evidenceRequired: false, cost: 3, modules: ['diagram'] },
  plot: { span: 8, captionRequired: true, evidenceRequired: true, cost: 3, modules: ['chart', 'style'] },
  plot3d: { span: 12, captionRequired: true, evidenceRequired: true, cost: 4, modules: ['chart', 'style'] },
  image: { span: 8, captionRequired: true, evidenceRequired: false, cost: 1, modules: ['style'] },
  sim: { span: 12, captionRequired: true, evidenceRequired: false, cost: 4, modules: ['sim'] },
  game: { span: 12, captionRequired: true, evidenceRequired: false, cost: 4, modules: ['game'] },
  code: { span: 12, captionRequired: true, evidenceRequired: false, cost: 5, modules: ['code', 'style'] },
  quiz: { span: 12, captionRequired: false, evidenceRequired: false, cost: 2, modules: ['layout'] },
  diagnostic: { span: 12, captionRequired: false, evidenceRequired: false, cost: 2, modules: ['layout'] },
  post_check: { span: 12, captionRequired: false, evidenceRequired: false, cost: 2, modules: ['layout'] },
  video: { span: 8, captionRequired: false, evidenceRequired: false, cost: 2, modules: ['layout'] },
  video_suggestion: { span: 8, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  review_note: { span: 6, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  mistake_set: { span: 6, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  flashcards: { span: 6, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  one_page: { span: 6, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
  lab_library: { span: 12, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['sim'] },
  plan_tasks: { span: 8, captionRequired: false, evidenceRequired: false, cost: 1, modules: ['layout'] },
})

export const GRID_COLUMNS = 12
export const REGISTRY_LIMITS = Object.freeze({ modules: 4, blocks: 24, readMeChars: 9000 })

/**
 * 设计规范模块：模型按需取，对应 read_me(modules)。
 * 这是渐进披露的「第二级」——常驻提示词只给目录，细则用到才给。
 */
export const DESIGN_MODULES = Object.freeze({
  layout: [
    '## layout',
    '- 12 栏栅格；每屏最多两个视觉焦点，其余块降为次要宽度。',
    '- 块顺序按「先建立直觉 → 再给结构 → 最后验证」排，但顺序由内容决定，不是固定模板。',
    '- 相邻块 span 合计超过 12 时换行，不要把两个满宽块堆在一起。',
    '- 标题 sentence case；不要全大写；不要 emoji 装饰。',
  ].join('\n'),
  chart: [
    '## chart',
    '- 坐标轴必须有单位与量纲说明；没有数据就标「示意」，不要造数。',
    '- 同一张图不超过 4 条序列；序列颜色取同一色阶，不用随机色。',
    '- 图注写「看出什么结论」，而不是重复标题。',
  ].join('\n'),
  diagram: [
    '## diagram',
    '- 节点文字 ≤14 字；层级 ≤4；超过就拆成两张图而不是缩小字号。',
    '- 关系方向必须一致（自左向右或自顶向下），不要混排箭头方向。',
  ].join('\n'),
  sim: [
    '## sim',
    '- 交互实验先预测后操作：predict 提示必须在控件之前出现。',
    '- 每个滑块写清物理含义与范围，避免 0–100 这种无意义区间。',
  ].join('\n'),
  game: [
    '## game',
    '- 游戏必须绑定一个可检验的学习点，否则不配占用版面。',
    '- 分数与反馈要能让学生知道自己哪步错了。',
    '- v7 起新游戏一律用 code 块（kind=html）现写，或走 /api/game/jobs 分步生成；内置目录（plinko/market_shop/memory/open_*）只渲染历史文档，生成路径会把它丢弃并报缺口。',
  ].join('\n'),
  code: [
    '## code',
    '- 自包含单文件；外部脚本只允许公共 CDN；不读写宿主存储、不访问父窗口。',
    '- 渲染区域要有确定高度；加载中有 loadingMessages；失败时错误可见且可要求重写。',
  ].join('\n'),
  style: [
    '## style',
    '- 颜色只用 CSS 变量：--accent / --ink-1 / --ink-2 / --bg-1 / --bg-2 / --line。',
    '- 字重只用 400 与 500；流式区域禁止渐变、外阴影与模糊（会闪）。',
    '- 每个可视化块必须有 caption 与数据来源行；暗色下必须仍然可读。',
  ].join('\n'),
})

const knownModules = (list) => (Array.isArray(list) ? list : [])
  .map((item) => text(item, 20))
  .filter((item) => Object.prototype.hasOwnProperty.call(DESIGN_MODULES, item))
  .slice(0, REGISTRY_LIMITS.modules)

/** read_me：只返回被点名的模块细则；模块名不合法就返回空而不是瞎猜。 */
export function readMe(modules) {
  const picked = knownModules(modules)
  if (!picked.length) return { ok: false, modules: [], text: '', hint: `可用模块：${Object.keys(DESIGN_MODULES).join(', ')}` }
  const body = picked.map((module) => DESIGN_MODULES[module]).join('\n\n')
  return { ok: true, modules: picked, text: body.slice(0, REGISTRY_LIMITS.readMeChars) }
}

export function blockSpec(type) {
  return BLOCK_SPECS[type] || null
}

/** 注册表驱动的模型说明：清单由 BLOCK_SPECS 生成，和校验器同源。 */
export function registryProtocol() {
  const lines = Object.entries(BLOCK_SPECS).map(([type, spec]) => {
    const needs = [spec.captionRequired ? '必须 caption' : '', spec.evidenceRequired ? '必须 evidence 来源' : ''].filter(Boolean).join('，')
    return `- ${type}：span ${spec.span}${needs ? `，${needs}` : ''}，成本 ${spec.cost}${spec.modules.length ? `，规范模块 ${spec.modules.join('/')}` : ''}`
  })
  return [
    '## 区块注册表 coisle.blocks/v1（校验与排版同源）',
    'render_block 或 coisle-ui 文档里的每个块都按这份注册表校验；不在表内的类型会被降级为文字，不会保留空壳。',
    ...lines,
    '- 需要设计规范时用 read_me 取模块（layout/chart/diagram/sim/game/code/style），不要凭记忆猜样式。',
    '- 视觉焦点预算：一次回答最多两个满宽交互块；超出请改成引用块或分步文字。',
  ].join('\n')
}

/** 排版分配：按注册表给 span，并保证交互块不被挤成半宽。 */
export function layoutBlocks(blocks) {
  const list = (Array.isArray(blocks) ? blocks : []).slice(0, REGISTRY_LIMITS.blocks)
  let row = 0
  return list.map((block) => {
    const spec = blockSpec(block?.type) || { span: 12 }
    const span = int(block.span, spec.span, 3, GRID_COLUMNS)
    if (row + span > GRID_COLUMNS) row = 0
    const placed = { ...block, span, gridRow: row }
    row += span
    return placed
  })
}

/**
 * 单块校验：先走 ui-protocol 的严格清洗，再叠加注册表的内容契约。
 * 返回 degraded（降级为文字）而不是抛错——协议失败不该让整条回答消失。
 * options.generatedFirst = true 用于生成路径（render_block）：内置目录游戏不代做。
 */
export function validateBlock(raw, options = {}) {
  const type = text(raw?.type, 40)
  const spec = blockSpec(type)
  if (!spec || !UI_BLOCK_TYPES.includes(type)) {
    return { ok: false, reason: 'unknown_type', degraded: markdownFallback(raw, 'unknown_type') }
  }
  // 内容契约先于格式清洗：这样给出的理由是「缺图注/缺来源」，
  // 而不是笼统的 invalid_block —— 模型拿到确切原因才可能一次改对。
  const caption = text(raw?.caption || raw?.title, 200)
  if (spec.captionRequired && !caption) return { ok: false, reason: 'caption_required', degraded: markdownFallback(raw, 'caption_required') }
  const evidence = text(raw?.evidence || raw?.source, 400)
  if (spec.evidenceRequired && !evidence) {
    return { ok: false, reason: 'evidence_required', degraded: markdownFallback(raw, 'evidence_required') }
  }
  const result = normalizeUiDocument({ protocol: 'coisle.ui/v1', meta: { fallbackText: caption }, blocks: [raw] }, options)
  const block = result.doc?.blocks?.[0]
  if (!block) {
    const reason = result.dropped?.[0]?.reason || 'invalid_block'
    return { ok: false, reason, degraded: markdownFallback(raw, reason), gaps: result.generatedGaps || [] }
  }
  return { ok: true, block: { ...block, span: int(block.span, spec.span, 3, GRID_COLUMNS), cost: spec.cost }, modules: spec.modules }
}

const FALLBACK_LEAD = {
  unknown_type: '这个块当前版本无法渲染，已保留文字说明。',
  caption_required: '这个块缺了一句说明（图注），先按文字保留；补上 caption 就能正常显示。',
  evidence_required: '这个块缺少可核对的来源，先按文字保留。',
  invalid_block: '这个块格式不完整，已尽量保留其中的文字内容。',
  [DROP_BUILTIN_GAME]: '这一格点名的是内置小游戏目录里的现成游戏，纯生成链路不代做：请现写一个 code 块（kind=html）把这个游戏做出来，或说清楚为什么这一节不需要游戏。',
}

function markdownFallback(raw, reason = 'unknown_type') {
  const body = text(raw?.md || raw?.caption || raw?.title || '', 1200)
  const link = /^https?:\/\//i.test(String(raw?.url || '').trim()) ? String(raw.url).trim().slice(0, 300) : ''
  // 代码块降级时绝不把源码当正文吐给用户：只留一句人话说明。
  const prose = body || (raw?.type === 'code' ? '' : text(raw?.code, 300))
  return {
    type: 'prose',
    variant: 'summary',
    span: 12,
    md: [FALLBACK_LEAD[reason] || FALLBACK_LEAD.unknown_type, prose, link ? `可打开的链接：${link}` : ''].filter(Boolean).join('\n\n'),
  }
}

/**
 * 批量入口：把 render_block 的文档收成 {blocks, dropped, generatedGaps}，供路由与前端共用。
 * 默认按生成路径处理（generatedFirst: true）：内置游戏目录里的 id 不代做，
 * 要么模型现写 code 块，要么如实报告缺口。要重放已落库的旧文档请显式传 { generatedFirst: false }。
 */
export function renderBlocks(payload, options = { generatedFirst: true }) {
  const list = Array.isArray(payload?.blocks) ? payload.blocks : Array.isArray(payload) ? payload : []
  const blocks = []
  const dropped = []
  const gaps = new Set()
  for (const [index, raw] of list.entries()) {
    const result = validateBlock(raw, options)
    if (result.ok) blocks.push(result.block)
    else {
      dropped.push({ index, type: text(raw?.type, 40) || 'unknown', reason: result.reason })
      for (const gap of result.gaps || []) gaps.add(gap)
      if (result.degraded) blocks.push(result.degraded)
    }
  }
  return { blocks: layoutBlocks(blocks), dropped, generatedGaps: [...gaps], canDeliver: blocks.length > 0 }
}

/**
 * 对已经过 ui-protocol 归一化的块再上内容契约：缺图注或缺来源的可视化块降级为文字。
 * 前端渲染器直接调用它，保证「模型看到的规则 = 校验的规则 = 渲染的规则」。
 */
export function enforceRegistry(blocks) {
  const out = []
  const dropped = []
  for (const [index, block] of (Array.isArray(blocks) ? blocks : []).entries()) {
    const spec = blockSpec(block?.type)
    if (!spec) {
      dropped.push({ index, type: text(block?.type, 40) || 'unknown', reason: 'unknown_type' })
      out.push(markdownFallback(block, 'unknown_type'))
      continue
    }
    const caption = text(block?.caption || block?.title, 200)
    if (spec.captionRequired && !caption) {
      dropped.push({ index, type: block.type, reason: 'caption_required' })
      out.push(markdownFallback(block, 'caption_required'))
      continue
    }
    const evidence = text(block?.evidence || block?.source, 400)
    if (spec.evidenceRequired && !evidence) {
      dropped.push({ index, type: block.type, reason: 'evidence_required' })
      out.push(markdownFallback(block, 'evidence_required'))
      continue
    }
    out.push(block)
  }
  return { blocks: layoutBlocks(out), dropped }
}

/** 双工具契约：read_me 取规范、render_block 出块。写进工具提示词，模型不用猜。 */
export const RENDER_TOOL_PROTOCOL = [
  '## 生成式界面双工具（render_block / read_me）',
  '- 需要出图、出交互、出游戏或实验时：先 `read_me` 取对应模块（layout/chart/diagram/sim/game/code/style），再输出 `render_block`。',
  '- `render_block` 格式（回复末尾一个代码块，语言标记 coisle-ui）：',
  '```coisle-ui',
  '{"protocol":"coisle.ui/v1","meta":{"fallbackText":"一句话说明"},"blocks":[{"type":"code","kind":"html","caption":"拖动参数看曲线怎么变","code":"<button>试一下</button>"}]}',
  '```',
  '- 块必须满足注册表要求：可视化块要有 caption，承载事实的块要有 evidence；不满足会被降级为文字，不会保留空壳。',
  '- 一次回答最多两个满宽交互块；样式一律用 CSS 变量，禁止写死颜色与渐变阴影。',
].join('\n')
