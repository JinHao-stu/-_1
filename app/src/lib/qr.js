// 二维码工具：把 qrcode-generator（vendored，MIT）包装成矩阵 + SVG path。
// 内容统一走 Byte 模式、默认 ECC M；模块矩阵不含静区，绘制时由调用方补足。
import qrcode from './qr-generator.js'

export const QR_EC_LEVEL = 'M'
export const QR_QUIET_ZONE = 4

/**
 * 生成二维码矩阵（不含静区）。
 * @returns {{ text: string, ecLevel: string, version: number, size: number, modules: boolean[][] }}
 */
export function createQrMatrix(value, { ecLevel = QR_EC_LEVEL } = {}) {
  const text = String(value ?? '')
  if (!text) throw new Error('二维码内容不能为空')
  const level = /^[LMQH]$/.test(ecLevel) ? ecLevel : QR_EC_LEVEL
  // typeNumber 0 = 自动选择最小可用版本
  const qr = qrcode(0, level)
  qr.addData(text, 'Byte')
  qr.make()
  const size = qr.getModuleCount()
  const modules = Array.from({ length: size }, (_, row) => (
    Array.from({ length: size }, (_, col) => Boolean(qr.isDark(row, col)))
  ))
  return { text, ecLevel: level, version: (size - 17) / 4, size, modules }
}

/**
 * 把矩阵转成单条 SVG path（连续小方块），坐标已含静区偏移。
 * @returns {{ d: string, units: number, quiet: number, bounds: { minX:number, minY:number, maxX:number, maxY:number } }}
 */
export function qrPath(modules, { quiet = QR_QUIET_ZONE } = {}) {
  const size = Array.isArray(modules) ? modules.length : 0
  if (!size) throw new Error('二维码矩阵为空')
  const offset = Math.max(0, Math.floor(Number(quiet) || 0))
  const parts = []
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let row = 0; row < size; row += 1) {
    const line = modules[row]
    if (!Array.isArray(line) || line.length !== size) throw new Error('二维码矩阵行格式错误')
    for (let col = 0; col < size; col += 1) {
      if (!line[col]) continue
      const x = col + offset
      const y = row + offset
      parts.push(`M${x} ${y}h1v1h-1z`)
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x + 1 > maxX) maxX = x + 1
      if (y + 1 > maxY) maxY = y + 1
    }
  }
  if (!parts.length) throw new Error('二维码矩阵没有深色模块')
  return {
    d: parts.join(''),
    units: size + offset * 2,
    quiet: offset,
    bounds: { minX, minY, maxX, maxY },
  }
}

/** 身份卡二维码内容：COISLE:1:<code>:<uid> */
export const QR_PAYLOAD_PREFIX = 'COISLE:1'

export function qrPayload(code, uid, card = {}) {
  const memberCode = String(code || '').trim()
  const identity = String(uid || '').trim()
  if (!memberCode) return ''
  // 优先编码一个可被手机相机直接打开的名片页；本地/旧环境保留 COISLE:1 协议。
  let origin = ''
  try { origin = String(window.location.origin || '') } catch { /* SSR */ }
  if (origin && /^https?:\/\//i.test(origin)) {
    const base = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])/i.test(origin)
      ? 'https://coisle-3b1z9etuvpl.qoder.zone'
      : origin
    const params = new URLSearchParams()
    if (card.name) params.set('n', String(card.name).slice(0, 24))
    if (card.status) params.set('s', String(card.status).slice(0, 48))
    if (card.accent) params.set('a', String(card.accent).slice(0, 16))
    const query = params.toString()
    return `${base.replace(/\/+$/, '')}/#u/${encodeURIComponent(memberCode)}${query ? `?${query}` : ''}`
  }
  if (!identity) return ''
  return `${QR_PAYLOAD_PREFIX}:${memberCode}:${identity}`
}