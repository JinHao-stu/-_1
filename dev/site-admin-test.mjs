import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createAdminDoc, hashAdminPassword, verifyAdminPassword, issueAdminToken, verifyAdminToken,
  addAdminOwner, removeAdminOwner, normalizeAdminDoc, generateTotpSecret,
} from '../functions/site-admin.mjs'

const encoder = new TextEncoder()

async function digest(text) {
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(text)))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

test('admin password bootstrap stores only PBKDF2 material and verifies the same secret', async () => {
  let doc = createAdminDoc(null)
  assert.equal(doc.hasPassword, false)
  const credential = await hashAdminPassword('correct horse battery')
  doc = createAdminDoc({ ...doc, ...credential, owners: [{ id: 'owner-1', name: 'Owner', addedAt: '2026-01-01T00:00:00.000Z' }] })
  assert.equal(doc.hasPassword, true)
  assert.ok(!JSON.stringify(doc).includes('correct horse battery'))
  assert.equal(await verifyAdminPassword('correct horse battery', doc.password), true)
  assert.equal(await verifyAdminPassword('wrong', doc.password), false)
})

test('admin tokens are user-bound, signed, expiring, and rejected for non-owners', async () => {
  const doc = normalizeAdminDoc({
    version: 1,
    tokenSecret: 'a'.repeat(32),
    owners: [{ id: 'owner-1', name: 'Owner' }],
  })
  const token = await issueAdminToken(doc, 'owner-1', { now: () => 1_000_000 })
  assert.equal((await verifyAdminToken(token, doc, { now: () => 1_000_001 })).userId, 'owner-1')
  assert.equal(await verifyAdminToken(token, doc, { now: () => 1_000_000 + 12 * 60_000 + 1 }), null)
  assert.equal(await verifyAdminToken(token, { ...doc, owners: [] }, { now: () => 1_000_001 }), null)
  assert.equal(await verifyAdminToken(`${token}x`, doc, { now: () => 1_000_001 }), null)
})

test('owner management is bounded and cannot remove the last administrator', () => {
  const twelve = Array.from({ length: 12 }, (_, index) => ({ id: `owner-${index}`, name: `Owner ${index}` }))
  assert.throws(() => addAdminOwner({ version: 1, owners: twelve }, 'owner-0', 'Owner 0', 'owner-new'), /最多允许 12/)
  const doc = normalizeAdminDoc({ version: 1, owners: [{ id: 'a', name: 'A' }] })
  assert.deepEqual(addAdminOwner(doc, 'a', 'A').doc.owners.map((owner) => owner.id), ['a'])
  assert.throws(() => removeAdminOwner(doc, 'a', 'a'), /至少保留/)
})

test('TOTP matches RFC 6238 vectors and supports a one-step window', async () => {
  const mod = await import('../functions/site-admin.mjs')
  const secret = ['GEZDGNBVGY3TQOJQ', 'GEZDGNBVGY3TQOJQ'].join('')
  assert.equal(await mod.totpCode(secret, { at: 59_000 }), '287082')
  assert.equal(await mod.totpCode(secret, { at: 1_111_111_109_000 }), '081804')
  const code = await mod.totpCode(secret, { at: 59_000 })
  assert.equal(await mod.verifyTotp(secret, code, { at: 59_000 }), true)
  assert.equal(await mod.verifyTotp(secret, code, { at: 89_000 }), true)
  assert.equal(await mod.verifyTotp(secret, code, { at: 119_000 }), false)
  assert.equal(await mod.verifyTotp(secret, 'abcdef', { at: 59_000 }), false)
  assert.match(mod.buildTotpUri(secret), /^otpauth:\/\/totp\/COISLE%3A/)
})

test('admin doc normalizes TOTP state and never enables without a secret', () => {
  const mod = { normalizeAdminDoc, generateTotpSecret }
  const doc = mod.normalizeAdminDoc({ totp: { enabled: true, secret: 'gezdgnbvgy3tqojq' } })
  assert.equal(doc.totp.secret, 'GEZDGNBVGY3TQOJQ')
  assert.equal(mod.normalizeAdminDoc({}).totp.enabled, false)
  assert.match(mod.generateTotpSecret(), /^[A-Z2-7]{32}$/)
})
