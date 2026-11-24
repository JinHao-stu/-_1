import React, { useState } from 'react'
import { ChevronDown, ExternalLink } from 'lucide-react'
// bits：WarmTooltip{content,children}
import WarmTooltip from '../../../components/bits/micro/WarmTooltip.jsx'
import RuntimeBoundary from '../../../components/RuntimeBoundary.js'
import { normalizeCitations } from '../../../lib/runtime-data.js'

// ============================================================
// 引用卡（§5.2 citations · D3 来源纪律）
// 每源一行：[L1–L5 ●●●○○] 标题 · 期刊/会议 · DOI 链接
// 未核验源标 [未核实] 灰 chip，不作为结论依据
// 消息尾折叠行，展开 100%
// ============================================================
const LEVEL_HINT = 'L1 元数据 · L2 摘要 · L3 全文 · L4 定量核对 · L5 独立复现'

function CitationCardContent({ citations: rawCitations, defaultOpen = false }) {
  const citations = normalizeCitations(rawCitations)
  const [open, setOpen] = useState(defaultOpen === true)
  const [hovered, setHovered] = useState(null)

  if (!citations.length) return null
  const verifiedCount = citations.filter((c) => c.verified).length

  return (
    <div style={{ width: '100%', borderRadius: 'var(--r-soft)', border: '1px solid var(--line)', background: 'var(--bg-glass)', overflow: 'hidden' }}>
      {/* 折叠头 */}
      <button
        onClick={() => setOpen((o) => !o)}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '10px 14px', background: 'transparent', border: 'none',
          cursor: 'pointer', color: 'var(--ink-1)', fontSize: 13,
        }}
      >
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: '0.06em' }}>
          引用来源 ×{citations.length}（已核验 {verifiedCount}）
        </span>
        <ChevronDown
          size={15}
          style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform var(--t-base)', color: 'var(--ink-2)' }}
        />
      </button>

      {/* 展开的来源行 */}
      {open && (
        <div style={{ borderTop: '1px solid var(--line)' }}>
          {citations.map((c, i) => (
            <div key={i} style={{ padding: '10px 14px', borderBottom: i < citations.length - 1 ? '1px solid var(--line)' : 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {/* L1–L5 等级点 */}
                <WarmTooltip content={LEVEL_HINT}>
                  <span
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'help', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-2)' }}
                    onMouseEnter={() => setHovered(i)}
                    onMouseLeave={() => setHovered(null)}
                  >
                    L{c.level}
                    {(() => {
                      // L3 ●●●○○ 式点阵
                      const dots = []
                      for (let d = 0; d < 5; d++) {
                        dots.push(
                          <span
                            key={d}
                            style={{
                              width: 5, height: 5, borderRadius: '50%',
                              background: d < c.level
                                ? (c.verified ? 'var(--sem-mastered)' : 'var(--sem-unverified)')
                                : 'var(--line-strong)',
                              display: 'inline-block',
                            }}
                          />,
                        )
                      }
                      return dots
                    })()}
                  </span>
                </WarmTooltip>
                <a
                  href={c.doi ? `https://doi.org/${c.doi}` : undefined}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    fontSize: 13, color: c.verified ? 'var(--ink-0)' : 'var(--ink-2)',
                    textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5,
                  }}
                >
                  {c.title}
                  {c.doi && <ExternalLink size={11} color="var(--ink-3)" />}
                </a>
                {/* 未核实 chip（D3） */}
                {!c.verified && (
                  <span style={{
                    fontSize: 10, padding: '2px 8px', borderRadius: 'var(--r-pill)',
                    background: 'var(--line)', color: 'var(--ink-2)', fontFamily: 'var(--font-mono)',
                  }}>
                    未核实
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 3 }}>
                {c.venue}{c.doi ? ` · DOI: ${c.doi}` : ''}
              </div>
              {/* hover 展开 abstract 预览（glass-soft 浮层气质） */}
              {hovered === i && (
                <div className="glass-soft" style={{
                  marginTop: 8, padding: '8px 10px', borderRadius: 'var(--r-squircle)',
                  fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.55, boxShadow: 'var(--shadow-sm)',
                }}>
                  {c.abstract}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function CitationCard(props) {
  const count = Array.isArray(props.citations) ? props.citations.length : 0
  return (
    <RuntimeBoundary label="引用来源卡" resetKey={count}>
      <CitationCardContent {...props} />
    </RuntimeBoundary>
  )
}
