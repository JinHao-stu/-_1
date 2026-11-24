import assert from 'node:assert/strict'
import test from 'node:test'
import { ingestTextbook, listTextbooks, normalizeTextbook, removeTextbook, textbookChapter } from '../functions/textbook.mjs'

const body = (label) => `${label}的定义是理解本章的起点。${'这一节解释了条件、步骤与边界。'.repeat(20)}`

test('textbook ingestion splits markdown headings into ordered chapters', () => {
  const source = `# 第一章 极限\n\n${body('极限')}\n\n## 1.1 数列\n\n${body('数列')}\n\n# 第二章 导数\n\n${body('导数')}`
  const { doc, book } = ingestTextbook(null, { title: '高等数学', text: source })
  assert.equal(book.title, '高等数学')
  assert.equal(book.chapterCount, 3)
  assert.deepEqual(book.chapters.map((chapter) => chapter.title), ['第一章 极限', '1.1 数列', '第二章 导数'])
  assert.equal('body' in book.chapters[0], false)
  assert.equal(doc.books.length, 1)
  assert.equal(listTextbooks(doc)[0].chapterCount, 3)
})

test('textbook chapters are retrievable with body and concepts', () => {
  const { doc, book } = ingestTextbook(null, { title: '线代', text: `# 向量空间\n\n${body('向量空间')}` })
  const chapter = textbookChapter(doc, { bookId: book.id, chapterId: book.chapters[0].id })
  assert.equal(chapter.book.id, book.id)
  assert.match(chapter.chapter.body, /向量空间/)
  assert.equal(chapter.chapter.concepts.length > 0, true)
})

test('textbook ingestion rejects short or empty input and deletion is bounded', () => {
  assert.throws(() => ingestTextbook(null, { title: 'x', text: '短' }), /太短/)
  const { doc, book } = ingestTextbook(null, { title: 'ok', text: `# A\n\n${body('A')}` })
  const removed = removeTextbook(doc, book.id)
  assert.equal(removed.removed, true)
  assert.equal(removed.doc.books.length, 0)
  assert.equal(removeTextbook(doc, 'missing').removed, false)
  assert.deepEqual(normalizeTextbook({ books: 'bad' }).books, [])
})

test('plain text without headings is chunked into bounded sections', () => {
  const paragraphs = Array.from({ length: 12 }, (_, index) => `第 ${index + 1} 段：${'课程表与实验步骤。'.repeat(80)}`)
  const { book } = ingestTextbook(null, { title: '讲义', text: paragraphs.join('\n\n') })
  assert.equal(book.chapterCount > 1, true)
  assert.equal(book.chapters.length <= 80, true)
  assert.match(book.chapters[0].title, /第 1 节/)
})