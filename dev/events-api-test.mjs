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

test('local /api/events appends idempotently and stays verifiable', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'coisle-events-'))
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

    const event = { id: 'evt_test_1', type: 'artifact.emitted', at: '2026-11-26T00:00:00.000Z', actor: 'agent', payload: { kind: 'note', path: 'a.md' } }
    const first = await request('/api/events', 'POST', { events: [event] })
    assert.equal(first.appended, 1)
    assert.equal(first.lastSeq, 1)

    const replay = await request('/api/events', 'POST', { events: [event] })
    assert.equal(replay.appended, 0)
    assert.equal(replay.skipped, 1)

    const unknown = await request('/api/events', 'POST', { events: [{ type: 'not.a.type', at: '2026-11-26T00:00:01.000Z' }] })
    assert.equal(unknown.appended, 0)

    const all = await request('/api/events?since=0')
    assert.equal(all.events.length, 1)
    assert.equal(all.chain.ok, true)
    assert.equal(all.summary.total, 1)

    const after = await request('/api/events?since=1')
    assert.equal(after.events.length, 0)
  } finally {
    child.kill('SIGTERM')
    await once(child, 'exit').catch(() => {})
    rmSync(dataDir, { recursive: true, force: true })
  }
})