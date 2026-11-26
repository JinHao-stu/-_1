import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildVideoNoteMarkdown,
  buildVideoStudyPlan,
  collectImportedVideos,
  extractCandidates,
  parseVideoNoteContent,
} from '../app/src/lib/plan-import.js'
import { parseDocumentFile } from '../app/src/lib/parse-file.js'

const encoder = new TextEncoder()

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function zipStore(files) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name)
    const data = encoder.encode(content)
    const crc = crc32(data)
    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0, true)
    lv.setUint16(8, 0, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    localParts.push(local, data)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0, true)
    cv.setUint16(10, 0, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centralParts.push(central)
    offset += local.length + data.length
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, centralParts.length, true)
  ev.setUint16(10, centralParts.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  const all = [...localParts, ...centralParts, eocd]
  const size = all.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(size)
  let cursor = 0
  for (const part of all) { result.set(part, cursor); cursor += part.length }
  return result
}

function fakeFile(name, bytes, type = '') {
  const data = typeof bytes === 'string' ? encoder.encode(bytes) : bytes
  return {
    name,
    type,
    size: data.byteLength,
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    text: async () => new TextDecoder().decode(data),
  }
}

test('EPUB is read from its OPF spine and becomes chaptered text', async () => {
  const epub = zipStore({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/content.opf': '<?xml version="1.0"?><package><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
    'OEBPS/ch1.xhtml': '<html><body><h1>第一章 极限</h1><p>数列极限的第一定义。</p></body></html>',
    'OEBPS/ch2.xhtml': '<html><body><h1>第二章 导数</h1><p>导数描述瞬时变化率。</p></body></html>',
  })
  const parsed = await parseDocumentFile(fakeFile('高等数学.epub', epub, 'application/epub+zip'))
  assert.equal(parsed.kind, 'epub')
  assert.equal(parsed.pages, 2)
  assert.match(parsed.text, /第一章 极限/)
  assert.match(parsed.text, /导数描述瞬时变化率/)
})

test('XLSX reads workbook sheet names, shared strings and numeric cells', async () => {
  const xlsx = zipStore({
    'xl/workbook.xml': '<?xml version="1.0"?><workbook><sheets><sheet name="成绩表" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="worksheet"/></Relationships>',
    'xl/sharedStrings.xml': '<?xml version="1.0"?><sst><si><t>高等数学</t></si><si><t>95</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>物理</t></is></c><c r="B2"><v>88</v></c></row></sheetData></worksheet>',
  })
  const parsed = await parseDocumentFile(fakeFile('成绩.xlsx', xlsx, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
  assert.equal(parsed.kind, 'xlsx')
  assert.match(parsed.text, /成绩表/)
  assert.match(parsed.text, /高等数学\t95/)
  assert.match(parsed.text, /物理\t88/)
})

test('ZIP is listed instead of silently failing, with actionable entries', async () => {
  const zip = zipStore({ 'lecture/notes.md': '# 笔记', 'lecture/slides.pptx': 'fake', 'images/a.png': 'fake' })
  const parsed = await parseDocumentFile(fakeFile('资料包.zip', zip, 'application/zip'))
  assert.equal(parsed.kind, 'zip')
  assert.equal(parsed.archiveEntries.length, 3)
  assert.match(parsed.text, /共 3 个文件/)
  assert.match(parsed.text, /请解压后逐个导入/)
})

test('SRT/VTT text is readable through the bounded text fallback', async () => {
  const parsed = await parseDocumentFile(fakeFile('lecture.srt', '1\n00:00:01,000 --> 00:00:03,000\n待办：复习第一讲\n'))
  assert.equal(parsed.kind, 'text')
  assert.equal(parsed.textFallback, true)
  assert.match(parsed.text, /复习第一讲/)
})

test('video study plan uses real subtitle timestamps and 3-5 questions', async () => {
  const source = {
    type: 'url',
    url: 'https://www.bilibili.com/video/BV1xx411c7mD',
    finalUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
    title: '线性代数第一讲',
    text: '[00:10] 今天讲向量空间。\n[02:30] 先看基的定义。\n[05:00] 例子：R^3 的标准基。',
    media: {
      platform: 'bilibili',
      canonicalUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
      title: '线性代数第一讲',
      durationSeconds: 600,
      transcriptAvailable: true,
      transcriptLines: [
        { start: 10, text: '今天讲向量空间。' },
        { start: 150, text: '先看基的定义。' },
        { start: 300, text: '例子：R^3 的标准基。' },
      ],
      description: '向量空间与基',
    },
  }
  const { plan, tasks } = await buildVideoStudyPlan(source)
  assert.equal(plan.transcriptAvailable, true)
  assert.ok(plan.chapters.length >= 1)
  assert.ok(plan.chapters.every((chapter) => /^\d+:\d{2}$/.test(chapter.start)))
  assert.ok(plan.checkpoints.every((checkpoint) => /^\d+:\d{2}$/.test(checkpoint.time)))
  assert.ok(plan.questions.length >= 3 && plan.questions.length <= 5)
  assert.equal(tasks.length, 2)
  assert.match(tasks[0].text, /观看/)
})

test('video without subtitles never fabricates timestamps, even if AI returns them', async () => {
  const source = {
    type: 'url',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    title: '公开课',
    text: '视频标题：公开课\n字幕：未获取。',
    media: {
      platform: 'youtube',
      canonicalUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
      title: '公开课',
      transcriptAvailable: false,
      transcriptLines: [],
      description: '一次公开课',
    },
  }
  const { plan } = await buildVideoStudyPlan(source, {
    useAI: true,
    aiJson: async () => ({
      json: {
        summary: '基于简介的摘要',
        chapters: [{ title: '开头', start: '00:30' }, { title: '结论', start: '10:00' }],
        checkpoints: [{ time: '02:00', question: '这里讲了什么？' }],
        questions: ['问题一？', '问题二？', '问题三？'],
      },
    }),
  })
  assert.equal(plan.transcriptAvailable, false)
  assert.deepEqual(plan.chapters.map((chapter) => chapter.start), ['', ''])
  assert.deepEqual(plan.checkpoints.map((checkpoint) => checkpoint.time), [''])
  assert.equal(plan.questions.length, 3)
})

test('video candidates carry a study plan that survives preview and note round-trip', async () => {
  const source = {
    type: 'url',
    url: 'https://www.bilibili.com/video/BV1xx411c7mD',
    finalUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
    title: '数据结构',
    text: '[00:10] 栈是后进先出。',
    media: {
      platform: 'bilibili',
      canonicalUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
      title: '数据结构',
      durationSeconds: 120,
      transcriptAvailable: true,
      transcriptLines: [{ start: 10, text: '栈是后进先出。' }],
    },
  }
  const items = await extractCandidates(source, { useAI: false })
  assert.equal(items[0].kind, 'todo')
  assert.ok(items[0].videoPlan)
  assert.equal(items[0].sourceUrl, source.url)
  const markdown = buildVideoNoteMarkdown(items[0].videoPlan)
  const parsed = parseVideoNoteContent(markdown)
  assert.equal(parsed.title, '数据结构')
  assert.equal(parsed.transcriptAvailable, true)
  assert.match(parsed.summary, /字幕|栈/)
  const videos = collectImportedVideos([{ path: '视频伴学/数据结构.md', folder: '视频伴学', content: markdown }])
  assert.equal(videos.length, 1)
  assert.equal(videos[0].sourceUrl, source.url)
})