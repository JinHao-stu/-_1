import assert from 'node:assert/strict'
import test from 'node:test'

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

const spine = await import('../app/src/lib/session-spine.js')

test('同一通对话复用会话，新对话新建并激活', () => {
  localStorage.clear()
  localStorage.setItem('coisle.owner', 'alice')
  let state = spine.emptySpine()
  const first = spine.ensureSession(state, { conversationId: 'c1', title: '贝叶斯', goal: '我不懂贝叶斯' })
  assert.equal(first.reused, false)
  state = first.spine
  const second = spine.ensureSession(state, { conversationId: 'c1', title: '贝叶斯', goal: '继续' })
  assert.equal(second.reused, true)
  assert.equal(second.session.id, first.session.id)
  const third = spine.ensureSession(second.spine, { conversationId: 'c2', title: '分式除法' })
  assert.notEqual(third.session.id, first.session.id)
  assert.equal(spine.activeSession(third.spine).id, third.session.id)
})

test('阶段推进自带下一步，错误会进入换讲法', () => {
  let state = spine.emptySpine()
  const started = spine.startSession(state, { title: '贝叶斯' })
  state = started.spine
  const advanced = spine.advanceSession(state, started.session.id, 'teach', { conceptName: '贝叶斯' })
  state = advanced.spine
  assert.equal(advanced.session.stage, 'teach')
  const wrong = spine.advanceSession(state, started.session.id, 'adapt', {})
  assert.equal(wrong.session.stage, 'adapt')
  assert.match(wrong.session.nextAction.label, /验证/)
  const right = spine.advanceSession(state, started.session.id, 'consolidate', {})
  assert.equal(right.session.nextAction.view, 'cards')
})

test('产物去重、证据累计掌握度、结束会话', () => {
  let state = spine.emptySpine()
  const started = spine.startSession(state, { title: '概率' })
  state = started.spine
  const id = started.session.id
  state = spine.addArtifact(state, id, { kind: 'card', id: 'card_1', title: '3 张卡', view: 'cards' }).spine
  state = spine.addArtifact(state, id, { kind: 'card', id: 'card_1', title: '3 张卡（更新）', view: 'cards' }).spine
  let session = spine.findSession(state, id)
  assert.equal(session.artifacts.length, 1)
  assert.match(session.artifacts[0].title, /更新/)

  state = spine.recordEvidence(state, id, { kind: 'quiz', correct: true, conceptId: 'p1' }).spine
  state = spine.recordEvidence(state, id, { kind: 'quiz', correct: false, conceptId: 'p1' }).spine
  session = spine.findSession(state, id)
  assert.equal(session.evidence.length, 2)
  assert.equal(session.learner.attempts, 2)
  assert.ok(session.learner.mastery > 0)

  state = spine.endSession(state, id).spine
  assert.equal(spine.findSession(state, id).stage, 'done')
  assert.ok(spine.findSession(state, id).endedAt)
})

test('按 owner 隔离，坏数据不会炸', () => {
  localStorage.clear()
  localStorage.setItem('coisle.sessions.v1.alice', '{bad json')
  assert.deepEqual(spine.readSpine('alice'), spine.emptySpine())
  const state = spine.startSession(spine.emptySpine(), { title: 'Alice 的会话' }).spine
  spine.writeSpine(state, 'alice')
  assert.equal(spine.readSpine('alice').sessions.length, 1)
  assert.equal(spine.readSpine('bob').sessions.length, 0)
})