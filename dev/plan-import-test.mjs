import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collectImportSources,
  degradeFileCandidate,
  degradeLinkCandidate,
  extractCandidates,
  mergeCandidates,
  parseLinkLines,
  parsePaste,
  unsupportedFileReason,
  MAX_IMPORT_CANDIDATES,
  MAX_IMPORT_FILES,
  MAX_IMPORT_LINKS,
} from '../app/src/lib/plan-import.js'
import { parseDocumentFile } from '../app/src/lib/parse-file.js'
import { importPlanItems, normalizePlan } from '../functions/plan.mjs'

const encoder = new TextEncoder()
const fakeFile = (name, content, type = 'text/plain') => ({
  name,
  type,
  size: encoder.encode(content).byteLength,
  arrayBuffer: async () => encoder.encode(content).buffer,
  text: async () => content,
})

test('legacy strict paste format still parses course, assignment and todo', () => {
  const items = parsePaste([
    '周一 08:00-09:40 高等数学 @A101',
    '作业：实验报告 截止 2026/11/28 课程：物理',
    '待办：整理错题本',
  ].join('\n'))
  assert.equal(items.length, 3)
  assert.deepEqual(items[0], { kind: 'course', name: '高等数学', weekday: 1, start: '08:00', end: '09:40', location: 'A101' })
  assert.equal(items[1].kind, 'assignment')
  assert.equal(items[1].due, '2026-11-28')
  assert.equal(items[1].course, '物理')
  assert.equal(items[2].text, '整理错题本')
})

test('unsupported formats get an actionable reason instead of "no text"', () => {
  assert.match(unsupportedFileReason('成绩.xlsx'), /CSV|PDF/)
  assert.match(unsupportedFileReason('旧讲义.doc'), /DOCX|PDF/)
  assert.match(unsupportedFileReason('archive.zip'), /解压/)
  assert.match(unsupportedFileReason('no-extension'), /无法判断/)
  assert.equal(unsupportedFileReason('课表.csv'), '')
  assert.equal(unsupportedFileReason('截图.png', 'image/png'), '')
})

test('collectImportSources parses local files, pasted text and links; failures stay explicit', async () => {
  const readLink = async (url) => {
    if (url.includes('fail')) throw new Error('页面读取失败（HTTP 500）')
    return {
      source: {
        url,
        finalUrl: url,
        title: '线性代数公开课',
        description: '课程简介',
        siteName: 'Bilibili',
        text: '作业：看完第三讲 截止 2026-12-01 课程：线性代数',
      },
    }
  }
  const { sources, skipped } = await collectImportSources({
    files: [fakeFile('课表.txt', '待办：预约图书馆')],
    text: '待办：整理笔记',
    urls: 'https://example.com/course\nnot-a-link\nhttps://example.com/fail',
  }, { readLink })

  assert.equal(sources.filter((source) => source.type === 'file').length, 1)
  assert.equal(sources.find((source) => source.type === 'file').text, '待办：预约图书馆')
  assert.equal(sources.some((source) => source.type === 'text' && source.text === '待办：整理笔记'), true)
  const link = sources.find((source) => source.url === 'https://example.com/course')
  assert.equal(link.partial, false)
  assert.equal(link.title, '线性代数公开课')
  const failed = sources.find((source) => source.url === 'https://example.com/fail')
  assert.equal(failed.partial, true)
  assert.match(failed.error, /读取失败/)
  assert.equal(skipped.some((item) => item.reason.includes('HTTP(S)')), true)
})

test('unsupported formats keep an actionable hint but no longer fail outright', async () => {
  assert.match(unsupportedFileReason('成绩.xlsx'), /CSV|PDF/)
  assert.match(unsupportedFileReason('旧讲义.doc'), /DOCX|PDF/)
  assert.match(unsupportedFileReason('archive.zip'), /解压/)
  assert.match(unsupportedFileReason('no-extension'), /无法判断/)
  assert.equal(unsupportedFileReason('课表.csv'), '')
  assert.equal(unsupportedFileReason('截图.png', 'image/png'), '')

  const { sources, skipped } = await collectImportSources({
    files: [fakeFile('成绩.xlsx', 'PK\u0003\u0004binary', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), fakeFile('课表.txt', '待办：交作业')],
  })
  assert.equal(skipped.length, 0)
  assert.equal(sources.length, 2)
  const xlsx = sources.find((source) => source.name === '成绩.xlsx')
  assert.equal(xlsx.partial, true)
  assert.match(xlsx.hint, /CSV|PDF|解压|保留文件引用/)
  assert.equal(sources.find((source) => source.name === '课表.txt').partial, false)
})

test('unknown extensions fall back to bounded UTF-8 text instead of failing', async () => {
  const file = fakeFile('讲座字幕.srt', '1\n00:00:01,000 --> 00:00:03,000\n待办：复习第一讲\n', '')
  const parsed = await parseDocumentFile(file)
  assert.ok(parsed)
  assert.equal(parsed.kind, 'text')
  assert.equal(parsed.textFallback, true)
  assert.match(parsed.text, /复习第一讲/)

  const { sources, skipped } = await collectImportSources({ files: [file] })
  assert.equal(skipped.length, 0)
  assert.equal(sources.length, 1)
  assert.equal(sources[0].type, 'file')
  assert.equal(sources[0].partial, false)
  assert.equal(sources[0].kind, 'text')
  const items = await extractCandidates(sources[0], { useAI: false })
  assert.equal(items.length, 1)
  assert.equal(items[0].kind, 'todo')
  assert.equal(items[0].text, '复习第一讲')
  assert.equal(items[0].sourceType, 'file')
})

test('binary media files keep metadata and degrade to a partial file candidate', async () => {
  const file = fakeFile('课堂录音.mp4', '\u0000\u0001binary', 'video/mp4')
  const parsed = await parseDocumentFile(file)
  assert.ok(parsed)
  assert.equal(parsed.kind, 'video')
  assert.match(parsed.text, /课堂录音\.mp4/)
  assert.equal(parsed.media.local, true)

  const { sources, skipped } = await collectImportSources({ files: [file] })
  assert.equal(skipped.length, 0)
  assert.equal(sources.length, 1)
  const source = sources[0]
  assert.equal(source.type, 'file')
  assert.equal(source.kind, 'video')
  assert.equal(source.partial, true)
  assert.equal(source.status, 'degraded')
  assert.match(source.statusReason, /转写|字幕/)

  const items = await extractCandidates(source, { useAI: false })
  assert.equal(items.length, 1)
  assert.equal(items[0].kind, 'todo')
  assert.equal(items[0].partial, true)
  assert.equal(items[0].sourceType, 'file')
  assert.equal(items[0].sourceName, '课堂录音.mp4')
  assert.match(items[0].text, /课堂录音\.mp4/)

  const direct = degradeFileCandidate(source)
  assert.equal(direct.partial, true)
  assert.match(direct.text, /课堂录音\.mp4/)
})

test('AI fallback receives file name and MIME, and failure still yields a partial todo', async () => {
  const source = {
    type: 'file',
    sourceType: 'file',
    name: '课程安排.xlsx',
    mime: 'application/vnd.ms-excel',
    hint: '.xlsx 无法在浏览器直接解析；已保留文件引用',
    text: '',
    partial: true,
  }
  let prompt = ''
  const failed = await extractCandidates(source, {
    useAI: true,
    aiJson: async (payload) => {
      prompt = `${payload.system}\n${payload.messages[0].content}`
      throw new Error('model down')
    },
  })
  assert.equal(failed.length, 1)
  assert.equal(failed[0].partial, true)
  assert.equal(failed[0].sourceType, 'file')
  assert.match(failed[0].text, /课程安排\.xlsx/)
  assert.match(prompt, /来源文件：课程安排\.xlsx（application\/vnd\.ms-excel）/)
  assert.match(prompt, /无法读取文件正文/)
  assert.match(prompt, /不要编造|留空|保留文件名/)

  const succeeded = await extractCandidates(source, {
    useAI: true,
    aiJson: async () => ({
      json: {
        items: [
          { kind: 'todo', text: '查看课程安排.xlsx' },
          { kind: 'assignment', title: '按课表准备材料', due: '2026-12-08' },
          { kind: 'course', name: '猜测的课程', weekday: 3 },
        ],
      },
    }),
  })
  // 没有正文时只保留待办，不允许把文件名推断成作业或课程。
  assert.equal(succeeded.length, 1)
  assert.equal(succeeded[0].kind, 'todo')
  assert.equal(succeeded[0].sourceName, '课程安排.xlsx')
  assert.equal(succeeded[0].partial, true)
  assert.equal('due' in succeeded[0], false)
})

test('repeated links are deduped within a batch and against already imported URLs', async () => {
  let reads = 0
  const readLink = async (url) => {
    reads += 1
    return { source: { url, finalUrl: url, title: '课程页', text: '待办：看完视频' } }
  }
  const batch = await collectImportSources({
    urls: ['https://example.com/a', 'https://example.com/a', 'https://example.com/a/'],
  }, { readLink })
  assert.equal(batch.sources.filter((source) => source.type === 'url').length, 1)
  assert.equal(reads, 1)

  const repeated = await collectImportSources(
    { urls: ['https://example.com/a/'] },
    { readLink, existingUrls: ['https://example.com/a'] },
  )
  assert.equal(repeated.sources.length, 0)
  assert.equal(reads, 1)
  assert.equal(repeated.skipped.some((item) => /已导入|重复/.test(item.reason)), true)
})

test('file and link counts are capped at 8 and 5', async () => {
  const parseFile = async (file) => ({ text: file.name, kind: 'text' })
  const readLink = async (url) => ({ source: { url, finalUrl: url, title: url, text: '待办：x' } })
  const manyFiles = Array.from({ length: 10 }, (_, i) => fakeFile(`f${i}.txt`, `待办：${i}`))
  const fileResult = await collectImportSources({ files: manyFiles }, { parseFile })
  assert.equal(fileResult.sources.length, MAX_IMPORT_FILES)
  assert.equal(fileResult.skipped.some((item) => item.reason.includes(String(MAX_IMPORT_FILES))), true)

  const manyLinks = Array.from({ length: 7 }, (_, i) => `https://example.com/${i}`)
  const linkResult = await collectImportSources({ urls: manyLinks }, { readLink })
  assert.equal(linkResult.sources.filter((source) => source.type === 'url').length, MAX_IMPORT_LINKS)
  assert.equal(linkResult.skipped.some((item) => item.reason.includes(String(MAX_IMPORT_LINKS))), true)
})

test('link parsing dedupes and reports non-URL lines', () => {
  const parsed = parseLinkLines('https://example.com/a\nhttps://example.com/a\nhttps://example.com/b\nnot-a-url')
  assert.deepEqual(parsed.urls, ['https://example.com/a', 'https://example.com/b'])
  assert.deepEqual(parsed.invalid, ['not-a-url'])
})

test('local candidates carry the sourceUrl when the source is a link', async () => {
  const source = {
    type: 'url',
    url: 'https://example.com/page',
    finalUrl: 'https://example.com/page',
    title: '课程页',
    text: '作业：第三章习题 截止 2026-12-05 课程：高数',
  }
  const items = await extractCandidates(source, { useAI: false })
  assert.equal(items.length, 1)
  assert.equal(items[0].kind, 'assignment')
  assert.equal(items[0].sourceUrl, 'https://example.com/page')
})

test('AI extraction fills sourceUrl by default and forbids fabrication in the prompt', async () => {
  let prompt = ''
  const aiJson = async (payload) => {
    prompt = `${payload.system}\n${payload.messages[0].content}`
    return {
      json: {
        items: [
          { kind: 'todo', text: '阅读讲义' },
          { kind: 'assignment', title: '提交实验', due: '2026-12-08', notes: '两页' },
          { kind: 'unknown', text: '忽略我' },
        ],
      },
    }
  }
  const items = await extractCandidates({
    type: 'url',
    url: 'https://example.com/lecture',
    finalUrl: 'https://example.com/lecture',
    title: '第三讲',
    text: '讲义正文',
  }, { useAI: true, aiJson })
  assert.deepEqual(items.map((item) => item.kind), ['todo', 'assignment'])
  assert.equal(items[0].sourceUrl, 'https://example.com/lecture')
  assert.equal(items[1].sourceUrl, 'https://example.com/lecture')
  assert.equal(items[1].note, '两页')
  assert.match(prompt, /禁止编造/)
  assert.match(prompt, /sourceUrl/)
})

test('AI failure falls back to local parsing instead of dropping the source', async () => {
  const items = await extractCandidates({ type: 'text', text: '待办：复习线代' }, {
    useAI: true,
    aiJson: async () => { throw new Error('model down') },
  })
  assert.equal(items.length, 1)
  assert.equal(items[0].text, '复习线代')
})

test('degradeLinkCandidate produces one partial candidate from title and link', async () => {
  const degraded = degradeLinkCandidate({ url: 'https://www.bilibili.com/video/BV1xx411c7mD', title: '' })
  assert.equal(degraded.kind, 'todo')
  assert.equal(degraded.partial, true)
  assert.equal(degraded.sourceUrl, 'https://www.bilibili.com/video/BV1xx411c7mD')
  assert.ok(degraded.text.length > 0)

  const withTitle = degradeLinkCandidate({ url: 'https://example.com', title: '公开课' })
  assert.equal(withTitle.text, '公开课')

  const items = await extractCandidates({ type: 'url', url: 'https://example.com/x', title: '', text: '' }, { useAI: false })
  assert.equal(items.length, 1)
  assert.equal(items[0].partial, true)
})

test('mergeCandidates dedupes by kind + sourceUrl + title and caps at 120', () => {
  const merged = mergeCandidates([
    { kind: 'todo', text: '复习线代', sourceUrl: 'https://a.example/x' },
    { kind: 'todo', text: '  复习线代 ', sourceUrl: 'https://a.example/x' },
    { kind: 'todo', text: '复习线代', sourceUrl: 'https://b.example/x' },
    { kind: 'assignment', title: '复习线代', sourceUrl: 'https://a.example/x' },
    { kind: 'bogus', text: '忽略' },
  ])
  assert.equal(merged.length, 3)

  const overflow = Array.from({ length: MAX_IMPORT_CANDIDATES + 10 }, (_, i) => ({ kind: 'todo', text: `待办 ${i}` }))
  assert.equal(mergeCandidates(overflow).length, MAX_IMPORT_CANDIDATES)
})

test('sourceUrl survives /api/plan/import normalization and stays optional for old data', () => {
  const { doc, imported } = importPlanItems(normalizePlan({}), [
    { kind: 'assignment', title: '读书笔记', course: '高数', due: '2026-12-03', sourceUrl: 'https://example.com/read' },
    { kind: 'todo', text: '复习线代', sourceUrl: 'https://example.com/review' },
    { kind: 'course', name: '高数' },
  ])
  assert.deepEqual(imported, { courses: 1, assignments: 1, todos: 1 })
  const saved = normalizePlan(JSON.parse(JSON.stringify(doc)))
  assert.equal(saved.assignments[0].sourceUrl, 'https://example.com/read')
  assert.equal(saved.todos[0].sourceUrl, 'https://example.com/review')
  assert.equal('sourceUrl' in saved.courses[0], false)

  const old = normalizePlan({ assignments: [{ title: '旧作业' }], todos: [{ text: '旧待办' }] })
  assert.equal('sourceUrl' in old.assignments[0], false)
  assert.equal('sourceUrl' in old.todos[0], false)

  const long = normalizePlan({ todos: [{ text: '长链接', sourceUrl: `https://example.com/${'a'.repeat(700)}` }] }).todos[0].sourceUrl
  assert.equal(long.length, 600)
})