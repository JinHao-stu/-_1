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

test('local twin backfills legacy mastery, reduces events and accepts patches', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'coisle-twin-'))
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

    await request('/api/plan', 'PUT', { plan: { mastery: { concepts: [{ id: 'limits', name: '极限' }] } } })
    await request('/api/mastery/attempt', 'POST', { conceptId: 'limits', correct: true, requestId: 'a1' })

    const first = await request('/api/twin')
    assert.equal(first.twin.concepts.limits.evidence, 1)
    assert.ok(first.twin.concepts.limits.pKnown > 0.15)

    await request('/api/mastery/attempt', 'POST', { conceptId: 'limits', correct: false, requestId: 'a2' })
    const second = await request('/api/twin')
    assert.equal(second.twin.concepts.limits.evidence, 2)
    assert.ok(second.twin.concepts.limits.pKnown < first.twin.concepts.limits.pKnown)

    const patched = await request('/api/twin', 'PATCH', { goals: { examGoal: 0.9 }, preferences: { pace: 'slow' } })
    assert.equal(patched.twin.goals.examGoal, 0.9)
    assert.equal(patched.twin.preferences.pace, 'slow')

    const recomputed = await request('/api/twin/recompute', 'POST', {})
    assert.equal(recomputed.applied, 0)
    assert.equal(recomputed.twin.goals.examGoal, 0.9)
  } finally {
    child.kill('SIGTERM')
    await once(child, 'exit').catch(() => {})
    rmSync(dataDir, { recursive: true, force: true })
  }
})