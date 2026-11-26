// 判断 `$...$` 里的内容是否值得当公式渲染。
// 目的：避免把「价格 $5 与 $6」这类货币文本误判为公式。
export function looksLikeMath(input) {
  const s = String(input ?? '').trim()
  if (!s) return false
  if (/^\d[\d.,]*$/.test(s)) return false
  if (/^\d+\s*(元|块|美元|欧元|日元|dollars?|usd|rmb|cny)/i.test(s)) return false
  const hasSignal = /[\\^_{}=<>]|[+\-*/×÷±≤≥≠≈·∞∫∑√∏π]|[A-Za-z\u0370-\u03ff]/.test(s)
  if (!hasSignal) return false
  // 以数字 + 空格开头、又没有任何数学符号的，基本是自然语言或货币
  if (/^\d+\s/.test(s) && !/[\\^_{}=<>+\-*/×÷±≤≥≠]/.test(s)) return false
  return true
}

const BLOCK_CLOSE = '$$'

export function parseMathSegments(input) {
  const source = String(input ?? '')
  const segments = []
  let cursor = 0
  let text = ''
  const flush = () => {
    if (text) segments.push({ type: 'text', text })
    text = ''
  }
  const pushMath = (type, raw) => {
    const tex = raw.trim()
    if (!tex) { text += type === 'block' ? `$$${raw}$$` : `$${raw}$`; return }
    flush()
    segments.push({ type, tex })
  }

  while (cursor < source.length) {
    // 转义的美元符号
    if (source[cursor] === '\\' && source[cursor + 1] === '$') {
      text += '$'
      cursor += 2
      continue
    }
    // \[ ... \] → 块级公式
    if (source.startsWith('\\[', cursor)) {
      const end = source.indexOf('\\]', cursor + 2)
      if (end >= 0) {
        pushMath('block', source.slice(cursor + 2, end))
        cursor = end + 2
        continue
      }
    }
    // \( ... \) → 行内公式
    if (source.startsWith('\\(', cursor)) {
      const end = source.indexOf('\\)', cursor + 2)
      if (end >= 0) {
        const body = source.slice(cursor + 2, end)
        if (looksLikeMath(body)) {
          pushMath('inline', body)
          cursor = end + 2
          continue
        }
      }
    }
    // $$ ... $$
    if (source.startsWith(BLOCK_CLOSE, cursor)) {
      const end = source.indexOf(BLOCK_CLOSE, cursor + 2)
      if (end >= 0) {
        pushMath('block', source.slice(cursor + 2, end))
        cursor = end + 2
        continue
      }
    }
    // $ ... $
    if (source[cursor] === '$') {
      const end = source.indexOf('$', cursor + 1)
      if (end > cursor + 1 && !source.slice(cursor + 1, end).includes('\n')) {
        const body = source.slice(cursor + 1, end)
        if (looksLikeMath(body)) {
          pushMath('inline', body)
          cursor = end + 1
          continue
        }
      }
    }
    text += source[cursor]
    cursor += 1
  }
  flush()
  return segments
}