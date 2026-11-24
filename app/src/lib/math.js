export function parseMathSegments(input) {
  const source = String(input ?? '')
  const segments = []
  let cursor = 0
  let text = ''
  const flush = () => {
    if (text) segments.push({ type: 'text', text })
    text = ''
  }
  while (cursor < source.length) {
    if (source[cursor] === '\\' && source[cursor + 1] === '$') {
      text += '$'
      cursor += 2
      continue
    }
    if (source.startsWith('$$', cursor)) {
      const end = source.indexOf('$$', cursor + 2)
      if (end >= 0) {
        flush()
        segments.push({ type: 'block', tex: source.slice(cursor + 2, end).trim() })
        cursor = end + 2
        continue
      }
    }
    if (source[cursor] === '$') {
      const end = source.indexOf('$', cursor + 1)
      if (end > cursor + 1 && !source.slice(cursor + 1, end).includes('\n')) {
        flush()
        segments.push({ type: 'inline', tex: source.slice(cursor + 1, end).trim() })
        cursor = end + 1
        continue
      }
    }
    text += source[cursor]
    cursor += 1
  }
  flush()
  return segments
}
