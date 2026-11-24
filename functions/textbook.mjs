const MAX_BOOKS = 24
const MAX_TEXT = 400000
const MAX_CHAPTERS = 80
const MAX_CHAPTER_CHARS = 30000
const MAX_CONCEPTS = 8

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const idOf = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

function conceptNames(chapterTitle, body) {
  const names = new Set()
  const heading = text(chapterTitle, 80)
  if (heading) names.add(heading)
  const terms = String(body || '').match(/[\u4e00-\u9fff]{2,8}(?=是|指|称为|定义为|表示)|[A-Z][A-Za-z0-9 -]{2,30}(?=\s+is\b|\s+refers\b)/g) || []
  for (const term of terms) {
    const clean = text(term, 60)
    if (clean.length >= 2) names.add(clean)
    if (names.size >= MAX_CONCEPTS) break
  }
  return [...names].slice(0, MAX_CONCEPTS)
}

function splitChapters(source) {
  const raw = String(source || '').slice(0, MAX_TEXT)
  const headingPattern = /^(#{1,3})\s+(.+)$/gm
  const matches = [...raw.matchAll(headingPattern)]
  const chapters = []
  if (matches.length >= 2) {
    for (let index = 0; index < matches.length; index += 1) {
      const start = matches[index].index + matches[index][0].length
      const end = index + 1 < matches.length ? matches[index + 1].index : raw.length
      const body = raw.slice(start, end).trim()
      if (!body) continue
      chapters.push({ title: text(matches[index][2], 160), body })
      if (chapters.length >= MAX_CHAPTERS) break
    }
    return chapters
  }
  const paragraphs = raw.split(/\n{2,}/).map((item) => item.trim()).filter(Boolean)
  let buffer = ''
  let part = 1
  for (const paragraph of paragraphs) {
    if ((buffer + paragraph).length > 8000 && buffer) {
      chapters.push({ title: `第 ${part} 节`, body: buffer })
      buffer = ''
      part += 1
      if (chapters.length >= MAX_CHAPTERS) break
    }
    buffer = buffer ? `${buffer}\n\n${paragraph}` : paragraph
  }
  if (buffer && chapters.length < MAX_CHAPTERS) chapters.push({ title: `第 ${part} 节`, body: buffer })
  return chapters
}

export function normalizeTextbook(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const books = (Array.isArray(raw.books) ? raw.books : []).slice(-MAX_BOOKS).map((book) => ({
    id: text(book?.id, 80),
    title: text(book?.title, 160),
    createdAt: text(book?.createdAt, 40),
    chapterCount: Number(book?.chapterCount) || 0,
    chapters: (Array.isArray(book?.chapters) ? book.chapters : []).slice(0, MAX_CHAPTERS).map((chapter) => ({
      id: text(chapter?.id, 80),
      title: text(chapter?.title, 160),
      body: String(chapter?.body || '').slice(0, MAX_CHAPTER_CHARS),
      concepts: (Array.isArray(chapter?.concepts) ? chapter.concepts : []).slice(0, MAX_CONCEPTS).map((concept) => text(concept, 80)).filter(Boolean),
    })).filter((chapter) => chapter.id && chapter.title),
  })).filter((book) => book.id && book.title)
  return { version: 1, books }
}

export function ingestTextbook(input, { title = '', text: source = '', now = () => Date.now() } = {}) {
  const doc = normalizeTextbook(input)
  const name = text(title, 160) || '未命名课本'
  const content = String(source || '').trim()
  if (content.length < 200) {
    throw Object.assign(new Error('课本正文太短，至少需要 200 个字符'), { statusCode: 400, code: 'TEXTBOOK_TOO_SHORT' })
  }
  const parts = splitChapters(content)
  if (!parts.length) {
    throw Object.assign(new Error('没有识别到可讲解的章节'), { statusCode: 400, code: 'TEXTBOOK_EMPTY' })
  }
  const at = new Date(now()).toISOString()
  const book = {
    id: idOf('book'),
    title: name,
    createdAt: at,
    chapterCount: parts.length,
    chapters: parts.map((part, index) => ({
      id: idOf(`ch${index + 1}`),
      title: part.title,
      body: text(part.body, MAX_CHAPTER_CHARS),
      concepts: conceptNames(part.title, part.body),
    })),
  }
  const next = normalizeTextbook({ books: [...doc.books, book] })
  return { doc: next, book: publicBook(book, { includeBody: false }) }
}

function publicBook(book, { includeBody = false } = {}) {
  return {
    id: book.id,
    title: book.title,
    createdAt: book.createdAt,
    chapterCount: book.chapters.length,
    chapters: book.chapters.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      chars: chapter.body.length,
      concepts: chapter.concepts,
      ...(includeBody ? { body: chapter.body } : {}),
    })),
  }
}

export function listTextbooks(input) {
  return normalizeTextbook(input).books.map((book) => publicBook(book))
}

export function textbookChapter(input, { bookId, chapterId } = {}) {
  const book = normalizeTextbook(input).books.find((item) => item.id === String(bookId || ''))
  if (!book) throw Object.assign(new Error('课本不存在'), { statusCode: 404, code: 'TEXTBOOK_NOT_FOUND' })
  const chapter = book.chapters.find((item) => item.id === String(chapterId || ''))
  if (!chapter) throw Object.assign(new Error('章节不存在'), { statusCode: 404, code: 'CHAPTER_NOT_FOUND' })
  return { book: publicBook(book, { includeBody: false }), chapter: { ...chapter, bookId: book.id } }
}

export function removeTextbook(input, bookId) {
  const doc = normalizeTextbook(input)
  const next = { ...doc, books: doc.books.filter((book) => book.id !== String(bookId || '')) }
  return { doc: next, removed: next.books.length !== doc.books.length }
}