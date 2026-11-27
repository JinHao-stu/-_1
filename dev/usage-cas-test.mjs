import assert from 'node:assert/strict'
import test from 'node:test'
import { recordUsage } from '../functions/usage.mjs'

function fakeDb() {
  const rows = new Map()
  const key = (ownerId, period) => `${ownerId}\u0000${period}`
  const builder = (state) => {
    const filters = []
    let operation = 'select'
    let patch = null
    let inserted = null
    let limit = Infinity
    const api = {
      select() { return api },
      eq(column, value) { filters.push([column, value]); return api },
      limit(value) { limit = value; return api },
      insert(row) {
        operation = 'insert'
        inserted = row
        return api
      },
      insertIfAbsent(row) {
        operation = 'insertIfAbsent'
        inserted = row
        return api
      },
      update(next) { operation = 'update'; patch = next; return api },
      then(resolve, reject) {
        try {
          if (operation === 'insert' || operation === 'insertIfAbsent') {
            const id = key(inserted.owner_id, inserted.period)
            if (rows.has(id)) {
              return resolve(operation === 'insert'
                ? { data: null, error: { code: 'duplicate' } }
                : { data: [], error: null })
            }
            rows.set(id, { ...inserted })
            return resolve({ data: [{ owner_id: inserted.owner_id }], error: null })
          }
          const match = [...rows.values()].filter((row) => filters.every(([column, value]) => row[column] === value))
          if (operation === 'update') {
            const target = match[0]
            if (!target) return resolve({ data: [], error: null })
            Object.assign(target, patch)
            return resolve({ data: [{ owner_id: target.owner_id }], error: null })
          }
          return resolve({ data: match.slice(0, limit), error: null })
        } catch (error) {
          return reject(error)
        }
      },
    }
    return api
  }
  return {
    rows,
    from() { return builder() },
  }
}

test('concurrent usage writes accumulate instead of overwriting each other', async () => {
  const db = fakeDb()
  await Promise.all([
    recordUsage(db, 'u1', { requests: 1, promptTokens: 10, completionTokens: 5, chars: 30 }),
    recordUsage(db, 'u1', { requests: 1, promptTokens: 10, completionTokens: 5, chars: 30 }),
  ])
  const rows = [...db.rows.values()].filter((row) => row.owner_id === 'u1')
  const daily = rows.find((row) => row.period.length === 10)
  assert.equal(daily.requests, 2)
  assert.equal(daily.prompt_tokens, 20)
  assert.equal(daily.completion_tokens, 10)
  assert.equal(daily.chars, 60)
})

test('usage CAS retries when another writer wins the update slot', async () => {
  const db = fakeDb()
  await recordUsage(db, 'u2', { requests: 1, promptTokens: 1, completionTokens: 1, chars: 1 })
  const daily = [...db.rows.values()].find((row) => row.owner_id === 'u2' && row.period.length === 10)
  const stale = daily.updated_at
  daily.updated_at = '2000-01-01T00:00:00.000Z'
  await recordUsage(db, 'u2', { requests: 1, promptTokens: 1, completionTokens: 1, chars: 1 })
  assert.equal(daily.requests, 2)
  assert.notEqual(daily.updated_at, '2000-01-01T00:00:00.000Z')
  assert.ok(Date.parse(daily.updated_at) >= Date.parse(stale))
})