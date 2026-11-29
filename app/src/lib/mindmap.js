export const MAX_IMPORT_NODES = 600

const LAYOUT_MODES = ['logic', 'balanced', 'tree', 'radial', 'left', 'org', 'timeline', 'fishbone']
// 纯净主题：克制的六色分支。参考 Minder「colorless / classic」：低饱和、只做点缀。
const BRANCH_PALETTE_LIGHT = ['#5b8def', '#d98a63', '#5aa88a', '#a68ac7', '#c8a144', '#4f9fa6']
const BRANCH_PALETTE_DARK = ['#7ca6f5', '#e5a27f', '#76c3a5', '#c0a6dd', '#ddb968', '#6fbcc2']
// 学术风：低饱和、偏纸墨的六色，避免荧光感。
const BRANCH_PALETTE_PAPER = ['#8c6d5a', '#5b7083', '#6f7d62', '#7d6b83', '#8a7a4f', '#5d7d7c']
// 暖色主题：奶咖 / 陶土 / 橄榄，适合长时间阅读。
const BRANCH_PALETTE_WARM = ['#c07a52', '#a8875f', '#8f9b6a', '#b56f64', '#c49a58', '#7f9a8f']

let uidCounter = 0

// 时间戳 + 进程内自增 + 随机串：连续导入同一个文件也不会生成重复 id。
export function uniqueId(prefix = 'mm') {
  uidCounter = (uidCounter + 1) % 0xffffff
  return `${prefix}_${Date.now().toString(36)}${uidCounter.toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

export function branchColor(branch, theme = 'light') {
  const palette = theme === 'dark' ? BRANCH_PALETTE_DARK
    : theme === 'paper' ? BRANCH_PALETTE_PAPER
      : theme === 'warm' ? BRANCH_PALETTE_WARM
        : BRANCH_PALETTE_LIGHT
  return palette[Math.max(0, Number(branch) || 0) % palette.length]
}

const cleanText = (value, max = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const escapeXml = (value) => cleanText(value, 1000)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const clampNumber = (min, max, value) => Math.max(min, Math.min(max, Number(value) || 0))

const normalizeAttachment = (raw) => {
  if (!raw || typeof raw !== 'object') return null
  const name = cleanText(raw.name || raw.title, 160)
  if (!name) return null
  return {
    name,
    type: cleanText(raw.type || raw.mime, 80),
    size: clampNumber(0, 50 * 1024 * 1024, raw.size),
    text: cleanText(raw.text || raw.content || '', 60000),
  }
}

// 内嵌图片只接受 data:image 或 http(s) 链接，避免把 javascript: 等协议带进 SVG <image>。
const normalizeImage = (raw) => {
  const value = String(raw || '').trim()
  if (!value) return ''
  if (/^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);/iu.test(value)) return value.slice(0, 2_200_000)
  if (/^https?:\/\//iu.test(value)) return value.slice(0, 2000)
  return ''
}

function normalizeNode(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = cleanText(raw.id, 100)
  if (!id) return null
  return {
    id,
    title: cleanText(raw.title || '未命名节点', 160),
    body: cleanText(raw.body || raw.content || '', 6000),
    kind: cleanText(raw.kind, 30),
    // color/free 是向后兼容的可选字段：旧数据没有这两个字段时行为不变。
    // 节点配图：布局层也要带上，否则画布渲染时拿不到 image
    image: String(raw.image || '').slice(0, 400000),
    color: cleanText(raw.color, 24),
    free: Boolean(raw.free),
    image: normalizeImage(raw.image),
    attachment: normalizeAttachment(raw.attachment),
    children: [],
    collapsed: false,
    visible: true,
    depth: 0,
  }
}

export function buildMindTree(nodes = [], edges = [], rootId = '') {
  // 不在构建阶段截断节点：超过上限应由调用方明确提示，而不是静默丢弃。
  const safeNodes = []
  const seen = new Set()
  for (const raw of Array.isArray(nodes) ? nodes : []) {
    const node = normalizeNode(raw)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    safeNodes.push(node)
  }
  const byId = new Map(safeNodes.map((node) => [node.id, node]))
  const adjacency = new Map(safeNodes.map((node) => [node.id, []]))
  const usableEdges = (Array.isArray(edges) ? edges : []).filter((edge) => edge
    && byId.has(String(edge.from || '')) && byId.has(String(edge.to || '')) && edge.from !== edge.to)
  for (const edge of usableEdges) {
    adjacency.get(edge.from).push({ id: edge.to, edge })
    if (edge.bidirectional !== false) adjacency.get(edge.to).push({ id: edge.from, edge })
  }
  const root = byId.get(cleanText(rootId, 100)) || safeNodes[0]
  if (!root) return { root: null, crossLinks: [], nodeCount: 0 }
  const visited = new Set([root.id])
  const treeEdges = new Set()
  const queue = [{ node: root, depth: 0 }]
  root.depth = 0
  while (queue.length) {
    const current = queue.shift()
    const children = adjacency.get(current.node.id) || []
    for (const candidate of children) {
      const child = byId.get(candidate.id)
      if (!child || visited.has(child.id)) continue
      visited.add(child.id)
      treeEdges.add(candidate.edge.id)
      child.depth = current.depth + 1
      current.node.children.push(child)
      queue.push({ node: child, depth: child.depth })
    }
  }
  const crossLinks = usableEdges
    .filter((edge) => !treeEdges.has(edge.id))
    .map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, label: cleanText(edge.label, 120) }))
  return { root, crossLinks, nodeCount: visited.size }
}

// 学术风的层级编号：根不编号，一级分支 1、2…，其后 1.1、1.1.1…。
// 返回 Map<nodeId, number>，渲染与导出共用同一套编号。
export function numberMindTree(tree) {
  const map = new Map()
  const walk = (node, prefix) => {
    if (!node) return
    node.children.forEach((child, index) => {
      const number = prefix ? `${prefix}.${index + 1}` : `${index + 1}`
      map.set(child.id, number)
      walk(child, number)
    })
  }
  if (tree?.root) walk(tree.root, '')
  return map
}

export function collapseMindTree(tree, collapsedIds = new Set()) {
  if (!tree?.root) return tree
  const hidden = new Set(collapsedIds)
  const walk = (node, forced = false) => {
    const result = { ...node, visible: !forced, collapsed: hidden.has(node.id), children: [] }
    for (const child of node.children) result.children.push(walk(child, forced || hidden.has(node.id)))
    return result
  }
  return { ...tree, root: walk(tree.root) }
}

function allTreeNodes(node, out = []) {
  if (!node) return out
  out.push(node)
  for (const child of node.children) allTreeNodes(child, out)
  return out
}

const visibleChildren = (node) => node.children.filter((child) => child.visible)

// 渲染、fitView、导出共用同一套节点尺寸估算，避免三套尺寸互相打架。
// 同一层级的卡片使用完全一致的外框与圆角：分支列对齐，长标题只在行内换行，
// 不再因为一个长标题把整列撑宽，造成模板导入后视觉拥挤。
export function estimateMindNodeBox(node) {
  const depth = Math.max(0, Number(node?.depth) || 0)
  const width = depth === 0 ? 208 : depth === 1 ? 176 : 148
  return {
    w: width,
    h: depth === 0 ? 54 : depth === 1 ? 44 : 38,
    r: 12,
    charWidth: depth === 0 ? 15 : depth === 1 ? 13 : 12,
  }
}

export function wrapMindTitle(title, box, maxLines = 2) {
  const text = String(title ?? '')
  const perLine = Math.max(3, Math.floor((box.w - 26) / box.charWidth))
  if (maxLines <= 1) return [text.length > perLine ? `${text.slice(0, Math.max(1, perLine - 1))}…` : text]
  if (text.length <= perLine) return [text]
  const first = text.slice(0, perLine)
  const rest = text.slice(perLine)
  if (rest.length <= perLine) return [first, rest]
  return [first, `${rest.slice(0, Math.max(1, perLine - 1))}…`]
}

function rectAnchor(from, to) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const halfW = from.box.w / 2 + 2
  const halfH = from.box.h / 2 + 2
  if (!dx && !dy) return { x: from.x, y: from.y }
  const scale = Math.min(dx ? halfW / Math.abs(dx) : Infinity, dy ? halfH / Math.abs(dy) : Infinity)
  return { x: from.x + dx * scale, y: from.y + dy * scale }
}

function layoutBalanced(rootCopy, nodes, width, height) {
  const centerX = Math.round(width / 2)
  const centerY = Math.round(height / 2)
  rootCopy.x = centerX
  rootCopy.y = centerY
  const branches = visibleChildren(rootCopy)
  const visibleNodes = nodes.filter((node) => node.visible)
  const maxDepth = Math.max(0, ...visibleNodes.map((node) => node.depth))
  const columnWidth = new Array(maxDepth + 1).fill(0)
  for (const node of visibleNodes) columnWidth[node.depth] = Math.max(columnWidth[node.depth], node.box.w)

  const offsets = [0]
  let cursor = rootCopy.box.w / 2
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    cursor += 40 + columnWidth[depth] / 2
    offsets[depth] = cursor
    cursor += columnWidth[depth] / 2
  }
  const maxOffset = offsets[maxDepth] || 0
  // 不压缩列间距：压缩会把 176px 的分支卡片挤到互相覆盖。
  // 内容超出视口时由 fitView 缩放整张图，而不是牺牲可读性。
  const scaleX = 1

  const half = Math.ceil(branches.length / 2)
  const sides = [
    { dir: 1, branches: branches.slice(0, half) },
    { dir: -1, branches: branches.slice(half) },
  ]
  for (const side of sides) {
    const leaves = []
    const collect = (node) => {
      const children = visibleChildren(node)
      if (!children.length) { leaves.push(node); return }
      children.forEach(collect)
    }
    side.branches.forEach(collect)
    let acc = 0
    for (const leaf of leaves) {
      leaf._row = acc + leaf.box.h / 2
      acc += leaf.box.h + 24
    }
    const total = Math.max(0, acc - 24)
    // 不把纵向间距压到小于卡片高度：宁可让画布变大，也不让模板节点重叠。
    const scaleY = 1
    const base = centerY - (total * scaleY) / 2
    for (const leaf of leaves) leaf._y = base + leaf._row * scaleY
    const setY = (node) => {
      const children = visibleChildren(node)
      if (!children.length) return
      children.forEach(setY)
      node._y = children.reduce((sum, child) => sum + child._y, 0) / children.length
    }
    side.branches.forEach(setY)
    const setPosition = (node) => {
      node.x = Math.round(centerX + side.dir * offsets[node.depth] * scaleX)
      node.y = Math.round(node._y)
      visibleChildren(node).forEach(setPosition)
    }
    side.branches.forEach(setPosition)
  }
}

function layoutTree(rootCopy, nodes, width, height, mode) {
  const visibleNodes = nodes.filter((node) => node.visible)
  const leaves = []
  const assignLeafX = (node) => {
    const children = visibleChildren(node)
    if (!children.length) {
      leaves.push(node)
      return node._x
    }
    children.forEach(assignLeafX)
    node._x = children.reduce((sum, child) => sum + child._x, 0) / children.length
    return node._x
  }
  assignLeafX(rootCopy)

  const gap = 44
  let cursor = 0
  for (const leaf of leaves) {
    leaf._x = cursor + leaf.box.w / 2
    cursor += leaf.box.w + gap
  }
  const span = Math.max(1, cursor - gap)
  const margin = 24
  // 横向不做压缩：卡片宽度固定，压缩会造成同层重叠；超出视口交给 fitView。
  const scaleX = 1
  const maxHalf = Math.max(rootCopy.box.w / 2, ...leaves.map((leaf) => leaf.box.w / 2))
  const offset = margin + maxHalf * (1 - scaleX)
  for (const leaf of leaves) leaf._x = offset + leaf._x * scaleX

  const setParentX = (node) => {
    const children = visibleChildren(node)
    if (!children.length) return
    children.forEach(setParentX)
    node._x = children.reduce((sum, child) => sum + child._x, 0) / children.length
  }
  setParentX(rootCopy)

  const maxDepth = Math.max(0, ...visibleNodes.map((node) => node.depth))
  const rowHeight = new Array(maxDepth + 1).fill(0)
  for (const node of visibleNodes) rowHeight[node.depth] = Math.max(rowHeight[node.depth], node.box.h)
  const rowY = [24 + (rowHeight[0] || 0) / 2]
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    rowY[depth] = rowY[depth - 1] + (rowHeight[depth - 1] || 40) / 2 + 52 + (rowHeight[depth] || 40) / 2
  }
  const first = rowY[0]
  // 行距 52px 已大于卡片高度；不做纵向压缩，避免跨层覆盖。
  const yFor = (depth) => Math.round(rowY[depth])

  if (mode === 'org') {
    const xs = visibleNodes.map((node) => node._x)
    const min = Math.min(...xs)
    const max = Math.max(...xs)
    const contentSpan = Math.max(1, max - min)
    const left = 24 + ((width - 48) - contentSpan) / 2
    for (const node of visibleNodes) node.x = Math.round(left + (node._x - min))
  } else {
    for (const node of visibleNodes) {
      node.x = Math.round(mode === 'left' ? width - node._x : node._x)
    }
  }
  for (const node of visibleNodes) node.y = yFor(node.depth)
}

// 右向逻辑图：中心主题在左，分支向右生长。
// 参数参考 Minder「colorless」主题：parentChildrenMargin 90 / childrenMargin 16 / lineRadius 10，
// 这里按 13px 字号等比缩小为水平 66px、纵向 22px，保证卡片两两不贴边；压缩只做降级，禁止把卡片压到重叠。
function layoutLogic(rootCopy, nodes, width, height) {
  const visibleNodes = nodes.filter((node) => node.visible)
  const maxDepth = Math.max(0, ...visibleNodes.map((node) => node.depth))
  const colWidth = new Array(maxDepth + 1).fill(0)
  for (const node of visibleNodes) colWidth[node.depth] = Math.max(colWidth[node.depth], node.box.w)

  const gapX = 66
  const gapY = 22
  const centerX = [colWidth[0] / 2]
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    centerX[depth] = centerX[depth - 1] + colWidth[depth - 1] / 2 + gapX + colWidth[depth] / 2
  }

  const leaves = []
  const collect = (node) => {
    const children = visibleChildren(node)
    if (!children.length) { leaves.push(node); return }
    children.forEach(collect)
  }
  collect(rootCopy)
  let cursor = 0
  for (const leaf of leaves) {
    leaf._row = cursor + leaf.box.h / 2
    cursor += leaf.box.h + gapY
  }
  const total = Math.max(0, cursor - gapY)
  const marginY = 28
  const available = Math.max(1, height - marginY * 2)
  // 不压缩纵向间距：22px 的叶间空隙是保证可读性的下限；内容高时由 fitView 缩放。
  const scaleY = 1
  const baseY = marginY + (available - total * scaleY) / 2
  for (const leaf of leaves) leaf._y = baseY + leaf._row * scaleY

  // 父节点取第一个和最后一个子节点的中点，让分支保持水平对称。
  const setY = (node) => {
    const children = visibleChildren(node)
    if (!children.length) return
    children.forEach(setY)
    node._y = (children[0]._y + children[children.length - 1]._y) / 2
  }
  setY(rootCopy)

  const contentWidth = centerX[maxDepth] + colWidth[maxDepth] / 2
  const marginX = 28
  const scaleX = 1
  const place = (node) => {
    node.x = Math.round(marginX + centerX[node.depth] * scaleX)
    node.y = Math.round(node._y ?? height / 2)
    visibleChildren(node).forEach(place)
  }
  place(rootCopy)
}

function layoutTimeline(rootCopy, nodes, width, height) {
  const visibleNodes = nodes.filter((node) => node.visible)
  const leaves = []
  const collect = (node) => {
    const children = visibleChildren(node)
    if (!children.length) { leaves.push(node); return }
    children.forEach(collect)
  }
  collect(rootCopy)
  let acc = 0
  for (const leaf of leaves) {
    leaf._row = acc + leaf.box.h / 2
    acc += leaf.box.h + 16
  }
  const total = Math.max(0, acc - 16)
  const scaleY = 1
  const base = 40 + ((height - 80) - total * scaleY) / 2
  for (const leaf of leaves) leaf._y = base + leaf._row * scaleY
  const setY = (node) => {
    const children = visibleChildren(node)
    if (!children.length) return
    children.forEach(setY)
    node._y = children.reduce((sum, child) => sum + child._y, 0) / children.length
  }
  setY(rootCopy)
  const maxDepth = Math.max(0, ...visibleNodes.map((node) => node.depth))
  const step = Math.min(220, Math.max(120, (width - 160) / Math.max(1, maxDepth)))
  for (const node of visibleNodes) {
    node.x = Math.round(80 + node.depth * step)
    node.y = Math.round(node._y)
  }
}

function layoutFishbone(rootCopy, nodes, width, height) {
  const visibleNodes = nodes.filter((node) => node.visible)
  const maxDepth = Math.max(0, ...visibleNodes.map((node) => node.depth))
  const step = Math.min(240, Math.max(150, (width - 120) / Math.max(1, maxDepth + 1)))
  const byDepth = new Map()
  for (const node of visibleNodes) {
    const index = byDepth.get(node.depth) || 0
    byDepth.set(node.depth, index + 1)
    const spread = node.depth === 0 ? 0 : (index % 2 === 0 ? -1 : 1) * Math.min(height / 2 - 60, 40 + node.depth * 34 + Math.floor(index / 2) * 26)
    node.x = Math.round(90 + node.depth * step)
    node.y = Math.round(clampNumber(60, height - 60, height / 2 + spread))
  }
  rootCopy.x = 70
  rootCopy.y = Math.round(height / 2)
}

function layoutRadial(rootCopy, nodes, width, height) {
  const centerX = Math.round(width / 2)
  const centerY = Math.round(height / 2)
  rootCopy.x = centerX
  rootCopy.y = centerY
  const visibleNodes = nodes.filter((node) => node.visible)
  const maxDepth = Math.max(0, ...visibleNodes.map((node) => node.depth))
  const ringWidth = new Array(maxDepth + 1).fill(0)
  for (const node of visibleNodes) ringWidth[node.depth] = Math.max(ringWidth[node.depth], node.box.w)
  const radiusFor = [0]
  let radius = 0
  // 环间距按卡片的“外接半径”计算，而不是只看宽度：圆角矩形在斜向也需要空间。
  const ringRadius = (node) => Math.hypot(node.box.w, node.box.h) / 2
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const prev = ringWidth[depth - 1] || 0
    const current = ringWidth[depth] || 0
    radius += Math.max(74, Math.hypot(prev, depth === 1 ? 54 : 44) / 2) + Math.max(74, Math.hypot(current, 44) / 2)
    radiusFor[depth] = radius
  }
  // 放射图用较长边做半径预算，留出更多角给外围卡片。
  const available = Math.max(width, height) / 2 - 30
  const scale = radius > available ? Math.max(0.5, available / radius) : 1

  const minSweep = 0.26
  // 子树权重决定扇区占比：叶子多的分支角更宽，避免密集分支互相挤占。
  const subtreeCount = (node) => {
    let count = 1
    for (const child of visibleChildren(node)) count += subtreeCount(child)
    return count
  }
  // 卡片放在当前环半径上，占用角宽按实际弦长估算（atan 修正），保证相邻卡片留出 14px 空隙。
  const accountFor = (node) => {
    const ring = Math.max(90, radiusFor[Math.min(node.depth, maxDepth)] * scale)
    return Math.max(minSweep, 2 * Math.atan((ringRadius(node) + 14) / ring))
  }

  const place = (node, a0, a1, leafWeight) => {
    const angle = (a0 + a1) / 2
    node.x = Math.round(centerX + Math.cos(angle) * radiusFor[node.depth] * scale)
    node.y = Math.round(centerY + Math.sin(angle) * radiusFor[node.depth] * scale)
    const children = visibleChildren(node)
    if (!children.length) return
    const weight = children.map((child) => Math.max(1, subtreeCount(child)))
    const weightSum = weight.reduce((sum, value) => sum + value, 0)
    const totals = children.map((child, index) => Math.max(accountFor(child), (a1 - a0) * (weight[index] / weightSum)))
    const totalSweep = totals.reduce((sum, value) => sum + value, 0)
    const fit = totalSweep > a1 - a0 ? (a1 - a0) / (totalSweep * 1.12) : 1
    let childAt = a0
    children.forEach((child, index) => {
      const span = totals[index] * fit
      place(child, childAt, childAt + span, leafWeight)
      childAt += span
    })
  }
  const branches = visibleChildren(rootCopy)
  // 一级分支按子树规模分配 360°：大分支获得更宽的扇区，小分支也不低于最小角，
  // 避免「一个分支 20 个节点、另一个 2 个」时外侧卡片挤在同一角度。
  const branchWeights = branches.map((branch) => Math.max(1, subtreeCount(branch)))
  const branchTotal = branchWeights.reduce((sum, value) => sum + value, 0) || 1
  const fullSweep = Math.PI * 2
  const minBranchSweep = Math.min(fullSweep / Math.max(1, branches.length), 0.62)
  let cursor = -Math.PI / 2
  let used = 0
  branches.forEach((child, index) => {
    const ideal = fullSweep * (branchWeights[index] / branchTotal)
    const remaining = branches.length - index - 1
    const span = index === branches.length - 1
      ? fullSweep - used
      : Math.max(minBranchSweep, Math.min(ideal, fullSweep - used - remaining * minBranchSweep))
    place(child, cursor, cursor + span, 0)
    cursor += span
    used += span
  })
}

// 布局后的防重叠兜底：轴向布局只处理同层卡片（跨层由行距保证），
// 放射 / 鱼骨这类角度布局则对任意两层都做一次推开，避免外环卡片压到内环。
function resolveMindOverlaps(nodes, mode = '') {
  const visible = nodes.filter((node) => node.visible)
  if (visible.length < 2) return
  const allPairs = mode === 'radial' || mode === 'fishbone'
  let moved = true
  let pass = 0
  while (moved && pass++ < 8) {
    moved = false
    for (let i = 0; i < visible.length; i += 1) {
      const a = visible[i]
      for (let j = i + 1; j < visible.length; j += 1) {
        const b = visible[j]
        if (a.depth === 0 || b.depth === 0) continue
        if (!allPairs && a.depth !== b.depth) continue
        const gap = 10
        const ax0 = a.x - a.box.w / 2 - gap
        const ax1 = a.x + a.box.w / 2 + gap
        const ay0 = a.y - a.box.h / 2 - gap
        const ay1 = a.y + a.box.h / 2 + gap
        const bx0 = b.x - b.box.w / 2
        const bx1 = b.x + b.box.w / 2
        const by0 = b.y - b.box.h / 2
        const by1 = b.y + b.box.h / 2
        if (ax1 <= bx0 || bx1 <= ax0 || ay1 <= by0 || by1 <= ay0) continue
        const dx = Math.min(ax1 - bx0, bx1 - ax0)
        const dy = Math.min(ay1 - by0, by1 - ay0)
        if (dx < dy) {
          const half = dx / 2 + 4
          a.x -= half
          b.x += half
        } else {
          const half = dy / 2 + 4
          a.y -= half
          b.y += half
        }
        moved = true
      }
    }
  }
}

// 手动排布下的兜底：用户明确摆放过的节点保持不动，新生成/浮动节点仍要避让，
// 避免「画布同步 + 新导入/AI 节点」混在一起时卡片互相压住。
function separateMovableNodes(nodes, fixedIds = new Set()) {
  const visible = nodes.filter((node) => node.visible)
  if (visible.length < 2) return
  const isFixed = (node) => node.depth === 0 || (!node.free && fixedIds.has(node.id))
  for (let pass = 0; pass < 6; pass += 1) {
    let moved = false
    for (let i = 0; i < visible.length; i += 1) {
      const a = visible[i]
      for (let j = i + 1; j < visible.length; j += 1) {
        const b = visible[j]
        const aFixed = isFixed(a)
        const bFixed = isFixed(b)
        if (aFixed && bFixed) continue
        const ax0 = a.x - a.box.w / 2
        const ax1 = a.x + a.box.w / 2
        const ay0 = a.y - a.box.h / 2
        const ay1 = a.y + a.box.h / 2
        const bx0 = b.x - b.box.w / 2
        const bx1 = b.x + b.box.w / 2
        const by0 = b.y - b.box.h / 2
        const by1 = b.y + b.box.h / 2
        const overlapX = Math.min(ax1, bx1) - Math.max(ax0, bx0)
        const overlapY = Math.min(ay1, by1) - Math.max(ay0, by0)
        if (overlapX <= -8 || overlapY <= -8) continue
        // 根节点永远不动；优先移动浮动/新节点。
        let mover = b
        if (bFixed) mover = a
        else if (aFixed) mover = b
        else if (b.free) mover = b
        else if (a.free) mover = a
        if (mover.depth === 0) continue
        if (overlapX < overlapY) {
          mover.x += (a.x < b.x ? 1 : -1) * (overlapX + 12)
        } else {
          mover.y += (a.y < b.y ? 1 : -1) * (overlapY + 12)
        }
        moved = true
      }
    }
    if (!moved) break
  }
}

// 手动排布的最后保证：只要两张卡片相交，就沿交叠最小的轴推开后来者。
// 手动坐标仍保留（只移动相交的部分），避免同步/导入后出现压字。
function forceSeparateOverlaps(nodes) {
  const visible = nodes.filter((node) => node.visible)
  if (visible.length < 2) return
  for (let pass = 0; pass < 20; pass += 1) {
    let moved = false
    for (let i = 0; i < visible.length; i += 1) {
      const a = visible[i]
      for (let j = i + 1; j < visible.length; j += 1) {
        const b = visible[j]
        const ax0 = a.x - a.box.w / 2
        const ax1 = a.x + a.box.w / 2
        const ay0 = a.y - a.box.h / 2
        const ay1 = a.y + a.box.h / 2
        const bx0 = b.x - b.box.w / 2
        const bx1 = b.x + b.box.w / 2
        const by0 = b.y - b.box.h / 2
        const by1 = b.y + b.box.h / 2
        const overlapX = Math.min(ax1, bx1) - Math.max(ax0, bx0)
        const overlapY = Math.min(ay1, by1) - Math.max(ay0, by0)
        if (overlapX <= -4 || overlapY <= -4) continue
        if (b.depth === 0) continue
        if (overlapX < overlapY) b.x += overlapX + 14
        else b.y += overlapY + 14
        moved = true
      }
    }
    if (!moved) break
  }
}

export function layoutMindMap(tree, options = {}) {
  const mode = LAYOUT_MODES.includes(options.mode) ? options.mode : 'tree'
  const width = Math.max(320, Number(options.width) || 1200)
  const height = Math.max(240, Number(options.height) || 800)
  // manual：建图后不再重排，每个节点用调用方保存的坐标；manualPositions 优先，缺省回退自动布局。
  const manual = options.manual === true
  const manualPositions = manual && options.manualPositions instanceof Map ? options.manualPositions : null
  const copyNode = (node) => ({ ...node, x: 0, y: 0, children: node.children.map(copyNode) })
  const rootCopy = tree?.root ? copyNode(tree.root) : null
  const nodes = allTreeNodes(rootCopy)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  if (!rootCopy) return { mode, width, height, nodes, edges: [], crossLinks: [] }
  for (const node of nodes) node.box = estimateMindNodeBox(node)

  const links = []
  const collectLinks = (node) => {
    for (const child of node.children) {
      if (child.visible) links.push({ from: node.id, to: child.id, depth: child.depth })
      collectLinks(child)
    }
  }
  collectLinks(rootCopy)

  if (mode === 'logic') layoutLogic(rootCopy, nodes, width, height)
  else if (mode === 'balanced') layoutBalanced(rootCopy, nodes, width, height)
  else if (mode === 'radial') layoutRadial(rootCopy, nodes, width, height)
  else if (mode === 'timeline') layoutTimeline(rootCopy, nodes, width, height)
  else if (mode === 'fishbone') layoutFishbone(rootCopy, nodes, width, height)
  else layoutTree(rootCopy, nodes, width, height, mode)

  // 所有布局统一继承分支色：根为 0，一级分支依次 1..n，后代跟随所属分支。
  const paintBranch = (node, branch) => {
    node.branch = branch
    for (const child of node.children) paintBranch(child, branch)
  }
  rootCopy.branch = 0
  rootCopy.children.forEach((child, index) => paintBranch(child, index + 1))

  if (manualPositions) {
    const manualFixed = new Set()
    for (const node of nodes) {
      if (!node.visible || node.depth === 0) continue
      const stored = manualPositions.get(node.id)
      if (stored && (stored.x !== 0 || stored.y !== 0)) {
        node.x = stored.x
        node.y = stored.y
        manualFixed.add(node.id)
      }
    }
    // 手动固定节点不动；没有坐标的新节点/浮动主题做避让，防止叠加。
    separateMovableNodes(nodes, manualFixed)
  } else {
    resolveMindOverlaps(nodes, mode)
  }

  const fillHiddenCoordinates = (source, fallback) => {
    for (const child of source.children) {
      if (child.visible) fillHiddenCoordinates(child, child)
      else {
        child.x = fallback.x
        child.y = fallback.y
        fillHiddenCoordinates(child, fallback)
      }
    }
  }
  fillHiddenCoordinates(rootCopy, rootCopy)

  // 自由主题（如从空白处拖出的节点）不参与树布局，保留用户放置的坐标。
  // 旧数据没有 free 字段，因此不会凭空出现额外节点。
  const freeNodes = (Array.isArray(options.freeNodes) ? options.freeNodes : [])
    .filter((raw) => raw?.id && raw.free && !byId.has(String(raw.id)))
    .slice(0, 80)
    .map((raw, index) => {
      const node = normalizeNode(raw)
      if (!node) return null
      node.visible = true
      node.depth = 1
      node.free = true
      node.children = []
      node.collapsed = false
      node.x = Math.round(clampNumber(-4000, 4000, raw.x))
      node.y = Math.round(clampNumber(-4000, 4000, raw.y))
      node.box = estimateMindNodeBox(node)
      node.branch = (index % 5) + 1
      return node
    }).filter(Boolean)

  // 浮动主题保留用户/画布给的位置，但不允许压住已有树节点：
  // 只推开浮动节点，自动布局的树保持不动。手动排布模式下尊重用户坐标，不再强制推。
  if (!manualPositions && freeNodes.length) {
    const fixed = nodes.filter((node) => node.visible)
    for (let pass = 0; pass < 4; pass += 1) {
      let moved = false
      for (const free of freeNodes) {
        for (const other of [...fixed, ...freeNodes]) {
          if (other.id === free.id) continue
          const ax0 = free.x - free.box.w / 2
          const ax1 = free.x + free.box.w / 2
          const ay0 = free.y - free.box.h / 2
          const ay1 = free.y + free.box.h / 2
          const bx0 = other.x - other.box.w / 2
          const bx1 = other.x + other.box.w / 2
          const by0 = other.y - other.box.h / 2
          const by1 = other.y + other.box.h / 2
          const overlapX = Math.min(ax1, bx1) - Math.max(ax0, bx0)
          const overlapY = Math.min(ay1, by1) - Math.max(ay0, by0)
          if (overlapX <= -8 || overlapY <= -8) continue
          if (overlapX < overlapY) {
            free.x += (bx0 < ax0 ? -1 : 1) * (overlapX + 12)
          } else {
            free.y += (by0 < ay0 ? -1 : 1) * (overlapY + 12)
          }
          moved = true
        }
      }
      if (!moved) break
    }
  }
  if (manualPositions) {
    const fixed = new Set()
    for (const node of nodes) {
      if (!node.visible || node.depth === 0) continue
      const stored = manualPositions.get(node.id)
      if (stored && (stored.x !== 0 || stored.y !== 0)) fixed.add(node.id)
    }
    separateMovableNodes([...nodes, ...freeNodes], fixed)
    // 最后一道安全网：即使是两个“手动固定”节点，也不允许在默认视图里直接压住。
    separateMovableNodes([...nodes, ...freeNodes], new Set())
    forceSeparateOverlaps([...nodes, ...freeNodes])
  }

  // 连线必须在所有位置调整（手动避让/浮动避让）之后计算，否则端点会指向旧坐标。
  const layoutEdges = links.map((link) => {
    const a = byId.get(link.from)
    const b = byId.get(link.to)
    const start = rectAnchor(a, b)
    const end = rectAnchor(b, a)
    return {
      from: link.from,
      to: link.to,
      depth: link.depth,
      branch: b.branch || 0,
      label: '',
      x1: start.x,
      y1: start.y,
      x2: end.x,
      y2: end.y,
    }
  })
  const crossLinks = (tree.crossLinks || []).map((edge) => {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    if (!a?.visible || !b?.visible) return null
    const start = rectAnchor(a, b)
    const end = rectAnchor(b, a)
    return { ...edge, branch: b.branch || 0, x1: start.x, y1: start.y, x2: end.x, y2: end.y }
  }).filter(Boolean)

  return { mode, width, height, nodes: [...nodes, ...freeNodes], edges: layoutEdges, crossLinks }
}

export function mindmapCrossPath(edge) {
  const { x1, y1, x2, y2 } = edge
  const controlX = (x1 + x2) / 2
  const controlY = (y1 + y2) / 2 - Math.min(72, Math.abs(x2 - x1) * 0.18 + 30)
  return `M ${x1} ${y1} Q ${controlX} ${controlY} ${x2} ${y2}`
}

export function mindmapCrossLabelPoint(edge) {
  const { x1, y1, x2, y2 } = edge
  const controlX = (x1 + x2) / 2
  const controlY = (y1 + y2) / 2 - Math.min(72, Math.abs(x2 - x1) * 0.18 + 30)
  return { x: 0.25 * x1 + 0.5 * controlX + 0.25 * x2, y: 0.25 * y1 + 0.5 * controlY + 0.25 * y2 }
}

export function mindmapEdgePath(edge, mode) {
  const { x1, y1, x2, y2 } = edge
  if (mode === 'radial') {
    const midX = (x1 + x2) / 2
    const midY = (y1 + y2) / 2
    const dx = x2 - x1
    const dy = y2 - y1
    const length = Math.hypot(dx, dy) || 1
    const bend = Math.min(54, length * 0.22)
    return `M ${x1} ${y1} Q ${midX - (dy / length) * bend} ${midY + (dx / length) * bend} ${x2} ${y2}`
  }
  if (mode === 'tree') {
    const midY = (y1 + y2) / 2
    return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`
  }
  const midX = (x1 + x2) / 2
  return `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
}

// 大纲粘贴：把多行文本 / Markdown 标题 / 缩进列表解析成层级。
// 只返回相对层级（depth 从 0 开始），由调用方决定挂到锚点节点的兄弟还是子女。
export function parseOutlinePaste(text, options = {}) {
  const maxNodes = Math.max(2, Math.min(MAX_IMPORT_NODES, Number(options.maxNodes) || MAX_IMPORT_NODES))
  const entries = []
  let truncated = false
  for (const rawLine of String(text || '').replace(/\r\n?/gu, '\n').split('\n')) {
    if (!rawLine.trim()) continue
    const heading = rawLine.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/u)
    let indent = 0
    let title = ''
    if (heading) {
      indent = heading[1].length - 1
      title = heading[2]
    } else {
      const prefix = rawLine.match(/^[ \t]*/u)[0]
      indent = prefix.replace(/\t/gu, '  ').length
      title = rawLine.trim().replace(/^(?:[-*+•·]|\d+[.)、])\s*/u, '')
    }
    title = cleanText(title, 160)
    if (!title) continue
    if (entries.length >= maxNodes) { truncated = true; break }
    entries.push({ indent, title })
  }
  // 用「缩进栈」把任意宽度（2/4 空格、Tab、标题层级）归一化成 0..n 的相对深度。
  const levels = []
  const items = []
  for (const entry of entries) {
    while (levels.length && entry.indent < levels[levels.length - 1]) levels.pop()
    if (!levels.length || entry.indent > levels[levels.length - 1]) levels.push(entry.indent)
    items.push({ depth: Math.max(0, levels.length - 1), title: entry.title })
  }
  return { items, truncated }
}

export function importMindmapFromMarkdown(markdown, options = {}) {
  const maxNodes = Math.max(2, Math.min(MAX_IMPORT_NODES, Number(options.maxNodes) || MAX_IMPORT_NODES))
  const entries = []
  let truncated = false
  for (const rawLine of String(markdown || '').split(/\r?\n/u)) {
    const heading = rawLine.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/u)
    if (!heading) continue
    const title = cleanText(heading[2], 160)
    if (!title) continue
    if (entries.length >= maxNodes) { truncated = true; break }
    entries.push({ level: heading[1].length, title })
  }

  const nodes = []
  const edges = []
  const stack = []
  const h1Count = entries.filter((entry) => entry.level === 1).length
  if (h1Count > 1) {
    const virtualRoot = { id: uniqueId('mind'), title: '导图', body: '', kind: 'text' }
    nodes.push(virtualRoot)
    stack.push({ id: virtualRoot.id, level: 0 })
  }
  for (const entry of entries) {
    const id = uniqueId('mind')
    nodes.push({ id, title: entry.title, body: '', kind: 'text' })
    while (stack.length && stack.at(-1).level >= entry.level) stack.pop()
    const parent = stack.at(-1)
    if (parent) {
      edges.push({ id: uniqueId('mind_edge'), from: parent.id, to: id, type: 'prerequisite', bidirectional: false })
    }
    stack.push({ id, level: entry.level })
  }
  return { nodes, edges, truncated, rootId: nodes[0]?.id || '' }
}

function cleanMermaidLabel(value) {
  let label = String(value || '').trim()
  const idPrefix = label.match(/^[A-Za-z0-9_-]+\s*/u)
  if (idPrefix && idPrefix[0].length < label.length) label = label.slice(idPrefix[0].length).trim()
  const first = label.charAt(0)
  const last = label.charAt(label.length - 1)
  if ('[({'.includes(first) && ']})'.includes(last)) label = label.slice(1, -1).trim()
  if (label.startsWith('|') && label.endsWith('|')) label = label.slice(1, -1).trim()
  return cleanText(label, 160)
}

export function importMindmapFromMermaid(source, options = {}) {
  const maxNodes = Math.max(2, Math.min(MAX_IMPORT_NODES, Number(options.maxNodes) || MAX_IMPORT_NODES))
  const lines = String(source || '').split(/\r?\n/u)
  const nodes = []
  const edges = []
  const byId = new Map()
  let truncated = false
  const ensure = (key, label) => {
    if (byId.has(key)) {
      const node = byId.get(key)
      if (label && (!node.title || node.title === key)) node.title = label
      return node
    }
    if (nodes.length >= maxNodes) { truncated = true; return null }
    const node = { id: uniqueId('mm'), title: label || key, body: '', kind: 'text' }
    byId.set(key, node)
    nodes.push(node)
    return node
  }
  if (lines.some((line) => /^\s*mindmap\s*$/iu.test(line))) {
    const stack = []
    for (const raw of lines) {
      if (/^\s*mindmap\s*$/iu.test(raw)) continue
      if (!raw.trim() || /^\s*%%/u.test(raw)) continue
      const indent = raw.match(/^\s*/u)[0].replace(/\t/gu, '  ').length
      const title = cleanText(raw.trim().replace(/^[-+*]\s*/u, ''), 160)
      if (!title) continue
      const node = ensure(`indent_${nodes.length + 1}`, title)
      if (!node) break
      while (stack.length && stack.at(-1).indent >= indent) stack.pop()
      if (stack.length) edges.push({ id: uniqueId('mm_edge'), from: stack.at(-1).node.id, to: node.id, type: 'prerequisite', bidirectional: false })
      stack.push({ indent, node })
    }
    return { nodes, edges, truncated, rootId: nodes[0]?.id || '' }
  }
  const firstLine = lines.find((line) => line.trim() && !line.trim().startsWith('%%'))
  const diagramType = String(firstLine || '').trim().split(/\s+/u)[0].toLowerCase()
  const titleOf = (fallback) => {
    const titleLine = lines.find((line) => /^\s*title\s+/iu.test(line))
    return cleanText(titleLine ? titleLine.replace(/^\s*title\s+/iu, '') : fallback, 80)
  }
  const link = (parent, child, label = '', type = 'related') => {
    if (!parent || !child || parent.id === child.id) return
    edges.push({ id: uniqueId('mm_edge'), from: parent.id, to: child.id, label: cleanText(label, 60), type, bidirectional: false })
  }
  const addUnder = (parent, title, body = '') => {
    const node = ensure(`auto_${nodes.length + 1}_${hashTitle(title)}`, cleanMermaidLabel(title))
    if (!node) return null
    if (body && !node.body) node.body = cleanText(body, 600)
    link(parent, node, '', 'contains')
    return node
  }
  const hashTitle = (value) => {
    let h = 2166136261
    const source = String(value || '')
    for (let i = 0; i < source.length; i += 1) h = Math.imul(h ^ source.charCodeAt(i), 16777619)
    return (h >>> 0).toString(36)
  }

  // 常用图类型：都转成「一个带类型的根 + 可读的层级」，保证导入后是一棵树而不是散点。
  if (['sequencediagram', 'classdiagram', 'statediagram', 'statediagram-v2', 'erdiagram', 'gantt', 'journey', 'pie', 'gitgraph', 'timeline', 'quadrantchart', 'xychart-beta', 'kanban', 'block-beta', 'requirementdiagram'].includes(diagramType)) {
    const labels = {
      sequencediagram: '时序图', classdiagram: '类图', statediagram: '状态图', 'statediagram-v2': '状态图',
      erdiagram: 'ER 图', gantt: '甘特图', journey: '旅程图', pie: '饼图', gitgraph: 'Git 图',
      timeline: '时间线', quadrantchart: '象限图', 'xychart-beta': '图表', kanban: '看板',
      'block-beta': '块图', requirementdiagram: '需求图',
    }
    const root = ensure('typed_root', titleOf(labels[diagramType] || 'Mermaid 图'))
    if (!root) return { nodes, edges, truncated, rootId: '' }

    if (diagramType === 'sequencediagram') {
      for (const raw of lines) {
        const line = raw.trim()
        const message = line.match(/^([^\s:]+?)\s*(-->>|->>|-->|->|--\)|-\))\s*([^\s:]+?)\s*:\s*(.+)$/u)
        if (message) addUnder(root, `${cleanMermaidLabel(message[1])} → ${cleanMermaidLabel(message[3])}`, message[4])
      }
    } else if (diagramType === 'classdiagram' || diagramType === 'erdiagram') {
      const classNodes = new Map()
      const ensureClass = (name) => {
        const clean = cleanMermaidLabel(name)
        if (!classNodes.has(clean)) classNodes.set(clean, addUnder(root, clean))
        return classNodes.get(clean)
      }
      for (const raw of lines) {
        const line = raw.trim()
        const cls = line.match(/^class\s+([^\s{]+)/iu)
        if (cls) { ensureClass(cls[1]); continue }
        const entity = diagramType === 'erdiagram' ? line.match(/^([^\s{}]+)\s*\{/u) : null
        if (entity) { ensureClass(entity[1]); continue }
        const relation = line.match(/^([^\s:{}]+)\s+(?:"[^"]*"\s+)?([<|o*>+.\-]{2,})\s+(?:"[^"]*"\s+)?([^\s:{}]+)\s*:?\s*(.*)$/u)
        if (!relation) continue
        const from = ensureClass(relation[1])
        const to = ensureClass(relation[3])
        link(from, to, relation[4] || relation[2])
      }
    } else if (diagramType === 'statediagram' || diagramType === 'statediagram-v2') {
      const stateNodes = new Map()
      const state = (name) => {
        const clean = cleanMermaidLabel(name === '[*]' ? '开始 / 结束' : name)
        if (!stateNodes.has(clean)) stateNodes.set(clean, addUnder(root, clean))
        return stateNodes.get(clean)
      }
      for (const raw of lines) {
        const line = raw.trim()
        const transition = line.match(/^([^\s:]+)\s*-->\s*([^\s:]+)\s*:?\s*(.*)$/u)
        if (!transition) continue
        link(state(transition[1]), state(transition[2]), transition[3])
      }
    } else if (diagramType === 'gantt' || diagramType === 'journey') {
      let section = null
      for (const raw of lines) {
        const line = raw.trim()
        if (!line || /^(?:gantt|journey|title|dateFormat|axisFormat|section\b)/iu.test(line) && !/^section\s+/iu.test(line)) continue
        const sectionMatch = line.match(/^section\s+(.+)$/iu)
        if (sectionMatch) { section = addUnder(root, sectionMatch[1]); continue }
        const task = line.match(/^([^:]+?)\s*:\s*(.+)$/u)
        if (!task || /^(?:title|dateFormat|axisFormat)\b/iu.test(line)) continue
        addUnder(section || root, task[1].trim(), task[2].replace(/,/gu, ' · '))
      }
    } else if (diagramType === 'pie') {
      for (const raw of lines) {
        const slice = raw.trim().match(/^"([^"]+)"\s*:\s*([\d.]+)$/u)
        if (slice) addUnder(root, slice[1], `占比 ${slice[2]}`)
      }
    } else if (diagramType === 'timeline') {
      let period = null
      for (const raw of lines) {
        const line = raw.trim()
        if (!line || /^title\b/iu.test(line) || /^timeline$/iu.test(line)) continue
        if (!line.includes(':')) { period = addUnder(root, line); continue }
        const parts = line.split(':').map((part) => part.trim()).filter(Boolean)
        const parent = period || root
        addUnder(parent, parts[0], parts.slice(1).join(' · '))
      }
    } else if (diagramType === 'quadrantchart') {
      for (const raw of lines) {
        const point = raw.trim().match(/^([^:]+?)\s*:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]$/u)
        if (point) addUnder(root, point[1], `x ${point[2]} · y ${point[3]}`)
      }
    } else if (diagramType === 'xychart-beta') {
      const axis = lines.find((line) => /^\s*x-axis\s+/iu.test(line))
      const categories = axis ? (axis.replace(/^\s*x-axis\s+/iu, '').match(/[^\[\],]+/gu) || []).map((item) => item.trim().replace(/^["']|["']$/gu, '')).filter(Boolean) : []
      for (const raw of lines) {
        const series = raw.trim().match(/^(bar|line)\s*(?:\[([^\]]*)\]|"([^"]+)"\s*:?\s*(.*))$/u)
        if (!series) continue
        const node = addUnder(root, series[3] || series[1])
        const values = (series[2] || series[4] || '').split(',').map((item) => item.trim()).filter(Boolean)
        values.forEach((value, index) => { if (node) addUnder(node, categories[index] || `第 ${index + 1} 项`, value) })
      }
    } else if (diagramType === 'kanban') {
      let column = null
      for (const raw of lines) {
        if (!raw.trim() || /^kanban$/iu.test(raw.trim())) continue
        const indent = raw.match(/^\s*/u)[0].replace(/\t/gu, '  ').length
        const title = raw.trim().replace(/^\[([^\]]*)\]\s*/u, '$1').replace(/^["']|["']$/gu, '')
        if (indent <= 2) column = addUnder(root, title)
        else addUnder(column || root, title)
      }
    } else if (diagramType === 'gitgraph') {
      for (const raw of lines) {
        const line = raw.trim()
        if (/^commit/iu.test(line)) {
          const message = line.match(/id\s*:\s*"([^"]+)"/u)?.[1] || ''
          addUnder(root, message ? `提交：${message}` : '提交')
        } else if (/^branch/iu.test(line)) addUnder(root, `分支 ${line.replace(/^branch\s*/iu, '')}`)
        else if (/^merge/iu.test(line)) addUnder(root, `合并 ${line.replace(/^merge\s*/iu, '')}`)
      }
    } else if (diagramType === 'requirementdiagram') {
      for (const raw of lines) {
        const requirement = raw.trim().match(/^requirement\s+([^{]+)/iu)
        if (requirement) addUnder(root, requirement[1].trim())
      }
    } else if (diagramType === 'block-beta') {
      for (const raw of lines) {
        const line = raw.trim()
        if (/^columns\b/iu.test(line)) continue
        const arrow = line.match(/^([A-Za-z0-9_]+)\s*-->\s*([A-Za-z0-9_]+)$/u)
        if (arrow) { link(ensure(arrow[1], arrow[1]), ensure(arrow[2], arrow[2])); continue }
        const blockRe = /([A-Za-z0-9_\u4e00-\u9fa5]+)\s*\["([^"]*)"\]/gu
        let block = blockRe.exec(line)
        if (block) {
          while (block) {
            ensure(block[1], cleanMermaidLabel(block[2] || block[1]))
            block = blockRe.exec(line)
          }
          continue
        }
        const bare = line.match(/^([A-Za-z0-9_]+)$/u)
        if (bare) ensure(bare[1], bare[1])
      }
      for (const node of nodes) if (node.id !== root.id && !edges.some((edge) => edge.to === node.id)) link(root, node, '', 'contains')
    }
    return { nodes, edges, truncated, rootId: root.id }
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line || /^(?:graph|flowchart)\b/iu.test(line) || line.startsWith('%%')) continue
    const match = line.match(/^(.+?)\s*--+>?\s*(?:\|([^|]*)\|\s*)?(.+)$/u)
    if (!match) continue
    const fromToken = match[1].trim()
    const toToken = match[3].trim()
    const keyOf = (token) => token.match(/^[A-Za-z0-9_-]+/u)?.[0] || token
    const from = ensure(keyOf(fromToken), cleanMermaidLabel(fromToken))
    const to = ensure(keyOf(toToken), cleanMermaidLabel(toToken))
    if (!from || !to || from.id === to.id) continue
    edges.push({
      id: uniqueId('mm_edge'),
      from: from.id,
      to: to.id,
      label: cleanText(match[2] || '', 60),
      type: 'related',
      bidirectional: false,
    })
    if (truncated) break
  }
  return { nodes, edges, truncated, rootId: nodes[0]?.id || '' }
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, '&')
}

export function importMindmapFromFreemind(xml, options = {}) {
  const maxNodes = Math.max(2, Math.min(MAX_IMPORT_NODES, Number(options.maxNodes) || MAX_IMPORT_NODES))
  const nodes = []
  const edges = []
  const stack = []
  let truncated = false
  const tokenRe = /<node\b([^>]*?)(\/?)>|<\/node>/giu
  let match
  while ((match = tokenRe.exec(String(xml || '')))) {
    if (match[0].startsWith('</node')) { stack.pop(); continue }
    if (nodes.length >= maxNodes) { truncated = true; break }
    const attrText = match[1].match(/\bTEXT\s*=\s*("([^"]*)"|'([^']*)')/iu)
    const title = cleanText(decodeEntities(attrText?.[2] ?? attrText?.[3] ?? ''), 160)
    if (!title) {
      if (!match[2]) stack.push('')
      continue
    }
    const id = uniqueId('fm')
    nodes.push({ id, title, body: '', kind: 'text' })
    const parent = stack.at(-1)
    if (parent) edges.push({ id: uniqueId('fm_edge'), from: parent, to: id, type: 'prerequisite', bidirectional: false })
    if (!match[2]) stack.push(id)
  }
  return { nodes, edges, truncated, rootId: nodes[0]?.id || '' }
}

function visibleChildrenOf(node) {
  return node.children.filter((child) => child.visible !== false)
}

function mermaidTree(node, depth, out) {
  if (!node || node.visible === false) return out
  out.push(`${'  '.repeat(depth)}${node.title}`)
  for (const child of visibleChildrenOf(node)) mermaidTree(child, depth + 1, out)
  return out
}

export function mindmapToMermaid(tree) {
  if (!tree?.root) return 'mindmap\n'
  return `${['mindmap', ...mermaidTree(tree.root, 1, [])].join('\n')}\n`
}

function markdownTree(node, out = []) {
  if (!node || node.visible === false) return out
  out.push(`${'#'.repeat(Math.min(6, node.depth + 1))} ${node.title}`, '')
  if (node.body) out.push(node.body, '')
  for (const child of visibleChildrenOf(node)) markdownTree(child, out)
  return out
}

export function mindmapToMarkdown(tree) {
  if (!tree?.root) return ''
  return `${markdownTree(tree.root).join('\n').trimEnd()}\n`
}

function opmlTree(node) {
  if (!node || node.visible === false) return ''
  const children = visibleChildrenOf(node).map(opmlTree).filter(Boolean)
  const attributes = `text="${escapeXml(node.title)}"` + (node.body ? ` _note="${escapeXml(node.body)}"` : '')
  return children.length
    ? `<outline ${attributes}>${children.join('')}</outline>`
    : `<outline ${attributes} />`
}

export function mindmapToOpml(tree) {
  return `<?xml version="1.0" encoding="UTF-8"?><opml version="2.0"><head><title>COISLE Mind Map</title></head><body>${tree?.root ? opmlTree(tree.root) : ''}</body></opml>`
}

function freemindTree(node) {
  if (!node || node.visible === false) return ''
  const children = visibleChildrenOf(node).map(freemindTree).filter(Boolean)
  const attributes = `TEXT="${escapeXml(node.title)}"` + (node.body ? ` _NOTE="${escapeXml(node.body)}"` : '')
  return children.length
    ? `<node ${attributes}>${children.join('')}</node>`
    : `<node ${attributes} />`
}

export function mindmapToFreemind(tree) {
  return `<?xml version="1.0" encoding="UTF-8"?><map version="1.0.1">${tree?.root ? freemindTree(tree.root) : ''}</map>`
}

// 导出的 SVG 与界面共用布局坐标、节点盒子和分支色；只画可见节点与关系线，背景跟随主题。
export function mindmapToSvg(layout, options = {}) {
  const theme = options.theme === 'dark' ? 'dark'
    : options.theme === 'paper' ? 'paper'
      : options.theme === 'warm' ? 'warm'
        : 'clean'
  const academic = theme === 'paper'
  const width = Math.max(320, Number(layout?.width) || 1200)
  const height = Math.max(240, Number(layout?.height) || 800)
  const themePalette = {
    clean: { bg: '#fbfbfc', grid: '#e9ecf1', card: '#ffffff', ink: '#1f2329', ink1: '#5f6672', accent: '#2f7cf6', rootText: '#ffffff', edge: '#c6ccd5', border: '#e3e6ea' },
    dark: { bg: '#17151c', grid: '#2a2632', card: '#1f1c24', ink: '#f1eef5', ink1: '#cbc4d8', accent: '#6f9ecb', rootText: '#10233a', edge: '#4a4551', border: '#35313d' },
    paper: { bg: '#f7f1e6', grid: '#e7ddcb', card: '#fcf8ef', ink: '#2b261f', ink1: '#6b6152', accent: '#6f5b45', rootText: '#ffffff', edge: '#cfc0a8', border: '#e3d6c0' },
    warm: { bg: '#fbf6ef', grid: '#eee3d5', card: '#fffdf9', ink: '#3a3029', ink1: '#7a6a5c', accent: '#c97d55', rootText: '#ffffff', edge: '#d9c6b2', border: '#eadfd3' },
  }[theme]
  const fontFamily = academic ? "Newsreader, 'Songti SC', 'STSong', Georgia, serif" : "'Helvetica Neue', 'PingFang SC', system-ui, sans-serif"
  const accent = options.accent || themePalette.accent
  const nodes = (layout?.nodes || []).filter((node) => node.visible)
  const visibleIds = new Set(nodes.map((node) => node.id))
  const edges = (layout?.edges || []).filter((edge) => visibleIds.has(edge.from) && visibleIds.has(edge.to))
  const crossLinks = (layout?.crossLinks || []).filter((edge) => visibleIds.has(edge.from) && visibleIds.has(edge.to))

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const box = node.box || estimateMindNodeBox(node)
    minX = Math.min(minX, node.x - box.w / 2)
    maxX = Math.max(maxX, node.x + box.w / 2)
    minY = Math.min(minY, node.y - box.h / 2)
    maxY = Math.max(maxY, node.y + box.h / 2)
  }
  for (const edge of [...edges, ...crossLinks]) {
    minX = Math.min(minX, edge.x1, edge.x2)
    maxX = Math.max(maxX, edge.x1, edge.x2)
    minY = Math.min(minY, edge.y1, edge.y2)
    maxY = Math.max(maxY, edge.y1, edge.y2)
  }
  const pad = 64
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = width; maxY = height }
  const viewX = Math.floor(minX - pad)
  const viewY = Math.floor(minY - pad)
  const viewW = Math.max(1, Math.ceil(maxX - minX + pad * 2))
  const viewH = Math.max(1, Math.ceil(maxY - minY + pad * 2))

  const edgeSvg = edges.map((edge) => {
    // 参考 Minder：连线统一用中性灰，分支色只用于节点描边，避免「彩虹线」。
    const width = edge.depth <= 1 ? 2 : 1.4
    return `<path d="${mindmapEdgePath(edge, layout.mode)}" fill="none" stroke="${themePalette.edge}" stroke-opacity="${edge.depth <= 1 ? 0.95 : 0.8}" stroke-width="${width}" stroke-linecap="round" />`
  }).join('')
  const crossSvg = crossLinks.map((edge) => {
    const point = mindmapCrossLabelPoint(edge)
    const label = edge.label
      ? `<text x="${point.x.toFixed(1)}" y="${(point.y - 8).toFixed(1)}" text-anchor="middle" font-size="11" fill="${themePalette.ink1}" opacity="0.9">${escapeXml(edge.label)}</text>`
      : ''
    return `<path d="${mindmapCrossPath(edge)}" fill="none" stroke="${themePalette.ink1}" stroke-opacity="0.32" stroke-dasharray="5 5" stroke-width="1.3" />${label}`
  }).join('')
  const nodeSvg = nodes.map((node) => {
    const box = node.box || estimateMindNodeBox(node)
    const isRoot = node.depth === 0
    const isBranch = node.depth === 1
    const color = node.color || branchColor(node.branch, theme)
    const lines = wrapMindTitle(node.title, box, isRoot || isBranch ? 2 : 1)
    const lineHeight = isRoot ? 21 : isBranch ? 18 : 15
    const fontSize = isRoot ? 15 : isBranch ? 13.5 : 12.5
    const lineStart = -((lines.length - 1) * lineHeight) / 2 + 4
    const text = lines.map((line, index) => `<tspan x="${node.x}" y="${(node.y + lineStart + index * lineHeight).toFixed(1)}">${escapeXml(line)}</tspan>`).join('')
    const fill = isRoot ? accent : themePalette.card
    const stroke = isRoot ? accent : isBranch ? color : themePalette.border
    const strokeOpacity = isRoot ? 1 : isBranch ? (academic ? 0.82 : 0.9) : 1
    const strokeWidth = isRoot ? 0 : isBranch ? 1.4 : 1
    const tint = isBranch
      ? `<rect x="${node.x - box.w / 2}" y="${node.y - box.h / 2}" width="${box.w}" height="${box.h}" rx="${box.r}" fill="${color}" fill-opacity="${academic ? 0.08 : 0.06}" />`
      : ''
    const number = options.numbers?.get?.(node.id) || ''
    const numberSvg = number
      ? `<text x="${node.x - box.w / 2}" y="${node.y - box.h / 2 - 5}" font-size="9.5" font-family="${fontFamily}" fill="${themePalette.ink1}" opacity="0.85">${escapeXml(number)}</text>`
      : ''
    const citation = options.citations?.get?.(node.id)
    const citeSvg = citation
      ? `<text x="${node.x + box.w / 2 - 7}" y="${node.y - box.h / 2 + 12}" text-anchor="end" font-size="9" font-family="${fontFamily}" fill="${themePalette.ink1}" opacity="0.8">[${citation}]</text>`
      : ''
    const collapse = node.children.length > 0 && !isRoot
      ? `<g><circle cx="${node.x + box.w / 2}" cy="${node.y}" r="8" fill="${themePalette.card}" stroke="${themePalette.edge}" stroke-width="1" /><text x="${node.x + box.w / 2}" y="${node.y + 3.5}" text-anchor="middle" font-size="11" font-family="${fontFamily}" fill="${themePalette.ink1}">${node.collapsed ? '+' : '−'}</text></g>`
      : ''
    const textColor = isRoot ? themePalette.rootText : themePalette.ink
    return `<g><rect x="${node.x - box.w / 2}" y="${node.y - box.h / 2}" width="${box.w}" height="${box.h}" rx="${box.r}" fill="${fill}" stroke="${stroke}" stroke-opacity="${strokeOpacity}" stroke-width="${strokeWidth}" />${tint}${numberSvg}${citeSvg}<text text-anchor="middle" font-size="${fontSize}" font-family="${fontFamily}" font-weight="${isRoot ? 700 : isBranch ? 600 : 500}" fill="${textColor}">${text}</text>${collapse}</g>`
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${viewW}" height="${viewH}" viewBox="${viewX} ${viewY} ${viewW} ${viewH}"><rect x="${viewX}" y="${viewY}" width="${viewW}" height="${viewH}" fill="${themePalette.bg}"/><pattern id="mm-grid" x="${viewX}" y="${viewY}" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="${themePalette.grid}"/></pattern><rect x="${viewX}" y="${viewY}" width="${viewW}" height="${viewH}" fill="url(#mm-grid)"/>${edgeSvg}${crossSvg}${nodeSvg}</svg>`
}