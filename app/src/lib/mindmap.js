const MAX_NODES = 240

const cleanText = (value, max = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const escapeXml = (value) => cleanText(value, 1000)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

function normalizeNode(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = cleanText(raw.id, 100)
  if (!id) return null
  return {
    id,
    title: cleanText(raw.title || '未命名节点', 160),
    body: cleanText(raw.body || raw.content || '', 6000),
    kind: cleanText(raw.kind, 30),
    children: [],
    collapsed: false,
    visible: true,
    depth: 0,
  }
}

export function buildMindTree(nodes = [], edges = [], rootId = '') {
  const safeNodes = (Array.isArray(nodes) ? nodes : []).slice(0, MAX_NODES).map(normalizeNode).filter(Boolean)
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

const LAYOUT_MODES = ['balanced', 'tree', 'radial', 'left', 'org', 'timeline', 'fishbone']

export function layoutMindMap(tree, options = {}) {
  const mode = LAYOUT_MODES.includes(options.mode) ? options.mode : 'tree'
  const width = Math.max(320, Number(options.width) || 1200)
  const height = Math.max(240, Number(options.height) || 800)
  const copyNode = (node) => ({ ...node, x: 0, y: 0, children: node.children.map(copyNode) })
  const rootCopy = tree?.root ? copyNode(tree.root) : null
  const nodes = allTreeNodes(rootCopy)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  if (!rootCopy) return { mode, width, height, nodes, edges: [] }

  const links = []
  const collectLinks = (node) => {
    for (const child of node.children) {
      if (child.visible) links.push({ from: node.id, to: child.id, depth: child.depth })
      collectLinks(child)
    }
  }
  collectLinks(rootCopy)

  if (mode === 'balanced') {
    const rootBranches = rootCopy.children.filter((child) => child.visible)
    const countLeaves = (node) => {
      const children = node.children.filter((child) => child.visible)
      return children.length ? children.reduce((sum, child) => sum + countLeaves(child), 0) : 1
    }
    const totalLeaves = Math.max(1, rootBranches.reduce((sum, branch) => sum + countLeaves(branch), 0))
    const gap = Math.max(52, Math.min(94, (height - 140) / totalLeaves))
    rootCopy.x = Math.round(width / 2)
    rootCopy.y = Math.round(height / 2)
    rootCopy.branch = 0
    const half = Math.ceil(rootBranches.length / 2)
    const sides = [
      { dir: 1, branches: rootBranches.slice(0, half) },
      { dir: -1, branches: rootBranches.slice(half) },
    ]
    sides.forEach(({ dir, branches }, sideIndex) => {
      const leaves = []
      const assign = (node) => {
        const children = node.children.filter((child) => child.visible)
        if (!children.length) { leaves.push(node); return leaves.length - 1 }
        const slots = children.map(assign)
        node._slot = slots.reduce((sum, value) => sum + value, 0) / slots.length
        return node._slot
      }
      branches.forEach((branch) => assign(branch))
      const count = Math.max(1, leaves.length)
      leaves.forEach((leaf, index) => { leaf._slot = index })
      const setPosition = (node) => {
        node.y = Math.round(height / 2 + ((node._slot ?? 0) - (count - 1) / 2) * gap)
        node.x = Math.round(width / 2 + dir * (170 + Math.max(0, node.depth - 1) * 160))
        node.children.filter((child) => child.visible).forEach(setPosition)
      }
      branches.forEach((branch) => setPosition(branch))
    })
    const paint = (node, branch) => {
      node.branch = branch
      node.children.forEach((child) => paint(child, branch))
    }
    rootBranches.forEach((branch, index) => paint(branch, index + 1))
    rootCopy.branch = 0
  } else if (mode !== 'radial') {
    const leaves = []
    const assignLeaf = (node) => {
      const children = node.children.filter((child) => child.visible)
      if (!children.length) {
        leaves.push(node.id)
        return leaves.length - 1
      }
      const positions = children.map(assignLeaf)
      node.x = Math.round(positions.reduce((sum, value) => sum + value, 0) / positions.length)
      return node.x
    }
    assignLeaf(rootCopy)
    const maxDepth = Math.max(0, ...nodes.map((node) => node.depth))
    if (mode === 'timeline') {
      const vertical = Math.max(58, Math.min(100, (height - 100) / Math.max(1, leaves.length)))
      const horizontal = Math.max(170, Math.min(250, (width - 160) / Math.max(1, maxDepth + 1)))
      for (const node of nodes) {
        node.y = Math.round(60 + node.x * vertical)
        node.x = Math.round(80 + node.depth * horizontal)
      }
    } else if (mode === 'fishbone') {
      const horizontal = Math.max(150, Math.min(240, (width - 120) / Math.max(1, maxDepth + 1)))
      const byDepth = new Map()
      for (const node of nodes) {
        if (!byDepth.has(node.depth)) byDepth.set(node.depth, 0)
        const index = byDepth.get(node.depth)
        byDepth.set(node.depth, index + 1)
        const offset = node.depth === 0 ? 0 : (index % 2 === 0 ? -1 : 1) * Math.min(height / 2 - 60, 40 + node.depth * 34 + Math.floor(index / 2) * 26)
        node.x = Math.round(90 + node.depth * horizontal)
        node.y = Math.round(height / 2 + offset)
      }
      rootCopy.x = 70
      rootCopy.y = Math.round(height / 2)
    } else {
      const horizontal = Math.max(150, Math.min(260, (width - 180) / Math.max(1, leaves.length)))
      const vertical = Math.max(72, Math.min(115, (height - 120) / Math.max(1, maxDepth + 1)))
      for (const node of nodes) {
        node.x = Math.round(90 + node.x * horizontal)
        node.y = Math.round(64 + node.depth * vertical)
      }
      if (mode === 'left') {
        for (const node of nodes) node.x = Math.round(width - node.x)
      } else if (mode === 'org') {
        const offset = Math.round(width / 2 - rootCopy.x)
        for (const node of nodes) node.x = Math.round(node.x + offset)
      }
    }
  } else {
    const childrenOf = (node) => node.children.filter((child) => child.visible)
    const place = (node, start, sweep, radius) => {
      const angle = start + sweep / 2
      node.x = Math.round(width / 2 + Math.cos(angle) * radius)
      node.y = Math.round(height / 2 + Math.sin(angle) * radius)
      const children = childrenOf(node)
      if (!children.length) return
      let cursor = start
      for (const child of children) {
        const childSweep = sweep / children.length
        place(child, cursor, childSweep, radius + 170)
        cursor += childSweep
      }
    }
    rootCopy.x = Math.round(width / 2)
    rootCopy.y = Math.round(height / 2)
    const branches = childrenOf(rootCopy)
    let cursor = -Math.PI / 2
    for (const child of branches) {
      const sweep = (Math.PI * 2) / Math.max(1, branches.length)
      place(child, cursor, sweep, Math.min(230, Math.max(150, Math.min(width, height) / 3)))
      cursor += sweep
    }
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

  const layoutEdges = links.map((link) => {
    const a = byId.get(link.from)
    const b = byId.get(link.to)
    return { from: link.from, to: link.to, depth: link.depth, branch: b.branch || 0, x1: a.x, y1: a.y, x2: b.x, y2: b.y }
  })
  const crossLinks = (tree.crossLinks || []).map((edge) => {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    return a?.visible && b?.visible ? { ...edge, x1: a.x, y1: a.y, x2: b.x, y2: b.y } : null
  }).filter(Boolean)
  return { mode, width, height, nodes, edges: layoutEdges, crossLinks }
}

export function importMindmapFromMarkdown(markdown, options = {}) {
  const maxNodes = Math.max(2, Math.min(MAX_NODES, Number(options.maxNodes) || 120))
  const nodes = []
  const edges = []
  const stack = []
  for (const rawLine of String(markdown || '').split(/\r?\n/u)) {
    const heading = rawLine.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/u)
    if (!heading) continue
    const level = heading[1].length
    const title = cleanText(heading[2], 160)
    if (!title) continue
    const id = `mind_${nodes.length + 1}`
    nodes.push({ id, title, body: '', kind: 'text' })
    while (stack.length && stack.at(-1).level >= level) stack.pop()
    const parent = stack.at(-1)
    if (parent) edges.push({ id: `mind_edge_${edges.length + 1}`, from: parent.id, to: id, type: 'prerequisite', bidirectional: false })
    stack.push({ id, level })
    if (nodes.length >= maxNodes) break
  }
  return { nodes, edges }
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
  const maxNodes = Math.max(2, Math.min(MAX_NODES, Number(options.maxNodes) || 120))
  const lines = String(source || '').split(/\r?\n/u)
  const nodes = []
  const edges = []
  const byId = new Map()
  const ensure = (key, label) => {
    if (byId.has(key)) {
      const node = byId.get(key)
      if (label && (!node.title || node.title === key)) node.title = label
      return node
    }
    const node = { id: `mm_${nodes.length + 1}`, title: label || key, body: '', kind: 'text' }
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
      while (stack.length && stack.at(-1).indent >= indent) stack.pop()
      if (stack.length) edges.push({ id: `mm_edge_${edges.length + 1}`, from: stack.at(-1).node.id, to: node.id, type: 'prerequisite', bidirectional: false })
      stack.push({ indent, node })
      if (nodes.length >= maxNodes) break
    }
    return { nodes, edges }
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
    if (from.id === to.id) continue
    edges.push({
      id: `mm_edge_${edges.length + 1}`,
      from: from.id,
      to: to.id,
      label: cleanText(match[2] || '', 60),
      type: 'related',
      bidirectional: false,
    })
    if (nodes.length >= maxNodes) break
  }
  return { nodes, edges }
}

function mermaidTree(node, depth, out) {
  if (!node) return out
  out.push(`${'  '.repeat(depth)}${node.title}`)
  for (const child of node.children) mermaidTree(child, depth + 1, out)
  return out
}

export function mindmapToMermaid(tree) {
  if (!tree?.root) return 'mindmap\n'
  return `${['mindmap', ...mermaidTree(tree.root, 1, [])].join('\n')}\n`
}

function markdownTree(node, out = []) {
  if (!node) return out
  out.push(`${'#'.repeat(Math.min(6, node.depth + 1))} ${node.title}`, '')
  if (node.body) out.push(node.body, '')
  for (const child of node.children) markdownTree(child, out)
  return out
}

export function mindmapToMarkdown(tree) {
  if (!tree?.root) return ''
  return `${markdownTree(tree.root).join('\n').trimEnd()}\n`
}

function opmlTree(node) {
  const children = node.children.map(opmlTree).filter(Boolean)
  const attributes = `text="${escapeXml(node.title)}"` + (node.body ? ` _note="${escapeXml(node.body)}"` : '')
  return children.length
    ? `<outline ${attributes}>${children.join('')}</outline>`
    : `<outline ${attributes} />`
}

export function mindmapToOpml(tree) {
  return `<?xml version="1.0" encoding="UTF-8"?><opml version="2.0"><head><title>COISLE Mind Map</title></head><body>${tree?.root ? opmlTree(tree.root) : ''}</body></opml>`
}

export function mindmapToSvg(layout) {
  const { width, height, nodes = [], edges = [] } = layout || {}
  const paths = edges.map((edge) => `<path d="M ${edge.x1} ${edge.y1} C ${(edge.x1 + edge.x2) / 2} ${edge.y1}, ${(edge.x1 + edge.x2) / 2} ${edge.y2}, ${edge.x2} ${edge.y2}" fill="none" stroke="#bc5a7e" stroke-opacity=".45" stroke-width="1.5" />`).join('')
  const shapes = nodes.map((node) => {
    const box = node.depth === 0 ? { w: 196, h: 70, r: 22 } : node.depth === 1 ? { w: 166, h: 54, r: 17 } : { w: 148, h: 48, r: 15 }
    const limit = node.depth === 0 ? 13 : 10
    const label = node.title.length > limit ? `${node.title.slice(0, limit)}…` : node.title.slice(0, limit)
    return `<g><rect x="${node.x - box.w / 2}" y="${node.y - box.h / 2}" width="${box.w}" height="${box.h}" rx="${box.r}" fill="#fbf9f5" stroke="#bc5a7e" stroke-opacity="${node.depth === 0 ? 1 : 0.6}" stroke-width="${node.depth === 0 ? 1.6 : 1.2}" /><text x="${node.x}" y="${node.y + 4}" text-anchor="middle" font-size="${node.depth === 0 ? 14 : 12}" font-weight="${node.depth === 0 ? 700 : 600}" fill="#241f2b">${escapeXml(label)}</text></g>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fbf8f3"/><pattern id="mm-grid" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#e8e1d6"/></pattern><rect width="100%" height="100%" fill="url(#mm-grid)"/>${paths}${shapes}</svg>`
}
