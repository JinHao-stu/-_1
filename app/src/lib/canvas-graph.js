const linkPattern = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g

export const CANVAS_VERSION = 2
export const CANVAS_ROOM_LIMIT = 40
export const CANVAS_ROOM_NODE_LIMIT = 120
const ROOM_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const titleKey = (value) => String(value || '').trim().toLowerCase().replace(/\.md$/i, '').replace(/\s+/g, ' ')

const edgeKey = (edge) => `${edge.from}->${edge.to}`
const reverseKey = (edge) => `${edge.to}->${edge.from}`

const uniqueEdgeId = (base, edges) => {
  const occupied = new Set(edges.map((edge) => edge?.id))
  const root = String(base || 'edge').slice(0, 58) || 'edge'
  let id = root
  let suffix = 2
  while (occupied.has(id)) id = `${root}_${suffix++}`
  return id
}

const oppositeEdgeIndex = (edges, selectedIndex) => edges.findIndex((edge, index) => (
  index !== selectedIndex && edge?.from === edges[selectedIndex].to && edge?.to === edges[selectedIndex].from
))

export function updateCanvasEdge(existing = [], edgeId, patch = {}) {
  const edges = Array.isArray(existing) ? existing : []
  const selectedIndex = edges.findIndex((edge) => edge?.id === edgeId)
  if (selectedIndex < 0) return edges

  const selected = edges[selectedIndex]
  const changes = { ...patch }
  // Annotations and direction edits are user-owned; automatic sync must not replace them.
  if (changes.manual === true) changes.auto = false
  const updated = { ...selected, ...changes, id: selected.id, from: selected.from, to: selected.to }
  const oppositeIndex = oppositeEdgeIndex(edges, selectedIndex)

  if (!updated.bidirectional) {
    return edges.flatMap((edge, index) => {
      if (index === selectedIndex) return [updated]
      if (index === oppositeIndex) return []
      return [edge]
    })
  }

  const opposite = oppositeIndex >= 0
    ? { ...edges[oppositeIndex], ...changes, id: edges[oppositeIndex].id, from: selected.to, to: selected.from, bidirectional: true }
    : { ...updated, id: uniqueEdgeId(`${selected.id}_reverse`, edges), from: selected.to, to: selected.from }
  const output = edges.map((edge, index) => (
    index === selectedIndex ? updated : index === oppositeIndex ? opposite : edge
  ))
  if (oppositeIndex < 0) output.splice(selectedIndex + 1, 0, opposite)
  return output
}

export function removeCanvasEdge(existing = [], edgeId) {
  const edges = Array.isArray(existing) ? existing : []
  const selectedIndex = edges.findIndex((edge) => edge?.id === edgeId)
  if (selectedIndex < 0) return edges
  const selected = edges[selectedIndex]
  const oppositeIndex = selected.bidirectional ? oppositeEdgeIndex(edges, selectedIndex) : -1
  return edges.filter((edge, index) => index !== selectedIndex && index !== oppositeIndex)
}

export function canonicalizeBidirectionalEdges(existing = [], limit = Infinity) {
  const source = Array.isArray(existing) ? existing : []
  const byDirection = new Map()
  for (const edge of source) {
    const key = edgeKey(edge)
    if (!byDirection.has(key)) byDirection.set(key, edge)
  }
  const output = []
  const visited = new Set()
  // Navigation is structural metadata: reserve budget for portal pairs before
  // ordinary relations, while retaining source order within each class.
  const ordered = [...byDirection.entries()].sort(([leftKey, left], [rightKey, right]) => (
    Number(right.type === 'portal') - Number(left.type === 'portal') || 0
  ))
  for (const [key, edge] of ordered) {
    if (visited.has(key)) continue
    const reverse = reverseKey(edge)
    const opposite = byDirection.get(reverse)
    visited.add(key)
    visited.add(reverse)
    const bidirectional = edge.type === 'portal' || edge.bidirectional === true || opposite?.bidirectional === true
    const first = { ...edge, bidirectional, ...(edge.type === 'portal' ? { portal: true } : {}) }
    const group = opposite
      ? [first, { ...opposite, bidirectional }]
      : bidirectional
        ? [first, { ...first, id: uniqueEdgeId(`${edge.id}_reverse`, [...source, ...output]), from: edge.to, to: edge.from }]
        : [first]
    if (output.length + group.length > limit) continue
    output.push(...group)
  }
  return output
}

export function syncBidirectionalEdges(existing = [], nodes = []) {
  const source = Array.isArray(existing) ? existing : []
  const byIdentity = new Map()
  for (const node of nodes) {
    if (node.kind === 'portal') continue
    byIdentity.set(titleKey(node.id), node)
    byIdentity.set(titleKey(node.title), node)
    byIdentity.set(titleKey(node.path), node)
    const base = String(node.path || node.title || '').split('/').pop()
    if (!byIdentity.has(titleKey(base))) byIdentity.set(titleKey(base), node)
  }
  const output = []
  const seen = new Set()
  const usedIds = new Set()
  const add = (edge) => {
    const key = edgeKey(edge)
    if (edge.from === edge.to || seen.has(key)) return
    seen.add(key)
    const normalized = usedIds.has(edge.id)
      ? { ...edge, id: uniqueEdgeId(edge.id, [...source, ...output]) }
      : edge
    usedIds.add(normalized.id)
    output.push(normalized)
  }

  const preserved = source
    .filter((edge) => edge?.auto !== true && edge?.from && edge?.to && edge.from !== edge.to)
    .map((edge) => ({ ...edge, manual: edge.manual !== false }))
  const byDirection = new Map()
  for (const edge of preserved) {
    if (!byDirection.has(edgeKey(edge))) byDirection.set(edgeKey(edge), edge)
  }

  for (const edge of preserved) {
    if (seen.has(edgeKey(edge))) continue
    const opposite = byDirection.get(reverseKey(edge))
    const bidirectional = edge.bidirectional === true || opposite?.bidirectional === true
    const normalized = { ...edge, bidirectional }
    add(normalized)
    if (!bidirectional) continue
    if (opposite) {
      // Keep each direction's own annotations and identity instead of cloning over it.
      add({ ...opposite, bidirectional: true })
    } else {
      add({
        ...normalized,
        id: uniqueEdgeId(`${edge.id}_reverse`, [...source, ...output]),
        from: edge.to,
        to: edge.from,
      })
    }
  }

  for (const node of nodes) {
    if (node.kind !== 'note') continue
    const body = String(node.body || '')
    const authoritative = Array.isArray(node.links) ? node.links : []
    const targets = authoritative.length
      ? authoritative.map((link) => link?.resolvedPath || link?.target || link?.path).filter(Boolean)
      : [...body.matchAll(linkPattern)].map((match) => match[1].trim())
    for (const target of targets) {
      const resolved = byIdentity.get(titleKey(target))
      if (!resolved || resolved.id === node.id) continue
      const edge = { id: `auto_${node.id}_${resolved.id}`, from: node.id, to: resolved.id, label: '引用', type: 'reference', auto: true, bidirectional: true }
      // A preserved edge in either direction is a manual override for this relation.
      if (seen.has(edgeKey(edge)) || seen.has(reverseKey(edge))) continue
      add(edge)
      add({ ...edge, id: uniqueEdgeId(`${edge.id}_reverse`, [...source, ...output]), from: edge.to, to: edge.from })
    }
  }
  return output
}

// Intelligence is deliberately lexical: no model, network call, or inferred semantic
// verification. Only explicit links and non-generic terms in real node bodies qualify.
const CANVAS_STOPWORDS = new Set([
  'about', 'after', 'again', 'also', 'among', 'an', 'and', 'another', 'any', 'are', 'because', 'been',
  'before', 'being', 'between', 'both', 'but', 'can', 'could', 'did', 'does', 'doing',
  'each', 'few', 'for', 'from', 'further', 'general', 'had', 'has', 'have', 'having',
  'here', 'how', 'into', 'its', 'itself', 'just', 'more', 'most', 'need', 'not', 'now',
  'off', 'once', 'only', 'other', 'our', 'out', 'over', 'own', 'same', 'she', 'should',
  'some', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them', 'then', 'there', 'these',
  'they', 'this', 'those', 'through', 'too', 'under', 'until', 'use', 'using', 'very',
  'was', 'way', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why',
  'will', 'with', 'would', 'you', 'your',
  'analysis', 'analyze', 'canvas', 'content', 'data', 'detail', 'example', 'information',
  'learning', 'method', 'model', 'node', 'note', 'notes', 'problem', 'research', 'result',
  'results', 'study', 'summary', 'text', 'thing', 'things', 'topic', 'work',
])
const CANVAS_STOP_FRAGMENTS = [
  '一个', '一些', '一种', '一般', '不同', '不能', '不会', '两个', '这个', '那个', '这些',
  '那些', '我们', '你们', '他们', '可以', '需要', '使用', '方法', '内容', '关于', '对于',
  '由于', '以及', '并且', '但是', '因为', '所以', '如果', '已经', '没有', '不是', '通过',
  '进行', '具有', '有关', '关系', '相关', '研究', '学习', '知识', '笔记', '问题', '结果',
  '分析', '理解', '说明', '讨论', '相同', '正文', '文本', '节点', '画布', '这句',
  '这段', '只是', '还有', '东西',
]
const hanSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-Hans', { granularity: 'word' })
  : null

const meaningfulTerm = (value) => {
  const term = String(value || '').trim().toLowerCase().replace(/[._-]+$/g, '')
  if (!term || term.length < 2) return ''
  if (/\p{Script=Han}/u.test(term)) {
    if (term.length < 2 || CANVAS_STOP_FRAGMENTS.some((word) => term.includes(word))) return ''
    return term
  }
  if (term.length < 3 || !/\p{Script=Latin}/u.test(term) || !/\p{L}/u.test(term)) return ''
  return CANVAS_STOPWORDS.has(term) ? '' : term
}

const extractCanvasTerms = (body) => {
  const text = String(body || '').slice(0, 100000)
  const terms = new Map()
  const add = (value, index) => {
    const term = meaningfulTerm(value)
    if (term && !terms.has(term)) terms.set(term, index)
  }
  for (const match of text.matchAll(/[\p{Script=Latin}][\p{Script=Latin}\p{N}_+#.-]*/gu)) {
    add(match[0], match.index)
  }
  for (const match of text.matchAll(/\p{Script=Han}+/gu)) {
    const run = match[0]
    if (!hanSegmenter) {
      // Conservative fallback for runtimes without word segmentation: never use lone
      // characters, and let pair-level maximal matching remove overlapping fragments.
      for (let size = 2; size <= Math.min(6, run.length); size += 1) {
        for (let offset = 0; offset + size <= run.length; offset += 1) {
          add(run.slice(offset, offset + size), match.index + offset)
        }
      }
      continue
    }
    const words = [...hanSegmenter.segment(run)]
      .filter((part) => part.isWordLike && /\p{Script=Han}/u.test(part.segment))
      .map((part) => ({ term: part.segment, index: match.index + part.index }))
    words.forEach((word) => add(word.term, word.index))
    for (let start = 0; start < words.length; start += 1) {
      let phrase = ''
      for (let end = start; end < Math.min(words.length, start + 4); end += 1) {
        const word = words[end]
        if (!meaningfulTerm(word.term) && !(word.term === '化' && phrase)) break
        phrase += word.term
        if (end > start && words.slice(start, end + 1).some((part) => part.term.length >= 2)) {
          add(phrase, words[start].index)
        }
      }
    }
  }
  return terms
}

const canvasEvidence = (node, term, index, length, field) => {
  const body = String(node.body || '')
  const size = Math.min(body.length, Math.max(180, Number(length) + 40))
  const start = Math.max(0, Math.min(body.length - size, index - Math.floor((size - Number(length)) / 2)))
  const end = start + size
  return {
    nodeId: node.id,
    nodeTitle: String(node.title || ''),
    source: String(node.path || `画布节点：${node.id}`),
    field,
    term: String(term),
    start,
    end,
    snippet: body.slice(start, end),
  }
}

const pairKey = (from, to) => [from, to].sort().join('\u0000')

const sharedCanvasTerms = (a, b) => {
  const common = [...a.keys()].filter((term) => b.has(term))
    .sort((left, right) => right.length - left.length || left.localeCompare(right))
  const selected = []
  for (const term of common) {
    if (selected.some((value) => value.includes(term))) continue
    selected.push(term)
    if (selected.length >= 4) break
  }
  return selected
}

export function proposeCanvasConnections(nodes = [], edges = [], { maxResults = 12 } = {}) {
  const sourceNodes = (Array.isArray(nodes) ? nodes : [])
    .filter((node) => node && typeof node === 'object' && node.id != null && node.kind !== 'portal')
    .map((node) => ({ ...node, id: String(node.id), title: String(node.title || ''), body: String(node.body ?? node.content ?? '') }))
  const seenIds = new Set()
  const uniqueNodes = sourceNodes.filter((node) => {
    if (!node.id || seenIds.has(node.id)) return false
    seenIds.add(node.id)
    return true
  })
  const requested = Number(maxResults)
  const limit = Number.isFinite(requested) ? Math.min(24, Math.max(0, Math.floor(requested))) : 12
  if (uniqueNodes.length < 2 || limit === 0) return []

  const occupied = new Set()
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (edge?.from != null && edge?.to != null) occupied.add(pairKey(String(edge.from), String(edge.to)))
  }
  const identities = new Map()
  const addIdentity = (node, value) => {
    const key = titleKey(value)
    if (!key) return
    if (!identities.has(key)) identities.set(key, [])
    identities.get(key).push(node)
  }
  for (const node of uniqueNodes) {
    addIdentity(node, node.id)
    addIdentity(node, node.title)
    addIdentity(node, node.path)
    addIdentity(node, String(node.path || node.title || '').split('/').pop())
  }
  const terms = new Map(uniqueNodes.map((node) => [node.id, extractCanvasTerms(node.body)]))
  const wikilinks = new Map()
  for (const node of uniqueNodes) {
    const links = []
    for (const match of node.body.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
      const target = match[1].trim()
      const resolved = identities.get(titleKey(target)) || []
      if (resolved.length === 1 && resolved[0].id !== node.id) {
        links.push({ target, node: resolved[0], index: match.index, length: match[0].length })
      }
    }
    wikilinks.set(node.id, links)
  }

  const proposals = []
  for (let left = 0; left < uniqueNodes.length; left += 1) {
    for (let right = left + 1; right < uniqueNodes.length; right += 1) {
      const a = uniqueNodes[left]
      const b = uniqueNodes[right]
      if (occupied.has(pairKey(a.id, b.id))) continue
      const sharedTerms = sharedCanvasTerms(terms.get(a.id), terms.get(b.id))
      const forwardLink = wikilinks.get(a.id).find((link) => link.node.id === b.id)
      const reverseLink = wikilinks.get(b.id).find((link) => link.node.id === a.id)
      const explicitLink = forwardLink || reverseLink
      if (!explicitLink && sharedTerms.length === 0) continue
      const from = explicitLink ? (forwardLink ? a : b) : a
      const to = explicitLink ? (forwardLink ? b : a) : b
      const kind = explicitLink ? 'wikilink' : 'shared-term'
      const displayedTerms = sharedTerms.slice(0, 4).join('、')
      const reason = explicitLink
        ? `“${from.title}”正文中的 [[${explicitLink.target}]] 明确指向“${to.title}”。${sharedTerms.length ? ` 两端还共享实义词：${displayedTerms}。` : ''}`
        : `两端正文共享 ${sharedTerms.length} 个非通用词：${displayedTerms}。`
      const provenance = explicitLink
        ? [canvasEvidence(from, explicitLink.target, explicitLink.index, explicitLink.length, 'wikilink')]
        : [
          canvasEvidence(a, sharedTerms[0], terms.get(a.id).get(sharedTerms[0]), sharedTerms[0].length, 'term'),
          canvasEvidence(b, sharedTerms[0], terms.get(b.id).get(sharedTerms[0]), sharedTerms[0].length, 'term'),
        ]
      const score = explicitLink
        ? Math.min(99, 98 + Math.min(1, sharedTerms.length))
        : Math.min(92, 60 + sharedTerms.length * 10 + Math.min(8, Math.max(...sharedTerms.map((term) => term.length))))
      proposals.push({
        id: `suggestion_${from.id}_${to.id}`,
        from: from.id,
        to: to.id,
        kind,
        confidence: score / 100,
        score,
        reason,
        sharedTerms,
        provenance,
      })
    }
  }
  proposals.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return proposals.slice(0, limit)
}

const validCanvasProvenance = (proposal, nodeById) => {
  if (!Array.isArray(proposal.provenance) || proposal.provenance.length === 0 || proposal.provenance.length > 8) return null
  const evidence = []
  const endpointTerms = new Map([proposal.from, proposal.to].map((id) => [id, extractCanvasTerms(nodeById.get(id).body)]))
  const declaredTerms = Array.isArray(proposal.sharedTerms)
    ? proposal.sharedTerms.map((term) => meaningfulTerm(term)).filter(Boolean)
    : []
  if (declaredTerms.some((term) => !endpointTerms.get(proposal.from).has(term) || !endpointTerms.get(proposal.to).has(term))) return null
  if (proposal.kind === 'shared-term' && declaredTerms.length === 0) return null
  const targetNode = nodeById.get(proposal.to)
  const targetIdentities = new Set([targetNode.id, targetNode.title, targetNode.path, String(targetNode.path || targetNode.title || '').split('/').pop()].map(titleKey))
  for (const item of proposal.provenance) {
    const node = nodeById.get(String(item?.nodeId || ''))
    if (!node || (node.id !== proposal.from && node.id !== proposal.to)) return null
    const body = String(node.body || '')
    const start = Number(item.start)
    const end = Number(item.end)
    const snippet = String(item.snippet || '')
    const term = String(item.term || '').trim()
    const field = item.field
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > body.length) return null
    if (!snippet || snippet.length > 600 || body.slice(start, end) !== snippet || !term || term.length > 500) return null
    if (!snippet.toLowerCase().includes(term.toLowerCase())) return null
    if (field === 'term') {
      if (!endpointTerms.get(node.id).has(term.toLowerCase())) return null
      if (proposal.kind === 'shared-term' && !declaredTerms.includes(term.toLowerCase())) return null
    } else if (field === 'wikilink') {
      const links = [...snippet.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)]
      if (node.id !== proposal.from || !links.some((match) => match[1].trim() === term && targetIdentities.has(titleKey(match[1])))) return null
    } else return null
    evidence.push({
      nodeId: node.id,
      nodeTitle: String(node.title || ''),
      source: String(node.path || `画布节点：${node.id}`),
      field,
      term,
      start,
      end,
      snippet,
    })
  }
  if (proposal.kind === 'shared-term' && (!evidence.some((item) => item.nodeId === proposal.from) || !evidence.some((item) => item.nodeId === proposal.to))) return null
  return evidence
}

const canvasProposalNote = (reason, provenance) => [
  '[智能连线 · 人工确认]',
  `理由：${reason}`,
  '证据（原文摘录）：',
  ...provenance.map((item) => `- 《${item.nodeTitle}》${item.source ? `（${item.source}）` : ''} · ${item.field === 'wikilink' ? '正文双链' : '正文实义词'}「${item.term}」：${item.snippet}`),
].join('\n').slice(0, 2000)

export function approveCanvasProposals(nodes = [], existingEdges = [], proposals = [], { createId } = {}) {
  const sourceEdges = Array.isArray(existingEdges) ? existingEdges : []
  const sourceNodes = Array.isArray(nodes) ? nodes : []
  const nodeById = new Map(sourceNodes.filter((node) => node?.id != null && node.kind !== 'portal').map((node) => [String(node.id), node]))
  const occupied = new Set(sourceEdges.filter((edge) => edge?.from != null && edge?.to != null).map((edge) => pairKey(String(edge.from), String(edge.to))))
  let output = sourceEdges
  const approved = []
  const skipped = []
  for (const proposal of Array.isArray(proposals) ? proposals.slice(0, 24) : []) {
    const id = String(proposal?.id || '')
    const from = String(proposal?.from || '')
    const to = String(proposal?.to || '')
    if (!id || !nodeById.has(from) || !nodeById.has(to) || from === to || occupied.has(pairKey(from, to))) {
      if (id) skipped.push(id)
      continue
    }
    const reason = String(proposal.reason || '').trim().slice(0, 500)
    const confidence = Number(proposal.confidence)
    if (!reason || !['wikilink', 'shared-term'].includes(proposal.kind) || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      skipped.push(id)
      continue
    }
    const provenance = validCanvasProvenance({ ...proposal, from, to }, nodeById)
    if (!provenance) {
      skipped.push(id)
      continue
    }
    const sharedTerms = Array.isArray(proposal.sharedTerms)
      ? proposal.sharedTerms.map((term) => meaningfulTerm(term)).filter(Boolean).slice(0, 4)
      : []
    const baseId = typeof createId === 'function' ? createId() : `manual_${id}`
    output = [...output]
    const edge = {
      id: uniqueEdgeId(String(baseId || `manual_${id}`), [...sourceEdges, ...output]),
      from,
      to,
      label: proposal.kind === 'wikilink' ? '显式引用' : '共同主题',
      type: proposal.kind === 'wikilink' ? 'reference' : 'related',
      note: canvasProposalNote(reason, provenance),
      manual: true,
      auto: false,
      bidirectional: true,
      reason,
      provenance,
      confidence,
      score: Number.isFinite(Number(proposal.score)) ? Number(proposal.score) : Math.round(confidence * 100),
      sharedTerms,
      proposalId: id,
    }
    output.push(edge)
    output.push({
      ...edge,
      id: uniqueEdgeId(`${edge.id}_reverse`, [...sourceEdges, ...output]),
      from: to,
      to: from,
      provenance: provenance.map((item) => ({ ...item })),
    })
    occupied.add(pairKey(from, to))
    approved.push(id)
  }
  return { edges: output, approved, skipped }
}

const finite = (value, fallback, min, max) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}

export function normalizeCanvasDocument(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const rooms = []
  const roomIds = new Set()
  for (const item of (Array.isArray(raw.rooms) ? raw.rooms : []).slice(0, CANVAS_ROOM_LIMIT)) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id || '').trim()
    const name = String(item.name || '').trim().slice(0, 60)
    if (!ROOM_ID_PATTERN.test(id) || !name || roomIds.has(id)) continue
    const roomView = item.view && typeof item.view === 'object' ? item.view : {}
    roomIds.add(id)
    rooms.push({
      id,
      name,
      view: {
        x: finite(roomView.x, 0, -20000, 20000),
        y: finite(roomView.y, 0, -20000, 20000),
        zoom: finite(roomView.zoom, 1, 0.25, 2.5),
      },
      createdAt: String(item.createdAt || '').slice(0, 40),
    })
  }

  const ids = new Set()
  const nodes = []
  const roomCounts = new Map()
  for (const [index, item] of (Array.isArray(raw.nodes) ? raw.nodes : []).slice(0, 600).entries()) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id || `node_${index}`).slice(0, 64)
    const title = String(item.title || '').trim().slice(0, 160)
    if (!title || ids.has(id)) continue
    ids.add(id)
    const requestedRoom = String(item.roomId || '')
    let roomId = roomIds.has(requestedRoom) ? requestedRoom : null
    if (roomId && (roomCounts.get(roomId) || 0) >= CANVAS_ROOM_NODE_LIMIT) roomId = null
    if (roomId) roomCounts.set(roomId, (roomCounts.get(roomId) || 0) + 1)
    nodes.push({
      ...item,
      id,
      kind: ['note', 'card', 'text', 'markdown', 'image', 'portal'].includes(item.kind) ? item.kind : 'note',
      title,
      body: String(item.body ?? item.content ?? '').slice(0, 300000),
      x: finite(item.x, 0, -8000, 8000),
      y: finite(item.y, 0, -8000, 8000),
      w: finite(item.w, 224, 168, 380),
      links: Array.isArray(item.links) ? item.links.slice(0, 500) : undefined,
      roomId,
      portal: false,
      targetRoomId: item.kind === 'portal' ? item.targetRoomId : null,
      portalPairId: item.kind === 'portal' ? String(item.portalPairId || '') : null,
    })
  }
  for (const node of nodes) {
    if (node.kind !== 'portal') continue
    const target = node.targetRoomId
    const validTarget = target === null || roomIds.has(String(target || ''))
    if (!validTarget || (node.roomId === null && target === null)) {
      // Preserve the node's text if persisted navigation metadata is damaged.
      node.kind = 'text'
      continue
    }
    node.portal = true
    node.targetRoomId = target === null ? null : String(target)
    node.portalPairId = String(node.portalPairId || `portal_${node.id}`).slice(0, 64)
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

  const edges = []
  const keys = new Set()
  const edgeIds = new Set()
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  for (const [index, item] of (Array.isArray(raw.edges) ? raw.edges : []).entries()) {
    if (!item || typeof item !== 'object') continue
    const from = String(item.from || '')
    const to = String(item.to || '')
    const key = `${from}->${to}`
    if (!ids.has(from) || !ids.has(to) || from === to || keys.has(key)) continue
    keys.add(key)
    const baseId = String(item.id || `edge_${index}`).slice(0, 64) || `edge_${index}`
    let id = baseId
    let suffix = 2
    while (edgeIds.has(id)) id = `${baseId.slice(0, 58)}_${suffix++}`
    edgeIds.add(id)
    const a = nodeById.get(from)
    const b = nodeById.get(to)
    const portal = item.type === 'portal' && a?.kind === 'portal' && b?.kind === 'portal' && a.portalPairId === b.portalPairId
    edges.push({
      ...item,
      id,
      from,
      to,
      label: String(item.label || '').slice(0, 120),
      type: portal ? 'portal' : String(item.type || 'related').slice(0, 40),
      note: String(item.note || '').slice(0, 2000),
      manual: item.manual === true,
      auto: item.auto === true,
      bidirectional: portal || item.bidirectional === true,
      portal,
    })
  }
  const canonicalEdges = canonicalizeBidirectionalEdges(edges, 1200)
  const view = raw.view && typeof raw.view === 'object' ? raw.view : {}
  const requestedActiveRoomId = String(raw.activeRoomId || '')
  const activeRoomId = roomIds.has(requestedActiveRoomId) ? requestedActiveRoomId : null
  const activeView = rooms.find((room) => room.id === activeRoomId)?.view || view
  const overview = requestedActiveRoomId
    ? (raw.overviewView && typeof raw.overviewView === 'object' ? raw.overviewView : view)
    : view
  return {
    version: CANVAS_VERSION,
    nodes,
    edges: canonicalEdges,
    rooms,
    activeRoomId,
    overviewView: {
      x: finite(overview.x, 0, -20000, 20000),
      y: finite(overview.y, 0, -20000, 20000),
      zoom: finite(overview.zoom, 1, 0.25, 2.5),
    },
    view: {
      x: finite(activeView.x, 0, -20000, 20000),
      y: finite(activeView.y, 0, -20000, 20000),
      zoom: finite(activeView.zoom, 1, 0.25, 2.5),
    },
  }
}

const roomResult = (doc, error = null) => ({ doc, error })

// The top-level view is the live viewport; room views are its persisted snapshots.
// Mutations must save the live snapshot before normalization restores room state.
const withCurrentView = (input) => {
  const doc = normalizeCanvasDocument(input)
  if (!doc.activeRoomId || !input?.view || typeof input.view !== 'object') return doc
  return normalizeCanvasDocument({
    ...doc,
    rooms: doc.rooms.map((room) => room.id === doc.activeRoomId ? { ...room, view: { ...input.view } } : room),
    view: input.view,
  })
}

export function createCanvasRoom(input, { name, id, createId = () => `room_${Date.now().toString(36)}`, now = () => new Date().toISOString() } = {}) {
  const doc = withCurrentView(input)
  const cleanName = String(name || '').trim().slice(0, 60)
  if (!cleanName) return roomResult(doc, '房间名称不能为空')
  if (doc.rooms.length >= CANVAS_ROOM_LIMIT) return roomResult(doc, `最多创建 ${CANVAS_ROOM_LIMIT} 个房间`)
  if (doc.rooms.some((room) => room.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) return roomResult(doc, '房间名称已存在')
  let roomId = String(id || createId() || '').trim()
  if (!ROOM_ID_PATTERN.test(roomId) || doc.rooms.some((room) => room.id === roomId)) return roomResult(doc, '房间 ID 无效或已存在')
  return roomResult(openCanvasRoom({
    ...doc,
    rooms: [...doc.rooms, { id: roomId, name: cleanName, view: { x: 0, y: 0, zoom: 1 }, createdAt: now() }],
  }, roomId).doc)
}

export function assignCanvasNodeRoom(input, nodeId, roomId) {
  const doc = withCurrentView(input)
  const node = doc.nodes.find((item) => item.id === String(nodeId || ''))
  if (!node) return roomResult(doc, '节点不存在')
  if (node.kind === 'portal') return roomResult(doc, '传送门成员由配对关系管理')
  const target = roomId == null || roomId === '' ? null : String(roomId)
  if (target !== null && !doc.rooms.some((room) => room.id === target)) return roomResult(doc, '目标房间不存在')
  if (target === node.roomId) return roomResult(doc)
  if (target && doc.nodes.filter((item) => item.roomId === target).length >= CANVAS_ROOM_NODE_LIMIT) {
    return roomResult(doc, `每个房间最多 ${CANVAS_ROOM_NODE_LIMIT} 个节点`)
  }
  return roomResult(normalizeCanvasDocument({
    ...doc,
    nodes: doc.nodes.map((item) => item.id === node.id ? { ...item, roomId: target } : item),
  }))
}

export function openCanvasRoom(input, roomId) {
  const doc = withCurrentView(input)
  const target = roomId == null || roomId === '' ? null : String(roomId)
  if (target !== null && !doc.rooms.some((room) => room.id === target)) return roomResult(doc, '目标房间不存在')
  const rooms = doc.rooms.map((room) => (
    doc.activeRoomId === room.id ? { ...room, view: { ...doc.view } } : room
  ))
  const overviewView = doc.activeRoomId === null ? { ...doc.view } : doc.overviewView
  return roomResult(normalizeCanvasDocument({
    ...doc,
    rooms,
    overviewView,
    activeRoomId: target,
    view: target === null ? overviewView : rooms.find((room) => room.id === target).view,
  }))
}

export function canvasRoomNodes(input = {}) {
  const nodes = Array.isArray(input?.nodes) ? input.nodes : []
  const activeRoomId = input?.activeRoomId ?? null
  return nodes.filter((node) => (node.roomId ?? null) === activeRoomId)
}

const uniqueNodeId = (base, nodes) => {
  const occupied = new Set(nodes.map((node) => node.id))
  const root = String(base || 'node').slice(0, 58)
  let id = root
  let suffix = 2
  while (occupied.has(id)) id = `${root}_${suffix++}`
  return id
}

const uniquePortalPairId = (base, nodes) => {
  const occupied = new Set(nodes.flatMap((node) => [node.id, node.portalPairId]).filter(Boolean))
  const root = String(base || 'portal_pair').slice(0, 58)
  let id = root
  let suffix = 2
  while (occupied.has(id)) id = `${root}_${suffix++}`
  return id
}

export function createCanvasPortal(input, { targetRoomId, label, x = 0, y = 0, createId = () => `portal_${Date.now().toString(36)}`, now = () => new Date().toISOString() } = {}) {
  const doc = withCurrentView(input)
  const sourceRoomId = doc.activeRoomId
  const target = doc.rooms.find((room) => room.id === String(targetRoomId || ''))
  if (!target || target.id === sourceRoomId) return roomResult(doc, '请选择另一个有效房间')
  if (doc.nodes.length > 598) return roomResult(doc, '画布已达到 600 节点上限')
  if (doc.edges.length > 1198) return roomResult(doc, '连线已达到 1200 条上限，请先整理关系')
  if (sourceRoomId && doc.nodes.filter((node) => node.roomId === sourceRoomId).length >= CANVAS_ROOM_NODE_LIMIT) {
    return roomResult(doc, `当前房间已达到 ${CANVAS_ROOM_NODE_LIMIT} 节点上限`)
  }
  if (doc.nodes.filter((node) => node.roomId === target.id).length >= CANVAS_ROOM_NODE_LIMIT) {
    return roomResult(doc, `目标房间已达到 ${CANVAS_ROOM_NODE_LIMIT} 节点上限`)
  }
  const sourceId = uniqueNodeId(createId(), doc.nodes)
  const destinationId = uniqueNodeId(createId(), [...doc.nodes, { id: sourceId }])
  const pairId = uniquePortalPairId(`${sourceId}_pair`, doc.nodes)
  const sourceName = doc.rooms.find((room) => room.id === sourceRoomId)?.name || '未分组总览'
  const createdAt = now()
  const source = {
    id: sourceId, kind: 'portal', title: String(label || `前往${target.name}`).trim().slice(0, 60) || `前往${target.name}`,
    body: `显式导航到「${target.name}」。只切换房间，不移动节点，也不推断空间记忆。`,
    roomId: sourceRoomId, targetRoomId: target.id, portalPairId: pairId, portal: true,
    x: finite(x, 0, -8000, 8000), y: finite(y, 0, -8000, 8000), w: 224, tone: 'accent', createdAt,
  }
  const destination = {
    ...source, id: destinationId, title: `返回${sourceName}`, roomId: target.id, targetRoomId: sourceRoomId,
    body: `显式导航到「${sourceName}」。来源房间与节点保持不变。`, x: 0, y: 0,
  }
  const edge = {
    id: uniqueNodeId(`${sourceId}_edge`, doc.edges), from: sourceId, to: destinationId,
    label: '传送门', type: 'portal', note: '用户创建的跨房间导航', manual: true, auto: false,
    bidirectional: true, portal: true,
  }
  return roomResult(normalizeCanvasDocument({
    ...doc,
    nodes: [...doc.nodes, source, destination],
    edges: [...doc.edges, edge, { ...edge, id: uniqueNodeId(`${edge.id}_reverse`, [...doc.edges, edge]), from: destinationId, to: sourceId }],
  }))
}

export function navigateCanvasPortal(input, portalId) {
  const doc = withCurrentView(input)
  const portal = doc.nodes.find((node) => node.id === String(portalId || ''))
  if (!portal || portal.kind !== 'portal' || !portal.portal) return roomResult(doc, '传送门不存在或已失效')
  return openCanvasRoom(doc, portal.targetRoomId)
}

export function removeCanvasNode(input, nodeId) {
  const doc = withCurrentView(input)
  const node = doc.nodes.find((item) => item.id === String(nodeId || ''))
  if (!node) return roomResult(doc, '节点不存在')
  const removedIds = new Set([node.id])
  if (node.kind === 'portal') {
    for (const item of doc.nodes) {
      if (item.kind === 'portal' && item.portalPairId === node.portalPairId) removedIds.add(item.id)
    }
  }
  return roomResult(normalizeCanvasDocument({
    ...doc,
    nodes: doc.nodes.filter((item) => !removedIds.has(item.id)),
    edges: doc.edges.filter((edge) => !removedIds.has(edge.from) && !removedIds.has(edge.to)),
  }))
}

export function createOutputNode(nodes = [], input = {}, { id = () => `node_${Date.now().toString(36)}`, now = () => new Date().toISOString() } = {}) {
  const occupied = Array.isArray(nodes) ? nodes : []
  const x = Number.isFinite(Number(input.x)) ? Number(input.x) : occupied.length ? Math.max(...occupied.map((node) => (Number(node.x) || 0) + (Number(node.w) || 224))) + 20 : 0
  const y = Number.isFinite(Number(input.y)) ? Number(input.y) : 0
  const title = String(input.title || '').trim().slice(0, 160)
  const body = String(input.body ?? input.content ?? '').slice(0, 300000)
  if (!title && !body) return null
  return { id: id(), kind: 'text', title: title || '专家组输出', body, x: Math.round(x), y: Math.round(y), w: 224, tone: 'cool', createdAt: now() }
}

export function fitCanvasView(nodes, viewport = {}) {
  const width = finite(viewport.width, 900, 1, 100000)
  const height = finite(viewport.height, 620, 1, 100000)
  if (!Array.isArray(nodes) || !nodes.length) return { x: 0, y: 0, zoom: 1 }
  const minX = Math.min(...nodes.map((node) => node.x))
  const minY = Math.min(...nodes.map((node) => node.y))
  const maxX = Math.max(...nodes.map((node) => node.x + (node.w || 224)))
  const maxY = Math.max(...nodes.map((node) => node.y + 150))
  const pad = Math.min(60, width / 4, height / 4)
  const zoom = Math.max(0.25, Math.min(1.4, Math.min(
    Math.max(0, width - pad * 2) / Math.max(1, maxX - minX),
    Math.max(0, height - pad * 2) / Math.max(1, maxY - minY),
  )))
  return {
    zoom,
    x: (width - (maxX - minX) * zoom) / 2 - minX * zoom,
    y: (height - (maxY - minY) * zoom) / 2 - minY * zoom,
  }
}

export function syncCanvasNotes(nodes = [], notes = [], existingEdges = []) {
  const sourceNodes = Array.isArray(nodes) ? nodes : []
  const sourceNotes = Array.isArray(notes) ? notes : []
  const assignments = new Map()
  const matched = new Set()
  for (const [nodeIndex, node] of sourceNodes.entries()) {
    if (node.kind !== 'note') continue
    const noteIndex = sourceNotes.findIndex((note, index) => (
      !matched.has(index) && (note.path === node.path || noteTitleKey(note) === node.title)
    ))
    if (noteIndex >= 0) {
      assignments.set(nodeIndex, noteIndex)
      matched.add(noteIndex)
    }
  }
  const unmatchedNodes = sourceNodes.map((node, index) => ({ node, index }))
    .filter(({ node, index }) => node.kind === 'note' && !assignments.has(index))
  const unmatchedNotes = sourceNotes.map((note, index) => ({ note, index })).filter(({ index }) => !matched.has(index))
  if (unmatchedNodes.length === 1 && unmatchedNotes.length === 1) {
    assignments.set(unmatchedNodes[0].index, unmatchedNotes[0].index)
  }
  const next = sourceNodes.map((node, nodeIndex) => {
    if (node.kind !== 'note') return node
    const noteIndex = assignments.get(nodeIndex)
    if (noteIndex == null) return null
    const note = sourceNotes[noteIndex]
    return {
      ...node,
      path: note.path || node.path,
      title: String(note.title || note.name || node.title).replace(/\.md$/i, ''),
      body: note.content ?? note.body ?? node.body,
      links: Array.isArray(note.links) ? note.links : node.links,
    }
  }).filter(Boolean)
  return { nodes: next, edges: syncBidirectionalEdges(existingEdges, next) }
}

const noteTitleKey = (note) => String(note?.title || note?.name || note?.path || '').replace(/\.md$/i, '').trim().toLowerCase()

export function edgeMidpoint(edge, nodes) {
  const a = nodes.find((node) => node.id === edge.from)
  const b = nodes.find((node) => node.id === edge.to)
  if (!a || !b) return null
  return {
    x: ((a.x + (a.w || 224) / 2) + (b.x + (b.w || 224) / 2)) / 2,
    y: ((a.y + 52) + (b.y + 52)) / 2,
  }
}
