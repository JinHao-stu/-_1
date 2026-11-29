import React, { useEffect, useMemo, useRef, useState } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion'
import './kit.css'

const THRESHOLD = 110

function DeckCard({ card, index, top, onFling, reduce }) {
  const x = useMotionValue(0)
  const rotate = useTransform(x, [-260, 0, 260], [-16, 0, 16])
  const saveOpacity = useTransform(x, [20, THRESHOLD], [0, 1])
  const skipOpacity = useTransform(x, [-THRESHOLD, -20], [1, 0])
  const [dragging, setDragging] = useState(false)
  const busyRef = useRef(false)

  useEffect(() => {
    if (!top) { x.set(0); busyRef.current = false }
  }, [top, x])

  const springBack = () => {
    animate(x, 0, { type: 'spring', stiffness: 280, damping: 16 })
  }

  const fling = (dir, velocity = 0) => {
    if (busyRef.current) return
    busyRef.current = true
    animate(x, dir * Math.max(520, Math.abs(velocity) * 0.4), { duration: 0.34, ease: [0.34, 0.72, 0.3, 1] }).then(() => {
      onFling?.(card, dir)
    })
  }

  const depth = Math.max(0, index)
  return (
    <motion.article
      className="mk-deck-card"
      style={{
        x: top ? x : 0,
        rotate: top ? rotate : 0,
        zIndex: 40 - index,
        scale: reduce ? 1 : Math.max(0.86, 1 - depth * 0.055),
        y: reduce ? 0 : depth * 14,
        opacity: depth > 4 ? 0 : 1,
        filter: depth ? `brightness(${Math.max(0.5, 1 - depth * 0.12)})` : 'none',
        pointerEvents: top ? 'auto' : 'none',
      }}
      drag={top ? 'x' : false}
      dragElastic={0.9}
      dragMomentum={false}
      onDragStart={() => setDragging(true)}
      onDragEnd={(event, info) => {
        setDragging(false)
        const dx = info.offset.x
        const vx = info.velocity.x
        if (dx > THRESHOLD || vx > 700) fling(1, vx)
        else if (dx < -THRESHOLD || vx < -700) fling(-1, vx)
        else springBack()
      }}
      transition={{ type: 'spring', stiffness: 900, damping: 50 }}
      aria-label={`${card.title || '卡片'}，可左右滑动`}
    >
      <div className="mk-deck-cover" aria-hidden="true" />
      <div className="mk-deck-body">
        <div className="mk-deck-title"><b>{card.title || '未命名卡片'}</b>{card.metaRight ? <span>{card.metaRight}</span> : null}</div>
        {card.meta ? <div className="mk-deck-meta">{card.meta}</div> : null}
        {card.tags?.length ? (
          <div className="mk-deck-tags">
            {card.tags.slice(0, 4).map((tag) => <span key={tag}>{tag}</span>)}
          </div>
        ) : null}
        {card.body ? <p style={{ margin: '8px 0 0', color: 'var(--mk-text-2)', fontSize: 11.5, lineHeight: 1.55 }}>{card.body}</p> : null}
      </div>
      <motion.span className="mk-deck-stamp save" style={{ opacity: saveOpacity }} aria-hidden="true">记住</motion.span>
      <motion.span className="mk-deck-stamp skip" style={{ opacity: skipOpacity }} aria-hidden="true">跳过</motion.span>
    </motion.article>
  )
}

/**
 * SwipeDeck · 移植自 designbookmark swipe-deck
 * 顶卡跟手（900/50），松手回位（280/16），超过 110px 或速度 > 700 飞出；
 * 后卡随进度上浮。用于今日复习 / 闪卡展示栏。
 */
export default function SwipeDeck({
  cards = [],
  onSwipe,
  emptyLabel = '今天没有到期卡片',
  className = '',
}) {
  const reduce = useReducedMotion()
  const [order, setOrder] = useState(() => cards.map((c) => c.id))
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const cardKey = cards.map((c) => c.id).join('|')

  useEffect(() => {
    setOrder((prev) => {
      const ids = cards.map((c) => c.id)
      const kept = prev.filter((id) => ids.includes(id))
      const added = ids.filter((id) => !kept.includes(id))
      const next = [...kept, ...added]
      if (next.length === prev.length && next.every((id, index) => id === prev[index])) return prev
      return next
    })
    // 只跟随 id 列表，不跟随每次 render 新建的数组引用。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardKey])

  const visible = order.map((id) => byId.get(id)).filter(Boolean).slice(0, 5)
  if (!visible.length) return <div className={`mk-root mk-deck-empty ${className}`.trim()}>{emptyLabel}</div>

  const onFling = (card, dir) => {
    setOrder((prev) => {
      const rest = prev.filter((id) => id !== card.id)
      return cards.some((c) => c.id === card.id) ? [...rest, card.id] : rest
    })
    onSwipe?.(card, dir)
  }

  return (
    <div
      className={`mk-root mk-deck-wrap ${className}`.trim()}
      tabIndex={0}
      onKeyDown={(event) => {
        if (!visible[0]) return
        if (event.key === 'ArrowLeft') { event.preventDefault(); onFling(visible[0], -1) }
        if (event.key === 'ArrowRight') { event.preventDefault(); onFling(visible[0], 1) }
      }}
      aria-label="闪卡展示栏，可左右滑动或按方向键"
    >
      <div className="mk-deck">
        {visible.map((card, index) => (
          <DeckCard
            key={card.id}
            card={card}
            index={index}
            top={index === 0}
            onFling={onFling}
            reduce={reduce}
          />
        ))}
      </div>
    </div>
  )
}