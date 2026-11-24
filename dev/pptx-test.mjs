import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePptx, slideXmlToText } from '../app/src/lib/parse-file.js'

function storedZip(files) {
  const chunks = []
  const central = []
  let offset = 0
  const encoder = new TextEncoder()
  for (const [name, text] of files) {
    const nameBytes = encoder.encode(name)
    const data = encoder.encode(text)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, Buffer.from(nameBytes), Buffer.from(data))
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4)
    dir.writeUInt16LE(20, 6)
    dir.writeUInt16LE(0, 8)
    dir.writeUInt16LE(0, 10)
    dir.writeUInt32LE(0, 16)
    dir.writeUInt32LE(data.length, 20)
    dir.writeUInt32LE(data.length, 24)
    dir.writeUInt16LE(nameBytes.length, 28)
    dir.writeUInt32LE(offset, 42)
    central.push(dir, Buffer.from(nameBytes))
    offset += 30 + nameBytes.length + data.length
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...chunks, ...central, eocd]))
}

test('PPTX slide XML text is decoded with paragraph breaks', () => {
  const text = slideXmlToText('<a:p><a:r><a:t>你好 &amp; hi</a:t></a:r></a:p><a:p><a:r><a:t>Second &lt;line&gt;</a:t></a:r></a:p>')
  assert.equal(text, '你好 & hi\nSecond <line>')
})

test('PPTX parsing reads slides in numeric order and names pages', async () => {
  const zip = storedZip([
    ['ppt/slides/slide2.xml', '<a:p><a:r><a:t>第二节</a:t></a:r></a:p>'],
    ['ppt/slides/slide1.xml', '<a:p><a:r><a:t>第一节</a:t></a:r></a:p>'],
    ['ppt/presentation.xml', '<p:presentation/>'],
  ])
  const parsed = await parsePptx(new File([zip], '课程.pptx'))
  assert.equal(parsed.kind, 'pptx')
  assert.equal(parsed.pages, 2)
  assert.match(parsed.text, /## 第 1 页\n第一节/)
  assert.match(parsed.text, /## 第 2 页\n第二节/)
  assert.ok(parsed.text.indexOf('第一节') < parsed.text.indexOf('第二节'))
})

test('PPTX parsing rejects non-zip input', async () => {
  await assert.rejects(() => parsePptx(new File([new Uint8Array([1, 2, 3, 4])], 'bad.pptx')), /PPTX/)
})