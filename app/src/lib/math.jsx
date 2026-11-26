import React from 'react'
import { katexRender } from './katex.js'
import { splitMath } from './math-syntax.js'

/**
 * 数学公式渲染：KaTeX 优先；语法不合法时退回「等宽原样显示」，
 * 绝不把 LaTeX 当斜体正文渲染成乱码，也不回显 $ 定界符。
 */
export default function Math({ tex, block = false, className = '' }) {
  const source = String(tex ?? '')
  if (!source.trim()) return null
  const { html, error } = katexRender(source, block)
  if (error) {
    const Tag = block ? 'pre' : 'code'
    return (
      <Tag className={`md-math-raw${block ? ' is-block' : ''}${className ? ` ${className}` : ''}`} title={error}>
        {source}
      </Tag>
    )
  }
  return (
    <span
      className={`md-katex${block ? ' is-block' : ''}${className ? ` ${className}` : ''}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

export function MathText({ text, className = '' }) {
  const parts = splitMath(text)
  return parts.map((part, index) => {
    if (part.type === 'math') return <Math key={`math-${index}`} tex={part.tex} block={part.block} className={className} />
    if (part.type === 'code') return <code key={`code-${index}`} className="md-code">{part.text}</code>
    return <React.Fragment key={`text-${index}`}>{part.text}</React.Fragment>
  })
}