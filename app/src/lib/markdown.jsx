import React, { useMemo, useState } from 'react'
import MathView from './math.jsx'
import MermaidBlock from '../components/MermaidBlock.jsx'
import { splitMath } from './math-syntax.js'

// Obsidian 风格的 Markdown 渲染器（React 元素，不使用 innerHTML）：
// 标题 / 段落 / 列表（可嵌套）/ 任务列表 / 表格（对齐）/ 引用 / 标注（callout，可折叠、可嵌套）/
// 代码 / 图片 / 双链 / 嵌入 / 标签 / 脚注 / 块引用 / 注释（%%隐藏%%）/ 公式。
// 目标是覆盖 Obsidian 的常见写法，而不是完整实现 CommonMark。

// 模型常写 \(..\) 与 \[..]：统一成 $ 语法，但不改动代码围栏内部。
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

/** 隐藏 Obsidian 注释 %%...%%（跨行），但保留代码围栏里的内容。 */
function stripComments(source) {
  const str = String(source ?? '')
  if (!str.includes('%%')) return str
  const out = []
  let inFence = false
  let buffer = ''
  for (const line of str.split('\n')) {
    if (/^\s*```/.test(line)) {
      if (buffer) { out.push(buffer.replace(/%%[\s\S]*?%%/g, '')); buffer = '' }
      inFence = !inFence
      out.push(line)
      continue
    }
    if (inFence) { out.push(line); continue }
    buffer += `${buffer ? '\n' : ''}${line}`
  }
  if (buffer) out.push(buffer.replace(/%%[\s\S]*?%%/g, ''))
  return out.join('\n')
}

function safeUrl(raw) {
  try {
    const u = new URL(String(raw), 'https://coisle.local')
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') return String(raw)
    if (u.protocol === 'data:' && /^data:image\//i.test(String(raw))) return String(raw)
  } catch { /* ignore */ }
  return null
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|flac)$/i
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i

export const CALLOUTS = {
  note: { label: '笔记', icon: '✎', tone: 'ink' },
  info: { label: '信息', icon: 'i', tone: 'info' },
  abstract: { label: '摘要', icon: '≡', tone: 'info' },
  summary: { label: '摘要', icon: '≡', tone: 'info' },
  todo: { label: '待办', icon: '☑', tone: 'info' },
  tip: { label: '提示', icon: '✦', tone: 'mastered' },
  hint: { label: '提示', icon: '✦', tone: 'mastered' },
  success: { label: '成功', icon: '✓', tone: 'mastered' },
  check: { label: '完成', icon: '✓', tone: 'mastered' },
  done: { label: '完成', icon: '✓', tone: 'mastered' },
  question: { label: '疑问', icon: '?', tone: 'learning' },
  help: { label: '求助', icon: '?', tone: 'learning' },
  warning: { label: '警告', icon: '!', tone: 'unverified' },
  caution: { label: '注意', icon: '!', tone: 'unverified' },
  attention: { label: '注意', icon: '!', tone: 'unverified' },
  failure: { label: '失败', icon: '✕', tone: 'warn' },
  fail: { label: '失败', icon: '✕', tone: 'warn' },
  missing: { label: '缺失', icon: '✕', tone: 'warn' },
  danger: { label: '危险', icon: '⚡', tone: 'warn' },
  error: { label: '错误', icon: '⚡', tone: 'warn' },
  bug: { label: '缺陷', icon: '⚡', tone: 'warn' },
  example: { label: '例子', icon: '▸', tone: 'accent' },
  quote: { label: '引用', icon: '❝', tone: 'ink' },
  cite: { label: '引用', icon: '❝', tone: 'ink' },
  important: { label: '重要', icon: '★', tone: 'accent' },
}

const INLINE_SOURCE = /!\[\[([^\]]+)\]\]|\[\[([^\]]+)\]\]|\[\^([^\]]+)\]|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|<(https?:\/\/[^>\s]+)>|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|==([^=]+)==|\*([^*\n]+)\*|_([^_\n]+)_|\$([^\s$](?:[^$\n]*[^\s$])?)\$|(^|[\s(（])#([\p{L}\p{N}_/-]{1,40})/gu.source

function renderInlineBasic(text, ctx, depth = 0) {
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
      noteRef,
      imgAlt,
      imgUrl,
      linkText,
      linkUrl,
      autoUrl,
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
      const [rawTarget, ...rest] = embed.split('|')
      const target = rawTarget.split('#')[0].trim()
      const alias = rest.join('|').trim()
      const size = /^\d+$/.test(alias) ? Number(alias) : null
      if (IMAGE_EXT.test(target)) {
        const src = safeUrl(ctx.resolveAsset?.(target) || target)
        nodes.push(src
          ? <img key={key} className="md-image" src={src} alt={alias || target} loading="lazy" style={size ? { width: size } : undefined} />
          : <span key={key} className="md-embed is-missing">图片未找到：{target}</span>)
      } else if (AUDIO_EXT.test(target) || VIDEO_EXT.test(target)) {
        const src = safeUrl(ctx.resolveAsset?.(target) || target)
        if (AUDIO_EXT.test(target)) nodes.push(<audio key={key} className="md-audio" src={src || undefined} controls />)
        else nodes.push(<video key={key} className="md-video" src={src || undefined} controls playsInline />)
      } else {
        // 笔记嵌入 / 转写：有解析器就渲染正文，没有就给出可点击的入口
        const resolved = ctx.resolveNote?.(target)
        if (resolved && typeof resolved === 'string') {
          nodes.push(
            <span key={key} className="md-transclude">
              <span className="md-transclude-head">![[{target}]]</span>
              <span className="md-transclude-body">{renderInline(resolved.slice(0, 4000), ctx, depth + 1)}</span>
            </span>,
          )
        } else {
          nodes.push(
            <button key={key} type="button" className="md-embed" onClick={() => ctx.onWikilink?.(target, alias || target)} title={`打开 / 创建：${target}`}>
              {alias || `![[${target}]]`}
            </button>,
          )
        }
      }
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
    } else if (noteRef != null) {
      nodes.push(
        <sup key={key} className="md-footnote-ref">
          <a href={`#fn-${noteRef}`} id={`fnref-${noteRef}`}>{noteRef}</a>
        </sup>,
      )
    } else if (imgAlt != null) {
      const src = safeUrl(imgUrl)
      if (src) {
        const [alt, sizeRaw] = String(imgAlt).split('|')
        const size = /^\d+$/.test(sizeRaw || '') ? Number(sizeRaw) : null
        nodes.push(<img key={key} className="md-image" src={src} alt={alt} loading="lazy" style={size ? { width: size } : undefined} />)
      } else nodes.push(str.slice(match.index, match.index + match[0].length))
    } else if (linkText != null) {
      const href = safeUrl(linkUrl)
      if (href) {
        nodes.push(
          <a key={key} className="md-link" href={href} target="_blank" rel="noreferrer noopener">
            {linkText}
          </a>,
        )
      } else nodes.push(linkText)
    } else if (autoUrl != null) {
      const href = safeUrl(autoUrl)
      nodes.push(href
        ? <a key={key} className="md-link" href={href} target="_blank" rel="noreferrer noopener">{autoUrl}</a>
        : autoUrl)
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
      // 公式统一由 splitMath 先切分；这里只还原被旧正则误吞的货币等文本。
      nodes.push(str.slice(match.index, match.index + match[0].length))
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

// 先切出公式与行内代码，再对剩余文本做强调/链接/标签解析。
// 这样公式里的 _ * | 不会被斜体、表格或标签规则拆坏。
function renderInline(text, ctx, depth = 0) {
  const str = String(text ?? '')
  if (!str) return null
  const parts = splitMath(str)
  if (parts.length === 1 && parts[0].type === 'text') return renderInlineBasic(parts[0].text, ctx, depth)
  return parts.map((part, index) => {
    if (part.type === 'math') return <MathView key={`math-${depth}-${index}`} tex={part.tex} block={part.block} />
    if (part.type === 'code') return <code key={`code-${depth}-${index}`} className="md-code">{part.text}</code>
    return <React.Fragment key={`text-${depth}-${index}`}>{renderInlineBasic(part.text, ctx, depth)}</React.Fragment>
  })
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
  const source = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells = []
  let current = ''
  let inInlineMath = false
  let inBlockMath = false
  let inCode = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === '\\' && source[index + 1] === '$') { current += '$'; index += 1; continue }
    if (char === '`') { inCode = !inCode; current += char; continue }
    if (!inCode && source.startsWith('$$', index)) { inBlockMath = !inBlockMath; current += '$$'; index += 1; continue }
    if (!inCode && char === '$' && !inBlockMath) { inInlineMath = !inInlineMath; current += char; continue }
    if (char === '|' && !inInlineMath && !inBlockMath && !inCode) {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  cells.push(current.trim())
  return cells
}

function isTableSeparator(line) {
  return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes('-') && line.includes('|')
}

function tableAligns(separator) {
  return splitRow(separator).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    if (left) return 'left'
    return ''
  })
}

function isBlockStart(line) {
  return /^\s*(#{1,6})\s+/.test(line)
    || /^\s*```/.test(line)
    || /^\s*>\s?/.test(line)
    || /^\s*([-*+]|\d+[.)])\s+/.test(line)
    || /^\s*([-*_])\1{2,}\s*$/.test(line)
    || /^\s*\$\$/.test(line)
    || /^\s*\\\[/.test(line)
    || /^\s*\[\^[^\]]+\]:\s*/.test(line)
}

/**
 * 读取块级公式：支持
 *   $$ ... $$（开符独占一行或同行）
 *   \[ ... \]
 * 找不到闭符时返回 null，按普通文本处理，绝不吞掉后文。
 */
function readBlockMath(lines, start) {
  const line = lines[start]
  const trimmed = line.trim()
  const open = trimmed.startsWith('$$') ? '$$' : trimmed.startsWith('\\[') ? '\\[' : ''
  if (!open) return null
  const close = open === '$$' ? '$$' : '\\]'
  const openLength = 2
  const inlineRest = trimmed.slice(openLength)

  if (inlineRest && inlineRest.includes(close)) {
    const at = inlineRest.indexOf(close)
    const tex = inlineRest.slice(0, at).trim()
    const rest = inlineRest.slice(at + close.length).trim()
    return tex ? { tex, next: start + 1, rest } : null
  }
  if (inlineRest.trim()) return null

  for (let index = start + 1; index < lines.length && index - start < 300; index += 1) {
    const current = lines[index].trim()
    if (current === close || current.startsWith(close)) {
      const tex = lines.slice(start + 1, index).join('\n').trim()
      const rest = current.slice(close.length).trim()
      return tex ? { tex, next: index + 1, rest } : null
    }
  }
  return null
}

/** 标题锚点：与 Obsidian 类似的 slug（保留中文）。 */
function slugify(text) {
  return String(text || '')
    .replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1')
    .replace(/[`*_~=$]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .slice(0, 80) || undefined
}

/** 列表缩进层级：2 空格或 1 个 tab 算一层。 */
function indentLevel(raw) {
  const spaces = String(raw || '').replace(/\t/g, '  ').length
  return Math.floor(spaces / 2)
}

/** 把扁平的列表项按缩进还原成树（支持任意深度、可混排有序/无序）。 */
function listTree(items) {
  const roots = []
  const stack = []
  for (const item of items) {
    while (stack.length && stack[stack.length - 1].level >= item.level) stack.pop()
    const node = { ...item, children: [] }
    if (stack.length) stack[stack.length - 1].children.push(node)
    else roots.push(node)
    stack.push(node)
  }
  return roots
}

function renderListNodes(nodes, ctx) {
  return nodes.map((node, index) => (
    <li key={`li-${index}`} className={node.task != null ? 'md-task' : undefined}>
      {node.task != null && <input type="checkbox" checked={node.task} readOnly aria-label={node.task ? '已完成' : '未完成'} />}
      <span className="md-li-text">{renderInline(node.content, ctx)}</span>
      {node.children.length > 0 && (
        node.children[0].ordered
          ? <ol className="md-list" start={node.children[0].number || undefined}>{renderListNodes(node.children, ctx)}</ol>
          : <ul className="md-list">{renderListNodes(node.children, ctx)}</ul>
      )}
    </li>
  ))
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

  // 收集脚注定义（单行），正文里不再显示定义行
  const footnotes = new Map()
  const body = []
  let inFence = false
  for (let index = i; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^\s*```/.test(line)) inFence = !inFence
    const m = !inFence && line.match(/^\s*\[\^([^\]]+)\]:\s*(.*)$/)
    if (m) { footnotes.set(m[1], m[2]); continue }
    body.push(line)
  }
  const src = body
  i = 0

  while (i < src.length) {
    const line = src[i]
    if (!line.trim()) { i += 1; continue }

    const fence = line.match(/^\s*```\s*([\w-]*)\s*$/)
    if (fence) {
      const lang = fence[1]
      const code = []
      i += 1
      while (i < src.length && !/^\s*```\s*$/.test(src[i])) { code.push(src[i]); i += 1 }
      i += 1
      const text = code.join('\n')
      out.push(lang === 'mermaid' || lang === 'mmd'
        ? <MermaidBlock key={`mmd-${i}`} code={text} />
        : <CodeBlock key={`code-${i}`} code={text} lang={lang} />)
      continue
    }

    // Setext 标题：文字下面一行 === 或 ---
    if (i + 1 < src.length && /^\s*(=+|-{2,})\s*$/.test(src[i + 1]) && line.trim() && !isBlockStart(line)) {
      const level = src[i + 1].trim().startsWith('=') ? 1 : 2
      const text = line.trim()
      const Tag = `h${level}`
      out.push(<Tag key={`sh-${i}`} id={slugify(text)} className={`md-h md-h${level}`}>{renderInline(text, ctx)}</Tag>)
      i += 2
      continue
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      const Tag = `h${Math.min(6, level)}`
      const text = heading[2]
      out.push(<Tag key={`h-${i}`} id={slugify(text)} className={`md-h md-h${level}`}>{renderInline(text, ctx)}</Tag>)
      i += 1
      continue
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push(<hr key={`hr-${i}`} className="md-hr" />)
      i += 1
      continue
    }

    // $$...$$ / \[...\] 独立公式块（可跨行；找不到闭符就当普通文本）
    const blockMath = readBlockMath(src, i)
    if (blockMath) {
      out.push(<div key={`math-${i}`} className="md-math-block"><MathView tex={blockMath.tex} block /></div>)
      i = blockMath.next
      if (blockMath.rest) out.push(<p key={`math-rest-${i}`} className="md-p">{renderInline(blockMath.rest, ctx)}</p>)
      continue
    }

    if (/^\s*>/.test(line)) {
      const quoted = []
      while (i < src.length) {
        if (/^\s*>/.test(src[i])) {
          quoted.push(src[i].replace(/^\s*>\s?/, ''))
          i += 1
          continue
        }
        if (!src[i].trim() && i + 1 < src.length && /^\s*>/.test(src[i + 1])) {
          quoted.push('')
          i += 1
          continue
        }
        break
      }
      let variant = ''
      let title = ''
      let fold = ''
      const first = quoted[0] || ''
      const m = first.match(/^\[!([\w-]+)\]([+-]?)\s*(.*)$/)
      if (m) {
        variant = m[1].toLowerCase()
        fold = m[2]
        title = m[3]
        quoted.shift()
      }
      if (!variant) {
        out.push(
          <blockquote key={`quote-${i}`} className="md-quote md-callout md-callout-quote">
            {title && <div className="md-callout-title">{title}</div>}
            <div className="md-callout-body">{parseBlocks(quoted.join('\n'), ctx)}</div>
          </blockquote>,
        )
        continue
      }
      const meta = CALLOUTS[variant] || { label: variant, icon: '•', tone: 'ink' }
      const label = title || meta.label
      const className = `md-callout md-callout-${variant} is-${meta.tone}${fold ? ' is-foldable' : ''}`
      if (fold) {
        out.push(
          <details key={`quote-${i}`} className={className} open={fold !== '-'}>
            <summary className="md-callout-title"><span className="md-callout-icon" aria-hidden="true">{meta.icon}</span>{label}</summary>
            <div className="md-callout-body">{parseBlocks(quoted.join('\n'), ctx)}</div>
          </details>,
        )
      } else {
        out.push(
          <div key={`quote-${i}`} className={className}>
            <div className="md-callout-title"><span className="md-callout-icon" aria-hidden="true">{meta.icon}</span>{label}</div>
            <div className="md-callout-body">{parseBlocks(quoted.join('\n'), ctx)}</div>
          </div>,
        )
      }
      continue
    }

    if (line.includes('|') && i + 1 < src.length && isTableSeparator(src[i + 1])) {
      const head = splitRow(line)
      const aligns = tableAligns(src[i + 1])
      i += 2
      const rows = []
      while (i < src.length && src[i].includes('|') && src[i].trim()) {
        rows.push(splitRow(src[i]))
        i += 1
      }
      out.push(
        <div key={`table-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>{head.map((c, idx) => <th key={idx} style={aligns[idx] ? { textAlign: aligns[idx] } : undefined}>{renderInline(c, ctx)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>{head.map((_, c) => <td key={c} style={aligns[c] ? { textAlign: aligns[c] } : undefined}>{renderInline(row[c] || '', ctx)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    const listMatch = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[2])
      const startNumber = ordered ? Math.max(1, parseInt(listMatch[2], 10) || 1) : 1
      const items = []
      while (i < src.length) {
        const m = src[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
        if (!m) break
        const level = indentLevel(m[1])
        let content = m[3]
        let task = null
        const tm = content.match(/^\[( |x|X)\]\s+(.*)$/)
        if (tm) { task = tm[1].toLowerCase() === 'x'; content = tm[2] }
        items.push({ level, content, task, ordered, number: ordered ? Math.max(1, parseInt(m[2], 10) || 1) : undefined })
        i += 1
        // 续行：缩进的非块内容并入上一项
        while (i < src.length && src[i].trim() && !/^(\s*)([-*+]|\d+[.)])\s+/.test(src[i]) && !isBlockStart(src[i]) && !src[i].includes('|')) {
          items[items.length - 1].content += ` ${src[i].trim()}`
          i += 1
        }
      }
      const Tag = ordered ? 'ol' : 'ul'
      out.push(
        <Tag key={`list-${i}`} className="md-list" start={ordered ? startNumber : undefined}>
          {renderListNodes(listTree(items), ctx)}
        </Tag>,
      )
      continue
    }

    // 段落（支持末尾块引用 ^id）
    const para = [line]
    i += 1
    while (i < src.length && src[i].trim() && !isBlockStart(src[i]) && !(src[i].includes('|') && i + 1 < src.length && isTableSeparator(src[i + 1]))) {
      para.push(src[i])
      i += 1
    }
    let text = para.join(' ')
    let blockId
    const idMatch = text.match(/\s\^([\w-]+)\s*$/)
    if (idMatch) { blockId = idMatch[1]; text = text.slice(0, idMatch.index) }
    out.push(<p key={`p-${i}`} id={blockId} className="md-p">{renderInline(text, ctx)}</p>)
  }

  if (footnotes.size) {
    out.push(
      <section key="footnotes" className="md-footnotes">
        <div className="md-footnotes-title">脚注</div>
        <ol>
          {[...footnotes.entries()].map(([id, text]) => (
            <li key={id} id={`fn-${id}`}>{renderInline(text, ctx)}</li>
          ))}
        </ol>
      </section>,
    )
  }
  return out
}

export default function Markdown({ text, onWikilink, onTag, resolveAsset, resolveNote, className = '', style }) {
  const ctx = useMemo(() => ({ onWikilink, onTag, resolveAsset, resolveNote }), [onWikilink, onTag, resolveAsset, resolveNote])
  const source = useMemo(() => stripComments(text), [text])
  const blocks = useMemo(() => parseBlocks(source, ctx), [source, ctx])
  return <div className={`md ${className}`.trim()} style={style}>{blocks}</div>
}

export { renderInline, parseBlocks }