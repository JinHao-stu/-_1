import React, { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { BookOpen, Brain, FileCheck2, FolderClosed, ListChecks } from 'lucide-react'
// —— bits 组件（标准签名） ——
import PromptBar from '../../components/bits/micro/PromptBar.jsx'
import VoicePill from '../../components/bits/micro/VoicePill.jsx'
import ThoughtLine from '../../components/bits/micro/ThoughtLine.jsx'
import RefineFrame from '../../components/bits/micro/RefineFrame.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import CallChip from '../../components/bits/micro/CallChip.jsx'
import StatusMark from '../../components/bits/micro/StatusMark.jsx'
import GlideSelect from '../../components/bits/micro/GlideSelect.jsx'
import CodeSlots from '../../components/bits/micro/CodeSlots.jsx'
import WarmTooltip from '../../components/bits/micro/WarmTooltip.jsx'
import SpringCheck from '../../components/bits/micro/SpringCheck.jsx'
import ElectricBorder from '../../components/bits/anim/ElectricBorder.jsx'
import BorderGlow from '../../components/bits/comp/BorderGlow.jsx'
import Counter from '../../components/bits/comp/Counter.jsx'
// —— 生成式内嵌卡（本层实现） ——
import KnowledgeSnapshotCard from './cards/KnowledgeSnapshotCard.jsx'
import QuizCard from './cards/QuizCard.jsx'
import CitationCard from './cards/CitationCard.jsx'
import ChartCard from './cards/ChartCard.jsx'
import HoldButton from './cards/HoldButton.jsx'
// —— 演示数据 / 工具 ——
import {
  demoFlow, modeOptions, expertList, errorChart, studyChart,
  demoCitations, demoCitationsVerified,
} from '../../data/demo-chat.js'
import { experienceCards } from '../../data/demo-cards.js'
import { useToast } from '../shared.js'

// ============================================================
// 对话 harness（核心视图）：
// thread 760px 居中 + 底部 prompt-bar（四模式 glide-select + 语音）
// + 右侧上下文面板（当前任务 / 证据链 code-slots / 记忆引用）
// 演示链路：卡点诊断 → 探针（等用户作答）→ 反向教学（等用户勾选）
// → 授权共享（等长按）→ 经验卡发布 → 回执片段 → 引用来源
// blocking 步骤绝不自动跳过（D4 不假进度）
// ============================================================

// thinking-orbs：3 颗玻璃小点环绕运行（§5.3 思考态）
function ThinkingOrbs() {
  return (
    <div style={{ position: 'relative', width: 44, height: 44, flex: 'none' }}>
      <div className="coisle-orbit" style={{ position: 'absolute', inset: 0 }}>
        {[0, 120, 240].map((deg) => (
          <span
            key={deg}
            style={{
              position: 'absolute', left: '50%', top: '50%',
              width: 9, height: 9, margin: '-4.5px 0 0 -4.5px', borderRadius: '50%',
              background: 'var(--accent-soft)',
              border: '1px solid var(--accent-2)',
              transform: `rotate(${deg}deg) translateX(15px)`,
            }}
          />
        ))}
      </div>
      <span style={{
        position: 'absolute', left: '50%', top: '50%', width: 5, height: 5,
        margin: '-2.5px 0 0 -2.5px', borderRadius: '50%', background: 'var(--accent)',
      }} />
    </div>
  )
}

export default function ChatView({ onNavigate, modelLabel = 'COISLE 内核' }) {
  // —— 演示流状态机 ——
  const [thread, setThread] = useState([]) // 已呈现的消息
  const [cursor, setCursor] = useState(0) // 下一条待呈现的流下标
  const [waiting, setWaiting] = useState(null) // 正在等待用户动作的 blocking 项 id
  const [generating, setGenerating] = useState(false) // 图表精修中（RefineFrame）
  const [taught, setTaught] = useState(false) // 反向教学勾选
  const [granted, setGranted] = useState(false) // 授权完成
  const [mode, setMode] = useState('guide') // 四模式（作业默认 Guide）
  const [experts, setExperts] = useState(() => expertList.map((e) => ({ ...e, status: 'idle' })))
  // 证据链里程碑（右面板 code-slots 槽位点亮）
  const [milestones, setMilestones] = useState({ intent: false, probe: false, teach: false, grant: false, cite: false, receipt: false })
  const [toast, showToast] = useToast()

  const pushedRef = useRef(new Set()) // 严格模式防重复推送
  const timersRef = useRef([])
  const scrollRef = useRef(null)

  // Launcher 输入内容作为第一条用户消息（Shell 无 props 的协议约定）
  const FLOW = useMemo(() => {
    const flow = [...demoFlow]
    try {
      const q = sessionStorage.getItem('coisle.entry')
      if (q && q.trim()) flow[0] = { ...flow[0], text: q.trim() }
    } catch { /* 隐私模式等场景静默降级 */ }
    return flow
  }, [])

  // 推送一条消息（防重）并联动里程碑
  const pushItem = (item) => {
    if (pushedRef.current.has(item.id)) return
    pushedRef.current.add(item.id)
    setThread((t) => [...t, item])
    if (item.type === 'thought') setMilestones((m) => ({ ...m, intent: true }))
    if (item.type === 'citations') setMilestones((m) => ({ ...m, cite: true }))
    if (item.type === 'receipt') setMilestones((m) => ({ ...m, receipt: true }))
  }

  // 流编排：非阻塞项按 pause 依次呈现；blocking 项呈现后等待用户；
  // chart 项先生成精修动画（RefineFrame），1.5s 后落卡
  // 注意：计时器一律走 effect cleanup（StrictMode 双挂载下防双触发导致游标跳步）
  useEffect(() => {
    const item = FLOW[cursor]
    if (!item) return undefined
    if (item.blocking) {
      if (waiting !== item.id) { setWaiting(item.id); pushItem(item) }
      return undefined
    }
    if (item.type === 'chart') {
      if (generating) return undefined // 精修计时已在跑
      setGenerating(true)
      const t = setTimeout(() => {
        setGenerating(false)
        pushItem(item)
        setCursor((c) => c + 1)
      }, 1500)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      pushItem(item)
      setCursor((c) => c + 1)
    }, item.pause ?? 1000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, waiting])

  // 卸载清理全部计时器
  useEffect(() => () => { timersRef.current.forEach(clearTimeout); timersRef.current = [] }, [])

  // 自动滚动到底部
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [thread.length, generating])

  // 解锁 blocking：游标越过当前项
  const resolveBlocking = (id) => {
    setWaiting((w) => (w === id ? null : w))
    setCursor((c) => c + 1)
  }

  // —— 用户动作回调 ——
  const handleQuizPassed = () => {
    setMilestones((m) => ({ ...m, probe: true }))
    timersRef.current.push(setTimeout(() => resolveBlocking('m-quiz'), 200))
  }
  const handleTeachMe = () => {
    setMode('teach')
    showToast('已切换到「讲给我」模式 · 选择将记入学习回执', 'success')
  }
  const handleTeach = (checked) => {
    setTaught(checked)
    if (checked) {
      setMilestones((m) => ({ ...m, teach: true }))
      timersRef.current.push(setTimeout(() => resolveBlocking('m-teachback'), 500))
    }
  }
  const handleGrantDone = () => {
    setGranted(true)
    setMilestones((m) => ({ ...m, grant: true }))
    showToast('授权成功 · 正在发布经验卡（可随时撤回）', 'success')
    timersRef.current.push(setTimeout(() => resolveBlocking('m-grant'), 300))
  }
  // 自由输入（文字 / 语音转写）：演示内核诚实应答（Minimal 标注）
  const handleSubmit = (text) => {
    const q = (text || '').trim()
    if (!q) return
    pushItem({ id: `live-user-${Date.now()}`, type: 'user', text: q })
    timersRef.current.push(setTimeout(() => {
      pushItem({
        id: `live-ai-${Date.now()}`, type: 'ai', demo: true,
        text: '已收到。当前是演示内核（Minimal）：上方是「卡点诊断 → 反向教学 → 授权共享 → 回执」的完整链路回放；接入真实内核后，这里会执行「意图路由 → 策略检查 → 证据核验 → 记忆更新」的完整 harness 管道。',
      })
    }, 900))
  }
  // 召唤专家子 Agent（单主 Agent：按需、可见、可停）
  const summon = (id) => {
    const ex = experts.find((e) => e.id === id)
    if (!ex || ex.status !== 'idle') return
    setExperts((es) => es.map((e) => (e.id === id ? { ...e, status: 'running' } : e)))
    timersRef.current.push(setTimeout(() => {
      setExperts((es) => es.map((e) => (e.id === id ? { ...e, status: 'done' } : e)))
      if (id === 'search') {
        showToast('文献检索员完成 · 定位 3 篇来源（2 篇已核验）', 'success')
        pushItem({ id: `live-ai-search-${Date.now()}`, type: 'ai', text: '文献检索员已返回：与当前卡点直接相关的来源挂在下面。讲义类来源标记为「未核实」，不作为结论依据（D3）。' })
        pushItem({ id: `live-cite-${Date.now()}`, type: 'citations', citations: demoCitationsVerified })
      } else if (id === 'analysis') {
        showToast('数据核对员完成 · 图表已生成', 'success')
        pushItem({ id: `live-ai-analysis-${Date.now()}`, type: 'ai', text: '数据核对员把近六周的复习时长与模拟得分画成对照，定量核对（L4）完成——' })
        setGenerating(true)
        timersRef.current.push(setTimeout(() => {
          setGenerating(false)
          pushItem({ id: `live-chart-${Date.now()}`, type: 'chart', chart: studyChart })
        }, 1500))
      } else if (id === 'review') {
        showToast('审查员完成 · 无过度声明', 'success')
        pushItem({ id: `live-ai-review-${Date.now()}`, type: 'ai', text: '审查员已复核本会话：结论表述与引用一致，无过度声明；「p 值节点点亮」的判定已写入学习回执。' })
      }
    }, 2000))
  }

  const ec1 = experienceCards[0]
  const modeLabel = modeOptions.find((m) => m.value === mode)?.label

  // —— 消息渲染器 ——
  const renderMsg = (item, idx) => {
    const isLatest = idx === thread.length - 1
    const enter = {
      initial: { opacity: 0, y: 12 },
      animate: { opacity: 1, y: 0 },
      transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] },
    }

    switch (item.type) {
      // 用户消息：右对齐气泡（内容层一律 --r-soft）
      case 'user':
        return (
          <motion.div key={item.id} {...enter} style={{ alignSelf: 'flex-end', maxWidth: '78%' }}>
            <div style={{
              padding: '12px 16px', borderRadius: 'var(--r-soft)',
              background: 'var(--accent-soft)', border: '1px solid var(--line-strong)',
              fontSize: 15, lineHeight: 1.65, color: 'var(--ink-0)',
            }}>
              {item.text}
            </div>
          </motion.div>
        )

      // AI 文本：模型名 pill + 正文（AI 身份明确，D8）
      case 'ai':
        return (
          <motion.div key={item.id} {...enter} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent-2)' }} />
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-2)' }}>{modelLabel}</span>
              {item.demo && <StatusMark status="Minimal" />}
            </span>
            <p style={{ fontSize: 15, lineHeight: 1.75, color: 'var(--ink-0)' }}>{item.text}</p>
          </motion.div>
        )

      // AI 思考：最新条目 → orbs + thought-line；完成后折叠可回看（回执透明性）
      case 'thought':
        return (
          <motion.div key={item.id} {...enter}>
            {isLatest ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <ThinkingOrbs />
                <ThoughtLine phases={item.phases} />
              </div>
            ) : (
              <details style={{ borderRadius: 'var(--r-soft)', border: '1px solid var(--line)', padding: '8px 12px', background: 'var(--bg-glass)' }}>
                <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--ink-2)', userSelect: 'none' }}>
                  思考过程 · {item.phases.length} 步 ▾
                </summary>
                <div style={{ paddingTop: 10 }}>
                  <ThoughtLine phases={item.phases} />
                </div>
              </details>
            )}
          </motion.div>
        )

      // 探针小测：等待用户作答（blocking）
      case 'quiz':
        return (
          <motion.div key={item.id} {...enter}>
            <QuizCard quiz={item.quiz} onPassed={handleQuizPassed} onTeachMe={handleTeachMe} />
          </motion.div>
        )

      // 知识图谱快照卡
      case 'snapshot':
        return (
          <motion.div key={item.id} {...enter} style={{ alignSelf: 'flex-start' }}>
            <KnowledgeSnapshotCard
              nodeIds={item.snapshot.nodeIds}
              focusId={item.snapshot.focusId}
              caption={item.snapshot.caption}
              onOpenMap={() => onNavigate?.('map')}
            />
          </motion.div>
        )

      // 图表卡（curves / bars）
      case 'chart':
        return (
          <motion.div key={item.id} {...enter} style={{ alignSelf: 'flex-start', width: '100%' }}>
            <ChartCard chart={item.chart || errorChart} onExport={() => showToast('图表数据已导出 CSV（演示环境）', 'success')} />
          </motion.div>
        )

      // 反向教学邀请：等待用户勾选（blocking）
      case 'teachback':
        return (
          <motion.div key={item.id} {...enter} style={{
            borderRadius: 'var(--r-soft)', border: '1px solid var(--line-strong)',
            background: 'var(--bg-glass)', padding: '14px 16px',
            display: 'flex', flexDirection: 'column', gap: 12,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
                TEACH-BACK · 反向教学
              </span>
              <StatusMark status="Real" />
            </div>
            <p style={{ fontSize: 14, lineHeight: 1.7, color: 'var(--ink-0)' }}>
              用自己的话讲一遍：为什么「p=0.03」不能说成「原假设有 3% 的概率为真」？
            </p>
            <SpringCheck checked={taught} onChange={handleTeach} label="我讲完了，请验证" />
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-3)' }}>
              演示：勾选即视为完成。真实内核由 AI 学员追问验证，教不清不点亮掌握。
            </span>
          </motion.div>
        )

      // 授权共享：k-匿名脱敏预览 + 长按确认（blocking）
      case 'grant':
        return (
          <motion.div key={item.id} {...enter} style={{
            borderRadius: 'var(--r-soft)', border: '1px solid var(--line-strong)',
            background: 'var(--bg-1)', padding: '14px 16px',
            display: 'flex', flexDirection: 'column', gap: 12,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
                SHARE GRANT · 授权共享
              </span>
              <span style={{ fontSize: 10, padding: '2px 10px', borderRadius: 'var(--r-pill)', background: 'var(--sem-info-soft)', color: 'var(--sem-info)', fontFamily: 'var(--font-mono)' }}>
                {item.grant.chip}
              </span>
            </div>
            <p style={{ fontSize: 14, lineHeight: 1.7, color: 'var(--ink-0)' }}>{item.grant.text}</p>
            <div style={{ borderRadius: 'var(--r-squircle)', border: '1px dashed var(--line-strong)', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {item.grant.fields.map((f) => (
                <div key={f.label} style={{ display: 'flex', gap: 10, fontSize: 13 }}>
                  <span style={{ flex: 'none', width: 64, color: 'var(--ink-2)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{f.label}</span>
                  <span style={{ color: 'var(--ink-1)' }}>{f.value}</span>
                </div>
              ))}
            </div>
            {granted
              ? <SpringCheck checked onChange={() => {}} label="已授权 · 可随时在设置 → 经验卡撤回" />
              : <HoldButton label="长按确认授权" onDone={handleGrantDone} />}
          </motion.div>
        )

      // 经验卡发布成功：BorderGlow 呼吸 + Counter 验证次数
      case 'published':
        return (
          <motion.div key={item.id} {...enter} style={{ alignSelf: 'flex-start', width: '100%' }}>
            <BorderGlow color="var(--accent-2)">
              <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--sem-mastered)' }}>
                    CARD PUBLISHED · 经验卡已发布
                  </span>
                  <StatusMark status="Real" />
                </div>
                <div className="serif-display" style={{ fontSize: 19, color: 'var(--ink-0)' }}>{ec1.title}</div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                    <span style={{ fontSize: 22, color: 'var(--sem-mastered)', fontVariantNumeric: 'tabular-nums' }}>
                      <Counter value={1} duration={0.9} />
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>次验证 · 随真实复用增长</span>
                  </div>
                  <button
                    onClick={() => onNavigate?.('commons')}
                    style={{
                      fontSize: 12, padding: '6px 14px', borderRadius: 'var(--r-pill)',
                      border: '1px solid var(--line-strong)', background: 'var(--bg-1)', color: 'var(--ink-1)', cursor: 'pointer',
                    }}
                  >
                    在 Commons 中查看
                  </button>
                </div>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-3)' }}>
                  贡献护照 +1 · 「帮助人数」只随真实复用反馈更新（D4）
                </span>
              </div>
            </BorderGlow>
          </motion.div>
        )

      // 回执片段：三分栏（我问了什么 / AI 做了什么 / 我自己完成了什么）
      case 'receipt':
        return (
          <motion.div key={item.id} {...enter} style={{
            alignSelf: 'flex-start', width: '100%',
            borderRadius: 'var(--r-soft)', border: '1px solid var(--line-strong)', background: 'var(--bg-1)',
            padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
                RECEIPT FRAGMENT · 本会话回执
              </span>
              <StatusMark status="Minimal" />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              {[
                { t: '我问了什么', v: '原假设怎么设？p=0.03 说明什么？' },
                { t: 'AI 做了什么', v: '困难假设 ×1 · 探针 ×1 · 图谱更新 ×2 · 图表 ×1 · 引用核验 ×2/3' },
                { t: '我自己完成了什么', v: '探针作答 · 反向教学讲述 · 授权确认' },
              ].map((c) => (
                <div key={c.t}>
                  <div style={{ fontSize: 11, color: 'var(--ink-2)', marginBottom: 4, fontWeight: 600 }}>{c.t}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.6 }}>{c.v}</div>
                </div>
              ))}
            </div>
            <CodeSlots slots={[
              { label: '意图识别', done: true },
              { label: '探针验证', done: true },
              { label: '反向教学', done: true },
              { label: '授权确认', done: true },
              { label: '引用核验 2/3', done: false },
            ]} />
            <button
              onClick={() => onNavigate?.('receipt')}
              style={{
                alignSelf: 'flex-start', fontSize: 12, padding: '6px 14px', borderRadius: 'var(--r-pill)',
                border: '1px solid var(--accent)', background: 'var(--accent-soft)', color: 'var(--accent)', cursor: 'pointer',
              }}
            >
              在学习回执中打开
            </button>
          </motion.div>
        )

      // 引用来源（消息尾）
      case 'citations':
        return (
          <motion.div key={item.id} {...enter} style={{ alignSelf: 'stretch', width: '100%' }}>
            <CitationCard citations={item.citations || demoCitations} defaultOpen />
          </motion.div>
        )
      default:
        return null
    }
  }

  return (
    <div style={{ height: '100%', display: 'flex', gap: 20, overflow: 'hidden' }}>
      {/* —— 中央 thread —— */}
      <section style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 }}>
          <div style={{ width: '100%', maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18, paddingTop: 4 }}>
            {/* 演示导引（D4：明示这是链路回放） */}
            <div style={{
              alignSelf: 'center', textAlign: 'center',
              fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', color: 'var(--ink-3)',
              padding: '4px 14px', borderRadius: 'var(--r-pill)', border: '1px dashed var(--line-strong)',
            }}>
              DEMO · 卡点诊断 → 反向教学 → 授权共享 → 回执 · 探针与授权步骤等待你操作
            </div>
            {thread.map(renderMsg)}
          </div>
        </div>

        {/* —— 底部 dock —— */}
        <div style={{ width: '100%', maxWidth: 840, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 8 }}>
          {/* 图表生成精修动画占位（AI 生成图表时出现） */}
          {generating && <RefineFrame label="图表精修中：线框骨架 → 数据落点 → 光扫定稿" duration={1500} />}

          {/* 专家子 Agent 召唤（运行态由 ElectricBorder 包裹） */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-3)', letterSpacing: '0.08em' }}>
              @ 召唤专家
            </span>
            {experts.map((ex) => (
              ex.status === 'running' ? (
                <ElectricBorder key={ex.id}>
                  <CallChip label={ex.label} status={ex.status} />
                </ElectricBorder>
              ) : (
                <span key={ex.id} title={ex.desc} onClick={() => summon(ex.id)} style={{ cursor: 'pointer' }}>
                  <CallChip label={ex.label} status={ex.status} />
                </span>
              )
            ))}
          </div>

          {/* 四模式选择（显式开关记入回执） */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <WarmTooltip content="四模式：讲给我 / 带我做 / 帮我做 / 一起创。「带我做」与「帮我做」的选择会记入学习回执。作业场景默认「带我做」。">
              <div style={{ cursor: 'help' }}>
                <GlideSelect options={modeOptions} value={mode} onChange={(v) => {
                  setMode(v)
                  const label = modeOptions.find((m) => m.value === v)?.label
                  showToast(`模式已切换 · ${label}${v === 'guide' || v === 'execute' ? '（该选择将写入学习回执）' : ''}`, 'success')
                }} />
              </div>
            </WarmTooltip>
            <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>当前：{modeLabel} · 带我做 / 帮我做 显式开关</span>
          </div>

          {/* 输入条 + 语音（入口即工作台入口） */}
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <PromptBar
                onSubmit={handleSubmit}
                placeholder={waiting === 'm-quiz' ? '先完成上方探针，或直接输入追问…' : '问点什么，或描述你卡住的地方…'}
              />
            </div>
            <VoicePill onTranscript={handleSubmit} />
          </div>
        </div>
      </section>

      {/* —— 右侧上下文面板（对话视图常驻） —— */}
      <aside className="glass" style={{
        flex: 'none', width: 320, borderRadius: 'var(--r-organic-c)',
        padding: 18, overflowY: 'auto',
        display: 'flex', flexDirection: 'column', gap: 18,
      }}>
        {/* 当前任务 */}
        <section>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
              <ListChecks size={12} /> 当前任务
            </span>
            <StatusMark status="Real" />
          </div>
          <div style={{ fontSize: 14, color: 'var(--ink-0)', fontWeight: 600 }}>回归假设检验 · 卡点诊断链</div>
          <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 4 }}>模式：{modeLabel} · 内核：{modelLabel}</div>
        </section>

        {/* 证据链：随链路推进逐槽点亮 */}
        <section>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
              <FileCheck2 size={12} /> 证据链
            </span>
            <WarmTooltip content="槽位对应 harness 真实事件：意图路由 → 探针验证 → 反向教学 → 授权 → 引用核验 → 回执生成。">
              <span style={{ fontSize: 11, color: 'var(--ink-3)', cursor: 'help' }}>什么是证据链?</span>
            </WarmTooltip>
          </div>
          <CodeSlots slots={[
            { label: '意图识别', done: milestones.intent },
            { label: '探针验证', done: milestones.probe },
            { label: '反向教学', done: milestones.teach },
            { label: '授权确认', done: milestones.grant },
            { label: '引用核验', done: milestones.cite },
            { label: '回执生成', done: milestones.receipt },
          ]} />
        </section>

        {/* 记忆引用（写入门：证据 + 置信度 + 确认 + 过期时间） */}
        <section>
          <div style={{ marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
              <Brain size={12} /> 记忆引用
            </span>
          </div>
          {[
            { k: 'Fact', t: '中心极限定理 · 你偏好「先图后式」的讲解顺序', s: '会话 11-19 · 过期 30 天' },
            { k: 'Lesson', t: 'p 值口径：数据的可能性 ≠ 假设的真伪', s: '本次诊断生成 · 已确认' },
            { k: 'Pattern', t: '统计类概念先画分布图再讲公式（命中 4 次）', s: '夜间整理 11-20 归纳' },
          ].map((m) => (
            <WarmTooltip key={m.t} content="写入门：记忆写入需「证据 + 置信度 + 用户确认 + 过期时间」四要素；夜间整理负责合并去重与衰减。">
              <div style={{
                padding: '8px 10px', marginBottom: 6, borderRadius: 'var(--r-squircle)',
                border: '1px solid var(--line)', background: 'var(--bg-1)', cursor: 'help',
              }}>
                <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--accent)' }}>{m.k}</span>
                <div style={{ fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.5 }}>{m.t}</div>
                <div style={{ fontSize: 10, color: 'var(--ink-3)', marginTop: 2 }}>{m.s}</div>
              </div>
            </WarmTooltip>
          ))}
        </section>

        {/* 召唤记录 */}
        <section>
          <div style={{ marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
              <BookOpen size={12} /> 子 Agent 记录
            </span>
          </div>
          {experts.map((ex) => (
            <div key={ex.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', fontSize: 12, color: 'var(--ink-1)' }}>
              <span>{ex.label}</span>
              <StatusMark status={ex.status === 'done' ? 'Real' : ex.status === 'running' ? 'Minimal' : 'Planned'} />
            </div>
          ))}
        </section>

        {/* 归档说明（克制收尾） */}
        <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--ink-3)' }}>
          <FolderClosed size={12} />
          会话结束后，本面板内容自动汇入学习回执
        </div>
      </aside>

      {/* 轻提示 */}
      <SwipeToast toast={toast} />
    </div>
  )
}
