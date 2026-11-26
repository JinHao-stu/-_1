import React, { useMemo, useState } from 'react'
import MathView from './math.jsx'
import { looksLikeMath } from './math.js'

// 轻量 Markdown 渲染器（React 元素，不使用 innerHTML）：
// 标题 / 段落 / 列表（可嵌套）/ 表格 / 引用 / 代码 / 图片 / 双链 / 标签 / 行内公式。
// 目标是与 Obsidian 常见写法 + 聊天模型的输出兼容，而不是完整实现 CommonMark。

// 模型常写 \(..\) 与 \[..]：统一成 $ 语法，但不改动代码围栏与行内代码。
function normalizeMathDelimiters(raw) {
  const source = String(raw ?? '')
  if (!/\\\(|\\\[/.test(source)) return source
  const convert = (chunk) => {
    const stash = []
    let text = chunk.replace(/(`+)([\s\S]*?)\1/g, (m) => {
      stash.push(m)
      return `\u0000${stash.length - 1}\u0000`
    })
    text = text
      .replace(/\\\[([\s\S]*?)\\\]/g, (_m, body) => `$$${body}$$`)
      .replace(/\\\(([\s\S]*?)\\\)/g, (_m, body) => `$${body}$`)
    return text.replace(/\u0000(\d+)\u0000/g, (_m, n) => stash[Number(n)] ?? '')
  }
  const out = []
  let buf = []
  let inFence = false
  let fenceChar = ''
  const flush = () => { if (buf.length) { out.push(convert(buf.join('\n'))); buf = [] } }
  for (const line of source.split('\n')) {
    const fence = line.match(/^\s*(`{3,}|~{3,})/)
    if (fence) {
      flush()
      if (!inFence) { inFence = true; fenceChar = fence[1][0] }
      else if (line.trim()[0] === fenceChar) { inFence = false }
      out.push(line)
      continue
    }
    if (inFence) out.push(line)
    else buf.push(line)
  }
  flush()
  return out.join('\n')
}

function safeUrl(raw) {
  try {
    const u = new URL(String(raw), 'https://coisle.local')
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') return String(raw)
  } catch { /* ignore */ }
  return null
}

const CJK = /[\u2e80-\u2fff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/

const RULES = [
  { name: 'esc', re: /\\([\\`*_{}\[\]()#+\-.!$>~=|])/y },
  { name: 'code', re: /(`+)([\s\S]*?)\1/y },
  { name: 'mathblock', re: /\$\$([\s\S]+?)\$\$/y },
  { name: 'embed', re: /!\[\[([^\]\n]+)\]\]/y },
  { name: 'wiki', re: /\[\[([^\]\n]+)\]\]/y },
  { name: 'image', re: /!\[([^\]\n]*)\]\(\s*([^)\s]+)(?:\s+["']([^"']*)["'])?\s*\)/y },
  { name: 'link', re: /\[([^\]\n]+)\]\(\s*([^)\s]+)(?:\s+["']([^"']*)["'])?\s*\)/y },
  { name: 'autolink', re: /<((?:https?:\/\/|mailto:)[^>\s]+)>/y },
  { name: 'strong', re: /(\*\*|__)(?=\S)([\s\S]*?\S)\1/y },
  { name: 'strike', re: /~~(?=\S)([\s\S]*?\S)~~/y },
  { name: 'mark', re: /==(?=\S)([\s\S]*?\S)==/y },
  { name: 'em', re: /(\*|_)(?=\S)([\s\S]*?\S)\1/y },
  { name: 'tag', re: /#([\p{L}\p{N}_/-]{1,40})/uy },
  { name: 'url', re: /https?:\/\/[^\s<>"'）】]+/y },
]

const TRAILING_PUNCT = /[.,;:!?。，；：！？、）)]$/

function isWordChar(ch) {
  return /[\p{L}\p{N}_]/u.test(ch)
}

function findClosingDollar(str, from) {
  for (let i = from; i < str.length; i += 1) {
    if (str[i] === '\n') return -1
    if (str[i] === '$' && str[i - 1] !== '\\') return i
  }
  return -1
}

function renderInline(text, ctx = {}, depth = 0) {
  const str = String(text ?? '')
  if (!str) return null
  if (depth > 6) return str
  const nodes = []
  let buf = ''
  let i = 0
  const flush = () => { if (buf) { nodes.push(buf); buf = '' } }
  const push = (node) => { flush(); nodes.push(node) }

  while (i < str.length) {
    const ch = str[i]

    // 行内公式 $...$（$$...$$ 交给 mathblock 规则）
    if (ch === '$' && str[i + 1] !== '$') {
      const end = findClosingDollar(str, i + 1)
      if (end > i + 1) {
        const body = str.slice(i + 1, end)
        if (looksLikeMath(body)) {
          push(<MathView key={`math-${i}`} tex={body.trim()} />)
          i = end + 1
          continue
        }
      }
    }

    let matched = null
    let match = null
    for (const rule of RULES) {
      rule.re.lastIndex = i
      const m = rule.re.exec(str)
      if (!m || m[0].length === 0) continue
      // 边界判断，避免把 C#、包含 # 的单词、路径里的 URL 误判
      if (rule.name === 'tag') {
        const prev = i > 0 ? str[i - 1] : ''
        if (prev && !/[\s(（\[【,，。；;:：/]/.test(prev)) continue
      }
      if (rule.name === 'url') {
        const prev = i > 0 ? str[i - 1] : ''
        if (prev && !/[\s(（\[【:："'“”]/.test(prev)) continue
      }
      if (rule.name === 'em' && m[1] === '_') {
        const prev = i > 0 ? str[i - 1] : ''
        const after = str[i + m[0].length] || ''
        if ((prev && isWordChar(prev)) || (after && isWordChar(after))) continue
      }
      matched = rule.name
      match = m
      break
    }

    if (!matched) {
      buf += ch
      i += 1
      continue
    }

    const key = `${matched}-${i}`
    const len = match[0].length

    if (matched === 'esc') {
      buf += match[1]
    } else if (matched === 'code') {
      push(<code key={key} className="md-code">{match[2]}</code>)
    } else if (matched === 'mathblock') {
      push(<MathView key={key} tex={match[1].trim()} block />)
    } else if (matched === 'embed') {
      const [target, alias] = match[1].split('|')
      push(<span key={key} className="md-embed">![[{alias || target}]]</span>)
    } else if (matched === 'wiki') {
      const [targetPart, alias] = match[1].split('|')
      const target = String(targetPart || '').split('#')[0].trim()
      push(
        <button
          key={key}
          type="button"
          className="md-wikilink"
          onClick={() => ctx.onWikilink?.(target, alias || targetPart)}
          title={`打开 / 创建：${target}`}
        >
          {alias || targetPart}
        </button>,
      )
    } else if (matched === 'image') {
      const src = safeUrl(match[2])
      if (src) push(<img key={key} className="md-image" src={src} alt={match[1]} loading="lazy" />)
      else buf += match[0]
    } else if (matched === 'link') {
      const href = safeUrl(match[2])
      if (href) {
        push(
          <a key={key} className="md-link" href={href} target="_blank" rel="noreferrer noopener" title={match[3] || undefined}>
            {renderInline(match[1], ctx, depth + 1)}
          </a>,
        )
      } else buf += match[1]
    } else if (matched === 'autolink') {
      const href = safeUrl(match[1])
      push(
        <a key={key} className="md-link" href={href || match[1]} target="_blank" rel="noreferrer noopener">
          {match[1]}
        </a>,
      )
    } else if (matched === 'strong') {
      push(<strong key={key}>{renderInline(match[2], ctx, depth + 1)}</strong>)
    } else if (matched === 'strike') {
      push(<del key={key}>{renderInline(match[1], ctx, depth + 1)}</del>)
    } else if (matched === 'mark') {
      push(<mark key={key}>{renderInline(match[1], ctx, depth + 1)}</mark>)
    } else if (matched === 'em') {
      push(<em key={key}>{renderInline(match[2], ctx, depth + 1)}</em>)
    } else if (matched === 'tag') {
      push(
        <button key={key} type="button" className="md-tag" onClick={() => ctx.onTag?.(match[1])}>
          #{match[1]}
        </button>,
      )
    } else if (matched === 'url') {
      const raw = match[0]
      const clean = raw.replace(TRAILING_PUNCT, '')
      push(
        <a key={key} className="md-link" href={clean} target="_blank" rel="noreferrer noopener">
          {clean}
        </a>,
      )
      const rest = raw.slice(clean.length)
      if (rest) buf += rest
    }

    i += len
  }

  flush()
  return nodes
}

function CodeBlock({ code, lang }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch { /* clipboard unavailable */ }
  }
  return (
    <div className="md-pre">
      <div className="md-pre-head">
        <span>{lang || 'text'}</span>
        <button type="button" onClick={copy}>{copied ? '已复制' : '复制'}</button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  )
}

function splitTableRow(line) {
  const trimmed = String(line ?? '').trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells = []
  let buf = ''
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') { buf += '|'; i += 1; continue }
    if (trimmed[i] === '|') { cells.push(buf.trim()); buf = ''; continue }
    buf += trimmed[i]
  }
  cells.push(buf.trim())
  return cells
}

function isTableSeparator(line) {
  if (!line || !line.includes('|')) return false
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell))
}

function tableAlignments(line) {
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    if (left) return 'left'
    return ''
  })
}

function matchFence(line) {
  const m = line.match(/^\s*(`{3,}|~{3,})\s*(.*)$/)
  if (!m) return null
  return { char: m[1][0], length: m[1].length, info: m[2].trim() }
}

function isFenceClose(line, fence) {
  const t = line.trim()
  if (!t || t[0] !== fence.char) return false
  return t.length >= fence.length && /^(`+|~+)$/.test(t)
}

function isBlockStart(line) {
  return /^\s*(#{1,6})\s+/.test(line)
    || /^\s*(`{3,}|~{3,})/.test(line)
    || /^\s*>\s?/.test(line)
    || /^\s*([-*+]|\d+[.)])\s+/.test(line)
    || /^\s*([-*_])\1{2,}\s*$/.test(line)
    || line.trim().startsWith('$$')
    || /^\s*\\begin\{/.test(line)
}

function isTableStart(lines, i) {
  return i + 1 < lines.length && lines[i].includes('|') && isTableSeparator(lines[i + 1])
}

function indentWidth(space) {
  return space.replace(/\t/g, '    ').length
}

function collectList(lines, start) {
  const items = []
  let i = start
  let baseIndent = null
  let ordered = null
  let startNumber = 1

  while (i < lines.length) {
    const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
    if (!m) break
    const indent = indentWidth(m[1])
    const isOrdered = /^\d/.test(m[2])
    if (baseIndent === null) {
      baseIndent = indent
      ordered = isOrdered
      if (isOrdered) startNumber = Number.parseInt(m[2], 10) || 1
    }
    if (indent < baseIndent) break
    if (indent === baseIndent && ordered !== null && isOrdered !== ordered) break

    let content = m[3]
    let task = null
    const tm = content.match(/^\[([ xX])\]\s+(.*)$/)
    if (tm) { task = tm[1].toLowerCase() === 'x'; content = tm[2] }
    const item = {
      indent,
      ordered: isOrdered,
      number: isOrdered ? (Number.parseInt(m[2], 10) || 1) : null,
      content,
      task,
      extra: [],
    }
    i += 1

    while (i < lines.length) {
      const next = lines[i]
      if (!next.trim()) {
        let j = i + 1
        while (j < lines.length && !lines[j].trim()) j += 1
        if (j < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[j]) || /^\s{2,}\S/.test(lines[j]))) {
          i += 1
          continue
        }
        break
      }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(next)) break
      if (isBlockStart(next)) break
      item.extra.push(next.trim())
      i += 1
    }

    items.push(item)
  }

  return { items, next: i, ordered, startNumber }
}

function buildListTree(items) {
  const root = { indent: -1, children: [] }
  const stack = [root]
  for (const item of items) {
    while (stack.length > 1 && item.indent <= stack[stack.length - 1].indent) stack.pop()
    const parent = stack[stack.length - 1]
    parent.children.push(item)
    item.children = []
    stack.push(item)
  }
  return root.children
}

function renderList(nodes, ordered, startNumber, ctx, depth) {
  const Tag = ordered ? 'ol' : 'ul'
  return (
    <Tag className="md-list" start={ordered && startNumber > 1 ? startNumber : undefined}>
      {nodes.map((node, index) => {
        const children = node.children || []
        const childOrdered = children.length ? children[0].ordered : false
        const childStart = children.length && children[0].ordered ? (children[0].number || 1) : 1
        return (
          <li key={`li-${depth}-${index}`} className={node.task != null ? 'md-task' : undefined}>
            {node.task != null ? <input type="checkbox" checked={node.task} readOnly aria-label="完成状态" /> : null}
            <span className="md-li-body">
              {renderInline(node.content, ctx, depth + 1)}
              {node.extra && node.extra.length ? <> {renderInline(node.extra.join(' '), ctx, depth + 1)}</> : null}
            </span>
            {children.length ? renderList(children, childOrdered, childStart, ctx, depth + 1) : null}
          </li>
        )
      })}
    </Tag>
  )
}

function renderParagraph(lines, ctx) {
  const parts = lines.map((line) => ({
    text: line.replace(/\\$/, '').replace(/ {2,}$/, '').trimEnd(),
    hard: / {2,}$/.test(line) || /\\$/.test(line),
  }))
  const nodes = []
  parts.forEach((part, index) => {
    if (!part.text) return
    if (nodes.length) {
      const prev = parts[index - 1]
      if (prev?.hard) nodes.push(<br key={`br-${index}`} />)
      else {
        const last = prev?.text?.slice(-1) || ''
        const first = part.text.slice(0, 1)
        if (!(CJK.test(last) && CJK.test(first))) nodes.push(' ')
      }
    }
    nodes.push(<React.Fragment key={`line-${index}`}>{renderInline(part.text, ctx)}</React.Fragment>)
  })
  return nodes
}

function parseBlocks(md, ctx, depth = 0) {
  if (depth > 8) return [<p key="deep" className="md-p">{String(md)}</p>]
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
  const out = []
  let i = 0

  // 跳过 YAML frontmatter
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, idx) => idx > 0 && l.trim() === '---')
    if (end > 0) i = end + 1
  }

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i += 1; continue }

    // 代码围栏
    const fence = matchFence(line)
    if (fence) {
      const body = []
      i += 1
      while (i < lines.length && !isFenceClose(lines[i], fence)) { body.push(lines[i]); i += 1 }
      if (i < lines.length) i += 1
      const lang = fence.info.split(/\s+/)[0] || ''
      out.push(<CodeBlock key={`code-${i}`} code={body.join('\n')} lang={lang} />)
      continue
    }

    // 标题
    const heading = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (heading) {
      const level = heading[1].length
      const Tag = `h${Math.min(6, level)}`
      out.push(<Tag key={`h-${i}`} className={`md-h md-h${level}`}>{renderInline(heading[2], ctx)}</Tag>)
      i += 1
      continue
    }

    // 分隔线
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push(<hr key={`hr-${i}`} className="md-hr" />)
      i += 1
      continue
    }

    // $$...$$ 块级公式（可跨行）
    if (line.trim().startsWith('$$')) {
      const body = []
      let current = line.trim().slice(2)
      if (current.trimEnd().endsWith('$$')) {
        body.push(current.trimEnd().slice(0, -2))
        i += 1
      } else {
        body.push(current)
        i += 1
        while (i < lines.length) {
          const l = lines[i]
          if (l.trimEnd().endsWith('$$')) { body.push(l.trimEnd().slice(0, -2)); i += 1; break }
          body.push(l)
          i += 1
        }
      }
      out.push(<div key={`math-${i}`} className="md-math-block"><MathView tex={body.join('\n').trim()} block /></div>)
      continue
    }

    // \begin{...} ... \end{...} 直接输出的 LaTeX 环境
    if (/^\s*\\begin\{/.test(line)) {
      const body = []
      let closed = false
      while (i < lines.length) {
        body.push(lines[i])
        if (/\\end\{[^}]+\}/.test(lines[i])) { closed = true; i += 1; break }
        i += 1
      }
      if (closed) out.push(<div key={`env-${i}`} className="md-math-block"><MathView tex={body.join('\n').trim()} block /></div>)
      else out.push(<p key={`envp-${i}`} className="md-p">{body.join('\n')}</p>)
      continue
    }

    // 引用 / Callout
    if (/^\s*>/.test(line)) {
      const quoted = []
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoted.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      let variant = 'note'
      let title = ''
      if (quoted[0]?.startsWith('[!')) {
        const m = quoted[0].match(/^\[!(\w+)\]\s*(.*)$/)
        if (m) { variant = m[1].toLowerCase(); title = m[2]; quoted.shift() }
      }
      out.push(
        <blockquote key={`quote-${i}`} className={`md-callout md-callout-${variant}`}>
          {title ? <div className="md-callout-title">{renderInline(title, ctx)}</div> : null}
          <div className="md-callout-body">{parseBlocks(quoted.join('\n'), ctx, depth + 1)}</div>
        </blockquote>,
      )
      continue
    }

    // 表格
    if (isTableStart(lines, i)) {
      const head = splitTableRow(line)
      const aligns = tableAlignments(lines[i + 1])
      i += 2
      const rows = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() && !isBlockStart(lines[i])) {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      out.push(
        <div key={`table-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>{head.map((cell, c) => <th key={c} style={aligns[c] ? { textAlign: aligns[c] } : undefined}>{renderInline(cell, ctx)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {head.map((_, c) => <td key={c} style={aligns[c] ? { textAlign: aligns[c] } : undefined}>{renderInline(row[c] || '', ctx)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // 列表
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const { items, next, ordered, startNumber } = collectList(lines, i)
      if (items.length) {
        i = next
        const tree = buildListTree(items)
        out.push(<React.Fragment key={`list-${i}`}>{renderList(tree, ordered, startNumber, ctx, depth)}</React.Fragment>)
        continue
      }
    }

    // 段落
    const para = [line]
    i += 1
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i]) && !isTableStart(lines, i)) {
      para.push(lines[i])
      i += 1
    }
    out.push(<p key={`p-${i}`} className="md-p">{renderParagraph(para, ctx)}</p>)
  }

  return out
}

export default function Markdown({ text, onWikilink, onTag, className = '', style }) {
  const ctx = useMemo(() => ({ onWikilink, onTag }), [onWikilink, onTag])
  const blocks = useMemo(() => parseBlocks(normalizeMathDelimiters(text), ctx), [text, ctx])
  return <div className={`md ${className}`} style={style}>{blocks}</div>
}

export { renderInline }