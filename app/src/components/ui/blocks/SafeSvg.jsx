import React from 'react'

const PLAIN_SHAPES = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'path'])
const CONTAINER_TAGS = new Set(['g', 'defs', 'linearGradient'])

/**
 * 把服务端归一化后的受控 SVG 树渲染为 React 元素。
 * 这里不做任何 innerHTML：文本与属性都以 React props 传入，
 * 协议层已经白名单过滤，渲染层再补一套默认描边，保证暗色主题可见。
 */
function SvgNode({ node }) {
  if (!node || !node.el) return null
  // 兼容两种写法：协议层归一化后的 { el, attrs }，以及课程/模型直接给的扁平 { el, x, y, fill }。
  const { el, attrs = {}, children, text, ...rest } = node
  const props = { ...rest, ...attrs }

  if (PLAIN_SHAPES.has(el)) {
    if (!props.fill && !props.stroke) {
      props.fill = 'none'
      props.stroke = 'var(--accent)'
      props.strokeWidth = props.strokeWidth ?? 1.6
    }
  }
  if (el === 'text' && !props.fill) props.fill = 'var(--ink-1)'

  if (CONTAINER_TAGS.has(el) && Array.isArray(children) && children.length) {
    return React.createElement(
      el,
      props,
      children.map((child, index) => <SvgNode key={index} node={child} />),
    )
  }
  if (el === 'text') return React.createElement('text', props, text || '')
  return React.createElement(el, props)
}

export default function SafeSvg({
  viewBox = '0 0 320 200',
  ariaLabel = '',
  elements = [],
  className = '',
  style,
}) {
  return (
    <div className={`ui-svg-wrap ${className}`.trim()}>
      <svg
        viewBox={viewBox}
        role="img"
        aria-label={ariaLabel || undefined}
        xmlns="http://www.w3.org/2000/svg"
        style={style}
      >
        {(Array.isArray(elements) ? elements : []).map((node, index) => (
          <SvgNode key={index} node={node} />
        ))}
      </svg>
    </div>
  )
}