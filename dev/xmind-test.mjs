import assert from 'node:assert/strict'
import test from 'node:test'
import { parseXmindFile, xmindJsonToGraph } from '../app/src/lib/xmind.js'

function storedZip(files) {
  const chunks = []
  const central = []
  let offset = 0
  for (const [name, text] of files) {
    const nameBytes = Buffer.from(name)
    const data = Buffer.from(text)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    chunks.push(local, nameBytes, data)
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4)
    dir.writeUInt16LE(20, 6)
    dir.writeUInt32LE(data.length, 20)
    dir.writeUInt32LE(data.length, 24)
    dir.writeUInt16LE(nameBytes.length, 28)
    dir.writeUInt32LE(offset, 42)
    central.push(dir, nameBytes)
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

test('XMind JSON topics become a bounded tree', () => {
  const graph = xmindJsonToGraph([{
    title: '课程', rootTopic: { title: '根主题', children: { attached: [{ title: '分支 A', children: { attached: [{ title: '叶子' }] } }, { title: '分支 B' }] } },
  }])
  assert.deepEqual(graph.nodes.map((node) => node.title), ['根主题', '分支 A', '分支 B', '叶子'])
  assert.equal(graph.edges.length, 3)
  assert.equal(graph.sheetTitle, '课程')
})

test('XMind file parsing reads content.json from a zip and rejects invalid files', async () => {
  const zip = storedZip([['content.json', JSON.stringify([{ title: 'Sheet', rootTopic: { title: '中心', children: { attached: [{ title: '子' }] } } }])]])
  const parsed = await parseXmindFile(new File([zip], 'map.xmind'))
  assert.deepEqual(parsed.nodes.map((node) => node.title), ['中心', '子'])
  await assert.rejects(() => parseXmindFile(new File([new Uint8Array([1, 2, 3])], 'bad.xmind')), /XMind/)
})