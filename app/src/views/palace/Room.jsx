/**
 * 知栖阅览室：点开笔记 / 课程格子后，这一格在网格里展开。
 * 外壳与三页结构移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）的 Room.tsx / Notebook，
 * 内容换成 COISLE：进度（字数 / 闪卡 / 最近修改）、卡片（关联闪卡）、灵感（把笔记与问题送进全局对话）。
 */
import React, { useEffect, useState } from 'react'
import { useApp } from '../../lib/app-context.jsx'
import { dueLabel } from '../../lib/srs.js'
import { countWords } from './model.js'
import { iconOf } from './icons.js'
import { Moon, percentText } from './Moon.jsx'

const ROOM_TABS = [
  ['progress', '进度'],
  ['cards', '卡片'],
  ['inspirations', '灵感'],
]

/** 画面顶上的三个舷窗标签。 */
export function RoomTabs({ tab, onTab, style }) {
  return (
    <nav className="mp-tabs" role="tablist" aria-label="知栖阅览室" style={style} onPointerDown={e => e.stopPropagation()}>
      {ROOM_TABS.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
          <span className="mp-porthole" aria-hidden="true" /><span>{label}</span>
        </button>
      ))}
    </nav>
  )
}

function dateText(value) {
  const raw = Number(value) || 0
  if (!raw) return '—'
  const ms = raw < 1e12 ? raw * 1000 : raw
  try {
    return new Date(ms).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
  } catch { return '—' }
}

function courseMeta(course) {
  if (!course) return []
  const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  return [
    ['时间', `${weekdays[(Number(course.weekday) || 1) - 1]} ${course.start || '—'}–${course.end || '—'}`],
    course.location ? ['地点', course.location] : null,
    course.teacher ? ['教师', course.teacher] : null,
    course.weeks ? ['周次', course.weeks] : null,
  ].filter(Boolean)
}

export function Room({ cell, summary, note, cards = [], course, tab, onClose, onAsk, onNavigate, onMoveOut }) {
  const { loadNoteContent } = useApp()
  const [content, setContent] = useState(() => String(note?.content || note?.body || ''))
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const next = String(note?.content || note?.body || '')
    if (next) setContent(next)
  }, [cell.id, note?.content, note?.body])

  // 大库按需拉正文：先显示骨架，拉到字数再更新
  useEffect(() => {
    if (!note || note.content || note.body) return
    let alive = true
    setLoading(true)
    loadNoteContent?.(cell.path).catch(() => undefined).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [cell.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const words = content ? countWords(content) : (summary?.words ?? null)
  const meta = courseMeta(course)
  const isCourse = cell.kind === 'course'
  const hasCards = (summary?.total ?? 0) > 0

  const ask = (q) => {
    const title = cell.title
    const excerpt = String(content || '').slice(0, 3200)
    const topic = q?.trim() || (isCourse ? '这门课最值得我花时间的地方是什么？' : '这个想法与我读过的书，有什么联系？')
    const prompt = isCourse
      ? `请和我一起想我的课程「${title}」。\n\n我的问题：${topic}\n\n课程信息：${meta.map(([k, v]) => `${k} ${v}`).join(' · ')}`
      : `请和我一起想《${title}》这篇笔记。\n\n我的问题：${topic}\n\n笔记摘录：\n${excerpt || '（笔记正文还没加载，请先根据标题和目录判断。）'}`
    if (typeof onAsk === 'function') onAsk(prompt)
    else onNavigate?.('chat', { prompt })
  }

  return (
    <div className="mp-room-panel" onPointerDown={e => e.stopPropagation()}>
      <div className="mp-room-heading">
        <div className="mp-room-heading-text">
          <span className="mp-eyebrow">{isCourse ? 'COURSE' : 'NOTEBOOK'}</span>
          <span className="mp-room-sub">{cell.subtitle || ''}</span>
          <h2 className="mp-room-title">{cell.title}</h2>
        </div>
        <div className="mp-room-moon">
          <Moon icon={iconOf(cell)} percent={summary?.percent} label={cell.title} />
        </div>
      </div>

      <div className="mp-room-body">
        {tab === 'progress' && (
          <div className="mp-room-page">
            {isCourse ? (
              <>
                <div className="mp-stat-grid">
                  {meta.map(([label, value]) => (
                    <div key={label} className="mp-stat">
                      <span>{label}</span>
                      <b>{value}</b>
                    </div>
                  ))}
                  <div className="mp-stat">
                    <span>闪卡进度</span>
                    <b>未开始</b>
                  </div>
                </div>
                <p className="mp-room-note">课程格子来自伴学计划。去「伴学计划」的课本页可以逐章精讲；在对话里可以让 AI 围绕这门课出题。</p>
              </>
            ) : (
              <>
                <div className="mp-stat-grid">
                  <div className="mp-stat">
                    <span>笔记字数</span>
                    <b>{loading && words == null ? '读取中…' : (words == null ? '—' : words.toLocaleString('zh-CN'))}</b>
                  </div>
                  <div className="mp-stat">
                    <span>闪卡</span>
                    <b>{summary?.total ?? 0} 张</b>
                  </div>
                  <div className="mp-stat">
                    <span>最近修改</span>
                    <b>{dateText(summary?.mtime)}</b>
                  </div>
                  <div className="mp-stat">
                    <span>复习进度</span>
                    <b>{hasCards ? (summary?.percent === undefined ? '未开始' : percentText(summary.percent)) : '未开始'}</b>
                  </div>
                </div>
                {hasCards ? (
                  <p className="mp-room-note">
                    已复习 {summary.reviewed}/{summary.total} 张 · 累计 {summary.reps} 次 · 今天到期 {summary.due} 张
                    {summary.mature ? ` · ${summary.mature} 张已进入长期记忆` : ''}。
                  </p>
                ) : (
                  <p className="mp-room-note">这篇笔记还没有闪卡。去闪卡页生成一组，格子右上角的进度环就会亮起来。</p>
                )}
                <div className="mp-room-actions">
                  <button type="button" className="mp-text-btn mp-primary" onClick={() => onNavigate?.('cards')}>去闪卡页</button>
                  <button type="button" className="mp-text-btn" onClick={() => onNavigate?.('vault', { path: cell.path })}>打开原文</button>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'cards' && (
          <div className="mp-room-page">
            {cards.length === 0 ? (
              <div className="mp-room-empty">
                <p>这张笔记还没有闪卡。</p>
                <button type="button" className="mp-text-btn mp-primary" onClick={() => onNavigate?.('cards', { generateFor: cell.path })}>去闪卡页生成</button>
              </div>
            ) : (
              <>
                <div className="mp-card-list">
                  {cards.map(card => (
                    <article key={card.id} className="mp-card-item">
                      <b>{card.front}</b>
                      <p>{card.back}</p>
                      <div className="mp-card-meta">
                        <span>{dueLabel(card)}</span>
                        <span>{card.srs?.reps || 0} 次复习</span>
                        {Array.isArray(card.tags) && card.tags.slice(0, 2).map(tag => <span key={tag} className="mp-chip">{tag}</span>)}
                      </div>
                    </article>
                  ))}
                </div>
                <div className="mp-room-actions">
                  <button type="button" className="mp-text-btn mp-primary" onClick={() => onNavigate?.('cards')}>去闪卡页复习</button>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'inspirations' && (
          <div className="mp-room-page">
            <label className="mp-field-label" htmlFor="mp-question">此刻的问题</label>
            <textarea id="mp-question" className="mp-textarea" value={question} onChange={(e) => setQuestion(e.target.value)}
              placeholder={isCourse ? '这门课和我正在做的事，有什么联系？' : '这段文字，让我想起……'} rows={4} />
            <div className="mp-room-actions">
              <button type="button" className="mp-text-btn mp-primary" onClick={() => ask(question)}>把笔记和问题送进对话</button>
              <button type="button" className="mp-text-btn" onClick={() => ask('')}>和这本书聊</button>
            </div>
            <p className="mp-room-note">会打开 COISLE 的全局对话，并把当前笔记摘录一起带过去；不会另开一套聊天。</p>
          </div>
        )}
      </div>

      <div className="mp-room-footer">
        <button type="button" className="mp-text-btn" onClick={onClose}>← 回到宫殿</button>
        <span className="mp-spacer" />
        {cell.parentId !== null && <button type="button" className="mp-text-btn" onClick={onMoveOut}>移出分组</button>}
        {!isCourse && <button type="button" className="mp-text-btn" onClick={() => ask('')}>和这本书聊</button>}
      </div>
    </div>
  )
}