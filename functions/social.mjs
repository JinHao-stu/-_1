export const SITE_SOCIAL = { ownerId: '__coisle_site__', key: 'social' }

function clamp(n, min, max, dflt = min) {
  const value = Number(n)
  if (!Number.isFinite(value)) return dflt
  return Math.min(max, Math.max(min, value))
}

function str(value, max = 200) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max)
}

export function normalizeSocialGlobal(input) {
  const src = input && typeof input === 'object' ? input : {}
  const donate = src.donate && typeof src.donate === 'object' ? src.donate : {}
  const qr = String(donate.qr || '')
  return {
    version: 1,
    stars: Math.max(0, Math.round(Number(src.stars) || 0)),
    ratingCount: Math.max(0, Math.round(Number(src.ratingCount) || 0)),
    ratingSum: Math.max(0, Number(src.ratingSum) || 0),
    donate: {
      enabled: Boolean(donate.enabled) && Boolean(qr),
      title: str(donate.title, 80) || '支持 COISLE',
      note: str(donate.note, 300),
      qr: qr.length <= 240000 ? qr : '',
    },
    updatedAt: str(src.updatedAt, 40),
  }
}

export function normalizeSocialUser(input) {
  const src = input && typeof input === 'object' ? input : {}
  return {
    starred: Boolean(src.starred),
    starredAt: src.starred ? str(src.starredAt, 40) : '',
    rating: clamp(src.rating, 0, 5, 0),
    ticket: str(src.ticket, 220),
    updatedAt: str(src.updatedAt, 40),
  }
}

export function makeTicket(now = new Date()) {
  const code = Math.random().toString(36).slice(2, 8).toUpperCase()
  return `COISLE · 共屿入场券 #${String(Math.floor(now.getTime() / 1000)).slice(-6)}-${code}`
}

export function publicSocial(globalDoc, userDoc) {
  const global = normalizeSocialGlobal(globalDoc)
  const user = normalizeSocialUser(userDoc)
  const avg = global.ratingCount ? global.ratingSum / global.ratingCount : 0
  return {
    stars: global.stars,
    starCount: global.stars,
    starred: user.starred,
    ticket: user.ticket,
    rating: {
      average: Math.round(avg * 10) / 10,
      count: global.ratingCount,
      mine: user.rating,
    },
    donate: global.donate,
  }
}