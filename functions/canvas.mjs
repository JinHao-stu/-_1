export const CANVAS_VERSION = 1

const KINDS = new Set(['note', 'card', 'text'])
const TONES = new Set(['neutral', 'accent', 'warm', 'cool'])

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))

function cleanId(value, prefix, index) {
  const id = String(value || '').trim().slice(0, 64)
  return id || `${prefix}_${index}_${Date.now().toString(36)}`
}

function normalizeNode(raw, index) {
  if (!raw || typeof raw !== 'object') return null
  const kind = KINDS.has(raw.kind) ? raw.kind : 'note'
  const title = String(raw.title || '').trim().slice(0, 160)
  if (!title) return null
  return {
    id: cleanId(raw.id, 'node', index),
    kind,
    title,
    body: String(raw.body || '').slice(0, 1200),
    path: String(raw.path || '').slice(0, 400),
    cardId: String(raw.cardId || '').slice(0, 120),
    x: Math.round(clamp(Number(raw.x) || 0, -8000, 8000)),
    y: Math.round(clamp(Number(raw.y) || 0, -8000, 8000)),
    w: clamp(Number(raw.w) || 224, 168, 380),
    tone: TONES.has(raw.tone) ? raw.tone : 'neutral',
    createdAt: String(raw.createdAt || new Date().toISOString()),
  }
}

function normalizeEdge(raw, ids, index) {
  if (!raw || typeof raw !== 'object') return null
  const from = String(raw.from || '')
  const to = String(raw.to || '')
  if (!ids.has(from) || !ids.has(to) || from === to) return null
  return { id: cleanId(raw.id, 'edge', index), from, to }
}

export function seedCanvas() {
  return { version: CANVAS_VERSION, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 } }
}

export function normalizeCanvas(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const nodes = []
  const seen = new Set()
  for (const [index, item] of (Array.isArray(raw.nodes) ? raw.nodes : []).entries()) {
    const node = normalizeNode(item, index)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    nodes.push(node)
  }
  const ids = new Set(nodes.map((n) => n.id))
  const edges = []
  const edgeKeys = new Set()
  for (const [index, item] of (Array.isArray(raw.edges) ? raw.edges : []).entries()) {
    const edge = normalizeEdge(item, ids, index)
    if (!edge) continue
    const key = `${edge.from}->${edge.to}`
    if (edgeKeys.has(key)) continue
    edgeKeys.add(key)
    edges.push(edge)
  }
  const view = raw.view && typeof raw.view === 'object' ? raw.view : {}
  return {
    version: CANVAS_VERSION,
    nodes: nodes.slice(0, 600),
    edges: edges.slice(0, 1200),
    view: {
      x: clamp(Number(view.x) || 0, -20000, 20000),
      y: clamp(Number(view.y) || 0, -20000, 20000),
      zoom: clamp(Number(view.zoom) || 1, 0.25, 2.5),
    },
  }
}

export function publicCanvas(doc) {
  return normalizeCanvas(doc)
}

export function autoArrange(doc) {
  const next = normalizeCanvas(doc)
  const columns = new Map()
  for (const node of next.nodes) {
    const key = node.kind === 'card' ? '闪卡' : (node.path.includes('/') ? node.path.split('/')[0] : '未分组')
    if (!columns.has(key)) columns.set(key, [])
    columns.get(key).push(node)
  }
  let col = 0
  for (const [, group] of columns) {
    group
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'))
      .forEach((node, row) => {
        node.x = col * 300
        node.y = row * 190
      })
    col += 1
  }
  return next
}