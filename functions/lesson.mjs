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
import {
  buildOutlinePrompt,
  buildRepairPrompt,
  buildRewritePrompt,
  buildSectionPrompt,
  LESSON_SYSTEM_PROMPT,
} from './lesson-prompt.mjs'

export const LESSON_MODALITIES = Object.freeze([
  'conclusion', 'example', 'visual', 'formula', 'experiment',
  'steps', 'counterexample', 'quiz', 'mindmap', 'game',
  'video_suggestion', 'closing',
])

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
  video_suggestion: '视频/百科建议',
  closing: '结尾四件套（复习笔记+错题集+闪卡+一页小结）',
}

const SECTION_BLOCK_TYPES = new Set(['prose', 'svg', 'plot', 'sim', 'steps', 'figure', 'compare', 'icon'])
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
  return (Array.isArray(blocks) ? blocks : []).slice(0, 24).map((block) => {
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
    return block
  })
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
      parts.push(`## ${block.title || '小游戏'}\n\n${block.prompt || '把术语和解释配对。'}`)
      continue
    }
    if (block.type === 'compare') {
      const header = (block.columns || []).join(' | ')
      const rows = (block.rows || []).map((row) => row.join(' | ')).join('\n')
      parts.push(`## ${block.title || '对比'}\n\n${header}\n${rows}`)
      continue
    }
    if (block.type === 'video_suggestion') {
      const link = block.url || `${block.provider} · ${block.id || ''}`
      parts.push(`## 你也可以看这个：${block.title || '换个说法再看一遍'}\n\n${block.reason || '换一种表达，可能一下就通了。'}\n\n> 播放/阅读：${link}`)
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
    if (block.type === 'game' && (block.game === 'plinko' || block.game === 'dice_heavy')) {
      parts.push(`## ${block.title || (block.game === 'plinko' ? '弹球板' : '重骰子')}\n\n${block.prompt || '动手玩一局，直观感受随机叠加→钟形。'}`)
      continue
    }
  }
  return blockText(parts.filter(Boolean).join('\n\n'), 12000)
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
  const hasVideoSuggestion = blocks.some((block) => block.type === 'video_suggestion')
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
      videos: blocks.filter((block) => block.type === 'video_suggestion').length,
    },
  }
}

// ------------------------------------------------------------------
// 确定性补全素材
// ------------------------------------------------------------------

function genericOneLine(concept) {
  const name = inline(concept, 16)
  if (!name) return '先抓定义，再看条件，最后用它解决一个具体问题。'
  return trimOneLine(`先抓定义，再看条件，最后用「${name}」解决一个具体问题。`)
}

// ------------------------------------------------------------------
// 学习档案（learnerProfile）与长期项目归因（conclusion）
// ------------------------------------------------------------------

const LEARNER_BASE_PROFILE = Object.freeze({
  who: '怕数字、想要直观、容易走神、看到长文就烦、喜欢有人逼着的普通学生',
  fearNumbers: 'high',
  preferVisual: true,
  preferConcrete: true,
  needsPacing: true,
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

function makeExampleSimBlock(concept) {
  const engine = simEngineFor(concept)
  if (engine === 'clt') return makeCltSimBlock()
  if (engine && engine !== 'model') {
    return {
      type: 'sim',
      engine,
      title: `动手实验：${inline(concept, 20)}`,
      caption: '先在心里预测，再拖动滑块；观察曲线、残差或后验怎么响应。',
      controls: [],
      predict: {
        prompt: '动手前先猜：改变一个参数，结果会往哪边变？',
        options: ['变大', '变小', '基本不变'],
      },
      task: '先写下预测，再调参数验证；如果和预测相反，说出为什么。',
    }
  }
  return makeGenericPlotBlock(concept)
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
function makeVideoSuggestion(concept, outline) {
  const given = outline?.videoSuggestion && typeof outline.videoSuggestion === 'object' ? outline.videoSuggestion : null
  if (given) {
    const provider = ['bilibili', 'youtube', 'baike', 'wiki'].includes(given.provider) ? given.provider : ''
    const title = inline(given.title, 120)
    const url = /^https:\/\//i.test(String(given.url || '')) ? String(given.url).slice(0, 500) : ''
    const id = inline(given.id, 120)
    if (provider && title && (url || id)) {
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
  const known = {
    中心极限定理: { provider: 'wiki', title: '维基百科：中心极限定理（有 Galton 板动图）', url: 'https://zh.wikipedia.org/wiki/中心极限定理', reason: '你也可以看这个：把「样本均值 vs 原始数据」用另一篇图文再顺一遍，顺便看一眼 Galton 弹球板。' },
    贝叶斯定理: { provider: 'wiki', title: '维基百科：贝叶斯定理（先验/后验/似然）', url: 'https://zh.wikipedia.org/wiki/贝叶斯定理', reason: '你也可以看这个：用一个「检查是否患病」的例子，把先验与后验再讲一遍。' },
  }
  const hit = known[inline(concept, 40)]
  if (hit) return { type: 'video_suggestion', ...hit }
  return {
    type: 'video_suggestion',
    provider: 'wiki',
    title: `维基百科：${name}`,
    url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(name)}`,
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

const PROBABILITY_RE = /概率|贝叶斯|bayes|正态|大数|统计|中心极限|回归|分布/i

/** 这门课用哪个小游戏：CLT/概率类优先 plinko，其次骰子，其余用配对。 */
function makeLessonGameBlock(concept, outline) {
  if (isCenterLimit(concept) || PROBABILITY_RE.test(inline(concept, 40))) return makePlinkoGameBlock(concept)
  if (/平均|均值|骰子|掷|样本|抽样|数组|求和/i.test(inline(concept, 40))) return makeDiceHeavyGameBlock(concept)
  return makeGameBlock(concept, outline)
}

function simEngineFor(concept) {
  if (isCenterLimit(concept)) return 'clt'
  if (/线性回归|回归分析|regression|\bols\b/i.test(concept)) return 'regression'
  if (/贝叶斯|bayes|后验|先验/i.test(concept)) return 'bayes'
  if (/抛体|平抛|斜抛|projectile|运动学/i.test(concept)) return 'projectile'
  return ''
}

// ------------------------------------------------------------------
// 模态补全
// ------------------------------------------------------------------

function ensureModalities(draft, { concept = '', outline = null } = {}) {
  let blocks = [...draft.ui.blocks]
  const meta = { ...draft.meta }
  const repaired = []
  const initial = validateLesson({ text: draft.text, ui: { ...draft.ui, blocks }, meta })

  if (!initial.checklist.conclusion) {
    const oneLine = trimOneLine(meta.oneLine || outline?.oneLine || genericOneLine(concept))
    meta.oneLine = oneLine
    blocks.unshift(makeConclusionBlock(oneLine))
    repaired.push('conclusion')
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
    blocks.push(simEngineFor(concept) ? makeExampleSimBlock(concept) : makeGenericPlotBlock(concept))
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
  if (!initial.checklist.video_suggestion) {
    blocks.push(makeVideoSuggestion(concept, outline))
    repaired.push('video_suggestion')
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
  const ensured = ensureModalities(draft, { concept, outline })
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
    repaired: [...(ensured.meta.repaired || []), ...ensured.repaired],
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
  const experiment = simEngineFor(concept) ? makeExampleSimBlock(concept) : makeGenericPlotBlock(concept)
  return [
    {
      type: 'prose',
      variant: 'summary',
      title: '先记住一句话',
      md: String.raw`**一句话结论：** ${genericOneLine(concept)}

**先用大白话说一遍：** 「${name}」不是一串要背的句子，而是一套“什么对象、在什么条件下、能推出什么”的规则。你真正要练的是：看到一道题，能判断它属于哪类，条件够不够，然后一步一步算下去。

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
export function buildLessonFallback(concept) {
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
  }, { concept: topic, title, oneLine, source: 'fallback' })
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

async function generateOutline({ concept, question, context, callModel, timeoutMs = 30000 }) {
  const json = await callJsonWithRetry(callModel, {
    system: LESSON_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildOutlinePrompt({ concept, question, context }) }],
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
    const fallback = buildLessonFallback(topic)
    fallback.meta.reason = typeof callModel === 'function' ? 'model_disabled' : 'no_model'
    fallback.meta.model = profileSnapshot(profile)
    return fallback
  }

  const stages = { outline: false, chapters: 0, sections: 0, rewrite: false, repair: false }
  const deadline = Date.now() + 100000
  const left = () => Math.max(0, deadline - Date.now())
  try {
    const outline = await generateOutline({
      concept: topic,
      question: asked,
      context: contextText,
      callModel,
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
        title: outline.title,
        oneLine: outline.oneLine,
        source: 'model',
      })
      recovered.meta.stages = stages
      recovered.meta.source = 'hybrid'
      recovered.meta.reason = 'sections_failed_outline_recovered'
      recovered.meta.model = profileSnapshot(profile)
      if (!qualityOf(recovered).ok) {
        const fallback = buildLessonFallback(topic)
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
      title: draft.meta.title,
      oneLine: draft.meta.oneLine,
      source: 'model',
    })
    final.meta.stages = stages
    final.meta.missingBefore = missingBefore
    final.meta.model = profileSnapshot(profile)
    final.meta.quality = qualityOf(final)

    if (!final.meta.quality.ok) {
      const fallback = buildLessonFallback(topic)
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
    const fallback = buildLessonFallback(topic)
    fallback.meta.stages = stages
    fallback.meta.reason = `model_failed: ${inline(error?.message || error, 160)}`
    fallback.meta.model = profileSnapshot(profile)
    return fallback
  }
}

/**
 * 给 POST /api/teach/lesson 用的纯函数。
 * body: { concept?, topic?, question?, message?, context?, useModel? }
 * callModel: async ({ system, messages, temperature, maxTokens }) => string
 */
export async function handleLessonRequest({ body = {}, callModel = null, profile = null, useModel = true } = {}) {
  const source = body && typeof body === 'object' ? body : {}
  const question = inline(source.question || source.message || source.prompt || source.text, 800)
  const explicit = inline(source.concept || source.topic || source.subject, 120)
  const explicitTopic = normalizeConcept(explicit)
  const askedTopic = extractConcept(question)
  const concept = (usableConcept(explicitTopic) && !GENERIC_SUBJECT_RE.test(explicitTopic))
    ? explicitTopic
    : (usableConcept(askedTopic) ? askedTopic : (usableConcept(explicitTopic) ? explicitTopic : ''))
  const context = source.context ?? source.notes ?? source.material ?? ''
  const wantsModel = useModel !== false && source.useModel !== false
  const result = await buildLesson({
    concept,
    question,
    context,
    callModel,
    useModel: wantsModel,
    profile,
  })
  result.meta.request = {
    concept: result.meta.concept || concept,
    question: inline(question, 200),
    useModel: wantsModel,
  }
  return result
}