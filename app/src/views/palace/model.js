/**
 * 记忆宫殿的数据适配：把 COISLE 的笔记、闪卡与伴学计划换成宫殿格子。
 * 视觉与交互移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors），
 * 数据层完全重写为 COISLE：笔记按顶层文件夹分组，计划里的课程单独成格；
 * 进度由关联闪卡的复习次数与到期比例估算；电弧来自笔记的双链。
 */
import { isDue } from '../../lib/srs.js'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

const noteCellId = (path) => `note:${path}`
const folderCellId = (folder) => `folder:${folder}`
const courseCellId = (id) => `course:${id}`

export function countWords(text) {
  const t = String(text || '').replace(/```[\s\S]*?```/g, ' ')
  const cn = (t.match(/[一-龥]/g) || []).length
  const en = (t.replace(/[一-龥]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length
  return cn + en
}

function hash(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function noteTitle(note, path) {
  return String(note?.title || note?.name || String(path).split('/').pop() || '未命名笔记').replace(/\.md$/i, '')
}

function topFolderOf(note, path) {
  const folder = String(note?.folder || (String(path).includes('/') ? String(path).split('/').slice(0, -1).join('/') : '')).trim()
  return folder ? folder.split('/')[0] : ''
}

function subFolderOf(note, path, top) {
  const folder = String(note?.folder || (String(path).includes('/') ? String(path).split('/').slice(0, -1).join('/') : '')).trim()
  return folder.startsWith(`${top}/`) ? folder.slice(top.length + 1) : ''
}

function noteSubtitle(note, path, top) {
  const tags = Array.isArray(note?.tags) ? note.tags.filter(Boolean) : []
  if (tags.length > 0) return tags.slice(0, 2).join(' · ')
  const sub = subFolderOf(note, path, top)
  if (sub) return sub
  return top ? '笔记' : '根目录笔记'
}

/** 一张笔记的复习进度：有闪卡才算开始；复习过的比例 + 未到期的比例 + 成熟卡比例。 */
export function summarizeNote(note, noteCards, now = Date.now()) {
  const total = noteCards.length
  const reps = noteCards.reduce((sum, card) => sum + (Number(card?.srs?.reps) || 0), 0)
  const reviewed = noteCards.filter(card => (Number(card?.srs?.reps) || 0) > 0).length
  const due = noteCards.filter(card => isDue(card, now)).length
  const mature = noteCards.filter(card => (Number(card?.srs?.interval) || 0) >= 7).length
  let percent
  if (total > 0) {
    percent = reviewed === 0 ? 0 : Math.max(0, Math.min(1,
      0.55 * (reviewed / total) + 0.25 * (1 - due / total) + 0.20 * (mature / total),
    ))
  }
  const content = note?.content || note?.body || ''
  return {
    kind: 'note',
    total,
    reps,
    reviewed,
    due,
    mature,
    percent,
    hasCards: total > 0,
    words: content ? countWords(content) : null,
    mtime: Number(note?.mtime) || 0,
    loaded: content !== '' && content != null,
  }
}

/** 解析一条 wikilink 指向的笔记路径。 */
function linkTarget(link, notesByPath, titleIndex) {
  const raw = String(link?.target || link?.path || '').trim()
  if (!raw) return undefined
  const clean = raw.split('|')[0].split('#')[0].trim()
  if (!clean) return undefined
  const resolved = String(link?.resolvedPath || '').trim()
  if (resolved && notesByPath.has(resolved)) return resolved
  if (notesByPath.has(clean)) return clean
  const base = clean.split('/').pop()
  return titleIndex.get(clean) || titleIndex.get(base)
}

function buildArcs(notes, notesByPath, titleIndex) {
  const seen = new Map()
  for (const note of notes) {
    const fromPath = note.path
    const from = noteCellId(fromPath)
    const links = Array.isArray(note.links) ? note.links : []
    for (const link of links) {
      const toPath = linkTarget(link, notesByPath, titleIndex)
      if (!toPath || toPath === fromPath) continue
      const to = noteCellId(toPath)
      const key = from < to ? `${from}|${to}` : `${to}|${from}`
      const target = notesByPath.get(toPath)
      const strands = 1 + hash(key) % 3
      const lastAt = new Date(Number(note.mtime) || Number(target?.mtime) || Date.now()).toISOString()
      const prev = seen.get(key)
      if (!prev || prev.strands < strands) seen.set(key, { from, to, strands, why: `双链 · ${noteTitle(target, toPath)}`, lastAt })
    }
  }
  return [...seen.values()]
}

export function buildPalaceModel({ notes = [], cards, plan }) {
  const cardItems = Array.isArray(cards?.items) ? cards.items : []
  const now = Date.now()
  const cardsByPath = new Map()
  for (const card of cardItems) {
    const path = String(card?.notePath || '')
    if (!path) continue
    cardsByPath.set(path, [...(cardsByPath.get(path) || []), card])
  }

  const notesByPath = new Map()
  for (const note of notes) if (note?.path) notesByPath.set(note.path, note)

  const titleIndex = new Map()
  for (const note of notes) {
    if (!note?.path) continue
    const base = note.path.split('/').pop().replace(/\.md$/i, '')
    titleIndex.set(note.title || base, note.path)
    titleIndex.set(note.name || base, note.path)
    titleIndex.set(note.path.replace(/\.md$/i, ''), note.path)
    titleIndex.set(base, note.path)
  }

  const cells = []
  const summaries = {}
  const groups = {}
  const folderMap = new Map()
  const rootNotes = []

  for (const note of notes) {
    if (!note?.path) continue
    const top = topFolderOf(note, note.path)
    if (top) folderMap.set(top, [...(folderMap.get(top) || []), note])
    else rootNotes.push(note)
  }

  for (const [top, items] of [...folderMap.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))) {
    const gid = folderCellId(top)
    groups[gid] = { id: gid, title: top }
    cells.push({
      id: gid,
      itemId: gid,
      kind: 'group',
      title: top,
      subtitle: `${items.length} 篇笔记`,
      parentId: null,
      folder: top,
    })
    for (const note of [...items].sort((a, b) => noteTitle(a, a.path).localeCompare(noteTitle(b, b.path), 'zh-Hans-CN'))) {
      const id = noteCellId(note.path)
      const cardList = cardsByPath.get(note.path) || []
      summaries[id] = summarizeNote(note, cardList, now)
      cells.push({
        id,
        itemId: note.path,
        kind: 'note',
        title: noteTitle(note, note.path),
        subtitle: noteSubtitle(note, note.path, top),
        parentId: gid,
        path: note.path,
        tags: note.tags || [],
      })
    }
  }

  for (const note of [...rootNotes].sort((a, b) => noteTitle(a, a.path).localeCompare(noteTitle(b, b.path), 'zh-Hans-CN'))) {
    const id = noteCellId(note.path)
    const cardList = cardsByPath.get(note.path) || []
    summaries[id] = summarizeNote(note, cardList, now)
    cells.push({
      id,
      itemId: note.path,
      kind: 'note',
      title: noteTitle(note, note.path),
      subtitle: noteSubtitle(note, note.path, ''),
      parentId: null,
      path: note.path,
      tags: note.tags || [],
    })
  }

  const courses = Array.isArray(plan?.courses) ? plan.courses : []
  const courseItems = [...courses]
    .filter(course => course?.id || course?.name)
    .sort((a, b) => (Number(a.weekday) || 9) - (Number(b.weekday) || 9) || String(a.start || '').localeCompare(String(b.start || '')) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'))

  const coursesById = new Map()
  for (const course of courseItems) {
    const id = courseCellId(course.id || course.name)
    const name = String(course.name || '未命名课程')
    const day = WEEKDAYS[(Number(course.weekday) || 1) - 1]
    const time = course.start || course.end ? `${course.start || '—'}–${course.end || '—'}` : ''
    const subtitles = [day, time, course.location].filter(Boolean)
    summaries[id] = { kind: 'course', total: 0, reps: 0, reviewed: 0, due: 0, mature: 0, percent: undefined, hasCards: false, words: null, mtime: 0, loaded: true }
    coursesById.set(id, course)
    cells.push({
      id,
      itemId: String(course.id || course.name),
      kind: 'course',
      title: name,
      subtitle: subtitles.join(' · ') || '课程',
      parentId: null,
      icon: 'open-book',
      course,
    })
  }

  // 分组的平均进度：组里每一格都有进度时取平均
  const groupPercent = new Map()
  for (const cell of cells) {
    if (cell.kind !== 'group') continue
    const percents = cells.filter(c => c.parentId === cell.id).map(c => summaries[c.id]?.percent)
    if (percents.length > 0 && percents.every(p => p !== undefined)) {
      groupPercent.set(cell.id, percents.reduce((sum, p) => sum + p, 0) / percents.length)
    }
  }
  for (const [gid, percent] of groupPercent) summaries[gid] = { kind: 'group', percent, total: 0, hasCards: false }

  return {
    cells,
    summaries,
    groups,
    arcs: buildArcs(notes, notesByPath, titleIndex),
    notesByPath,
    cardsByPath,
    coursesById,
    empty: cells.length === 0,
    noteCount: notes.length,
    cardCount: cardItems.length,
  }
}