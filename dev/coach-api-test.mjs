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

// 让子进程本地时间落在中午，避免测试恰好跑在 23:00–07:00 静默时段。
function daytimeTimezone(now = new Date()) {
  const utcHour = now.getUTCHours()
  let offset = 12 - utcHour
  if (offset > 14) offset -= 24
  if (offset < -12) offset += 24
  if (offset === 0) return 'Etc/GMT'
  return `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`
}

test('local coach API builds today, records act/dismiss and enforces the daily budget', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'coisle-coach-'))
  const port = await freePort()
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      COISLE_DATA: dataDir,
      TZ: daytimeTimezone(),
    },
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

    const first = await request('/api/coach/today')
    assert.equal(first.budget.limit, 2)
    assert.equal(typeof first.quiet, 'boolean')
    assert.ok(Array.isArray(first.alternatives))
    assert.ok(first.at)
    if (!first.quiet) {
      // 种子卡片全部到期 + 种子笔记/周检，至少能凑满两条。
      assert.ok(first.primary)
      assert.equal(1 + first.alternatives.length, 2)
      // 展示不消耗预算，只有用户真正回应才计入。
      assert.equal(first.budget.used, 0)
    } else {
      assert.equal(first.primary, null)
      assert.equal(first.budget.used, 0)
    }

    const actionId = first.primary?.id || 'coach-review-due'
    const acted = await request(`/api/coach/${encodeURIComponent(actionId)}/act`, 'POST', {})
    assert.equal(acted.accepted, true)
    assert.equal(acted.actionId, actionId)
    assert.equal(acted.intervention.status, 'accepted')
    assert.equal(acted.action.id, actionId)
    assert.equal(typeof acted.action.payload, 'object')

    const dismissId = first.alternatives[0]?.id || 'coach-review-weekly'
    const dismissed = await request(`/api/coach/${encodeURIComponent(dismissId)}/dismiss`, 'POST', { reason: '今天先不了' })
    assert.equal(dismissed.dismissed, true)
    assert.equal(dismissed.actionId, dismissId)
    assert.equal(dismissed.intervention.status, 'dismissed')
    assert.equal(dismissed.intervention.reason, '今天先不了')

    const events = await request('/api/events?since=0')
    const types = new Set(events.events.map((event) => event.type))
    assert.ok(types.has('signal.acted'))
    assert.ok(types.has('intervention.dismissed'))
    if (!first.quiet) assert.ok(!types.has('signal.raised'))

    const second = await request('/api/coach/today')
    assert.equal(second.budget.limit, 2)
    if (!first.quiet) {
      assert.equal(second.budget.used, 2)
      assert.equal(second.primary, null)
      assert.equal(second.alternatives.length, 0)
    } else {
      assert.equal(second.quiet, true)
      assert.equal(second.budget.used, 0)
    }
  } finally {
    child.kill('SIGTERM')
    await once(child, 'exit').catch(() => {})
    rmSync(dataDir, { recursive: true, force: true })
  }
})