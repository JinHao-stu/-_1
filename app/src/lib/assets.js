import { apiUrl } from './api.js'

export const MAX_ASSET_BYTES = 8 * 1024 * 1024
export const MAX_QUOTE_CHARS = 4000
export const MAX_ANNOTATION_NOTE_CHARS = 10000
const FILE_TYPES = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv',
  tsv: 'text/tab-separated-values', json: 'application/json', html: 'text/html', htm: 'text/html',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(value) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function assetRequest(path, options = {}) {
  let response
  try {
    response = await fetch(apiUrl(path), { credentials: 'same-origin', cache: 'no-store', ...options })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new Error('无法连接原文存储服务，请稍后重试')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401) throw new Error('需要登录后才能读取云端原文')
    throw new Error(data?.error || `原文请求失败（${response.status}）`)
  }
  if (!data?.asset) throw new Error('原文存储返回了无效数据')
  return data.asset
}

export async function fileToAssetPayload(file, knownBytes) {
  if (!file) throw new Error('无法读取原始文件')
  if (file.size > MAX_ASSET_BYTES) throw new Error('原文超过 8 MiB，无法持久化；请压缩后重新导入')
  if (!file.size) throw new Error('原始文件为空，无法持久化')
  const bytes = knownBytes || new Uint8Array(await file.arrayBuffer())
  if (bytes.byteLength !== file.size) throw new Error('读取原文时文件大小发生变化，请重试')
  const extension = String(file.name).split('.').pop().toLowerCase()
  const type = file.type || FILE_TYPES[extension]
  if (!type) throw new Error('不支持持久化该文件类型')
  return { name: file.name, type, data: bytesToBase64(bytes) }
}

export async function uploadOriginal(file, options = {}) {
  const payload = await fileToAssetPayload(file)
  return assetRequest('/api/assets', {
    method: 'PUT', signal: options.signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  })
}

/**
 * 生成的文档落库：Word/PPT/表格等产物必须是可再次打开的对象，
 * 而不是浏览器里一次性下载后就消失的 blob。
 */
export async function uploadGeneratedDocument({ name = 'COISLE 文档.docx', bytes, type, notePath = '', tags = [] }, options = {}) {
  if (!bytes?.length) throw new Error('生成的文档为空')
  if (bytes.length > MAX_ASSET_BYTES) throw new Error('文档超过 8 MiB，无法持久化')
  const extension = String(name).split('.').pop().toLowerCase()
  const mime = type || FILE_TYPES[extension]
  if (!mime) throw new Error(`暂不支持持久化 .${extension} 文档`)
  return assetRequest('/api/assets', {
    method: 'PUT', signal: options.signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, type: mime, data: bytesToBase64(new Uint8Array(bytes)), notePath, tags }),
  })
}

export async function getOriginalAsset(id, options = {}) {  if (!id) throw new Error('缺少原文资产 ID')
  const asset = await assetRequest(`/api/assets/${encodeURIComponent(id)}`, { signal: options.signal })
  const bytes = base64ToBytes(asset.data)
  if (bytes.byteLength > MAX_ASSET_BYTES || bytes.byteLength !== Number(asset.size)) throw new Error('原文数据校验失败')
  return { asset, bytes }
}

export function normalizeAssetMetadata(input) {
  const value = input && typeof input === 'object' ? input : {}
  const name = String(value.name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255)
  return {
    id: String(value.id || '').trim().slice(0, 100),
    name,
    type: String(value.type || '').slice(0, 150),
    size: Math.max(0, Number(value.size) || 0),
    hash: String(value.hash || '').trim().slice(0, 64),
    createdAt: value.createdAt || '',
  }
}

function yamlString(value) {
  return JSON.stringify(String(value || '')).replace(/[\u0000-\u001f\u007f]/g, '')
}

export function withSourceFrontmatter(content, asset) {
  const meta = normalizeAssetMetadata(asset)
  if (!meta.id || !meta.name || !meta.type) return String(content || '')
  const lines = [
    `asset_id: ${meta.id}`,
    `source_name: ${yamlString(meta.name)}`,
    `source_type: ${meta.type}`,
    `source_size: ${meta.size}`,
    `source_hash: ${meta.hash}`,
  ]
  const source = String(content || '')
  const end = source.startsWith('---') ? source.indexOf('\n---', 3) : -1
  if (end !== -1) {
    const existing = source.slice(0, end)
      .replace(/^asset_id:.*$/m, '')
      .replace(/^source_(?:name|type|size|hash):.*$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
    return `${existing.trimEnd()}\n${lines.join('\n')}${source.slice(end)}`
  }
  return `---\n${lines.join('\n')}\n---\n\n${source}`
}

function boundedText(value, max, label) {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label}不能为空`)
  if (text.length > max) throw new Error(`${label}不能超过 ${max} 个字符`)
  return text
}

function escapeAnnotationMarkdown(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/([`*_{}\[\]()#+\-.!|>])/g, '\\$1')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/&/g, '&amp;')
    .replace(/\r?\n/g, '  \n')
    .trim()
}

export function appendSourceAnnotation(content, { assetId, page, quote, note, timestamp = new Date().toISOString() }) {
  const id = String(assetId || '').trim()
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(id)) throw new Error('原文资产 ID 无效')
  const pageNumber = Number(page)
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 100000) throw new Error('页码无效')
  const quotation = boundedText(quote, MAX_QUOTE_CHARS, '引用')
  const annotation = boundedText(note, MAX_ANNOTATION_NOTE_CHARS, '笔记')
  const time = new Date(timestamp)
  if (!Number.isFinite(time.getTime())) throw new Error('标注时间无效')
  const base = String(content || '').replace(/\s+$/, '')
  return `${base}${base ? '\n\n' : ''}## 原文标注 · 第 ${pageNumber} 页\n\n- 时间：${time.toISOString()}\n- 原文资产：${id}\n\n> ${escapeAnnotationMarkdown(quotation)}\n\n**我的笔记：** ${escapeAnnotationMarkdown(annotation)}\n`
}
