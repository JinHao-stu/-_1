import React, { useEffect, useMemo, useRef, useState } from 'react'
import SessionOrigin from '../../components/SessionOrigin.jsx'
import { motion } from 'framer-motion'
import {
  ArrowRight, CalendarCheck, Flame, Layers, Pencil, Plus,
  Search, Sparkles, Trash2, Trophy, Wand2, X,
} from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import { useSession } from '../../lib/session-context.jsx'
import { runJsonTask, normalizeFlashcards } from '../../lib/ai.js'
import { GRADES, dueLabel, isDue, previewInterval, localDayKey } from '../../lib/srs.js'
import { interleaveCards, selectReviewCards } from '../../lib/review-scope.js'
import Markdown from '../../lib/markdown.jsx'
import { MathText } from '../../lib/math.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import SwipeDeck from '../../motion/SwipeDeck.jsx'
import { ACHIEVEMENTS, achievementStatsFromApp } from '../../components/AchievementLayer.jsx'
import { availableSkins, readCardSkin, writeCardSkin } from '../../lib/card-skins.js'
import PillNav from '../../components/bits/comp/PillNav.jsx'
import Counter from '../../components/Counter.jsx'
import SpringCheck from '../../components/bits/micro/SpringCheck.jsx'
import LoopStrip from '../../components/LoopStrip.jsx'
import HoloCard from '../../components/bits/comp/HoloCard.jsx'
import ReflectCard from '../../components/ReflectCard.jsx'
import { useToast } from '../shared.js'
import '../../styles/polish.css'
import './cards-wall.css'

const WEEK = 7
const DAYS = 84

function heatmapDays(heatmap) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = []
  for (let i = DAYS - 1; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86400000)
    const key = localDayKey(d)
    const count = heatmap?.[key] || 0
    days.push({ key, count })
  }
  return days
}

function levelOf(count) {
  if (!count) return 0
  if (count === 1) return 1
  if (count <= 3) return 2
  if (count <= 6) return 3
  return 4
}

export default function CardsView({ onNavigate, payload, onConsumePayload }) {
  const { cards, notes, vault, runs, memory, experiences, addCards, reviewCard, updateCard, deleteCard, loadNoteContent, canChat, offline, config } = useApp()
  const { evidence: addSessionEvidence, session: activeSession } = useSession()
  const [tab, setTab] = useState('review')
  const [wallIdx, setWallIdx] = useState(0)
  const [wallBack, setWallBack] = useState(false)
  const [deck, setDeck] = useState({ type: 'all', value: '' })
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(80)
  const [queue, setQueue] = useState([])
  const [idx, setIdx] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [grading, setGrading] = useState(false)
  const [done, setDone] = useState(false)
  const [results, setResults] = useState([])
  const [reviewConcept, setReviewConcept] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [editCard, setEditCard] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [genOpen, setGenOpen] = useState(false)
  const [genNote, setGenNote] = useState('')
  const [genCount, setGenCount] = useState(6)
  const [genBusy, setGenBusy] = useState(false)
  const [genCards, setGenCards] = useState([])
  const [form, setForm] = useState({ front: '', back: '', tags: '', notePath: '' })
  const [toast, showToast] = useToast()
  // 卡面：成就的实际回报，达成后解锁，随时可换。
  const [skin, setSkin] = useState(() => readCardSkin())
  const skins = useMemo(() => {
    const stats = achievementStatsFromApp({ vault, notes, cards, runs, memory, experiences, config, canChat })
    const doneIds = ACHIEVEMENTS.filter((item) => { try { return item.check(stats) } catch { return false } }).map((item) => item.id)
    return availableSkins(doneIds)
  }, [vault, notes, cards, runs, memory, experiences, config, canChat])
  const gradingRef = useRef(false)

  const noteTitle = useMemo(() => {
    const map = new Map(notes.map((n) => [n.path, n.title]))
    return (path) => map.get(path) || path || ''
  }, [notes])

  const decks = useMemo(() => {
    const notesMap = new Map()
    const tagsMap = new Map()
    for (const c of cards.items) {
      if (c.notePath) notesMap.set(c.notePath, (notesMap.get(c.notePath) || 0) + 1)
      for (const t of c.tags || []) tagsMap.set(t, (tagsMap.get(t) || 0) + 1)
    }
    return {
      notes: [...notesMap.entries()].sort((a, b) => b[1] - a[1]),
      tags: [...tagsMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
    }
  }, [cards.items])

  const scoped = useMemo(() => {
    let list = cards.items
    if (deck.type === 'note') list = list.filter((c) => c.notePath === deck.value)
    if (deck.type === 'tag') list = list.filter((c) => (c.tags || []).includes(deck.value))
    const q = query.trim().toLowerCase()
    if (q) list = list.filter((c) => `${c.front} ${c.back} ${(c.tags || []).join(' ')}`.toLowerCase().includes(q))
    return list
  }, [cards.items, deck, query])

  const dueCards = useMemo(() => scoped.filter((c) => isDue(c)), [scoped])
  const current = queue.length && !done ? cards.items.find((c) => c.id === queue[idx]) : null
  const heat = useMemo(() => heatmapDays(cards.stats.heatmap), [cards.stats.heatmap])

  useEffect(() => {
    setVisibleCount(80)
    setWallIdx(0)
    setWallBack(false)
  }, [deck.type, deck.value, query])

  useEffect(() => {
    if (tab === 'review' && queue.length && !done && !current) {
      if (idx + 1 < queue.length) setIdx((i) => i + 1)
      else setDone(true)
    }
  }, [tab, queue, done, current, idx])

  useEffect(() => {
    if (payload?.review) {
      setTab('review')
      const due = cards.items.filter((c) => isDue(c))
      startReview(selectReviewCards(due, payload.topic, { interleave }), payload.conceptId || '')
      onConsumePayload?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  useEffect(() => {
    if (payload?.generateFor) {
      setGenNote(payload.generateFor)
      setGenOpen(true)
      onConsumePayload?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  useEffect(() => {
    if (payload?.add) {
      resetForm()
      setAddOpen(true)
      onConsumePayload?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  const interleave = (config?.prefs?.studyMethods || []).includes('interleaving')
  const startReviewFor = (list, conceptId = '') => startReview(interleave ? interleaveCards(list) : list, conceptId)

  const startReview = (list, conceptId = '') => {
    const ids = list.map((c) => c.id)
    if (!ids.length) {
      showToast('这个范围今天没有待复习的卡片', 'info')
      return
    }
    setReviewConcept(conceptId)
    setQueue(ids)
    setIdx(0)
    setFlipped(false)
    setDone(false)
    setResults([])
    setTab('review')
  }

  const grade = async (value) => {
    if (!current || gradingRef.current) return
    gradingRef.current = true
    setGrading(true)
    try {
      await reviewCard(current.id, value, reviewConcept)
      if (activeSession && (!reviewConcept || !activeSession.conceptId || reviewConcept === activeSession.conceptId)) {
        addSessionEvidence({ kind: 'card', correct: value >= 2, conceptId: reviewConcept || current.conceptId || '' })
      }
      setResults((r) => [...r, { id: current.id, grade: value }])
      setFlipped(false)
      if (idx + 1 >= queue.length) setDone(true)
      else setIdx((i) => i + 1)
    } catch (err) {
      showToast(err.message || '评分失败', 'warn')
    } finally {
      gradingRef.current = false
      setGrading(false)
    }
  }

  useEffect(() => {
    const onKey = (e) => {
      if (tab !== 'review' || !current || addOpen || editCard || genOpen || deleteTarget) return
      const tag = String(e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault()
        setFlipped((f) => !f)
        return
      }
      if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault()
        grade(Number(e.key) - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, current, flipped, addOpen, editCard, genOpen, deleteTarget, idx, queue])

  const resetForm = () => setForm({ front: '', back: '', tags: '', notePath: '' })

  const submitAdd = async () => {
    if (!form.front.trim() || !form.back.trim()) return
    try {
      const res = await addCards([{
        front: form.front,
        back: form.back,
        tags: form.tags.split(/[,，\s]+/).filter(Boolean),
        notePath: form.notePath,
      }], 'manual')
      setAddOpen(false)
      resetForm()
      showToast(`已添加 ${res.added?.length ?? 1} 张卡片`, 'success')
    } catch (err) {
      showToast(err.message || '添加失败', 'warn')
    }
  }

  const submitEdit = async () => {
    if (!editCard) return
    try {
      await updateCard(editCard.id, {
        front: editCard.front,
        back: editCard.back,
        tags: Array.isArray(editCard.tags) ? editCard.tags : String(editCard.tags || '').split(/[,，\s]+/).filter(Boolean),
        notePath: editCard.notePath,
      })
      setEditCard(null)
      showToast('卡片已更新', 'success')
    } catch (err) {
      showToast(err.message || '更新失败', 'warn')
    }
  }

  const generate = async () => {
    if (!genNote) { showToast('先选择一篇笔记', 'warn'); return }
    if (!canChat) { showToast('先接入模型 API', 'warn'); onNavigate?.('settings'); return }
    const note = notes.find((n) => n.path === genNote)
    if (!note) { showToast('笔记不存在', 'warn'); return }
    setGenBusy(true)
    setGenCards([])
    try {
      let content = note.content ?? note.body
      if (!content) {
        const full = await loadNoteContent(note.path)
        content = full?.content ?? ''
      }
      if (!content) throw new Error('没有读取到笔记正文')
      const json = await runJsonTask('flashcards', {
        title: note.title,
        content,
        count: genCount,
        tags: note.tags || [],
        existing: cards.items,
      })
      const list = normalizeFlashcards(json)
      setGenCards(list)
      if (!list.length) showToast('没有生成可用卡片，换一个模型再试', 'warn')
    } catch (err) {
      showToast(err.message || '生成失败', 'warn')
    } finally {
      setGenBusy(false)
    }
  }

  const saveGenerated = async () => {
    if (!genCards.length) return
    try {
      const res = await addCards(genCards.map((c) => ({ ...c, notePath: genNote })), 'ai')
      showToast(`已加入 ${res.added?.length ?? genCards.length} 张闪卡`, 'success')
      setGenOpen(false)
      setGenCards([])
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const deckLabel = deck.type === 'note' ? noteTitle(deck.value) : deck.type === 'tag' ? `#${deck.value}` : '全部卡片'

  const renderHeatmap = () => (
    <div className="home-card">
      <div className="home-card-head">
        <span className="home-card-title"><Flame size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />最近 12 周复习</span>
        <span className="ui-mono">{cards.stats.reviewedToday} 次 · 今日</span>
      </div>
      <div className="heatmap">
        {heat.map((d) => (
          <span key={d.key} className="hm-cell" data-level={levelOf(d.count)} title={`${d.key} · ${d.count} 次`} />
        ))}
      </div>
      <div className="ui-muted">颜色越深，当天完成的主动回忆越多。这里没有“连续天数”，断了也不会清零。</div>
    </div>
  )

  const renderReview = () => {
    if (done) {
      const counts = [0, 0, 0, 0]
      results.forEach((r) => { counts[r.grade] += 1 })
      return (
        <div className="review-stage">
          <HoloCard className="review-milestone" collectible={results.length >= 8}>
            <SpringCheck checked label={`${results.length} 张完成 · 下一次复习已按评分排期`} />
            <EmptyState
              icon={<CalendarCheck size={22} />}
              title="这一组复习完成"
              desc={`共 ${results.length} 张：忘记 ${counts[0]} · 困难 ${counts[1]} · 记得 ${counts[2]} · 轻松 ${counts[3]}。下一次复习时间已经按你的评分安排好。`}
              actions={(
                <>
                  <Btn variant="primary" onClick={() => startReviewFor(cards.items.filter((c) => isDue(c)))}>再来一组</Btn>
                  <Btn variant="ghost" onClick={() => { setTab('library'); setDone(false) }}>回到卡片库</Btn>
                  <Btn size="sm" variant="ghost" icon={<Trophy size={12} />} onClick={() => onNavigate?.('profile')}>成就墙入口</Btn>
                </>
              )}
            />
          </HoloCard>
        </div>
      )
    }
    if (!queue.length) {
      return (
        <div className="review-stage">
          <div className="glass" style={{ borderRadius: 'var(--r-card)', padding: 26 }}>
            <div className="ui-between" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
              <div>
                <div className="serif-display" style={{ fontSize: 27, color: 'var(--ink-0)' }}>今天待复习 {dueCards.length} 张</div>
                <div className="ui-muted" style={{ marginTop: 6, maxWidth: 460 }}>
                  范围：{deckLabel}。复习是主动回忆：先自己回答，再翻面核对，然后按真实感受评分。
                </div>
                {interleave ? <div className="ui-row" style={{ marginTop: 8 }}><Tag tone="accent">交错模式 · 按主题轮替出卡</Tag></div> : null}
              </div>
              <Btn variant="primary" onClick={() => startReviewFor(dueCards)} icon={<ArrowRight size={13} />} disabled={!dueCards.length}>
                开始复习
              </Btn>
            </div>
            <div className="stats-strip" style={{ marginTop: 20, marginBottom: 0 }}>
              <div className="stat-tile"><div className="stat-value"><Counter value={cards.stats.total} duration={1.1} /></div><div className="stat-label">卡片总数</div></div>
              <div className="stat-tile"><div className="stat-value"><Counter value={cards.stats.due} duration={1.2} /></div><div className="stat-label">今日建议复习</div></div>
              <div className="stat-tile"><div className="stat-value"><Counter value={cards.stats.reviewedToday} duration={1.3} /></div><div className="stat-label">今天已复习</div></div>
              <div className="stat-tile">
                <div className="stat-value">
                  {cards.stats.retention == null ? '—' : <Counter value={Math.round(cards.stats.retention * 100)} duration={1.3} suffix="%" />}
                </div>
                <div className="stat-label">近 30 天记得率</div>
              </div>
            </div>
          </div>
          {dueCards.length ? (
            <div className="home-card" style={{ marginTop: 16 }}>
              <div className="home-card-head">
                <span className="home-card-title">展示栏 · 先刷卡，再进正式复习</span>
                <button type="button" className="home-card-link" onClick={() => startReviewFor(dueCards)}>开始正式复习</button>
              </div>
              <div className="card-skin-row" role="group" aria-label="卡面">
                {skins.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`card-skin-chip is-skin-${item.id}${skin === item.id ? ' is-on' : ''}${item.locked ? ' is-locked' : ''}`}
                    disabled={item.locked}
                    title={item.locked ? item.hint : `${item.name} · 点击切换`}
                    onClick={() => setSkin(writeCardSkin(item.id))}
                  >
                    <i aria-hidden="true" />
                    <span>{item.name}</span>
                    {item.locked ? <em>未解锁</em> : null}
                  </button>
                ))}
              </div>
              <div className="ui-muted" style={{ marginBottom: 10 }}>
                右滑＝记得，左滑＝还没。两秒钟一张，先把手感找回来；点卡片可以直接开这一张。
              </div>
              <SwipeDeck
                items={dueCards.slice(0, 12)}
                skin={skin}
                emptyHint="今天没有待复习的卡了，去卡片库挑几张？"
                onSwipe={(card, dir) => {
                  reviewCard(card.id, dir > 0 ? 2 : 0, card.conceptId || '').catch(() => {})
                }}
                onOpen={() => startReviewFor(dueCards)}
                renderCard={(card) => (
                  <>
                    <div className="coisle-deck-meta">
                      <span>{(card.tags || [])[0] || '闪卡'}</span>
                      <span>{card.srs?.reps ? `复习 ${card.srs.reps} 次` : '新卡'}</span>
                    </div>
                    <div className="coisle-deck-front"><MathText text={card.front} /></div>
                  </>
                )}
              />
            </div>
          ) : null}
          <div className="home-grid" style={{ gridTemplateColumns: '1.2fr 1fr', marginTop: 16 }}>
            {renderHeatmap()}
            <div className="home-card">
              <div className="home-card-head">
                <span className="home-card-title"><Sparkles size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />还没有卡片？</span>
                <button type="button" className="home-card-link" onClick={() => setGenOpen(true)}>从笔记生成</button>
              </div>
              <div className="ui-muted">闪卡适合记「一个点」：定义、易错点、适用条件。太长的问题拆成两张卡。</div>
              <div className="ui-row" style={{ marginTop: 4 }}>
                <Btn size="sm" variant="ghost" onClick={() => setAddOpen(true)} icon={<Plus size={12} />}>手写一张</Btn>
                <Btn size="sm" variant="ghost" onClick={() => setGenOpen(true)} icon={<Wand2 size={12} />}>AI 生成</Btn>
              </div>
            </div>
          </div>
        </div>
      )
    }
    if (!current) return <div className="ui-muted">正在恢复复习队列…</div>
    return (
      <div className="review-stage">
        <div className="review-progress">
          <span>{idx + 1} / {queue.length}</span>
          <div className="review-bar"><span style={{ width: `${((idx + (flipped ? 0.5 : 0)) / queue.length) * 100}%` }} /></div>
          {interleave ? <span className="review-interleave">交错</span> : null}
          <span>{deckLabel}</span>
          <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => { setQueue([]); setDone(false); }}>退出</button>
        </div>

        <ReflectCard
          card={current}
          flipped={flipped}
          onFlip={() => setFlipped((f) => !f)}
          front={<MathText text={current.front} />}
          back={<Markdown text={current.back} />}
          tags={current.tags || []}
          noteAction={current.notePath ? (
            <button
              type="button"
              className="ui-btn ui-btn-text ui-btn-sm"
              onClick={(e) => { e.stopPropagation(); onNavigate?.('vault', { path: current.notePath }) }}
            >
              原文：{noteTitle(current.notePath)}
            </button>
          ) : null}
          hintFront="点击卡片或按空格翻面"
          hintBack="根据真实感受评分，不用猜“正确答案”"
        />

        <div className="grade-row">
          {GRADES.map((g) => (
            <button
              key={g.value}
              type="button"
              className="grade-btn"
              data-tone={g.tone}
              disabled={!flipped || grading}
              onClick={() => grade(g.value)}
              style={{ opacity: flipped ? 1 : 0.45 }}
            >
              <b>{g.label}</b>
              <span>{g.key} · {previewInterval(current.srs, g.value)}</span>
            </button>
          ))}
        </div>
        <div className="ui-mono" style={{ textAlign: 'center', marginTop: 10 }}>空格翻面 · 1 忘记 · 2 困难 · 3 记得 · 4 轻松</div>
      </div>
    )
  }

  const wallCurrent = scoped[Math.min(wallIdx, Math.max(0, scoped.length - 1))]
  const wallStack = scoped.slice(wallIdx, wallIdx + 3)
  const goWall = (delta) => {
    setWallBack(false)
    setWallIdx((value) => Math.max(0, Math.min(scoped.length - 1, value + delta)))
  }

  const renderWall = () => (
    <div className="wall">
      <div className="ui-between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div className="serif-display" style={{ fontSize: 25, color: 'var(--ink-0)' }}>卡片墙</div>
          <div className="ui-muted">{scoped.length} 张 · 拖动或左右切换；点一下翻面。这里只看不评分。</div>
        </div>
        <div className="ui-row">
          <Btn size="sm" variant="ghost" onClick={() => setWallIdx(scoped.length ? Math.floor(Math.random() * scoped.length) : 0)} icon={<Sparkles size={12} />}>随机抽一张</Btn>
          <Btn size="sm" variant="primary" onClick={() => startReviewFor(dueCards)} disabled={!dueCards.length} icon={<ArrowRight size={12} />}>去复习</Btn>
        </div>
      </div>

      {scoped.length ? (
        <>
          <div className="wall-stage" aria-label="卡片展示">
            {wallStack.map((card, layer) => {
              const isTop = layer === 0
              return (
                <motion.div
                  key={card.id}
                  className={`wall-card is-layer-${layer}${wallBack && isTop ? ' is-back' : ''}`}
                  style={{ zIndex: 3 - layer }}
                  drag={isTop ? 'x' : false}
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={0.24}
                  onDragEnd={isTop ? (_, info) => {
                    if (info.offset.x < -80) goWall(1)
                    else if (info.offset.x > 80) goWall(-1)
                  } : undefined}
                  onClick={isTop ? () => setWallBack((value) => !value) : undefined}
                  whileTap={isTop ? { scale: 0.985 } : undefined}
                >
                  <div className="wall-card-inner">
                    <span className="wall-tag">{wallBack ? 'BACK' : 'FRONT'}</span>
                    <div className="wall-text">
                      {wallBack
                        ? <Markdown text={String(card.back || '')} />
                        : <><MathText text={card.front || ''} />{card.notePath ? <small>{noteTitle(card.notePath)}</small> : null}</>}
                    </div>
                    <span className="wall-hint">{isTop ? (wallBack ? '点一下回到正面' : '点一下翻面 · 左右拖动换卡') : ''}</span>
                  </div>
                </motion.div>
              )
            })}
            {!wallCurrent ? <div className="wall-empty">这一组还没有卡片。</div> : null}
          </div>

          <div className="wall-controls">
            <button type="button" onClick={() => goWall(-1)} disabled={wallIdx <= 0}>上一张</button>
            <span className="ui-mono">{scoped.length ? `${Math.min(wallIdx + 1, scoped.length)} / ${scoped.length}` : '0 / 0'}</span>
            <button type="button" onClick={() => setWallBack((value) => !value)}>翻面</button>
            <button type="button" onClick={() => goWall(1)} disabled={wallIdx >= scoped.length - 1}>下一张</button>
          </div>

          <div className="wall-grid" aria-label="卡片墙缩略">
            {scoped.slice(0, visibleCount).map((card, index) => (
              <button
                key={card.id}
                type="button"
                className={`wall-tile${index === wallIdx ? ' is-on' : ''}`}
                onClick={() => { setWallIdx(index); setWallBack(false) }}
                title="点开这张卡"
              >
                <span className="wall-tile-peel" aria-hidden="true" />
                <b><MathText text={card.front || ''} /></b>
                <small>{card.notePath ? noteTitle(card.notePath) : (card.tags || []).slice(0, 2).join(' · ') || '无标签'}</small>
                <em>{isDue(card) ? '待复习' : dueLabel(card)}</em>
              </button>
            ))}
          </div>
          {scoped.length > visibleCount ? (
            <div className="ui-row" style={{ justifyContent: 'center', padding: 10 }}>
              <Btn size="sm" variant="ghost" onClick={() => setVisibleCount((count) => count + 80)}>再显示 80 张</Btn>
            </div>
          ) : null}
        </>
      ) : (
        <EmptyState icon={<Layers size={22} />} title="墙还是空的" desc="从笔记生成一组卡，或手写第一张；它们会出现在这面墙上。" />
      )}
    </div>
  )

  const renderLibrary = () => (
    <div>
      <div className="ui-between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div className="serif-display" style={{ fontSize: 25, color: 'var(--ink-0)' }}>{deckLabel}</div>
          <div className="ui-muted">{scoped.length} 张卡片 · {dueCards.length} 张今天建议复习</div>
        </div>
        <div className="ui-row" style={{ flexWrap: 'wrap' }}>
          <Btn size="sm" variant="ghost" onClick={() => startReviewFor(dueCards)} disabled={!dueCards.length} icon={<ArrowRight size={12} />}>复习这组</Btn>
          <Btn size="sm" variant="ghost" onClick={() => setGenOpen(true)} icon={<Wand2 size={12} />}>AI 生成</Btn>
          <Btn size="sm" variant="primary" onClick={() => { resetForm(); setForm((f) => ({ ...f, notePath: deck.type === 'note' ? deck.value : '' })); setAddOpen(true) }} icon={<Plus size={12} />}>新建卡片</Btn>
        </div>
      </div>
      {scoped.length ? (
        <div className="card-library">
          {scoped.slice(0, visibleCount).map((c) => (
            <div key={c.id} className="lib-row">
              <div className="lib-main">
                <div className="lib-front"><MathText text={c.front} /></div>
                <div className="lib-meta">
                  {c.notePath && <button type="button" className="ui-btn ui-btn-text ui-btn-sm" style={{ padding: 0, height: 'auto' }} onClick={() => onNavigate?.('vault', { path: c.notePath })}>{noteTitle(c.notePath)}</button>}
                  {(c.tags || []).map((t) => <Tag key={t}>#{t}</Tag>)}
                  <span>复习 {c.srs?.reps || 0} 次</span>
                </div>
              </div>
              <span className="lib-due">{isDue(c) ? '待复习' : dueLabel(c)}</span>
              <IconBtn label="编辑" onClick={() => setEditCard({ ...c, tags: (c.tags || []).join(', ') })}><Pencil size={13} /></IconBtn>
              <IconBtn label="删除" onClick={() => setDeleteTarget(c)}><Trash2 size={13} /></IconBtn>
            </div>
          ))}
          {scoped.length > visibleCount ? (
            <div className="ui-row" style={{ justifyContent: 'center', padding: 10 }}>
              <Btn size="sm" variant="ghost" onClick={() => setVisibleCount((count) => count + 80)}>再显示 80 张（还剩 {scoped.length - visibleCount} 张）</Btn>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState
          icon={<Layers size={22} />}
          title={query ? '没有匹配的卡片' : '这里还没有卡片'}
          desc={query ? '换个关键词，或切换左侧的卡片组。' : '可以从一篇笔记生成，也可以手写一张。'}
          actions={(
            <>
              <Btn variant="primary" onClick={() => setGenOpen(true)} icon={<Wand2 size={13} />}>从笔记生成</Btn>
              <Btn variant="ghost" onClick={() => setAddOpen(true)} icon={<Plus size={13} />}>手写一张</Btn>
            </>
          )}
        />
      )}
    </div>
  )

  return (
    <div className="cards-view">
      <aside className="vault-col deck-panel">
        <div className="vault-col-head">
          <div className="vault-col-title">
            <span className="vault-name" style={{ fontSize: 15 }}>闪卡</span>
            <span className="vault-sub">{cards.stats.total} 张</span>
          </div>
          <div className="vault-search">
            <Search size={13} />
            <input className="ui-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索卡片…" />
          </div>
        </div>
        <div className="deck-list">
          <button type="button" className={`deck-item${deck.type === 'all' ? ' is-on' : ''}`} onClick={() => setDeck({ type: 'all', value: '' })}>
            <Layers size={13} /> 全部卡片 <span className="deck-count">{cards.stats.total}</span>
          </button>
          <button type="button" className="deck-item" onClick={() => startReviewFor(cards.items.filter((c) => isDue(c)))}>
            <CalendarCheck size={13} /> 今天待复习 <span className="deck-count">{cards.stats.due}</span>
          </button>
          <div className="ui-divider" style={{ margin: '10px 4px 6px' }}>按笔记</div>
          {decks.notes.map(([path, count]) => (
            <button key={path} type="button" className={`deck-item${deck.type === 'note' && deck.value === path ? ' is-on' : ''}`} onClick={() => setDeck({ type: 'note', value: path })}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{noteTitle(path)}</span>
              <span className="deck-count">{count}</span>
            </button>
          ))}
          {decks.tags.length > 0 && <div className="ui-divider" style={{ margin: '10px 4px 6px' }}>按标签</div>}
          {decks.tags.map(([tag, count]) => (
            <button key={tag} type="button" className={`deck-item${deck.type === 'tag' && deck.value === tag ? ' is-on' : ''}`} onClick={() => setDeck({ type: 'tag', value: tag })}>
              <span>#{tag}</span><span className="deck-count">{count}</span>
            </button>
          ))}
        </div>
      </aside>

      <section className="cards-main">
        <SessionOrigin kinds={['card']} onNavigate={onNavigate} />
        <LoopStrip current="cards" onNavigate={onNavigate} className="loop-compact" />
        <div className="ui-between" style={{ padding: '2px 4px 12px', flexWrap: 'wrap', gap: 10 }}>
          <div className="ui-row">
            <PillNav
              id="cards-tabs"
              options={[{ id: 'review', label: '复习' }, { id: 'wall', label: '卡片墙' }, { id: 'library', label: '卡片库' }]}
              value={tab}
              onChange={(next) => setTab(next)}
            />
            <span className="ui-mono">{offline ? '本地降级模式' : `${cards.stats.due} 张待复习`}</span>
          </div>
          <div className="ui-row">
            <Btn size="sm" variant="ghost" onClick={() => startReviewFor(cards.items.filter((c) => isDue(c)))} disabled={!cards.stats.due} icon={<CalendarCheck size={12} />}>今日复习</Btn>
          </div>
        </div>
        <div className="cards-scroll">
          <div style={{ maxWidth: 1000, margin: '0 auto' }}>
            {tab === 'review' ? renderReview() : tab === 'wall' ? renderWall() : renderLibrary()}
          </div>
        </div>
      </section>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="新建闪卡"
        subtitle="正面只问一个点；背面 1–3 句。"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setAddOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={submitAdd} disabled={!form.front.trim() || !form.back.trim()}>保存卡片</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field"><span className="ui-field-label">正面（问题）</span><textarea className="ui-textarea" rows={2} value={form.front} onChange={(e) => setForm({ ...form, front: e.target.value })} autoFocus /></div>
          <div className="ui-field"><span className="ui-field-label">背面（答案）</span><textarea className="ui-textarea" rows={4} value={form.back} onChange={(e) => setForm({ ...form, back: e.target.value })} /></div>
          <div className="form-grid">
            <div className="ui-field"><span className="ui-field-label">标签</span><input className="ui-input" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="用逗号分隔" /></div>
            <div className="ui-field">
              <span className="ui-field-label">关联笔记</span>
              <select className="ui-select" value={form.notePath} onChange={(e) => setForm({ ...form, notePath: e.target.value })}>
                <option value="">不关联</option>
                {notes.map((n) => <option key={n.path} value={n.path}>{n.title}</option>)}
              </select>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(editCard)}
        onClose={() => setEditCard(null)}
        title="编辑卡片"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setEditCard(null)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={submitEdit}>保存</Btn>
          </>
        )}
      >
        {editCard && (
          <div className="ui-stack">
            <div className="ui-field"><span className="ui-field-label">正面</span><textarea className="ui-textarea" rows={2} value={editCard.front} onChange={(e) => setEditCard({ ...editCard, front: e.target.value })} /></div>
            <div className="ui-field"><span className="ui-field-label">背面</span><textarea className="ui-textarea" rows={4} value={editCard.back} onChange={(e) => setEditCard({ ...editCard, back: e.target.value })} /></div>
            <div className="form-grid">
              <div className="ui-field"><span className="ui-field-label">标签</span><input className="ui-input" value={editCard.tags} onChange={(e) => setEditCard({ ...editCard, tags: e.target.value })} /></div>
              <div className="ui-field">
                <span className="ui-field-label">关联笔记</span>
                <select className="ui-select" value={editCard.notePath || ''} onChange={(e) => setEditCard({ ...editCard, notePath: e.target.value })}>
                  <option value="">不关联</option>
                  {notes.map((n) => <option key={n.path} value={n.path}>{n.title}</option>)}
                </select>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除这张闪卡？"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>取消</Btn>
            <Btn variant="danger" size="sm" onClick={async () => { await deleteCard(deleteTarget.id); setDeleteTarget(null); showToast('已删除', 'success') }}>删除</Btn>
          </>
        )}
      >
        <div className="ui-muted"><MathText text={deleteTarget?.front} /></div>
      </Modal>

      <Modal
        open={genOpen}
        onClose={() => { setGenOpen(false); setGenCards([]) }}
        title="从笔记生成闪卡"
        subtitle="AI 会读取笔记内容，拆成最小问答卡；生成后先预览，再入库。"
        width={620}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => { setGenOpen(false); setGenCards([]) }}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={saveGenerated} disabled={genBusy || !genCards.length}>加入 {genCards.length} 张</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="form-grid">
            <div className="ui-field span-2">
              <span className="ui-field-label">选择笔记</span>
              <select className="ui-select" value={genNote} onChange={(e) => setGenNote(e.target.value)}>
                <option value="">选择一篇笔记…</option>
                {notes.map((n) => <option key={n.path} value={n.path}>{n.title}</option>)}
              </select>
            </div>
            <div className="ui-field">
              <span className="ui-field-label">生成数量</span>
              <select className="ui-select" value={genCount} onChange={(e) => setGenCount(Number(e.target.value))}>
                {[4, 6, 8, 10].map((n) => <option key={n} value={n}>{n} 张</option>)}
              </select>
            </div>
            <div className="ui-field" style={{ justifyContent: 'flex-end' }}>
              <Btn variant="ghost" onClick={generate} disabled={genBusy || !genNote} icon={genBusy ? <Spinner size={12} /> : <Wand2 size={12} />}>{genBusy ? '生成中…' : '生成'}</Btn>
            </div>
          </div>
          {genCards.length > 0 && (
            <div className="ui-stack" style={{ maxHeight: 360, overflowY: 'auto' }}>
              {genCards.map((c, i) => (
                <div key={i} className="ui-card" style={{ padding: 12 }}>
                  <div className="ui-row" style={{ alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}><MathText text={c.front} /></div>
                      <div className="ui-muted"><MathText text={c.back} /></div>
                    </div>
                    <IconBtn label="移除" onClick={() => setGenCards((list) => list.filter((_, idx2) => idx2 !== i))}><X size={13} /></IconBtn>
                  </div>
                </div>
              ))}
            </div>
          )}
          {!canChat && <div className="result-line err">还没有接入模型；请先到设置里配置 API。</div>}
        </div>
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}