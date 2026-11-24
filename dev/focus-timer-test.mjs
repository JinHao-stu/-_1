import assert from 'node:assert/strict'
import test from 'node:test'

const store = new Map()
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)) },
  removeItem: (key) => { store.delete(key) },
}
globalThis.window = new EventTarget()

const { focusTimer, resetFocusTimerForTests } = await import('../app/src/lib/focus-timer.js')

test('focus timer state is namespaced per owner', () => {
  focusTimer.setOwner('user-a')
  focusTimer.start(25)
  assert.equal(focusTimer.getSnapshot().running, true)
  assert.equal(focusTimer.getSnapshot().minutes, 25)

  focusTimer.setOwner('user-b')
  const other = focusTimer.getSnapshot()
  assert.equal(other.running, false)
  assert.equal(other.minutes, 25)
  assert.equal(other.remaining, 1500)

  focusTimer.setOwner('user-a')
  assert.equal(focusTimer.getSnapshot().running, true)
  assert.equal(store.has('coisle.focus-timer.v2.user-a'), true)
  assert.equal(store.has('coisle.focus-timer.v2.user-b'), false)
})

test('guest state is separate from signed-in owners', () => {
  focusTimer.setOwner('')
  focusTimer.start(15)
  assert.equal(focusTimer.getSnapshot().minutes, 15)
  focusTimer.setOwner('user-c')
  assert.equal(focusTimer.getSnapshot().running, false)
  focusTimer.setOwner('')
  assert.equal(focusTimer.getSnapshot().running, true)
  resetFocusTimerForTests()
  assert.equal(store.has('coisle.focus-timer.v2.guest'), false)
})