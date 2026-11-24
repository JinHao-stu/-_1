import React, { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Download } from 'lucide-react'
// bits：StatusMark{status}
import StatusMark from '../../../components/bits/micro/StatusMark.jsx'
import RuntimeBoundary from '../../../components/RuntimeBoundary.js'
import { normalizeChart } from '../../../lib/runtime-data.js'

// ============================================================
// 图表卡（§5.2 chart · 480×300）
// 精修动画由 ChatView 的 RefineFrame 在消息生成前完成；
// 本卡负责「数据点逐个落位」（stagger 40ms）与图例 hover 高亮
// 两种形态：bars（分组柱）/ curves（两类错误分布示意）
// 数据可导出 CSV（演示：导出动作由父级 toast 确认）
// ============================================================

// 高斯曲线 path 生成（curves 模式）
function gaussPath(mu, sigma, x0, x1, w, h, pad) {
  const pts = []
  const N = 90
  for (let i = 0; i <= N; i++) {
    const x = x0 + ((x1 - x0) * i) / N
    const y = Math.exp(-((x - mu) ** 2) / (2 * sigma * sigma))
    const px = pad + ((x - x0) / (x1 - x0)) * (w - 2 * pad)
    const py = h - pad - y * (h - 2 * pad - 10)
    pts.push(`${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`)
  }
  return pts.join(' ')
}

// 高斯在临界值右侧的概率（示意填充用，直接截断绘制）
function gaussTailPath(mu, sigma, xc, x1, w, h, pad, baseline) {
  const pts = [`M${pad + ((xc - -3.2) / (x1 - -3.2)) * (w - 2 * pad)},${baseline}`]
  const N = 40
  for (let i = 0; i <= N; i++) {
    const x = xc + ((x1 - xc) * i) / N
    const y = Math.exp(-((x - mu) ** 2) / (2 * sigma * sigma))
    const px = pad + ((x - -3.2) / (x1 - -3.2)) * (w - 2 * pad)
    const py = h - pad - y * (h - 2 * pad - 10)
    pts.push(`L${px.toFixed(1)},${py.toFixed(1)}`)
  }
  pts.push(`L${pad + ((x1 - -3.2) / (x1 - -3.2)) * (w - 2 * pad)},${baseline}`)
  return pts.join(' ')
}

function ChartCardContent({ chart: rawChart, onExport }) {
  const chart = normalizeChart(rawChart)
  const [hoverSeries, setHoverSeries] = useState(null)
  const W = 480, H = 300, PAD = 34
  const isBars = chart?.kind === 'bars'

  // curves 模式的两条分布曲线（H₀ 与 H₁）
  const curves = useMemo(() => {
    if (isBars) return null
    const x1 = 5.4
    const zCrit = 1.645 // 右尾 α=0.05 临界值
    return {
      x1, zCrit,
      h0: gaussPath(0, 1, -3.2, x1, W, H, PAD),
      h1: gaussPath(2.3, 1.15, -3.2, x1, W, H, PAD),
      alphaTail: gaussTailPath(0, 1, zCrit, x1, W, H, PAD, H - PAD),
      critX: PAD + ((zCrit - -3.2) / (x1 - -3.2)) * (W - 2 * PAD),
    }
  }, [isBars])

  // bars 模式：每个系列按自身最大值归一化（双系列量纲不同）
  const bars = useMemo(() => {
    if (!isBars || !chart) return null
    return chart.series.map((s) => ({ ...s, max: Math.max(...s.values, 1) }))
  }, [isBars, chart])

  if (!chart) return <div className="ui-muted" style={{ fontSize: 12 }}>图表数据无效，已安全忽略。</div>
  const dim = (i) => (hoverSeries !== null && hoverSeries !== i ? 0.3 : 1)

  return (
    <div style={{
      width: '100%', maxWidth: 480, borderRadius: 'var(--r-soft)',
      background: 'var(--bg-1)', border: '1px solid var(--line-strong)',
      boxShadow: 'var(--shadow-md)', padding: 14, paddingBottom: 10,
    }}>
      {/* 卡头 */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-0)' }}>{chart.title}</div>
          <div style={{ fontSize: 11, color: 'var(--ink-2)', marginTop: 2 }}>{chart.subtitle}</div>
        </div>
        <StatusMark status={isBars ? 'Real' : 'Minimal'} />
      </div>

      {/* 图表主体 */}
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
        {isBars ? (
          <>
            {/* 基线 */}
            <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="var(--line-strong)" strokeWidth={1} />
            {chart.labels.map((lab, li) => {
              const groupW = (W - 2 * PAD) / chart.labels.length
              const cx = PAD + groupW * li + groupW / 2
              return (
                <g key={lab}>
                  {bars.map((s, si) => {
                    const bw = 14
                    const x = cx - (bars.length * (bw + 4)) / 2 + si * (bw + 4) + 2
                    const h = (s.values[li] / s.max) * (H - 2 * PAD - 30)
                    return (
                      <motion.rect
                        key={s.name}
                        x={x}
                        width={bw}
                        fill={s.color}
                        opacity={dim(si)}
                        rx={3}
                        initial={{ y: H - PAD, height: 0 }}
                        animate={{ y: H - PAD - h, height: h }}
                        transition={{ delay: li * 0.04 + si * 0.04, duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                        onMouseEnter={() => setHoverSeries(si)}
                        onMouseLeave={() => setHoverSeries(null)}
                      />
                    )
                  })}
                  <text x={cx} y={H - PAD + 16} textAnchor="middle" fontSize={11} fill="var(--ink-2)">{lab}</text>
                </g>
              )
            })}
          </>
        ) : (
          curves && (
            <>
              {/* 坐标基线 */}
              <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="var(--line-strong)" strokeWidth={1} />
              {/* α 拒绝域（第一类错误，警示语义色） */}
              <motion.path
                d={curves.alphaTail}
                fill="var(--sem-warn-soft)"
                stroke="var(--sem-warn)"
                strokeWidth={1}
                strokeDasharray="3 3"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.55, duration: 0.4 }}
              />
              {/* 临界值虚线 */}
              <motion.line
                x1={curves.critX} y1={PAD} x2={curves.critX} y2={H - PAD}
                stroke="var(--sem-warn)" strokeWidth={1} strokeDasharray="4 4" opacity={0.8}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ delay: 0.4, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              />
              {/* H₀ 曲线（青绿） */}
              <motion.path
                d={curves.h0}
                fill="none" stroke="var(--accent-2)" strokeWidth={2.2} strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ delay: 0.1, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                onMouseEnter={() => setHoverSeries(0)}
                onMouseLeave={() => setHoverSeries(null)}
                opacity={dim(0)}
              />
              {/* H₁ 曲线（紫） */}
              <motion.path
                d={curves.h1}
                fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ delay: 0.3, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                onMouseEnter={() => setHoverSeries(1)}
                onMouseLeave={() => setHoverSeries(null)}
                opacity={dim(1)}
              />
              {/* 曲线标签（轴标签浮现） */}
              <motion.text x={PAD + 8} y={PAD + 6} fontSize={11} fill="var(--accent-2)"
                initial={{ opacity: 0 }} animate={{ opacity: dim(0) }} transition={{ delay: 0.75 }}>
                H₀：β₁ = 0
              </motion.text>
              <motion.text x={W - PAD - 100} y={PAD + 6} fontSize={11} fill="var(--accent)"
                initial={{ opacity: 0 }} animate={{ opacity: dim(1) }} transition={{ delay: 0.85 }}>
                H₁：β₁ ≠ 0
              </motion.text>
              <motion.text x={curves.critX + 4} y={H - PAD - 8} fontSize={10} fill="var(--sem-warn)"
                initial={{ opacity: 0 }} animate={{ opacity: 0.9 }} transition={{ delay: 0.95 }}>
                拒绝域 →
              </motion.text>
            </>
          )
        )}
      </svg>

      {/* 图例 + 导出 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          {isBars
            ? bars.map((s, i) => (
              <span
                key={s.name}
                onMouseEnter={() => setHoverSeries(i)}
                onMouseLeave={() => setHoverSeries(null)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--ink-1)', opacity: dim(i), cursor: 'default' }}
              >
                <span style={{ width: 8, height: 8, borderRadius: 2, background: s.color }} />
                {s.name}
              </span>
            ))
            : (
              <>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--ink-1)', opacity: dim(0) }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--accent-2)' }} />H₀ 分布
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--ink-1)', opacity: dim(1) }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--accent)' }} />H₁ 分布
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--ink-1)' }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: 'var(--sem-warn-soft)', border: '1px solid var(--sem-warn)' }} />拒绝域 α
                </span>
              </>
            )}
        </div>
        <button
          onClick={() => { if (typeof onExport === 'function') onExport() }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11,
            color: 'var(--ink-2)', background: 'transparent',
            border: '1px solid var(--line-strong)', borderRadius: 'var(--r-pill)',
            padding: '4px 10px', cursor: 'pointer',
          }}
        >
          <Download size={11} /> CSV
        </button>
      </div>

      {/* 注脚 */}
      {chart.note && (
        <div style={{ fontSize: 11, color: 'var(--ink-2)', marginTop: 8, lineHeight: 1.5 }}>{chart.note}</div>
      )}
    </div>
  )
}

export default function ChartCard(props) {
  const title = typeof props.chart?.title === 'string' ? props.chart.title : ''
  const kind = typeof props.chart?.kind === 'string' ? props.chart.kind : ''
  return (
    <RuntimeBoundary label="图表卡" resetKey={`${kind}:${title}`}>
      <ChartCardContent {...props} />
    </RuntimeBoundary>
  )
}
