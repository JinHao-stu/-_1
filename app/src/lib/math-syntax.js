/**
 * 公式分词器：Markdown 与 MathText 共用。
 * 支持 $...$、$$...$$、\(...\)、\[...\]；保护行内代码；带货币启发式。
 * 输出 [{ type:'text'|'code'|'math', text?, tex?, block? }]
 */

const CURRENCY_AFTER = /[\d元块角分万千百亿年月日号%％]/

function isLikelyMath(inner, source, open, close) {
  const body = String(inner || '')
  if (!body.trim()) return false
  if (body.length > 2000) return false
  if (body.includes('$')) return false
  const compact = body.trim()
  // 纯数字 + 相邻数字/货币单位：更像价格，不当公式
  if (/^[\d.,]+$/.test(compact)) {
    const before = source[open - 1] || ''
    const after = source[close + 1] || ''
    if (/\d/.test(before) || /\d/.test(after) || CURRENCY_AFTER.test(after)) return false
  }
  if (/\d/.test(source[open - 1] || '') && /\d/.test(source[close + 1] || '')) return false
  // 紧邻数字的 `$...$` 只有在内容明显像公式时才认（避免 $5-$10、$100，售价$150）
  const adjacentDigit = /\d/.test(source[open - 1] || '') || /\d/.test(source[close + 1] || '')
  if (adjacentDigit && !/[A-Za-z\\^_=]/.test(compact)) return false
  return true
}

export function splitMath(input) {
  const source = String(input ?? '')
  const parts = []
  let index = 0
  let textStart = 0
  const pushText = (end) => {
    // \$ 是转义的美元符号：正文里还原成 $，不参与公式配对
    if (end > textStart) parts.push({ type: 'text', text: source.slice(textStart, end).replace(/\\\$/g, '$') })
  }

  while (index < source.length) {
    const char = source[index]
    if (char === '\\' && source[index + 1] === '$') { index += 2; continue }
    if (char === '`') {
      const end = source.indexOf('`', index + 1)
      if (end > index + 1 && !source.slice(index + 1, end).includes('\n')) {
        pushText(index)
        parts.push({ type: 'code', text: source.slice(index + 1, end) })
        index = end + 1
        textStart = index
        continue
      }
      index += 1
      continue
    }
    if (source.startsWith('$$', index)) {
      const end = source.indexOf('$$', index + 2)
      if (end > index + 2) {
        pushText(index)
        parts.push({ type: 'math', tex: source.slice(index + 2, end).trim(), block: true })
        index = end + 2
        textStart = index
        continue
      }
      index += 2
      continue
    }
    if (source.startsWith('\\[', index)) {
      const end = source.indexOf('\\]', index + 2)
      if (end > index + 2) {
        pushText(index)
        parts.push({ type: 'math', tex: source.slice(index + 2, end).trim(), block: true })
        index = end + 2
        textStart = index
        continue
      }
      index += 2
      continue
    }
    if (source.startsWith('\\(', index)) {
      const end = source.indexOf('\\)', index + 2)
      if (end > index + 2) {
        pushText(index)
        parts.push({ type: 'math', tex: source.slice(index + 2, end).trim(), block: false })
        index = end + 2
        textStart = index
        continue
      }
      index += 2
      continue
    }
    if (char === '$') {
      const newline = source.indexOf('\n', index + 1)
      const limit = newline === -1 ? source.length : newline
      const end = source.indexOf('$', index + 1)
      if (end > index + 1 && end < limit && isLikelyMath(source.slice(index + 1, end), source, index, end)) {
        pushText(index)
        parts.push({ type: 'math', tex: source.slice(index + 1, end).trim(), block: false })
        index = end + 1
        textStart = index
        continue
      }
    }
    index += 1
  }
  pushText(source.length)
  return parts
}

/** 兼容旧接口：MathText 用的 segments。 */
export function parseMathSegments(input) {
  return splitMath(input).map((part) => {
    if (part.type === 'math') return { type: part.block ? 'block' : 'inline', tex: part.tex }
    if (part.type === 'code') return { type: 'text', text: part.text }
    return { type: 'text', text: part.text }
  })
}