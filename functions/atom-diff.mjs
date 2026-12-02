/**
 * COISLE v7 · 块级重生成的校验边界（架构图 GUI.REGEN --「原子diff」--> G2）
 * ------------------------------------------------------------
 * 要堵住的那一个洞：学生/模型说「这块重新排一下」，路由把新块存回去，顺手沿用了旧块的
 * 查证戳。只改配色字号时这是对的；一旦新块里冒出一条没查过的事实原子（多了一个数字、
 * 换了一张数据表、把「约 3 倍」写成「3.2 倍」），沿用旧戳就是**事实校验逃逸**。
 * 提示词管不住这件事——它只能要求模型「别加新数字」，加没加得有人对着算。
 * 所以本模块把这条边做成可程序判定的规则：
 *   1) blockAtoms(block)     —— 逐通道抽块里的事实原子（复用 assembly 的抽取器，不另写一套）；
 *   2) diffAtoms(before,after)—— added / removed / unchanged / cosmeticOnly；
 *   3) mayReuseStamps(...)   —— 旧查证戳能不能复用，四条显式规则 + 戳覆盖率与支撑资格复检；
 *   4) regenerationPlan(...)  —— 一批新块对一批旧块，逐块出决策并汇总 stats；
 *   5) explainReuseDecision —— 把决策翻成人话，写进事件与前端提示。
 * 边界与分工（避免和既有模块重复判定）：
 *   - 块类型合法性、图注/来源「有没有」由 block-registry 的 validateBlock / enforceRegistry 管；
 *     本模块只管「来源换了没换」和「原子多了没多」，并在缺来源时直接判不可复用。
 *   - 戳的抽取与归一化复用 assembly 的 extractFactAtoms / factKey / normalizeStampedAtoms /
 *     isSoleSupportEligible，保证 GUI.REGEN 与 S4 组装层用的是同一套原子口径。
 * 不做的事：不发网络请求、不读写文件、不调模型、不写事件账本、无模块级可变状态。
 *   所有输入按不可信处理：先防御式归一化再计算，上限见本文件常量，任何畸形输入只降级
 *   不抛异常，且判定偏保守（判不准就当「要重查」）。同一输入两次结果必须 deepEqual。
 */

import {
  extractFactAtoms,
  factKey,
  isSoleSupportEligible,
  normalizeStampedAtoms,
} from './assembly.mjs'
import { blockSpec } from './block-registry.mjs'

/* ------------------------------ 常量 ------------------------------ */

/** 单块正文上限：与 ui-protocol 的 CODE_LIMITS.chars（24000）同档，再长先截断再抽。 */
export const MAX_BLOCK_CHARS = 24000
/** 单块原子上限：超了就说明这块没法逐条对账，保守判「全部重查」。 */
export const MAX_ATOMS_PER_BLOCK = 160
/** diff 三段各自的上限，防止一条超长列表把响应与事件账本撑爆。 */
export const MAX_DIFF_LIST = 120
/** 一次重生成请求最多处理的块数（与注册表 blocks 上限同量级）。 */
export const MAX_BLOCKS = 64
/** 块内嵌套对象的递归深度上限。 */
export const MAX_WALK_DEPTH = 6
/** 单个字符串叶子的长度上限。 */
export const MAX_LEAF_CHARS = 4000
/** 理由码与解释句的上限。 */
export const MAX_REASONS = 8
export const MAX_EXPLAIN_CHARS = 220
/** 来源引用条数上限。 */
export const MAX_EVIDENCE_REFS = 48

/** 判定理由码：写进事件与前端，别用自由文本当状态。 */
export const REUSE_REASONS = Object.freeze({
  COSMETIC_ONLY: 'cosmetic_only',
  ATOMS_REMOVED: 'atoms_removed',
  NEW_ATOMS: 'new_atoms',
  MISSING_EVIDENCE: 'missing_evidence',
  EVIDENCE_CHANGED: 'evidence_changed',
  TYPE_CHANGED: 'type_changed',
  NO_STAMPS: 'no_stamps',
  UNSTAMPED_ATOMS: 'unstamped_atoms',
  INELIGIBLE_SUPPORT: 'ineligible_support',
  ATOM_BUDGET_EXCEEDED: 'atom_budget_exceeded',
  NO_PREVIOUS_BLOCK: 'no_previous_block',
  INVALID_BLOCK: 'invalid_block',
})

/** 原子通道：prose=文字与图注，code=代码正文，data=图表数据点。 */
export const ATOM_CHANNELS = Object.freeze(['prose', 'code', 'data'])

/* --------------------------- 归一化工具 --------------------------- */

const str = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null)
const asList = (value) => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value])

/* --------------------- 排版数字排除规则（关键） --------------------- *
 * 为什么必须有这张表：assembly 的 number 规则会把「任何裸数字」当事实原子。
 * 重生成的 99% 请求只是换配色、调字号、挪坐标，如果这些数字进了原子集合，
 * added 永远非空 → 每次改样式都要重查 → 校验边界没人用（一喊狼来了就没人听）。
 * 反过来，把真实数据当排版数字剔掉更糟（漏查）。所以规则只针对**明确的排版语法**，
 * 并且分两种作用域：
 *   scope 'all'  —— 颜色字面量与带 CSS 量纲的值：无论在正文还是代码里都是排版；
 *   scope 'code' —— 标记/脚本结构（样式表、几何属性、path、循环与定时）：
 *                    只作用于 code/markup 通道。正文里写「移项得 x = 5」是数学结论，
 *                    必须留在原子集合里，不能被当成坐标抹掉。
 * 有歧义的裸数字数组（可能是题面数据）一律保留：宁可多查一条，不放走一条。
 * ------------------------------------------------------------------ */
const CSS_UNITS = 'px|rem|em|pt|pc|vh|vw|vmin|vmax|ch|ex|fr|deg|grad|rad|turn|ms|dpi'
const GEOM_ATTRS = 'x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|dx|dy|width|height|viewBox|points|transform|preserveAspectRatio|stroke-width|stroke-dasharray'
/* 裸等号形式只认「整数坐标」，且不含 r / z：
 * 统计课里的 r=0.95（相关系数）、z=2.5（标准分）是真事实，不能被当成圆心半径抹掉。 */
const COORD_NAMES = 'x|y|x1|x2|y1|y2|cx|cy|dx|dy|rx|ry|width|height|top|left|right|bottom'
const STYLE_PROPS = 'font-size|font-weight|font-family|line-height|letter-spacing|margin|padding|border|border-radius|border-width|border-color|background|background-color|color|gap|row-gap|column-gap|top|left|right|bottom|inset|opacity|z-index|flex|flex-basis|grid-[a-z-]+|box-shadow|text-shadow|filter|backdrop-filter|transform|translate[XY]?|scale[XY]?|rotate|transition|transition-duration|animation|animation-duration|animation-delay|delay|duration|timing-function|easing|cursor|overflow|display|visibility'

export const COSMETIC_RULES = Object.freeze([
  ['css-color-fn', /\b(?:rgba?|hsla?|hwb|lab|lch|color-mix)\s*\([^)]{0,80}\)/gi, 'all', '函数式颜色：括号里是通道值与 alpha'],
  ['css-color-hex', /#[0-9a-fA-F]{3,8}\b/g, 'all', '十六进制颜色：#1a2b3c 会被 number 规则读成「1」这种假原子'],
  ['css-var-calc', /\b(?:var|calc)\s*\([^)]{0,120}\)/gi, 'all', 'CSS 变量与 calc：布局算式，不是事实'],
  ['css-unit', new RegExp(`(?<![\\w.])\\d+(?:\\.\\d+)?(?:${CSS_UNITS})\\b`, 'g'), 'all', '带 CSS 长度/角度/时长单位的值：排版量纲，不是题面数据'],
  ['style-tag', /<style[^>]*>[\s\S]{0,6000}?<\/style>/gi, 'code', '整段样式表：里面只有尺寸、配色、时长'],
  ['inline-style', /\bstyle\s*=\s*(?:"[^"]{0,2000}"|'[^']{0,2000}')/gi, 'code', '内联 style 属性同上'],
  ['geom-quoted', new RegExp(`\\b(?:${GEOM_ATTRS})\\s*(?:=\\s*(?:"[^"]{0,200}"|'[^']{0,200}')|:\\s*[+-]?\\d+(?:\\.\\d+)?)`, 'gi'), 'code', '几何属性（x="120" / r: 9 / viewBox="0 0 320 200"）：画布尺寸与轮廓'],
  ['setattribute-geom', new RegExp(`\\bsetAttribute\\s*\\(\\s*["'](?:${GEOM_ATTRS})["']\\s*,\\s*[+-]?\\d+(?:\\.\\d+)?\\s*\\)`, 'gi'), 'code', 'setAttribute 设的几何值：同属排版'],
  ['coord-int', new RegExp(`\\b(?:${COORD_NAMES})\\s*=\\s*[+-]?\\d+\\b`, 'gi'), 'code', '整数坐标赋值（x=120）：布局量，不是可查证事实'],
  ['path-data', /\b(?:d|path)\s*=\s*(?:"[MOZLCHVSTQAZzoclhvstq][^"]{0,800}"|'[MOZLCHVSTQAZzoclhvstq][^']{0,800}')/gi, 'code', 'SVG path 数据：纯轮廓'],
  ['style-decl', new RegExp(`\\b(?:${STYLE_PROPS})\\s*[:=]\\s*(?:"[^"]{0,120}"|'[^']{0,120}'|[^;"'}\\n]{0,120})`, 'gi'), 'code', '样式声明与样式字段赋值：改字号/间距不该触发重查'],
  ['js-loop', /\bfor\s*\([^{}]{0,160}\)|\bwhile\s*\(\s*[ij]\s*[<>]=?\s*\d+\s*\)/gi, 'code', '循环边界：动画与迭代实现细节'],
  ['js-timer', /\b(?:setTimeout|setInterval|clearTimeout|clearInterval|requestAnimationFrame|sleep|wait)\s*\([^)]{0,120}\)/gi, 'code', '定时与帧调用：时长是交互参数'],
])

/**
 * 去掉排版数字（保留空格占位，避免相邻词被粘成新 token）。
 * @param {string} input 原文
 * @param {{scope?:'all'|'code'}} options scope='code' 时连标记/脚本规则一起剥（代码通道用）
 */
export function stripCosmetic(input, { scope = 'all' } = {}) {
  try {
    let body = str(input, MAX_BLOCK_CHARS)
    for (const [, re, ruleScope] of COSMETIC_RULES) {
      if (ruleScope !== 'all' && scope !== 'code') continue
      body = body.replace(re, ' ')
    }
    return body
  } catch {
    return ''
  }
}

/* code 块的正文字段：这些字符串只在 code 通道里过一遍（先剥排版数字再抽事实），
 * 不混进 prose 通道，否则同一串字符会被抽两遍、两边的截断口径还不一致。 */
const CODE_TEXT_KEYS = new Set(['code', 'srcdoc', 'html', 'script', 'body', 'mermaid', 'svg'])

/* code 块里「额外」要抓的事实：数字常量、带物理量纲的值、声称的统计量。
 * kind 一律映射回 assembly 的原子词表（number / percent），这样同一数字在
 * 正文与代码里算同一条原子（按 key 去重），不会因为换了通道就误判成新增事实。 */
const CODE_FACT_PATTERNS = [
  ['number', /(?:const|let|var)\s+[A-Za-z_$][\w$]{0,30}\s*=\s*[+-]?\d+(?:\.\d+)?/gi, (m) => (m.match(/[+-]?\d+(?:\.\d+)?$/) || [])[0] ?? ''],
  ['number', /(?<![A-Za-z0-9_.])[+-]?\d+(?:\.\d+)?\s*(?:m\/s(?:²|2|\/s)?|km\/h|kg|mg|μg|µg|mol\/L|mol\/m3|mol·L|g\/L|J\/kg|kPa|MPa|GPa|Hz|kHz|MHz|nm|μm|µm|℃|°C|°F|lx|cd|V\b|A\b|Ω)\b/gi, (m) => m],
  ['percent', /(?:通过率|合格率|准确率|精确率|成功率|命中率|召回率|转化率|回收率|错误率|失败率|满意度|完课率|复现率|置信度)\s*(?:约|达到|超过|低于|高于|为|是|=|:)?\s*[+-]?\d+(?:\.\d+)?\s*%/gi, (m) => (m.match(/\d+(?:\.\d+)?\s*%/)||[''])[0]],
  ['number', /(?:样本量|样本数|重复次数|题量|条目数|总人数|n)\s*(?:约|达到|超过|=|:)?\s*[+-]?\d+(?:\.\d+)?/gi, (m) => (m.match(/[+-]?\d+(?:\.\d+)?$/)||[''])[0]],
]

/* 只影响「这块的内容文字」的键：样式/布局/交互参数，不是事实载体。
 * 注意：url/src 不在这里——图片来源与快照地址换了属于来源变化，要进对账。 */
const PRESENTATION_KEYS = new Set([
  'span', 'gridrow', 'row', 'col', 'id', 'kind', 'variant', 'layout', 'theme', 'mode', 'engine',
  'style', 'css', 'class', 'classname', 'classlist', 'fill', 'stroke', 'stroke-width', 'strokewidth',
  'color', 'colors', 'palette', 'bgcolor', 'background', 'backgroundcolor', 'opacity', 'shadow',
  'gradient', 'radius', 'borderradius', 'margin', 'padding', 'gap', 'size', 'width', 'height',
  'min', 'max', 'step', 'viewbox', 'd', 'path', 'transform', 'translate', 'scale', 'rotate',
  'font', 'fontfamily', 'fontsize', 'fontweight', 'lineheight', 'align', 'position', 'inset',
  'duration', 'delay', 'transition', 'animation', 'easing', 'timingfunction', 'cursor',
  'display', 'overflow', 'visibility', 'zindex', 'loadingmessages', 'icon', 'emoji', 'avatar',
  'accent', 'columns', 'rowsperpage', 'page', 'index', 'order', 'priority', 'cost', 'modules',
  'default', 'minvalue', 'maxvalue', 'unit', 'provider', 'type',
])

/* 数据载体键：这些键下面的裸数字是「图上的点」，属于事实（题面数据/实验读数），要抽。
 * 轴域 {min,max} 与滑块 step 在上面已被排除——区间端点是画布，不是主张。
 * value 故意放在这里而不是排版键：figure 的 {name,value:82} 是一条主张，
 * 误判成排版的代价（漏查）比把滑块默认值多查一条（误伤）严重得多。 */
const DATA_KEYS = new Set([
  'points', 'data', 'values', 'value', 'series', 'dataset', 'rows', 'cells', 'table', 'matrix',
  'samples', 'measurements', 'observations', 'counts', 'bins', 'frequencies', 'readings',
])

/* --------------------------- 通道收集 --------------------------- */

function pushAtom(into, kind, raw, channel, seen, budget) {
  const text = str(raw, MAX_LEAF_CHARS)
  if (!text) return
  const key = factKey(kind, text)
  if (seen.has(key)) return
  if (into.length >= budget.max) { budget.overflow = true; return }
  seen.add(key)
  into.push({ kind, text, key, channel })
}

/** 从块对象里收排版无关的文字（标题、图注、正文、题干、选项、反馈……）。 */
function collectProse(value, depth, out, skip) {
  if (value === null || value === undefined || depth > MAX_WALK_DEPTH || out.length >= 512) return
  if (typeof value === 'string') { out.push(value); return }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return
  if (Array.isArray(value)) {
    for (const item of value) collectProse(item, depth + 1, out, skip)
    return
  }
  const obj = asObject(value)
  if (!obj) return
  for (const [key, item] of Object.entries(obj)) {
    const name = key.toLowerCase()
    if (PRESENTATION_KEYS.has(name)) continue
    if (skip && skip.has(name)) continue // 代码/标记正文走 code 通道，避免同一串字符被抽两遍
    if (typeof item === 'string') { out.push(item); continue }
    collectProse(item, depth + 1, out, skip)
  }
}

/** 图表数据点：只在承载数据的块类型里抽，svg/icon 的 points 已在排版键里被挡掉。 */
function collectDataStrings(value, depth, out, dataKeyActive) {
  if (depth > MAX_WALK_DEPTH || out.length >= 512) return
  if (typeof value === 'number' && Number.isFinite(value)) { if (dataKeyActive) out.push(String(value)); return }
  if (typeof value !== 'object' || value === null) return
  if (Array.isArray(value)) {
    for (const item of value) collectDataStrings(item, depth + 1, out, dataKeyActive)
    return
  }
  for (const [key, item] of Object.entries(value)) {
    const name = key.toLowerCase()
    const active = dataKeyActive || DATA_KEYS.has(name)
    // 数据键优先：{series:[{name,value:82}]} 里的 value 是主张，不是排版参数。
    if (!active && PRESENTATION_KEYS.has(name)) continue
    collectDataStrings(item, depth + 1, out, active)
  }
}

/**
 * 一个块里承载的事实原子。
 * @returns {{kind:string,text:string,key:string,channel:string}[]} 顺序稳定、按 key 去重
 */
export function blockAtoms(block) {
  try { return collectAtoms(block).atoms } catch { return [] }
}

function collectAtoms(block) {
  const out = []
  const seen = new Set()
  const budget = { max: MAX_ATOMS_PER_BLOCK, overflow: false }
  const obj = asObject(block)
  if (!obj) {
    // 允许直接喂字符串/数字：等价于 assembly 的正文抽取，方便调用方拿纯文本比对。
    const body = stripCosmetic(str(block, MAX_BLOCK_CHARS))
    for (const atom of extractFactAtoms(body)) pushAtom(out, atom.kind, atom.text, 'prose', seen, budget)
    return { atoms: out, overflow: budget.overflow }
  }
  const type = str(obj.type, 40).toLowerCase()
  const dataCarrier = !['svg', 'icon', 'image', 'video', 'video_suggestion', 'steps', 'quiz', 'diagram'].includes(type)

  // 通道 1：文字（标题/图注/正文/题干/选项/反馈/来源行）。
  const proseBits = []
  collectProse(obj, 0, proseBits, CODE_TEXT_KEYS)
  const proseBody = stripCosmetic(proseBits.join('\n').slice(0, MAX_BLOCK_CHARS))
  for (const atom of extractFactAtoms(proseBody)) pushAtom(out, atom.kind, atom.text, 'prose', seen, budget)

  // 通道 2：代码正文（先剥排版数字，再抓常量/量纲/统计量宣称）。
  const codeBits = []
  for (const [key, raw] of Object.entries(obj)) {
    if (CODE_TEXT_KEYS.has(key.toLowerCase()) && typeof raw === 'string' && raw.length) codeBits.push(raw)
  }
  if (type === 'code' || codeBits.length) {
    const code = stripCosmetic(codeBits.join('\n').slice(0, MAX_BLOCK_CHARS), { scope: 'code' })
    for (const atom of extractFactAtoms(code)) pushAtom(out, atom.kind, atom.text, 'code', seen, budget)
    for (const [kind, re, pick] of CODE_FACT_PATTERNS) {
      const scan = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
      let m
      while ((m = scan.exec(code)) !== null && out.length < budget.max) {
        if (!m[0]) { scan.lastIndex += 1; continue }
        pushAtom(out, kind, pick(m[0]), 'code', seen, budget)
      }
    }
  }

  // 通道 3：图表数据点（figure/plot/plot3d/sim/table 的 points、values、rows……）。
  if (dataCarrier) {
    const dataBits = []
    collectDataStrings(obj, 0, dataBits, false)
    for (const raw of dataBits) pushAtom(out, 'number', raw, 'data', seen, budget)
  }

  return { atoms: out, overflow: budget.overflow || proseBits.length >= 512 }
}

/* --------------------------- 来源引用 --------------------------- */

function addRef(out, prefix, value) {
  const v = str(value, 300).toLowerCase()
  if (v) out.add(`${prefix}:${v}`.slice(0, 340))
}

function refFromMaybeObject(out, raw, keyName) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw
    const id = obj.id ?? obj.evidenceId ?? obj.snapshotId ?? obj.commit ?? obj.sha
    const url = obj.url ?? obj.src ?? obj.href ?? obj.link
    if (id !== undefined) addRef(out, 'id', id)
    if (url !== undefined) addRef(out, 'url', url)
    return
  }
  const text = str(raw, 400)
  if (!text) return
  if (/^https?:\/\//i.test(text)) { addRef(out, 'url', text); return }
  if (/^[a-z0-9][a-z0-9_.:/-]{0,80}$/i.test(text) && !/\s/.test(text)) { addRef(out, 'id', text); return }
  addRef(out, keyName === 'url' || keyName === 'src' || keyName === 'href' || keyName === 'link' ? 'url' : 'src', text)
}

/**
 * 块上的来源引用集合：结构化 id、URL、正文里的 [e1] 引用记号，
 * 以及「只有自由文本来源行」时的整行归一化 key——来源那行重写等于换了来源，必须重查。
 */
export function evidenceRefs(block) {
  try {
    const out = new Set()
    const obj = asObject(block)
    if (!obj) return []
    for (const key of ['evidenceId', 'evidenceIds', 'sourceId', 'sourceIds', 'refs', 'citations', 'snapshotId', 'snapshot', 'commit', 'sha', 'url', 'src', 'href', 'link']) {
      if (obj[key] === undefined || obj[key] === null) continue
      for (const item of asList(obj[key])) refFromMaybeObject(out, item, key)
    }
    const proseSource = []
    for (const key of ['evidence', 'source', 'sources']) {
      for (const item of asList(obj[key])) {
        if (item && typeof item === 'object') { refFromMaybeObject(out, item, key); continue }
        const text = str(item, 400)
        if (!text) continue
        proseSource.push(text)
        for (const m of text.matchAll(/\[([A-Za-z][A-Za-z0-9_-]{0,63})\]/g)) addRef(out, 'cite', m[1])
      }
    }
    // 正文里的 [e1] 也是引用：把「同一句话换个角标」算成来源变化。
    // 代码/标记正文不参与——JS 里的 list[i] 会被读成角标，制造假「来源变了」。
    const bodyBits = []
    collectProse(obj, 0, bodyBits, CODE_TEXT_KEYS)
    for (const m of bodyBits.join('\n').slice(0, MAX_BLOCK_CHARS).matchAll(/\[([A-Za-z][A-Za-z0-9_-]{0,63})\]/g)) addRef(out, 'cite', m[1])
    if (out.size === 0) {
      // 没有可登记的 id/url，只有人写的来源行：整行归一化后当引用，改写字就重查。
      const joined = proseSource.map((t) => t.toLowerCase().replace(/\s+/g, '')).filter(Boolean).sort()
      for (const line of joined) addRef(out, 'src', line)
    }
    return [...out].sort().slice(0, MAX_EVIDENCE_REFS)
  } catch {
    return []
  }
}

function hasEvidence(block) {
  return evidenceRefs(block).length > 0
}

/* --------------------------- 原子 diff --------------------------- */

const asAtom = (raw) => {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const kind = str(raw.kind, 40).toLowerCase() || 'statement'
    const text = str(raw.text ?? raw.atom ?? raw.value ?? raw.statement ?? raw.claim, MAX_LEAF_CHARS)
    if (!text) return null
    return { kind, text, key: str(raw.key, 340).toLowerCase() || factKey(kind, text), channel: str(raw.channel, 20) || 'prose' }
  }
  const text = str(raw, MAX_LEAF_CHARS)
  if (!text) return null
  return { kind: 'statement', text, key: factKey('statement', text), channel: 'prose' }
}

/** 允许喂原子数组、块对象、纯文本三种输入，统一成原子数组。 */
function toAtoms(input) {
  if (Array.isArray(input)) {
    const out = []
    for (const raw of input.slice(0, MAX_ATOMS_PER_BLOCK * 4)) {
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.type === 'string') {
        out.push(...blockAtoms(raw)); continue
      }
      const atom = asAtom(raw)
      if (atom) out.push(atom)
    }
    return out
  }
  if (input && typeof input === 'object') return blockAtoms(input)
  return extractFactAtoms(stripCosmetic(str(input, MAX_BLOCK_CHARS)))
}

function dedupe(atoms) {
  const seen = new Set()
  const out = []
  for (const atom of atoms) {
    if (!atom || seen.has(atom.key)) continue
    seen.add(atom.key)
    out.push(atom)
  }
  return out
}

/**
 * before → after 的原子差。
 * cosmeticOnly 表示「这次改动只在样式/布局/措辞层面」，判定条件是 added 与 removed 同时为空：
 * added 为空是必要条件（没有新事实才谈得上复用旧戳），但**只删不增也不算 cosmetic**——
 * 「把不利的那条数字删掉」正是事实校验逃逸最常用的入口，必须让调用方看得见。
 * （复用与否由 mayReuseStamps 按四条显式规则判：纯删除仍可沿用旧戳，但打 droppedFacts 警示。）
 */
export function diffAtoms(before, after) {
  try {
    const a = dedupe(toAtoms(before))
    const b = dedupe(toAtoms(after))
    const aKeys = new Set(a.map((atom) => atom.key))
    const bKeys = new Set(b.map((atom) => atom.key))
    const added = b.filter((atom) => !aKeys.has(atom.key)).slice(0, MAX_DIFF_LIST)
    const removed = a.filter((atom) => !bKeys.has(atom.key)).slice(0, MAX_DIFF_LIST)
    const unchanged = b.filter((atom) => aKeys.has(atom.key)).slice(0, MAX_DIFF_LIST)
    return { added, removed, unchanged, cosmeticOnly: added.length === 0 && removed.length === 0 }
  } catch {
    // 算不出来就当「有新事实」：宁可重查。
    return { added: [], removed: [], unchanged: [], cosmeticOnly: false }
  }
}

/* --------------------------- 戳索引 --------------------------- */

/**
 * 戳覆盖判定分两套口径，故意不一致：
 *  - added/removed 用**精确 key**（拦新事实要严）；
 *  - 「这条原子有没有戳」用**数字签名**（'82' / '82%' / '约 82' 算同一条事实），
 *    否则图上的 82 与正文里的 82% 会被判成两条，任何重排都要重查。
 */
function countIndexed(byKey) {
  try {
    if (byKey instanceof Map) return byKey.size
    if (byKey && typeof byKey.size === 'number') return byKey.size
    if (byKey && typeof byKey === 'object') return Object.keys(byKey).length
    return 0
  } catch {
    return 0
  }
}

function stampIndex(stamps) {
  const byKey = stamps instanceof Map ? stamps : normalizeStampedAtoms(stamps)
  const byNumber = new Map()
  for (const [key, entry] of byKey.entries?.() ?? []) {
    if (!entry || typeof entry !== 'object') continue
    for (const num of String(key).match(/\d+(?:\.\d+)?/g) ?? []) {
      const sig = `num:${num}`
      if (!byNumber.has(sig)) byNumber.set(sig, { key: sig, supports: [] })
      byNumber.get(sig).supports.push(...(Array.isArray(entry.supports) ? entry.supports : []))
    }
  }
  return { byKey, byNumber }
}

function lookupStamp(index, atom) {
  const exact = index.byKey.get?.(atom.key) ?? null
  const numeric = /^\d+(?:\.\d+)?$/.test(String(atom.text).replace(/[+\s%]/g, '')) || /^(?:number|percent|year|data|comparison|equation)$/.test(atom.kind)
  const sig = numeric ? index.byNumber.get(`num:${(String(atom.text).match(/\d+(?:\.\d+)?/) || [])[0] ?? ''}`) : null
  const supports = []
  if (exact?.supports) supports.push(...exact.supports)
  if (sig?.supports) supports.push(...sig.supports)
  if (!supports.length) return null
  return { supports }
}

/* --------------------------- 复用判定 --------------------------- */

function blankDecision(blockId, before, after) {
  const type = str(asObject(after)?.type ?? asObject(before)?.type, 40)
  return {
    blockId,
    type,
    reuse: false,
    reason: REUSE_REASONS.INVALID_BLOCK,
    reasons: [REUSE_REASONS.INVALID_BLOCK],
    mustReverify: [],
    added: [],
    removed: [],
    unchanged: [],
    evidenceBefore: [],
    evidenceAfter: [],
    evidenceChanged: false,
    droppedFacts: false,
    reviewRequired: true,
    specKnown: false,
    typeChanged: false,
    stampsChecked: 0,
    explanation: '',
  }
}

/**
 * 旧查证戳能不能复用。显式规则（自上而下，命中即计入 reasons，可多条）：
 *  R1 新块非法 / 抽不出原子集合 → 不可复用（invalid_block）
 *  R2 旧块缺失（新块，没有前身） → 全部原子都要查（no_previous_block）
 *  R3 原子预算溢出 → 不可复用（atom_budget_exceeded）
 *  R4 added 非空 → 不可复用，mustReverify = added（new_atoms）
 *  R5 注册表要求来源而新块没来源 → 不可复用（missing_evidence）
 *  R6 evidenceId/URL/引用记号集合变了 → 不可复用（evidence_changed）
 *  R7 块类型升级成承载事实的可视化载体 → 不可复用（type_changed）
 *  R8 没带戳 / 原子找不到戳 / 旧支撑只有摘要或截断证据 → 不可复用（no_stamps / unstamped_atoms / ineligible_support）
 *  R9 added 为空且以上都不中 → 可复用；若 removed 非空，附 droppedFacts 警示（删事实不算 cosmetic）。
 * @param {object} blockBefore 旧块（可 null）
 * @param {object} blockAfter 新块
 * @param {{stamps?:unknown,blockId?:string,previousAtoms?:unknown}} options
 */
export function mayReuseStamps(blockBefore, blockAfter, options = {}) {
  const blockId = str(asObject(options)?.blockId, 100) || str(asObject(blockAfter)?.id ?? asObject(blockBefore)?.id, 100) || 'block'
  let decision = blankDecision(blockId, blockBefore, blockAfter)
  try {
    const after = asObject(blockAfter)
    if (!after) {
      decision.explanation = explain(decision)
      return decision
    }
    const before = asObject(blockBefore)
    const beforeAtoms = before && !asObject(options)?.previousAtoms ? collectAtoms(before) : null
    const prevAtoms = asObject(options)?.previousAtoms ? dedupe(toAtoms(asObject(options).previousAtoms)) : beforeAtoms?.atoms ?? []
    const prevOverflow = beforeAtoms?.overflow ?? false
    const afterCollected = collectAtoms(after)
    const afterAtoms = afterCollected.atoms

    const aKeys = new Set(prevAtoms.map((atom) => atom.key))
    const bKeys = new Set(afterAtoms.map((atom) => atom.key))
    const added = afterAtoms.filter((atom) => !aKeys.has(atom.key))
    const removed = prevAtoms.filter((atom) => !bKeys.has(atom.key))
    const unchanged = afterAtoms.filter((atom) => aKeys.has(atom.key))

    const reasons = []
    const must = new Map()
    const push = (atoms) => { for (const atom of atoms ?? []) if (!must.has(atom.key)) must.set(atom.key, atom) }

    decision = {
      ...decision,
      type: str(after.type, 40),
      added: added.slice(0, MAX_DIFF_LIST),
      removed: removed.slice(0, MAX_DIFF_LIST),
      unchanged: unchanged.slice(0, MAX_DIFF_LIST),
    }

    if (!before) reasons.push(REUSE_REASONS.NO_PREVIOUS_BLOCK)
    if (added.length) reasons.push(REUSE_REASONS.NEW_ATOMS)
    if (afterCollected.overflow || prevOverflow) reasons.push(REUSE_REASONS.ATOM_BUDGET_EXCEEDED)

    const spec = blockSpec(str(after.type, 40).toLowerCase())
    decision.specKnown = Boolean(spec)
    const refsBefore = before ? evidenceRefs(before) : []
    const refsAfter = evidenceRefs(after)
    decision.evidenceBefore = refsBefore
    decision.evidenceAfter = refsAfter
    decision.evidenceChanged = Boolean(before) && refsBefore.join('|') !== refsAfter.join('|')

    if (spec?.evidenceRequired && refsAfter.length === 0) reasons.push(REUSE_REASONS.MISSING_EVIDENCE)
    if (before && decision.evidenceChanged) reasons.push(REUSE_REASONS.EVIDENCE_CHANGED)

    const beforeType = str(before?.type, 40).toLowerCase()
    const afterType = str(after.type, 40).toLowerCase()
    const beforeSpec = blockSpec(beforeType)
    // 文字重排（prose→steps）不算换主张；把事实搬进必须挂来源的可视化载体算，
    // 因为图本身在断言「数据长这样」，而旧戳只查过那句话。
    if (before && beforeType !== afterType) {
      decision.typeChanged = true
      if (spec?.evidenceRequired && !beforeSpec?.evidenceRequired) reasons.push(REUSE_REASONS.TYPE_CHANGED)
    }

    const stamps = asObject(options)?.stamps
    const index = stampIndex(stamps ?? [])
    const indexed = countIndexed(index.byKey)
    decision.stampsChecked = indexed
    if (indexed === 0) reasons.push(REUSE_REASONS.NO_STAMPS)

    const unstamped = []
    const ineligible = []
    if (indexed > 0) {
      for (const atom of afterAtoms) {
        const hit = lookupStamp(index, atom)
        if (!hit) { unstamped.push(atom); continue }
        if (!hit.supports.some(isSoleSupportEligible)) ineligible.push(atom)
      }
      if (unstamped.length) reasons.push(REUSE_REASONS.UNSTAMPED_ATOMS)
      if (ineligible.length) reasons.push(REUSE_REASONS.INELIGIBLE_SUPPORT)
    }

    if (reasons.includes(REUSE_REASONS.NEW_ATOMS)) push(added)
    if (reasons.includes(REUSE_REASONS.NO_PREVIOUS_BLOCK)
      || reasons.includes(REUSE_REASONS.MISSING_EVIDENCE)
      || reasons.includes(REUSE_REASONS.EVIDENCE_CHANGED)
      || reasons.includes(REUSE_REASONS.TYPE_CHANGED)
      || reasons.includes(REUSE_REASONS.NO_STAMPS)
      || reasons.includes(REUSE_REASONS.ATOM_BUDGET_EXCEEDED)) push(afterAtoms)
    push(unstamped)
    push(ineligible)

    decision.reasons = [...new Set(reasons)].slice(0, MAX_REASONS)
    decision.reuse = decision.reasons.length === 0
    decision.droppedFacts = removed.length > 0
    decision.reviewRequired = !decision.reuse || decision.droppedFacts
    decision.mustReverify = [...must.values()].slice(0, MAX_DIFF_LIST)
    decision.reason = decision.reuse
      ? (removed.length ? REUSE_REASONS.ATOMS_REMOVED : REUSE_REASONS.COSMETIC_ONLY)
      : decision.reasons[0] ?? REUSE_REASONS.COSMETIC_ONLY
    decision.explanation = explain(decision)
    return decision
  } catch {
    const fallback = blankDecision(blockId, blockBefore, blockAfter)
    fallback.explanation = explain(fallback)
    return fallback
  }
}

/* --------------------------- 批量计划 --------------------------- */

function normalizeBlockList(input) {
  const list = asList(input).slice(0, MAX_BLOCKS)
  return list.map((raw, index) => {
    const obj = asObject(raw)
    const id = str(obj?.id ?? obj?.blockId ?? obj?.sectionId, 100) || `#${index + 1}`
    return { id, index, block: obj ?? { type: 'prose', md: str(raw, MAX_BLOCK_CHARS) }, synthetic: !obj }
  })
}

function indexPrevious(list) {
  const byId = new Map()
  list.forEach((entry, index) => {
    if (!byId.has(entry.id)) byId.set(entry.id, entry)
    byId.set(`#${index + 1}`, entry)
  })
  return byId
}

/**
 * 一批新块对一批旧块 → 逐块决策 + stats。
 * 匹配优先级：块 id 相同 → 同下标 → 没有前身（整块重查）。
 * @returns {{ok:boolean,plan:object[],decisions:object[],stats:object}}
 */
export function regenerationPlan(blocks, previousBlocks, stamps) {
  const emptyStats = () => ({
    blocks: 0, matched: 0, unmatched: 0, reusable: 0, mustReverifyBlocks: 0,
    atomsAdded: 0, atomsRemoved: 0, atomsUnchanged: 0, mustReverifyAtoms: 0,
    evidenceChanged: 0, missingEvidence: 0, droppedFacts: 0, typeChanged: 0, unstamped: 0,
  })
  try {
    const next = normalizeBlockList(blocks)
    const prev = indexPrevious(normalizeBlockList(previousBlocks))
    const stampArg = stamps && typeof stamps === 'object' && !Array.isArray(stamps) && !(stamps instanceof Map) && stamps.stamps !== undefined
      ? stamps
      : { stamps }
    const plan = []
    const stats = emptyStats()
    for (const entry of next) {
      const previous = prev.get(entry.id) ?? prev.get(`#${entry.index + 1}`) ?? null
      const decision = mayReuseStamps(previous?.block ?? null, entry.block, { ...stampArg, blockId: entry.id })
      plan.push(decision)
      stats.blocks += 1
      if (previous) stats.matched += 1
      else stats.unmatched += 1
      if (decision.reuse) stats.reusable += 1
      else stats.mustReverifyBlocks += 1
      stats.atomsAdded += decision.added.length
      stats.atomsRemoved += decision.removed.length
      stats.atomsUnchanged += decision.unchanged.length
      stats.mustReverifyAtoms += decision.mustReverify.length
      if (decision.evidenceChanged) stats.evidenceChanged += 1
      if (decision.reasons.includes(REUSE_REASONS.MISSING_EVIDENCE)) stats.missingEvidence += 1
      if (decision.droppedFacts) stats.droppedFacts += 1
      if (decision.typeChanged) stats.typeChanged += 1
      if (decision.reasons.includes(REUSE_REASONS.UNSTAMPED_ATOMS)) stats.unstamped += 1
    }
    return { ok: stats.mustReverifyBlocks === 0, plan, decisions: plan, stats }
  } catch {
    return { ok: false, plan: [], decisions: [], stats: emptyStats(), error: 'PLAN_INPUT_UNREADABLE' }
  }
}

/* --------------------------- 人话解释 --------------------------- */

const sample = (atoms) => (atoms ?? []).slice(0, 2).map((atom) => str(atom.text, 24)).filter(Boolean).join('、')

function explain(decision) {
  const d = asObject(decision) ?? {}
  const reason = str(d.reason, 40)
  const reasons = asList(d.reasons).map((item) => str(item, 40))
  if (reasons.includes(REUSE_REASONS.INVALID_BLOCK)) return '重生成结果不是合法块，保守起见按需要重查处理。'
  if (reasons.includes(REUSE_REASONS.ATOM_BUDGET_EXCEEDED)) return `块内事实原子超过 ${MAX_ATOMS_PER_BLOCK} 条上限，无法逐条对账，整块重查。`
  if (reasons.includes(REUSE_REASONS.NEW_ATOMS)) {
    const n = (d.added ?? []).length
    const s = sample(d.added)
    return `新增了 ${n} 条事实原子${s ? `（如 ${s}）` : ''}，旧查证戳不适用，必须重查。`
  }
  if (reasons.includes(REUSE_REASONS.MISSING_EVIDENCE)) return '这个块承载事实但没挂来源，先补 evidence 再谈复用旧戳。'
  if (reasons.includes(REUSE_REASONS.EVIDENCE_CHANGED)) {
    const before = (d.evidenceBefore ?? []).length
    const after = (d.evidenceAfter ?? []).length
    return `文字没变但来源换了（旧 ${before} 条 → 新 ${after} 条），来源换了必须重查。`
  }
  if (reasons.includes(REUSE_REASONS.TYPE_CHANGED)) return `块类型换成 ${str(d.type, 40) || '可视化载体'}，事实换了载体，必须重查。`
  if (reasons.includes(REUSE_REASONS.NO_PREVIOUS_BLOCK)) return `没有对应旧块（新增块），全部 ${str((d.mustReverify ?? []).length, 6)} 条原子都要查证。`
  if (reasons.includes(REUSE_REASONS.NO_STAMPS)) return '本次没带任何查证戳，没有可复用的旧戳。'
  if (reasons.includes(REUSE_REASONS.UNSTAMPED_ATOMS)) {
    const n = (d.mustReverify ?? []).length
    return `有 ${n} 条原子找不到对应查证戳${sample(d.mustReverify) ? `（如 ${sample(d.mustReverify)}）` : ''}，必须重查。`
  }
  if (reasons.includes(REUSE_REASONS.INELIGIBLE_SUPPORT)) return `${(d.mustReverify ?? []).length} 条原子的旧支撑只有摘要或被截断的证据，不能当作已证实，需重查。`
  if (reason === REUSE_REASONS.ATOMS_REMOVED) {
    return `只删不改：沿用原查证戳，但删掉了 ${(d.removed ?? []).length} 条旧事实${sample(d.removed) ? `（如 ${sample(d.removed)}）` : ''}，请确认不是删不利证据。`
  }
  if (d.reuse === true) {
    const n = (d.unchanged ?? []).length
    return n
      ? `只改了配色、布局或措辞，${n} 条事实原子没变，沿用原查证戳。`
      : '只改了配色、布局或措辞，这块没有事实原子，无需查证。'
  }
  return '判定不通过，按需要重查处理。'
}

/** 给人看的一句话（前端提示与事件 payload 共用）。 */
export function explainReuseDecision(decision) {
  try {
    const d = asObject(decision)
    if (!d) return '重生成决策读不出来，按需要重查处理。'
    return str(d.explanation && !str(d.reason, 40) ? d.explanation : explain(d), MAX_EXPLAIN_CHARS)
  } catch {
    return '重生成决策无法解释，按需要重查处理。'
  }
}

/* --------------------------- 会话保存口共用封装（S12 接线） --------------------------- */

/** 一条消息里所有承载内容的块：课程文档块 + 生成式 UI 文档块。 */
export function messageBlocks(message) {
  const doc = asObject(message) ?? {}
  const course = asList(doc.courseDoc?.blocks ?? doc.blocks)
  const ui = asList(doc.ui).flatMap((item) => asList(asObject(item)?.blocks))
  return [...course, ...ui].slice(0, MAX_BLOCKS)
}

/** 从后往前找最后一条带块的 assistant 消息；没有带块的消息返回 null。 */
function lastBlockedAssistant(messages) {
  const list = asList(messages)
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = asObject(list[index])
    if (!message || str(message.role, 20) !== 'assistant') continue
    if (messageBlocks(message).length) return message
  }
  return null
}

/**
 * 会话保存口的判定：云端与本地共用，避免两边各写一套取块逻辑。
 * 首次保存（没有旧块）返回 null——没有旧版本就没有「复用旧戳」这回事，不假装 diff 过。
 */
export function conversationRegen(nextMessages, previousMessages) {
  try {
    const current = lastBlockedAssistant(nextMessages)
    const previous = lastBlockedAssistant(previousMessages)
    const currentBlocks = current ? messageBlocks(current) : []
    const previousBlocks = previous ? messageBlocks(previous) : []
    if (!previousBlocks.length || !currentBlocks.length) return null
    const result = regenerationPlan(currentBlocks, previousBlocks, asObject(previous?.meta)?.stamps ?? [])
    const first = result.decisions.find((decision) => decision.reuse !== true) || result.decisions[0]
    return {
      ok: result.ok === true,
      blocks: result.stats.blocks,
      reusable: result.stats.reusable,
      mustReverify: result.stats.mustReverifyBlocks,
      atomsAdded: result.stats.atomsAdded,
      atomsRemoved: result.stats.atomsRemoved,
      droppedFacts: result.stats.droppedFacts,
      note: explainReuseDecision(first),
    }
  } catch {
    return null
  }
}
