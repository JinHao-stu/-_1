/**
 * COISLE 课程生成器 · 纯模块（云端 / 本地共用）
 * ------------------------------------------------------------
 * 目标：把“讲一段”升级成“上一节课”。每节课必须同时具备：
 *   一句话结论、生活化例子、直觉画面、推导/公式、交互实验、
 *   分步例题、反例/边界、检查理解、思维导图、小游戏（或动手任务）。
 *
 * 设计：
 *  - 两段式：课程大纲 JSON → 逐章生成 coisle.ui/v1 块；
 *  - 结构校验：validateLesson 给出 checklist 与 advisory；缺口只提示，不再用确定性模板补内容；
 *  - 质量门：正文不足 800 字或缺公式/例题/实验时重写一次；
 *  - 没有可用模型时返回降级说明（引用学习者库里真实材料），不拼一节假课。
 *
 * 注意：这是“长课程”文档，块数会超过聊天回复的 6 块预算。
 * 因此逐块复用 functions/ui-protocol.mjs 的校验/清洗，而不是整份
 * normalizeUiDocument（后者会把第 7 块起丢弃）。
 */

import { normalizeUiDocument, UI_PROTOCOL, isBuiltinGameId, DROP_BUILTIN_GAME, GENERATED_INTERACTION_REASON } from './ui-protocol.mjs'
import { shouldWithhold } from './disclosure.mjs'
import { SPECIALISTS } from './specialists.mjs'
import {
  arcBrief,
  LESSON_ARCS,
  buildBriefPrompt,
  buildOutlinePrompt,
  buildRepairPrompt,
  buildRewritePrompt,
  buildSectionPrompt,
  chooseLessonArc,
  LESSON_SYSTEM_PROMPT,
} from './lesson-prompt.mjs'

export const LESSON_MODALITIES = Object.freeze([
  'conclusion', 'example', 'visual', 'formula', 'experiment',
  'steps', 'counterexample', 'quiz', 'mindmap', 'game',
  'homework', 'video_suggestion', 'closing',
])

/**
 * v12 渲染预算：课程是长文档，前端不能一次把几十块全部挂到 DOM。
 * - maxBlocks：单份课程块数硬上限（超过按必选模态保留）；
 * - proseChars / blockMd：单块正文上限，超长按段落切成多块；
 * - blocksPerSegment：前端分段渲染的每段块数（后端只给建议，前端仍会兜底）。
 */
export const LESSON_LIMITS = Object.freeze({
  maxBlocks: 24,
  blocksPerSegment: 8,
  proseChars: 2200,
  blockMd: 2600,
  stepMd: 900,
  textChars: 12000,
})

const MODALITY_LABELS = {
  conclusion: '一句话结论',
  example: '生活化例子',
  visual: '直觉画面',
  formula: '推导/公式',
  experiment: '交互实验/图表',
  steps: '分步讲解（总步数≥3，每块≤2 步且带动作）',
  counterexample: '错题再讲/反例边界',
  quiz: '小狗题检查理解',
  mindmap: '思维导图',
  game: '小游戏/动手任务',
  homework: '强制练习/课后作业/背诵任务与日程',
  video: '内嵌视频（可播放）',
  video_suggestion: '视频/百科建议',
  closing: '结尾四件套（复习笔记+错题集+闪卡+一页小结）',
}

const SECTION_BLOCK_TYPES = new Set(['prose', 'svg', 'plot', 'sim', 'steps', 'figure', 'compare', 'icon', 'code'])
const ENGINE_NAMES = new Set(['clt', 'regression', 'bayes', 'projectile'])

// ------------------------------------------------------------------
// 基础工具
// ------------------------------------------------------------------

const inline = (value, max = 200) => String(value ?? '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max)

const blockText = (value, max = 4000) => String(value ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
  .trim()
  .slice(0, max)

const countChars = (value) => Array.from(String(value ?? '').replace(/\s+/g, '')).length

function trimOneLine(value) {
  let s = inline(value, 160)
    .replace(/^[#>*\s]+/, '')
    .replace(/\*\*/g, '')
    .replace(/^一句话(?:结论)?[：:]\s*/, '')
    .trim()
  const sentence = s.split(/[。！？!?]/)[0] || s
  s = sentence.trim()
  return Array.from(s).slice(0, 40).join('').trim()
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout(promise, ms, label = 'call') {
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}_timeout`)), ms)
    if (typeof timer.unref === 'function') timer.unref()
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** 从模型文本里尽量抠出 JSON；失败返回 null。 */
export function extractJson(value) {
  let source = String(value ?? '').trim()
  if (!source) return null
  source = source.replace(/^```(?:json|JSON)?\s*/i, '').replace(/```\s*$/i, '').trim()
  try { return JSON.parse(source) } catch { /* 继续尝试截取 */ }
  const start = source.search(/[\[{]/)
  const end = Math.max(source.lastIndexOf('}'), source.lastIndexOf(']'))
  if (start >= 0 && end > start) {
    try { return JSON.parse(source.slice(start, end + 1)) } catch { /* 放弃 */ }
  }
  return null
}

// ------------------------------------------------------------------
// 概念识别
// ------------------------------------------------------------------

const CLT_RE = /中心极限|中央极限|central\s*limit|\bclt\b|样本均值的分布/i

export function isCenterLimit(value) {
  return CLT_RE.test(String(value ?? ''))
}

export function needsLesson(question) {
  const q = String(question ?? '').trim()
  if (!q || q.length > 3000) return false
  if (/讲(?:个|一个)(?:笑话|段子)/.test(q)) return false
  const patterns = [
    /讲一?下|讲一讲|讲讲|讲一个|讲一段|讲解|给我讲|帮我讲|教我|带我学|学一下|我想学|想学|入门|搞懂|弄懂|没懂|不懂|不会做|没听懂|解释一下|说说/,
    /什么是|是啥|是什么意思|怎么理解|如何理解|为什么.*(?:是|会|能|成立)|原理是什么|有什么用/,
    /推导|证明|定理|公式|定义|性质|例题|怎么算|如何计算|求导|积分/,
    /\b(?:teach|explain|derive|prove|what\s+is|how\s+does|why\s+does|theorem|formula)\b/i,
  ]
  return patterns.some((pattern) => pattern.test(q))
}

const KNOWN_CONCEPTS = [
  [/中心极限|中央极限|central\s*limit|\bclt\b/i, '中心极限定理'],
  [/贝叶斯|bayes|后验|先验/i, '贝叶斯定理'],
  [/线性回归|回归分析|regression|\bols\b/i, '线性回归'],
  [/抛体|平抛|斜抛|projectile|运动学/i, '抛体运动'],
  [/勾股定理|毕达哥拉斯|pythagor/i, '勾股定理'],
  [/正态分布|normal\s*distribution|高斯分布/i, '正态分布'],
  [/大数定律|law\s+of\s+large\s+numbers/i, '大数定律'],
  [/导数|derivative|微分/i, '导数'],
  [/概率|probability/i, '概率'],
]

const GENERIC_SUBJECT_RE = /^(?:数学|物理|化学|生物|统计|统计学|计算机|经济|经济学|科学|理科|文科|英语|语文|高数|高等数学|线代|线性代数|概率论)$/
const FILLER_CONCEPT_RE = /^(?:讲一个|讲一下|讲一讲|讲讲|教我|什么是|不懂|不会|推导一下|推导|证明一下|证明|解释一下|学|学习|这个概念|这道题|一个问题|随便讲讲)$/

function usableConcept(value) {
  const raw = inline(value, 60)
  return Boolean(raw) && !FILLER_CONCEPT_RE.test(raw)
}

export function extractConcept(question) {
  const q = String(question ?? '').trim()
  if (!q) return ''
  for (const [pattern, label] of KNOWN_CONCEPTS) {
    if (pattern.test(q)) return label
  }
  let s = q.replace(/[？?。！!；;：:]+$/g, '').trim()
  s = s.replace(/^(?:请|麻烦|你|帮我|给我|能不能|可以|想)?\s*(?:通俗地|简单地|大概|随便)?\s*(?:讲一下|讲一讲|讲讲|讲一个|讲一段|讲解一下|讲解|解释一下|教我|带我学|学一下|我想学|我想了解|什么是|请问)\s*/, '')
  s = s.replace(/^(?:我|我们)?(?:不懂|不会|没听懂|搞不懂|想学)\s*/, '')
  s = s.replace(/(?:是什么|是什么意思|怎么理解|如何理解|的原理是什么|有什么用)\s*$/g, '')
  s = s.replace(/[吧呢啊呀]+$/g, '').trim()
  if (s && s.length <= 60) return s
  return q.slice(0, 60)
}

function normalizeConcept(value) {
  const raw = inline(value, 120)
  if (!raw) return ''
  if (isCenterLimit(raw)) return '中心极限定理'
  if (/^(?:请|麻烦|帮我|给我|讲|教|解释|推导|证明|什么是|怎么|我想学|不懂)/.test(raw)) {
    const extracted = extractConcept(raw)
    if (extracted && extracted !== raw) return extracted
  }
  return raw
}

// ------------------------------------------------------------------
// 块归一化（逐块复用 ui-protocol 的清洗/安全规则）
// ------------------------------------------------------------------

function rehydrateQuiz(block) {
  if (!block || block.type !== 'quiz' || !Array.isArray(block.answers)) return block
  const alreadyMarked = (block.items || []).some((item) => (item?.options || []).some((option) => option?.correct === true))
  if (alreadyMarked) return block
  return {
    ...block,
    items: (block.items || []).map((item, index) => ({
      ...item,
      options: (item?.options || []).map((option, optionIndex) => ({
        ...option,
        correct: block.answers[index] === optionIndex,
      })),
    })),
  }
}

function normalizeRawBlocks(rawBlocks, options = {}) {
  const blocks = []
  const dropped = []
  const generatedGaps = []
  for (const [index, raw] of (Array.isArray(rawBlocks) ? rawBlocks : []).slice(0, 32).entries()) {
    if (!raw || typeof raw !== 'object') {
      dropped.push({ index, type: 'unknown', reason: 'not_object' })
      continue
    }
    const block = rehydrateQuiz(raw)
    const result = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks: [block] }, options)
    const normalized = result.doc?.blocks?.[0]
    if (normalized) {
      blocks.push(normalized)
    } else {
      dropped.push({ index, type: block.type || 'unknown', reason: result.dropped?.[0]?.reason || 'invalid' })
    }
    for (const gap of result.generatedGaps || []) {
      if (!generatedGaps.includes(gap)) generatedGaps.push(gap)
    }
  }
  return { blocks, dropped, generatedGaps }
}

// 前端 DiagramBlock 走 buildMindTree，缺 id 的节点会被整棵丢掉；这里统一补确定性 id。
function assignTreeIds(node, path = 'root') {
  if (!node || typeof node !== 'object') return node
  if (!node.id) node.id = path
  ;(Array.isArray(node.children) ? node.children : []).forEach((child, index) => {
    assignTreeIds(child, `${node.id}-${index}`)
  })
  return node
}

function trimDiagramTree(root, max = 24) {
  if (!root) return null
  const title = inline(root.title || root.text || root.name, 120)
  if (!title) return null
  const out = { title, children: [] }
  let count = 1
  // 广度优先：先保住所有一级分支，再逐个补叶子，避免大分支吃光预算。
  const queue = [[root, out]]
  while (queue.length && count < max) {
    const [source, target] = queue.shift()
    const children = Array.isArray(source.children) ? source.children : []
    for (const child of children) {
      if (count >= max) break
      const childTitle = inline(child?.title || child?.text || child?.name, 120)
      if (!childTitle) continue
      if (target === out && out.children.length >= 5) break
      const childOut = { title: childTitle, children: [] }
      target.children.push(childOut)
      count += 1
      queue.push([child, childOut])
    }
  }
  return assignTreeIds(out)
}

function fitBlocks(blocks) {
  const fitted = (Array.isArray(blocks) ? blocks : []).slice(0, 36).map((block) => {
    if (block.type === 'quiz') {
      return {
        ...block,
        items: (block.items || []).slice(0, 3),
        answers: (block.answers || []).slice(0, 3),
      }
    }
    if (block.type === 'diagram' && block.tree) {
      const root = {
        title: block.tree.title,
        children: (block.tree.children || []).slice(0, 5),
      }
      const tree = trimDiagramTree(root, 24)
      return tree ? { ...block, tree } : block
    }
    if (block.type === 'prose') {
      return { ...block, md: blockText(block.md, LESSON_LIMITS.blockMd) }
    }
    if (block.type === 'steps') {
      return {
        ...block,
        items: (block.items || []).slice(0, 8).map((item) => ({
          ...item,
          md: blockText(item.md, LESSON_LIMITS.stepMd),
          action: inline(item.action, 200),
        })),
      }
    }
    if (block.type === 'plan_tasks') {
      return { ...block, items: (block.items || []).slice(0, 20) }
    }
    return block
  })
  return capLessonBlocks(splitStepsBlocks(splitLongProse(fitted)))
}

/** 每块最多 2 步；更多步骤拆成多个块，不丢内容。 */
function splitStepsBlocks(blocks) {
  const out = []
  for (const block of blocks) {
    if (block.type !== 'steps' || (block.items || []).length <= 2) {
      out.push(block)
      continue
    }
    const items = block.items || []
    for (let index = 0; index < items.length; index += 2) {
      const part = index / 2 + 1
      out.push({
        ...block,
        title: `${block.title || '分步讲解'}${part > 1 ? `（续 ${part}）` : ''}`,
        items: items.slice(index, index + 2),
      })
    }
  }
  return out
}

/** 超长 prose 按段落切成多块，避免单个块把前端布局撑爆。 */
function splitLongProse(blocks) {
  const out = []
  for (const block of blocks) {
    if (block.type !== 'prose' || String(block.md || '').length <= LESSON_LIMITS.proseChars) {
      out.push(block)
      continue
    }
    const paragraphs = String(block.md).split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
    const before = out.length
    let buffer = ''
    let part = 0
    const flush = () => {
      if (!buffer.trim()) return
      part += 1
      out.push({
        ...block,
        title: `${block.title || '讲解'}${part > 1 ? `（续 ${part}）` : ''}`,
        md: buffer.trim().slice(0, LESSON_LIMITS.proseChars),
      })
      buffer = ''
    }
    for (const paragraph of paragraphs) {
      if (buffer && buffer.length + paragraph.length + 2 > LESSON_LIMITS.proseChars) flush()
      buffer += (buffer ? '\n\n' : '') + paragraph
    }
    flush()
    if (out.length === before) out.push(block)
  }
  return out
}

const LESSON_REQUIRED_TYPES = new Set([
  'prose', 'svg', 'plot', 'sim', 'steps', 'quiz', 'diagram', 'game',
  'lab_library', 'plan_tasks', 'video_suggestion', 'review_note', 'mistake_set', 'flashcards', 'one_page',
])

/**
 * 硬上限：先保住每种必选模态的第一个块，再按原顺序填满。
 * 这样上游返回很多块时，不会把结尾四件套或作业块挤掉。
 */
function capLessonBlocks(blocks) {
  const list = (Array.isArray(blocks) ? blocks : [])
  if (list.length <= LESSON_LIMITS.maxBlocks) return list
  const nonProseIndexes = []
  const proseIndexes = []
  list.forEach((block, index) => {
    if (block?.type === 'prose') proseIndexes.push(index)
    else nonProseIndexes.push(index)
  })
  // 常见情况：正文块太多、结构块不多。优先丢掉多余正文，保住所有实验/题目/导图/作业/结尾。
  if (nonProseIndexes.length < LESSON_LIMITS.maxBlocks) {
    const room = LESSON_LIMITS.maxBlocks - nonProseIndexes.length
    const chosen = new Set()
    for (const variant of ['summary', 'formal', 'counterexample', 'example']) {
      const index = proseIndexes.find((candidate) => list[candidate].variant === variant)
      if (index !== undefined && chosen.size < room) chosen.add(index)
    }
    for (const index of proseIndexes) {
      if (chosen.size >= room) break
      chosen.add(index)
    }
    return list.filter((block, index) => block?.type !== 'prose' || chosen.has(index))
  }
  // 结构块也超限：每种必选模态至少留第一个，再按原顺序填满。
  const keep = new Set()
  const seen = new Set()
  list.forEach((block, index) => {
    const type = block?.type
    if (!LESSON_REQUIRED_TYPES.has(type) || seen.has(type)) return
    seen.add(type)
    keep.add(index)
  })
  for (let index = 0; index < list.length && keep.size < LESSON_LIMITS.maxBlocks; index += 1) {
    keep.add(index)
  }
  return list.filter((_, index) => keep.has(index)).slice(0, LESSON_LIMITS.maxBlocks)
}

/** 给前端/测试用的分段摘要；不复制块内容。 */
function lessonSegments(blocks) {
  const size = LESSON_LIMITS.blocksPerSegment
  const segments = []
  for (let index = 0; index < blocks.length; index += size) {
    const chunk = blocks.slice(index, index + size)
    segments.push({
      index: segments.length,
      blocks: chunk.length,
      types: chunk.map((block) => block.type),
      chars: chunk.reduce((sum, block) => sum + countChars(block.md || ''), 0),
    })
  }
  return segments
}

function composeText(blocks, { title = '', oneLine = '' } = {}) {
  const parts = []
  if (title) parts.push(`# ${title}`)
  const conclusionInProse = (blocks || []).some((block) => block?.type === 'prose' && /一句话结论/.test(block.md || ''))
  if (oneLine && !conclusionInProse) parts.push(`> **一句话结论：** ${oneLine}`)
  for (const block of blocks) {
    if (!block) continue
    if (block.type === 'prose') {
      if (block.md) parts.push(block.md)
      continue
    }
    if (block.type === 'steps') {
      const rows = (block.items || []).map((item, index) => `${index + 1}. **${item.title || `第 ${index + 1} 步`}**${item.md ? `\n   ${item.md}` : ''}`)
      parts.push(`## ${block.title || '分步例题'}\n\n${rows.join('\n\n')}`)
      continue
    }
    if (block.type === 'quiz') {
      const rows = (block.items || []).map((item, index) => {
        const options = (item.options || []).map((option, optionIndex) => `   ${String.fromCharCode(65 + optionIndex)}. ${option.text}`).join('\n')
        return `${index + 1}. ${item.question}\n${options}`
      })
      parts.push(`## ${block.title || '检查理解'}\n\n${rows.join('\n\n')}`)
      continue
    }
    if (block.type === 'diagram' && block.tree) {
      const lines = []
      const walk = (node, depth = 0) => {
        lines.push(`${'  '.repeat(Math.min(4, depth))}- ${node.title}`)
        for (const child of node.children || []) walk(child, depth + 1)
      }
      walk(block.tree)
      parts.push(`## ${block.title || '思维导图'}\n\n${lines.join('\n')}`)
      continue
    }
    if (block.type === 'sim') {
      const predict = block.predict?.prompt ? `**先预测：** ${block.predict.prompt}` : ''
      parts.push(`## ${block.title || '交互实验'}\n\n${block.caption || ''}${predict ? `\n\n${predict}` : ''}${block.task ? `\n\n**动手任务：** ${block.task}` : ''}`)
      continue
    }
    if (block.type === 'plot') {
      parts.push(`## ${block.title || '图表'}\n\n${block.caption || '观察曲线的形状与变化趋势。'}`)
      continue
    }
    if (block.type === 'svg' || block.type === 'figure' || block.type === 'image') {
      parts.push(`> 图：${block.title || block.alt || '示意图'}${block.caption ? `——${block.caption}` : ''}`)
      continue
    }
    if (block.type === 'game') {
      if (block.game === 'plinko') {
        parts.push(`## ${block.title || '弹球板'}\n\n${block.prompt || '动手玩一局，直观感受随机叠加→钟形。'}`)
      } else if (block.game === 'dice_heavy') {
        parts.push(`## ${block.title || '重骰子'}\n\n${block.prompt || '动手玩一局，观察样本均值的分布如何收窄。'}`)
      } else if (block.game === 'market_shop' || block.game === 'mayor') {
        parts.push(`## ${block.title || '开小店 / 当市长'}\n\n${block.prompt || '在沙箱小游戏里定价、进货、分配预算，用分数检验你的决策。'}`)
      } else if (block.game === 'plinko_challenge') {
        parts.push(`## ${block.title || '弹球板挑战'}\n\n${block.prompt || '用有限小球把球送进目标槽；观察分布，而不只看运气。'}`)
      } else {
        parts.push(`## ${block.title || '小游戏'}\n\n${block.prompt || '把术语和解释配对。'}`)
      }
      continue
    }
    if (block.type === 'code') {
      parts.push(`## ${block.title || '现生成的交互'}\n\n${block.caption || '这一段是模型按本节课现写的可操作内容：先预测，再动手。'}`)
      continue
    }
    if (block.type === 'lab_library') {
      parts.push(`## ${block.title || '实验槽位：这一节的实验现生成'}\n\n${block.prompt || '实验内容按本节课现生成：先预测、再动手、最后把结果写回账本。'}`)
      continue
    }
    if (block.type === 'plan_tasks') {
      const rows = (block.items || []).map((item, index) => `${index + 1}. [${item.kind || 'todo'}] ${item.title}${item.due ? `（截止 ${item.due}${item.start ? ` ${item.start}` : ''}）` : ''}`)
      parts.push(`## ${block.title || '严格老师：今晚必须完成的作业'}\n\n${block.note || '必须完成；没交作业不进入下一课。'}\n\n${rows.join('\n')}`)
      continue
    }
    if (block.type === 'compare') {
      const header = (block.columns || []).join(' | ')
      const rows = (block.rows || []).map((row) => row.join(' | ')).join('\n')
      parts.push(`## ${block.title || '对比'}\n\n${header}\n${rows}`)
      continue
    }
    if (block.type === 'video' || block.type === 'video_suggestion') {
      const link = block.url || `${block.provider} · ${block.id || ''}`
      const heading = block.type === 'video' ? '伴看视频' : '你也可以看这个'
      parts.push(`## ${heading}：${block.title || '换个说法再看一遍'}\n\n${block.reason || '换一种表达，可能一下就通了。'}\n\n> 播放/阅读：${link}`)
      continue
    }
    if (block.type === 'review_note') {
      const rows = (block.items || []).map((item) => `- **${item.k || '要点'}**：${item.v}`).join('\n')
      parts.push(`## ${block.title || '复习笔记'}\n\n${rows}`)
      continue
    }
    if (block.type === 'mistake_set') {
      const rows = (block.items || []).map((item, index) => `${index + 1}. 错答：${item.wrong}\n   改正：${item.right}\n   为什么：${item.why}`)
      parts.push(`## ${block.title || '错题集'}\n\n${rows.join('\n\n')}`)
      continue
    }
    if (block.type === 'flashcards') {
      const rows = (block.items || []).map((item, index) => `${index + 1}. ${item.q}\n   闪回：${item.a}`)
      parts.push(`## ${block.title || '闪卡'}\n\n${rows.join('\n\n')}`)
      continue
    }
    if (block.type === 'one_page') {
      parts.push(`## ${block.title || '一页小结'}\n\n${block.md}`)
      continue
    }
  }
  return blockText(parts.filter(Boolean).join('\n\n'), LESSON_LIMITS.textChars)
}

function makeDoc(blocks, { concept = '', title = '', oneLine = '' } = {}) {
  return {
    protocol: UI_PROTOCOL,
    goalIds: [],
    blocks,
    meta: {
      bloom: 'understand',
      fallbackText: inline(oneLine || title || '课程生成中', 300),
      lesson: { concept, title, oneLine, longForm: true },
    },
  }
}

function deriveOneLine(blocks) {
  const text = (blocks || []).filter((block) => block.type === 'prose').map((block) => block.md).join('\n')
  const explicit = text.match(/一句话(?:结论)?[：:]\s*([^\n。！？]{4,80})/)
  if (explicit) return trimOneLine(explicit[1])
  const first = text
    .replace(/^#+\s*/gm, '')
    .split(/[。！？\n]/)
    .map((part) => part.trim())
    .filter(Boolean)[0]
  return trimOneLine(first || '')
}

function prepareDraft(rawBlocks, { concept = '', outline = null, oneLine = '', title = '', source = 'draft', generatedFirst = false } = {}) {
  const { blocks, dropped, generatedGaps } = normalizeRawBlocks(rawBlocks, { generatedFirst })
  const fitted = fitBlocks(blocks)
  const chosenTitle = inline(title || outline?.title, 90) || `${concept || '这节概念课'}：一节课讲透`
  const chosenOneLine = trimOneLine(oneLine || outline?.oneLine || deriveOneLine(fitted) || genericOneLine(concept))
  const text = composeText(fitted, { title: chosenTitle, oneLine: chosenOneLine })
  const ui = makeDoc(fitted, { concept, title: chosenTitle, oneLine: chosenOneLine })
  return {
    text,
    ui,
    meta: {
      concept,
      title: chosenTitle,
      oneLine: chosenOneLine,
      source,
      chars: countChars(text),
      blocks: fitted.map((block) => block.type),
      dropped,
      generatedGaps,
      normalized: true,
    },
  }
}

// ------------------------------------------------------------------
// 校验：缺什么
// ------------------------------------------------------------------

function lessonBlocks(input) {
  if (!input) return []
  if (Array.isArray(input)) return input
  if (Array.isArray(input.blocks)) return input.blocks
  if (Array.isArray(input.ui?.blocks)) return input.ui.blocks
  if (Array.isArray(input.ui)) return input.ui.flatMap((doc) => doc?.blocks || [])
  return []
}

function lessonMeta(input) {
  let meta = {}
  if (input && !Array.isArray(input) && input.meta && typeof input.meta === 'object') meta = { ...input.meta }
  else if (input?.ui?.meta?.lesson && typeof input.ui.meta.lesson === 'object') meta = { ...input.ui.meta.lesson }
  if (meta.lesson && typeof meta.lesson === 'object') meta = { ...meta, ...meta.lesson }
  return meta
}

function hasFormula(value) {
  const text = String(value ?? '')
  return /\$[^$\n]{2,}\$/.test(text)
    || /\$\$[\s\S]{2,}?\$\$/.test(text)
    || /\\(?:frac|sqrt|sum|bar|mu|sigma|operatorname|text|Rightarrow|Longrightarrow)\b/.test(text)
}

function diagramShape(tree) {
  let nodes = 0
  const walk = (node) => {
    if (!node) return
    nodes += 1
    for (const child of node.children || []) walk(child)
  }
  walk(tree)
  return { nodes, branches: Array.isArray(tree?.children) ? tree.children.length : 0 }
}

export function validateLesson(lesson) {
  const blocks = lessonBlocks(lesson)
  const meta = lessonMeta(lesson)
  const proseText = blocks.filter((block) => block.type === 'prose').map((block) => block.md || '').join('\n')
  const explicitText = typeof lesson?.text === 'string' ? lesson.text : ''
  const allText = explicitText.trim() ? explicitText : proseText
  const oneLine = String(meta.oneLine || '').trim()
  const oneLineFromProse = (() => {
    const match = proseText.match(/一句话(?:结论)?[：:]\s*([^\n。！？]{4,80})/)
    return match ? trimOneLine(match[1]) : ''
  })()
  const effectiveOneLine = oneLine || oneLineFromProse
  const oneLineLength = Array.from(effectiveOneLine).length
  const hasConclusionBlock = blocks.some((block) => block.type === 'prose'
    && (block.variant === 'summary' || /一句话结论|一句话记住/.test(block.md || '')))
  const hasExample = blocks.some((block) => block.type === 'prose'
    && /生活化例子|举个例子|例如|比如|设想|先算一个真事|拿.{0,12}来说|以.{1,20}为例/.test(block.md || ''))
  const hasVisual = blocks.some((block) => ['svg', 'diagram'].includes(block.type))
  // 模型现写的 html 代码块（整页应用）是实验与游戏的新一代载体（S10）：
  // 内置游戏目录被降级成缺口之后，只有这种块才算"这一节真的有可操作的东西"。
  const generatedApp = (block) => block?.type === 'code' && block?.kind === 'html'
  const hasExperiment = blocks.some((block) => ['sim', 'plot'].includes(block.type) || generatedApp(block))
  const stepsBlocks = blocks.filter((block) => block.type === 'steps')
  const stepsItems = stepsBlocks.flatMap((block) => block.items || [])
  const hasSteps = stepsItems.length >= 3
  const hasCounterexample = blocks.some((block) => block.type === 'prose'
    && (block.variant === 'counterexample' || /反例|常见误解|什么时候不灵|不成立|失效|边界|错题再讲/.test(block.md || '')))
  const quizBlock = blocks.find((block) => block.type === 'quiz' && (block.items || []).length >= 2 && (block.items || []).length <= 3)
  const mindmap = blocks.find((block) => {
    if (block.type !== 'diagram') return false
    const shape = diagramShape(block.tree)
    return shape.nodes >= 12 && shape.nodes <= 24 && shape.branches >= 3 && shape.branches <= 5
  })
  const hasGame = blocks.some((block) => block.type === 'game') || blocks.some(generatedApp) || /动手任务/.test(allText)
  const planTasks = blocks.find((block) => block.type === 'plan_tasks' && (block.items || []).length >= 2)
  const hasHomework = Boolean(planTasks)
    && (planTasks.items || []).some((item) => item.kind === 'homework' || /作业/.test(item.title || ''))
    && (planTasks.items || []).some((item) => item.kind === 'recitation' || /背/.test(item.title || ''))
  const hasVideoSuggestion = blocks.some((block) => block.type === 'video_suggestion' || block.type === 'video')
  const hasClosing = ['review_note', 'mistake_set', 'flashcards', 'one_page'].every((type) => blocks.some((block) => block.type === type))

  const checklist = {
    conclusion: Boolean(effectiveOneLine) && oneLineLength <= 40 && hasConclusionBlock,
    example: hasExample,
    visual: hasVisual,
    formula: hasFormula(proseText),
    experiment: hasExperiment,
    steps: hasSteps,
    counterexample: hasCounterexample,
    quiz: Boolean(quizBlock),
    mindmap: Boolean(mindmap),
    game: hasGame,
    homework: hasHomework,
    video_suggestion: hasVideoSuggestion,
    closing: hasClosing,
  }
  const missing = LESSON_MODALITIES.filter((key) => !checklist[key])
  // ok 只回答一件事：这是不是一节能用的课。有结论、有实质内容、有主动回忆或例子。
  // 其余模态是 advisory，由模型或老师决定补不补——把 13 项当硬门槛，
  // 每节课就会长成同一张模板，那正是你要拆掉的东西。
  const ok = checklist.conclusion && blocks.length >= 3 && (checklist.quiz || checklist.example)
  return {
    ok,
    advisory: missing,
    missing,
    missingLabels: missing.map((key) => MODALITY_LABELS[key] || key),
    checklist,
    counts: {
      chars: countChars(allText),
      blocks: blocks.length,
      prose: blocks.filter((block) => block.type === 'prose').length,
      steps: stepsItems.length,
      stepsBlocks: stepsBlocks.length,
      quizzes: quizBlock?.items?.length || 0,
      diagrams: blocks.filter((block) => block.type === 'diagram').length,
      games: blocks.filter((block) => block.type === 'game').length,
      videos: blocks.filter((block) => block.type === 'video' || block.type === 'video_suggestion').length,
    },
  }
}

// ------------------------------------------------------------------
// 确定性补全素材
// ------------------------------------------------------------------

function lessonDomain(concept) {
  const text = String(concept || '')
  if (/统计|概率|贝叶斯|回归|方差|抽样|分布|置信|假设检验/i.test(text)) return 'stats'
  if (/几何|三角|圆|向量|面积|体积|坐标|斜率/i.test(text)) return 'geometry'
  if (/力|速度|加速度|抛体|能量|电路|电场|磁场|热|波/i.test(text)) return 'physics'
  if (/供给|需求|价格|成本|利润|边际|弹性|预算|市场|效用/i.test(text)) return 'economics'
  return 'general'
}

function genericOneLine(concept) {
  const name = inline(concept, 16)
  if (!name) return '先抓定义，再看条件，最后用它解决一个具体问题。'
  const domain = lessonDomain(name)
  if (domain === 'stats') return trimOneLine(`先分清「在平均什么」，再看条件，最后用「${name}」算出一个能核对的数。`)
  if (domain === 'geometry') return trimOneLine(`先画出来，再标出已知与所求，最后用「${name}」把图形关系变成可计算的等式。`)
  if (domain === 'physics') return trimOneLine(`先选对象和参考系，再写受力和方向，最后用「${name}」解释一个可观察的现象。`)
  if (domain === 'economics') return trimOneLine(`先确定谁在决策、约束是什么，再用「${name}」推一遍价格或数量会怎么变。`)
  return trimOneLine(`先抓定义，再看条件，最后用「${name}」解决一个具体问题。`)
}

// ------------------------------------------------------------------
// 学习档案（learnerProfile）与长期项目归因（conclusion）
// ------------------------------------------------------------------

const LEARNER_BASE_PROFILE = Object.freeze({
  who: '一个想真正学会这个概念的学习者；基础、偏好与动机未知，先诊断再决定讲法',
  fearNumbers: 'unknown',
  preferVisual: false,
  preferConcrete: false,
  needsPacing: false,
})

function buildLearnerProfile({ concept = '', outline = null } = {}) {
  const name = inline(concept, 20) || '这个概念'
  const misconceptions = (Array.isArray(outline?.misconceptions) ? outline.misconceptions : [])
    .map((item) => inline(item, 200)).filter(Boolean).slice(0, 4)
  const sticking = misconceptions.length
    ? misconceptions
    : [/贝叶斯|后验|先验|似然/i.test(name)
      ? `${name}：把「P(A|B)」和「P(B|A)」当成同一个东西，或者把先验当成后验`
      : `「${name}」被当成一堆名词背，没有落到一个能上手的具体对象`]
  const pastMistakes = misconceptions.length
    ? misconceptions
    : [`看到公式就跳过，没先建立直觉对象（一下就慌了）`, `一页讲太多，超两步就记不住`]
  return {
    ...LEARNER_BASE_PROFILE,
    concept: name,
    stickingPoints: sticking.slice(0, 4),
    representationPreference: [
      '先直觉/具体对象，后公式',
      '配图（svg）/ 实验（sim）',
      '可动手的游戏（plinko、骰子）与小狗题即时反馈',
      '短小节（一段 1–3 行）+ 每步一个动作',
    ],
    pastMistakes: pastMistakes.slice(0, 4),
  }
}

function buildConclusion({ concept = '', outline = null, oneLine = '' } = {}) {
  const name = inline(concept, 20) || '这个概念'
  if (isCenterLimit(concept)) {
    return '如果你老是在「到底是哪个东西在变正态」上卡住，很可能是把「样本均值」和「原始数据」当成了同一个东西；建议开一个「骰子平均」长期项目，每次加 1 枚骰子，亲手看钟形长出来，两周后再回来看。'
  }
  if (/贝叶斯|后验|先验/i.test(name)) {
    return '如果你老是在「先验怎么变后验」上卡住，很可能是把「看到一个结果后更新」和「结果本身的概率」混在一起；建议开一个「检查患病/翻塔罗」长期项目，每遇见一个新证据就动手更新一次，两周后你会发现它其实就是“不断改猜测”。'
  }
  const anchor = trimOneLine(oneLine) || `「${name}」的条件`
  return `如果你老是在「${anchor}」这一步反复过不去，很可能是把「对象（讨论什么）」和「条件（什么时候能用）」混在一起了；建议把「${name}」开成一个 15 分钟/天的长期项目，用弹球板/骰子/小狗题把概念磨成手感，两周后再回来看。`
}




// ------------------------------------------------------------------
// 实验容器（S10：只给容器与选它的理由，内容一律现生成）
// ------------------------------------------------------------------
// 学科判定的正则：simEngineFor（大纲里的实验槽提示）与容器选择器共用。
const ECONOMICS_RE = /经济|供需|供给|需求|价格|定价|市场|利润|成本|收入|预算|税收|市长|开店|小店|垄断|弹性/i
const PHYSICS_RE = /抛体|平抛|斜抛|projectile|运动学|加速度|牛顿|重力|轨道|受力|速度变化|力的分解/i

// 这个表以前会连 controls / predict / task / 读数一起写死，于是每一节的实验
// 都长成同一份模板——那正是"垃圾内置"。现在只回答两件事：
//   1）这一节适合哪种实验容器（engine / labId 是给渲染器的桥，不是内容）；
//   2）为什么是它（selection rationale，供 rubric 顾问与事件日志用）。
// 参数区间、预测问题、动手任务、任何数字，必须由模型现写（sim 的 controls/task
// 或 code 块的整页应用），或来自学习者自己的材料。本机一个都不造。
const EXPERIMENT_CONTAINERS = [
  {
    match: isCenterLimit,
    engine: 'clt',
    labId: 'clt',
    title: '反复抽样实验容器',
    reason: '这个问题问的是"样本均值的分布怎么变"，需要能反复抽样的容器；总体形状、样本量区间和预测问题由模型按本题现写。',
  },
  {
    match: (value) => /线性回归|回归分析|regression|\bols\b|拟合|残差/i.test(value),
    engine: 'regression',
    labId: 'regression',
    title: '拟合与残差实验容器',
    reason: '问题涉及拟合线、残差或离群点，需要一个能拖点重算的容器；数据点、噪声量级与要观察的量由模型现写，不在本机造数。',
  },
  {
    match: (value) => /贝叶斯|bayes|后验|先验|阳性|基础率/i.test(value),
    engine: 'bayes',
    labId: 'bayes',
    title: '贝叶斯更新实验容器',
    reason: '问题里有先验、检测或假阳性，需要一个能拖动三者看后验的容器；具体基础率与选项由模型按题面现写。',
  },
  {
    match: (value) => PHYSICS_RE.test(value),
    engine: 'projectile',
    labId: 'projectile',
    title: '轨迹实验容器',
    reason: '问题涉及轨迹、角度或射程，需要一个能改初速度与角度重算的容器；数值与要验证的猜想由模型现写。',
  },
  {
    match: (value) => ECONOMICS_RE.test(value),
    engine: 'model',
    labId: 'economics-supply-demand',
    title: '供需模型容器（声明式）',
    reason: '问题涉及价格、成本或预算，声明式模型容器能装住它；曲线表达式由模型现写，不在本机预设一条需求曲线。',
  },
]

const DEFAULT_EXPERIMENT_CONTAINER = {
  engine: 'model',
  labId: 'generate-on-demand',
  title: '现生成实验槽位',
  reason: '没有现成模型能对上这个问题，就该由模型按本题写一个可交互的容器（sim 的 model 引擎或 code 块的整页应用），而不是套一个不相干的内置实验。',
}

/**
 * 选实验**容器**（不选内容）。返回 { engine, labId, title, reason, container, generated, needs, slot, sim }。
 * - container/generated/needs/slot：新契约，说明这一格还是空的，等模型或学习者材料填；
 * - sim：恒为 null——保留这个键只为让老调用方读到"没有现成内容"而不是 undefined 崩溃；
 * - engine/labId/reason：仍然给出，前端按容器开抽屉、事件日志按 labId 记账。
 */
export function pickLessonExperiment(concept = '', question = '') {
  const haystack = `${concept} ${question}`
  const hit = EXPERIMENT_CONTAINERS.find((item) => item.match(haystack)) || DEFAULT_EXPERIMENT_CONTAINER
  return {
    engine: hit.engine,
    labId: hit.labId,
    title: hit.title,
    reason: hit.reason,
    container: true,
    generated: false,
    needs: 'model',
    slot: { type: 'sim', accept: ['sim', 'code'], legacyEngine: hit.engine, legacyLabId: hit.labId },
    sim: null,
  }
}






function outlineQuizItems(outline) {
  const raw = Array.isArray(outline?.quiz) ? outline.quiz : []
  const items = []
  for (const item of raw.slice(0, 3)) {
    const question = inline(item?.question, 500)
    if (!question) continue
    const options = (Array.isArray(item.options) ? item.options : []).slice(0, 4).map((option) => ({
      text: inline(option?.text, 300),
      correct: option?.correct === true,
      feedback: inline(option?.feedback, 300) || (option?.correct === true ? '这一步是对的。' : '再想想：这个说法漏掉了哪个条件？'),
    })).filter((option) => option.text)
    if (options.length < 2 || !options.some((option) => option.correct)) continue
    items.push({ question, options })
  }
  return items
}




const BLOCK_LABELS = {
  prose: '讲解',
  svg: '看图',
  plot: '看曲线',
  sim: '做实验',
  steps: '做例题',
  figure: '看图',
  compare: '做对比',
  icon: '看要点',
}



const GENERIC_PAIRS = [
  { a: '定义', b: '它研究的对象与边界' },
  { a: '条件', b: '使用前必须满足的前提' },
  { a: '结论', b: '满足条件后能推出的东西' },
  { a: '反例', b: '条件被破坏时的样子' },
  { a: '检验', b: '换一道题还能不能做对' },
]


// ------------------------------------------------------------------
// v10.2 新节奏：分步讲解/小狗题/错题再讲/视频建议/结尾四件套/统计游戏
// ------------------------------------------------------------------



/** 视频/百科建议（video_suggestion）。模型给过 outline.videoSuggestion 优先用，否则用稳定百科页。 */
const VIDEO_HOST_RULES = {
  bilibili: ['bilibili.com', 'b23.tv'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  baike: ['baike.baidu.com'],
  wiki: ['wikipedia.org'],
}








function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function addDays(date, days) {
  const next = new Date(date.getTime())
  next.setDate(next.getDate() + days)
  return next
}

function minutesOfClock(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

/**
 * 严格老师：把强制练习/作业/背诵排进现有计划。
 * 只读取 plan.courses / plan.assignments（不新增路由），避开上课时间。
 */
export function buildHomeworkSchedule({ concept = '', plan = null, needsReview = false, now = new Date() } = {}) {
  const name = inline(concept, 20) || '这一课'
  const courses = Array.isArray(plan?.courses) ? plan.courses : []
  const assignments = Array.isArray(plan?.assignments) ? plan.assignments : []
  const busyByWeekday = new Map()
  for (const course of courses) {
    const weekday = Math.max(1, Math.min(7, Number(course?.weekday) || 1))
    const start = minutesOfClock(course?.start)
    const end = minutesOfClock(course?.end)
    if (start == null || end == null) continue
    if (!busyByWeekday.has(weekday)) busyByWeekday.set(weekday, [])
    busyByWeekday.get(weekday).push([start, Math.max(start + 30, end)])
  }
  const weekdayOf = (date) => ((date.getDay() + 6) % 7) + 1
  const isFree = (date, start, minutes) => {
    const end = start + minutes
    const ranges = busyByWeekday.get(weekdayOf(date)) || []
    return ranges.every(([busyStart, busyEnd]) => end <= busyStart || start >= busyEnd)
  }
  const slotTimes = [12 * 60 + 30, 19 * 60, 20 * 60 + 15, 21 * 60 + 15]
  let cursorDay = 0
  let cursorSlot = 0
  const nextSlot = (minutes, earliestDay = 0) => {
    for (let day = Math.max(cursorDay, earliestDay); day < 14; day += 1) {
      const date = addDays(now, day)
      for (let slot = 0; slot < slotTimes.length; slot += 1) {
        if (day === cursorDay && slot < cursorSlot) continue
        const start = slotTimes[slot]
        if (!isFree(date, start, minutes)) continue
        cursorDay = day
        cursorSlot = slot + 1
        return { date, start: `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}` }
      }
    }
    const fallback = addDays(now, 1)
    return { date: fallback, start: '19:00' }
  }
  const upcoming = assignments
    .filter((item) => item && item.status !== 'done' && /^\d{4}-\d{2}-\d{2}$/.test(String(item.due || '')))
    .sort((a, b) => String(a.due).localeCompare(String(b.due)))[0] || null
  const courseName = upcoming?.course || courses[0]?.name || ''

  const specs = [
    { kind: 'practice', title: `必做 1／3：合上书复述「${name}」的一句话结论，并自己举一个反例`, minutes: 20, day: 0 },
    { kind: 'practice', title: `必做 2／3：不看步骤重做课上例题，每一步写出依据`, minutes: 30, day: 0 },
    { kind: 'practice', title: `必做 3／3：换一个数字做变式题，先检查条件再计算`, minutes: 25, day: 1 },
    { kind: 'homework', title: `课后作业 A（必交）：「${name}」练习 1–3 题，写完整步骤`, minutes: 40, day: 1 },
    { kind: 'homework', title: `课后作业 B（必交）：整理 2 条错题，写清“错在哪一步、为什么”`, minutes: 30, day: 2 },
    { kind: 'recitation', title: `背诵 1：背出「${name}」的核心公式，并逐个解释符号`, minutes: 15, day: 0 },
    { kind: 'recitation', title: `背诵 2：不看笔记说出三个成立条件，再给一个反例`, minutes: 15, day: 2 },
    ...(needsReview ? [{ kind: 'practice', title: `错题重做：把「${name}」这节课的错题重做一遍，写清错在哪一步`, minutes: 20, day: 1 }] : []),
  ]
  const items = specs.map((spec) => {
    const slot = nextSlot(spec.minutes, spec.day)
    return {
      title: spec.title,
      kind: spec.kind,
      due: dateKey(slot.date),
      start: slot.start,
      minutes: spec.minutes,
      course: courseName,
      note: spec.kind === 'homework' ? '必交；不交不进入下一课。' : spec.kind === 'recitation' ? '要出声背，不能只在心里过。' : '先做完再看答案。',
    }
  })
  const planItems = items.map((item) => (item.kind === 'homework'
    ? { kind: 'assignment', title: item.title, course: item.course, due: item.due, status: 'todo', note: `${item.start} 开始 · 约 ${item.minutes} 分钟` }
    : { kind: 'todo', text: `${item.title}（${item.start} · ${item.minutes} 分钟）`, due: item.due }))
  const tomorrow = items.filter((item) => item.due === dateKey(addDays(now, 1))).length
  const note = [
    '这是强制作业，不是建议：三项练习、两项课后作业、两项背诵都必须完成，按下面时间交。',
    '措辞可以严格，但不羞辱：卡住就回看对应小节或重玩实验，再回来做。',
    upcoming ? `已参考现有计划：最近截止「${upcoming.title}」（${upcoming.due}），必做任务优先排在它前面。` : '',
    courses.length ? `已读取 ${courses.length} 门课表并避开上课时段；明天有 ${tomorrow} 项任务。` : '还没有课表数据；接入计划后会按空档自动重排。',
  ].filter(Boolean).join('\n')
  return {
    block: {
      type: 'plan_tasks',
      title: `严格老师：${name}的强制作业与日程`,
      strict: true,
      note,
      items,
    },
    planItems,
    summary: {
      practice: items.filter((item) => item.kind === 'practice').length,
      homework: items.filter((item) => item.kind === 'homework').length,
      recitation: items.filter((item) => item.kind === 'recitation').length,
      courses: courses.length,
      nextDue: items[0]?.due || '',
    },
  }
}






const PROBABILITY_RE = /概率|贝叶斯|bayes|正态|大数|统计|中心极限|分布/i



function simEngineFor(concept) {
  if (isCenterLimit(concept)) return 'clt'
  if (/线性回归|回归分析|regression|\bols\b|拟合|残差/i.test(concept)) return 'regression'
  if (/贝叶斯|bayes|后验|先验|阳性|基础率/i.test(concept)) return 'bayes'
  if (PHYSICS_RE.test(concept)) return 'projectile'
  if (ECONOMICS_RE.test(concept)) return 'model'
  return ''
}

// ------------------------------------------------------------------
// 模态补全
// ------------------------------------------------------------------

/**
 * 先玩再看：把第一个交互实验/游戏提到最前面（结论句、实验库之后）。
 * 不改变块内容，只调整顺序；用户先预测/动手，再读讲解。
 */
export function frontloadExperiment(blocks) {
  const list = Array.isArray(blocks) ? [...blocks] : []
  const head = []
  if (list[0]?.type === 'prose' && list[0].variant === 'summary') head.push(list.shift())
  // 实验库目录不再被顶到最前面当片头：它是一排内置入口，每次开场先甩它，
  // 学生看到的就是"问什么都一样"。要提前的是**这一节自己的**交互块（下面的 game/sim/plot）。
  const order = ['game', 'sim', 'plot']
  let picked = -1
  let pickedType = ''
  for (const type of order) {
    const index = list.findIndex((block) => block.type === type)
    if (index >= 0) { picked = index; pickedType = type; break }
  }
  if (picked < 0) return [...head, ...list]
  const [experiment] = list.splice(picked, 1)
  return [...head, experiment, ...list]
}

/**
 * 生成路径的交互降级（S10）。
 * ------------------------------------------------------------
 * 模型如果点名内置游戏目录（plinko / market_shop / memory / open_2048 …），
 * 本机**不代做**：块丢掉、原因记下、标成缺口，让后面的 repair 步骤去要一个
 * 现写的 code 块。读旧文档时不走这里（generatedFirst=false），旧课程照旧能玩。
 * 返回 { blocks, dropped, needsGenerated, generatedInteraction }。
 */
export function demoteCannedInteractions(blocks, { generatedFirst = false } = {}) {
  const list = Array.isArray(blocks) ? blocks : []
  if (!generatedFirst) {
    return { blocks: list, dropped: [], needsGenerated: false, generatedInteraction: list.some((block) => block?.type === 'game' || block?.type === 'sim' || block?.type === 'code') }
  }
  const dropped = []
  const kept = []
  for (const [index, block] of list.entries()) {
    if (block?.type === 'game' && isBuiltinGameId(block.game)) {
      dropped.push({ index, type: 'game', reason: DROP_BUILTIN_GAME, game: inline(block.game, 40) })
      continue
    }
    kept.push(block)
  }
  const generatedInteraction = kept.some((block) => block?.type === 'code'
    || (block?.type === 'sim' && Array.isArray(block.controls) && block.controls.length > 0))
  return {
    blocks: kept,
    dropped,
    needsGenerated: dropped.length > 0 && !generatedInteraction,
    generatedInteraction,
  }
}

/**
 * 结构整理：只补元信息、控块数、把交互前置，**不生产任何教学内容**。
 * ------------------------------------------------------------
 * 这里以前干的事是「缺哪种块就塞一个内置块」，还会强制把 sim 换成 CLT、
 * 给概率课补 plinko、给经济课补开店游戏——那正是每节课长得一模一样的原因。
 * 现在只整理不编造：真正缺什么，交给 advisory 说出来，由模型或老师决定补不补。
 * generatedFirst（生成路径）时额外做一件事：把模型点名的内置游戏降级成缺口。
 */
function ensureModalities(draft, { concept = '', outline = null, question = '', plan = null, now = new Date(), generatedFirst = false } = {}) {
  let blocks = [...draft.ui.blocks]
  const meta = { ...draft.meta }
  const demoted = demoteCannedInteractions(blocks, { generatedFirst })
  blocks = demoted.blocks
  const initial = validateLesson({ text: draft.text, ui: { ...draft.ui, blocks }, meta })

  // 元信息可以机械补齐：一句话结论来自大纲或已有正文，不是新造的知识点。
  if (!initial.checklist.conclusion) {
    const oneLine = trimOneLine(meta.oneLine || outline?.oneLine || '')
    if (oneLine) {
      meta.oneLine = oneLine
      meta.repaired = [...(Array.isArray(meta.repaired) ? meta.repaired : []), 'oneLine']
    }
  }
  if (!meta.title && outline?.title) meta.title = inline(outline.title, 90)

  blocks = capLessonBlocks(blocks)
  blocks = frontloadExperiment(blocks)
  // 实验只作为「容器建议」透出：模型已经给了 sim/code 就不动，没给也不替它造一个。
  const experiment = pickLessonExperiment(concept, question)
  meta.experiment = {
    engine: experiment.engine,
    labId: experiment.labId,
    title: experiment.title,
    reason: experiment.reason,
    container: experiment.container,
    generated: blocks.some((block) => block?.type === 'sim' || block?.type === 'code'),
    needs: experiment.needs,
    slot: experiment.slot,
    suggested: !blocks.some((block) => block.type === 'sim' || block.type === 'plot' || block.type === 'code'),
  }
  if (generatedFirst || demoted.dropped.length || (Array.isArray(meta.interaction?.dropped) && meta.interaction.dropped.length)) {
    // 分节归一化已经丢过一次内置目录时，这一轮不能再把记录抹掉：
    // 降级课程要还能说清「为什么这一节没有可玩的东西」，否则巡检与用户看到的都是沉默的空壳。
    const inherited = Array.isArray(meta.interaction?.dropped) ? meta.interaction.dropped : []
    const dropped = [...inherited, ...demoted.dropped]
    const needsGenerated = demoted.needsGenerated || (dropped.length > 0 && !demoted.generatedInteraction)
    meta.interaction = {
      generatedFirst,
      dropped,
      needsGenerated,
      generatedInteraction: demoted.generatedInteraction,
      reason: needsGenerated ? GENERATED_INTERACTION_REASON : '',
      retryable: needsGenerated,
    }
    const gaps = [...new Set([...(Array.isArray(meta.generatedGaps) ? meta.generatedGaps : []), ...(needsGenerated ? [GENERATED_INTERACTION_REASON] : [])])]
    if (gaps.length) meta.generatedGaps = gaps
  }
  meta.segments = lessonSegments(blocks)
  return { blocks, meta, repaired: [], advisory: initial.missing }
}


/**
 * 校验并补齐缺失模态（确定性；不调用模型）。
 * 输入可以是 { text, ui }、coisle.ui 文档或块数组。
 *
 * options.generatedFirst = true：这是**生成路径**（模型刚产出的草稿），
 * 内置游戏目录的块会被降级成缺口（见 demoteCannedInteractions）。
 * 默认 false：读已落库的旧文档，块一个不动，照旧渲染（兼容红线）。
 */
export function normalizeLesson(input, options = {}) {
  const opts = options || {}
  const generatedFirst = opts.generatedFirst === true
  const concept = opts.concept || input?.meta?.concept || input?.meta?.lesson?.concept || ''
  const outline = opts.outline || null
  let draft
  if (input && input.meta?.normalized === true && Array.isArray(input.ui?.blocks)) {
    draft = input
  } else {
    draft = prepareDraft(lessonBlocks(input), {
      concept,
      outline,
      oneLine: opts.oneLine || input?.meta?.oneLine || input?.meta?.lesson?.oneLine || '',
      title: opts.title || input?.meta?.title || input?.meta?.lesson?.title || '',
      source: opts.source || input?.meta?.source || 'draft',
      generatedFirst,
    })
  }
  const ensured = ensureModalities(draft, {
    concept,
    outline,
    question: opts.question || '',
    plan: opts.plan || null,
    now: opts.now instanceof Date ? opts.now : new Date(opts.now || Date.now()),
    generatedFirst,
  })
  const text = composeText(ensured.blocks, { title: ensured.meta.title, oneLine: ensured.meta.oneLine })
  const ui = makeDoc(ensured.blocks, {
    concept,
    title: ensured.meta.title,
    oneLine: ensured.meta.oneLine,
  })
  const meta = {
    ...ensured.meta,
    concept,
    generatedFirst,
    chars: countChars(text),
    blocks: ensured.blocks.map((block) => block.type),
    repaired: [
      ...(input?.meta?.normalized === true ? [] : (ensured.meta.repaired || [])),
      ...ensured.repaired,
    ],
    normalized: true,
  }
  const learnerProfile = buildLearnerProfile({ concept, outline, blocks: ensured.blocks })
  const conclusion = buildConclusion({ concept, outline, oneLine: ensured.meta.oneLine })
  meta.learnerProfile = learnerProfile
  meta.conclusion = conclusion
  const report = validateLesson({ text, ui, meta })
  meta.modalities = report.checklist
  meta.missing = report.missing
  ui.meta.lesson.modalities = report.checklist
  ui.meta.lesson.blockCount = ensured.blocks.length
  ui.meta.lesson.segments = ensured.meta.segments
  ui.meta.lesson.segmentSize = LESSON_LIMITS.blocksPerSegment
  ui.meta.lesson.experiment = ensured.meta.experiment
  ui.meta.lesson.interaction = ensured.meta.interaction || null
  ui.meta.lesson.homework = ensured.meta.homework || null
  ui.meta.lesson.learnerProfile = learnerProfile
  ui.meta.lesson.conclusion = conclusion
  return { text, ui, meta }
}

// ------------------------------------------------------------------
// 中心极限定理 · 内置完整课程
// ------------------------------------------------------------------

const CLT_TITLE = '中心极限定理：为什么平均值总会长成钟形'
const CLT_ONE_LINE = '不管原始数据多歪，样本量够大时，样本均值都会排成一座钟形山。'

const CLT_SUMMARY_MD = String.raw`**一句话结论：** 不管原始数据多歪，样本量够大时，样本均值都会排成一座钟形山。

**生活化例子（先算一个真事）：** 掷一枚均匀骰子，点数 $X$ 只能是 1～6，平均 $\mu=3.5$，方差 $\sigma^2=35/12\approx2.92$，标准差 $\sigma\approx1.71$。你一次掷 30 枚，记下平均点数；再掷 30 枚，再记一次……重复 1000 次。大多数平均值会挤在 3.5 附近：偏离超过 $2\times1.71/\sqrt{30}\approx0.62$ 的次数很少。原始点数是“平的”（1～6 各占 1/6），可这些平均值却堆成了中间高、两边低的钟形山。

**为什么反直觉？** 单看一个数据，它可能很偏；但把 $n$ 个数据加起来再平均，大的偏差会被小的偏差抵消，平均值的随机波动只剩原来的 $1/\sqrt n$。注意：变的是“平均值”的分布，不是骰子本身。`

const CLT_FORMAL_MD = String.raw`## 把话说明白：公式与符号

设 $X_1,X_2,\dots,X_n$ 相互独立、同分布，均值 $\mu$，方差 $\sigma^2$（要求 $0<\sigma^2<\infty$）。样本均值记作

$$\bar X_n=\frac{1}{n}\sum_{i=1}^{n}X_i$$

先算两个不需要正态假设的事实：

$$E[\bar X_n]=\mu,\qquad \operatorname{Var}(\bar X_n)=\frac{\sigma^2}{n}$$

所以样本均值的标准差——也就是标准误——是 $\sigma/\sqrt n$。中心极限定理进一步说：当 $n$ 足够大，

$$Z_n=\frac{\bar X_n-\mu}{\sigma/\sqrt n}\ \xrightarrow{\ d\ }\ N(0,1)$$

最常用的简写是

$$Z=\frac{\bar X-\mu}{\sigma/\sqrt n}$$

其中 $\bar X$ 就是 $\bar X_n$，$n$ 是样本量。

**每个符号在说什么：**
- $X_i$：第 $i$ 个观测值；$\mu$：总体均值；$\sigma$：总体标准差。
- $\bar X_n$：$n$ 个观测的平均值。它本身也是随机的——换一批样本就换一个值。
- $\sigma/\sqrt n$：标准误，衡量“平均值还能晃多厉害”。$n$ 越大，它越小。
- $Z_n$：把平均值标准化后的分数：先减中心 $\mu$，再除以标准误。
- $N(0,1)$：标准正态分布，均值 0、标准差 1。
- $\xrightarrow{d}$：依分布收敛。不是说每个 $\bar X_n$ 都等于正态，而是说 $\bar X_n$ 的分布形状越来越像正态。

**推导主线（看懂这条线就够了）：**
1. 令 $Y_i=(X_i-\mu)/\sigma$，则 $E[Y_i]=0$、$E[Y_i^2]=1$，且 $Z_n=\frac{1}{\sqrt n}\sum_{i=1}^{n}Y_i$。
2. 设 $Y$ 的特征函数为 $\varphi_Y(t)=E[e^{itY}]$（可以把它理解成“把整个分布编码成一个函数”的工具；它唯一决定分布）。独立随机变量相加，特征函数相乘，所以
$$\varphi_{Z_n}(t)=\left[\varphi_Y\!\left(\frac{t}{\sqrt n}\right)\right]^n$$
3. 在 0 附近展开：$\varphi_Y(u)=1-\frac{u^2}{2}+o(u^2)$，代入 $u=t/\sqrt n$，得
$$\varphi_{Z_n}(t)=\left(1-\frac{t^2}{2n}+o\!\left(\frac{1}{n}\right)\right)^n\longrightarrow e^{-t^2/2}$$
4. 而 $e^{-t^2/2}$ 正是 $N(0,1)$ 的特征函数。特征函数唯一决定分布，于是 $Z_n$ 依分布收敛到标准正态。

**一句话：** 标准化后的平均值，特征函数被“乘方”逼成了 $e^{-t^2/2}$，所以钟形山必然出现。`

const CLT_COUNTER_MD = String.raw`## 什么时候不灵：边界与常见误解

1. **“原始数据会变成正态”——错。** 变正态的是样本均值 $\bar X_n$ 的分布，原始数据仍是原来的形状。$n$ 再大，单个骰子也不会掷出 3.7 点。
2. **方差必须有限。** 柯西分布没有有限的方差和均值，取平均不会收敛到正态；把 $n$ 加大，直方图依旧又宽又野。
3. **独立性不能丢。** 如果样本彼此强相关（同一天同一批产品、时间序列的相邻点），有效样本量会缩水，$\sigma/\sqrt n$ 会低估真实波动。
4. **$n$ 要“足够大”，但多大取决于原分布有多偏。** 接近对称的分布，$n=10$ 可能就够；极端偏态或重尾，可能要几百上千。没有万能的 $n\ge30$ 魔法数字。
5. **不是所有统计量都正态。** 中心极限定理说的是样本均值（以及可写成独立和的东西）；样本最大值、重尾下的样本中位数，不服从这套近似。`

// 分步讲解（v10.2：每块 ≤2 步、每步带一个动作；总步数 ≥3）
const CLT_STEPS_A = [
  {
    title: '读题，写下已知',
    md: String.raw`灯泡寿命均值 $\mu=1000$ 小时，标准差 $\sigma=200$ 小时，样本量 $n=64$。问题：样本均值落在 $980\sim1020$ 小时的概率。**为什么先写已知：** 中心极限定理只认 $\mu$、$\sigma$、$n$ 三个量，先摆出来才不会代错。`,
    action: '拿笔记下 μ=1000、σ=200、n=64，再画一条横轴，标出 1000 的位置。',
  },
  {
    title: '算标准误',
    md: String.raw`$$\sigma_{\bar X}=\frac{\sigma}{\sqrt n}=\frac{200}{\sqrt{64}}=\frac{200}{8}=25\ \text{小时}$$ **为什么除以 $\sqrt n$：** 平均会把 n 个独立波动部分抵消，波动缩到原来的 $1/\sqrt n$；n 翻四倍，标准误才减半。`,
    action: '用计算器算 200÷√64，把结果 25 记在横轴的 ±25 处。',
  },
]

const CLT_STEPS_B = [
  {
    title: '标准化，查正态表',
    md: String.raw`上下限离均值都是 $20$，所以 $z=20/25=0.8$。$$P(-0.8<Z<0.8)=2\Phi(0.8)-1\approx2\times0.7881-1=0.5762$$ **为什么可以查正态表：** $n=64$ 足够大，中心极限定理说 $\bar X$ 近似正态。`,
    action: '把 980 和 1020 分别换成 z 分数 0.8，查表并把 0.5762 写下来。',
  },
  {
    title: '换 n=256 再验一次',
    md: String.raw`$\sigma/\sqrt{256}=200/16=12.5$，$z=20/12.5=1.6$，概率 $=2\Phi(1.6)-1\approx0.8904$。**为什么概率变大：** 样本量翻四倍，标准误减半；同样的 $\pm20$ 窗口相当于更大的 z，盖住更多钟形面积。`,
    action: '把 n 改成 256 重算一遍，比较概率是不是变大了；顺手在横轴上把新尺子画出来。',
  },
]

// 开门小狗题：很简单，只用来暖暖手。
const CLT_PUPPY_QUIZ = [
  {
    question: '一枚均匀骰子，点数平均是多少？',
    options: [
      { text: '3.5', correct: true, feedback: '对，(1+2+3+4+5+6)/6 = 3.5。' },
      { text: '3', correct: false, feedback: '接近，但要平均 6 个点数，(1+…+6)/6=3.5。' },
      { text: '6', correct: false, feedback: '6 只是最大点数，不是平均。' },
      { text: '1', correct: false, feedback: '1 只是最小点数。' },
    ],
  },
  {
    question: '掷 30 枚骰子取一次平均，这个平均值会落在哪里附近？',
    options: [
      { text: '3.5 附近', correct: true, feedback: '对：平均值始终在总体均值 3.5 附近打转。' },
      { text: '每 10 次都完全一样', correct: false, feedback: '平均值还是会随机起伏，只是幅度变小。' },
      { text: '也在 1 到 6 里均匀分布', correct: false, feedback: '单枚骰子才均匀；30 枚的平均会“挤”在中间。' },
      { text: '永远等于 3.5', correct: false, feedback: '它会靠近 3.5，但不会次次都正好是 3.5。' },
    ],
  },
]

const CLT_QUIZ = [
  {
    question: '中心极限定理直接保证的是什么？',
    options: [
      { text: '原始数据会变成正态分布', correct: false, feedback: '原始数据的形状不变；变的是样本均值的分布。' },
      { text: '样本量足够大时，样本均值的分布近似正态', correct: true, feedback: '对：中心是 μ，尺度是标准误 σ/√n。' },
      { text: '样本均值一定等于总体均值', correct: false, feedback: '样本均值仍然随机，只是围绕 μ 波动。' },
      { text: '任何统计量都会近似正态', correct: false, feedback: '只有样本均值这类“独立和”统计量才满足这套结论。' },
    ],
  },
  {
    question: '总体标准差 σ=10，样本量 n=100。样本均值的标准误是多少？',
    options: [
      { text: '10', correct: false, feedback: '那是单个观测的标准差；取平均会把波动压小。' },
      { text: '1', correct: true, feedback: 'σ/√n = 10/10 = 1。' },
      { text: '0.1', correct: false, feedback: '这是 n=10000 时的量级。' },
      { text: '0.01', correct: false, feedback: '再除以 10 才到这个量级。' },
    ],
  },
  {
    question: '下面哪种情况最可能让中心极限定理的正态近似失效？',
    options: [
      { text: '独立同分布、方差有限，n=50', correct: false, feedback: '这正是中心极限定理最舒服的场景。' },
      { text: '重尾到方差无穷（例如柯西分布）', correct: true, feedback: '方差无穷时，标准误没有定义，正态近似失效。' },
      { text: '均匀分布，n=50', correct: false, feedback: '均匀分布方差有限，n=50 时近似通常很好。' },
      { text: '对称分布，n=200', correct: false, feedback: '对称且方差有限时，收敛通常更快。' },
    ],
  },
]

const CLT_MINDMAP = {
  title: '中心极限定理',
  children: [
    {
      title: '是什么',
      children: [
        { title: '样本均值的分布' },
        { title: 'n 大时趋近正态' },
        { title: '中心 μ、尺度 σ/√n' },
      ],
    },
    {
      title: '为什么成立',
      children: [
        { title: '独立波动相互抵消' },
        { title: '标准误 σ/√n' },
        { title: '特征函数 → e^(-t²/2)' },
      ],
    },
    {
      title: '怎么用',
      children: [
        { title: '估计概率' },
        { title: '构造置信区间' },
        { title: '假设检验' },
      ],
    },
    {
      title: '什么时候不灵',
      children: [
        { title: '方差无穷 / 柯西' },
        { title: '样本强相关' },
        { title: 'n 不够大或原分布极偏' },
      ],
    },
    {
      title: '常见误解',
      children: [
        { title: '原始数据会变正态 ×' },
        { title: '任何统计量都正态 ×' },
      ],
    },
  ],
}

const CLT_GAME = [
  { a: '样本均值', b: '每次取 n 个数据求平均' },
  { a: '标准误', b: 'σ/√n，衡量平均值的波动' },
  { a: '总体均值 μ', b: '钟形山的中心' },
  { a: '正态近似', b: 'n 大时样本均值的分布形状' },
  { a: '方差有限', b: '中心极限定理成立的关键前提' },
  { a: '柯西分布', b: '方差无穷、让 CLT 失效的反例' },
]


// ------------------------------------------------------------------
// 通用兜底课程
// ------------------------------------------------------------------


/**
 * 无模型也能直接上线的完整课程。对「中心极限定理」为高质量内置课程。
 */
/**
 * 降级说明（不编造内容）。
 * ------------------------------------------------------------
 * 这里以前会在没有模型时直接拼一整节「内置课程」：一句话结论、生活例子、
 * 分步例题、plinko、结尾四件套全都预先写好。用户看到的是一节完整的课，
 * 实际什么都没发生——那是假账。现在只如实说明原因，并把学习者库里
 * 已有的真实材料交给他，同时给出可执行的重试出口。
 */
export function buildLessonFallback(concept, options = {}) {
  const topicCandidate = normalizeConcept(concept) || inline(concept, 60) || '这个概念'
  const topic = usableConcept(topicCandidate) ? topicCandidate : '这个概念'
  const reason = inline(options.reason || (options.callModel ? 'model_failed' : 'no_model'), 40)
  const reasonText = reason === 'no_model'
    ? '还没有可用的模型配置，这一节没法现生成。'
    : reason === 'model_disabled'
      ? '这次请求没有启用模型，这一节没法现生成。'
      : '模型这一节没跑成功（超时、额度或返回格式问题），这一节没法现生成。'
  const materials = (Array.isArray(options.materials) ? options.materials : [])
    .filter((item) => item && (item.title || item.path))
    .slice(0, 6)
    .map((item) => ({
      title: inline(item.title || item.path, 120),
      path: inline(item.path, 200),
      excerpt: inline(item.excerpt || item.content, 260),
    }))
  const blocks = [
    {
      type: 'prose',
      variant: 'summary',
      title: '这一节没有生成',
      md: [
        `**${topic}** —— ${reasonText}`,
        '',
        '我不会用预先写好的模板冒充现生成的课：那样你看到的是一份看起来完整、实际上没有针对你的内容的东西。',
        '',
        '可以做的事：',
        '1. 在设置里确认模型可用（或换一个配置），然后说「重新讲 <概念>」；',
        '2. 先做一次小测，我用你的作答决定下一节怎么讲；',
        '3. 如果你库里已经有相关材料，我先基于它们讲，而不是凭空编。',
      ].join('\n'),
    },
    ...(materials.length ? [{
      type: 'prose',
      variant: 'formal',
      title: '你库里已有的相关材料',
      md: materials.map((item) => `- **${item.title}**${item.path ? `（${item.path}）` : ''}${item.excerpt ? `\n  ${item.excerpt}` : ''}`).join('\n'),
    }, {
      type: 'review_note',
      items: materials.slice(0, 4).map((item) => ({ k: inline(item.title, 60), v: '来自你自己的库，可直接展开细看' })),
    }] : []),
  ]
  const lesson = normalizeLesson({
    text: '',
    ui: { protocol: UI_PROTOCOL, meta: { fallbackText: reasonText }, blocks },
    meta: { concept: topic, title: `${topic}：这一节还没生成`, oneLine: '缺模型或未跑成，如实说明，不塞模板课' },
  }, {
    concept: topic,
    title: `${topic}：这一节还没生成`,
    oneLine: '缺模型或未跑成，如实说明，不塞模板课',
    source: 'degraded',
    question: options.question || '',
    plan: options.plan || null,
    now: options.now instanceof Date ? options.now : new Date(options.now || Date.now()),
    generatedFirst: true,
  })
  lesson.meta.source = 'degraded'
  lesson.meta.reason = reason
  lesson.meta.retryable = true
  lesson.meta.materials = materials.length
  return lesson
}

// ------------------------------------------------------------------
// 模型两段式生成
// ------------------------------------------------------------------

/** 推理型模型常先写思考再给 JSON：先剥 ```、再取第一个 { 到最后一个 }。 */
function parseLooseJson(raw) {
  const text = String(raw ?? '')
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = fenced ? fenced[1] : text
  try { const value = JSON.parse(body.trim()); if (value && typeof value === 'object' && !Array.isArray(value)) return value } catch { /* 继续尝试截取 */ }
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { const value = JSON.parse(body.slice(start, end + 1)); if (value && typeof value === 'object' && !Array.isArray(value)) return value } catch { /* 放弃 */ }
  }
  return null
}

async function callJsonWithRetry(callModel, payload, { label = 'lesson', timeoutMs = 45000, retries = 1, accept = (json) => Boolean(json) } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const raw = await withTimeout(callModel(payload), timeoutMs, label)
      // 推理型模型会先写思考再给 JSON，严格解析经常失手；宽容解析对所有调用生效
      const json = parseLooseJson(String(raw ?? '')) ?? extractJson(String(raw ?? ''))
      if (accept(json)) return json
      lastError = new Error(`${label}_invalid_json`)
    } catch (error) {
      lastError = error
    }
    if (attempt < retries) await delay(120)
  }
  throw lastError || new Error(`${label}_failed`)
}

function defaultChapters(concept) {
  const experiment = simEngineFor(concept) ? 'sim' : 'plot'
  return [
    { id: 'c1', title: '先建立直觉', goal: '用生活例子说清它在干什么', blocks: ['prose', 'svg'] },
    { id: 'c2', title: '公式与推导', goal: '看懂公式并知道每个符号', blocks: ['prose'] },
    { id: 'c3', title: '动手实验', goal: '先预测再观察变化', blocks: ['prose', experiment] },
    { id: 'c4', title: '分步例题', goal: '能独立做一道题', blocks: ['steps'] },
    { id: 'c5', title: '边界与误解', goal: '知道什么时候不成立', blocks: ['prose'] },
  ]
}

function normalizeOutline(raw, concept) {
  const wrapped = raw && typeof raw === 'object' && (raw.outline || raw.lesson)
  const source = wrapped && typeof wrapped === 'object' ? wrapped : (raw && typeof raw === 'object' ? raw : {})
  const chapters = (Array.isArray(source.chapters) ? source.chapters : [])
    .slice(0, 6)
    .map((chapter, index) => ({
      id: inline(chapter?.id, 40) || `c${index + 1}`,
      title: inline(chapter?.title, 80) || `第 ${index + 1} 章`,
      goal: inline(chapter?.goal, 200),
      blocks: (Array.isArray(chapter?.blocks) ? chapter.blocks : [])
        .filter((block) => SECTION_BLOCK_TYPES.has(block))
        .slice(0, 4),
    }))
    .filter((chapter) => chapter.title)
  const mindmap = source.mindmap && typeof source.mindmap === 'object' ? source.mindmap : null
  const gamePairs = (Array.isArray(source.gamePairs) ? source.gamePairs : [])
    .map((pair) => ({ a: inline(pair?.a, 120), b: inline(pair?.b, 120) }))
    .filter((pair) => pair.a && pair.b)
    .slice(0, 8)
  return {
    title: inline(source.title, 90),
    oneLine: trimOneLine(source.oneLine),
    audience: inline(source.audience, 200),
    chapters: chapters.length ? chapters : defaultChapters(concept),
    example: blockText(source.example, 1200),
    keyFormulas: (Array.isArray(source.keyFormulas) ? source.keyFormulas : []).map((item) => blockText(item, 600)).filter(Boolean).slice(0, 6),
    misconceptions: (Array.isArray(source.misconceptions) ? source.misconceptions : []).map((item) => inline(item, 220)).filter(Boolean).slice(0, 6),
    quiz: outlineQuizItems(source),
    mindmap,
    gamePairs,
    simEngine: ENGINE_NAMES.has(source.simEngine) ? source.simEngine : '',
    videoSuggestion: source.videoSuggestion && typeof source.videoSuggestion === 'object' ? source.videoSuggestion : null,
  }
}

/** 输出上限是我们自己的策略（不是平台限制）：允许请求覆盖，但夹在 512..16000。 */
function outputTokens(value, fallback) {
  const num = Number(value)
  return Number.isFinite(num) ? Math.max(512, Math.min(16000, Math.round(num))) : fallback
}

async function generateOutline({ concept, question, context, callModel, learnerBrief = '', timeoutMs = 30000, arc = 'balanced', support = null, maxTokens = null }) {
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildOutlinePrompt({ concept, question, context, learnerBrief, arc, support }) }],
    temperature: 0.5,
    maxTokens: outputTokens(maxTokens, 8000),
  }, {
    label: 'lesson_outline',
    timeoutMs,
    retries: 1,
    accept: (value) => Boolean(value) && typeof value === 'object',
  })
  return normalizeOutline(json, concept)
}

async function generateSection({ concept, outline, chapter, index, total, callModel, timeoutMs = 30000, learnerBrief = '', affect = null, arc = 'balanced', support = null, maxTokens = null }) {
  const accept = (json) => {
    const payload = json?.chapter && typeof json.chapter === 'object' ? json.chapter : json
    const blocks = Array.isArray(payload?.blocks) ? payload.blocks : Array.isArray(payload) ? payload : []
    return blocks.length > 0
  }
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildSectionPrompt({ concept, outline, chapter, index, total, learnerBrief, affect, arc, support }) }],
    temperature: 0.5,
    maxTokens: outputTokens(maxTokens, 8000),
  }, { label: `lesson_section_${index + 1}`, timeoutMs, retries: 1, accept })
  const payload = json?.chapter && typeof json.chapter === 'object' ? json.chapter : json
  const blocks = Array.isArray(payload?.blocks) ? payload.blocks : Array.isArray(payload) ? payload : []
  return blocks.filter((block) => block && typeof block === 'object').slice(0, 4)
}

async function repairLesson({ concept, missing, outline, draft, callModel, timeoutMs = 25000 }) {
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildRepairPrompt({ concept, missing, outline, draft }) }],
    temperature: 0.4,
    maxTokens: 2200,
  }, {
    label: 'lesson_repair',
    timeoutMs,
    retries: 1,
    accept: (value) => Boolean(value) && (Array.isArray(value.blocks) || Array.isArray(value)),
  })
  const blocks = Array.isArray(json?.blocks) ? json.blocks : Array.isArray(json) ? json : []
  return blocks.filter((block) => block && typeof block === 'object').slice(0, 8)
}

async function rewriteLesson({ concept, question, draftText, callModel, timeoutMs = 45000 }) {
  const payloadOf = (json) => (json?.lesson && typeof json.lesson === 'object'
    ? json.lesson
    : json?.outline && typeof json.outline === 'object' ? json.outline : json)
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildRewritePrompt({ concept, question, draftText }) }],
    temperature: 0.6,
    maxTokens: 3600,
  }, {
    label: 'lesson_rewrite',
    timeoutMs,
    retries: 1,
    accept: (value) => {
      const payload = payloadOf(value)
      return Array.isArray(payload?.blocks) && payload.blocks.length > 0 || Array.isArray(payload)
    },
  })
  const payload = payloadOf(json)
  const blocks = Array.isArray(payload?.blocks) ? payload.blocks : Array.isArray(payload) ? payload : []
  return {
    blocks: blocks.filter((block) => block && typeof block === 'object').slice(0, 12),
    title: inline(payload?.title, 90),
    oneLine: trimOneLine(payload?.oneLine),
  }
}

/** 从传入的上下文里取出学习者真实存在的材料，用于降级时引用而不是编造。 */
function materialsFromContext(context) {
  const list = Array.isArray(context) ? context : (Array.isArray(context?.notes) ? context.notes : [])
  return list.slice(0, 6).map((item) => ({
    title: inline(item?.title || item?.name || item?.path, 120),
    path: inline(item?.path, 200),
    excerpt: inline(item?.excerpt || item?.content, 260),
  })).filter((item) => item.title || item.excerpt)
}

function qualityOf(lesson) {
  const report = validateLesson(lesson)
  const chars = countChars(lesson.text)
  // 质量门只看「能不能成一节课」：有结论、有足够正文、有主动回忆或例子。
  // 不再要求必须同时出现公式+分步+实验，否则模型会被迫写成同一种结构。
  const ok = report.ok && chars >= 800
  return { ok, chars, report }
}

function profileSnapshot(profile) {
  if (!profile || typeof profile !== 'object') return null
  return { name: inline(profile.name, 80), model: inline(profile.model, 80) }
}

/**
 * 生成一节完整课程。没有可用模型时直接返回 fallback。
 */
export async function buildLesson({
  concept = '',
  question = '',
  context = '',
  callModel = null,
  useModel = true,
  profile = null,
  plan = null,
  now = new Date(),
  learnerBrief = '',
  learnerState = null,
  // 导演算出的情绪状态。以前它只到前端就被丢弃，正文生成从没看过它，
  // 所以"讲得没人味"不是措辞问题，是这条线根本没接上。
  affect = null,
  // 学生在界面上点名的讲法；空字符串表示交给数据自动选
  preferredArc = '',
  // 输出上限（聊天 1200 / 均衡 4096 / 满血 8192），由模式决定，可被请求覆盖
  maxTokens = null,
} = {}) {
  const asked = inline(question, 800)
  const contextText = typeof context === 'string'
    ? context
    : context && typeof context === 'object' ? JSON.stringify(context).slice(0, 3000) : ''
  const explicitTopic = normalizeConcept(concept)
  const askedTopic = extractConcept(asked)
  const topic = (usableConcept(explicitTopic) && !GENERIC_SUBJECT_RE.test(explicitTopic))
    ? explicitTopic
    : (usableConcept(askedTopic) ? askedTopic : (usableConcept(explicitTopic) ? explicitTopic : '这个概念'))
  // 同一道题按问题类型/情绪走不同路线，避免"每节课一个骨架"
  const arc = chooseLessonArc({ question: asked, affect, plan, learner: learnerState, preferred: preferredArc })

  /*
   * 教学起点必须来自真实学情，而不是默认"从零讲"：
   *  - 没有这个概念的作答记录 → 先诊断（diagnostic），别假装知道他会什么
   *  - 前置概念没掌握 → 先补前置两分钟，再讲正题
   *  - 有分面数据 → 练习必须打他最弱的那一面
   * 这三条都是"像老师"与"像搜索"的分界线，且全部只用已有账本，不新增数据源。
   */
  const stateConcept = (Array.isArray(learnerState?.concepts) ? learnerState.concepts : [])
    .find((item) => item.name === topic || item.id === topic) || null
  const weakPrereq = (Array.isArray(stateConcept?.prerequisites) ? stateConcept.prerequisites : [])
    .map((id) => (Array.isArray(learnerState?.concepts) ? learnerState.concepts : []).find((item) => item.id === id))
    .filter((item) => item && Number(item.attempts) >= 2 && Number(item.mastery) < 0.5)[0] || null
  const facetEntry = stateConcept?.facets && typeof stateConcept.facets === 'object'
    ? Object.entries(stateConcept.facets)
        .filter(([, value]) => Number.isFinite(Number(value)))
        .sort((a, b) => Number(a[1]) - Number(b[1]))[0]
    : null
  const support = {
    diagnoseFirst: !stateConcept || Number(stateConcept.attempts) < 1,
    prereq: weakPrereq?.name || '',
    weakFacet: facetEntry ? String(facetEntry[0]).slice(0, 40) : '',
  }
  const canModel = useModel !== false && typeof callModel === 'function'

  if (!canModel) {
    const earlyReason = typeof callModel === 'function' ? 'model_disabled' : 'no_model'
    const fallback = buildLessonFallback(topic, { question: asked, plan, now, reason: earlyReason, materials: materialsFromContext(context) })
    fallback.meta.reason = earlyReason
    fallback.meta.model = profileSnapshot(profile)
    return fallback
  }

  const stages = { outline: false, chapters: 0, sections: 0, rewrite: false, repair: false }
  // 模型轮次总预算必须留在云端 55 秒上限内：留 10 秒给组装与落库，
  // 超预算的章节直接跳过，交付已生成的部分而不是整单失败。
  /*
   * 平台 60 秒硬顶，实测 502 出现在 53.6 秒。之前的 40 秒预算仍会顶到线，
   * 因为组装/核验/回传还要十几秒。现在生成阶段只给 26 秒：
   * 宁可少生成一两节，也不能再把整节课丢给 502——那才是用户真正拿不到东西的原因。
   */
  const deadline = Date.now() + 34000
  const left = () => Math.max(0, deadline - Date.now())
  try {
    const outline = await generateOutline({
      concept: topic,
      question: asked,
      context: contextText,
      callModel,
      learnerBrief,
      arc,
      support,
      // 大纲是一次大调用，实测 qwen-plus 需要 15–30 秒；给足，后面章节按剩余时间决定要不要跑
      timeoutMs: Math.max(8000, Math.min(45000, left())),
    })
    stages.outline = true
    const chapters = outline.chapters.slice(0, 6)
    stages.chapters = chapters.length
    /*
     * 章节必须并发生成。串行时每章一次模型调用（每次上限 30 秒），
     * 三章就会顶穿平台的 60 秒硬顶——生产日志里就是
     * `POST /api/teach/lesson → 502 · 53608ms`，前端只好退回纯文本聊天，
     * 于是"讲得跟豆包一样、实验一个都不出来"。
     * 并发 3 路 + 单章 22 秒上限：最坏两轮，仍在 60 秒内，并且按章节顺序拼回去。
     */
    const sectionResults = new Array(chapters.length).fill(null)
    let sectionCursor = 0
    const SECTION_CONCURRENCY = 3
    const sectionWorkers = Array.from({ length: Math.min(SECTION_CONCURRENCY, chapters.length) }, async () => {
      for (;;) {
        const index = sectionCursor
        sectionCursor += 1
        if (index >= chapters.length) return
        if (left() < 9000) { sectionResults[index] = []; continue }
        try {
          const blocks = await generateSection({
            concept: topic,
            outline,
            chapter: chapters[index],
            index,
            total: chapters.length,
            callModel,
            timeoutMs: Math.max(6000, Math.min(40000, left() - 3000)),
            learnerBrief,
            affect,
            arc,
            support,
            maxTokens,
          })
          sectionResults[index] = blocks
          stages.sections += 1
        } catch {
          // 单章失败不拖垮整节课；后面的硬校验会补。
          sectionResults[index] = []
        }
      }
    })
    await Promise.all(sectionWorkers)
    const rawBlocks = sectionResults.flat().filter(Boolean)
    if (!rawBlocks.length) {
      // 分节全失败时，至少别浪费掉已经拿到的大纲：用它做确定性课程。
      const recovered = normalizeLesson({
        text: '',
        ui: { protocol: UI_PROTOCOL, blocks: [] },
        meta: { concept: topic, title: outline.title, oneLine: outline.oneLine },
      }, {
        concept: topic,
        outline,
        question: asked,
        plan,
        now,
        title: outline.title,
        oneLine: outline.oneLine,
        source: 'model',
        generatedFirst: true,
      })
      recovered.meta.stages = stages
      recovered.meta.source = 'hybrid'
      recovered.meta.reason = 'sections_failed_outline_recovered'
      recovered.meta.model = profileSnapshot(profile)
      if (!qualityOf(recovered).ok) {
        const fallback = buildLessonFallback(topic, { question: asked, plan, now, reason: 'outline_recovery_quality_gate', materials: materialsFromContext(context) })
        fallback.meta.stages = stages
        fallback.meta.reason = 'outline_recovery_quality_gate'
        fallback.meta.model = profileSnapshot(profile)
        return fallback
      }
      return recovered
    }

    let draft = prepareDraft(rawBlocks, {
      concept: topic,
      outline,
      source: 'model',
      generatedFirst: true,
    })

    // 质量门：正文太短或缺公式/例题/实验 → 重写一次。
    if (!qualityOf(draft).ok && left() > 12000) {
      try {
        const rewritten = await rewriteLesson({
          concept: topic,
          question: asked,
          draftText: draft.text,
          callModel,
          timeoutMs: Math.max(5000, Math.min(45000, left() - 4000)),
        })
        if (rewritten.blocks.length) {
          draft = prepareDraft(rewritten.blocks, {
            concept: topic,
            outline,
            title: rewritten.title || outline.title,
            oneLine: rewritten.oneLine || outline.oneLine,
            source: 'model',
            generatedFirst: true,
          })
          stages.rewrite = true
        }
      } catch {
        // 重写失败就继续走补全。
      }
    }

    // 模型补缺一次（只补缺的块）。
    let before = validateLesson(draft)
    const missingBefore = [...before.missing]
    // 内置游戏被降级成缺口时，也走这一步：不是本机补一个能玩的内置游戏，
    // 而是把"这一格还空着"的确切原因回给模型，让它现写 code 块。
    const interactionGap = Boolean(draft.meta.interaction?.needsGenerated) || (draft.meta.generatedGaps || []).includes(GENERATED_INTERACTION_REASON)
    if ((!before.ok || interactionGap) && left() > 8000) {
      try {
        const extra = await repairLesson({
          concept: topic,
          missing: interactionGap && !before.missing.includes('game') ? [...before.missing, 'game'] : before.missing,
          outline,
          draft: draft.text,
          callModel,
          timeoutMs: Math.max(5000, Math.min(25000, left() - 3000)),
        })
        if (extra.length) {
          const normalizedExtra = normalizeRawBlocks(extra, { generatedFirst: true }).blocks
          draft = prepareDraft([...draft.ui.blocks, ...normalizedExtra], {
            concept: topic,
            outline,
            title: draft.meta.title,
            oneLine: draft.meta.oneLine,
            source: 'model',
            generatedFirst: true,
          })
          stages.repair = true
        }
      } catch {
        // 补块失败，交给确定性兜底。
      }
    }
    before = validateLesson(draft)

    // 结构整理：块数、顺序、元信息（不产内容）。
    const final = normalizeLesson(draft, {
      concept: topic,
      outline,
      question: asked,
      plan,
      now,
      title: draft.meta.title,
      oneLine: draft.meta.oneLine,
      source: 'model',
      generatedFirst: true,
    })
    final.meta.stages = stages
    final.meta.missingBefore = missingBefore
    final.meta.model = profileSnapshot(profile)
    final.meta.quality = qualityOf(final)

    if (!final.meta.quality.ok) {
      const fallback = buildLessonFallback(topic, { question: asked, plan, now, reason: 'quality_gate', materials: materialsFromContext(context) })
      fallback.meta.stages = stages
      fallback.meta.reason = 'quality_gate'
      fallback.meta.model = profileSnapshot(profile)
      // 质量门不过而退回降级课程时，模型点过内置游戏这件事不能跟着被抹掉：
      // 缺口与可重试标记必须留在 meta 里，前端才拿得到重写的理由。
      const carried = [...new Set([
        ...(Array.isArray(final.meta.generatedGaps) ? final.meta.generatedGaps : []),
        ...(final.meta.interaction?.needsGenerated ? [GENERATED_INTERACTION_REASON] : []),
      ])]
      if (carried.length) {
        fallback.meta.generatedGaps = [...new Set([...(final.meta.generatedGaps || []), ...carried])]
        fallback.meta.degraded = [...new Set([...(final.meta.degraded || []), ...carried])]
        fallback.meta.retryable = true
        fallback.meta.interaction = final.meta.interaction
      }
      return fallback
    }

    final.meta.source = stages.rewrite || stages.repair || final.meta.repaired.length ? 'hybrid' : 'model'
    final.meta.reason = ''
    // S10：模型只点名了内置游戏目录、没有现写出交互时，本机不代做也不谎报交付：
    // 交已生成的部分 + 说清缺哪一格 + 保持可重试（retryable/缺口都在 meta 里）。
    const finalInteractionGap = Boolean(final.meta.interaction?.needsGenerated)
      || (final.meta.generatedGaps || []).includes(GENERATED_INTERACTION_REASON)
    if (finalInteractionGap) {
      final.meta.degraded = [...new Set([
        ...(Array.isArray(final.meta.degraded) ? final.meta.degraded : []),
        GENERATED_INTERACTION_REASON,
      ])]
      final.meta.reason = GENERATED_INTERACTION_REASON
      final.meta.retryable = true
      final.meta.interaction = {
        ...(final.meta.interaction || {}),
        needsGenerated: true,
        retryable: true,
        reason: GENERATED_INTERACTION_REASON,
      }
    }
    // qualityOf 里有 report，避免把大对象塞进 meta。
    delete final.meta.quality.report
    return final
  } catch (error) {
    /*
     * 以前这里把任何模型失败都抛成 502——今天所有"讲解一直失败"的根因就是这个：
     * 大纲一次调用超过上限（lesson_outline_timeout），整节课变 502，前端只好退回普通聊天。
     * 现在改为**降级交付**：返回内置的确定性课程（有结构、有题、有收口），
     * 并如实标出原因与阶段，让学生至少拿到一节课；模型恢复后再自动走完整路径。
     */
    const reason = inline(error?.message || error, 120) || 'lesson_model_failed'
    const fallback = buildLessonFallback(topic, { question: asked, plan, now, reason })
    fallback.meta.stages = stages
    fallback.meta.reason = 'model_failed_served_fallback'
    fallback.meta.model = profileSnapshot(profile)
    fallback.meta.failure = reason
    return fallback
  }
}

/**
 * 视频真实性核验：模型给的 BV 号/链接必须由视频站自己确认存在，且标题与要讲的概念对得上。
 * 核验不了就降级成「去 B 站/YouTube 搜索」链接，而不是留一个可能根本不存在或文不对题的播放器。
 * verify 由调用方注入（云端/本地传 videoMeta），传空则跳过——保证纯函数测试不碰网络。
 */
/*
 * 分段执行：一节课不再塞进一次 HTTP 请求。
 * 平台单请求硬顶 ~60 秒，而"推演 + 多章 + 组装"可能几分钟。
 *   plan     推演：学生心理 / 已知与缺口 / 路线 / 需要哪些专家与验收标准
 *   outline  大纲：章标题、目标、建议块
 *   section  单章：一次只写一章（前端可并行发起 2–3 个）
 *   assemble 组装：把已拿到的块拼成课程文档
 * 每步独立超时、独立重试；任何一步失败都不把整节课变成 502。
 */
export async function lessonPlan({ concept = '', question = '', callModel = null, learnerBrief = '', affect = null, plan = null, preferredArc = '', timeoutMs = 22000, maxTokens = null } = {}) {
  const arc = chooseLessonArc({ question, affect, plan, preferred: preferredArc })
  if (typeof callModel !== 'function') return { arc, plan: null, degraded: true, reason: 'no_model' }
  const prompt = [
    `要讲的概念：${String(concept || question).slice(0, 120)}`,
    question ? `学习者原话：${String(question).slice(0, 400)}` : '',
    learnerBrief ? `真实学情（来自作答记录，不要当标签、不要编造）：${String(learnerBrief).slice(0, 700)}` : '',
    arcBrief(arc),
    '',
    '先推演，不要开始讲课。只输出一个**紧凑**的 JSON（每个字段一句话，不要展开）：',
    '{ "psych": "学生此刻的心理与卡点", "gaps": ["他还缺什么（最多两条）"],',
    '  "misconception": "最可能的误解", "goal": "这节课只解决的一件事",',
    '  "specialists": ["从名单里选 2–3 个"] }',
    `可点名的专家（只能从这里选，id 原样抄）：${SPECIALISTS.map((item) => `${item.id}=${item.label}`).join('、')}`,
    'specialists 只列这节课真正需要的（2–5 个）；不需要就说空数组。',
  ].filter(Boolean).join('\n')
  try {
    /*
     * 推理型模型（deepseek-flash 等）会先写一段思考再给 JSON，严格 extractJson 会失手。
     * 这里宽容解析；仍失败就用"只允许输出 JSON"的短提示重试一次——这比整段推演降级划算。
     */
    const ask = async (systemSuffix, tokens) => callModel({
      system: `${LESSON_SYSTEM_PROMPT}\n${systemSuffix || ''}`,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.4,
      maxTokens: tokens,
    })
    const read = async (suffix, tokens) => {
      const text = await withTimeout(ask(suffix, tokens), timeoutMs, 'lesson_plan')
      const value = String(text ?? '').trim()
      // 空输出与截断都会让 JSON 解析失败：标记出来，交给下一次重试
      if (!value) throw new Error('lesson_plan_empty')
      return parseLooseJson(value)
    }
    const budget = outputTokens(maxTokens, 2400)
    let raw = await read('', budget).catch(() => null)
    if (!raw) raw = await read('只输出一个紧凑的 JSON 对象。不要思考过程、不要解释、不要 Markdown 围栏。', budget).catch(() => null)
    if (!raw) throw new Error('lesson_plan_invalid_json')
    raw = raw && typeof raw === 'object' ? raw : {}
    return {
      arc,
      degraded: false,
      plan: {
        psych: inline(raw.psych, 200),
        known: (Array.isArray(raw.known) ? raw.known : []).slice(0, 6).map((x) => inline(x, 80)),
        gaps: (Array.isArray(raw.gaps) ? raw.gaps : []).slice(0, 6).map((x) => inline(x, 80)),
        misconception: inline(raw.misconception, 200),
        goal: inline(raw.goal, 200),
        specialists: (Array.isArray(raw.specialists) ? raw.specialists : []).slice(0, 6).map((x) => inline(x, 20)),
        checks: (Array.isArray(raw.checks) ? raw.checks : []).slice(0, 4).map((x) => inline(x, 120)),
      },
    }
  } catch (error) {
    /*
     * 备份统筹：一级统筹（推演）挂了，不能空手。
     * 按路线自带的备用专家名单继续派单——名单是数据（LESSON_ARCS[arc].backup），
     * 所以这里没有新的写死列表；学生仍然拿到课，只是少了"心理假设"这一层。
     */
    const backup = Array.isArray(LESSON_ARCS[arc]?.backup) ? LESSON_ARCS[arc].backup : []
    return {
      arc,
      degraded: true,
      reason: inline(error?.message || error, 80) || 'plan_failed',
      plan: {
        psych: '',
        known: [],
        gaps: [],
        misconception: '',
        goal: '',
        specialists: backup.slice(0, 4),
        checks: [],
        backup: true,
      },
    }
  }
}

export async function lessonOutlineStep({ concept = '', question = '', context = '', callModel = null, learnerBrief = '', arc = 'balanced', support = null, deliberation = null, timeoutMs = 30000, maxTokens = null } = {}) {
  const enriched = deliberation
    ? `${context}\n\n【推演结论（必须据此设计，不要复述）】${JSON.stringify(deliberation).slice(0, 1200)}`
    : context
  const outline = await generateOutline({ concept, question, context: enriched, callModel, learnerBrief, arc, support, timeoutMs, maxTokens })
  return { outline, arc }
}

export async function lessonSectionStep({ concept = '', outline = null, chapter = null, index = 0, total = 1, callModel = null, learnerBrief = '', affect = null, arc = 'balanced', support = null, timeoutMs = 25000, maxTokens = null } = {}) {
  const blocks = await generateSection({ concept, outline, chapter, index, total, callModel, timeoutMs, learnerBrief, affect, arc, support, maxTokens })
  return { blocks }
}

export function lessonAssembleStep({ concept = '', question = '', outline = null, blocks = [], deliberation = null } = {}) {
  const draft = prepareDraft(Array.isArray(blocks) ? blocks : [], { concept, outline })
  const lesson = normalizeLesson(draft, { concept, outline, question, generatedFirst: true })
  if (deliberation) lesson.meta.deliberation = deliberation
  lesson.meta.staged = true
  return lesson
}

export async function verifyLessonMedia(ui, { concept = '', verify = null } = {}) {
  if (!verify || !ui) return { verified: 0, downgraded: 0 }
  const docs = Array.isArray(ui) ? ui : [ui]
  let verified = 0
  let downgraded = 0
  for (const doc of docs) {
    for (const block of (Array.isArray(doc?.blocks) ? doc.blocks : [])) {
      if (!block || (block.type !== 'video' && block.type !== 'video_suggestion')) continue
      if (!['bilibili', 'youtube'].includes(block.provider)) continue
      const candidate = block.url || (block.provider === 'bilibili' && /^BV[0-9A-Za-z]{10}$/.test(String(block.id || ''))
        ? `https://www.bilibili.com/video/${block.id}` : '')
      if (!candidate) continue
      let meta = null
      try { meta = await verify(candidate) } catch { meta = null }
      const realTitle = String(meta?.title || '').trim()
      if (!realTitle) {
        const query = encodeURIComponent(String(concept || block.title || '').trim() || '这个概念')
        block.type = 'video_suggestion'
        block.url = block.provider === 'bilibili'
          ? `https://search.bilibili.com/all?keyword=${query}`
          : `https://www.youtube.com/results?search_query=${query}`
        block.id = ''
        block.title = `在${block.provider === 'bilibili' ? ' B 站' : ' YouTube'}搜「${inline(concept, 40) || '这个概念'}」`
        block.reason = '这个视频没能核验到（可能已删除、需要登录，或 id 不对），先给搜索页；找到对的那条再回来看。'
        block.verified = false
        downgraded += 1
        continue
      }
      block.title = realTitle.slice(0, 200)
      if (meta.author) block.author = String(meta.author).slice(0, 120)
      block.verified = true
      verified += 1
    }
  }
  return { verified, downgraded }
}
/**
 * 短讲（brief）：一次模型调用，产出一屏读完的「结论 → 直觉 → 例子 → 常错点 → 下一步 → 检查题」。
 * 存在的理由：问一个小问题不该被塞一整节课，而且单次调用能稳稳落在云端 55 秒预算内。
 */
export async function buildBriefLesson({
  concept = '',
  question = '',
  callModel = null,
  useModel = true,
  profile = null,
  learnerBrief = '',
  now = new Date(),
} = {}) {
  // 保留换行的清洗：正文按行读，压成一行会毁掉可读性。
  const soft = (value, max) => String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max)
  const asked = inline(question, 800)
  const topic = (usableConcept(normalizeConcept(concept)) && normalizeConcept(concept))
    || extractConcept(asked) || normalizeConcept(concept) || '这个概念'
  const name = inline(topic, 40) || '这个概念'
  const canModel = useModel !== false && typeof callModel === 'function'
  if (!canModel) {
    return {
      text: `关于「${name}」：还不清楚你卡在哪，先做下面这道 30 秒的题；答完我再决定往哪讲。`,
      ui: {
        protocol: UI_PROTOCOL,
        meta: { fallbackText: `短讲：${name}` },
        blocks: [{
          type: 'quiz',
          title: '30 秒检查题',
          items: [{
            question: `用一句话说清「${name}」在算什么，你现在的直觉是什么？`,
            options: [
              { text: '我说得出一个具体例子', correct: true, feedback: '手里有对象，可以从这里往下讲。' },
              { text: '只能背名词', correct: false, feedback: '那先别急着推公式，我们从能抓到的例子开始。' },
            ],
          }],
        }],
      },
      meta: { concept: name, depth: 'brief', source: 'fallback', reason: typeof callModel === 'function' ? 'model_disabled' : 'no_model', model: profileSnapshot(profile), generatedAt: now.toISOString() },
    }
  }
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildBriefPrompt({ concept: topic, question: asked, learnerBrief }) }],
    temperature: 0.5,
    maxTokens: 900,
  }, { label: 'lesson_brief', timeoutMs: 30000, retries: 1, accept: (value) => Boolean(value) && typeof value === 'object' })

  const oneLine = inline(json.oneLine || json.conclusion, 120)
  const intuition = soft(json.intuition || json.how, 900)
  const example = soft(json.example, 1200)
  const pitfall = soft(json.pitfall || json.mistake, 900)
  const nextAction = inline(json.nextAction || json.next, 240)
  const check = json.check && typeof json.check === 'object' ? json.check : null
  const blocks = []
  if (oneLine || intuition) {
    blocks.push({ type: 'prose', variant: 'intuition', title: oneLine ? '一句话' : '先建直觉', md: soft([oneLine, intuition].filter(Boolean).join('\n\n'), 1200) })
  }
  if (example) blocks.push({ type: 'prose', variant: 'example', title: '能当场算一遍的例子', md: example })
  if (pitfall) blocks.push({ type: 'prose', variant: 'counterexample', title: '这里最容易错', md: pitfall })
  if (nextAction) blocks.push({ type: 'steps', title: '下一步（5 分钟内）', items: [{ title: '现在就做', md: '', action: nextAction }] })
  if (check?.question && Array.isArray(check.options) && check.options.length >= 2) {
    blocks.push({
      type: 'quiz',
      title: '30 秒检查题',
      items: [{
        question: inline(check.question, 500),
        options: check.options.slice(0, 4).map((option) => ({
          text: inline(option?.text ?? option, 300),
          correct: option?.correct === true,
          feedback: inline(option?.feedback, 300),
        })),
      }],
    })
  }
  if (!blocks.length) throw Object.assign(new Error('短讲内容为空'), { code: 'BRIEF_EMPTY' })
  // 短讲也是生成路径：模型如果点名内置游戏，同样丢弃并报缺口，不代做。
  const normalized = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks }, { generatedFirst: true })
  const text = [oneLine, intuition, example, pitfall, nextAction ? `下一步：${nextAction}` : ''].filter(Boolean).join('\n\n')
  const briefGaps = normalized.generatedGaps || []
  return {
    text: soft(text, 2000) || `关于「${name}」的短讲`,
    ui: normalized.doc || { protocol: UI_PROTOCOL, meta: { fallbackText: name }, blocks: [] },
    meta: {
      concept: name,
      depth: 'brief',
      source: 'model',
      reason: briefGaps.includes(GENERATED_INTERACTION_REASON) ? GENERATED_INTERACTION_REASON : '',
      ...(briefGaps.includes(GENERATED_INTERACTION_REASON) ? { degraded: briefGaps, retryable: true } : {}),
      generatedGaps: briefGaps,
      model: profileSnapshot(profile),
      generatedAt: now.toISOString(),
    },
  }
}

/** 讲题分级：默认仍给完整课程；只有「问法本身很窄」才走一屏短讲，避免把简单问题过度加工。 */
const DEPTH_REQUEST = /完整一节|系统讲|讲透|从头讲|整套|课程|章节|第.章|规划|复习计划|备考|讲一下|讲讲|教我|带我学|推导|证明|展开讲|详细讲|深入/
// 用户明确要短的：这条必须赢过下面所有长度启发式。
const DEPTH_QUICK = /简单点|简短|短一点|一句话|只要结论|别展开|粗略|快速过一下/
// 对比型/因果型问句：它们看着短，但一屏答不完——正是被旧规则误伤成 brief 的那一类。
const DEPTH_CONTRAST = /不等于|为什么.{0,12}不|凭什么|怎么来的|怎么推|差别在哪|什么关系|为什么会|到底|本质/

export function lessonDepth({ concept = '', question = '', plan = null, depth = 'auto', explicit = false } = {}) {
  if (depth === 'brief' || depth === 'full') return depth
  const asked = String(question || '').trim()
  if (DEPTH_QUICK.test(asked)) return 'brief'
  // 用户在模式选择器里点名要"讲给我/带我做"时，depth 由调用方带 explicit 传进来：
  // 以前显式选模式反而拿到 null，被长度规则压成一屏短答——"怎么问都是简单问题"就是这么来的。
  if (explicit) return 'full'
  if (DEPTH_REQUEST.test(asked)) return 'full'
  if (plan && Array.isArray(plan.courses) && plan.courses.length) return 'full'
  if (DEPTH_CONTRAST.test(asked)) return 'full'
  // 窄问句：纯定义型、单步操作型，且真的很短，才给一屏短答。
  const narrow = /^(什么是|啥是|何谓|怎么算|如何算|什么区别|啥区别|区别是)/.test(asked)
  const oneLiner = asked.length <= 24 && /^[^。！？\n]+[？?]$/.test(asked)
  return (narrow || oneLiner) && asked.length <= 32 ? 'brief' : 'full'
}

/**
 * G-披露的执行面：跨轮已经把解法说出去的，这一节不再发完整答案。
 * 只剥答案与解析，讲解与题目本身保留——学生仍然要能学，只是不能靠要答案过关。
 */
export function withholdSolutions(lesson, state) {
  const stripped = new Set()
  for (const block of lessonBlocks(lesson)) {
    if (Array.isArray(block.answers) && block.answers.length) { delete block.answers; stripped.add(block.type) }
    if (block.answer !== undefined) { delete block.answer; stripped.add(block.type) }
    if (block.explanation !== undefined) { delete block.explanation; stripped.add(block.type) }
    for (const item of Array.isArray(block.items) ? block.items : []) {
      if (!item || typeof item !== 'object') continue
      if (item.answer !== undefined || item.explanation !== undefined) {
        delete item.answer
        delete item.explanation
        stripped.add(block.type)
      }
    }
  }
  lesson.meta.disclosure = {
    withheld: true,
    reason: state.reason,
    ratio: state.ratio,
    revealed: state.revealed,
    expected: state.expected,
    turns: state.turns,
    stripped: [...stripped],
  }
  return lesson
}

export async function handleLessonRequest({ body = {}, callModel = null, profile = null, useModel = true, verifyMedia = null, learnerBrief = '', learnerState = null, affect = null } = {}) {
  const source = body && typeof body === 'object' ? body : {}
  // 前端没显式给 affect 时，从请求体里取（导演那一份会随课程请求一起发来）
  const affectSource = affect || source.affect || source.directorAffect || null
  const preferredArc = typeof source.arc === 'string' ? source.arc.slice(0, 20) : ''
  const question = inline(source.question || source.message || source.prompt || source.text, 800)
  const explicit = inline(source.concept || source.topic || source.subject, 120)
  const explicitTopic = normalizeConcept(explicit)
  const askedTopic = extractConcept(question)
  const concept = (usableConcept(explicitTopic) && !GENERIC_SUBJECT_RE.test(explicitTopic))
    ? explicitTopic
    : (usableConcept(askedTopic) ? askedTopic : (usableConcept(explicitTopic) ? explicitTopic : ''))
  const context = source.context ?? source.notes ?? source.material ?? ''
  const plan = source.plan && typeof source.plan === 'object' ? source.plan : null
  const now = source.now ? new Date(source.now) : new Date()
  const wantsModel = useModel !== false && source.useModel !== false
  const depth = lessonDepth({
    concept,
    question,
    plan,
    depth: inline(source.depth || 'auto', 12),
    // 调用方点名要完整讲授（用户在模式选择器里选了「讲给我/带我做」）时，
    // 长度启发式必须让路，否则选什么模式都没区别。
    explicit: source.explicitDepth === true,
  })
  const startedAt = Date.now()
  const result = depth === 'brief'
    ? await buildBriefLesson({
      concept,
      question,
      callModel: wantsModel ? callModel : null,
      useModel: wantsModel,
      profile,
      learnerBrief,
      now,
    })
    : await buildLesson({
      concept,
      question,
      context,
      callModel,
      useModel: wantsModel,
      profile,
      plan,
      now,
      learnerBrief,
      learnerState,
      affect: affectSource,
      preferredArc,
      maxTokens: source.maxTokens,
    })
  // 云端 output 日志里能看到这条，用来定位"到底哪一段慢"（502 时是唯一线索）
  try { console.log(`lesson timing: total=${Date.now() - startedAt}ms depth=${depth} arc=${result.meta.arc} stages=${JSON.stringify(result.meta.stages || {})}`) } catch { /* 日志失败不影响返回 */ }
  // 路线写进 meta：前端/测试/日志都能看出这一节走的是哪一条，不用猜
  result.meta.arc = chooseLessonArc({ question, affect: affectSource, plan, learner: learnerState, preferred: preferredArc })
  result.meta.request = {
    concept: result.meta.concept || concept,
    question: inline(question, 200),
    useModel: wantsModel,
    depth,
    planAttached: Boolean(plan),
  }
  // 视频必须经过真实核验才允许出现在课程里（由调用方注入 videoMeta）。
  /*
   * 视频核验要逐个 HEAD 外网地址（bilibili/youtube），在国内很容易挂住，
   * 而且**没有总超时**——课程生成 35 秒完事，卡在这里就又被 60 秒硬顶切成 502。
   * 给它 4 秒硬上限：核验不到就按"未核验"交给前端（前端本来就用 videoMeta 标记）。
   */
  const mediaDeadline = new Promise((resolve) => setTimeout(() => resolve(null), 2500))
  const media = await Promise.race([
    verifyLessonMedia(result.ui, { concept: result.meta.concept || concept, verify: verifyMedia }).catch(() => null),
    mediaDeadline,
  ])
  if (media.verified || media.downgraded) result.meta.media = media
  // G-披露：这一课的解法要素已经在之前的轮次里说够了，就只剥答案，不假装无事发生。
  const episode = result.meta.concept || concept || 'default'
  const gate = shouldWithhold(plan?.disclosure, { episodeId: episode, conceptId: episode })
  if (gate.blocked) withholdSolutions(result, gate)
  return result
}