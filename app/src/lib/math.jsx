import React from 'react'
import { katexRender } from './katex.js'
import { parseMathSegments } from './math.js'

/**
 * 数学公式渲染：KaTeX 优先；语法不合法时退回「等宽原样显示」，
 * 绝不把 LaTeX 当斜体正文渲染成乱码。
 */
export default function Math({ tex, block = false, className = '' }) {
  const source = String(tex ?? '')
  const { html, error } = katexRender(source, block)
  if (error) {
    const Tag = block ? 'pre' : 'code'
    return (
      <Tag className={`md-math-raw${block ? ' is-block' : ' is-inline'}${className ? ` ${className}` : ''}`} title={error}>
        {block ? `$$\n${source}\n$$` : `$${source}$`}
      </Tag>
    )
  }
  return (
    <span
      className={`md-katex ${block ? 'is-block' : 'is-inline'}${className ? ` ${className}` : ''}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

export function MathText({ text, className = '' }) {
  const segments = parseMathSegments(text)
  return segments.map((segment, index) => segment.type === 'text'
    ? <React.Fragment key={`text-${index}`}>{segment.text}</React.Fragment>
    : <Math key={`${segment.type}-${index}`} tex={segment.tex} block={segment.type === 'block'} className={className} />)
}
