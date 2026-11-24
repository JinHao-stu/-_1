import React from 'react'
import { Map } from 'lucide-react'
// bits：StatusMark{status}
import StatusMark from '../../../components/bits/micro/StatusMark.jsx'
import WarmTooltip from '../../../components/bits/micro/WarmTooltip.jsx'
// 数据与工具
import { mapNodes } from '../../../data/demo-map.js'
import { EDGE_DASH, STATE_META } from '../../shared.js'
import RuntimeBoundary from '../../../components/RuntimeBoundary.js'
import { normalizeSnapshot } from '../../../lib/runtime-data.js'

// ============================================================
// 知识图谱快照卡（§5.2 生成式 UI）：320×200 SVG 力导缩略图
// 节点按三态着色（掌握=青绿实心 / 生长中=紫+呼吸 / 证据不足=虚线空心）
// 焦点节点 accent 描边脉冲；点击「在图谱中打开」跳转图谱页
// ============================================================
function KnowledgeSnapshotCardContent({ nodeIds: rawNodeIds, focusId: rawFocusId, caption: rawCaption, onOpenMap }) {
  const { nodeIds, focusId, caption } = normalizeSnapshot({ nodeIds: rawNodeIds, focusId: rawFocusId, caption: rawCaption })
  // 子图节点与子图内连线（先修关系）
  const nodes = mapNodes.filter((n) => nodeIds.includes(n.id))
  const nodeById = Object.fromEntries(nodes.map((n) => [n.id, n]))
  const edges = nodes
    .filter((n) => (n.prior || []).some((p) => nodeById[p]))
    .flatMap((n) => n.prior.filter((p) => nodeById[p]).map((p) => ({ from: p, to: n.id })))

  const focus = nodeById[focusId]

  return (
    <div
      style={{
        width: '100%', maxWidth: 360, borderRadius: 'var(--r-soft)',
        background: 'var(--bg-1)', border: '1px solid var(--line)',
        boxShadow: 'var(--shadow-md)', overflow: 'hidden',
      }}
    >
      {/* 卡头：overline 眉标 + 状态徽标（D4 诚实标注） */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px 0' }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
          KNOWLEDGE SNAPSHOT
        </span>
        <StatusMark status="Real" />
      </div>

      {/* SVG 缩略图 */}
      <svg viewBox="0 0 100 62" width="100%" height={190} style={{ display: 'block' }}>
        {edges.map((e) => {
          const a = nodeById[e.from]; const b = nodeById[e.to]
          return (
            <line
              key={`${e.from}-${e.to}`}
              x1={a.x} y1={a.y * 0.62} x2={b.x} y2={b.y * 0.62}
              stroke={STATE_META[b.state].color}
              strokeWidth={0.5}
              strokeDasharray={EDGE_DASH[b.state]}
              strokeLinecap="round"
              opacity={0.55}
            />
          )
        })}
        {nodes.map((n) => {
          const y = n.y * 0.62
          const meta = STATE_META[n.state]
          const isFocus = n.id === focusId
          return (
            <g key={n.id}>
              {n.state === 'learning' && (
                <circle cx={n.x} cy={y} r={2.6} fill="none" stroke={meta.color} strokeWidth={0.4} className="coisle-breathe" />
              )}
              {n.state === 'unverified'
                ? <circle cx={n.x} cy={y} r={2.2} fill="var(--bg-1)" stroke={meta.color} strokeWidth={0.45} strokeDasharray="0.8 0.8" />
                : <circle cx={n.x} cy={y} r={2.4} fill={meta.color} />}
              {isFocus && (
                <circle cx={n.x} cy={y} r={3.4} fill="none" stroke="var(--accent)" strokeWidth={0.5} className="coisle-breathe" />
              )}
              <text x={n.x} y={y + 4.6} textAnchor="middle" fontSize={2.5} fill="var(--ink-2)">
                {n.label}
              </text>
            </g>
          )
        })}
      </svg>

      {/* 卡脚：焦点说明 + 在图谱中打开 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 14px 12px' }}>
        <WarmTooltip
          content="三态：青绿实心=已掌握；紫+呼吸环=生长中；虚线空心=证据不足（暂不计入掌握）。连线样式同理。"
        >
          <span style={{ fontSize: 12, color: 'var(--ink-1)', cursor: 'help' }}>
            {caption || `焦点：${focus ? focus.label : '—'} · ${focus ? STATE_META[focus.state].label : ''}`}
          </span>
        </WarmTooltip>
        <button
          onClick={() => { if (typeof onOpenMap === 'function') onOpenMap() }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            fontSize: 12, color: 'var(--accent)', background: 'transparent',
            border: '1px solid var(--line-strong)', borderRadius: 'var(--r-pill)',
            padding: '4px 12px', cursor: 'pointer',
          }}
        >
          <Map size={13} /> 在图谱中打开
        </button>
      </div>
    </div>
  )
}

export default function KnowledgeSnapshotCard(props) {
  const ids = Array.isArray(props.nodeIds) ? props.nodeIds.filter((id) => typeof id === 'string').join(',') : ''
  const focus = typeof props.focusId === 'string' ? props.focusId : ''
  return (
    <RuntimeBoundary label="知识图谱快照卡" resetKey={`${ids}:${focus}`}>
      <KnowledgeSnapshotCardContent {...props} />
    </RuntimeBoundary>
  )
}
