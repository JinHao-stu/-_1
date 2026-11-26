import React, { useMemo, useState } from 'react'
import {
  branchColor,
  buildMindTree,
  collapseMindTree,
  layoutMindMap,
  mindmapEdgePath,
  wrapMindTitle,
} from '../../../lib/mindmap.js'
import BlockFrame from './BlockFrame.jsx'

const WIDTH = 900
const HEIGHT = 560
const RADIAL_SIZE = 760

function treeToGraph(tree) {
  const nodes = []
  const edges = []
  const walk = (node, parent) => {
    nodes.push({ id: node.id, title: node.title })
    if (parent) edges.push({ id: `${parent}-${node.id}`, from: parent, to: node.id })
    for (const child of node.children || []) walk(child, node.id)
  }
  walk(tree, null)
  return { nodes, edges }
}

/**
 * 对话内静态思维导图/概念图：复用 app/src/lib/mindmap.js 的纯布局函数，
 * 不修改原模块；节点可点击折叠（轻交互）。
 */
export default function DiagramBlock({ block }) {
  const [collapsed, setCollapsed] = useState(() => new Set())
  const graph = useMemo(() => treeToGraph(block.tree), [block.tree])

  const layout = useMemo(() => {
    const built = buildMindTree(graph.nodes, graph.edges, block.tree.id)
    if (!built.root) return null
    const collapsedTree = collapseMindTree(built, collapsed)
    const width = block.layout === 'radial' ? RADIAL_SIZE : WIDTH
    return layoutMindMap(collapsedTree, { mode: block.layout, width, height: HEIGHT })
  }, [graph, collapsed, block.layout, block.tree.id])

  if (!layout) {
    return (
      <BlockFrame type="diagram" title={block.title} caption={block.caption} evidence={block.evidence}>
        <p className="ui-muted">导图数据为空。</p>
      </BlockFrame>
    )
  }

  const visibleNodes = layout.nodes.filter((node) => node.visible)
  const width = layout.width
  const height = layout.height

  const toggle = (node) => {
    if (!block.interactive || !node.children?.length) return
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(node.id)) next.delete(node.id)
      else next.add(node.id)
      return next
    })
  }

  return (
    <BlockFrame type="diagram" title={block.title} caption={block.caption} evidence={block.evidence}>
      <div className="ui-diagram-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${block.tree.title}思维导图，共 ${visibleNodes.length} 个可见节点`}
        >
          {layout.edges.map((edge) => (
            <path
              key={`${edge.from}-${edge.to}`}
              d={mindmapEdgePath(edge, block.layout)}
              fill="none"
              stroke={branchColor(edge.branch)}
              strokeWidth={Math.max(1.1, 2.6 - edge.depth * 0.28)}
              strokeOpacity={0.82}
              strokeLinecap="round"
            />
          ))}
          {visibleNodes.map((node) => {
            const box = node.box
            const color = branchColor(node.branch)
            const lines = wrapMindTitle(node.title, box, node.depth === 0 || node.depth === 1 ? 2 : 1)
            const lineHeight = node.depth === 0 ? 18 : node.depth === 1 ? 15 : 13
            const firstY = -((lines.length - 1) * lineHeight) / 2 + 4
            const hasChildren = Boolean(node.children?.length)
            const isCollapsed = collapsed.has(node.id)
            const interactive = block.interactive && hasChildren
            return (
              <g
                key={node.id}
                className="ui-diagram-node"
                transform={`translate(${node.x} ${node.y})`}
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                aria-label={hasChildren ? `${node.title}，${node.children.length} 个子节点${isCollapsed ? '，已折叠' : ''}` : node.title}
                aria-expanded={interactive ? !isCollapsed : undefined}
                onClick={() => toggle(node)}
                onKeyDown={(event) => {
                  if (!interactive) return
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    toggle(node)
                  }
                }}
                style={{ cursor: interactive ? 'pointer' : 'default' }}
              >
                <rect
                  x={-box.w / 2}
                  y={-box.h / 2}
                  width={box.w}
                  height={box.h}
                  rx={box.r}
                  fill="var(--bg-1)"
                  stroke={color}
                  strokeWidth={node.depth === 0 ? 2 : 1.2}
                />
                <text
                  textAnchor="middle"
                  fontSize={node.depth === 0 ? 15 : node.depth === 1 ? 13 : 12}
                  fontWeight={node.depth === 0 ? 600 : 400}
                  fill="var(--ink-0)"
                  y={firstY}
                  style={{ pointerEvents: 'none' }}
                >
                  {lines.map((line, index) => (
                    <tspan key={index} x={0} dy={index === 0 ? 0 : lineHeight}>{line}</tspan>
                  ))}
                </text>
                {hasChildren ? (
                  <text
                    x={box.w / 2 - 9}
                    y={-box.h / 2 + 13}
                    textAnchor="end"
                    fontSize={12}
                    fill={color}
                    style={{ pointerEvents: 'none' }}
                  >
                    {isCollapsed ? '+' : '−'}
                  </text>
                ) : null}
              </g>
            )
          })}
        </svg>
      </div>
      {block.interactive && layout.nodes.some((node) => node.children?.length)
        ? <p className="ui-diagram-hint">点击带子节点的节点可展开 / 折叠；Tab 聚焦后按 Enter。</p>
        : null}
    </BlockFrame>
  )
}