export const MAX_ASSET_BYTES = 8 * 1024 * 1024
export const TYPES = Object.freeze({
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
  csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json',
  html: 'text/html', htm: 'text/html',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
})
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'html', 'htm'])

export function assetError(message, statusCode = 400, code = 'INVALID_ASSET') {
  return Object.assign(new Error(message), { statusCode, code })
}

function safeName(value) {
  let name = String(value || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!name || name === '.' || name === '..') throw assetError('缺少有效的文件名')
  return name.slice(0, 255)
}

function byteLengthOfBase64(value) {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  return Math.floor(value.length * 3 / 4) - padding
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw assetError('原文 base64 编码无效')
  }
  const decoded = atob(value)
  const bytes = Uint8Array.from(decoded, (character) => character.codePointAt(0))
  if (!bytes.length) throw assetError('原文不能为空')
  if (bytes.length > MAX_ASSET_BYTES || byteLengthOfBase64(value) > MAX_ASSET_BYTES) {
    throw assetError('原文不能超过 8 MiB', 413, 'ASSET_TOO_LARGE')
  }
  return bytes
}

function encodeBase64(bytes) {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

function startsWith(bytes, signature, offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value)
}

function bytesInclude(bytes, needle, from = 0) {
  for (let index = from; index + needle.length <= bytes.length; index += 1) {
    if (needle.every((value, offset) => bytes[index + offset] === value)) return true
  }
  return false
}

function validateSignature(bytes, extension) {
  if (extension === 'pdf' && !bytesInclude(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d], 0)) {
    throw assetError('PDF 文件签名无效')
  }
  if (extension === 'docx') {
    if (!startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || !bytesInclude(bytes, [...'word/document.xml'].map((character) => character.codePointAt(0)))) {
      throw assetError('DOCX 文件签名或内容无效')
    }
  }
  if (extension === 'png' && !startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    throw assetError('PNG 文件签名无效')
  }
  if ((extension === 'jpg' || extension === 'jpeg') && !startsWith(bytes, [0xff, 0xd8, 0xff])) {
    throw assetError('JPEG 文件签名无效')
  }
  if (extension === 'webp' && (!startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) || !startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))) {
    throw assetError('WebP 文件签名无效')
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) throw assetError('不支持的文本编码，请另存为 UTF-8')
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw assetError('文本必须是有效的 UTF-8') }
    if (bytes.includes(0)) throw assetError('文本包含不可执行的空字节')
    const head = new TextDecoder().decode(bytes.subarray(0, Math.min(8, bytes.length)))
    if (head.startsWith('#!') || /^MZ/.test(head)) throw assetError('不接受可执行内容')
  }
}

export async function createHash(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function normalizeAssetInput(body) {
  if (!body || typeof body !== 'object') throw assetError('缺少原文内容')
  const name = safeName(body.name)
  const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : ''
  const type = TYPES[extension]
  if (!type) throw assetError('仅支持 PDF、DOCX、Markdown、文本和 PNG/JPG/WebP 图片', 415, 'ASSET_TYPE_NOT_ALLOWED')
  if (body.type !== type) throw assetError('文件扩展名与 MIME 类型不匹配')
  const bytes = decodeBase64(body.data)
  validateSignature(bytes, extension)
  const hash = await createHash(bytes)
  if (encodeBase64(bytes) !== body.data) throw assetError('原文 base64 编码无效')
  return {
    bytes,
    asset: { id: `sha256-${hash}`, name, type, size: bytes.length, hash, createdAt: new Date().toISOString() },
  }
}

function publicAsset(record, includeData = false) {
  return {
    id: record.id, name: record.name, type: record.type, size: record.size,
    hash: record.hash, createdAt: record.createdAt,
    ...(includeData ? { data: record.data } : {}),
  }
}

export async function validateStoredRecord(record, ownerId, id) {
  if (!record || record.ownerId !== ownerId || record.id !== id || typeof record.data !== 'string') {
    throw assetError('资产不存在', 404, 'ASSET_NOT_FOUND')
  }
  const bytes = decodeBase64(record.data)
  const hash = await createHash(bytes)
  if (bytes.length !== record.size || hash !== record.hash || record.id !== `sha256-${record.hash}`) {
    throw assetError('资产存储已损坏，请重新导入原文', 503, 'ASSET_STORE_CORRUPT')
  }
  const extension = String(record.name).split('.').pop().toLowerCase()
  if (TYPES[extension] !== record.type) throw assetError('资产存储已损坏，请重新导入原文', 503, 'ASSET_STORE_CORRUPT')
  validateSignature(bytes, extension)
  return bytes
}

export function createCloudAssetStore({ db, readDoc, writeDoc }) {
  const keyFor = (id) => `asset-${id}`

  async function put(ownerId, body, expectedId) {
    if (!ownerId) throw assetError('需要登录', 401, 'LOGIN_REQUIRED')
    const { asset } = await normalizeAssetInput(body)
    if (expectedId && expectedId !== asset.id) throw assetError('资产 ID 与原始内容哈希不匹配', 409, 'ASSET_ID_MISMATCH')
    const key = keyFor(asset.id)
    const existing = await readDoc(db, ownerId, key)
    if (existing != null) {
      if (existing.ownerId !== ownerId || existing.id !== asset.id) {
        throw assetError('资产存储已损坏，请重新导入原文', 503, 'ASSET_STORE_CORRUPT')
      }
      await validateStoredRecord(existing, ownerId, asset.id)
      return { asset: publicAsset(existing) }
    }
    // Content-derived keys and insert-if-absent make retries idempotent. A racing
    // identical write has exactly the same bytes; never overwrite another record.
    await writeDoc(db, ownerId, key, { ...asset, ownerId, data: body.data })
    const saved = await readDoc(db, ownerId, key)
    await validateStoredRecord(saved, ownerId, asset.id)
    return { asset: publicAsset(saved) }
  }

  async function get(ownerId, id) {
    if (!ownerId) throw assetError('需要登录', 401, 'LOGIN_REQUIRED')
    if (typeof id !== 'string' || !/^sha256-[a-f0-9]{64}$/.test(id)) {
      throw assetError('资产不存在', 404, 'ASSET_NOT_FOUND')
    }
    const record = await readDoc(db, ownerId, keyFor(id))
    if (!record || record.ownerId !== ownerId) throw assetError('资产不存在', 404, 'ASSET_NOT_FOUND')
    await validateStoredRecord(record, ownerId, id)
    return { asset: publicAsset(record, true) }
  }

  return { put, get }
}
