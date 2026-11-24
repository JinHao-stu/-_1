import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

test('local card review persists routed mastery once under concurrent retries', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'coisle-card-review-'))
  const port = await freePort()
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), COISLE_DATA: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk })
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`local server startup timed out: ${stderr}`)), 10000)
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('COISLE local server')) {
          clearTimeout(timer)
          resolve()
        }
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`local server exited ${code}: ${stderr}`))
      })
    })
    const request = async (path, method = 'GET', body) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const data = await response.json()
      assert.equal(response.status, 200, JSON.stringify(data))
      return data
    }
    await request('/api/plan', 'PUT', { plan: { mastery: { concepts: [
      { id: 'concept_limits', name: '极限' },
      { id: 'concept_other', name: '其他' },
    ] } } })
    const payload = { id: 'seed_1', grade: 3, conceptId: 'concept_limits', requestId: 'local-review-1' }
    const [first, retry] = await Promise.all([
      request('/api/cards/review', 'POST', payload),
      request('/api/cards/review', 'POST', payload),
    ])
    assert.equal(first.card.srs.reps, 1)
    assert.equal(retry.card.srs.reps, 1)
    const plan = await request('/api/plan')
    assert.equal(plan.mastery.concepts.find((concept) => concept.id === 'concept_limits').attempts, 1)
    assert.equal(plan.mastery.concepts.find((concept) => concept.id === 'concept_other').attempts, 0)

    const quizPayload = { conceptId: 'concept_other', correct: false, requestId: 'local-quiz-1' }
    const [quiz, quizRetry] = await Promise.all([
      request('/api/mastery/attempt', 'POST', quizPayload),
      request('/api/mastery/attempt', 'POST', quizPayload),
    ])
    assert.equal(quiz.recorded, true)
    assert.equal(quizRetry.recorded, false)
    const afterQuiz = await request('/api/plan')
    assert.equal(afterQuiz.mastery.concepts.find((concept) => concept.id === 'concept_other').attempts, 1)
    assert.equal(afterQuiz.mastery.concepts.find((concept) => concept.id === 'concept_other').correctCount, 0)
    assert.equal(afterQuiz.mastery.concepts.find((concept) => concept.id === 'concept_limits').attempts, 1)
  } finally {
    child.kill('SIGTERM')
    await once(child, 'exit').catch(() => {})
    rmSync(dataDir, { recursive: true, force: true })
  }
})
