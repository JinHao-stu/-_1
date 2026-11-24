const MAX_LOGS = 500
const MAX_MESSAGE = 500

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)

// 同步 SHA-256：云端 Function 与本地 Node 都需要，且不能引入 node:crypto 静态导入。
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

export function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value ?? ''))
  const length = bytes.length
  const blocks = Math.ceil((length + 9) / 64)
  const padded = new Uint8Array(blocks * 64)
  padded.set(bytes)
  padded[length] = 0x80
  const view = new DataView(padded.buffer)
  const bitsHi = Math.floor(length / 0x20000000)
  const bitsLo = (length << 3) >>> 0
  view.setUint32(padded.length - 8, bitsHi)
  view.setUint32(padded.length - 4, bitsLo)
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const W = new Uint32Array(64)
  for (let block = 0; block < blocks; block += 1) {
    const offset = block * 64
    for (let i = 0; i < 16; i += 1) W[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const s0 = (W[i - 15] >>> 7 | W[i - 15] << 25) ^ (W[i - 15] >>> 18 | W[i - 15] << 14) ^ (W[i - 15] >>> 3)
      const s1 = (W[i - 2] >>> 17 | W[i - 2] << 15) ^ (W[i - 2] >>> 19 | W[i - 2] << 13) ^ (W[i - 2] >>> 10)
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, h] = H
    for (let i = 0; i < 64; i += 1) {
      const S1 = (e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0
      const S0 = (a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g; g = f; f = e; e = (d + t1) >>> 0
      d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0
  }
  return [...H].map((word) => word.toString(16).padStart(8, '0')).join('')
}

const HEX64 = /^[0-9a-f]{64}$/

function chainPayload(entry) {
  return JSON.stringify([entry.id, entry.at, entry.level, entry.kind, entry.actorId, entry.path, entry.status, entry.durationMs, entry.message])
}

function chain(events) {
  let prev = ''
  let brokenAt = ''
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const entry = events[i]
    const expected = sha256Hex(`${prev}\n${chainPayload(entry)}`)
    if (entry.hash && entry.hash !== expected) brokenAt = entry.id
    entry.prevHash = prev
    entry.hash = entry.hash && HEX64.test(entry.hash) ? entry.hash : expected
    prev = entry.hash
  }
  return brokenAt
}

export function normalizeSiteLogs(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const seen = new Set()
  const events = (Array.isArray(raw.events) ? raw.events : []).slice(0, MAX_LOGS).reduce((out, item) => {
    const id = text(item?.id, 100)
    const at = text(item?.at, 40)
    if (!id || !at || seen.has(id)) return out
    seen.add(id)
    out.push({
      id,
      at,
      level: ['info', 'warn', 'error'].includes(item.level) ? item.level : 'info',
      kind: text(item.kind, 80),
      actorId: text(item.actorId, 100),
      path: text(item.path, 300),
      status: Number.isFinite(Number(item.status)) ? Math.max(0, Math.min(599, Math.round(Number(item.status)))) : null,
      durationMs: Number.isFinite(Number(item.durationMs)) ? Math.max(0, Math.min(300000, Math.round(Number(item.durationMs)))) : null,
      message: text(item.message, MAX_MESSAGE),
      prevHash: HEX64.test(String(item.prevHash || '')) ? String(item.prevHash) : '',
      hash: HEX64.test(String(item.hash || '')) ? String(item.hash) : '',
    })
    return out
  }, [])
  const brokenAt = chain(events)
  return { version: 1, events, chain: { ok: !brokenAt, brokenAt } }
}

export function appendSiteLog(input, event = {}) {
  const doc = normalizeSiteLogs(input)
  const at = text(event.at || new Date().toISOString(), 40)
  const entry = {
    id: text(event.id || `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`, 100),
    at,
    level: ['info', 'warn', 'error'].includes(event.level) ? event.level : 'info',
    kind: text(event.kind, 80),
    actorId: text(event.actorId, 100),
    path: text(event.path, 300),
    status: event.status ?? null,
    durationMs: event.durationMs ?? null,
    message: text(event.message, MAX_MESSAGE),
    prevHash: '',
    hash: '',
  }
  return normalizeSiteLogs({ events: [entry, ...doc.events] })
}

export function querySiteLogs(input, { level = '', kind = '', limit = 100 } = {}) {
  const wantedLevel = ['info', 'warn', 'error'].includes(level) ? level : ''
  const wantedKind = text(kind, 80)
  const doc = normalizeSiteLogs(input)
  return doc.events
    .filter((event) => (!wantedLevel || event.level === wantedLevel) && (!wantedKind || event.kind === wantedKind))
    .slice(0, Math.max(1, Math.min(200, Number(limit) || 100)))
}

export function verifySiteLogs(input) {
  return normalizeSiteLogs(input).chain
}
