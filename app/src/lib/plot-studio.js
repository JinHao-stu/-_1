/**
 * 生成式图表工作台：纯函数与浏览器小工具。
 *
 * - 表达式校验/取点：复用 functions/ui-protocol.mjs 的受控求值器（绝不 eval）；
 * - 2D 视窗、3D 投影：只做数学，不引用任何 3D 库；
 * - 导出、剪贴板、输入框注入、画布/思维导图写入：浏览器侧薄封装。
 *
 * 这个模块不依赖 React，也不依赖 AppProvider，方便在 lesson 的 plot/sim、
 * 聊天卡片和单测里复用。
 */

import {
  compileExpression,
  evaluateExpression,
  validateExpression,
} from '../../../functions/ui-protocol.mjs'
import { getCanvas, saveCanvasApi } from './api.js'
import { normalizeCanvasDocument } from './canvas-graph.js'

export const SERIES_COLORS = ['accent', 'blue', 'green', 'amber', 'violet', 'rose', 'teal']

export const PLOT_FUNCTION_PRESETS = [
  { label: 'sin(x)', expr: 'sin(x)' },
  { label: 'x²', expr: 'x^2' },
  { label: 'exp(-x)', expr: 'exp(-x)' },
  { label: 'cos(x)', expr: 'cos(x)' },
  { label: '1/x', expr: '1/x' },
]

/** 3D 示例：至少三个，覆盖周期、衰减、二次曲面。 */
export const SURFACE_EXAMPLES = [
  { id: 'wave', label: '波浪 sin(x)·cos(y)', expr: 'sin(x)*cos(y)', xMin: -6, xMax: 6, yMin: -6, yMax: 6 },
  { id: 'gauss', label: '高斯峰 exp(-(x²+y²)/8)', expr: 'exp(-(x*x+y*y)/8)', xMin: -6, xMax: 6, yMin: -6, yMax: 6 },
  { id: 'saddle', label: '马鞍 (x²−y²)/8', expr: '(x*x-y*y)/8', xMin: -5, xMax: 5, yMin: -5, yMax: 5 },
  { id: 'cone', label: '圆锥 √(x²+y²)', expr: 'sqrt(x*x+y*y)', xMin: -5, xMax: 5, yMin: -5, yMax: 5 },
]

export const DEFAULT_SURFACE = SURFACE_EXAMPLES[0]

export const SURFACE_MODES = [
  { id: 'surface', label: '曲面' },
  { id: 'scatter', label: '三维散点' },
]

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

export function formatNumber(value, digits = 3) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  if (number === 0) return '0'
  const abs = Math.abs(number)
  if (abs >= 100000 || abs < 0.001) return number.toExponential(2)
  const rounded = Number(number.toFixed(digits))
  return String(rounded)
}

/**
 * 给用户看的表达式错误；空字符串表示可用。
 * 除了语法，还会在给出的区间里实际采样，避免「能解析但整段无定义」。
 */
export function expressionIssue(expr, { varName = 'x', xMin = -10, xMax = 10, params = {}, extraVars = {} } = {}) {
  const source = String(expr ?? '').trim()
  if (!source) return '请输入表达式'
  if (source.length > 240) return '表达式太长（最多 240 个字符）'
  try {
    compileExpression(source)
  } catch {
    return '表达式无法解析：只支持数字、变量、+ − × ÷ ^ % 与 sin/cos/exp/log 等函数'
  }
  const min = Number.isFinite(Number(xMin)) ? Number(xMin) : -10
  const max = Number.isFinite(Number(xMax)) && Number(xMax) > min ? Number(xMax) : min + 10
  let finite = 0
  for (let i = 0; i <= 20; i += 1) {
    const scope = { ...params, ...extraVars, [varName]: min + ((max - min) * i) / 20 }
    if (Number.isFinite(evaluateExpression(source, scope))) finite += 1
  }
  if (!finite) return '在当前区间内没有可绘制的值，请检查定义域'
  return ''
}

export function sampleSeries(series, { xMin, xMax, samples = 160, params = {}, varName = 'x' } = {}) {
  const source = String(series?.expr || '').trim()
  if (!source) return []
  const safeMin = Number.isFinite(xMin) ? xMin : -10
  const safeMax = Number.isFinite(xMax) && xMax > safeMin ? xMax : safeMin + 10
  const count = Math.max(20, Math.min(600, Math.round(samples) || 160))
  const lift = Number.isFinite(Number(series?.lift)) ? Number(series.lift) : 0
  const points = []
  for (let i = 0; i < count; i += 1) {
    const x = safeMin + ((safeMax - safeMin) * i) / (count - 1)
    const y = evaluateExpression(source, { ...params, [varName]: x })
    points.push(Number.isFinite(y) ? { x, y: y + lift } : null)
  }
  return points
}

/** 数据点曲线（可拖动点）：按 x 排序后做 Catmull-Rom 平滑。 */
export function sortPointSeries(points) {
  return (Array.isArray(points) ? points : [])
    .filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)))
    .map((point) => ({ x: Number(point.x), y: Number(point.y) }))
    .sort((a, b) => a.x - b.x)
}

export function catmullRomPath(points, toX, toY) {
  if (!points?.length) return ''
  if (points.length === 1) return ''
  if (points.length === 2) {
    return `M${toX(points[0].x).toFixed(2)} ${toY(points[0].y).toFixed(2)} L${toX(points[1].x).toFixed(2)} ${toY(points[1].y).toFixed(2)}`
  }
  let path = `M${toX(points[0].x).toFixed(2)} ${toY(points[0].y).toFixed(2)}`
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] || p2
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = p2.y - (p3.y - p1.y) / 6
    path += ` C${toX(c1x).toFixed(2)} ${toY(c1y).toFixed(2)} ${toX(c2x).toFixed(2)} ${toY(c2y).toFixed(2)} ${toX(p2.x).toFixed(2)} ${toY(p2.y).toFixed(2)}`
  }
  return path
}

// ------------------------------------------------------------------
// 3D：等距/透视投影
// ------------------------------------------------------------------

/**
 * 把归一化到 [-1, 1] 的三维点投影到屏幕。
 * yaw 绕竖轴旋转，pitch 抬头/低头；返回 depth 供画家算法排序。
 */
export function project3D(point, { yaw = -0.6, pitch = 0.5, scale = 1, cx = 0, cy = 0 } = {}) {
  const nx = Number(point?.[0]) || 0
  const ny = Number(point?.[1]) || 0
  const nz = Number(point?.[2]) || 0
  const cosYaw = Math.cos(yaw)
  const sinYaw = Math.sin(yaw)
  const x1 = nx * cosYaw - ny * sinYaw
  const y1 = nx * sinYaw + ny * cosYaw
  const cosPitch = Math.cos(pitch)
  const sinPitch = Math.sin(pitch)
  const y2 = y1 * cosPitch - nz * sinPitch
  const z2 = y1 * sinPitch + nz * cosPitch
  const perspective = 1 / (1 + z2 * 0.32)
  return {
    x: cx + x1 * scale * perspective,
    y: cy - y2 * scale * perspective,
    depth: z2,
    perspective,
  }
}

/**
 * 采样 z=f(x,y)。返回网格、z 范围和错误；任何求值失败都只产生 null，
 * 由渲染端跳过，不会抛错。
 */
export function sampleSurface({ expr, xMin = -5, xMax = 5, yMin = -5, yMax = 5, res = 26, params = {} } = {}) {
  const source = String(expr || '').trim()
  if (!source) return { grid: [], zMin: 0, zMax: 1, error: '请输入 z = f(x, y) 的表达式' }
  if (!validateExpression(source)) return { grid: [], zMin: 0, zMax: 1, error: '表达式无法解析：只支持 x、y 与常见数学函数' }
  const nx = Math.max(6, Math.min(40, Math.round(res) || 26))
  const ny = nx
  const grid = []
  let zMin = Infinity
  let zMax = -Infinity
  let finite = 0
  for (let j = 0; j < ny; j += 1) {
    const y = yMin + ((yMax - yMin) * j) / (ny - 1)
    const row = []
    for (let i = 0; i < nx; i += 1) {
      const x = xMin + ((xMax - xMin) * i) / (nx - 1)
      const z = evaluateExpression(source, { ...params, x, y })
      if (Number.isFinite(z) && Math.abs(z) < 1e7) {
        row.push({ x, y, z })
        zMin = Math.min(zMin, z)
        zMax = Math.max(zMax, z)
        finite += 1
      } else {
        row.push(null)
      }
    }
    grid.push(row)
  }
  if (!finite) return { grid: [], zMin: 0, zMax: 1, error: '在这个定义域内没有有限值，换一个表达式或区间试试' }
  if (zMax - zMin < 1e-9) {
    zMin -= 0.5
    zMax += 0.5
  }
  return { grid, zMin, zMax, error: '' }
}

/** 把三维数据归一化到 [-1,1] 的立方体，便于统一投影。 */
export function normalize3D(x, y, z, bounds) {
  const spanX = bounds.xMax - bounds.xMin || 1
  const spanY = bounds.yMax - bounds.yMin || 1
  const spanZ = bounds.zMax - bounds.zMin || 1
  return [
    ((x - bounds.xMin) / spanX) * 2 - 1,
    ((y - bounds.yMin) / spanY) * 2 - 1,
    ((z - bounds.zMin) / spanZ) * 2 - 1,
  ]
}

export function heightColor(t, alpha = 1) {
  const clamped = clamp(Number(t) || 0, 0, 1)
  // 从青绿（低）到暖橙（高），亮暗主题都能读。
  const stops = [
    [59, 140, 138],
    [95, 143, 107],
    [183, 134, 76],
    [194, 91, 125],
  ]
  const scaled = clamped * (stops.length - 1)
  const index = Math.min(stops.length - 2, Math.floor(scaled))
  const mix = scaled - index
  const from = stops[index]
  const to = stops[index + 1]
  const rgb = from.map((channel, i) => Math.round(channel + (to[i] - channel) * mix))
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
}

// ------------------------------------------------------------------
// 图 → 文字（问 AI / 保存到画布）
// ------------------------------------------------------------------

export function seriesSummary(series = [], params = {}) {
  const lines = []
  for (const item of series) {
    if (!item || item.visible === false) continue
    if (Array.isArray(item.points) && item.points.length >= 2) {
      const points = sortPointSeries(item.points)
      lines.push(`${item.label || '点列'}：可拖点曲线，控制点 ${points.map((point) => `(${formatNumber(point.x, 2)}, ${formatNumber(point.y, 2)})`).join('、')}`)
    } else if (item.expr) {
      const lift = Number(item.lift) || 0
      lines.push(`${item.label || '曲线'}：y = ${item.expr}${lift ? ` ${lift > 0 ? '+' : '−'} ${formatNumber(Math.abs(lift), 2)}` : ''}`)
    }
  }
  const paramLine = Object.entries(params || {})
    .filter(([, value]) => Number.isFinite(Number(value)))
    .map(([id, value]) => `${id}=${formatNumber(value, 3)}`)
    .join('，')
  if (paramLine) lines.push(`参数：${paramLine}`)
  return lines.join('\n')
}

export function buildChartPrompt({
  title = '生成式图表',
  series = [],
  params = {},
  selectedSeries = null,
  view = null,
  mode = '2d',
  surface = null,
} = {}) {
  const header = mode === '3d'
    ? `我想一起看这张三维图「${surface?.label || title}」：`
    : `我想一起看这张函数图「${title}」：`
  const lines = [header]
  if (mode === '3d' && surface) {
    if (surface.expr) lines.push(`z = ${surface.expr}`)
    else if (surface.pointCount) lines.push(`三维散点：${surface.pointCount} 个点`)
    lines.push(`定义域：x ∈ [${formatNumber(surface.xMin)}, ${formatNumber(surface.xMax)}]，y ∈ [${formatNumber(surface.yMin)}, ${formatNumber(surface.yMax)}]`)
    if (surface.mode === 'scatter') lines.push('显示方式：三维散点')
    if (surface.zMin !== undefined && surface.zMax !== undefined) {
      lines.push(`高度范围：${formatNumber(surface.zMin)} → ${formatNumber(surface.zMax)}`)
    }
  } else {
    const summary = seriesSummary(series, params)
    if (summary) lines.push(summary)
    if (view) lines.push(`当前视窗：x ∈ [${formatNumber(view.xMin)}, ${formatNumber(view.xMax)}]，y ∈ [${formatNumber(view.yMin)}, ${formatNumber(view.yMax)}]`)
    if (selectedSeries) {
      const label = selectedSeries.label || '选中的曲线'
      lines.push(`我选中了：${label}${selectedSeries.expr ? `（${selectedSeries.expr}）` : ''}`)
    }
  }
  lines.push('请先解释这张图最关键的特征、成立条件和容易看错的地方，再给我一个能验证理解的问题。')
  return lines.join('\n')
}

// ------------------------------------------------------------------
// 导出 / 剪贴板
// ------------------------------------------------------------------

function resolveBackground(element) {
  const transparent = (value) => !value || value === 'transparent' || /rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)/.test(value)
  try {
    let node = element?.parentElement
    while (node) {
      const color = getComputedStyle(node).backgroundColor
      if (!transparent(color)) return color
      node = node.parentElement
    }
    const body = getComputedStyle(document.body).backgroundColor
    if (!transparent(body)) return body
  } catch { /* ignore */ }
  return '#ffffff'
}

const SVG_STYLE_KEYS = [
  'fill', 'stroke', 'stroke-width', 'stroke-opacity', 'fill-opacity', 'opacity',
  'font-size', 'font-family', 'font-weight', 'letter-spacing',
]

/**
 * 把页面里的 SVG 变成独立文件：剥掉 CSS 依赖，把计算样式写成属性。
 */
export function serializeChartSvg(svgElement, { background } = {}) {
  if (!svgElement || typeof svgElement.cloneNode !== 'function') return ''
  const clone = svgElement.cloneNode(true)
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
  const viewBox = clone.getAttribute('viewBox') || ''
  const parts = viewBox.split(/\s+/).map(Number)
  if (!clone.getAttribute('width') && parts.length === 4) clone.setAttribute('width', String(parts[2]))
  if (!clone.getAttribute('height') && parts.length === 4) clone.setAttribute('height', String(parts[3]))
  const originals = [svgElement, ...svgElement.querySelectorAll('*')]
  const clones = [clone, ...clone.querySelectorAll('*')]
  originals.forEach((element, index) => {
    const target = clones[index]
    if (!target) return
    let style
    try { style = getComputedStyle(element) } catch { return }
    for (const key of SVG_STYLE_KEYS) {
      const value = style.getPropertyValue(key)
      if (!value) continue
      try { target.setAttribute(key, value) } catch { /* ignore */ }
    }
  })
  try {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    const width = clone.getAttribute('width') || (parts.length === 4 ? parts[2] : 640)
    const height = clone.getAttribute('height') || (parts.length === 4 ? parts[3] : 360)
    rect.setAttribute('width', String(width))
    rect.setAttribute('height', String(height))
    rect.setAttribute('fill', background || resolveBackground(svgElement))
    clone.insertBefore(rect, clone.firstChild)
  } catch { /* ignore */ }
  return new XMLSerializer().serializeToString(clone)
}

export function svgToDataUrl(svgText) {
  if (!svgText) return ''
  try { return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgText)))}` } catch { return '' }
}

export async function svgToPngBlob(svgText, scale = 2) {
  if (typeof document === 'undefined' || !svgText) throw new Error('SVG 不可用')
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('SVG 渲染失败'))
      image.src = url
    })
    const width = Math.max(1, image.naturalWidth || 640)
    const height = Math.max(1, image.naturalHeight || 360)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve, reject) => {
      canvas.toBlob((output) => (output ? resolve(output) : reject(new Error('PNG 生成失败'))), 'image/png')
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function canvasToPngBlob(canvasElement) {
  return new Promise((resolve, reject) => {
    if (!canvasElement?.toBlob) { reject(new Error('画布不可用')); return }
    canvasElement.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG 生成失败'))), 'image/png')
  })
}

/** 复制图像到剪贴板；返回是否成功，失败由调用方提示。 */
export async function copyChartImage(target, { background } = {}) {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('当前浏览器不支持图片剪贴板')
  }
  let blob
  if (target?.tagName?.toLowerCase() === 'canvas') {
    blob = await canvasToPngBlob(target)
  } else {
    const svgText = serializeChartSvg(target, { background })
    blob = await svgToPngBlob(svgText)
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

export function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function downloadSvg(name, target, { background } = {}) {
  let svgText = ''
  if (target?.tagName?.toLowerCase() === 'canvas') {
    const png = target.toDataURL('image/png')
    const width = target.width || 640
    const height = target.height || 400
    svgText = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image href="${png}" width="${width}" height="${height}" /></svg>`
  } else {
    svgText = serializeChartSvg(target, { background })
  }
  if (!svgText) throw new Error('没有可导出的图像')
  downloadBlob(name, new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }))
}

export function chartImageDataUrl(target, { background } = {}) {
  if (!target) return ''
  if (target.tagName?.toLowerCase() === 'canvas') {
    const png = target.toDataURL('image/png')
    // 画布文档对图片长度有限制；超过 380k 时用 JPEG 压一下，保住图像而不是只剩文字。
    if (png.length <= 380000) return png
    try {
      const jpeg = target.toDataURL('image/jpeg', 0.82)
      return jpeg.length < png.length ? jpeg : png
    } catch { return png }
  }
  return svgToDataUrl(serializeChartSvg(target, { background }))
}

// ------------------------------------------------------------------
// 写入现有数据（画布 / 思维导图共用同一份 canvas 文档）
// ------------------------------------------------------------------

const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

function nodeOrigin(nodes = []) {
  if (!nodes.length) return { x: 0, y: 0 }
  return {
    x: Math.max(...nodes.map((node) => (Number(node.x) || 0) + (Number(node.w) || 224))) + 24,
    y: Math.min(...nodes.map((node) => Number(node.y) || 0)),
  }
}

function pickMindRoot(doc) {
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  if (!nodes.length) return null
  const incoming = new Set((doc.edges || []).map((edge) => edge.to))
  return nodes.find((node) => !incoming.has(node.id)) || nodes[0]
}

/**
 * 保存图表到画布；attachToMindmap=true 时额外连到当前根节点，
 * 思维导图视图会把它当作一个分支（两处使用同一份现有文档，不新增后端）。
 */
export async function saveChartToCanvas({ title, image = '', body = '', attachToMindmap = false } = {}) {
  const current = normalizeCanvasDocument(await getCanvas())
  const safeImage = /^data:image\//.test(image) && image.length <= 390000 ? image : ''
  const origin = nodeOrigin(current.nodes)
  const node = {
    id: uid('chart'),
    kind: 'text',
    title: String(title || '生成式图表').slice(0, 160),
    body: String(body || '').slice(0, 20000),
    x: Math.round(origin.x),
    y: Math.round(origin.y),
    w: 260,
    tone: 'cool',
    createdAt: new Date().toISOString(),
  }
  if (safeImage) node.image = safeImage
  const nodes = [...current.nodes, node]
  const edges = [...current.edges]
  if (attachToMindmap) {
    let root = pickMindRoot(current)
    if (!root) {
      root = {
        id: uid('root'),
        kind: 'text',
        title: '我的学习地图',
        body: '把目标、方法和节奏放进一张图，随时回来调整。',
        x: 0,
        y: 0,
        w: 240,
        tone: 'neutral',
        createdAt: new Date().toISOString(),
      }
      nodes.unshift(root)
    }
    node.x = Math.round((Number(root.x) || 0) + (Number(root.w) || 240) + 80)
    node.y = Math.round(Number(root.y) || 0)
    edges.push({
      id: uid('edge'),
      from: root.id,
      to: node.id,
      type: 'related',
      label: '图表',
      bidirectional: false,
      manual: true,
      auto: false,
    })
  }
  const saved = normalizeCanvasDocument(await saveCanvasApi({ ...current, nodes, edges }))
  return { node, doc: saved }
}

// ------------------------------------------------------------------
// 输入框注入：不依赖 ChatView 内部状态，直接落到现有 textarea
// ------------------------------------------------------------------

/**
 * 把文字追加到聊天输入框，并触发表单的 onChange。
 * 找不到输入框时回落到剪贴板，绝不抛错。
 */
export function sendPromptToComposer(text) {
  const prompt = String(text || '').trim()
  if (!prompt) return { ok: false, reason: 'empty' }
  if (typeof document === 'undefined') return { ok: false, reason: 'no_dom' }
  const candidates = [
    ...document.querySelectorAll('.composer-input'),
    ...document.querySelectorAll('textarea[aria-label="输入消息"]'),
    ...document.querySelectorAll('.composer textarea'),
  ]
  const element = candidates.find((node) => node && node.offsetParent !== null) || candidates[0]
  if (!element) {
    try {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(prompt)
        return { ok: false, reason: 'clipboard', copied: true }
      }
    } catch { /* ignore */ }
    return { ok: false, reason: 'not_found' }
  }
  try {
    const previous = String(element.value || '').trim()
    const next = previous ? `${previous}\n\n${prompt}` : prompt
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
    if (setter) setter.call(element, next)
    else element.value = next
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.focus()
    try { element.setSelectionRange(next.length, next.length) } catch { /* ignore */ }
    return { ok: true, reason: 'composer' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export function readPlotViewFromBlock(block) {
  const xMin = Number(block?.xMin)
  const xMax = Number(block?.xMax)
  const yMin = Number(block?.yMin)
  const yMax = Number(block?.yMax)
  return {
    xMin: Number.isFinite(xMin) ? xMin : -10,
    xMax: Number.isFinite(xMax) && xMax > xMin ? xMax : 10,
    yMin: Number.isFinite(yMin) ? yMin : null,
    yMax: Number.isFinite(yMax) && yMax !== yMin ? yMax : null,
  }
}