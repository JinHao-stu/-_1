// 本机提醒：只存在 localStorage，不上传、不需要推送权限。
// 由 Shell 每 20 秒检查一次；到点后通过灵动岛响铃 + 应用内提示，并在提醒列表里标记已触发。
// 注意：浏览器关闭时不会触发；这是有意的隐私取舍，不做后台常驻。

const KEY = 'coisle.reminders.v1'
const DAY = 24 * 60 * 60 * 1000

function safeParse(raw) {
  try {
    const data = JSON.parse(raw || '[]')
    return Array.isArray(data) ? data.filter((item) => item && item.id && item.text && Number.isFinite(Number(item.at))) : []
  } catch {
    return []
  }
}

export function readReminders() {
  try { return safeParse(localStorage.getItem(KEY)) } catch { return [] }
}

function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-80))) } catch { /* ignore */ }
  return list
}

export function addReminder({ text, at, source = 'global' } = {}, now = Date.now()) {
  const body = String(text || '').trim().slice(0, 160)
  const when = Number(at)
  if (!body) return { ok: false, error: '提醒内容不能为空' }
  if (!Number.isFinite(when) || when <= now - 60_000) return { ok: false, error: '提醒时间需要晚于现在' }
  const reminder = {
    id: `rem_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    text: body,
    at: when,
    source: String(source || 'global').slice(0, 80),
    createdAt: new Date(now).toISOString(),
    firedAt: null,
  }
  write([...readReminders(), reminder])
  return { ok: true, reminder }
}

export function dueReminders(now = Date.now()) {
  return readReminders().filter((item) => !item.firedAt && Number(item.at) <= now)
}

export function markFired(id, now = Date.now()) {
  const list = readReminders().map((item) => (item.id === id ? { ...item, firedAt: new Date(now).toISOString() } : item))
  write(list)
  return list
}

export function removeReminder(id) {
  const list = readReminders().filter((item) => item.id !== id)
  write(list)
  return list
}

/** 用今天的日期补上时分；如果已经过去，则顺延到明天。 */
function atClock(hour, minute, now) {
  const base = new Date(now)
  const target = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0)
  if (target.getTime() <= now + 30_000) target.setTime(target.getTime() + DAY)
  return target.getTime()
}

/**
 * 解析中文提醒：
 *   「20:30 背单词」「8 点提醒我交作业」「30 分钟后喝水」「明天 9 点开会」
 * 返回 { text, at } 或 null。解析不出来时由调用方要求用户补时间。
 */
export function parseReminder(raw, now = Date.now()) {
  const source = String(raw || '').replace(/^提醒我\s*[：:]?\s*/, '').trim()
  if (!source) return null
  let at = null
  let rest = source

  const inMinutes = source.match(/(\d{1,3})\s*分钟(?:后|以后|之后)/)
  const inHours = source.match(/(\d{1,2})\s*(?:个)?小时(?:后|以后|之后)/)
  const tomorrow = source.match(/明天\s*(?:早上|上午|下午|晚上)?\s*(\d{1,2})\s*[:：点]\s*(\d{1,2})?/)
  const clock = source.match(/(?:今天|今晚|早上|上午|下午|晚上)?\s*(\d{1,2})\s*[:：点]\s*(\d{1,2})?\s*(?:分)?/)

  if (inMinutes) {
    at = now + Number(inMinutes[1]) * 60_000
    rest = source.replace(inMinutes[0], '')
  } else if (inHours) {
    at = now + Number(inHours[1]) * 60 * 60_000
    rest = source.replace(inHours[0], '')
  } else if (tomorrow) {
    let hour = Number(tomorrow[1])
    const minute = Number(tomorrow[2] || 0)
    if (/(下午|晚上)/.test(tomorrow[0]) && hour < 12) hour += 12
    const base = new Date(now)
    at = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, hour, minute, 0, 0).getTime()
    rest = source.replace(tomorrow[0], '')
  } else if (clock) {
    let hour = Number(clock[1])
    const minute = Number(clock[2] || 0)
    if (hour > 23 || minute > 59) return null
    if (/(下午|晚上)/.test(clock[0]) && hour < 12) hour += 12
    at = atClock(hour, minute, now)
    rest = source.replace(clock[0], '')
  } else {
    return null
  }

  const text = rest.replace(/^(提醒我|记得|要|去|该)/, '').replace(/[，,。；;\s]+$/g, '').trim()
  if (!text) return null
  return { text: text.slice(0, 120), at }
}

export function formatReminder(rem, now = Date.now()) {
  const at = new Date(rem.at)
  const sameDay = new Date(now).toDateString() === at.toDateString()
  const hh = String(at.getHours()).padStart(2, '0')
  const mm = String(at.getMinutes()).padStart(2, '0')
  return sameDay
    ? `今天 ${hh}:${mm}`
    : `${at.getMonth() + 1} 月 ${at.getDate()} 日 ${hh}:${mm}`
}