import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BookOpen, Brain, Check, Clock3, Compass, FileText, Flame, GraduationCap, Layers, MessageSquare,
  Sparkles, Star, Target, Trophy, Zap,
} from 'lucide-react'
import HoloCard from './bits/comp/HoloCard.jsx'
import { Btn } from './ui/ui.jsx'
import { useApp } from '../lib/app-context.jsx'

// ============================================================
// Achievement system · 只从真实数据派生，不伪造任何数字
// 存储：localStorage['coisle.achievements.v1']
// 结构：{ version: 1, unlocked: { [id]: { unlockedAt, collected, collectedAt } } }
// 首次满足条件时自动发卡；收藏动作写回同一条记录。
// ============================================================

export const ACHIEVEMENTS_KEY = 'coisle.achievements.v1'
const STORE_VERSION = 1

export const ACHIEVEMENTS = [
  {
    id: 'first-note',
    metric: 'notes', target: 1,
    title: '第一篇笔记',
    desc: '在 COISLE 写下第一行 Markdown。',
    rare: false,
    Icon: FileText,
    check: (s) => s.notes >= 1,
    proof: (s) => `笔记 ${s.notes} 篇`,
  },
  {
    id: 'first-card',
    metric: 'cards', target: 1,
    title: '第一张闪卡',
    desc: '把一个知识点拆成可主动回忆的问答。',
    rare: false,
    Icon: Layers,
    check: (s) => s.cards >= 1,
    proof: (s) => `闪卡 ${s.cards} 张`,
  },
  {
    id: 'first-review',
    metric: 'reviews', target: 1,
    title: '第一次主动回忆',
    desc: '完成一次闪卡评分，而不是重读。',
    rare: false,
    Icon: Brain,
    check: (s) => s.reviews >= 1,
    proof: (s) => `主动回忆 ${s.reviews} 次`,
  },
  {
    id: 'first-run',
    metric: 'runs', target: 1,
    title: '第一次真实对话',
    desc: '接入模型并留下一条真实运行记录。',
    rare: false,
    Icon: MessageSquare,
    check: (s) => s.runs >= 1,
    proof: (s) => `真实对话 ${s.runs} 次`,
  },
  {
    id: 'api-ready',
    metric: 'apiReady', target: 1,
    title: '连接模型',
    desc: '至少配置一个可用的模型 API。',
    rare: false,
    Icon: Zap,
    check: (s) => s.apiReady,
    proof: (s) => `可用模型档案 ${s.profiles} 个`,
  },
  {
    id: 'reviews-10',
    metric: 'reviews', target: 10,
    title: '复习十次',
    desc: '十次主动回忆，不是十次重读。',
    rare: true,
    Icon: Flame,
    check: (s) => s.reviews >= 10,
    proof: (s) => `主动回忆 ${s.reviews} 次`,
  },
  {
    id: 'notes-10',
    metric: 'notes', target: 10,
    title: '十篇笔记',
    desc: '知识库开始形成自己的网络。',
    rare: true,
    Icon: BookOpen,
    check: (s) => s.notes >= 10,
    proof: (s) => `笔记 ${s.notes} 篇`,
  },
  {
    id: 'memory-5',
    metric: 'memory', target: 5,
    title: '记忆五条',
    desc: '把五条有效经验写进长期记忆。',
    rare: false,
    Icon: Sparkles,
    check: (s) => s.memory >= 5,
    proof: (s) => `长期记忆 ${s.memory} 条`,
  },
  {
    id: 'first-experience',
    metric: 'experiences', target: 1,
    title: '第一张经验卡',
    desc: '沉淀一条可被复用的经验，而不是只留在对话里。',
    rare: false,
    Icon: Compass,
    check: (s) => s.experiences >= 1,
    proof: (s) => `经验卡 ${s.experiences} 张`,
  },
]

// ============================================================
// 可无限延伸的里程碑：不是固定 9 张卡，而是按真实计数不断长出新的一阶。
// 每一阶都用同一个确定规则生成，达到阈值即自动解锁；下一阶永远存在。
// ============================================================
const SERIES = [
  {
    id: 'reviews', label: '主动回忆', icon: Brain, metric: 'reviews', unit: '次',
    thresholds: [25, 50, 100, 250, 500, 1000, 2000, 3650],
    title: (n) => `回忆 ${n.toLocaleString('zh-CN')} 次`,
    desc: (n) => `累计完成 ${n.toLocaleString('zh-CN')} 次主动回忆。不是重读，是从记忆里把答案拉出来。`,
  },
  {
    id: 'notes', label: '知识花园', icon: BookOpen, metric: 'notes', unit: '篇',
    thresholds: [25, 50, 100, 200, 365, 500, 1000],
    title: (n) => `${n} 篇笔记`,
    desc: (n) => `知识库长到 ${n} 篇。下一步不是继续堆，而是把重复的概念合并成一条主线。`,
  },
  {
    id: 'cards', label: '闪卡', icon: Layers, metric: 'cards', unit: '张',
    thresholds: [10, 25, 50, 100, 250, 500, 1000],
    title: (n) => `${n} 张闪卡`,
    desc: (n) => `把 ${n} 个知识点拆成了可主动回忆的问答。`,
  },
  {
    id: 'runs', label: '真实对话', icon: MessageSquare, metric: 'runs', unit: '次',
    thresholds: [5, 25, 50, 100, 250, 500, 1000],
    title: (n) => `${n} 次真实对话`,
    desc: (n) => `完成 ${n} 次真实模型运行；每一次都留下了可回看的回执。`,
  },
  {
    id: 'memory', label: '长期记忆', icon: Sparkles, metric: 'memory', unit: '条',
    thresholds: [10, 25, 50, 100, 200],
    title: (n) => `${n} 条长期记忆`,
    desc: (n) => `有 ${n} 条被确认过的经验进入长期记忆，之后的回答会更贴近你。`,
  },
  {
    id: 'mastery', label: '掌握度', icon: Target, metric: 'masteryAttempts', unit: '次作答',
    thresholds: [10, 25, 50, 100, 250, 500, 1000],
    title: (n) => `${n} 次掌握度作答`,
    desc: (n) => `累计 ${n} 次带判定的作答；掌握度只由真实作答更新，不由打开页面增加。`,
  },
  {
    id: 'focus', label: '专注', icon: Clock3, metric: 'focusMinutes', unit: '分钟',
    thresholds: [25, 60, 180, 600, 1500, 3000, 6000, 12000],
    title: (n) => `专注 ${n >= 60 ? `${Math.round(n / 60)} 小时` : `${n} 分钟`}`,
    desc: (n) => `累计完成 ${n} 分钟专注计时。中途停下不算完成，也不扣分。`,
  },
  {
    id: 'teach', label: '被教', icon: GraduationCap, metric: 'teachRuns', unit: '节',
    thresholds: [1, 5, 10, 25, 50, 100],
    title: (n) => `${n} 节老师模式`,
    desc: (n) => `让老师从零讲起 ${n} 次。真正学会的证据，是之后能自己做出来。`,
  },
]

function extendThresholds(list, value) {
  const out = [...list]
  const ceiling = Math.max(Number(value) || 0, out[out.length - 1] || 1) * 2
  let last = out[out.length - 1] || 1
  while (out.length < 12 && last < ceiling) {
    last *= 2
    out.push(last)
  }
  return out.slice(0, 12)
}

export function dynamicMilestones(stats = {}) {
  const rows = []
  for (const series of SERIES) {
    const value = Math.max(0, Number(stats[series.metric]) || 0)
    const thresholds = extendThresholds(series.thresholds, value)
    thresholds.forEach((threshold, index) => {
      const tier = index + 1
      const rare = tier >= 3
      rows.push({
        id: `dyn:${series.id}:${threshold}`,
        series: series.id,
        seriesLabel: series.label,
        tier,
        rare,
        legendary: tier >= 6,
        metric: series.metric,
        target: threshold,
        title: series.title(threshold),
        desc: series.desc(threshold),
        Icon: series.icon,
        check: () => value >= threshold,
        proof: () => `${series.label} ${value.toLocaleString('zh-CN')} / ${threshold.toLocaleString('zh-CN')} ${series.unit}`,
      })
    })
  }
  return rows
}

function readFocusStats() {
  try {
    const list = JSON.parse(localStorage.getItem('coisle.focus.sessions.v1') || '[]')
    if (!Array.isArray(list)) return { sessions: 0, minutes: 0 }
    return {
      sessions: list.length,
      minutes: list.reduce((sum, item) => sum + Math.max(0, Number(item?.minutes) || 0), 0),
    }
  } catch {
    return { sessions: 0, minutes: 0 }
  }
}

function safeCount(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export function achievementProgress(achievement, stats) {
  const raw = achievement?.metric ? stats?.[achievement.metric] : null
  const value = raw === true ? 1 : (raw === false || raw == null ? 0 : safeCount(raw))
  const target = Math.max(1, Number(achievement?.target) || 1)
  return { value: Math.min(value, target), target, pct: Math.min(100, Math.round((value / target) * 100)) }
}

export function achievementStatsFromApp(app) {
  const notes = Math.max(safeCount(app?.vault?.stats?.notes), safeCount(app?.notes?.length))
  const cards = Math.max(safeCount(app?.cards?.stats?.total), safeCount(app?.cards?.items?.length))
  const focus = readFocusStats()
  const concepts = Array.isArray(app?.plan?.mastery?.concepts) ? app.plan.mastery.concepts : []
  const runs = Array.isArray(app?.runs) ? app.runs : []
  return {
    notes,
    cards,
    reviews: safeCount(app?.cards?.reviews?.length),
    runs: safeCount(runs.length),
    memory: safeCount(app?.memory?.length),
    experiences: safeCount(app?.experiences?.length),
    profiles: safeCount(app?.config?.profiles?.length),
    apiReady: Boolean(app?.canChat),
    masteryAttempts: concepts.reduce((sum, item) => sum + safeCount(item?.attempts), 0),
    masteryConcepts: concepts.filter((item) => safeCount(item?.attempts) > 0).length,
    teachRuns: runs.filter((run) => ['teach', 'lesson', 'tutor'].includes(String(run?.mode || ''))).length,
    focusSessions: focus.sessions,
    focusMinutes: focus.minutes,
  }
}

function normalizeStore(raw) {
  const source = raw && typeof raw === 'object' && raw.unlocked && typeof raw.unlocked === 'object'
    ? raw.unlocked
    : {}
  const unlocked = {}
  for (const [id, entry] of Object.entries(source)) {
    if (!entry || typeof entry !== 'object') continue
    unlocked[id] = {
      unlockedAt: typeof entry.unlockedAt === 'string' ? entry.unlockedAt : null,
      collected: Boolean(entry.collected),
      collectedAt: typeof entry.collectedAt === 'string' ? entry.collectedAt : null,
    }
  }
  return { version: STORE_VERSION, unlocked }
}

export function readAchievements() {
  try {
    const raw = localStorage.getItem(ACHIEVEMENTS_KEY)
    if (!raw) return normalizeStore(null)
    return normalizeStore(JSON.parse(raw))
  } catch {
    return normalizeStore(null)
  }
}

export function writeAchievements(store) {
  try {
    localStorage.setItem(ACHIEVEMENTS_KEY, JSON.stringify(normalizeStore(store)))
    return true
  } catch {
    return false
  }
}

function sameUnlocked(a, b) {
  const aKeys = Object.keys(a?.unlocked || {})
  const bKeys = Object.keys(b?.unlocked || {})
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every((k) => {
    const x = a.unlocked[k]
    const y = b.unlocked[k]
    return Boolean(y)
      && x.collected === y.collected
      && x.unlockedAt === y.unlockedAt
      && x.collectedAt === y.collectedAt
  })
}

/**
 * 成就系统 hook：
 * - 从 useApp() 的真实统计派生已达成成就
 * - 新达成的成就自动写入 localStorage（未收藏状态）
 * - 返回成长墙数据与待展示的解锁队列
 */
export function useAchievements() {
  const app = useApp()
  const [focusTick, setFocusTick] = useState(0)
  useEffect(() => {
    const onFocus = () => setFocusTick((value) => value + 1)
    window.addEventListener('coisle:focus-complete', onFocus)
    return () => window.removeEventListener('coisle:focus-complete', onFocus)
  }, [])
  const stats = useMemo(
    () => achievementStatsFromApp(app),
    [
      app?.vault?.stats?.notes,
      app?.notes?.length,
      app?.cards?.stats?.total,
      app?.cards?.items?.length,
      app?.cards?.reviews?.length,
      app?.runs?.length,
      app?.memory?.length,
      app?.experiences?.length,
      app?.config?.profiles?.length,
      app?.canChat,
      app?.plan?.mastery?.concepts,
      app?.runs,
      focusTick,
    ],
  )
  const allAchievements = useMemo(() => [...ACHIEVEMENTS, ...dynamicMilestones(stats)], [stats])
  const [store, setStore] = useState(() => readAchievements())
  const [queue, setQueue] = useState([])
  const primedRef = useRef(false)
  const baselineUntilRef = useRef(0)
  const baselineSetRef = useRef(false)

  useEffect(() => {
    if (app?.status === 'loading') return
    if (!baselineSetRef.current) {
      baselineSetRef.current = true
      baselineUntilRef.current = Date.now() + 3000
    }
    const live = readAchievements()
    const unlocked = { ...live.unlocked }
    const now = new Date().toISOString()
    const fresh = []
    for (const achievement of allAchievements) {
      if (!achievement.check(stats)) continue
      if (unlocked[achievement.id]) continue
      unlocked[achievement.id] = { unlockedAt: now, collected: false, collectedAt: null }
      fresh.push(achievement)
    }
    if (fresh.length) {
      const next = { version: STORE_VERSION, unlocked }
      writeAchievements(next)
      setStore(next)
      // 首次加载时只做静默基线，不在开屏/首页弹一串历史成就
      if (primedRef.current && Date.now() > baselineUntilRef.current) {
        setQueue((current) => {
          const seen = new Set(current.map((item) => item.id))
          return [...current, ...fresh.filter((item) => !seen.has(item.id))]
        })
      }
    } else {
      setStore((prev) => (sameUnlocked(prev, live) ? prev : live))
    }
    primedRef.current = true
  }, [stats, app?.status, allAchievements])

  const collect = useCallback((id) => {
    const current = readAchievements()
    const entry = current.unlocked[id]
    if (!entry) return
    const next = {
      version: STORE_VERSION,
      unlocked: {
        ...current.unlocked,
        [id]: { ...entry, collected: true, collectedAt: new Date().toISOString() },
      },
    }
    writeAchievements(next)
    setStore(next)
    setQueue((currentQueue) => currentQueue.filter((item) => item.id !== id))
  }, [])

  const dismiss = useCallback(() => setQueue([]), [])

  const achievements = useMemo(() => allAchievements.map((achievement) => {
    const entry = store.unlocked[achievement.id] || null
    return {
      ...achievement,
      unlocked: Boolean(entry),
      unlockedAt: entry?.unlockedAt || null,
      collected: Boolean(entry?.collected),
      collectedAt: entry?.collectedAt || null,
    }
  }), [store, allAchievements])

  const unlockedCount = useMemo(
    () => allAchievements.filter((achievement) => store.unlocked[achievement.id]).length,
    [store, allAchievements],
  )

  return {
    stats,
    achievements,
    unlockedCount,
    total: allAchievements.length,
    queue,
    collect,
    dismiss,
  }
}

const wrapStyle = {
  position: 'fixed',
  right: 'clamp(14px, 2.4vw, 30px)',
  bottom: 'clamp(14px, 2.4vw, 30px)',
  zIndex: 620,
  width: 'min(368px, calc(100vw - 32px))',
  pointerEvents: 'auto',
}

const labelStyle = {
  fontFamily: 'var(--font-mono)',
  fontSize: 9.5,
  letterSpacing: '0.17em',
  color: 'var(--accent)',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
}

const medalStyle = (rare) => ({
  width: 48,
  height: 48,
  borderRadius: 17,
  display: 'grid',
  placeItems: 'center',
  flex: 'none',
  color: '#fff',
  background: rare
    ? 'linear-gradient(145deg, var(--sem-unverified), var(--accent))'
    : 'linear-gradient(145deg, var(--accent-2), var(--accent))',
  boxShadow: rare
    ? '0 12px 28px -12px rgba(176, 122, 53, 0.75), inset 0 1px 0 rgba(255,255,255,0.5)'
    : '0 12px 28px -12px rgba(122, 99, 214, 0.7), inset 0 1px 0 rgba(255,255,255,0.5)',
})

/**
 * 应用级挂载点：放到 Shell/App 根节点即可实现全站自动发卡。
 * 用法：<AchievementLayer />
 */
export default function AchievementLayer({ onCollect } = {}) {
  const { queue, stats, collect, dismiss } = useAchievements()
  const current = queue[0] || null
  const AchievementIcon = current?.Icon || Star

  const handleCollect = () => {
    if (!current) return
    collect(current.id)
    onCollect?.(current)
  }

  if (typeof document === 'undefined') return null

  return createPortal(
    <AnimatePresence>
      {current && (
        <motion.div
          key={current.id}
          style={wrapStyle}
          initial={{ opacity: 0, y: 24, scale: 0.96, rotate: -1.2 }}
          animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
          exit={{ opacity: 0, y: 14, scale: 0.965, rotate: 0.8 }}
          transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
          role="status"
          aria-live="polite"
        >
          <HoloCard collectible>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={labelStyle}>
                  <Star size={11} fill="currentColor" />
                  成就解锁 · UNLOCKED
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--ink-3)' }}>
                  {queue.length > 1 ? `${queue.length} 张待收藏` : 'NEW'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
                <span style={medalStyle(current.rare)}>
                  <AchievementIcon size={22} strokeWidth={1.6} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="serif-display" style={{ fontSize: 20, lineHeight: 1.25, color: 'var(--ink-0)' }}>
                    {current.title}
                  </div>
                  {current.rare && (
                    <span style={{ ...labelStyle, color: 'var(--sem-unverified)', marginTop: 3 }}>
                      <Trophy size={10} /> 稀有里程碑
                    </span>
                  )}
                </div>
              </div>

              <div className="ui-muted" style={{ lineHeight: 1.65 }}>{current.desc}</div>

              <div style={{
                display: 'inline-flex', alignItems: 'center', gap: 7, alignSelf: 'flex-start',
                fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-2)',
                padding: '5px 9px', borderRadius: 99,
                background: 'var(--bg-2)', border: '1px solid var(--line)',
              }}>
                <Check size={11} color="var(--sem-mastered)" />
                真实数据 · {current.proof(stats)}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Btn variant="primary" size="sm" onClick={handleCollect}>收藏这张卡</Btn>
                <Btn variant="ghost" size="sm" onClick={dismiss}>稍后</Btn>
              </div>
            </div>
          </HoloCard>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}