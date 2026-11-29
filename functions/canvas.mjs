export const CANVAS_VERSION = 2
export const CANVAS_ROOM_LIMIT = 40
export const CANVAS_ROOM_NODE_LIMIT = 120

const KINDS = new Set(['note', 'card', 'text', 'portal'])
const TONES = new Set(['neutral', 'accent', 'warm', 'cool'])
const EDGE_TYPES = new Set(['reference', 'supports', 'contradicts', 'prerequisite', 'related', 'evidence', 'custom', 'portal'])
const ROOM_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))
const viewOf = (raw) => {
  const view = raw && typeof raw === 'object' ? raw : {}
  return {
    x: clamp(Number(view.x) || 0, -20000, 20000),
    y: clamp(Number(view.y) || 0, -20000, 20000),
    zoom: clamp(Number(view.zoom) || 1, 0.25, 2.5),
  }
}

function cleanId(value, prefix, index) {
  const id = String(value || '').trim().slice(0, 64)
  return id || `${prefix}_${index}_${Date.now().toString(36)}`
}

function normalizeRoom(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id || '').trim()
  const name = String(raw.name || '').trim().slice(0, 60)
  if (!ROOM_ID_PATTERN.test(id) || !name) return null
  return { id, name, view: viewOf(raw.view), createdAt: String(raw.createdAt || '').slice(0, 40) }
}

function normalizeEmbeddedImage(raw) {
  const value = String(raw || '').trim()
  if (!value) return ''
  // 只允许 SVG <image> 能安全加载的协议；数据 URL 上限约 2.2MB（前端会先压到 1400px）。
  if (/^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);/iu.test(value)) return value.slice(0, 2_200_000)
  if (/^https?:\/\//iu.test(value)) return value.slice(0, 2000)
  return ''
}

function normalizeAttachment(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = String(raw.name || raw.title || '').trim().slice(0, 160)
  if (!name) return null
  return {
    name,
    type: String(raw.type || raw.mime || '').slice(0, 80),
    size: Math.max(0, Math.min(50 * 1024 * 1024, Number(raw.size) || 0)),
    text: String(raw.text || raw.content || '').slice(0, 60000),
  }
}

function normalizeNode(raw, index, roomIds, roomCounts) {
  if (!raw || typeof raw !== 'object') return null
  const title = String(raw.title || '').trim().slice(0, 160)
  if (!title) return null
  const requestedRoom = String(raw.roomId || '')
  let roomId = roomIds.has(requestedRoom) ? requestedRoom : null
  if (roomId && (roomCounts.get(roomId) || 0) >= CANVAS_ROOM_NODE_LIMIT) roomId = null
  if (roomId) roomCounts.set(roomId, (roomCounts.get(roomId) || 0) + 1)
  const kind = KINDS.has(raw.kind) ? raw.kind : 'note'
  const node = {
    id: cleanId(raw.id, 'node', index),
    kind,
    title,
    body: String(raw.body ?? raw.content ?? '').slice(0, 300000),
    // 节点里可以挂一张图（dataURL）。限制长度，避免一张图把整份画布撑爆。
    image: String(raw.image ?? '').slice(0, 400000),
    links: (Array.isArray(raw.links) ? raw.links : []).slice(0, 500).map((link, linkIndex) => ({
      target: String(link?.target || '').slice(0, 400),
      resolvedPath: String(link?.resolvedPath || '').slice(0, 400),
      id: String(link?.id || `link_${index}_${linkIndex}`).slice(0, 120),
    })).filter((link) => link.target || link.resolvedPath),
    path: String(raw.path || '').slice(0, 400),
    cardId: String(raw.cardId || '').slice(0, 120),
    x: Math.round(clamp(Number(raw.x) || 0, -8000, 8000)),
    y: Math.round(clamp(Number(raw.y) || 0, -8000, 8000)),
    w: clamp(Number(raw.w) || 224, 168, 380),
    tone: TONES.has(raw.tone) ? raw.tone : 'neutral',
    // 思维导图复用同一份 canvas 文档：free 表示浮动主题，image/attachment 是节点内嵌内容。
    // 旧文档没有这些字段时保持原有行为。
    free: raw.free === true,
    color: String(raw.color || '').slice(0, 24),
    image: normalizeEmbeddedImage(raw.image),
    attachment: normalizeAttachment(raw.attachment),
    createdAt: String(raw.createdAt || new Date().toISOString()),
    roomId,
    portal: false,
    targetRoomId: kind === 'portal' ? raw.targetRoomId : null,
    portalPairId: kind === 'portal' ? String(raw.portalPairId || '') : null,
  }
  if (kind === 'portal') {
    const target = node.targetRoomId
    const validTarget = target === null || roomIds.has(String(target || ''))
    if (!validTarget || (roomId === null && target === null) || String(target || '') === String(roomId || '')) {
      // A damaged portal remains useful content; only its navigation is disabled.
      node.kind = 'text'
    } else {
      node.portal = true
      node.targetRoomId = target === null ? null : String(target)
      node.portalPairId = String(node.portalPairId || `portal_${node.id}`).slice(0, 64)
    }
  }
  return node
}

function normalizeEdge(raw, ids, nodeById, index) {
  if (!raw || typeof raw !== 'object') return null
  const from = String(raw.from || '')
  const to = String(raw.to || '')
  if (!ids.has(from) || !ids.has(to) || from === to) return null
  const a = nodeById.get(from)
  const b = nodeById.get(to)
  const portal = raw.type === 'portal' && a?.kind === 'portal' && b?.kind === 'portal' && a.portalPairId === b.portalPairId
  const type = portal ? 'portal' : String(raw.type || 'related').slice(0, 40)
  return {
    id: cleanId(raw.id, 'edge', index),
    from,
    to,
    label: String(raw.label || '').trim().slice(0, 120),
    type: EDGE_TYPES.has(type) ? type : 'custom',
    note: String(raw.note || '').slice(0, 2000),
    manual: raw.manual === true,
    auto: raw.auto === true,
    bidirectional: portal || raw.bidirectional === true,
    portal,
  }
}

function canonicalizeBidirectionalEdges(edges, limit = Infinity) {
  const byDirection = new Map(edges.map((edge) => [`${edge.from}->${edge.to}`, edge]))
  const output = []
  const visited = new Set()
  const usedIds = new Set(edges.map((edge) => edge.id))
  // Portal pairs are structural navigation and receive budget before ordinary edges.
  const ordered = [...byDirection.entries()].sort(([, left], [, right]) => Number(right.type === 'portal') - Number(left.type === 'portal'))
  for (const [key, edge] of ordered) {
    if (visited.has(key)) continue
    const reverseKey = `${edge.to}->${edge.from}`
    const opposite = byDirection.get(reverseKey)
    visited.add(key)
    visited.add(reverseKey)
    const bidirectional = edge.type === 'portal' || edge.bidirectional === true || opposite?.bidirectional === true
    const first = { ...edge, bidirectional, ...(edge.type === 'portal' ? { portal: true } : {}) }
    const group = opposite ? [first, { ...opposite, bidirectional }] : [first]
    if (!opposite && bidirectional) {
      const baseId = `${edge.id}_reverse`.slice(0, 58)
      let id = baseId
      let suffix = 2
      while (usedIds.has(id)) id = `${baseId}_${suffix++}`
      usedIds.add(id)
      group.push({ ...first, id, from: edge.to, to: edge.from })
    }
    if (output.length + group.length > limit) continue
    output.push(...group)
  }
  return output
}

export function seedCanvas() {
  return {
    version: CANVAS_VERSION, nodes: [], edges: [], rooms: [], activeRoomId: null,
    overviewView: { x: 0, y: 0, zoom: 1 }, view: { x: 0, y: 0, zoom: 1 },
  }
}

export function normalizeCanvas(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const rooms = []
  const roomIds = new Set()
  for (const item of (Array.isArray(raw.rooms) ? raw.rooms : []).slice(0, CANVAS_ROOM_LIMIT)) {
    const room = normalizeRoom(item)
    if (!room || roomIds.has(room.id)) continue
    roomIds.add(room.id)
    rooms.push(room)
  }
  const nodes = []
  const seen = new Set()
  const roomCounts = new Map()
  for (const [index, item] of (Array.isArray(raw.nodes) ? raw.nodes : []).slice(0, 600).entries()) {
    const node = normalizeNode(item, index, roomIds, roomCounts)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    nodes.push(node)
  }
  const portalPairs = new Map()
  for (const node of nodes) {
    if (node.kind !== 'portal') continue
    if (!portalPairs.has(node.portalPairId)) portalPairs.set(node.portalPairId, [])
    portalPairs.get(node.portalPairId).push(node)
  }
  for (const pair of portalPairs.values()) {
    const valid = pair.length === 2
      && pair[0].roomId !== pair[1].roomId
      && pair[0].targetRoomId === pair[1].roomId
      && pair[1].targetRoomId === pair[0].roomId
    if (valid) continue
    for (const node of pair) {
      node.kind = 'text'
      node.portal = false
      node.targetRoomId = null
      node.portalPairId = null
    }
  }
  const ids = new Set(nodes.map((node) => node.id))
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const edges = []
  const edgeKeys = new Set()
  for (const [index, item] of (Array.isArray(raw.edges) ? raw.edges : []).entries()) {
    const edge = normalizeEdge(item, ids, nodeById, index)
    if (!edge) continue
    const key = `${edge.from}->${edge.to}`
    if (edgeKeys.has(key)) continue
    edgeKeys.add(key)
    edges.push(edge)
  }
  const requestedActiveRoomId = String(raw.activeRoomId || '')
  const activeRoomId = roomIds.has(requestedActiveRoomId) ? requestedActiveRoomId : null
  const overviewView = viewOf(requestedActiveRoomId ? (raw.overviewView || raw.view) : raw.view)
  return {
    version: CANVAS_VERSION,
    nodes,
    edges: canonicalizeBidirectionalEdges(edges, 1200),
    rooms,
    activeRoomId,
    overviewView,
    view: rooms.find((room) => room.id === activeRoomId)?.view || viewOf(raw.view),
  }
}

export function publicCanvas(doc) {
  return normalizeCanvas(doc)
}

export function autoArrange(doc) {
  const next = normalizeCanvas(doc)
  const columns = new Map()
  for (const node of next.nodes) {
    const key = node.roomId || (node.kind === 'card' ? '闪卡' : (node.path.includes('/') ? node.path.split('/')[0] : '未分组'))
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
