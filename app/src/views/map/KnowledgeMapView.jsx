import React, { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Layers } from 'lucide-react'
// bits（标准签名）
import TargetCursor from '../../components/bits/anim/TargetCursor.jsx'
import AnimatedList from '../../components/bits/comp/AnimatedList.jsx'
import BorderGlow from '../../components/bits/comp/BorderGlow.jsx'
import SwipeRow from '../../components/bits/micro/SwipeRow.jsx'
import PeekRating from '../../components/bits/micro/PeekRating.jsx'
import WarmTooltip from '../../components/bits/micro/WarmTooltip.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import StatusMark from '../../components/bits/micro/StatusMark.jsx'
// 数据与工具
import { mapNodes, mapEdges, diagnosisLog, reviewQueue } from '../../data/demo-map.js'
import { EDGE_DASH, STATE_META, useToast } from '../shared.js'

// ============================================================
// 知识图谱（个人掌握图谱）：SVG 节点连线图
// 三态：已掌握=青绿实心实线 / 生长中=紫+呼吸环虚线 / 证据不足=虚线空心点线
// 交互：TargetCursor 悬停探索（先修链路高亮，其余降透明）+ 点击选中出详情卡
// 左栏：近期卡点诊断（AnimatedList）；底部：智能复习队列（SwipeRow 滑动安排）
// ============================================================

// 递归收集先修祖先链（hover 高亮范围）
function ancestorsOf(id, set = new Set()) {
  const node = mapNodes.find((n) => n.id === id)
  if (!node) return set
  set.add(id)
  ;(node.prior || []).forEach((p) => ancestorsOf(p, set))
  return set
}

export default function KnowledgeMapView() {
  const [hoverId, setHoverId] = useState(null)
  const [selectedId, setSelectedId] = useState('pvalue')
  const [filters, setFilters] = useState({ mastered: true, learning: true, unverified: true })
  const [ratings, setRatings] = useState({}) // 节点自评（自评优先）
  const [toast, showToast] = useToast()

  const visibleNodes = useMemo(() => mapNodes.filter((n) => filters[n.state]), [filters])
  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes])
  const visibleEdges = useMemo(
    () => mapEdges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to)),
    [visibleIds],
  )
  const highlight = useMemo(() => (hoverId ? ancestorsOf(hoverId) : null), [hoverId])
  const selected = mapNodes.find((n) => n.id === selectedId)
  const hoverNode = mapNodes.find((n) => n.id === hoverId)

  const dim = (id) => (highlight && !highlight.has(id) ? 0.18 : 1)
  const edgeDim = (e) => (highlight && !highlight.has(e.to) ? 0.12 : 1)

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 16, overflow: 'hidden' }}>
      <div style={{ display: 'flex', gap: 20, flex: 1, minHeight: 0 }}>
        {/* —— 左栏：近期卡点诊断记录 —— */}
        <aside style={{ flex: 'none', width: 280, display: 'flex', flexDirection: 'column', gap: 16, overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
              DIAGNOSIS LOG · 近期卡点
            </span>
            <StatusMark status="Real" />
          </div>
          {/* items 契约：{id, content: ReactNode} —— 纯对象直接传会触发 "Objects are not valid as a React child" */}
          <AnimatedList
            items={diagnosisLog.map((d) => ({
              id: d.id,
              content: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-0)' }}>{d.title}</span>
                    <span style={{ fontSize: 10, padding: '1px 8px', borderRadius: 'var(--r-pill)', color: 'var(--ink-2)', border: '1px solid var(--line-strong)' }}>{d.tag}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-1)', lineHeight: 1.55 }}>{d.desc}</div>
                </div>
              ),
            }))}
          />

          {/* 三态图例 + 筛选（勾选切换该状态节点显隐） */}
          <div className="glass" style={{ borderRadius: 'var(--r-organic-c)', padding: 14 }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)', marginBottom: 10 }}>
              LEGEND · 三态筛选
            </div>
            {(['mastered', 'learning', 'unverified']).map((s) => (
              <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={filters[s]}
                  onChange={() => setFilters((f) => ({ ...f, [s]: !f[s] }))}
                  style={{ accentColor: 'var(--accent)' }}
                />
                {(() => {
                  const meta = STATE_META[s]
                  return s === 'unverified'
                    ? <span style={{ width: 10, height: 10, borderRadius: '50%', border: `1.5px dashed ${meta.color}` }} />
                    : <span style={{ width: 10, height: 10, borderRadius: '50%', background: meta.color }} />
                })()}
                <WarmTooltip
                  content={s === 'mastered'
                    ? '掌握：探针通过 + 反向教学验证点亮。连线为实线。'
                    : s === 'learning'
                      ? '生长中（未掌握）：下一步的生长点，不等于「落后」。连线为虚线。'
                      : '证据等级不足，暂不计入掌握（L1–L5 证据分级）。连线为点线。'}
                >
                  <span style={{ fontSize: 12, color: 'var(--ink-1)', cursor: 'help' }}>{STATE_META[s].label}</span>
                </WarmTooltip>
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--ink-3)' }}>
                  {mapNodes.filter((n) => n.state === s).length}
                </span>
              </label>
            ))}
          </div>
        </aside>

        {/* —— 中央画布：TargetCursor 悬停探索 —— */}
        <section
          className="glass"
          style={{ flex: 1, minWidth: 0, borderRadius: 'var(--r-organic-a)', position: 'relative', overflow: 'hidden' }}
        >
          <TargetCursor>
            <svg viewBox="0 0 100 64" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" style={{ display: 'block' }}>
              {/* 连线：掌握=实线 / 生长中=虚线 / 证据不足=点线 */}
              {visibleEdges.map((e) => {
                const a = mapNodes.find((n) => n.id === e.from)
                const b = mapNodes.find((n) => n.id === e.to)
                return (
                  <line
                    key={`${e.from}-${e.to}`}
                    x1={a.x} y1={a.y * 0.64} x2={b.x} y2={b.y * 0.64}
                    stroke={STATE_META[b.state].color}
                    strokeWidth={0.45}
                    strokeDasharray={EDGE_DASH[b.state]}
                    strokeLinecap="round"
                    opacity={0.5 * edgeDim(e)}
                  />
                )
              })}
              {/* 节点 */}
              {visibleNodes.map((n) => {
                const y = n.y * 0.64
                const meta = STATE_META[n.state]
                const isSel = n.id === selectedId
                return (
                  <g
                    key={n.id}
                    style={{ cursor: 'pointer', transition: 'opacity var(--t-base)' }}
                    opacity={dim(n.id)}
                    onMouseEnter={() => setHoverId(n.id)}
                    onMouseLeave={() => setHoverId(null)}
                    onClick={() => setSelectedId(n.id)}
                  >
                    {/* 生长中：呼吸外环 */}
                    {n.state === 'learning' && (
                      <circle cx={n.x} cy={y} r={2.7} fill="none" stroke={meta.color} strokeWidth={0.35} className="coisle-breathe" />
                    )}
                    {n.state === 'unverified'
                      ? <circle cx={n.x} cy={y} r={2.2} fill="var(--bg-1)" stroke={meta.color} strokeWidth={0.4} strokeDasharray="0.8 0.8" />
                      : <circle cx={n.x} cy={y} r={2.4} fill={meta.color} />}
                    {/* 选中环 */}
                    {isSel && <circle cx={n.x} cy={y} r={3.6} fill="none" stroke="var(--accent)" strokeWidth={0.45} />}
                    <text x={n.x} y={y + 4.8} textAnchor="middle" fontSize={2.4} fill="var(--ink-2)">{n.label}</text>
                  </g>
                )
              })}
            </svg>
          </TargetCursor>

          {/* hover 浮卡（跟随节点位置，HTML 层避免 SVG tooltip 布局问题） */}
          {hoverNode && filters[hoverNode.state] && (
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.15 }}
              className="glass-soft"
              style={{
                position: 'absolute', left: `${Math.min(hoverNode.x, 74)}%`, top: `${Math.min(hoverNode.y + 6, 78)}%`,
                padding: '8px 12px', borderRadius: 'var(--r-squircle)', maxWidth: 240,
                boxShadow: 'var(--shadow-md)', pointerEvents: 'none',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-0)' }}>{hoverNode.label}</span>
                <span style={{ fontSize: 10, padding: '1px 8px', borderRadius: 'var(--r-pill)', color: STATE_META[hoverNode.state].color, background: STATE_META[hoverNode.state].soft }}>
                  {STATE_META[hoverNode.state].label}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--ink-1)', marginTop: 3 }}>
                掌握 {Math.round(hoverNode.mastery * 100)}% · 先修：{(hoverNode.prior || []).map((p) => mapNodes.find((n) => n.id === p)?.label).join(' / ') || '无'}
              </div>
            </motion.div>
          )}

          {/* 选中节点详情卡（BorderGlow 焦点呼吸） */}
          {selected && (
            <motion.div
              key={selected.id}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              style={{ position: 'absolute', right: 14, top: 14, width: 240 }}
            >
              <BorderGlow color="var(--accent)">
                <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="serif-display" style={{ fontSize: 17, color: 'var(--ink-0)' }}>{selected.label}</span>
                    <span style={{ fontSize: 10, padding: '2px 9px', borderRadius: 'var(--r-pill)', color: STATE_META[selected.state].color, background: STATE_META[selected.state].soft }}>
                      {STATE_META[selected.state].label}
                    </span>
                  </div>
                  {/* 掌握度进度 */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-2)' }}>
                      <span>掌握度（BKT 估计）</span>
                      <span>{Math.round(selected.mastery * 100)}%</span>
                    </div>
                    <div style={{ height: 5, borderRadius: 99, background: 'var(--line-strong)', marginTop: 4, overflow: 'hidden' }}>
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${selected.mastery * 100}%` }}
                        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                        style={{ height: '100%', background: STATE_META[selected.state].color }}
                      />
                    </div>
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.6 }}>{selected.note}</p>
                  {/* 自评（自评优先于 AI 评估，D8） */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 11, color: 'var(--ink-2)' }}>自评掌握度</span>
                    <PeekRating
                      value={ratings[selected.id] ?? Math.round(selected.mastery * 5)}
                      onChange={(v) => {
                        setRatings((r) => ({ ...r, [selected.id]: v }))
                        showToast(`「${selected.label}」自评已记录 · 自评优先于 AI 评估`, 'success')
                      }}
                    />
                  </div>
                  <button
                    onClick={() => showToast(`已把「${selected.label}」加入智能复习队列 · 建议：今天`, 'success')}
                    style={{
                      fontSize: 12, padding: '6px 14px', borderRadius: 'var(--r-pill)', cursor: 'pointer',
                      border: '1px solid var(--line-strong)', background: 'var(--bg-1)', color: 'var(--ink-1)',
                    }}
                  >
                    加入智能复习
                  </button>
                </div>
              </BorderGlow>
            </motion.div>
          )}
        </section>
      </div>

      {/* —— 底部：智能复习队列（SwipeRow 滑动安排；措辞用「建议」，D8） —— */}
      <div className="glass" style={{ flex: 'none', maxHeight: 190, borderRadius: 'var(--r-organic-b)', padding: '12px 18px', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
            <Layers size={12} /> 智能复习队列 · 建议（非逾期）
          </span>
          <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>左滑安排 · 右滑固定</span>
        </div>
        {reviewQueue.map((r) => (
          <div key={r.id} style={{ marginBottom: 6 }}>
            <SwipeRow
              actions={[
                { label: '安排今天', onClick: () => showToast(`「${r.title}」已安排 · 今天 10 分钟`, 'success') },
                { label: '已掌握', onClick: () => showToast(`「${r.title}」已标记掌握 · 下次探针验证后更新图谱`, 'success') },
              ]}
            >
              <div style={{ padding: '8px 10px' }}>
                <div style={{ fontSize: 13, color: 'var(--ink-0)' }}>{r.title}</div>
                <div style={{ fontSize: 11, color: 'var(--ink-2)', marginTop: 2 }}>{r.reason}</div>
              </div>
            </SwipeRow>
          </div>
        ))}
      </div>

      {/* 轻提示 */}
      <SwipeToast toast={toast} />
    </div>
  )
}
