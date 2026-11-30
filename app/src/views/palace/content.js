/**
 * 知栖的格子内容：卡片、灵感、阅读进度。
 *
 * 数据仍然放在本机 localStorage，按 owner 隔离：
 * `coisle.palace.content.v1.<owner>` = { version, items: { [cellId]: item } }
 *
 * 设计原则：
 * - 只新增字段，不改动已有 layout / 笔记 / 闪卡 / 计划数据，旧数据缺字段时给默认值；
 * - 所有读写都是纯函数，方便测试，也方便宫殿画布在渲染时同步算出进度环；
 * - 「书」不是另一种数据源：一篇有标题层级的笔记就是一本可阅读的书，
 *   目录由 Markdown 标题推导，没有标题时按段落切分，保证每一格都能打勾。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { getOwnerScope, onOwnerScopeChange } from '../../lib/owner-scope.js'

const BASE = 'coisle.palace.content.v1'
const VERSION = 1

export const CARD_TYPES = ['excerpt', 'thought', 'mistake']
export const CARD_TYPE_LABEL = { excerpt: '摘录', thought: '想法', mistake: '错题' }

export const contentKey = (owner) => `${BASE}.${owner}`

const text = (value, max = 4000) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const stamp = () => new Date().toISOString()

function makeId(prefix) {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  return `${prefix}_${random}`
}

/** 稳定短哈希：目录 section id 用它，正文改了标题也不会把进度全打乱。 */
function hash(value) {
  let h = 2166136261
  const source = String(value || '')
  for (let i = 0; i < source.length; i += 1) h = Math.imul(h ^ source.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

// ---------- 规范化 ----------

function normalizeCard(raw) {
  if (!isRecord(raw)) return null
  const type = CARD_TYPES.includes(raw.type) ? raw.type : 'thought'
  const quote = text(raw.quote, 6000)
  const note = text(raw.note, 4000)
  const answer = type === 'mistake' ? text(raw.answer, 4000) : ''
  if (!quote && !note && !answer) return null
  return {
    id: text(raw.id, 100) || makeId('card'),
    type,
    quote,
    note,
    answer,
    imageId: text(raw.imageId, 120),
    status: type === 'mistake' && raw.status === 'mastered' ? 'mastered' : 'todo',
    createdAt: text(raw.createdAt, 40) || stamp(),
  }
}

function normalizeInspiration(raw) {
  if (!isRecord(raw)) return null
  const title = text(raw.title, 160) || '未命名灵感'
  const body = text(raw.body, 12000)
  if (!body && title === '未命名灵感') return null
  return {
    id: text(raw.id, 100) || makeId('insp'),
    title,
    body,
    createdAt: text(raw.createdAt, 40) || stamp(),
  }
}

function normalizeProgress(raw) {
  const done = {}
  if (isRecord(raw?.done)) {
    for (const [id, value] of Object.entries(raw.done)) {
      if (typeof value === 'string' && value) done[text(id, 120)] = value
    }
  }
  return {
    done,
    targetDate: /^\d{4}-\d{2}-\d{2}$/.test(String(raw?.targetDate || '')) ? String(raw.targetDate) : '',
    finishedAt: /^\d{4}-\d{2}-\d{2}$/.test(String(raw?.finishedAt || '')) ? String(raw.finishedAt) : '',
    note: text(raw?.note, 4000),
  }
}

function normalizeItem(raw) {
  return {
    cards: (Array.isArray(raw?.cards) ? raw.cards : []).map(normalizeCard).filter(Boolean).slice(0, 500),
    inspirations: (Array.isArray(raw?.inspirations) ? raw.inspirations : []).map(normalizeInspiration).filter(Boolean).slice(0, 200),
    progress: normalizeProgress(raw?.progress),
  }
}

export function emptyContent() {
  return { version: VERSION, items: {} }
}

export function hydrateContent(raw) {
  if (!isRecord(raw)) return emptyContent()
  const items = {}
  if (isRecord(raw.items)) {
    for (const [id, item] of Object.entries(raw.items)) {
      if (!isRecord(item)) continue
      items[text(id, 160)] = normalizeItem(item)
    }
  }
  return { version: VERSION, items }
}

export function loadContent(owner = getOwnerScope()) {
  try {
    const raw = localStorage.getItem(contentKey(owner))
    return hydrateContent(raw ? JSON.parse(raw) : null)
  } catch {
    return emptyContent()
  }
}

export function saveContent(content, owner = getOwnerScope()) {
  try {
    localStorage.setItem(contentKey(owner), JSON.stringify(content))
  } catch { /* quota / privacy mode：内容仍留在内存里，不阻断阅读 */ }
}

export function itemOf(content, cellId) {
  return content?.items?.[cellId] || normalizeItem(null)
}

// ---------- 目录推导 ----------

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/u

function sectionId(title, index) {
  return `sec_${hash(`${title}#${index}`)}`
}

function chapterFromTitle(title, index) {
  return { id: `ch_${hash(`${title}#${index}`)}`, title: title || `第 ${index + 1} 章`, sections: [] }
}

function splitParagraphs(source) {
  return String(source || '')
    .replace(/\r\n?/gu, '\n')
    .split(/\n{2,}/u)
    .map((block) => block.replace(/\s+$/u, '').trim())
    .filter(Boolean)
}

function titleFromBlock(block, index) {
  const first = String(block || '').split('\n')[0]
    .replace(/^#{1,6}\s*/u, '')
    .replace(/^>\s*/u, '')
    .replace(/[*_`~]/gu, '')
    .trim()
  const clean = first.length > 0 ? first.slice(0, 34) : `第 ${index + 1} 节`
  return clean.length < 4 ? `${clean} · 第 ${index + 1} 节` : clean
}

/**
 * 从一个格子推导目录。
 * - Markdown 标题优先：H1/H2 当章，H3 及以下当节；只有 H3 时全部平铺成一章。
 * - 没有标题：按空行分段，每 3 段合成一节，保证目录不会太长。
 * - 课程格子：读 course.outline / course.chapters / course.sections（有就显示，没有就不假装有）。
 */
export function buildOutline(note, course) {
  const courseChapters = Array.isArray(course?.chapters) ? course.chapters : Array.isArray(course?.outline) ? course.outline : null
  if (courseChapters?.length) {
    const chapters = courseChapters.map((chapter, index) => {
      const chapterTitle = text(chapter?.title || chapter?.name, 120) || `第 ${index + 1} 章`
      const rawSections = Array.isArray(chapter?.sections) ? chapter.sections : Array.isArray(chapter?.items) ? chapter.items : []
      const sections = (rawSections.length ? rawSections : [{ title: chapterTitle }]).map((section, sectionIndex) => ({
        id: text(section?.id, 120) || sectionId(`${chapterTitle}/${section?.title || sectionIndex}`, sectionIndex),
        title: text(section?.title || section?.name, 160) || `第 ${sectionIndex + 1} 节`,
      }))
      return { id: text(chapter?.id, 120) || chapterFromTitle(chapterTitle, index).id, title: chapterTitle, sections }
    })
    return { chapters, source: 'course', hash: hash(JSON.stringify(chapters.map(c => [c.title, c.sections.map(s => s.title)]))) }
  }

  const source = String(note?.content ?? note?.body ?? '')
  if (!source.trim()) return { chapters: [], source: 'empty', hash: '' }

  const lines = source.replace(/\r\n?/gu, '\n').split('\n')
  const headings = []
  for (const line of lines) {
    const match = line.match(HEADING_RE)
    if (match) headings.push({ level: match[1].length, title: text(match[2], 160) })
  }

  if (headings.length > 0) {
    const hasTop = headings.some((heading) => heading.level <= 2)
    const chapters = []
    let current = null
    const ensureChapter = (title, index) => {
      current = chapterFromTitle(title, index)
      chapters.push(current)
      return current
    }
    if (!hasTop) ensureChapter('目录', 0)
    let sectionIndex = 0
    for (const heading of headings) {
      const isChapter = hasTop && heading.level <= 2
      if (isChapter) {
        ensureChapter(heading.title, chapters.length)
        const chapter = current
        // H1 本身也作为可打勾的一节，避免目录只显示章节标题无法记录。
        chapter.sections.push({ id: sectionId(heading.title, sectionIndex), title: heading.title })
        sectionIndex += 1
      } else {
        const chapter = current || ensureChapter('目录', 0)
        chapter.sections.push({ id: sectionId(heading.title, sectionIndex), title: heading.title })
        sectionIndex += 1
      }
    }
    return { chapters, source: 'markdown', hash: hash(JSON.stringify(headings)) }
  }

  const paragraphs = splitParagraphs(source)
  const chapters = [chapterFromTitle(note?.title || note?.name || '正文', 0)]
  const chunk = 3
  for (let index = 0; index < paragraphs.length; index += chunk) {
    const block = paragraphs.slice(index, index + chunk).join('\n\n')
    chapters[0].sections.push({
      id: sectionId(titleFromBlock(block, index / chunk), chapters[0].sections.length),
      title: titleFromBlock(block, index / chunk),
    })
  }
  return { chapters, source: 'auto', hash: hash(paragraphs.join('\n')) }
}

/** 把目录与本地打勾记录合成进度；percent 与 dsh-palace 一致：读完是 1。 */
export function progressOf(outline, progress) {
  const sections = (outline?.chapters || []).flatMap((chapter) => chapter.sections)
  const total = sections.length
  const doneIds = progress?.done || {}
  let done = 0
  let current = null
  for (const section of sections) {
    if (doneIds[section.id]) done += 1
    else if (!current) current = section
  }
  const finished = Boolean(progress?.finishedAt)
  const percent = finished ? 1 : total > 0 ? done / total : undefined
  return { total, done, current, finished, percent }
}

function daysBetween(a, b) {
  const parse = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(value || ''))
    return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : NaN
  }
  const left = parse(a)
  const right = parse(b)
  return Number.isFinite(left) && Number.isFinite(right) ? Math.round((right - left) / 86400000) : NaN
}

export function todayStamp(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 目标日期倒推节奏：还剩 N 节，每天约 M 节。 */
export function paceOf(outline, progress, today = todayStamp()) {
  if (!progress?.targetDate) return undefined
  const { total, done } = progressOf(outline, progress)
  const remaining = total - done
  const daysLeft = daysBetween(today, progress.targetDate) + 1
  if (daysLeft <= 0) return { remaining, daysLeft, perDay: undefined, overdue: remaining > 0 }
  const perDay = remaining === 0 ? 0 : Math.ceil((remaining / daysLeft) * 10) / 10
  return { remaining, daysLeft, perDay, overdue: false }
}

/** 画布进度环用：阅读进度优先，其次才是原有闪卡进度。 */
export function contentSummary(content, cellId, outline) {
  const item = itemOf(content, cellId)
  const reading = progressOf(outline, item.progress)
  return {
    readTotal: reading.total,
    readDone: reading.done,
    readPercent: reading.percent,
    finished: reading.finished,
    cardCount: item.cards.length,
    inspirationCount: item.inspirations.length,
    targetDate: item.progress?.targetDate || '',
    pace: paceOf(outline, item.progress),
  }
}

// ---------- 可变操作：全部返回新的 content ----------

function withItem(content, cellId, mutate) {
  const current = itemOf(content, cellId)
  const next = mutate({
    cards: [...current.cards],
    inspirations: [...current.inspirations],
    progress: { ...current.progress, done: { ...current.progress.done } },
  })
  return { ...content, items: { ...content.items, [cellId]: next } }
}

export function addCard(content, cellId, draft) {
  const card = normalizeCard({ ...draft, id: makeId('card'), createdAt: stamp() })
  if (!card) return { content, card: null }
  const next = withItem(content, cellId, (item) => {
    // 摘录/错题默认排在最新；想法也保持时间顺序，列表展示时再反转。
    item.cards.push(card)
    return item
  })
  return { content: next, card }
}

export function updateCard(content, cellId, cardId, patch) {
  return withItem(content, cellId, (item) => {
    item.cards = item.cards.map((card) => {
      if (card.id !== cardId) return card
      const next = { ...card, ...patch }
      return normalizeCard(next) || card
    })
    return item
  })
}

export function deleteCard(content, cellId, cardId) {
  return withItem(content, cellId, (item) => {
    item.cards = item.cards.filter((card) => card.id !== cardId)
    return item
  })
}

export function addInspiration(content, cellId, draft) {
  const inspiration = normalizeInspiration({ ...draft, id: makeId('insp'), createdAt: stamp() })
  if (!inspiration) return { content, inspiration: null }
  const next = withItem(content, cellId, (item) => {
    item.inspirations.push(inspiration)
    return item
  })
  return { content: next, inspiration }
}

export function updateInspiration(content, cellId, inspirationId, patch) {
  return withItem(content, cellId, (item) => {
    item.inspirations = item.inspirations.map((inspiration) => (inspiration.id === inspirationId
      ? normalizeInspiration({ ...inspiration, ...patch }) || inspiration
      : inspiration))
    return item
  })
}

export function deleteInspiration(content, cellId, inspirationId) {
  return withItem(content, cellId, (item) => {
    item.inspirations = item.inspirations.filter((inspiration) => inspiration.id !== inspirationId)
    return item
  })
}

export function setSectionDone(content, cellId, sectionIdValue, done) {
  return withItem(content, cellId, (item) => {
    if (done) item.progress.done[sectionIdValue] = stamp()
    else delete item.progress.done[sectionIdValue]
    return item
  })
}

export function markUpTo(content, cellId, outline, sectionIdValue) {
  const flat = (outline?.chapters || []).flatMap((chapter) => chapter.sections)
  const index = flat.findIndex((section) => section.id === sectionIdValue)
  if (index < 0) return content
  return withItem(content, cellId, (item) => {
    for (const section of flat.slice(0, index + 1)) item.progress.done[section.id] = item.progress.done[section.id] || stamp()
    return item
  })
}

export function resetProgress(content, cellId) {
  return withItem(content, cellId, (item) => {
    item.progress.done = {}
    item.progress.finishedAt = ''
    return item
  })
}

export function patchProgress(content, cellId, patch) {
  return withItem(content, cellId, (item) => {
    item.progress = { ...item.progress, ...patch }
    return item
  })
}

/** 送进全局对话的提示词：标题 + 摘录，确保对话知道自己在谈哪一条。 */
export function cardPrompt(cell, card) {
  if (!card) return ''
  const kind = CARD_TYPE_LABEL[card.type] || '卡片'
  const lines = [`我在「知栖」里整理《${cell?.title || '这条笔记'}》时留下了一张${kind}卡片。`]
  if (card.quote) lines.push(`\n卡片原文：\n「${card.quote}」`)
  if (card.note) lines.push(`\n我的想法：\n${card.note}`)
  if (card.answer) lines.push(`\n参考答案：\n${card.answer}`)
  lines.push('\n请结合这张卡片，和我一起想：它和我的笔记主线有什么关系？我可以追问哪三个问题？')
  return lines.join('\n')
}

export function inspirationPrompt(cell, inspiration) {
  if (!inspiration) return ''
  return [
    `我在「知栖」里为《${cell?.title || '这条笔记'}》记下了一条灵感：「${inspiration.title}」。`,
    inspiration.body ? `\n灵感正文：\n${inspiration.body}` : '',
    '\n请把它当作我们对话的起点：先复述你理解到的核心，再指出一个我可能忽略的反例，最后给我一个今天就能做的小步骤。',
  ].filter(Boolean).join('\n')
}

export function readingPrompt(cell, outline, progress) {
  const state = progressOf(outline, progress)
  const chapters = (outline?.chapters || []).map((chapter) => `- ${chapter.title}（${chapter.sections.length} 节）`).join('\n')
  return [
    `请和我一起读《${cell?.title || '这本书'}》。`,
    state.total > 0 ? `我已经读完了 ${state.done}/${state.total} 节。` : '我还没有开始记录进度。',
    chapters ? `\n目录：\n${chapters}` : '',
    state.current ? `\n接下来这一节是「${state.current.title}」。` : '',
    '\n请先帮我把这一节的骨架讲清楚，再给我三个能自测的问题。',
  ].filter(Boolean).join('\n')
}

// ---------- React 绑定 ----------

export function usePalaceContent() {
  const [owner, setOwner] = useState(() => getOwnerScope())
  const [content, setContent] = useState(() => loadContent(getOwnerScope()))

  useEffect(() => onOwnerScopeChange((next) => {
    setOwner(next)
    setContent(loadContent(next))
  }), [])

  const timer = useRef(0)
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => saveContent(content, owner), 240)
    return () => clearTimeout(timer.current)
  }, [content, owner])

  const update = useMemo(() => (mutate) => {
    setContent((current) => (typeof mutate === 'function' ? mutate(current) : mutate))
  }, [])

  useEffect(() => {
    const onRefresh = () => setContent(loadContent(getOwnerScope()))
    window.addEventListener('coisle:palace-refresh', onRefresh)
    return () => window.removeEventListener('coisle:palace-refresh', onRefresh)
  }, [])

  return [content, update]
}

/** 每篇笔记的目录只依赖正文，按正文长度 + 标题缓存，避免房间每次重渲染都重新解析。 */
export function useOutlines(model) {
  return useMemo(() => {
    const map = new Map()
    for (const cell of model.cells || []) {
      if (cell.kind === 'note') {
        const note = model.notesByPath?.get(cell.path)
        map.set(cell.id, buildOutline(note))
      } else if (cell.kind === 'course') {
        map.set(cell.id, buildOutline(null, model.coursesById?.get(cell.id)))
      }
    }
    return map
  }, [model])
}