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

const RESTRICTION_STATUSES = new Set(['active', 'warned', 'limited', 'banned'])

function normalizeRestrictions(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const out = {}
  for (const [key, value] of Object.entries(raw).slice(0, 500)) {
    const ownerId = text(key, 200)
    if (!ownerId || !value || typeof value !== 'object') continue
    const status = RESTRICTION_STATUSES.has(value.status) ? value.status : 'active'
    const dailyRequests = Math.max(0, Math.min(1_000_000, Math.round(Number(value.dailyRequests) || 0)))
    const note = text(value.note, 200)
    if (status === 'active' && !dailyRequests && !note) continue
    out[ownerId] = { status, dailyRequests, note, updatedAt: text(value.updatedAt, 40) }
  }
  return out
}

export function getRestriction(input, ownerId) {
  const doc = normalizeAdminDoc(input)
  const value = doc.restrictions[text(ownerId, 200)]
  return value || { status: 'active', dailyRequests: 0, note: '', updatedAt: '' }
}

export function setRestriction(input, ownerId, patch = {}) {
  const doc = normalizeAdminDoc(input)
  const key = text(ownerId, 200)
  if (!key) throw Object.assign(new Error('缺少用户 ID'), { statusCode: 400, code: 'NO_OWNER' })
  const status = RESTRICTION_STATUSES.has(patch.status) ? patch.status : 'active'
  const dailyRequests = Math.max(0, Math.min(1_000_000, Math.round(Number(patch.dailyRequests) || 0)))
  const note = text(patch.note, 200)
  const next = { ...doc, restrictions: { ...doc.restrictions }, updatedAt: new Date().toISOString() }
  if (status === 'active' && !dailyRequests && !note) delete next.restrictions[key]
  else next.restrictions[key] = { status, dailyRequests, note, updatedAt: new Date().toISOString() }
  return { doc: next, restriction: next.restrictions[key] || { status: 'active', dailyRequests: 0, note: '', updatedAt: '' } }
}

export function listRestrictions(input) {
  return Object.entries(normalizeAdminDoc(input).restrictions).map(([ownerId, value]) => ({ ownerId, ...value }))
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
    totp: raw.totp && typeof raw.totp === 'object' ? {
      enabled: raw.totp.enabled === true,
      secret: text(raw.totp.secret, 64).toUpperCase(),
    } : { enabled: false, secret: '' },
    owners,
    restrictions: normalizeRestrictions(raw.restrictions),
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

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(bytes) {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(value) {
  const clean = String(value || '').toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let carry = 0
  const out = []
  for (const character of clean) {
    const index = BASE32_ALPHABET.indexOf(character)
    if (index < 0) continue
    carry = (carry << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((carry >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

export function generateTotpSecret() {
  return base32Encode(globalThis.crypto.getRandomValues(new Uint8Array(20)))
}

export async function totpCode(secret, { at = Date.now(), step = 30, digits = 6 } = {}) {
  const keyBytes = base32Decode(secret)
  if (keyBytes.length < 10) throw Object.assign(new Error('两步验证密钥无效'), { statusCode: 400, code: 'BAD_TOTP_SECRET' })
  const counter = Math.floor(at / 1000 / step)
  const buffer = new ArrayBuffer(8)
  const view = new DataView(buffer)
  view.setUint32(0, Math.floor(counter / 0x100000000))
  view.setUint32(4, counter >>> 0)
  const key = await globalThis.crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const signature = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, buffer))
  const offset = signature[signature.length - 1] & 0x0f
  const binary = ((signature[offset] & 0x7f) << 24) | (signature[offset + 1] << 16) | (signature[offset + 2] << 8) | signature[offset + 3]
  return String(binary % (10 ** digits)).padStart(digits, '0')
}

export async function verifyTotp(secret, code, { at = Date.now(), step = 30, digits = 6, window = 1 } = {}) {
  const supplied = String(code || '').replace(/\s+/g, '')
  if (!new RegExp(`^\\d{${digits}}$`).test(supplied)) return false
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = await totpCode(secret, { at: at + offset * step * 1000, step, digits })
    let diff = 0
    for (let index = 0; index < expected.length; index += 1) diff |= expected.charCodeAt(index) ^ supplied.charCodeAt(index)
    if (diff === 0) return true
  }
  return false
}

export function buildTotpUri(secret, { label = 'COISLE 管理后台', issuer = 'COISLE' } = {}) {
  const name = `${issuer}:${label}`
  const params = new URLSearchParams({ secret: String(secret || '').toUpperCase(), issuer, algorithm: 'SHA1', digits: '6', period: '30' })
  return `otpauth://totp/${encodeURIComponent(name)}?${params.toString()}`
}
