import React, { useMemo } from 'react'
import {
  AlertCircle, BookOpen, CalendarCheck, CheckCircle2, Flame, Layers, MinusCircle, Target,
} from 'lucide-react'
import { rangeKeys, serverDayKey, shiftDayKey } from './utils.js'

const STATUS_ICON = { good: CheckCircle2, watch: AlertCircle, empty: MinusCircle }

function timeAgo(ts) {
  if (!ts) return ''
  const diff = Date.now() - Number(ts)
  if (!Number.isFinite(diff) || diff < 0) return ''
  const minutes = Math.round(diff / 60000)
  if (minutes < 60) return `${Math.max(1, minutes)} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} 天前`
  return new Date(Number(ts)).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function streakOf(heatmap) {
  if (!heatmap || !Object.keys(heatmap).length) return null
  const today = serverDayKey()
  let cursor = (Number(heatmap[today]) || 0) > 0 ? today : shiftDayKey(today, -1)
  let streak = 0
  for (let i = 0; i < 120; i += 1) {
    if (!((Number(heatmap[cursor]) || 0) > 0)) break
    streak += 1
    cursor = shiftDayKey(cursor, -1)
  }
  return streak
}

/**
 * Delivery-health 风格的学习健康列表。
 * 全部来自 app-context 已有字段；缺失时显示「—」并说明原因，不生成占位数字。
 */
export default function UsageHealth({ notes = [], cards = null, plan = null, offline = false }) {
  const model = useMemo(() => {
    const stats = cards?.stats || {}
    const heatmap = stats.heatmap && typeof stats.heatmap === 'object' && Object.keys(stats.heatmap).length
      ? stats.heatmap
      : null
    const heatKeys = rangeKeys(7)
    const heatValues = heatKeys.map((key) => Number(heatmap?.[key]) || 0)
    const heatMax = Math.max(1, ...heatValues)
    const reviews7 = heatmap ? heatValues.reduce((sum, value) => sum + value, 0) : null
    const streak = streakOf(heatmap)

    const dueFromStats = stats.due == null ? NaN : Number(stats.due)
    const due = Number.isFinite(dueFromStats)
      ? dueFromStats
      : (cards?.items || []).filter((card) => new Date(card?.srs?.due || 0).getTime() <= Date.now()).length
    const totalFromStats = stats.total == null ? NaN : Number(stats.total)
    const totalCards = Number.isFinite(totalFromStats) ? totalFromStats : (cards?.items || []).length
    const hasCards = totalCards > 0

    const retention = Number.isFinite(Number(stats.retention)) && stats.retention != null
      ? Math.min(1, Math.max(0, Number(stats.retention)))
      : null

    const latestNote = notes.reduce((latest, note) => Math.max(latest, Number(note?.mtime) || 0), 0)
    const openTodos = (plan?.todos || []).filter((todo) => !todo.done).length
    const openAssignments = (plan?.assignments || []).filter((item) => item.status !== 'done').length

    return { heatmap, heatKeys, heatValues, heatMax, reviews7, streak, due, totalCards, hasCards, retention, latestNote, openTodos, openAssignments }
  }, [notes, cards, plan])

  const rows = [
    {
      key: 'notes',
      icon: BookOpen,
      label: '笔记库',
      value: notes.length,
      unit: '篇',
      status: notes.length ? 'good' : 'empty',
      statusLabel: notes.length ? '有记录' : '暂无数据',
      desc: notes.length
        ? (model.latestNote ? `最近更新 ${timeAgo(model.latestNote)}` : '已连接本地笔记库')
        : '还没有笔记；连接 Obsidian 库或新建一篇',
      viz: null,
    },
    {
      key: 'due',
      icon: Layers,
      label: '到期闪卡',
      value: model.due,
      unit: '张',
      status: !model.hasCards ? 'empty' : model.due > 0 ? 'watch' : 'good',
      statusLabel: !model.hasCards ? '暂无数据' : model.due > 0 ? '待清理' : '已清空',
      desc: !model.hasCards
        ? '还没有闪卡；可以从笔记生成'
        : model.due > 0 ? '按 SM-2 排期，今天可以开始复习' : '今天没有到期卡片',
      viz: null,
    },
    {
      key: 'reviews7',
      icon: Flame,
      label: '近 7 天复习',
      value: model.reviews7 == null ? '—' : model.reviews7,
      unit: '次',
      status: model.reviews7 == null ? 'empty' : model.reviews7 > 0 ? 'good' : 'watch',
      statusLabel: model.reviews7 == null ? '暂无数据' : model.reviews7 > 0 ? '在节奏里' : '待开始',
      desc: model.reviews7 == null
        ? '服务端尚未返回复习热力图'
        : model.reviews7 > 0 ? '主动回忆次数来自复习记录' : '近 7 天没有复习记录',
      viz: model.heatmap ? (
        <span className="usage2-heat-dots" aria-hidden="true">
          {model.heatValues.map((value, index) => (
            <i
              key={index}
              data-on={value > 0 ? '' : undefined}
              style={{ height: `${3 + (value / model.heatMax) * 11}px` }}
              title={`${model.heatKeys[index]} · ${value} 次`}
            />
          ))}
        </span>
      ) : null,
    },
    {
      key: 'streak',
      icon: CalendarCheck,
      label: '连续复习',
      value: model.streak == null ? '—' : model.streak,
      unit: '天',
      status: model.streak == null ? 'empty' : model.streak > 0 ? 'good' : 'watch',
      statusLabel: model.streak == null ? '暂无数据' : model.streak > 0 ? '保持中' : '待开始',
      desc: model.streak == null
        ? '服务端尚未返回复习热力图'
        : model.streak > 0 ? '从复习热力图计算；中断不会清零历史' : '今天或昨天还没有复习记录',
      viz: null,
    },
    {
      key: 'retention',
      icon: Target,
      label: '近 30 天记得率',
      value: model.retention == null ? '—' : Math.round(model.retention * 100),
      unit: '%',
      status: model.retention == null ? 'empty' : model.retention >= 0.8 ? 'good' : 'watch',
      statusLabel: model.retention == null ? '暂无数据' : model.retention >= 0.8 ? '稳定' : '需关注',
      desc: model.retention == null
        ? '至少完成一次复习评分后才可计算'
        : '「记得 / 轻松」评分占近 30 天评分比例',
      viz: model.retention == null ? null : (
        <span className="usage2-meter" aria-hidden="true"><i style={{ width: `${model.retention * 100}%` }} /></span>
      ),
    },
  ]

  return (
    <section className={`usage2-health${offline ? ' is-offline' : ''}`} aria-label="学习健康">
      <header className="usage2-health-head">
        <div>
          <span className="usage2-health-kicker">LEARNING HEALTH</span>
          <h4>学习健康</h4>
        </div>
        <span className="usage2-health-sub">来自笔记、闪卡与复习记录</span>
      </header>

      <ul className="usage2-health-list">
        {rows.map((row) => {
          const Icon = row.icon
          const StatusIcon = STATUS_ICON[row.status]
          return (
            <li key={row.key} className={`usage2-health-row is-${row.status}`}>
              <span className="usage2-health-icon"><Icon size={14} aria-hidden="true" /></span>
              <div className="usage2-health-copy">
                <span className="usage2-health-label">{row.label}</span>
                <small>{row.desc}</small>
              </div>
              <div className="usage2-health-viz">{row.viz}</div>
              <div className="usage2-health-value">
                <b>{row.value}</b>
                <em>{row.unit}</em>
              </div>
              <span className={`usage2-health-status is-${row.status}`}>
                <StatusIcon size={11} aria-hidden="true" />
                {row.statusLabel}
              </span>
            </li>
          )
        })}
      </ul>

      <div className="usage2-health-extra">
        <span>待办与作业 <b>{model.openTodos + model.openAssignments}</b> 项</span>
        <span>共 {notes.length} 篇笔记 · {model.totalCards} 张卡片</span>
      </div>
    </section>
  )
}