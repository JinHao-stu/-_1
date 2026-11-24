'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const MAX_ASSET_BYTES = 8 * 1024 * 1024
const TYPES = Object.freeze({
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
  csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json',
  html: 'text/html', htm: 'text/html',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
})
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'html', 'htm'])

function assetError(message, statusCode = 400, code = 'INVALID_ASSET') {
  return Object.assign(new Error(message), { statusCode, code })
}

function createHash(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

function safeName(value) {
  let name = String(value || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!name || name === '.' || name === '..') throw assetError('缺少有效的文件名')
  name = name.slice(0, 255)
  return name
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_ASSET_BYTES / 3) * 4 + 4) {
    throw assetError('原文为空或超过 8 MiB', 413, 'ASSET_TOO_LARGE')
  }
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw assetError('原文 base64 编码无效')
  const bytes = Buffer.from(value, 'base64')
  if (!bytes.length) throw assetError('原文不能为空')
  if (bytes.length > MAX_ASSET_BYTES) throw assetError('原文不能超过 8 MiB', 413, 'ASSET_TOO_LARGE')
  if (bytes.toString('base64') !== value) throw assetError('原文 base64 编码无效')
  return bytes
}

function startsWith(bytes, signature, offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value)
}

function validateSignature(bytes, extension) {
  if (extension === 'pdf' && !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    throw assetError('PDF 文件签名无效')
  }
  if (extension === 'docx') {
    if (!startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || !bytes.includes(Buffer.from('word/document.xml'))) {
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
    const head = bytes.subarray(0, 8).toString('utf8')
    if (head.startsWith('#!') || /^MZ/.test(head)) throw assetError('不接受可执行内容')
  }
}

function normalizeAssetInput(body) {
  if (!body || typeof body !== 'object') throw assetError('缺少原文内容')
  const name = safeName(body.name)
  const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : ''
  const type = TYPES[extension]
  if (!type) throw assetError('仅支持 PDF、DOCX、Markdown、文本和 PNG/JPG/WebP 图片', 415, 'ASSET_TYPE_NOT_ALLOWED')
  if (body.type !== type) throw assetError('文件扩展名与 MIME 类型不匹配')
  const bytes = decodeBase64(body.data)
  validateSignature(bytes, extension)
  const hash = createHash(bytes)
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

function normalizeOwner(ownerId) {
  const owner = String(ownerId || '').trim()
  if (!owner || owner.length > 200) throw assetError('无效的资产所有者', 401, 'LOGIN_REQUIRED')
  return owner
}

function validateStoredRecord(record, ownerId, id) {
  if (!record || record.ownerId !== ownerId || record.id !== id || typeof record.data !== 'string') {
    throw assetError('资产不存在', 404, 'ASSET_NOT_FOUND')
  }
  const bytes = decodeBase64(record.data)
  if (bytes.length !== record.size || createHash(bytes) !== record.hash || record.id !== `sha256-${record.hash}`) {
    throw assetError('资产存储已损坏，请重新导入原文', 503, 'ASSET_STORE_CORRUPT')
  }
  const extension = String(record.name).split('.').pop().toLowerCase()
  if (TYPES[extension] !== record.type) throw assetError('资产存储已损坏，请重新导入原文', 503, 'ASSET_STORE_CORRUPT')
  validateSignature(bytes, extension)
  return bytes
}

function createLocalAssetStore({ dataDir } = {}) {
  if (!dataDir) throw new Error('dataDir is required')
  const directory = path.join(dataDir, 'assets')
  const target = path.join(directory, 'assets.json')

  function readStore() {
    if (!fs.existsSync(target)) return { version: 1, assets: {} }
    let store
    try { store = JSON.parse(fs.readFileSync(target, 'utf8')) } catch {
      throw assetError('本地资产库已损坏，拒绝覆盖；请从备份恢复', 503, 'ASSET_STORE_CORRUPT')
    }
    if (store?.version !== 1 || !store.assets || typeof store.assets !== 'object' || Array.isArray(store.assets)) {
      throw assetError('本地资产库格式已损坏，拒绝覆盖', 503, 'ASSET_STORE_CORRUPT')
    }
    return store
  }

  function put(ownerId, body, expectedId) {
    const owner = normalizeOwner(ownerId)
    const store = readStore()
    const { asset } = normalizeAssetInput(body)
    if (expectedId && expectedId !== asset.id) throw assetError('资产 ID 与原始内容哈希不匹配', 409, 'ASSET_ID_MISMATCH')
    const existing = store.assets[asset.id]
    if (existing) {
      validateStoredRecord(existing, owner, asset.id)
      return { asset: publicAsset(existing) }
    }
    const record = { ...asset, ownerId: owner, data: body.data }
    store.assets[asset.id] = record
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`
    try {
      fs.writeFileSync(temporary, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(temporary, target)
      fs.chmodSync(target, 0o600)
    } finally {
      if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true })
    }
    return { asset: publicAsset(record) }
  }

  function get(ownerId, id) {
    const owner = normalizeOwner(ownerId)
    const store = readStore()
    const record = store.assets[String(id || '')]
    if (!record || record.ownerId !== owner) throw assetError('资产不存在', 404, 'ASSET_NOT_FOUND')
    validateStoredRecord(record, owner, String(id))
    return { asset: publicAsset(record, true) }
  }

  return { put, get }
}

module.exports = { MAX_ASSET_BYTES, TYPES, assetError, createHash, normalizeAssetInput, validateStoredRecord, createLocalAssetStore }
