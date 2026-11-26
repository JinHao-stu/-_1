import { uniqueId } from './mindmap.js'

const MAX_XMIND_BYTES = 20 * 1024 * 1024
const MAX_NODES = 600

function zipEntries(buffer) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是有效的 XMind 文件（缺少 ZIP 目录）')
  const count = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)
  const entries = new Map()
  const decoder = new TextDecoder()
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break
    const method = view.getUint16(offset + 10, true)
    const compressed = view.getUint32(offset + 20, true)
    const nameLen = view.getUint16(offset + 28, true)
    const extraLen = view.getUint16(offset + 30, true)
    const commentLen = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen))
    entries.set(name, { method, compressed, localOffset })
    offset += 46 + nameLen + extraLen + commentLen
  }
  return { bytes, view, entries }
}

async function readEntry(zip, name) {
  const entry = zip.entries.get(name)
  if (!entry) return ''
  const local = entry.localOffset
  if (local + 30 > zip.bytes.length || zip.view.getUint32(local, true) !== 0x04034b50) return ''
  const nameLen = zip.view.getUint16(local + 26, true)
  const extraLen = zip.view.getUint16(local + 28, true)
  const start = local + 30 + nameLen + extraLen
  const data = zip.bytes.subarray(start, start + entry.compressed)
  if (entry.method === 0) return new TextDecoder().decode(data)
  if (entry.method !== 8) throw new Error('XMind 使用了不支持的压缩方式')
  if (typeof DecompressionStream !== 'function') throw new Error('当前浏览器不支持解压 XMind，请导出为 Markdown 再导入')
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const out = await new Response(stream).arrayBuffer()
  return new TextDecoder().decode(new Uint8Array(out))
}

function childTopics(topic) {
  const children = topic?.children
  if (!children) return []
  if (Array.isArray(children)) return children.flatMap((group) => group?.topics || [])
  return (children.attached || []).concat(children.detached || [], children.summary || [])
}

function cleanTitle(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, '&')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 160)
}

export function xmindJsonToGraph(parsed) {
  const sheets = Array.isArray(parsed) ? parsed : (parsed?.sheets || [])
  const nodes = []
  const edges = []
  const queue = []
  let truncated = false
  const first = sheets.find((sheet) => sheet?.rootTopic)
  if (!first) throw new Error('XMind 中没有找到主题')
  const push = (topic, parentId = '') => {
    const title = cleanTitle(topic?.title)
    if (!title) return null
    if (nodes.length >= MAX_NODES) { truncated = true; return null }
    const id = uniqueId('xm')
    nodes.push({ id, title, body: '', kind: 'text' })
    if (parentId) edges.push({ id: uniqueId('xm_edge'), from: parentId, to: id, type: 'prerequisite', bidirectional: false })
    queue.push({ topic, id })
    return id
  }
  push(first.rootTopic)
  while (queue.length) {
    const { topic, id } = queue.shift()
    for (const child of childTopics(topic)) {
      if (nodes.length >= MAX_NODES) { truncated = true; break }
      push(child, id)
    }
    if (truncated) break
  }
  return { nodes, edges, truncated, sheetTitle: String(first.title || first.rootTopic?.title || '').slice(0, 160) }
}

// XML 回退路径：按 <topic> 开闭标签用栈解析，保留父子层级，而不是把所有标题平铺到根下。
function xmindXmlToGraph(xml) {
  const nodes = []
  const edges = []
  const byId = new Map()
  const stack = []
  let truncated = false
  const tokenRe = /<(\/?)topic\b[^>]*>|<title>([\s\S]*?)<\/title>/giu
  let match
  while ((match = tokenRe.exec(String(xml || '')))) {
    if (match[0].startsWith('</topic')) {
      stack.pop()
      continue
    }
    if (match[0].startsWith('<topic')) {
      if (nodes.length >= MAX_NODES) { truncated = true; break }
      const id = uniqueId('xm')
      const node = { id, title: '', body: '', kind: 'text' }
      const parentId = stack.at(-1) || ''
      nodes.push(node)
      byId.set(id, node)
      if (parentId) edges.push({ id: uniqueId('xm_edge'), from: parentId, to: id, type: 'prerequisite', bidirectional: false })
      stack.push(id)
      continue
    }
    if (match[2] !== undefined) {
      const id = stack.at(-1)
      const node = id ? byId.get(id) : null
      if (node && !node.title) node.title = cleanTitle(match[2])
    }
  }
  for (const node of nodes) {
    if (!node.title) node.title = '未命名主题'
  }
  if (!nodes.length) throw new Error('XMind 中没有找到主题')
  return { nodes, edges, truncated, sheetTitle: nodes[0].title }
}

export async function parseXmindFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('无法读取 XMind 文件')
  if (file.size > MAX_XMIND_BYTES) throw new Error('XMind 文件超过 20MB')
  const zip = zipEntries(await file.arrayBuffer())
  const jsonText = await readEntry(zip, 'content.json')
  if (jsonText) return xmindJsonToGraph(JSON.parse(jsonText))
  const xml = await readEntry(zip, 'content.xml')
  if (!xml) throw new Error('这个 XMind 文件既没有 content.json 也没有 content.xml')
  return xmindXmlToGraph(xml)
}

// ---------------------------------------------------------------------------
// 写出：XMind ZEN（content.json + manifest.json + metadata.json），STORE 模式 ZIP
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function storeZip(files) {
  const encoder = new TextEncoder()
  const chunks = []
  const central = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.name)
    const data = file.data
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0, true)
    lv.setUint16(8, 0, true)
    lv.setUint16(10, 0, true)
    lv.setUint16(12, 0x21, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, 0, true)
    local.set(name, 30)
    chunks.push(local, data)
    central.push({ name, data, crc, offset })
    offset += local.length + data.length
  }
  const cdStart = offset
  let cdSize = 0
  for (const file of central) {
    const entry = new Uint8Array(46 + file.name.length)
    const cv = new DataView(entry.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x21, true)
    cv.setUint32(16, file.crc, true)
    cv.setUint32(20, file.data.length, true)
    cv.setUint32(24, file.data.length, true)
    cv.setUint16(28, file.name.length, true)
    cv.setUint32(42, file.offset, true)
    entry.set(file.name, 46)
    chunks.push(entry)
    cdSize += entry.length
  }
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, central.length, true)
  ev.setUint16(10, central.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, cdStart, true)
  chunks.push(eocd)

  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let cursor = 0
  for (const chunk of chunks) { out.set(chunk, cursor); cursor += chunk.length }
  return out
}

function topicOf(node) {
  const children = Array.isArray(node?.children) ? node.children : []
  const topic = {
    id: String(node?.id || uniqueId('xm')),
    class: 'topic',
    title: String(node?.title || '未命名主题').slice(0, 300),
  }
  if (node?.body) topic.notes = { plain: { content: String(node.body).slice(0, 8000) } }
  if (children.length) topic.children = { attached: children.map(topicOf) }
  return topic
}

/** 把已构建的导图树写成 .xmind（XMind ZEN 可打开）。 */
export function mindmapToXmind(tree, { title = 'COISLE 思维导图' } = {}) {
  if (!tree?.root) throw new Error('没有可导出的导图')
  const encoder = new TextEncoder()
  const sheetTitle = String(tree.root.title || title).slice(0, 160)
  const content = [{
    id: uniqueId('sheet'),
    class: 'sheet',
    title: sheetTitle,
    rootTopic: topicOf(tree.root),
  }]
  const manifest = { 'file-entries': { 'content.json': {}, 'metadata.json': {} } }
  const metadata = { creator: { name: 'COISLE', version: '5.70.0' } }
  return storeZip([
    { name: 'content.json', data: encoder.encode(JSON.stringify(content)) },
    { name: 'metadata.json', data: encoder.encode(JSON.stringify(metadata)) },
    { name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest)) },
  ])
}