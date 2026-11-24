'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const store = require('./store')

function createLocalResearchRepository({ dataDir = store.DATA_DIR } = {}) {
  function filename(ownerId) {
    const owner = String(ownerId || '').trim()
    if (!owner || owner.length > 200) throw new Error('ownerId 必填且长度不能超过 200')
    return `research-snapshots-${crypto.createHash('sha256').update(owner).digest('hex')}.json`
  }

  function read(ownerId) {
    const target = path.join(dataDir, filename(ownerId))
    if (!fs.existsSync(target)) return null
    let row
    try {
      row = JSON.parse(fs.readFileSync(target, 'utf8'))
    } catch (error) {
      throw new Error(`文献快照存储已损坏，拒绝覆盖：${error.message}`)
    }
    if (row.version !== 1 || typeof row.revision !== 'string' || !row.value || typeof row.value !== 'object') {
      throw new Error('文献快照存储格式无效，拒绝覆盖')
    }
    return row
  }

  return {
    load(ownerId) {
      const row = read(ownerId)
      return row ? { value: row.value, updatedAt: row.revision } : { value: null, updatedAt: null }
    },
    save(ownerId, value, expectedUpdatedAt) {
      const current = read(ownerId)
      if ((current?.revision || null) !== (expectedUpdatedAt || null)) return false
      const target = path.join(dataDir, filename(ownerId))
      fs.mkdirSync(dataDir, { recursive: true })
      const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, revision: crypto.randomUUID(), value }, null, 2), { mode: 0o600 })
      fs.renameSync(temporary, target)
      try { fs.chmodSync(target, 0o600) } catch { /* best effort */ }
      return true
    },
  }
}

module.exports = { createLocalResearchRepository }
