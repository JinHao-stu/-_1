import { normalizeCard } from './experiences.mjs'

export const SITE_COMMUNITY = { ownerId: '__coisle_site__', key: 'community' }
export const COMMUNITY_VERSION = 1
const MAX_POSTS = 500
const MAX_VOTERS = 5000

function nowISO() {
  return new Date().toISOString()
}

function uid() {
  return `share_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function str(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max)
}

function norm(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, '').replace(/[\p{P}\p{S}]/gu, '')
}

function dedupeKey(title, solution) {
  return `${norm(title)}|${norm(solution)}`
}

function hashAuthor(id) {
  let h = 0
  const s = String(id || '')
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0
  return `u${Math.abs(h).toString(36)}`
}

export function ensureCommunity(doc) {
  const data = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {}
  const posts = Array.isArray(data.posts) ? data.posts.slice(0, MAX_POSTS) : []
  const votes = data.votes && typeof data.votes === 'object' && !Array.isArray(data.votes) ? data.votes : {}
  return { version: COMMUNITY_VERSION, posts, votes }
}

function publicPost(post, viewerId, votes) {
  const bucket = viewerId ? votes?.[viewerId] : null
  return {
    id: post.id,
    title: post.title,
    domain: post.domain,
    trigger: post.trigger,
    misconception: post.misconception,
    solution: post.solution,
    counterExample: post.counterExample,
    boundary: post.boundary,
    license: post.license,
    author: post.author,
    authorMark: post.authorMark,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    helpful: post.helpful || 0,
    unhelpful: post.unhelpful || 0,
    imports: post.imports || 0,
    score: (post.helpful || 0) - (post.unhelpful || 0) + (post.imports || 0) * 2,
    mine: Boolean(viewerId && post.authorId === viewerId),
    myVote: bucket?.[post.id] || 0,
  }
}

export function listCommunity(doc, { viewerId = '', q = '', sort = 'top' } = {}) {
  const data = ensureCommunity(doc)
  const query = norm(q)
  const visible = data.posts.filter((p) => p.status !== 'hidden')
  const filtered = query
    ? visible.filter((p) => norm(`${p.title} ${p.domain} ${p.solution} ${p.misconception} ${p.trigger}`).includes(query))
    : visible
  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'new') return String(b.createdAt).localeCompare(String(a.createdAt))
    const sa = (a.helpful || 0) - (a.unhelpful || 0) + (a.imports || 0) * 2
    const sb = (b.helpful || 0) - (b.unhelpful || 0) + (b.imports || 0) * 2
    if (sb !== sa) return sb - sa
    return String(b.createdAt).localeCompare(String(a.createdAt))
  })
  return {
    version: COMMUNITY_VERSION,
    posts: sorted.map((p) => publicPost(p, viewerId, data.votes)),
    total: sorted.length,
    stats: {
      posts: visible.length,
      helpful: visible.reduce((n, p) => n + (p.helpful || 0), 0),
      imports: visible.reduce((n, p) => n + (p.imports || 0), 0),
    },
  }
}

export function publishCommunityPost(doc, { card, authorId, authorName, license }) {
  if (!authorId) throw Object.assign(new Error('需要登录后才能发布'), { statusCode: 401 })
  const clean = normalizeCard({
    ...(card || {}),
    author: str(authorName, 40) || '匿名研究者',
    license: str(license || card?.license, 120) || 'CC BY-SA 4.0',
    status: 'published',
    source: 'community',
  })
  if (!clean.title || !clean.solution) throw Object.assign(new Error('经验卡需要标题和解法'), { statusCode: 400 })
  const data = ensureCommunity(doc)
  const key = dedupeKey(clean.title, clean.solution)
  const existing = data.posts.find((p) => p.authorId === authorId && dedupeKey(p.title, p.solution) === key)
  const now = nowISO()
  if (existing) {
    Object.assign(existing, {
      title: clean.title,
      domain: clean.domain,
      trigger: clean.trigger,
      misconception: clean.misconception,
      solution: clean.solution,
      counterExample: clean.counterExample,
      boundary: clean.boundary,
      license: clean.license,
      author: clean.author,
      updatedAt: now,
    })
    return { post: publicPost(existing, authorId, data.votes), created: false, doc: data }
  }
  if (data.posts.length >= MAX_POSTS) throw Object.assign(new Error('社区经验池已满，请稍后再试'), { statusCode: 409 })
  const post = {
    id: uid(),
    title: clean.title,
    domain: clean.domain,
    trigger: clean.trigger,
    misconception: clean.misconception,
    solution: clean.solution,
    counterExample: clean.counterExample,
    boundary: clean.boundary,
    license: clean.license,
    author: clean.author,
    authorId,
    authorMark: hashAuthor(authorId),
    status: 'published',
    helpful: 0,
    unhelpful: 0,
    imports: 0,
    createdAt: now,
    updatedAt: now,
  }
  data.posts.unshift(post)
  return { post: publicPost(post, authorId, data.votes), created: true, doc: data }
}

export function voteCommunityPost(doc, id, { viewerId, helpful }) {
  if (!viewerId) throw Object.assign(new Error('需要登录后才能反馈'), { statusCode: 401 })
  const data = ensureCommunity(doc)
  const post = data.posts.find((p) => p.id === id)
  if (!post || post.status === 'hidden') throw Object.assign(new Error('这条经验不存在'), { statusCode: 404 })
  if (post.authorId === viewerId) throw Object.assign(new Error('不能给自己的经验投票'), { statusCode: 400 })
  if (Object.keys(data.votes).length >= MAX_VOTERS && !data.votes[viewerId]) {
    throw Object.assign(new Error('社区投票容量已满'), { statusCode: 409 })
  }
  const bucket = data.votes[viewerId] || {}
  const previous = bucket[id] || 0
  const next = helpful === false ? -1 : 1
  if (previous === next) {
    delete bucket[id]
    if (next === 1) post.helpful = Math.max(0, (post.helpful || 0) - 1)
    else post.unhelpful = Math.max(0, (post.unhelpful || 0) - 1)
  } else {
    if (previous === 1) post.helpful = Math.max(0, (post.helpful || 0) - 1)
    if (previous === -1) post.unhelpful = Math.max(0, (post.unhelpful || 0) - 1)
    bucket[id] = next
    if (next === 1) post.helpful = (post.helpful || 0) + 1
    else post.unhelpful = (post.unhelpful || 0) + 1
  }
  data.votes[viewerId] = bucket
  return { post: publicPost(post, viewerId, data.votes), doc: data }
}

export function markCommunityImport(doc, id) {
  const data = ensureCommunity(doc)
  const post = data.posts.find((p) => p.id === id)
  if (!post || post.status === 'hidden') throw Object.assign(new Error('这条经验不存在'), { statusCode: 404 })
  post.imports = (post.imports || 0) + 1
  return { post, doc: data }
}

export function removeCommunityPost(doc, id, { viewerId, isSiteOwner }) {
  const data = ensureCommunity(doc)
  const post = data.posts.find((p) => p.id === id)
  if (!post) throw Object.assign(new Error('这条经验不存在'), { statusCode: 404 })
  if (post.authorId !== viewerId && !isSiteOwner) throw Object.assign(new Error('只能删除自己发布的经验'), { statusCode: 403 })
  data.posts = data.posts.filter((p) => p.id !== id)
  for (const bucket of Object.values(data.votes)) delete bucket?.[id]
  return { deleted: true, doc: data }
}

export function seedCommunity() {
  return { version: COMMUNITY_VERSION, posts: [], votes: {} }
}