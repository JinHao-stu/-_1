/**
 * 前后端路由兼容检查（供 dev/audit.mjs 使用）。
 * 后端用 path === '/api/x'、path.startsWith('/api/x')、path.match(/^\/api\/x\/([^/]+)$/) 三种方式声明；
 * 前端用 api('/api/x') / apiUrl(`/api/x/${id}`) 调用。两边归一化后对比，找出前端调用了但后端没有的接口。
 */
const SEG_MARK = String.fromCharCode(1)

export function collectBackendRoutes(source) {
  const literals = new Set()
  const prefixes = new Set()
  const patterns = []

  for (const match of source.matchAll(/(?:path|pathname)\s*===\s*['"]([^'"]*\/api\/[^'"]+)['"]/g)) literals.add(match[1])
  for (const match of source.matchAll(/(?:path|pathname)\.startsWith\(\s*['"]([^'"]*\/api\/[^'"]+)['"]/g)) prefixes.add(match[1])

  // 直接扫描源码里的正则字面量文本，避免再写一个脆弱的“元正则”
  const NL = String.fromCharCode(10)
  const lines = source.split(NL)
  for (const line of lines) {
    const marker = line.indexOf('pathname.match(')
    const at = marker !== -1 ? marker : line.indexOf('path.match(')
    if (at === -1) continue
    const open = line.indexOf('/', at + 'path'.length)
    if (open === -1) continue
    let close = -1
    let inClass = false
    for (let i = open + 1; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '\\') { i += 1; continue }
      if (ch === '[') { inClass = true; continue }
      if (ch === ']') { inClass = false; continue }
      if (ch === '/' && !inClass) { close = i; break }
    }
    if (close === -1) continue
    const body = line.slice(open + 1, close)
    if (!body.includes('api')) continue
    try {
      patterns.push({ regex: new RegExp(body), source: body })
    } catch {
      // 无法解析就跳过，交给构建/测试去暴露
    }
  }

  return { literals, prefixes, patterns }
}

/** 把前端端点（可能含 ${id} 或 :id）转成一个只匹配该端点形状的 RegExp */
export function endpointToRegex(endpoint) {
  const parts = endpoint
    .replace(/\$\{[^}]*\}/g, SEG_MARK)
    .replace(/:[A-Za-z_][A-Za-z0-9_]*/g, SEG_MARK)
    .split(SEG_MARK)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`^${parts.join('[^/]+')}$`)
}

export function collectFrontendEndpoints(files, read) {
  const used = new Map()
  for (const file of files) {
    const text = read(file) || ''
    for (const match of text.matchAll(/['"`]([^'"`\s]*\/api\/[A-Za-z0-9_\-/:.${}\s]+)['"`]/g)) {
      const endpoint = match[1].trim()
      if (!endpoint.startsWith('/api/') || endpoint.length < 6) continue
      if (!used.has(endpoint)) used.set(endpoint, file)
    }
  }
  return used
}

/**
 * 后端路由正则（源码里以 /api/x/{id} 形式书写的）转成可比较的形状：
 * 捕获组 -> [^/]+，字符类保持原样。
 */
function patternToShape(source) {
  let out = ''
  let inClass = false
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '\\') {
      const next = source[i + 1]
      out += next === '/' ? '/' : ch + (next ?? '')
      i += 1
      continue
    }
    if (ch === '[') { inClass = true; out += ch; continue }
    if (ch === ']') { inClass = false; out += ch; continue }
    if (!inClass && (ch === '(' || ch === ')')) {
      // ([^/]+) 这类捕获组整体替换为通配段
      if (ch === '(') {
        const end = source.indexOf(')', i)
        if (end !== -1) { out += '[^/]+'; i = end; continue }
      }
      out += ch
      continue
    }
    out += ch
  }
  return out
}

export function findUnmatchedEndpoints(used, routes) {
  const unmatched = []
  for (const [endpoint, where] of used) {
    const shape = endpointToRegex(endpoint)
    const plain = endpoint.replace(/\$\{[^}]*\}/g, 'x').replace(/:[A-Za-z_][A-Za-z0-9_]*/g, 'x')
    const hit =
      [...routes.literals].some((lit) => lit === endpoint || shape.test(lit) || lit === plain) ||
      routes.patterns.some(({ regex, source }) => {
        if (regex.test(plain)) return true
        try {
          return new RegExp(`^${patternToShape(source).replace(/^\\?/, '').replace(/\$$/, '')}$`).test(endpoint)
        } catch {
          return false
        }
      }) ||
      [...routes.prefixes].some((pre) => plain.startsWith(pre) || shape.test(pre))
    if (!hit) unmatched.push({ endpoint, where })
  }
  return unmatched
}
