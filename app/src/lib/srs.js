const MIN = 60 * 1000
const DAY = 24 * 60 * MIN

export function isDue(card, now = Date.now()) {
  const due = new Date(card?.srs?.due || 0).getTime()
  return due <= now
}

export function dueLabel(card, now = Date.now()) {
  const due = new Date(card?.srs?.due || 0).getTime()
  if (due <= now) return '现在'
  const diff = due - now
  if (diff < 60 * MIN) return `${Math.max(1, Math.round(diff / MIN))} 分钟后`
  if (diff < 24 * 60 * MIN) return `${Math.round(diff / (60 * MIN))} 小时后`
  const days = Math.round(diff / DAY)
  if (days === 1) return '明天'
  if (days < 30) return `${days} 天后`
  return new Date(due).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export function localDayKey(d = new Date()) {
  const date = d instanceof Date ? d : new Date(d)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export const GRADES = [
  { value: 0, label: '忘记', key: '1', tone: 'warn', hint: '10 分钟后' },
  { value: 1, label: '困难', key: '2', tone: 'neutral', hint: '缩短间隔' },
  { value: 2, label: '记得', key: '3', tone: 'good', hint: '正常间隔' },
  { value: 3, label: '轻松', key: '4', tone: 'best', hint: '拉长间隔' },
]

// 与服务端 SM-2 简化规则保持一致的预览值
export function previewInterval(srs, grade) {
  const s = { ease: 2.5, interval: 0, ...(srs || {}) }
  if (grade === 0) return '10 分钟'
  if (grade === 1) {
    const next = s.interval ? Math.max(1, Math.round(s.interval * 1.2)) : 1
    return `${next} 天`
  }
  if (grade === 2) {
    const next = s.interval ? Math.max(1, Math.round(s.interval * s.ease)) : 2
    return `${next} 天`
  }
  const next = s.interval ? Math.max(2, Math.round(s.interval * s.ease * 1.3)) : 4
  return `${next} 天`
}