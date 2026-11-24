import assert from 'node:assert/strict'
import test from 'node:test'

const store = new Map()
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)) },
  removeItem: (key) => { store.delete(key) },
}

const { setOwnerScope } = await import('../app/src/lib/owner-scope.js')
const { readFavorites, toggleFavorite } = await import('../app/src/lib/favorites.js')

test('note favorites toggle and persist per owner', () => {
  setOwnerScope('user-a')
  assert.equal(readFavorites().size, 0)
  toggleFavorite('notes/a.md')
  assert.equal(readFavorites().has('notes/a.md'), true)
  setOwnerScope('user-b')
  assert.equal(readFavorites().has('notes/a.md'), false)
  toggleFavorite('notes/b.md')
  assert.deepEqual([...readFavorites()], ['notes/b.md'])
  setOwnerScope('user-a')
  toggleFavorite('notes/a.md')
  assert.equal(readFavorites().has('notes/a.md'), false)
})

test('favorites ignore empty paths and keep only strings', () => {
  toggleFavorite('')
  toggleFavorite('  ')
  assert.equal(readFavorites().size, 0)
  localStorage.setItem('coisle.vault.favorites.v1.user-a', JSON.stringify(['ok.md', 3, null]))
  assert.deepEqual([...readFavorites()], ['ok.md'])
})
test('scoped preferences fall back to legacy keys then isolate by owner', async () => {
  const { readScoped, writeScoped } = await import('../app/src/lib/owner-scope.js')
  localStorage.setItem('coisle.theme', 'legacy-dark')
  setOwnerScope('user-a')
  assert.equal(readScoped('coisle.theme'), 'legacy-dark')
  writeScoped('coisle.theme', 'owner-a-light')
  setOwnerScope('user-b')
  assert.equal(readScoped('coisle.theme'), 'legacy-dark')
  setOwnerScope('user-a')
  assert.equal(readScoped('coisle.theme'), 'owner-a-light')
})
