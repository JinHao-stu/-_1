// 本地个人资料 / 主题强调色（浏览器 localStorage）
// 说明：这些键只存在于当前浏览器，不进入 data/config.json，也不经过服务端。
import './theme-accent.css'

export const PROFILE_KEYS = {
  name: 'coisle.profile.name',
  bio: 'coisle.profile.bio',
  status: 'coisle.profile.status',
  statusIcon: 'coisle.profile.statusIcon',
  avatar: 'coisle.profile.avatar',
  cardAccent: 'coisle.profile.cardAccent',
  themeAccent: 'coisle.theme.accent',
  memberCode: 'coisle.profile.memberCode',
  uid: 'coisle.profile.uid',
  onboarded: 'coisle.onboarded',
  admin: 'coisle.admin',
}

// QQ 式「灵动状态」：图标 + 默认状态文案 + 全局 AI 的讲授策略
export const STATUS_PRESETS = [
  { key: 'focus', label: '专注', hint: '深读 · 勿扰', text: '专注中 · 正在深读', color: '#b04f7a', style: '少铺垫，先给结论与关键推导，再用一两句话点出易错点。' },
  { key: 'study', label: '学习中', hint: '边读边记', text: '学习中 · 边读边记', color: '#2a8a74', style: '分步骤讲解，每一步配一个具体例子，讲完给一个自测问题。' },
  { key: 'sprint', label: '冲刺', hint: '截止临近', text: '冲刺中 · 截止临近', color: '#c0763d', style: '先给最短可行路径与检查清单，压缩铺垫，优先解决卡点。' },
  { key: 'chill', label: '放松', hint: '慢一点', text: '放松 · 慢慢来', color: '#6b8b5e', style: '语气轻松，多用类比和生活化例子，允许绕一点路把直觉讲透。' },
  { key: 'sleep', label: '休息', hint: '低电量', text: '休息中 · 低电量模式', color: '#7a6ba8', style: '回答尽量短，只保留必要结论和一句提醒，不展开长推导。' },
  { key: 'busy', label: '忙碌', hint: '请短答', text: '忙碌 · 请短答', color: '#b7864c', style: '第一行直接给可直接执行的答案，细节折叠成要点列表。' },
]

export function findStatusPreset(key) {
  return STATUS_PRESETS.find((p) => p.key === key) || STATUS_PRESETS[0]
}

// 全局 AI 读取的个人上下文（称呼 / 状态 / 简介 → 讲授方式）
export function buildPersona(profile) {
  const preset = findStatusPreset(profile?.statusIcon)
  return {
    name: (profile?.name || '学习者').trim(),
    status: (profile?.status || '').trim(),
    bio: (profile?.bio || '').trim(),
    icon: preset.key,
    iconLabel: preset.label,
    teachingStyle: preset.style,
  }
}

export function personaPrompt(persona) {
  if (!persona) return ''
  return [
    `关于用户（请悄悄用于调整讲授方式，不要逐字复述）：`,
    `- 称呼：${persona.name}`,
    persona.status ? `- 当前状态：${persona.status}（${persona.iconLabel}）` : `- 当前状态：${persona.iconLabel}`,
    persona.bio ? `- 简介：${persona.bio}` : '',
    `- 讲授方式：${persona.teachingStyle}`,
  ].filter(Boolean).join('\n')
}


export const ACCENT_OPTIONS = [
  { key: 'rose', label: '玫瑰', hint: '瓷玫瑰 · 默认', swatch: 'linear-gradient(135deg, #a8446a, #7a63d6)' },
  { key: 'iris', label: '鸢尾', hint: '冷紫 · 专注', swatch: 'linear-gradient(135deg, #6d5bd0, #b04f7a)' },
  { key: 'teal', label: '青瓷', hint: '青绿 · 平静', swatch: 'linear-gradient(135deg, #1f8a74, #4d7fb5)' },
  { key: 'ink', label: '墨玉', hint: '墨色 · 克制', swatch: 'linear-gradient(135deg, #4a4560, #7a63d6)' },
]

export const DEFAULT_PROFILE = {
  name: '学习者',
  bio: '把知识拆成可验证的下一步。',
  status: '本地优先 · 正在构建自己的知识库',
  statusIcon: 'focus',
  avatar: '',
  cardAccent: 'rose',
}

import { readScoped, writeScoped, setOwnerScope } from '../lib/owner-scope.js'
import { api } from '../lib/api.js'

const isAccent = (key) => ACCENT_OPTIONS.some((o) => o.key === key)

function read(key, fallback = '') {
  try { return readScoped(key) ?? fallback } catch { return fallback }
}

export function loadMemberCode() {
  const existing = read(PROFILE_KEYS.memberCode, '')
  if (/^MEM-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(existing)) return existing
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const random = (length) => {
    try {
      const bytes = new Uint8Array(length)
      crypto.getRandomValues(bytes)
      return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('')
    } catch {
      return Array.from({ length }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('')
    }
  }
  const code = `MEM-${random(4)}-${random(4)}`
  try { writeScoped(PROFILE_KEYS.memberCode, code) } catch { /* 本地存储被拒时仍返回本次编号 */ }
  return code
}

// ---------------------------------------------------------------------------
// 身份卡唯一编号（uid + MEM-XXXX-XXXX）
// - 云端：uid = SHA-256('coisle:' + user.id) 前 16 位 hex，稳定且不暴露账号 id；
//   code 再由 uid 派生，因此同一账号跨设备一致。
// - 本地 / 无 WebCrypto：uid = crypto.randomUUID()，按 owner 作用域持久化。
// - 旧随机 memberCode：本地身份下沿用旧 code 并补一个 uid；云端身份始终用派生 code，
//   否则跨设备会不一致。
// ---------------------------------------------------------------------------
const UID_PATTERN = /^[0-9a-zA-Z-]{8,64}$/
const MEMBER_CODE_PATTERN = /^MEM-[0-9A-Z]{4}-[0-9A-Z]{4}$/
const BASE36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function randomUid() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch { /* fall through */ }
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      return bytesToHex(crypto.getRandomValues(new Uint8Array(16)))
    }
  } catch { /* fall through */ }
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

// 无 WebCrypto 时用于派生 code 的确定性兜底（FNV-1a 64 位）。
function fnv1a64Hex(input) {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  for (const char of String(input)) {
    hash ^= BigInt(char.codePointAt(0))
    hash = (hash * prime) & 0xffffffffffffffffn
  }
  return hash.toString(16)
}

export async function sha256Hex(input) {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : null
  if (!subtle || typeof subtle.digest !== 'function' || typeof TextEncoder === 'undefined') return ''
  try {
    const data = new TextEncoder().encode(String(input))
    const digest = await subtle.digest('SHA-256', data)
    return bytesToHex(new Uint8Array(digest))
  } catch {
    return ''
  }
}

function base36FromHex(hex, length = 8) {
  if (!hex) return ''
  let value = BigInt(`0x${hex}`)
  if (value === 0n) return '0'.repeat(length)
  let out = ''
  while (value > 0n) {
    out = BASE36[Number(value % 36n)] + out
    value /= 36n
  }
  return out.length >= length ? out.slice(0, length) : out.padStart(length, '0')
}

/** code 由 uid 哈希派生：SHA-256 → base36 前 8 位（无 WebCrypto 时用 FNV-1a）。 */
export async function deriveMemberCode(uid) {
  const digest = (await sha256Hex(`coisle:code:${uid}`)) || fnv1a64Hex(`coisle:code:${uid}`)
  const digits = base36FromHex(digest, 8)
  return `MEM-${digits.slice(0, 4)}-${digits.slice(4, 8)}`
}

async function uidFromAccountId(accountId) {
  const digest = await sha256Hex(`coisle:${accountId}`)
  return digest ? digest.slice(0, 16) : ''
}

/**
 * 读取身份卡唯一编号。owner 就绪（Shell 的 /api/me）后再次调用即可完成对齐。
 * @returns {Promise<{ uid: string, code: string }>}
 */
export async function loadIdentityCard() {
  let ownerId = ''
  let cloudUserId = ''
  try {
    const me = await api('/api/me')
    ownerId = String(me?.user?.id || '')
    // 本地降级服务也返回 local-user；只有云端响应才算账号身份。
    if (me?.cloud === true && ownerId) cloudUserId = ownerId
  } catch { /* 离线 / 未登录：按本地身份处理 */ }
  // 先对齐 owner 作用域，避免把 uid 写进 guest 命名空间。
  if (ownerId) setOwnerScope(ownerId)

  const storedUid = read(PROFILE_KEYS.uid, '')
  const storedCode = read(PROFILE_KEYS.memberCode, '')

  let uid = cloudUserId ? await uidFromAccountId(cloudUserId) : ''
  if (!uid && UID_PATTERN.test(storedUid)) uid = storedUid
  if (!uid) uid = randomUid()

  let code = ''
  if (cloudUserId) {
    code = await deriveMemberCode(uid)
  } else if (MEMBER_CODE_PATTERN.test(storedCode)) {
    // 兼容旧随机编号：已有旧 code 时沿用，并补上刚生成的 uid。
    code = storedCode
  } else {
    code = await deriveMemberCode(uid)
  }

  try { writeScoped(PROFILE_KEYS.uid, uid) } catch { /* 本地存储被拒时仍返回本次编号 */ }
  try { writeScoped(PROFILE_KEYS.memberCode, code) } catch { /* 本地存储被拒时仍返回本次编号 */ }
  return { uid, code }
}

export function loadProfileSettings() {
  return {
    name: read(PROFILE_KEYS.name, DEFAULT_PROFILE.name) || DEFAULT_PROFILE.name,
    bio: read(PROFILE_KEYS.bio, DEFAULT_PROFILE.bio),
    status: read(PROFILE_KEYS.status, DEFAULT_PROFILE.status),
    statusIcon: findStatusPreset(read(PROFILE_KEYS.statusIcon, DEFAULT_PROFILE.statusIcon)).key,
    avatar: read(PROFILE_KEYS.avatar, ''),
    cardAccent: isAccent(read(PROFILE_KEYS.cardAccent, 'rose')) ? read(PROFILE_KEYS.cardAccent, 'rose') : 'rose',
  }
}

// 返回 false 表示浏览器存储拒绝（例如 avatar 超出配额）
export function saveProfileField(key, value) {
  const storageKey = PROFILE_KEYS[key]
  if (!storageKey) return true
  try {
    writeScoped(storageKey, String(value ?? ''))
    return true
  } catch {
    return false
  }
}

export function loadAccentTheme() {
  const key = read(PROFILE_KEYS.themeAccent, 'rose')
  return isAccent(key) ? key : 'rose'
}

// 写入 documentElement 的 data-theme-accent，并记住选择
export function applyAccentTheme(key) {
  const safe = isAccent(key) ? key : 'rose'
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme-accent', safe)
  }
  try { writeScoped(PROFILE_KEYS.themeAccent, safe) } catch { /* ignore */ }
  return safe
}

// 应用启动时恢复：SettingsView / ProfileView 都会被 Shell 静态导入，
// 因此这个模块在首屏就会执行，不依赖用户先打开设置页。
if (typeof document !== 'undefined') {
  applyAccentTheme(loadAccentTheme())
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('无法解析图片文件'))
    img.src = src
  })
}

// FileReader → localStorage；过大的图片用 canvas 缩到 384px 再存，避免撑爆配额
export async function fileToAvatarDataUrl(file) {
  if (!file) throw new Error('没有选择图片')
  const type = String(file.type || '')
  if (!/^image\/(png|jpe?g|webp|gif)$/i.test(type)) {
    throw new Error('请选择 PNG / JPG / WebP / GIF 图片')
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('图片过大（上限 8MB）')
  }

  const raw = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
  if (!raw) throw new Error('读取图片失败')
  if (type === 'image/gif') return raw
  if (raw.length <= 420 * 1024) return raw

  const img = await loadImage(raw)
  const max = 384
  const width = img.width || max
  const height = img.height || max
  const scale = Math.min(1, max / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return raw
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  const webp = canvas.toDataURL('image/webp', 0.86)
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.86)
}