// 用量仪表盘共用的小工具：日期键、数字格式与变化率。
// 日期键跟随服务端统计时区（Asia/Shanghai），避免浏览器时区造成「今日」错位。
const TIME_ZONE = 'Asia/Shanghai'
const DAY_MS = 86400000

let dayFormatter = null
try {
  dayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  })
} catch { dayFormatter = null }

function pad(value) {
  return String(value).padStart(2, '0')
}

export function serverDayKey(date = new Date()) {
  if (dayFormatter) {
    try {
      const text = dayFormatter.format(date)
      if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
    } catch { /* fall through */ }
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function shiftDayKey(key, delta) {
  const parts = String(key || '').split('-').map(Number)
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return key
  const time = Date.UTC(parts[0], parts[1] - 1, parts[2]) + delta * DAY_MS
  const date = new Date(time)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

/** 以今天为终点，返回 count 个日期键（旧 → 新）。endOffset 为提前的天数。 */
export function rangeKeys(count, endOffset = 0) {
  const today = serverDayKey(new Date())
  const keys = []
  for (let i = count - 1; i >= 0; i -= 1) keys.push(shiftDayKey(today, -(i + endOffset)))
  return keys
}

export function keyLabel(key) {
  const parts = String(key || '').split('-')
  if (parts.length !== 3) return String(key || '')
  return `${Number(parts[1])}月${Number(parts[2])}日`
}

export function formatCompact(value) {
  const n = Number(value) || 0
  if (!Number.isFinite(n)) return '0'
  const abs = Math.abs(n)
  if (abs >= 1e8) return `${trim((n / 1e8).toFixed(2))}亿`
  if (abs >= 1e4) return `${trim((n / 1e4).toFixed(2))}万`
  return Math.round(n).toLocaleString('zh-CN')
}

function trim(text) {
  return String(text).replace(/\.?0+$/, '')
}

export function formatFull(value) {
  const n = Number(value) || 0
  return Math.round(n).toLocaleString('zh-CN')
}

/** 无法计算（上一周期为 0 或缺失）时返回 null，界面不显示变化标签。 */
export function pctChange(current, previous) {
  const cur = Number(current) || 0
  const prev = Number(previous) || 0
  if (!(prev > 0) || !Number.isFinite(cur)) return null
  return ((cur - prev) / prev) * 100
}

export function formatDelta(value) {
  if (value == null || !Number.isFinite(value)) return ''
  const rounded = Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1)
  return `${value > 0 ? '+' : ''}${trim(rounded)}%`
}

export function deltaDirection(value) {
  if (value == null || !Number.isFinite(value)) return 'flat'
  if (value > 0.05) return 'up'
  if (value < -0.05) return 'down'
  return 'flat'
}