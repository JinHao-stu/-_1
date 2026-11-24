const MAX_OWNERS = 12
const TOKEN_TTL_MS = 12 * 60_000
const PBKDF2_ITERATIONS = 180_000
const encoder = new TextEncoder()

const text = (value, max = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const id = (value) => text(value, 100)

function bytesToBase64Url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(value) {
  const padded = String(value).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - String(value).length % 4) % 4)
  const binary = atob(padded)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function normalizeOwners(input) {
  const seen = new Set()
  return (Array.isArray(input) ? input : []).slice(0, MAX_OWNERS).reduce((out, raw) => {
    const value = text(raw?.id, 100)
    if (!value || seen.has(value)) return out
    seen.add(value)
    out.push({
      id: value,
      name: text(raw?.name || value, 80),
      addedAt: text(raw?.addedAt || '', 40),
    })
    return out
  }, [])
}

export function createAdminDoc(input) {
  return normalizeAdminDoc(input)
}

export function normalizeAdminDoc(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const owners = normalizeOwners(raw.owners)
  const tokenSecret = text(raw.tokenSecret, 128)
  return {
    version: 1,
    hasPassword: Boolean(raw.password),
    password: raw.password && typeof raw.password === 'object' ? {
      algorithm: 'PBKDF2-SHA-256',
      iterations: Math.max(100_000, Math.min(1_000_000, Number(raw.password.iterations) || PBKDF2_ITERATIONS)),
      salt: text(raw.password.salt, 128),
      hash: text(raw.password.hash, 128),
    } : null,
    tokenSecret: tokenSecret.length >= 32 ? tokenSecret : '',
    owners,
    updatedAt: text(raw.updatedAt, 40),
  }
}

async function derive(password, salt, iterations) {
  const key = await globalThis.crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: base64UrlToBytes(salt), iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return bytesToBase64Url(new Uint8Array(bits))
}

export async function hashAdminPassword(password) {
  const secret = String(password || '')
  if (secret.length < 8 || secret.length > 512) throw Object.assign(new Error('管理密码至少 8 个字符'), { statusCode: 400, code: 'WEAK_ADMIN_PASSWORD' })
  const salt = bytesToBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(16)))
  const hash = await derive(secret, salt, PBKDF2_ITERATIONS)
  return {
    password: { algorithm: 'PBKDF2-SHA-256', iterations: PBKDF2_ITERATIONS, salt, hash },
    tokenSecret: bytesToBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(32))),
    updatedAt: new Date().toISOString(),
  }
}

export async function verifyAdminPassword(password, stored) {
  const source = stored && typeof stored === 'object' ? stored : {}
  if (!source.salt || !source.hash) return false
  const iterations = Math.max(100_000, Math.min(1_000_000, Number(source.iterations) || PBKDF2_ITERATIONS))
  const actual = await derive(String(password || ''), source.salt, iterations)
  const a = base64UrlToBytes(actual)
  const b = base64UrlToBytes(source.hash)
  let diff = a.length ^ b.length
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    diff |= (a[index] || 0) ^ (b[index] || 0)
  }
  return diff === 0
}

export function addAdminOwner(input, actorId, name, ownerId) {
  const doc = normalizeAdminDoc(input)
  const target = id(ownerId || actorId)
  if (!target) throw Object.assign(new Error('站长账号 ID 无效'), { statusCode: 400, code: 'BAD_OWNER_ID' })
  const owners = normalizeOwners(doc.owners)
  if (owners.some((owner) => owner.id === target)) return { doc: { ...doc, owners, updatedAt: new Date().toISOString() }, added: false }
  if (owners.length >= MAX_OWNERS) throw Object.assign(new Error(`最多允许 ${MAX_OWNERS} 个站长账号`), { statusCode: 409, code: 'ADMIN_OWNER_LIMIT' })
  return {
    doc: {
      ...doc,
      owners: [...owners, { id: target, name: text(name || target, 80), addedAt: new Date().toISOString() }],
      updatedAt: new Date().toISOString(),
    },
    added: true,
  }
}

export function removeAdminOwner(input, actorId, ownerId) {
  const doc = normalizeAdminDoc(input)
  const target = id(ownerId)
  const owners = doc.owners.filter((owner) => owner.id !== target)
  if (!owners.length) throw Object.assign(new Error('至少保留一个站长账号'), { statusCode: 409, code: 'LAST_ADMIN_OWNER' })
  return { doc: { ...doc, owners, updatedAt: new Date().toISOString() }, removed: owners.length !== doc.owners.length }
}

async function signToken(payload, secret) {
  const key = await globalThis.crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return bytesToBase64Url(new Uint8Array(signature))
}

export async function issueAdminToken(input, userId, { now = () => Date.now(), ttlMs = TOKEN_TTL_MS } = {}) {
  const doc = normalizeAdminDoc(input)
  const owner = doc.owners.find((item) => item.id === id(userId))
  if (!owner || !doc.tokenSecret) throw Object.assign(new Error('管理员身份不可用'), { statusCode: 403, code: 'ADMIN_NOT_AVAILABLE' })
  const expiresAt = now() + Math.max(60_000, Math.min(TOKEN_TTL_MS, Number(ttlMs) || TOKEN_TTL_MS))
  const claims = { userId: owner.id, expiresAt }
  const body = bytesToBase64Url(encoder.encode(JSON.stringify(claims)))
  const signature = await signToken(body, doc.tokenSecret)
  return `${body}.${signature}`
}

export async function verifyAdminToken(token, input, { now = () => Date.now() } = {}) {
  const doc = normalizeAdminDoc(input)
  const parts = String(token || '').split('.')
  if (parts.length !== 2 || !doc.tokenSecret) return null
  const expected = await signToken(parts[0], doc.tokenSecret)
  const actual = base64UrlToBytes(parts[1])
  const valid = base64UrlToBytes(expected)
  let diff = actual.length ^ valid.length
  for (let index = 0; index < Math.max(actual.length, valid.length); index += 1) {
    diff |= (actual[index] || 0) ^ (valid[index] || 0)
  }
  if (diff !== 0) return null
  try {
    const claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])))
    const userId = id(claims.userId)
    if (!userId || !Number.isFinite(claims.expiresAt) || claims.expiresAt <= now()) return null
    if (!doc.owners.some((owner) => owner.id === userId)) return null
    return { userId, expiresAt: claims.expiresAt }
  } catch {
    return null
  }
}
