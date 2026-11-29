import React, { useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Check, Lock, Sparkles, Star, Trophy } from 'lucide-react'
import { achievementProgress, useAchievements } from '../../components/AchievementLayer.jsx'
import { CARD_SKINS, writeCardSkin } from '../../lib/card-skins.js'
import './achievement-wall.css'

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'done', label: '已达成' },
  { id: 'doing', label: '进行中' },
]

const fmtDate = (iso) => {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
  } catch {
    return ''
  }
}

/**
 * 成就墙：只从真实数据派生，卡片显示进度、解锁时间与可用的卡面奖励。
 * 未解锁不是灰色坏掉，而是「还差多少」的明确下一步。
 */
export default function AchievementWall() {
  const reduce = useReducedMotion()
  const { stats, achievements, unlockedCount, total, collect } = useAchievements()
  const [filter, setFilter] = useState('all')
  const [seriesFilter, setSeriesFilter] = useState('all')

  const rows = useMemo(() => achievements.map((item) => ({
    ...item,
    progress: achievementProgress(item, stats),
    reward: CARD_SKINS.find((skin) => skin.unlock === item.id) || null,
  })), [achievements, stats])

  const seriesGroups = useMemo(() => {
    const map = new Map()
    for (const item of rows) {
      if (!item.series) continue
      const group = map.get(item.series) || { id: item.series, label: item.seriesLabel, total: 0, done: 0 }
      group.total += 1
      if (item.unlocked) group.done += 1
      map.set(item.series, group)
    }
    return [...map.values()]
  }, [rows])

  const shown = useMemo(() => {
    let list = rows
    if (seriesFilter !== 'all') list = list.filter((item) => item.series === seriesFilter)
    if (filter === 'done') return list.filter((item) => item.unlocked)
    if (filter === 'doing') return list.filter((item) => !item.unlocked)
    return list
  }, [rows, filter, seriesFilter])

  const pct = total ? Math.round((unlockedCount / total) * 100) : 0
  const next = rows.filter((item) => !item.unlocked).sort((a, b) => b.progress.pct - a.progress.pct)[0] || null

  return (
    <div className="achv-wall">
      <div className="achv-hero">
        <div className="achv-ring" style={{ '--pct': pct }} aria-hidden="true">
          <span className="achv-ring-inner">
            <b>{unlockedCount}</b>
            <em>/ {total}</em>
          </span>
        </div>
        <div className="achv-hero-copy">
          <div className="ui-mono">MILESTONES · 真实数据派生</div>
          <h2 className="serif-display">里程碑</h2>
          <p>
            {next
              ? `下一张：${next.title} · 还差 ${Math.max(0, next.progress.target - next.progress.value)} ${unitOf(next)}`
              : '全部达成。这些卡只记录你真实做过的事，不做连续天数，也不制造焦虑。'}
          </p>
        </div>
        <div className="achv-seg" role="tablist" aria-label="筛选里程碑">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={filter === item.id ? 'is-on' : ''}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <em>{item.id === 'done' ? unlockedCount : item.id === 'doing' ? total - unlockedCount : total}</em>
            </button>
          ))}
        </div>
      </div>

      {seriesGroups.length ? (
        <div className="achv-series" role="tablist" aria-label="里程碑系列">
          <button type="button" role="tab" aria-selected={seriesFilter === 'all'} className={seriesFilter === 'all' ? 'is-on' : ''} onClick={() => setSeriesFilter('all')}>
            全部系列 <em>{unlockedCount}/{total}</em>
          </button>
          {seriesGroups.map((group) => (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={seriesFilter === group.id}
              className={seriesFilter === group.id ? 'is-on' : ''}
              onClick={() => setSeriesFilter((current) => (current === group.id ? 'all' : group.id))}
            >
              {group.label} <em>{group.done}/{group.total}</em>
            </button>
          ))}
        </div>
      ) : null}

      <div className="achv-grid">
        {shown.map((item, index) => {
          const Icon = item.Icon || Star
          const { pct: p } = item.progress
          return (
            <motion.article
              key={item.id}
              className={`achv-card${item.unlocked ? ' is-on' : ''}${item.rare ? ' is-rare' : ''}${item.legendary ? ' is-legend' : ''}`}
              initial={reduce ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, delay: Math.min(index, 6) * 0.035, ease: [0.22, 1, 0.36, 1] }}
            >
              <span className="achv-shine" aria-hidden="true" />
              <header>
                <span className="achv-medal">
                  {item.unlocked ? <Icon size={19} strokeWidth={1.7} /> : <Lock size={15} strokeWidth={1.8} />}
                </span>
                <span className="achv-flags">
                  {item.series ? <span className={`achv-flag is-series${item.legendary ? ' is-legend' : ''}`}>{item.seriesLabel} · 第 {item.tier} 阶</span> : null}
                  {item.rare ? <span className="achv-flag is-rare"><Trophy size={9} /> {item.legendary ? '传说' : '稀有'}</span> : null}
                  {item.unlocked && !item.collected ? (
                    <button type="button" className="achv-flag is-new" onClick={() => collect(item.id)}>
                      <Sparkles size={9} /> 收下
                    </button>
                  ) : null}
                  {item.unlocked ? <span className="achv-flag is-ok"><Check size={9} /> 已达成</span> : null}
                </span>
              </header>

              <h3 className="serif-display">{item.title}</h3>
              <p>{item.desc}</p>

              <div className="achv-bar" aria-hidden="true">
                <motion.i
                  initial={reduce ? false : { scaleX: 0 }}
                  animate={{ scaleX: Math.max(p, item.unlocked ? 1 : 0) / 100 }}
                  transition={{ duration: 0.6, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                  style={{ transformOrigin: 'left center' }}
                />
              </div>

              <footer>
                <span className="achv-proof">
                  {item.unlocked ? item.proof(stats) : `${item.progress.value} / ${item.progress.target} ${unitOf(item)}`}
                </span>
                {item.unlocked && item.reward ? (
                  <button
                    type="button"
                    className="achv-reward"
                    onClick={() => writeCardSkin(item.reward.id)}
                    title="把这张卡面设成闪卡外观"
                  >
                    <i className={`is-skin-${item.reward.id}`} aria-hidden="true" />
                    用卡面
                  </button>
                ) : (
                  <span className="achv-date">{item.unlocked ? fmtDate(item.unlockedAt) : `${p}%`}</span>
                )}
              </footer>
            </motion.article>
          )
        })}
      </div>

      {!shown.length ? (
        <div className="achv-empty">
          {filter === 'done' ? '还没有达成的里程碑。从写完第一条笔记开始。' : '进行中的里程碑已经清空。'}
        </div>
      ) : null}

      <p className="achv-note">
        里程碑只读取笔记、闪卡、复习、对话、记忆与经验卡的真实计数；不会因为打开页面而增加。
      </p>
    </div>
  )
}

function unitOf(item) {
  if (item.metric === 'notes') return '篇'
  if (item.metric === 'cards') return '张'
  if (item.metric === 'reviews') return '次'
  if (item.metric === 'runs') return '次对话'
  if (item.metric === 'memory') return '条'
  if (item.metric === 'experiences') return '张'
  if (item.metric === 'masteryAttempts') return '次作答'
  if (item.metric === 'focusMinutes') return '分钟'
  if (item.metric === 'focusSessions') return '次专注'
  if (item.metric === 'teachRuns') return '节'
  return '项'
}