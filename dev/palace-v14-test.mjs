import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'

class MemoryStorage {
  constructor() { this.map = new Map() }
  get length() { return this.map.size }
  key(index) { return [...this.map.keys()][index] ?? null }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) { this.map.set(String(key), String(value)) }
  removeItem(key) { this.map.delete(key) }
  clear() { this.map.clear() }
}

globalThis.localStorage = new MemoryStorage()
globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' } }

const { buildPalaceBackup, restorePalaceBackup, snapshotPalace, restoreSnapshot, listSnapshots } = await import('../app/src/views/palace/backup.js')
const { palaceFileMarker, parsePalaceFileRef } = await import('../app/src/views/palace/files.js')
const { videoMeta } = await import('../functions/video-meta.mjs')

test('知栖文件标记可往返，普通正文不会被误认', () => {
  const marker = palaceFileMarker({ id: 'pf_abc123', type: 'epub' })
  assert.deepEqual(parsePalaceFileRef(`# 书\n${marker}\n正文`), { id: 'pf_abc123', type: 'epub' })
  assert.equal(parsePalaceFileRef('# 只有正文'), null)
  assert.equal(parsePalaceFileRef('<!-- coisle-palace-file:../../etc/passwd epub -->'), null)
})

test('备份只收集当前 owner 的知栖键，并能原样恢复', () => {
  localStorage.clear()
  localStorage.setItem('coisle.owner', 'alice')
  localStorage.setItem('coisle.palace.v1.alice', JSON.stringify({ cells: [{ id: 'note:a' }] }))
  localStorage.setItem('coisle.palace.content.v1.alice', JSON.stringify({ version: 1, items: { 'note:a': { cards: [] } } }))
  localStorage.setItem('coisle.palace.v1.bob', '{"cells":[]}')
  localStorage.setItem('coisle.other', 'keep')

  const backup = buildPalaceBackup('alice')
  assert.equal(backup.format, 'coisle.palace.backup')
  assert.ok(backup.entries['coisle.palace.v1.alice'])
  assert.ok(!Object.keys(backup.entries).some((key) => key.includes('bob')))
  assert.ok(!Object.keys(backup.entries).some((key) => key === 'coisle.other'))

  localStorage.setItem('coisle.palace.v1.alice', '{"cells":[]}')
  const result = restorePalaceBackup(JSON.stringify(backup), 'alice')
  assert.equal(result.restored, 2)
  assert.match(localStorage.getItem('coisle.palace.v1.alice'), /note:a/)
  assert.equal(localStorage.getItem('coisle.other'), 'keep')
})

test('备份拒绝其他 owner 和坏格式，恢复前会留快照', () => {
  localStorage.clear()
  localStorage.setItem('coisle.owner', 'alice')
  localStorage.setItem('coisle.palace.v1.alice', '{"cells":[]}')
  assert.throws(() => restorePalaceBackup('{"format":"coisle.palace.backup","version":1,"owner":"bob","entries":{}}', 'alice'), /另一个本机身份/)
  assert.throws(() => restorePalaceBackup('not json', 'alice'), /备份文件/)

  const backup = buildPalaceBackup('alice')
  snapshotPalace('alice')
  localStorage.setItem('coisle.palace.v1.alice', '{"cells":[{"id":"changed"}]}')
  restorePalaceBackup(backup, 'alice')
  const snapshots = listSnapshots('alice')
  assert.equal(snapshots.length, 1)
  restoreSnapshot(0, 'alice')
  assert.match(localStorage.getItem('coisle.palace.v1.alice'), /changed/)
})

test('视频元数据只接受公开 https 的视频站', async () => {
  await assert.rejects(() => videoMeta('http://www.bilibili.com/video/BV15Q1WzRENh'), (err) => err.code === 'INVALID_SCHEME')
  await assert.rejects(() => videoMeta('https://example.com/video'), (err) => err.code === 'HOST_NOT_ALLOWED')
  await assert.rejects(() => videoMeta('https://user:pass@www.bilibili.com/video/BV15Q1WzRENh'), (err) => err.code === 'CREDENTIALS_IN_URL')
  await assert.rejects(() => videoMeta('https://127.0.0.1/video'), (err) => err.code === 'HOST_NOT_ALLOWED')
})

test('阅览室标签在房间层里仍可点击，EPUB 用 ArrayBuffer 打开', () => {
  const css = fs.readFileSync(new URL('../app/src/views/palace/palace.css', import.meta.url), 'utf8')
  assert.match(css, /\.mp-room-layer \.mp-tabs \{ pointer-events: auto; \}/)
  const reader = fs.readFileSync(new URL('../app/src/views/palace/EpubReader.jsx', import.meta.url), 'utf8')
  assert.match(reader, /record\.blob\.arrayBuffer\(\)/)
  assert.doesNotMatch(reader, /ePub\(objectUrl\)/)
})