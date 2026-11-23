// 从真实笔记的 [[双链]] 构建图谱，并用确定性的力导向布局求解坐标。
// 不依赖 d3；对个人笔记库规模（< 500 节点）足够。

function norm(s) {
  return String(s || '').trim().toLowerCase().replace(/\\/g, '/')
}

function hashSeed(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 4294967295
}

export function buildGraph(notes, { localPath = null, depth = 1 } = {}) {
  const byPath = new Map()
  const byName = new Map()
  const byTitle = new Map()
  for (const n of notes) {
    byPath.set(norm(n.path), n)
    byPath.set(norm(n.path.replace(/\.md$/i, '')), n)
    const name = norm(n.path.split('/').pop().replace(/\.md$/i, ''))
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name).push(n)
    const title = norm(n.title)
    if (!byTitle.has(title)) byTitle.set(title, [])
    byTitle.get(title).push(n)
  }

  function resolve(target) {
    const key = norm(target).replace(/\.md$/i, '')
    if (!key) return null
    if (byPath.has(key)) return byPath.get(key)
    if (byName.has(key) && byName.get(key).length === 1) return byName.get(key)[0]
    if (byTitle.has(key) && byTitle.get(key).length === 1) return byTitle.get(key)[0]
    const base = norm(key.split('/').pop())
    if (byName.has(base) && byName.get(base).length === 1) return byName.get(base)[0]
    return null
  }

  const linkSet = new Set()
  const links = []
  let unresolved = 0
  for (const n of notes) {
    for (const l of n.links || []) {
      const target = resolve(l.target)
      if (!target || target.path === n.path) {
        if (!target) unresolved += 1
        continue
      }
      const key = `${n.path}\u0000${target.path}`
      if (linkSet.has(key)) continue
      linkSet.add(key)
      links.push({ source: n.path, target: target.path })
    }
  }

  let allowed = null
  if (localPath) {
    const adj = new Map()
    for (const l of links) {
      if (!adj.has(l.source)) adj.set(l.source, [])
      if (!adj.has(l.target)) adj.set(l.target, [])
      adj.get(l.source).push(l.target)
      adj.get(l.target).push(l.source)
    }
    allowed = new Set([localPath])
    let frontier = [localPath]
    for (let d = 0; d < depth; d += 1) {
      const next = []
      for (const p of frontier) {
        for (const q of adj.get(p) || []) {
          if (!allowed.has(q)) { allowed.add(q); next.push(q) }
        }
      }
      frontier = next
    }
  }

  const picked = allowed ? notes.filter((n) => allowed.has(n.path)) : notes
  const degree = new Map(picked.map((n) => [n.path, 0]))
  for (const l of links) {
    if (degree.has(l.source) && degree.has(l.target)) {
      degree.set(l.source, degree.get(l.source) + 1)
      degree.set(l.target, degree.get(l.target) + 1)
    }
  }
  const nodes = picked.map((n) => ({
    id: n.path,
    path: n.path,
    title: n.title,
    folder: n.folder || '',
    tags: n.tags || [],
    degree: degree.get(n.path) || 0,
    mtime: n.mtime,
  }))
  const nodeIds = new Set(nodes.map((n) => n.id))
  const visibleLinks = links.filter((l) => nodeIds.has(l.source) && nodeIds.has(l.target))
  return { nodes, links: visibleLinks, unresolved }
}

export function computeLayout(nodes, links, { width = 1000, height = 700, iterations = 240 } = {}) {
  const n = nodes.length
  const pos = new Map()
  if (!n) return pos
  const cx = width / 2
  const cy = height / 2
  if (n === 1) {
    pos.set(nodes[0].id, { x: cx, y: cy })
    return pos
  }
  const k = Math.sqrt((width * height) / n) * 0.72
  const radius = Math.min(width, height) * 0.34
  nodes.forEach((node, i) => {
    const angle = (i / n) * Math.PI * 2 + hashSeed(node.id) * 0.8
    const r = radius * (0.55 + hashSeed(node.id + 'r') * 0.7)
    pos.set(node.id, {
      x: cx + Math.cos(angle) * r + (hashSeed(node.id + 'x') - 0.5) * 24,
      y: cy + Math.sin(angle) * r + (hashSeed(node.id + 'y') - 0.5) * 24,
    })
  })

  const disp = new Map(nodes.map((nd) => [nd.id, { x: 0, y: 0 }]))
  const index = new Map(nodes.map((nd, i) => [nd.id, i]))
  const linkPairs = links
    .map((l) => [index.get(l.source), index.get(l.target)])
    .filter(([a, b]) => a != null && b != null)

  for (let it = 0; it < iterations; it += 1) {
    const alpha = 1 - it / iterations
    for (const nd of nodes) {
      const d = disp.get(nd.id)
      d.x = 0
      d.y = 0
    }
    // 斥力
    for (let i = 0; i < n; i += 1) {
      const a = nodes[i]
      const pa = pos.get(a.id)
      for (let j = i + 1; j < n; j += 1) {
        const b = nodes[j]
        const pb = pos.get(b.id)
        let dx = pa.x - pb.x
        let dy = pa.y - pb.y
        let dist2 = dx * dx + dy * dy
        if (dist2 < 0.01) {
          dx = (hashSeed(a.id + b.id) - 0.5) * 2
          dy = (hashSeed(b.id + a.id) - 0.5) * 2
          dist2 = dx * dx + dy * dy
        }
        const dist = Math.sqrt(dist2)
        const force = (k * k) / Math.max(1, dist)
        const fx = (dx / dist) * force * 0.09
        const fy = (dy / dist) * force * 0.09
        disp.get(a.id).x += fx
        disp.get(a.id).y += fy
        disp.get(b.id).x -= fx
        disp.get(b.id).y -= fy
      }
    }
    // 弹簧
    for (const [ai, bi] of linkPairs) {
      const a = nodes[ai]
      const b = nodes[bi]
      const pa = pos.get(a.id)
      const pb = pos.get(b.id)
      const dx = pb.x - pa.x
      const dy = pb.y - pa.y
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.01
      const force = (dist - k * 1.15) * 0.045
      const fx = (dx / dist) * force
      const fy = (dy / dist) * force
      disp.get(a.id).x += fx
      disp.get(a.id).y += fy
      disp.get(b.id).x -= fx
      disp.get(b.id).y -= fy
    }
    // 向心 + 更新
    const temp = 1 + 10 * alpha
    for (const nd of nodes) {
      const p = pos.get(nd.id)
      const d = disp.get(nd.id)
      d.x += (cx - p.x) * 0.012
      d.y += (cy - p.y) * 0.012
      const len = Math.sqrt(d.x * d.x + d.y * d.y) || 0.01
      const step = Math.min(len, temp * 6)
      p.x += (d.x / len) * step
      p.y += (d.y / len) * step
      p.x = Math.max(70, Math.min(width - 70, p.x))
      p.y = Math.max(45, Math.min(height - 55, p.y))
    }
  }
  return pos
}

export function adjacencyMap(links) {
  const map = new Map()
  for (const l of links) {
    if (!map.has(l.source)) map.set(l.source, new Set())
    if (!map.has(l.target)) map.set(l.target, new Set())
    map.get(l.source).add(l.target)
    map.get(l.target).add(l.source)
  }
  return map
}

export function folderColor(folder) {
  const palette = ['#b05a6b', '#6f8f7c', '#b7864c', '#8d9b7c', '#5f7f99', '#a8746a', '#7d8f72', '#b48a5e']
  const key = String(folder || '根目录')
  let h = 0
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return palette[h % palette.length]
}