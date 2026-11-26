import React from 'react'
import { motion } from 'framer-motion'
import { ReceiptText, Share2, Stethoscope } from 'lucide-react'
// bits（标准签名）
import MagicBento from '../../components/bits/comp/MagicBento.jsx'
import LoopStrip from '../../components/LoopStrip.jsx'
import SignalPanel from '../../components/SignalPanel.jsx'
import Counter from '../../components/bits/comp/Counter.jsx'
import SpotlightCard from '../../components/bits/comp/SpotlightCard.jsx'
import ScrollExpand from '../../components/bits/anim/ScrollExpand.jsx'
import StatusMark from '../../components/bits/micro/StatusMark.jsx'
import SplitText from '../../components/bits/text/SplitText.jsx'
import TechText from '../../components/bits/text/TechText.jsx'
import { useApp } from '../../lib/app-context.jsx'

// ============================================================
// 首页（§2.3 不对称 Bento 三法则）
// 布局：三大能力卡（8+4 / 8+4，大小比 2:1）→ Counter 数据带
// → 产品原则（ScrollExpand 展开式长内容）+ 个人摘要（SpotlightCard）
// ============================================================

// 产品原则（D8 落地清单的 UI 表达）
const PRINCIPLES = [
  { title: '不制造焦虑', body: '没有连续打卡，复习队列只说「建议」，从不说「逾期」。空状态就是「今天没有待复习的内容」。' },
  { title: '不贴标签', body: '诊断结果永远是「当前假设」，可修正；自评优先于 AI 评估；你的画像随时可以逐条修正。' },
  { title: '隐私默认私有', body: '记忆与经验卡逐条授权，共享前实时预览脱敏效果——所见即所发。' },
  { title: 'AI 与真人分明', body: '学习回执把「AI 做了什么」与「你自己完成了什么」硬性分列；社区经验卡标明来源与真实验证次数。' },
]

export default function HomeView({ onNavigate }) {
  const { notes = [], cards, experiences = [], conversations = [], plan } = useApp()
  const cardItems = cards?.items || []
  const dueCount = cards?.stats?.due || 0
  const reviewCount = cards?.reviews?.length || 0
  const publishedCount = experiences.filter((item) => item.status === 'published').length
  const openTodos = (plan?.todos || []).filter((item) => !item.done)
  const latestConversation = conversations[0]
  const summaryTitle = latestConversation?.title
    ? `继续「${latestConversation.title}」`
    : notes[0]?.title
      ? `从「${notes[0].title}」继续`
      : '从第一个真实问题开始'
  const summaryBody = [
    `${notes.length} 篇笔记`,
    `${cardItems.length} 张闪卡`,
    `${experiences.length} 张经验卡`,
    dueCount ? `今天建议复习 ${dueCount} 张` : '今天没有待复习',
    reviewCount ? `累计复习 ${reviewCount} 次` : '',
    openTodos.length ? `${openTodos.length} 件待办` : '',
  ].filter(Boolean).join(' · ')
  // MagicBento cells 形状：{id, icon, title, desc, status, w, h, onClick}
  const cells = [
    {
      id: 'diag', icon: <Stethoscope size={20} />, title: '卡点诊断', status: 'Real', w: 8, h: 2,
      desc: '假设 → 探针 → 更新循环。证据显示你卡在哪一层，下一步只修一件事；探针通过才更新图谱。',
      onClick: () => onNavigate?.('chat'),
    },
    {
      id: 'inherit', icon: <Share2 size={20} />, title: '经验遗传', status: 'Real', w: 4, h: 1,
      desc: '把有效解法结构化为经验卡，逐条授权共享；被真实复用并反馈有效才升级。',
      onClick: () => onNavigate?.('commons'),
    },
    {
      id: 'receipt', icon: <ReceiptText size={20} />, title: '学习回执', status: 'Real', w: 4, h: 1,
      desc: '我问了什么 / AI 做了什么 / 我自己完成了什么，透明、可改、可导出。',
      onClick: () => onNavigate?.('receipt'),
    },
  ]

  return (
    <div style={{ height: '100%', overflowY: 'auto', paddingRight: 4 }}>
      <div style={{ maxWidth: 1440, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24, paddingBottom: 24 }}>
        {/* 页头：overline（tech-text 全站仅此一处）+ 衬线大标题 */}
        <header>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: '0.14em', color: 'var(--accent)', marginBottom: 8 }}>
            <TechText text="COISLE · KNOWLEDGE MAP · 实时同步" />
          </div>
          <h1 className="serif-display" style={{ fontSize: 40, lineHeight: 1.15, color: 'var(--ink-0)' }}>
            <SplitText text="继续，从上一次的卡点开始。" delay={0.15} />
          </h1>
        </header>

        <LoopStrip current="" onNavigate={onNavigate} />

        <SignalPanel onNavigate={onNavigate} />

        {/* 三大能力卡：不对称 Bento（8:4 = 2:1，禁止轴对称） */}
        <MagicBento cells={cells} />

        {/* 数据带：全站口径 Counter（tabular-nums 滚动） */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
          className="glass"
          style={{
            borderRadius: 'var(--r-organic-b)', padding: '18px 28px',
            display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 20,
          }}
        >
          {[
            { label: '我的笔记', value: notes.length, suffix: ' 篇' },
            { label: '闪卡', value: cardItems.length, suffix: ' 张' },
            { label: '经验卡', value: experiences.length, suffix: ' 张' },
            { label: '已发布经验', value: publishedCount, suffix: ' 张' },
          ].map((s) => (
            <div key={s.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="serif-display" style={{ fontSize: 30, color: 'var(--ink-0)', fontVariantNumeric: 'tabular-nums' }}>
                <Counter value={s.value} duration={1.1} suffix={s.suffix} />
              </span>
              <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>{s.label}</span>
            </div>
          ))}
        </motion.div>

        {/* 下排：产品原则（ScrollExpand 展开式长内容）+ 个人摘要（SpotlightCard） */}
        <div style={{ display: 'flex', gap: 20, alignItems: 'stretch' }}>
          <div style={{ flex: 3, minWidth: 0 }}>
            <ScrollExpand collapsedHeight={72}>
              <div style={{
                borderRadius: 'var(--r-organic-a)', border: '1px solid var(--line)', background: 'var(--bg-1)',
                padding: '16px 22px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span className="serif-display" style={{ fontSize: 19, color: 'var(--ink-0)' }}>产品原则 · 为什么这样设计</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-3)' }}>向下滑动展开</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18, marginTop: 14 }}>
                  {PRINCIPLES.map((p) => (
                    <div key={p.title} style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--accent)', marginBottom: 4 }}>{p.title}</div>
                      <p style={{ fontSize: 13, color: 'var(--ink-1)', lineHeight: 1.7 }}>{p.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            </ScrollExpand>
          </div>

          {/* 个人摘要：聚光卡（鼠标位置照亮卡面） */}
          <div style={{ flex: 2, minWidth: 0 }}>
            <SpotlightCard>
              <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 180 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
                    TODAY · 个人摘要
                  </span>
                  <StatusMark status="Real" />
                </div>
                <div className="serif-display" style={{ fontSize: 18, color: 'var(--ink-0)' }}>
                  {summaryTitle}
                </div>
                <div style={{ fontSize: 13, color: 'var(--ink-1)', lineHeight: 1.7 }}>
                  {summaryBody}。
                  {dueCount ? '先做一组主动回忆，再回到对话。' : '把今天的一个真实问题记下来，比空转更有用。'}
                </div>
                <button
                  onClick={() => onNavigate?.('chat')}
                  style={{
                    alignSelf: 'flex-start', marginTop: 'auto', fontSize: 13,
                    padding: '8px 18px', borderRadius: 'var(--r-pill)',
                    border: '1px solid var(--accent)', background: 'var(--accent-soft)', color: 'var(--accent)', cursor: 'pointer',
                  }}
                >
                  继续上次对话
                </button>
              </div>
            </SpotlightCard>
          </div>
        </div>
      </div>
    </div>
  )
}
