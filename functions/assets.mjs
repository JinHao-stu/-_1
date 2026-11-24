import {
  MAX_ASSET_BYTES, TYPES, assetError, createHash, normalizeAssetInput, validateStoredRecord,
} from '../server/assets.js'

export { MAX_ASSET_BYTES, TYPES, assetError, createHash, normalizeAssetInput, validateStoredRecord }

export function createCloudAssetStore({ db, readDoc, writeDoc }) {
  const keyFor = (id) => `asset-${id}`

  async function put(ownerId, body, expectedId) {
    if (!ownerId) throw assetError('需要登录', 401, 'LOGIN_REQUIRED')
    const { asset } = normalizeAssetInput(body)
    if (expectedId && expectedId !== asset.id) throw assetError('资产 ID 与原始内容哈希不匹配', 409, 'ASSET_ID_MISMATCH')
    const key = keyFor(asset.id)
    const existing = await readDoc(db, ownerId, key)
    if (existing != null) {
      if (existing.ownerId !== ownerId || existing.id !== asset.id) {
        throw assetError('资产存储已损坏，请重新导入原文', 503, 'ASSET_STORE_CORRUPT')
      }
      validateStoredRecord(existing, ownerId, asset.id)
      return { asset: { id: existing.id, name: existing.name, type: existing.type, size: existing.size, hash: existing.hash, createdAt: existing.createdAt } }
    }
    // Content-derived keys and insert-if-absent make retries idempotent. A racing
    // identical write has exactly the same bytes; never overwrite another record.
    await writeDoc(db, ownerId, key, { ...asset, ownerId, data: body.data })
    const saved = await readDoc(db, ownerId, key)
    validateStoredRecord(saved, ownerId, asset.id)
    return { asset: { id: saved.id, name: saved.name, type: saved.type, size: saved.size, hash: saved.hash, createdAt: saved.createdAt } }
  }

  async function get(ownerId, id) {
    if (!ownerId) throw assetError('需要登录', 401, 'LOGIN_REQUIRED')
    if (typeof id !== 'string' || !/^sha256-[a-f0-9]{64}$/.test(id)) {
      throw assetError('资产不存在', 404, 'ASSET_NOT_FOUND')
    }
    const record = await readDoc(db, ownerId, keyFor(id))
    if (!record || record.ownerId !== ownerId) throw assetError('资产不存在', 404, 'ASSET_NOT_FOUND')
    validateStoredRecord(record, ownerId, id)
    return { asset: { id: record.id, name: record.name, type: record.type, size: record.size, hash: record.hash, createdAt: record.createdAt, data: record.data } }
  }

  return { put, get }
}
