/**
 * COISLE 课程生成器 · 纯模块（云端 / 本地共用）
 * ------------------------------------------------------------
 * 目标：把“讲一段”升级成“上一节课”。每节课必须同时具备：
 *   一句话结论、生活化例子、直觉画面、推导/公式、交互实验、
 *   分步例题、反例/边界、检查理解、思维导图、小游戏（或动手任务）。
 *
 * 设计：
 *  - 两段式：课程大纲 JSON → 逐章生成 coisle.ui/v1 块；
 *  - 硬校验：validateLesson 检查模态；缺块先让模型补一次，再用确定性模板补；
 *  - 质量门：正文不足 800 字或缺公式/例题/实验时重写一次；
 *  - 中心极限定理内置一份可离线直接上线的完整课程。
 *
 * 注意：这是“长课程”文档，块数会超过聊天回复的 6 块预算。
 * 因此逐块复用 functions/ui-protocol.mjs 的校验/清洗，而不是整份
 * normalizeUiDocument（后者会把第 7 块起丢弃）。
 */

import { normalizeUiDocument, UI_PROTOCOL } from './ui-protocol.mjs'
import { shouldWithhold } from './disclosure.mjs'
import {
  buildBriefPrompt,
  buildOutlinePrompt,
  buildRepairPrompt,
  buildRewritePrompt,
  buildSectionPrompt,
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

function normalizeRawBlocks(rawBlocks) {
  const blocks = []
  const dropped = []
  for (const [index, raw] of (Array.isArray(rawBlocks) ? rawBlocks : []).slice(0, 32).entries()) {
    if (!raw || typeof raw !== 'object') {
      dropped.push({ index, type: 'unknown', reason: 'not_object' })
      continue
    }
    const block = rehydrateQuiz(raw)
    const result = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks: [block] })
    const normalized = result.doc?.blocks?.[0]
    if (normalized) {
      blocks.push(normalized)
    } else {
      dropped.push({ index, type: block.type || 'unknown', reason: result.dropped?.[0]?.reason || 'invalid' })
    }
  }
  return { blocks, dropped }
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
    if (block.type === 'lab_library') {
      parts.push(`## ${block.title || '实验库：自己挑一个动手'}\n\n${block.prompt || 'clt / regression / bayes / projectile / 经济模型 / 自建模型 / HTML 小游戏，点开即可试玩。'}`)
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

function prepareDraft(rawBlocks, { concept = '', outline = null, oneLine = '', title = '', source = 'draft' } = {}) {
  const { blocks, dropped } = normalizeRawBlocks(rawBlocks)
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
  const hasExperiment = blocks.some((block) => ['sim', 'plot'].includes(block.type))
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
  const hasGame = blocks.some((block) => block.type === 'game') || /动手任务/.test(allText)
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
  return {
    ok: missing.length === 0,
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

function makeConclusionBlock(oneLine) {
  return {
    type: 'prose',
    variant: 'summary',
    title: '一句话结论',
    md: `**一句话结论：** ${oneLine}`,
  }
}

function makeExampleBlock(concept, outline) {
  const given = blockText(outline?.example, 1200)
  const md = given && given.length >= 30 ? `**生活化例子：** ${given}` : String.raw`**生活化例子（可复算）：** 把「${inline(concept, 20)}」当成一道“三问”题来练：

1. 它研究的对象是什么？用一个具体数字或图形指出来。
2. 它允许你做什么操作？写出条件，而不是背结论。
3. 做完之后怎么检查？代回定义，或换一个数再算一遍。

比如你已经会算 $2+4+6=12$，平均数是 $4$。如果某个结论声称“平均后一定等于 $4$”，你只要换一组 $1,2,9$，平均值就不再是 $4$，立刻就能检验这句话有没有前提。

**为什么用这个例子：** 它把“背结论”变成了“可验证的动作”——能算、能反驳、能迁移。`
  return { type: 'prose', variant: 'example', title: '生活化例子', md }
}

function makeGenericSvg(concept) {
  const name = inline(concept, 10) || '概念'
  return {
    type: 'svg',
    title: '先把概念拆成四块',
    caption: '定义、条件、用法、边界缺一不可；思维导图会展开细节。',
    viewBox: '0 0 520 240',
    ariaLabel: `${name} 的概念结构示意`,
    elements: [
      { el: 'line', x1: 229, y1: 97, x2: 175, y2: 79, stroke: 'var(--line-strong)', strokeWidth: 1.5 },
      { el: 'line', x1: 229, y1: 143, x2: 175, y2: 188, stroke: 'var(--line-strong)', strokeWidth: 1.5 },
      { el: 'line', x1: 291, y1: 97, x2: 345, y2: 79, stroke: 'var(--line-strong)', strokeWidth: 1.5 },
      { el: 'line', x1: 291, y1: 143, x2: 345, y2: 188, stroke: 'var(--line-strong)', strokeWidth: 1.5 },
      { el: 'rect', x: 25, y: 25, width: 150, height: 54, rx: 12, fill: 'var(--bg-2)', stroke: 'var(--accent)', strokeWidth: 1.5 },
      { el: 'rect', x: 25, y: 161, width: 150, height: 54, rx: 12, fill: 'var(--bg-2)', stroke: 'var(--accent)', strokeWidth: 1.5 },
      { el: 'rect', x: 345, y: 25, width: 150, height: 54, rx: 12, fill: 'var(--bg-2)', stroke: 'var(--accent)', strokeWidth: 1.5 },
      { el: 'rect', x: 345, y: 161, width: 150, height: 54, rx: 12, fill: 'var(--bg-2)', stroke: 'var(--accent)', strokeWidth: 1.5 },
      { el: 'circle', cx: 260, cy: 120, r: 46, fill: 'var(--accent-soft)', stroke: 'var(--accent)', strokeWidth: 2 },
      { el: 'text', x: 100, y: 58, text: '定义：它是什么', fontSize: 13, textAnchor: 'middle', fill: 'var(--ink-1)' },
      { el: 'text', x: 100, y: 194, text: '条件：什么时候能用', fontSize: 13, textAnchor: 'middle', fill: 'var(--ink-1)' },
      { el: 'text', x: 420, y: 58, text: '用法：解决什么问题', fontSize: 13, textAnchor: 'middle', fill: 'var(--ink-1)' },
      { el: 'text', x: 420, y: 194, text: '边界：什么时候失效', fontSize: 13, textAnchor: 'middle', fill: 'var(--ink-1)' },
      { el: 'text', x: 260, y: 126, text: name, fontSize: 15, textAnchor: 'middle', fill: 'var(--ink-0)' },
    ],
  }
}

function makeCltSimBlock() {
  return {
    type: 'sim',
    engine: 'clt',
    title: '亲手把偏态磨成钟形',
    caption: '实验从右偏的指数分布里反复抽样；先在心里选一个答案，再拖动样本量 n。',
    controls: [
      { id: 'n', label: '样本量 n', min: 1, max: 200, step: 1, value: 5 },
      { id: 'batch', label: '每轮抽样组数', min: 100, max: 1200, step: 100, value: 800 },
    ],
    predict: {
      prompt: '把 n 从 5 调到 50，样本均值的直方图会怎么变？',
      options: ['更宽、更偏', '更窄、更接近钟形', '完全不变'],
    },
    task: '先把 n 调到 1，再逐步调到 50，观察直方图宽度和偏度读数；最后回答：宽度大约缩小到原来的几分之一？',
  }
}

const ECONOMICS_RE = /经济|供需|供给|需求|价格|定价|市场|利润|成本|收入|预算|税收|市长|开店|小店|垄断|弹性/i
const PHYSICS_RE = /抛体|平抛|斜抛|projectile|运动学|加速度|牛顿|重力|轨道|受力|速度变化|力的分解/i

/**
 * v12：按问题/概念选择实验，而不是每节课都塞同一个固定实验。
 * 返回 { engine, labId, title, reason, sim? }；sim 为可直接落库的 sim 块。
 */
export function pickLessonExperiment(concept = '', question = '') {
  const text = `${concept} ${question}`
  if (isCenterLimit(text)) {
    return {
      engine: 'clt',
      labId: 'clt',
      title: '中心极限定理：让偏态长成钟形',
      reason: '这个问题问的是“样本均值的分布怎么变”，最合适的是反复抽样实验。',
      sim: makeCltSimBlock(),
    }
  }
  if (/线性回归|回归分析|regression|\bols\b|拟合|残差/i.test(text)) {
    return {
      engine: 'regression',
      labId: 'regression',
      title: '最小二乘回归：拖动噪声与曲率',
      reason: '问题涉及拟合线、残差或离群点，用回归实验拖动参数最直观。',
      sim: {
        type: 'sim',
        engine: 'regression',
        title: '动手实验：线为什么会被一个点拉偏',
        caption: '拖动噪声、曲率和离群点，观察拟合线、R² 与残差怎样响应。',
        controls: [
          { id: 'slope', label: '真实斜率', min: -2, max: 2, step: 0.1, value: 0.8 },
          { id: 'noise', label: '噪声 σ', min: 0, max: 2, step: 0.05, value: 0.6 },
          { id: 'curve', label: '曲率', min: 0, max: 1, step: 0.05, value: 0 },
        ],
        predict: {
          prompt: '把一个点拖远（离群点）后，斜率会怎么变？',
          options: ['被明显拉偏', '完全不变', 'R² 一定升高'],
        },
        task: '先预测，再制造一个离群点；观察斜率和 R²，最后说明“高 R² 为什么不等于模型正确”。',
      },
    }
  }
  if (/贝叶斯|bayes|后验|先验|阳性|假阳性|基础率/i.test(text)) {
    return {
      engine: 'bayes',
      labId: 'bayes',
      title: '贝叶斯更新：阳性结果有多可信',
      reason: '问题里有先验、检测或假阳性，用贝叶斯实验能直接看到后验怎么被基础率拉动。',
      sim: {
        type: 'sim',
        engine: 'bayes',
        title: '动手实验：把基础率拖到 1%',
        caption: '固定灵敏度与假阳性率，拖基础率，看“阳性”到底有多可信。',
        controls: [
          { id: 'prior', label: '基础率', min: 0.1, max: 90, step: 0.1, value: 1 },
          { id: 'sensitivity', label: '灵敏度', min: 50, max: 100, step: 1, value: 99 },
          { id: 'falsePositive', label: '假阳性率', min: 0.5, max: 50, step: 0.5, value: 5 },
        ],
        predict: {
          prompt: '基础率 1%、检测 99% 准确、假阳性 5%，阳性者真患病概率最接近？',
          options: ['约 95%', '约 17%', '约 1%'],
        },
        task: '先选一个答案，再把假阳性率从 5% 调到 1%；记录后验变化，并解释基础率谬误。',
      },
    }
  }
  if (PHYSICS_RE.test(text) || /抛体|平抛|斜抛|projectile/i.test(text)) {
    return {
      engine: 'projectile',
      labId: 'projectile',
      title: '抛体运动：角度、射程与最高点',
      reason: '问题涉及轨迹、角度或射程，用抛体实验拖动角度和重力最直观。',
      sim: {
        type: 'sim',
        engine: 'projectile',
        title: '动手实验：45° 为什么最远',
        caption: '固定初速度，拖动发射角和重力，观察轨迹、射程与最高点。',
        controls: [
          { id: 'speed', label: '初速度 v₀', min: 10, max: 60, step: 1, value: 25 },
          { id: 'angle', label: '发射角 θ', min: 5, max: 85, step: 1, value: 45 },
          { id: 'gravity', label: '重力 g', min: 1.6, max: 20, step: 0.1, value: 9.81 },
        ],
        predict: {
          prompt: '固定初速度，把角度从 30° 改到 60°，射程会？',
          options: ['60° 更远', '两者相同', '30° 更远'],
        },
        task: '先预测，再分别拖到 30°、45°、60°；记录射程，并解释为什么 45° 最大。',
      },
    }
  }
  if (ECONOMICS_RE.test(text)) {
    return {
      engine: 'model',
      labId: 'economics-supply-demand',
      title: '供需与定价：价格一动，需求怎么让',
      reason: '问题涉及价格、成本或预算，用可拖动的供需模型比固定实验更贴题。',
      sim: {
        type: 'sim',
        engine: 'model',
        title: '动手实验：找到让利润最大的价格',
        caption: '需求随价格下降，供给随价格上升；拖动收入与成本，观察交点与利润。',
        controls: [
          { id: 'income', label: '居民收入', min: 0.5, max: 2, step: 0.1, value: 1 },
          { id: 'cost', label: '进货成本', min: 1, max: 8, step: 0.5, value: 3 },
        ],
        model: {
          var: 'p',
          range: { min: 1, max: 20, samples: 120 },
          xLabel: '价格 p',
          yLabel: '数量 q',
          series: [
            { label: '需求 D', y: 'max(0, 18*income - p)' },
            { label: '供给 S', y: '2*p - cost' },
          ],
        },
        predict: {
          prompt: '把居民收入调高，需求曲线会往哪边移动？',
          options: ['整体上移', '整体下移', '完全不动'],
        },
        task: '先预测，再拖高收入；找到供需交点，说明“均衡价格”是怎么被两边同时决定的。',
      },
    }
  }
  return {
    engine: 'model',
    labId: 'custom-learning-curve',
    title: `自建实验：${inline(concept, 18) || '这个概念'}的练习曲线`,
    reason: '没有现成实验能完全对上这个问题，就用声明式模型自建一个可调参的示意实验。',
    sim: makeGenericModelSimBlock(concept),
  }
}

function makeExampleSimBlock(concept, question = '') {
  return pickLessonExperiment(concept, question).sim
}

/** 自建（model）实验：声明式参数 → 曲线，前端可直接拖动重算。 */
function makeGenericModelSimBlock(concept) {
  return {
    type: 'sim',
    engine: 'model',
    title: '自建实验：把「练习」变成看得见的曲线',
    caption: '这是示意模型，不是该概念的定量结论；拖动 k 看曲线陡峭程度。',
    controls: [
      { id: 'k', label: '掌握速度 k', min: 0.1, max: 1.5, step: 0.1, value: 0.5 },
      { id: 'target', label: '目标熟练度', min: 0.5, max: 1, step: 0.05, value: 0.8 },
    ],
    model: {
      var: 't',
      range: { min: 0, max: 10, samples: 120 },
      xLabel: '有效练习次数 t',
      yLabel: '熟练度（示意）',
      yRange: { min: 0, max: 1.15 },
      series: [
        { label: `「${inline(concept, 12)}」的熟练度`, y: '1-exp(-k*t)' },
        { label: '目标线', y: 'target' },
      ],
    },
    predict: {
      prompt: '把掌握速度 k 调大，达到目标熟练度所需练习次数会？',
      options: ['变少', '变多', '不变'],
    },
    task: '先预测，再拖动 k；记录曲线穿过目标线的位置，并说出这对你的复习节奏意味着什么。',
  }
}

function makeGenericPlotBlock(concept) {
  return {
    type: 'plot',
    title: '把「练习」变成看得见的曲线（示意）',
    caption: '这是一张学习曲线示意，不是该概念的定量结论；拖动 k 看曲线陡峭程度。',
    x: { min: 0, max: 10, label: '有效练习次数 t' },
    y: { min: 0, max: 1.15, label: '熟练度（示意）' },
    params: [{ id: 'k', label: '熟练速度 k', min: 0.1, max: 1.5, step: 0.1, value: 0.5 }],
    series: [{ label: `「${inline(concept, 12)}」的熟练度`, expr: '1-exp(-k*x)' }],
  }
}

function makeCltPlotBlock() {
  return {
    type: 'plot',
    title: '为什么样本量越大越准',
    caption: 'σ=1 时，标准误 σ/√n 随 n 下降；n 翻四倍，标准误才减半。',
    x: { min: 1, max: 100, label: '样本量 n' },
    y: { min: 0, max: 1.1, label: '标准误' },
    series: [{ label: 'σ/√n（σ=1）', expr: '1/sqrt(x)' }],
  }
}

function makeFormulaBlock(concept, outline) {
  const formulas = (Array.isArray(outline?.keyFormulas) ? outline.keyFormulas : [])
    .map((item) => blockText(item, 600))
    .filter(Boolean)
    .slice(0, 6)
    .map((formula) => (/^\s*\$\$[\s\S]*\$\$\s*$/.test(formula) || /^\s*\$[^$]+\$\s*$/.test(formula) ? formula : `$$${formula}$$`))
  const formulaText = formulas.length ? formulas.join('\n\n') : String.raw`$$\text{对象}(x)\ \land\ \text{前提}(x)\ \Longrightarrow\ \text{结论}(x)$$`
  return {
    type: 'prose',
    variant: 'formal',
    title: '公式与符号：把话写成可检查的形式',
    md: String.raw`## 定义、条件、结论

对「${inline(concept, 20)}」，先别急着背。把它写成三段式：

${formulaText}

- $\text{对象}(x)$：这个概念在讨论什么；
- $\text{前提}(x)$：必须满足的条件（独立性、范围、定义域、单位……）；
- $\text{结论}(x)$：满足前提后，你能合法地断言什么。

**为什么这样写：** 数学结论几乎都是“条件 → 结论”。漏掉条件，就会把“有时成立”误当成“永远成立”。

**怎么推导：** 先找定义中的等号或不等式，再把已知量代进去；每一步只做一件事，并写清依据（定义、定理或等价变形）。如果公式里有 $\mu$、$\sigma$、$n$ 这样的符号，逐个说明它代表什么、单位是什么、能不能为 0。`,
  }
}

function makeCounterexampleBlock(concept, outline) {
  const misconceptions = (Array.isArray(outline?.misconceptions) ? outline.misconceptions : [])
    .map((item) => inline(item, 220))
    .filter(Boolean)
    .slice(0, 6)
  const md = misconceptions.length
    ? `## 反例与边界：什么时候不成立\n\n${misconceptions.map((item) => `- ${item}`).join('\n')}\n\n**检查方式：** 每一条误解都找一个具体反例；能举出反例，才算真的理解边界。`
    : `## 反例与边界：什么时候不成立\n\n1. **只记结论、不看条件。** 条件一换，结论可能立刻失效——这是最常见的“假会”。\n2. **把必要条件当充分条件。** “结论成立时能看到某个现象”不等于“看到现象就一定有结论”。\n3. **例子太特殊。** 只用一个整数、一个正数或一个对称图形验证，容易漏掉边界情况；至少换一个反例、一个极端值再试。\n4. **忽略定义域与单位。** 公式里的每个量都有适用范围；超出范围，计算再顺也可能没有意义。\n5. **把“老师讲得顺”当成“自己会了”。** 合上书，能不能独立写出第一步？不能就还没会。`
  return { type: 'prose', variant: 'counterexample', title: '反例与边界', md }
}

function defaultQuizItems(concept) {
  const name = inline(concept, 20)
  return [
    {
      question: `学「${name}」时，下面哪种做法最接近真正理解？`,
      options: [
        { text: '背下结论，不检查条件', correct: false, feedback: '背结论只能应付原题；条件一换就容易错。' },
        { text: '能说出定义、条件，并独立做对一道变式题', correct: true, feedback: '能复述、能判断条件、能迁移，才算真正理解。' },
        { text: '只看一遍例题，觉得“懂了”', correct: false, feedback: '看懂别人的步骤不等于自己能独立走一遍。' },
        { text: '记住公式的样子', correct: false, feedback: '记住长相没用，要知道每个符号和适用条件。' },
      ],
    },
    {
      question: `使用「${name}」前，最该先确认什么？`,
      options: [
        { text: '结论好不好背', correct: false, feedback: '好不好背与结论是否成立无关。' },
        { text: '前提条件是否满足', correct: true, feedback: '数学结论都是“条件 → 结论”，先查条件。' },
        { text: '例子多不多', correct: false, feedback: '例子多不代表你的场景满足条件。' },
        { text: '公式长不长', correct: false, feedback: '公式长短与正确使用没有关系。' },
      ],
    },
    {
      question: '下面哪个信号说明你可能只是“记住了”，而不是“会用了”？',
      options: [
        { text: '换一个数字就不会做', correct: true, feedback: '一换数字就卡住，说明你记的是步骤外壳，不是结构。' },
        { text: '能解释每一步为什么这么做', correct: false, feedback: '能解释依据，恰恰说明理解较深。' },
        { text: '能举出一个反例', correct: false, feedback: '能举反例说明你理解边界。' },
        { text: '能判断什么时候不适用', correct: false, feedback: '能判断边界，是理解的表现。' },
      ],
    },
  ]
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

function makeQuizBlock(concept, outline) {
  const items = outlineQuizItems(outline)
  return {
    type: 'quiz',
    title: '小狗题：答完再看反馈（很简单，别怕）',
    items: items.length >= 2 ? items : defaultQuizItems(concept),
  }
}

function makeProbeBlock(type, concept, outline) {
  const quiz = makeQuizBlock(concept, outline)
  const items = Array.isArray(quiz.items) ? quiz.items : []
  if (!items.length) return null
  const item = type === 'diagnostic' ? items[0] : items[items.length - 1]
  const raw = {
    type,
    title: type === 'diagnostic' ? '前测：先看看你卡在哪' : '后测：不看提示再做一次',
    items: [{
      question: type === 'diagnostic'
        ? `先测一下：${item.question}`
        : `不看提示再做一次：${item.question}`,
      options: item.options,
    }],
  }
  return normalizeUiDocument({ protocol: UI_PROTOCOL, blocks: [raw] }).doc?.blocks?.[0] || null
}

function genericMindmapTree(concept) {
  const name = inline(concept, 24) || '这个概念'
  return {
    title: name,
    children: [
      {
        title: '定义',
        children: [
          { title: '研究对象' },
          { title: '关键术语' },
          { title: '与相近概念的区别' },
        ],
      },
      {
        title: '成立条件',
        children: [
          { title: '适用范围' },
          { title: '独立/连续等前提' },
          { title: '单位与定义域' },
        ],
      },
      {
        title: '使用步骤',
        children: [
          { title: '识别题型' },
          { title: '写出条件' },
          { title: '代入或推导' },
          { title: '检查边界' },
        ],
      },
      {
        title: '常见错误',
        children: [
          { title: '漏条件' },
          { title: '把必要当充分' },
          { title: '只背结论' },
        ],
      },
      {
        title: '怎么检验',
        children: [
          { title: '换一个数' },
          { title: '找一个反例' },
          { title: '讲给别人听' },
        ],
      },
    ],
  }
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

function mindmapFromChapters(concept, outline) {
  const chapters = (Array.isArray(outline?.chapters) ? outline.chapters : [])
    .filter((chapter) => chapter && chapter.title)
    .slice(0, 5)
  if (chapters.length < 3) return null
  const tree = {
    title: inline(concept, 40) || inline(outline?.title, 40) || '课程',
    children: chapters.map((chapter) => {
      const children = []
      if (chapter.goal) children.push({ title: `目标：${inline(chapter.goal, 24)}` })
      for (const type of (Array.isArray(chapter.blocks) ? chapter.blocks : []).slice(0, 3)) {
        children.push({ title: BLOCK_LABELS[type] || '学习' })
      }
      if (children.length < 2) children.push({ title: '检查是否真懂' })
      return { title: inline(chapter.title, 30), children }
    }),
  }
  const trimmed = trimDiagramTree(tree, 24)
  const shape = diagramShape(trimmed)
  return shape.nodes >= 12 && shape.branches >= 3 ? trimmed : null
}

function makeMindmapBlock(concept, outline) {
  const raw = outline?.mindmap
  const candidate = raw && typeof raw === 'object' ? raw : null
  if (candidate) {
    const tree = trimDiagramTree({ title: inline(candidate.title, 60), children: (candidate.children || []).slice(0, 5) }, 24)
    const shape = diagramShape(tree)
    if (tree && shape.nodes >= 12 && shape.nodes <= 24 && shape.branches >= 3) {
      return { type: 'diagram', layout: 'horizontal', title: `思维导图：${inline(concept, 20)}`, tree }
    }
  }
  const fromChapters = mindmapFromChapters(concept, outline)
  return {
    type: 'diagram',
    layout: 'horizontal',
    title: `思维导图：${inline(concept, 20)}`,
    tree: fromChapters || genericMindmapTree(concept),
  }
}

const GENERIC_PAIRS = [
  { a: '定义', b: '它研究的对象与边界' },
  { a: '条件', b: '使用前必须满足的前提' },
  { a: '结论', b: '满足条件后能推出的东西' },
  { a: '反例', b: '条件被破坏时的样子' },
  { a: '检验', b: '换一道题还能不能做对' },
]

function makeGameBlock(concept, outline) {
  const pairs = (Array.isArray(outline?.gamePairs) ? outline.gamePairs : [])
    .map((pair) => ({ a: inline(pair?.a, 120), b: inline(pair?.b, 120) }))
    .filter((pair) => pair.a && pair.b)
    .slice(0, 6)
  return {
    type: 'game',
    game: 'matching',
    title: '玩一局：把术语和解释配对',
    prompt: `把「${inline(concept, 20)}」的术语和正确解释配成一对；先凭记忆，再回看课程。`,
    items: pairs.length >= 3 ? pairs : GENERIC_PAIRS,
  }
}

// ------------------------------------------------------------------
// v10.2 新节奏：分步讲解/小狗题/错题再讲/视频建议/结尾四件套/统计游戏
// ------------------------------------------------------------------

/** 分步讲解：两块 steps，每块 ≤2 步、每步带 action（总步数 ≥3，满足校验）。 */
function makeActionStepsBlocks(concept) {
  const name = (concept && String(concept).slice(0, 20)) || '这个概念'
  return [
    {
      type: 'steps',
      title: '分步讲解①：先把东西摆到桌上',
      items: [
        {
          title: '圈出题目给了什么',
          md: `先把「${name}」相关的已知量、单位和要问的目标圈出来。**为什么：** 对象选错，后面再熟也白搭。`,
          action: '拿起笔，把题面里的数字、单位、要问的问题各圈成一个圈。',
        },
        {
          title: '逐条对照成立条件',
          md: '把定义或定理的前提写成清单，逐条对照：范围、独立性、单位、能不能为 0。**为什么：** 结论只在条件满足时合法。',
          action: '把“成立条件”抄成一张清单，每读一句就打一个勾。',
        },
      ],
    },
    {
      type: 'steps',
      title: '分步讲解②：动手算，一步只做一件事',
      items: [
        {
          title: '代入或推导，写依据',
          md: String.raw`把已知量代进式子，每一步旁边写清依据：用了哪个定义、哪条定理。**为什么：** 推导是每一步都能被检查，而不是跳到最后一行。`,
          action: '写下第一个算式，然后在旁边用几个字写清这一步的依据。',
        },
        {
          title: '代回检查，再换一个数',
          md: '把答案代回原式；再换一个极端值或特殊值试一次。**为什么：** 边界最容易暴露“条件被偷偷用错”。',
          action: '把答案代回原式，再换一个大一点的数和一个小一点的数各算一遍。',
        },
      ],
    },
  ]
}

/** 错题再讲：把最容易错的那一点，用另一种表征（比喻/图/小数字）再讲一遍。 */
function makeRetellBlock(concept, outline) {
  const name = inline(concept, 20) || '这个概念'
  const firstMistake = inline((Array.isArray(outline?.misconceptions) && outline.misconceptions[0]), 200)
  return {
    type: 'prose',
    variant: 'example',
    title: '错题再讲：换一种说法再看一次',
    md: `## 错题再讲（换一种表征再讲一遍）

刚才最容易被答错的那一点，我们换一个说法再看一次。

**换一个比喻：** 把「${name}」当成一台机器——你投进去一个“对象 + 条件”，它吐出一个“结论”。多数错误不是机器算错，而是你喂错了对象、或多喂/少喂了条件${firstMistake ? `（比如：${firstMistake}）` : ''}。

**换一个小数字：** 拿一个能立刻算的真事直接走一遍，比如先算 $1+2+3$ 的平均是 $2$，再看看结论还成不成立。数字能自己代得动，符号才不会吓人。

**换一张图：** 回看本节的 svg 或去玩一把弹球板。图看懂了，再回到文字，字就不是天书了。`,
  }
}

/** 视频/百科建议（video_suggestion）。模型给过 outline.videoSuggestion 优先用，否则用稳定百科页。 */
const VIDEO_HOST_RULES = {
  bilibili: ['bilibili.com', 'b23.tv'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  baike: ['baike.baidu.com'],
  wiki: ['wikipedia.org'],
}

function safeVideoUrl(provider, value) {
  const raw = String(value || '').trim()
  if (!/^https:\/\//i.test(raw)) return ''
  try {
    const url = new URL(raw)
    const hosts = VIDEO_HOST_RULES[provider] || []
    return hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)) ? raw.slice(0, 500) : ''
  } catch {
    return ''
  }
}

function videoIdFromUrl(provider, value) {
  try {
    const url = new URL(String(value || ''))
    if (provider === 'bilibili') {
      // 播放器嵌入地址把 BV 号放在查询参数里（player.bilibili.com/player.html?bvid=…），
      // 只看 pathname 会取不到 id，可播放块就退化成一条“建议链接”。
      return url.pathname.match(/BV[0-9A-Za-z]{10}/)?.[0]
        || url.searchParams.get('bvid')?.slice(0, 20)
        || ''
    }
    if (provider === 'youtube') {
      if (url.hostname === 'youtu.be') return url.pathname.split('/').filter(Boolean)[0]?.slice(0, 20) || ''
      return url.searchParams.get('v')?.slice(0, 20)
        || (url.pathname.startsWith('/embed/') ? url.pathname.split('/')[2]?.slice(0, 20) : '')
        || ''
    }
  } catch { /* ignore */ }
  return ''
}

/** 只给能点开、可核对来源的链接；不编造视频 id。 */
function makeVideoSuggestion(concept, outline) {
  const given = outline?.videoSuggestion && typeof outline.videoSuggestion === 'object' ? outline.videoSuggestion : null
  if (given) {
    const provider = ['bilibili', 'youtube', 'baike', 'wiki'].includes(given.provider) ? given.provider : ''
    const title = inline(given.title, 120)
    const url = safeVideoUrl(provider, given.url)
    // 没有可核对链接时宁可退回搜索页，也不接受模型编造的 id。
    if (provider && title && url) {
      const id = videoIdFromUrl(provider, url)
      const checkpoints = (Array.isArray(given.checkpoints) ? given.checkpoints : [])
        .map((point) => ({ t: Math.max(0, Number(point?.t) || 0), ask: inline(point?.ask, 200) }))
        .filter((point) => point.ask)
        .slice(0, 4)
      // 能识别的 B 站 / YouTube 视频直接给可播放块，不再只给一个“建议”链接。
      if (id && (provider === 'bilibili' || provider === 'youtube')) {
        return {
          type: 'video',
          provider,
          title,
          url,
          id,
          reason: inline(given.reason, 300),
          checkpoints,
        }
      }
      return {
        type: 'video_suggestion',
        provider,
        title,
        reason: inline(given.reason, 300) || '你也可以看这个：换一种表达，可能一下就通了。',
        url,
        id,
      }
    }
  }
  const name = inline(concept, 40) || '这个概念'
  const query = encodeURIComponent(name)
  const known = {
    中心极限定理: {
      provider: 'bilibili',
      title: '在 B 站搜「中心极限定理」：找带弹球板/动画的讲解',
      url: `https://search.bilibili.com/all?keyword=${query}`,
      reason: '你也可以看这个：换一个会动的版本，把「样本均值 vs 原始数据」再顺一遍；看完回来拖一遍实验。',
    },
    贝叶斯定理: {
      provider: 'wiki',
      title: '维基百科：贝叶斯定理（先验/后验/似然）',
      url: 'https://zh.wikipedia.org/wiki/贝叶斯定理',
      reason: '你也可以看这个：用一个「检查是否患病」的例子，把先验与后验再讲一遍。',
    },
    线性回归: {
      provider: 'wiki',
      title: '维基百科：线性回归',
      url: 'https://zh.wikipedia.org/wiki/线性回归',
      reason: '你也可以看这个：把残差、最小二乘和 R² 用另一篇图文再对照一次。',
    },
    抛体运动: {
      provider: 'baike',
      title: '百度百科：抛体运动',
      url: 'https://baike.baidu.com/item/抛体运动',
      reason: '你也可以看这个：先看公式与示意图，再回实验里拖角度验证 45° 最远。',
    },
  }
  const hit = known[name]
  if (hit) return { type: 'video_suggestion', ...hit }
  return {
    type: 'video_suggestion',
    provider: 'wiki',
    title: `维基百科：${name}`,
    url: `https://zh.wikipedia.org/wiki/${query}`,
    reason: '你也可以看这个：换一篇图文，用另一种说法把概念顺一遍；读到哪一段觉得“通了”，就在哪里停一下。',
  }
}

/** 结尾四件套之一：复习笔记（只记能带走的）。 */
function makeReviewNoteBlock(concept, outline) {
  const name = inline(concept, 20) || '这个概念'
  const oneLine = trimOneLine(outline?.oneLine) || genericOneLine(concept)
  const misconceptions = (Array.isArray(outline?.misconceptions) ? outline.misconceptions : [])
    .map((item) => inline(item, 120)).filter(Boolean).slice(0, 2)
  const items = [
    { k: '一句话', v: oneLine },
    { k: '先记这个', v: '先有一个能上手的具体对象，再谈定义；公式只是把话说短，不是主角。' },
  ]
  misconceptions.forEach((item, index) => items.push({ k: `别踩坑 ${index + 1}`, v: item }))
  items.push({ k: '自查', v: '合上笔记，用 1 句话讲给同桌听；讲不出就回看对应小节。' })
  return { type: 'review_note', title: `复习笔记：${name}`, items: items.slice(0, 8) }
}

/** 结尾四件套之二：错题集。 */
function makeMistakeSetBlock(concept, outline) {
  const fromQuiz = (Array.isArray(outline?.quiz) ? outline.quiz : []).slice(0, 4).flatMap((item) => {
    const wrong = (Array.isArray(item?.options) && item.options.find((option) => option?.correct !== true))
    const right = (Array.isArray(item?.options) && item.options.find((option) => option?.correct === true))
    if (!wrong || !right || !item?.question) return []
    return [{
      wrong: inline(wrong.text, 120),
      right: inline(right.text, 120),
      why: inline(wrong.feedback, 200) || '漏了前提条件。',
    }]
  })
  const fallback = [
    { wrong: '把结论背下来就完了', right: '能说出条件、并上手做一道变式题', why: '背结论只应付原题，条件一换就露馅。' },
    { wrong: '跳过直觉直接啃公式', right: '先抓一个具体对象，再上公式', why: '没有对象兜底，公式只是符号排列。' },
  ]
  const items = [...fromQuiz.slice(0, 2), ...fallback]
  return { type: 'mistake_set', title: `错题集：${inline(concept, 20) || '这节'}最容易错的地方`, items: items.slice(0, 6) }
}

/** 结尾四件套之三：闪卡（正面问题/背面答案）。 */
function makeFlashcardsBlock(concept, outline) {
  const name = inline(concept, 20) || '这个概念'
  const items = []
  const oneLine = trimOneLine(outline?.oneLine) || genericOneLine(concept)
  items.push({ q: oneLine, a: '这是“先记住一句话”；合上再自己复述一遍，能复述才算懂。' })
  for (const formula of (Array.isArray(outline?.keyFormulas) ? outline.keyFormulas : []).slice(0, 2)) {
    items.push({ q: '这一节的核心公式长什么样（先自己写一遍）？', a: blockText(formula, 200) })
  }
  for (const item of (Array.isArray(outline?.quiz) ? outline.quiz : []).slice(0, 3)) {
    const right = Array.isArray(item?.options) && item.options.find((option) => option?.correct === true)
    if (right) items.push({ q: inline(item.question, 120), a: inline(right.text, 120) })
  }
  while (items.length < 4) {
    items.push({ q: `「${name}」在什么条件下才成立？能举一个反例吗？`, a: '先写前提清单，再举一个反例；能举反例才算懂边界。' })
  }
  return { type: 'flashcards', title: `闪卡：${name}`, items: items.slice(0, 8) }
}

/** 结尾四件套之四：一页小结（很短）。 */
function makeOnePageBlock(concept, outline) {
  const name = inline(concept, 20) || '这个概念'
  const oneLine = trimOneLine(outline?.oneLine) || genericOneLine(concept)
  const misconceptions = (Array.isArray(outline?.misconceptions) ? outline.misconceptions : [])
    .map((item) => inline(item, 100)).filter(Boolean).slice(0, 1)
  return {
    type: 'one_page',
    title: `一页小结：${name}`,
    md: `**一句话：** ${oneLine}

1. 先有一个能上手的对象（骰子、纸片、一个数字）；
2. 再问它成立的条件；
3. 公式只是“把话写短”的工具，不是主角；
4. 卡住了就回去玩弹球板 / 看推荐视频，再来一次。${misconceptions.length ? `\n\n**当天别踩：** ${misconceptions[0]}` : ''}`,
  }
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

/** 实验库入口卡：让新用户第一次就知道有哪些实验，并能一键试玩。 */
function makeLabLibraryBlock(selected = '') {
  return {
    type: 'lab_library',
    title: '实验库：先挑一个动手，再回去看讲解',
    prompt: '这里不是选择题。选一个实验，先预测、再拖滑块、最后完成一个小挑战；每个都能直接试玩。',
    labs: [
      'clt', 'regression', 'bayes', 'projectile', 'economics-supply-demand', 'custom-learning-curve',
      'market_shop', 'mayor', 'plinko_challenge',
      'math_defender', 'open_2048', 'open_hanoi', 'open_nim', 'open_life',
    ],
    selected,
  }
}

function makePlinkoGameBlock(concept) {
  return {
    type: 'game',
    game: 'plinko',
    title: '玩一局弹球板：把平的、偏的都磨成钟',
    prompt: '小球从顶部随机下落，每碰一颗钉子就等概率偏左或偏右；拖大 n（钉子层数）或小球数，看底部槽位的堆形怎么变成一座钟。',
    ballCount: 600,
    n: 8,
    distribution: 'uniform',
  }
}

function makeDiceHeavyGameBlock(concept) {
  return {
    type: 'game',
    game: 'dice_heavy',
    title: `玩一局重骰子：${inline(concept, 12) || '样本均值'}`,
    prompt: '一次掷 n 枚骰子取平均，重复很多轮；拖大 n，右侧直方图会越来越窄、越来越像钟形。',
    dice: 3,
    throws: 800,
  }
}

/** 真实沙箱 HTML：开小店 / 当市长（供需、定价、预算、分数反馈）。 */
function makeMarketGameBlock(concept) {
  const mayor = /市长|公共|预算|税收|财政|公园|道路|学校/i.test(String(concept || ''))
  return {
    type: 'game',
    game: 'market_shop',
    mode: mayor ? 'mayor' : 'shop',
    title: mayor ? '当一年市长：把预算花在刀刃上' : '开一家小店：定价、进货、看利润',
    prompt: mayor
      ? '目标：三年内把市民满意度做到 75 以上。拖动教育/道路/公园预算，注意预算不能超支；每一年都会给出分数与反馈。'
      : '目标：14 天内把现金从 100 做到 260。拖价格与进货量，需求曲线会实时移动；每天结算利润，亏了要找出原因。',
    targetProfit: mayor ? 75 : 260,
    rounds: mayor ? 3 : 14,
  }
}

/** 真实沙箱 HTML：弹球板挑战（有限小球、目标槽、得分与分布反馈）。 */
function makePlinkoChallengeGameBlock(concept) {
  return {
    type: 'game',
    game: 'plinko_challenge',
    title: '弹球板挑战：用有限小球打进目标槽',
    prompt: '亮起的槽是目标。每次投球前先预测落点，再投；进目标槽得分，偏得越远分越低。观察：单颗球很难猜，很多颗球的分布才稳定。',
    ballCount: 15,
    n: 9,
    targetScore: 30,
  }
}

const PROBABILITY_RE = /概率|贝叶斯|bayes|正态|大数|统计|中心极限|分布/i

/** 这门课用哪个小游戏：经济类用 HTML 经营游戏，概率类用弹球板 + 挑战，其余用配对/骰子。 */
function makeLessonGameBlock(concept, outline) {
  if (ECONOMICS_RE.test(inline(concept, 60))) return makeMarketGameBlock(concept)
  if (isCenterLimit(concept) || PROBABILITY_RE.test(inline(concept, 40))) return makePlinkoGameBlock(concept)
  if (/平均|均值|骰子|掷|样本|抽样|数组|求和/i.test(inline(concept, 40))) return makeDiceHeavyGameBlock(concept)
  if (/递归|汉诺塔|分治|栈|回溯/i.test(inline(concept, 60))) return makeOpenGameBlock('open_hanoi', '汉诺塔：递归的最小步数', '每次只能动一个盘，数一数盘数加一后步数怎么变', concept)
  if (/博弈|纳什|策略|nim|取子|对抗/i.test(inline(concept, 60))) return makeOpenGameBlock('open_nim', 'Nim：异或与必胜态', '先随便走两步，再观察什么时候三堆异或和为 0', concept)
  if (/复杂|涌现|元胞|生命游戏|自组织|系统/i.test(inline(concept, 60))) return makeOpenGameBlock('open_life', '生命游戏：局部规则长出全局', '只改一个细胞，看看几代后会发生什么', concept)
  if (/算术|心算|四则|乘法|除法|分数|方程|函数|导数|积分|概率|统计/i.test(inline(concept, 60))) return makeOpenGameBlock('math_defender', '数学防线：击落正确答案', '先心算正确选项，再移动飞船击落它；连击会加分', concept)
  if (/优化|搜索|状态空间|动态规划|2048/i.test(inline(concept, 60))) return makeOpenGameBlock('open_2048', '2048：状态空间与启发式', '先决定一条合并路线，再动手；每次只生一个新块', concept)
  return makeGameBlock(concept, outline)
}

function makeOpenGameBlock(game, title, prompt, concept) {
  return {
    type: 'game',
    game,
    title,
    prompt: `${prompt}。玩两分钟，再回来看「${inline(concept, 24)}」的讲解；想一想游戏里的规则和这个概念哪里同构。`,
    concept: inline(concept, 40),
  }
}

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
  const labIndex = list.findIndex((block) => block.type === 'lab_library')
  if (labIndex >= 0) head.push(...list.splice(labIndex, 1))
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

function ensureModalities(draft, { concept = '', outline = null, question = '', plan = null, now = new Date() } = {}) {
  let blocks = [...draft.ui.blocks]
  const meta = { ...draft.meta }
  const repaired = []
  const initial = validateLesson({ text: draft.text, ui: { ...draft.ui, blocks }, meta })
  const experiment = pickLessonExperiment(concept, question)

  if (!initial.checklist.conclusion) {
    const oneLine = trimOneLine(meta.oneLine || outline?.oneLine || genericOneLine(concept))
    meta.oneLine = oneLine
    blocks.unshift(makeConclusionBlock(oneLine))
    repaired.push('conclusion')
  }
  if (!blocks.some((block) => block.type === 'diagnostic')) {
    const probe = makeProbeBlock('diagnostic', concept, outline)
    if (probe) {
      blocks.splice(Math.min(1, blocks.length), 0, probe)
      repaired.push('diagnostic')
    }
  }
  // 实验库入口：新用户第一次就能看到有哪些实验可以试玩。
  if (!blocks.some((block) => block.type === 'lab_library')) {
    const insertAt = blocks[0]?.type === 'prose' && blocks[0].variant === 'summary' ? 1 : 0
    blocks.splice(Math.min(insertAt, blocks.length), 0, makeLabLibraryBlock(experiment.labId))
    repaired.push('lab_library')
  }
  if (!initial.checklist.example) {
    const insertAt = blocks[0]?.type === 'prose' && blocks[0].variant === 'summary' ? 1 : 0
    blocks.splice(insertAt, 0, makeExampleBlock(concept, outline))
    repaired.push('example')
  }
  if (!initial.checklist.visual) {
    blocks.push(makeGenericSvg(concept))
    repaired.push('visual')
  }
  if (!initial.checklist.formula) {
    blocks.push(makeFormulaBlock(concept, outline))
    repaired.push('formula')
  }
  if (!initial.checklist.experiment) {
    blocks.push(experiment.sim)
    repaired.push('experiment')
  }
  if (!initial.checklist.steps) {
    // 分步讲解：统一换成“每块 ≤2 步、每步带 action”的两块 steps（总步数 ≥3）。
    blocks = [...blocks.filter((block) => block.type !== 'steps'), ...makeActionStepsBlocks(concept)]
    repaired.push('steps')
  }
  if (!initial.checklist.counterexample) {
    blocks.push(makeCounterexampleBlock(concept, outline))
    repaired.push('counterexample')
  }
  if (!initial.checklist.quiz) {
    blocks = [...blocks.filter((block) => block.type !== 'quiz'), makeQuizBlock(concept, outline)]
    repaired.push('quiz')
  }
  if (!initial.checklist.mindmap) {
    blocks.push(makeMindmapBlock(concept, outline))
    repaired.push('mindmap')
  }
  if (!initial.checklist.game) {
    blocks.push(makeLessonGameBlock(concept, outline))
    repaired.push('game')
  }
  if (!initial.checklist.homework) {
    const mastery = Array.isArray(plan?.mastery?.concepts)
      ? plan.mastery.concepts.find((item) => item.id === concept || item.name === concept)
      : null
    const homework = buildHomeworkSchedule({ concept, plan, needsReview: Boolean(mastery && mastery.attempts > 0 && mastery.mastery < 0.6), now })
    const closingIndex = blocks.findIndex((block) => ['review_note', 'mistake_set', 'flashcards', 'one_page'].includes(block.type))
    if (closingIndex >= 0) blocks.splice(closingIndex, 0, homework.block)
    else blocks.push(homework.block)
    meta.homework = { ...homework.summary, planItems: homework.planItems }
    repaired.push('homework')
  }
  if (!initial.checklist.video_suggestion) {
    blocks.push(makeVideoSuggestion(concept, outline))
    repaired.push('video_suggestion')
  }
  if (!blocks.some((block) => block.type === 'post_check')) {
    const probe = makeProbeBlock('post_check', concept, outline)
    if (probe) {
      const closingIndex = blocks.findIndex((block) => ['review_note', 'mistake_set', 'flashcards', 'one_page'].includes(block.type))
      blocks.splice(closingIndex >= 0 ? closingIndex : blocks.length, 0, probe)
      repaired.push('post_check')
    }
  }
  if (!initial.checklist.closing) {
    for (const block of makeClosingBlocks(concept, outline)) {
      if (!blocks.some((existing) => existing.type === block.type)) blocks.push(block)
    }
    repaired.push('closing')
  }
  // 中心极限定理必须用内置 clt 实验；模型给了别的 sim 就替换。
  if (isCenterLimit(concept)) {
    const simIndex = blocks.findIndex((block) => block.type === 'sim')
    if (simIndex < 0) {
      blocks.push(makeCltSimBlock())
      repaired.push('clt_sim')
    } else if (blocks[simIndex].engine !== 'clt') {
      blocks[simIndex] = makeCltSimBlock()
      repaired.push('clt_sim')
    }
  }
  // CLT/概率类优先用 plinko 弹球板：即使模型已给了别的游戏，也补一个。
  if ((isCenterLimit(concept) || PROBABILITY_RE.test(inline(concept, 40)))
    && !blocks.some((block) => block.type === 'game' && block.game === 'plinko')) {
    blocks.push(makePlinkoGameBlock(concept))
    repaired.push('plinko_game')
  }
  // 统计课补一个真实 HTML 弹球挑战；经济课补/保留沙箱经营游戏。
  if (isCenterLimit(concept) || PROBABILITY_RE.test(inline(concept, 40))) {
    if (!blocks.some((block) => block.type === 'game' && block.game === 'plinko_challenge')) {
      const insertAt = blocks.findIndex((block) => block.type === 'game' && block.game === 'plinko')
      const challenge = makePlinkoChallengeGameBlock(concept)
      if (insertAt >= 0) blocks.splice(insertAt + 1, 0, challenge)
      else blocks.push(challenge)
      repaired.push('plinko_challenge_game')
    }
  }
  if (ECONOMICS_RE.test(inline(concept, 60))
    && !blocks.some((block) => block.type === 'game' && (block.game === 'market_shop' || block.game === 'mayor'))) {
    blocks.push(makeMarketGameBlock(concept))
    repaired.push('market_game')
  }
  // 上限/分段：块数过多时保住所有必选模态，单块正文已按段落切开。
  blocks = capLessonBlocks(blocks)
  // 交互实验前置：先玩/先预测，再读讲解。
  blocks = frontloadExperiment(blocks)
  meta.experiment = {
    engine: experiment.engine,
    labId: experiment.labId,
    title: experiment.title,
    reason: experiment.reason,
  }
  meta.segments = lessonSegments(blocks)
  return { blocks, meta, repaired }
}

function makeClosingBlocks(concept, outline) {
  return [
    makeReviewNoteBlock(concept, outline),
    makeMistakeSetBlock(concept, outline),
    makeFlashcardsBlock(concept, outline),
    makeOnePageBlock(concept, outline),
  ]
}

/**
 * 校验并补齐缺失模态（确定性；不调用模型）。
 * 输入可以是 { text, ui }、coisle.ui 文档或块数组。
 */
export function normalizeLesson(input, options = {}) {
  const opts = options || {}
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
    })
  }
  const ensured = ensureModalities(draft, {
    concept,
    outline,
    question: opts.question || '',
    plan: opts.plan || null,
    now: opts.now instanceof Date ? opts.now : new Date(opts.now || Date.now()),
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

function cltLessonBlocks() {
  return [
    { type: 'prose', variant: 'summary', title: '先记住一句话', md: CLT_SUMMARY_MD },
    {
      type: 'svg',
      title: '一眼看懂：原始数据不变，样本均值变成钟形',
      caption: '左：单次掷骰子的点数，1～6 各占 1/6；右：每 30 次取平均，重复很多次后，平均值堆成钟形。',
      viewBox: '0 0 560 220',
      ariaLabel: '左图是均匀的骰子点数分布，右图是样本均值的钟形分布',
      elements: [
        { el: 'text', x: 24, y: 20, text: '原始数据：单次掷骰子', fontSize: 12, fill: 'var(--ink-2)' },
        { el: 'line', x1: 30, y1: 170, x2: 240, y2: 170, stroke: 'var(--line-strong)', strokeWidth: 1 },
        ...[36, 68, 100, 132, 164, 196].map((x) => ({
          el: 'rect', x, y: 80, width: 24, height: 90,
          fill: 'var(--accent-soft)', stroke: 'var(--accent)', strokeWidth: 1,
        })),
        ...[36, 68, 100, 132, 164, 196].map((x, index) => ({
          el: 'text', x: x + 12, y: 188, text: String(index + 1), fontSize: 11, textAnchor: 'middle', fill: 'var(--ink-2)',
        })),
        { el: 'line', x1: 255, y1: 125, x2: 315, y2: 125, stroke: 'var(--accent)', strokeWidth: 2 },
        { el: 'path', d: 'M315 125 L305 118 M315 125 L305 132', stroke: 'var(--accent)', strokeWidth: 2, fill: 'none' },
        { el: 'text', x: 285, y: 105, text: '每次取 n 个求平均', fontSize: 12, textAnchor: 'middle', fill: 'var(--ink-1)' },
        { el: 'text', x: 350, y: 20, text: '样本均值：n=30，重复很多次', fontSize: 12, fill: 'var(--ink-2)' },
        { el: 'line', x1: 320, y1: 170, x2: 540, y2: 170, stroke: 'var(--line-strong)', strokeWidth: 1 },
        {
          el: 'path',
          d: 'M330 170 C360 170 370 150 380 115 C390 80 400 62 430 62 C460 62 470 80 480 115 C490 150 500 170 530 170 Z',
          fill: 'var(--accent-soft)', stroke: 'var(--accent)', strokeWidth: 2,
        },
        { el: 'line', x1: 430, y1: 62, x2: 430, y2: 170, stroke: 'var(--ink-2)', strokeWidth: 1, strokeDasharray: '4 4' },
        { el: 'text', x: 430, y: 190, text: 'μ = 3.5', fontSize: 12, textAnchor: 'middle', fill: 'var(--ink-1)' },
        { el: 'text', x: 430, y: 44, text: '平均值的波动 ≈ σ/√n', fontSize: 12, textAnchor: 'middle', fill: 'var(--ink-2)' },
      ],
    },
    { type: 'steps', title: '分步讲解①：先把骰子摆到桌上', items: CLT_STEPS_A },
    { type: 'prose', variant: 'intuition', title: '先动手感受一圈', md: '**动手动作：** 找 6 枚硬币当一个骰子组，掷 10 次，每次都记录“平均点数”。你会发现：单次可能很飘（有时 2，有时 5），但把 10 次平均再看，数字开始往 3.5 挤。这就是“平均就把随机抹平了”的手感。' },
    { type: 'quiz', title: '小狗题①：先暖暖手', items: CLT_PUPPY_QUIZ },
    { type: 'steps', title: '分步讲解②：动手算一遍', items: CLT_STEPS_B },
    { type: 'prose', variant: 'formal', title: '公式、符号与推导', md: CLT_FORMAL_MD },
    makeCltPlotBlock(),
    makeCltSimBlock(),
    { type: 'prose', variant: 'counterexample', title: '反例与边界：什么时候不灵', md: CLT_COUNTER_MD },
    makeRetellBlock('中心极限定理', null),
    { type: 'quiz', title: '小狗题②：检查理解（还是很简单）', items: CLT_QUIZ },
    { type: 'diagram', layout: 'radial', title: '思维导图：中心极限定理', tree: CLT_MINDMAP },
    {
      type: 'game',
      game: 'matching',
      title: '玩一局：把术语和解释配对',
      prompt: '先凭记忆配对，再回看课程；配对错误的地方，就是需要复习的地方。',
      items: CLT_GAME,
    },
    makePlinkoGameBlock('中心极限定理'),
    makeVideoSuggestion('中心极限定理', null),
    ...makeClosingBlocks('中心极限定理', null),
  ]
}

// ------------------------------------------------------------------
// 通用兜底课程
// ------------------------------------------------------------------

function genericLessonBlocks(concept) {
  const name = inline(concept, 24) || '这个概念'
  const domain = lessonDomain(name)
  const intro = {
    stats: '先分清“在平均什么、样本多大、方差是否有限”，再看结论能不能外推。',
    geometry: '先把已知与所求画在同一张图上，再找相似、全等、勾股或坐标关系。',
    physics: '先选对象与参考系，再写方向与单位，最后用现象或数据检查符号是否合理。',
    economics: '先确定决策者、约束和目标，再比较边际收益与边际成本，最后看均衡怎么移动。',
    general: '先抓对象、条件与结论，再用一个具体例子把它跑一遍。',
  }[domain]
  const experiment = makeExampleSimBlock(concept)
  return [
    {
      type: 'prose',
      variant: 'summary',
      title: '先记住一句话',
      md: String.raw`**一句话结论：** ${genericOneLine(concept)}

**先用大白话说一遍：** 「${name}」不是一串要背的句子，而是一套“什么对象、在什么条件下、能推出什么”的规则。你真正要练的是：看到一道题，能判断它属于哪类，条件够不够，然后一步一步算下去。

**这一域的抓手：** ${intro}

**学习顺序：** 先看直觉图 → 跟着分步讲解动手做 → 做几道小狗题 → 错了就来“错题再讲” → 再动手调一次参数 → 用反例检查自己是不是只记住了表面。`,
    },
    makeGenericSvg(concept),
    ...makeActionStepsBlocks(concept),
    makeQuizBlock(concept, null),
    makeRetellBlock(concept, null),
    makeFormulaBlock(concept, null),
    experiment,
    makeCounterexampleBlock(concept, null),
    makeQuizBlock(concept, null),
    makeMindmapBlock(concept, null),
    makeLessonGameBlock(concept, null),
    makeVideoSuggestion(concept, null),
    ...makeClosingBlocks(concept, null),
  ]
}

/**
 * 无模型也能直接上线的完整课程。对「中心极限定理」为高质量内置课程。
 */
export function buildLessonFallback(concept, options = {}) {
  const topicCandidate = normalizeConcept(concept) || inline(concept, 60) || '这个概念'
  const topic = usableConcept(topicCandidate) ? topicCandidate : '这个概念'
  const clt = isCenterLimit(topic)
  const raw = clt ? cltLessonBlocks() : genericLessonBlocks(topic)
  const title = clt ? CLT_TITLE : `${inline(topic, 30)}：一节课讲透`
  const oneLine = clt ? CLT_ONE_LINE : genericOneLine(topic)
  const lesson = normalizeLesson({
    text: '',
    ui: { protocol: UI_PROTOCOL, meta: { fallbackText: oneLine }, blocks: raw },
    meta: { concept: topic, title, oneLine },
  }, {
    concept: topic,
    title,
    oneLine,
    source: 'fallback',
    question: options.question || '',
    plan: options.plan || null,
    now: options.now instanceof Date ? options.now : new Date(options.now || Date.now()),
  })
  lesson.meta.source = 'fallback'
  lesson.meta.reason = lesson.meta.reason || 'no_model'
  return lesson
}

// ------------------------------------------------------------------
// 模型两段式生成
// ------------------------------------------------------------------

async function callJsonWithRetry(callModel, payload, { label = 'lesson', timeoutMs = 45000, retries = 1, accept = (json) => Boolean(json) } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const raw = await withTimeout(callModel(payload), timeoutMs, label)
      const json = extractJson(String(raw ?? ''))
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

async function generateOutline({ concept, question, context, callModel, learnerBrief = '', timeoutMs = 30000 }) {
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildOutlinePrompt({ concept, question, context, learnerBrief }) }],
    temperature: 0.5,
    maxTokens: 1800,
  }, {
    label: 'lesson_outline',
    timeoutMs,
    retries: 1,
    accept: (value) => Boolean(value) && typeof value === 'object',
  })
  return normalizeOutline(json, concept)
}

async function generateSection({ concept, outline, chapter, index, total, callModel, timeoutMs = 30000 }) {
  const accept = (json) => {
    const payload = json?.chapter && typeof json.chapter === 'object' ? json.chapter : json
    const blocks = Array.isArray(payload?.blocks) ? payload.blocks : Array.isArray(payload) ? payload : []
    return blocks.length > 0
  }
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildSectionPrompt({ concept, outline, chapter, index, total }) }],
    temperature: 0.5,
    maxTokens: 2200,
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

function qualityOf(lesson) {
  const report = validateLesson(lesson)
  const chars = countChars(lesson.text)
  const ok = chars >= 800
    && report.checklist.formula
    && report.checklist.steps
    && report.checklist.experiment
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
  const canModel = useModel !== false && typeof callModel === 'function'

  if (!canModel) {
    const fallback = buildLessonFallback(topic, { question: asked, plan, now })
    fallback.meta.reason = typeof callModel === 'function' ? 'model_disabled' : 'no_model'
    fallback.meta.model = profileSnapshot(profile)
    return fallback
  }

  const stages = { outline: false, chapters: 0, sections: 0, rewrite: false, repair: false }
  // 模型轮次总预算必须留在云端 55 秒上限内：留 10 秒给组装与落库，
  // 超预算的章节直接跳过，交付已生成的部分而不是整单失败。
  const deadline = Date.now() + 45000
  const left = () => Math.max(0, deadline - Date.now())
  try {
    const outline = await generateOutline({
      concept: topic,
      question: asked,
      context: contextText,
      callModel,
      learnerBrief,
      timeoutMs: Math.max(5000, Math.min(30000, left())),
    })
    stages.outline = true
    const chapters = outline.chapters.slice(0, 6)
    stages.chapters = chapters.length
    const rawBlocks = []
    for (const [index, chapter] of chapters.entries()) {
      if (left() < 8000) break
      try {
        const blocks = await generateSection({
          concept: topic,
          outline,
          chapter,
          index,
          total: chapters.length,
          callModel,
          timeoutMs: Math.max(5000, Math.min(30000, left() - 4000)),
        })
        rawBlocks.push(...blocks)
        stages.sections += 1
      } catch {
        // 单章失败不拖垮整节课；后面的硬校验会补。
      }
    }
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
      })
      recovered.meta.stages = stages
      recovered.meta.source = 'hybrid'
      recovered.meta.reason = 'sections_failed_outline_recovered'
      recovered.meta.model = profileSnapshot(profile)
      if (!qualityOf(recovered).ok) {
        const fallback = buildLessonFallback(topic, { question: asked, plan, now })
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
    if (!before.ok && left() > 8000) {
      try {
        const extra = await repairLesson({
          concept: topic,
          missing: before.missing,
          outline,
          draft: draft.text,
          callModel,
          timeoutMs: Math.max(5000, Math.min(25000, left() - 3000)),
        })
        if (extra.length) {
          const normalizedExtra = normalizeRawBlocks(extra).blocks
          draft = prepareDraft([...draft.ui.blocks, ...normalizedExtra], {
            concept: topic,
            outline,
            title: draft.meta.title,
            oneLine: draft.meta.oneLine,
            source: 'model',
          })
          stages.repair = true
        }
      } catch {
        // 补块失败，交给确定性兜底。
      }
    }
    before = validateLesson(draft)

    // 仍缺的模态用确定性模板补齐。
    const final = normalizeLesson(draft, {
      concept: topic,
      outline,
      question: asked,
      plan,
      now,
      title: draft.meta.title,
      oneLine: draft.meta.oneLine,
      source: 'model',
    })
    final.meta.stages = stages
    final.meta.missingBefore = missingBefore
    final.meta.model = profileSnapshot(profile)
    final.meta.quality = qualityOf(final)

    if (!final.meta.quality.ok) {
      const fallback = buildLessonFallback(topic, { question: asked, plan, now })
      fallback.meta.stages = stages
      fallback.meta.reason = 'quality_gate'
      fallback.meta.model = profileSnapshot(profile)
      return fallback
    }

    final.meta.source = stages.rewrite || stages.repair || final.meta.repaired.length ? 'hybrid' : 'model'
    final.meta.reason = ''
    // qualityOf 里有 report，避免把大对象塞进 meta。
    delete final.meta.quality.report
    return final
  } catch (error) {
    // 模型失败时不再冒充“完整课程”：把错误交给上层，让主对话明确重试。
    const failure = new Error(`课程生成失败：${inline(error?.message || error, 160)}`)
    failure.code = 'LESSON_MODEL_FAILED'
    failure.statusCode = 502
    failure.cause = error
    throw failure
  }
}

/**
 * 视频真实性核验：模型给的 BV 号/链接必须由视频站自己确认存在，且标题与要讲的概念对得上。
 * 核验不了就降级成「去 B 站/YouTube 搜索」链接，而不是留一个可能根本不存在或文不对题的播放器。
 * verify 由调用方注入（云端/本地传 videoMeta），传空则跳过——保证纯函数测试不碰网络。
 */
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
  const normalized = normalizeUiDocument({ protocol: UI_PROTOCOL, blocks })
  const text = [oneLine, intuition, example, pitfall, nextAction ? `下一步：${nextAction}` : ''].filter(Boolean).join('\n\n')
  return {
    text: soft(text, 2000) || `关于「${name}」的短讲`,
    ui: normalized.doc || { protocol: UI_PROTOCOL, meta: { fallbackText: name }, blocks: [] },
    meta: { concept: name, depth: 'brief', source: 'model', reason: '', model: profileSnapshot(profile), generatedAt: now.toISOString() },
  }
}

/** 讲题分级：默认仍给完整课程；只有「问法本身很窄」才走一屏短讲，避免把简单问题过度加工。 */
export function lessonDepth({ concept = '', question = '', plan = null, depth = 'auto' } = {}) {
  if (depth === 'brief' || depth === 'full') return depth
  const asked = String(question || '').trim()
  // 明确要系统学，或带着课程/计划上下文：整节课。
  if (/完整一节|系统讲|从头讲|整套|课程|章节|第.章|规划|复习计划|备考|讲一下|讲讲|教我|带我学|推导|证明/.test(asked)) return 'full'
  if (plan && Array.isArray(plan.courses) && plan.courses.length) return 'full'
  // 窄问句：定义型、原因型、对比型、单步操作型，或一句话的小问句。
  const narrow = /^(什么是|啥是|何谓|解释一下|怎么理解|如何理解|为什么不|为什么|什么区别|啥区别|区别是|怎么算|如何算|怎么证)/.test(asked)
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

export async function handleLessonRequest({ body = {}, callModel = null, profile = null, useModel = true, verifyMedia = null, learnerBrief = '', learnerState = null } = {}) {
  const source = body && typeof body === 'object' ? body : {}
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
  const depth = lessonDepth({ concept, question, plan, depth: inline(source.depth || 'auto', 12) })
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
    })
  result.meta.request = {
    concept: result.meta.concept || concept,
    question: inline(question, 200),
    useModel: wantsModel,
    depth,
    planAttached: Boolean(plan),
  }
  // 视频必须经过真实核验才允许出现在课程里（由调用方注入 videoMeta）。
  const media = await verifyLessonMedia(result.ui, { concept: result.meta.concept || concept, verify: verifyMedia })
  if (media.verified || media.downgraded) result.meta.media = media
  // G-披露：这一课的解法要素已经在之前的轮次里说够了，就只剥答案，不假装无事发生。
  const episode = result.meta.concept || concept || 'default'
  const gate = shouldWithhold(plan?.disclosure, { episodeId: episode, conceptId: episode })
  if (gate.blocked) withholdSolutions(result, gate)
  return result
}