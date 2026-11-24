import React, { useMemo, useState } from 'react'
import MathView from './math.jsx'

// 轻量 Markdown 渲染器（React 元素，不使用 innerHTML）：
// 标题 / 段落 / 列表 / 表格 / 引用 / 代码 / 图片 / 双链 / 标签 / 行内公式。
// 目标是与 Obsidian 的常见写法兼容，而不是完整实现 CommonMark。

// 模型常写 \(..\) 与 \[..]：统一成 $ 语法，但不改动代码围栏内部。
// 逐行处理会漏掉跨行的 \[ ... \]，因此按围栏切块、块内整体替换。
function normalizeMathDelimiters(raw) {
  const source = String(raw ?? '')
  if (!/\\\(|\\\[/.test(source)) return source
  const out = []
  let buf = []
  let inFence = false
  const flush = () => {
    if (!buf.length) return
    const chunk = buf.join('\n')
    out.push(
      chunk
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, body) => `$$${body}$$`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, body) => `$${body}$`),
    )
    buf = []
  }
  for (const line of source.split('\n')) {
    if (/^\s*```/.test(line)) {
      flush()
      inFence = !inFence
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

const INLINE_SOURCE = /!\[\[([^\]]+)\]\]|\[\[([^\]]+)\]\]|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|==([^=]+)==|\*([^*\n]+)\*|_([^_\n]+)_|\$([^\s$](?:[^$\n]*[^\s$])?)\$|(^|[\s(（])#([\p{L}\p{N}_/-]{1,40})/gu.source

function renderInline(text, ctx, depth = 0) {
  const str = String(text ?? '')
  if (!str) return null
  if (depth > 4) return str
  const nodes = []
  let last = 0
  let match
  // 每次调用使用独立正则：递归解析粗体时不会互相重置 lastIndex（否则会无限循环）
  const re = new RegExp(INLINE_SOURCE, 'gu')
  while ((match = re.exec(str))) {
    if (match[0].length === 0) { re.lastIndex += 1; continue }
    if (match.index > last) nodes.push(str.slice(last, match.index))
    const key = `i${depth}-${match.index}`
    const [
      ,
      embed,
      wiki,
      imgAlt,
      imgUrl,
      linkText,
      linkUrl,
      code,
      bold,
      bold2,
      strike,
      mark,
      italic,
      italic2,
      math,
      tagPrefix,
      tag,
    ] = match

    if (embed != null) {
      const [target, alias] = embed.split('|')
      nodes.push(<span key={key} className="md-embed">![[{alias || target}]]</span>)
    } else if (wiki != null) {
      const [targetPart, alias] = wiki.split('|')
      const target = targetPart.split('#')[0].trim()
      nodes.push(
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
    } else if (imgAlt != null) {
      const src = safeUrl(imgUrl)
      if (src) nodes.push(<img key={key} className="md-image" src={src} alt={imgAlt} loading="lazy" />)
      else nodes.push(str.slice(match.index, match.index + match[0].length))
    } else if (linkText != null) {
      const href = safeUrl(linkUrl)
      if (href) {
        nodes.push(
          <a key={key} className="md-link" href={href} target="_blank" rel="noreferrer noopener">
            {linkText}
          </a>,
        )
      } else nodes.push(linkText)
    } else if (code != null) {
      nodes.push(<code key={key} className="md-code">{code}</code>)
    } else if (bold != null || bold2 != null) {
      nodes.push(<strong key={key}>{renderInline(bold ?? bold2, ctx, depth + 1)}</strong>)
    } else if (strike != null) {
      nodes.push(<del key={key}>{renderInline(strike, ctx, depth + 1)}</del>)
    } else if (mark != null) {
      nodes.push(<mark key={key}>{renderInline(mark, ctx, depth + 1)}</mark>)
    } else if (italic != null || italic2 != null) {
      nodes.push(<em key={key}>{renderInline(italic ?? italic2, ctx, depth + 1)}</em>)
    } else if (math != null) {
      nodes.push(<MathView key={key} tex={math} />)
    } else if (tag != null) {
      nodes.push(tagPrefix || '')
      nodes.push(
        <button key={key} type="button" className="md-tag" onClick={() => ctx.onTag?.(tag)}>
          #{tag}
        </button>,
      )
    }
    last = match.index + match[0].length
  }
  if (last < str.length) nodes.push(str.slice(last))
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

function splitRow(line) {
  return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim())
}

function isTableSeparator(line) {
  return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes('-') && line.includes('|')
}

function isBlockStart(line) {
  return /^\s*(#{1,6})\s+/.test(line)
    || /^\s*```/.test(line)
    || /^\s*>\s?/.test(line)
    || /^\s*([-*+]|\d+\.)\s+/.test(line)
    || /^\s*([-*_])\1{2,}\s*$/.test(line)
    || (line.includes('|') && false)
}

function parseBlocks(md, ctx) {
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

    const fence = line.match(/^\s*```\s*([\w-]*)\s*$/)
    if (fence) {
      const lang = fence[1]
      const body = []
      i += 1
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { body.push(lines[i]); i += 1 }
      i += 1
      out.push(<CodeBlock key={`code-${i}`} code={body.join('\n')} lang={lang} />)
      continue
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      const Tag = `h${Math.min(6, level)}`
      out.push(<Tag key={`h-${i}`} className={`md-h md-h${level}`}>{renderInline(heading[2], ctx)}</Tag>)
      i += 1
      continue
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push(<hr key={`hr-${i}`} className="md-hr" />)
      i += 1
      continue
    }

    // $$...$$ 独立公式块（可跨行）
    if (line.trim().startsWith('$$')) {
      const buf = [line.trim()]
      i += 1
      while (i < lines.length && !buf[buf.length - 1].trim().endsWith('$$')) {
        buf.push(lines[i])
        i += 1
      }
      const body = buf.join('\n').replace(/^\$\$\s*/, '').replace(/\s*\$\$$/, '')
      out.push(<div key={`math-${i}`} className="md-math-block"><MathView tex={body.trim()} block /></div>)
      continue
    }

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
        if (m) {
          variant = m[1].toLowerCase()
          title = m[2]
          quoted.shift()
        }
      }
      out.push(
        <blockquote key={`quote-${i}`} className={`md-callout md-callout-${variant}`}>
          {title && <div className="md-callout-title">{title}</div>}
          <div>{renderInline(quoted.join('\n'), ctx)}</div>
        </blockquote>,
      )
      continue
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const head = splitRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]))
        i += 1
      }
      out.push(
        <div key={`table-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>{head.map((c, idx) => <th key={idx}>{renderInline(c, ctx)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>{head.map((_, c) => <td key={c}>{renderInline(row[c] || '', ctx)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/)
    if (listMatch) {
      const ordered = /\d+\./.test(listMatch[2])
      const items = []
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/)
        if (!m) break
        const indent = Math.floor(m[1].replace(/\t/g, '  ').length / 2)
        let content = m[3]
        let task = null
        const tm = content.match(/^\[( |x|X)\]\s+(.*)$/)
        if (tm) { task = tm[1].toLowerCase() === 'x'; content = tm[2] }
        items.push({ indent, content, task })
        i += 1
        while (i < lines.length && lines[i].trim() && !/^(\s*)([-*+]|\d+\.)\s+/.test(lines[i]) && !isBlockStart(lines[i]) && !lines[i].includes('|')) {
          items[items.length - 1].content += ` ${lines[i].trim()}`
          i += 1
        }
      }
      const Tag = ordered ? 'ol' : 'ul'
      out.push(
        <Tag key={`list-${i}`} className="md-list">
          {items.map((item, idx) => (
            <li key={idx} style={{ marginLeft: item.indent * 14 }} className={item.task != null ? 'md-task' : undefined}>
              {item.task != null && <input type="checkbox" checked={item.task} readOnly />}
              {renderInline(item.content, ctx)}
            </li>
          ))}
        </Tag>,
      )
      continue
    }

    // 段落
    const para = [line]
    i += 1
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))) {
      para.push(lines[i])
      i += 1
    }
    out.push(<p key={`p-${i}`} className="md-p">{renderInline(para.join(' '), ctx)}</p>)
  }

  return out
}

export default function Markdown({ text, onWikilink, onTag, className = '', style }) {
  const ctx = useMemo(() => ({ onWikilink, onTag }), [onWikilink, onTag])
  const blocks = useMemo(() => parseBlocks(normalizeMathDelimiters(text), ctx), [text, ctx])
  return <div className={`md ${className}`} style={style}>{blocks}</div>
}

export { renderInline }