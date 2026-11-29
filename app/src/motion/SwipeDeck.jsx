import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useMotionValue, useSpring, useTransform } from 'framer-motion'
import { SPRINGS } from './springs.js'
import './motion.css'

// 闪卡展示栏：可拖拽的卡片堆。
// 手感来自 designbookmark `swipe-deck`：卡跟着指针走、绕抓取点倾斜，
// 后面的卡随进度"抬起来"，甩得够远/够快就飞出去并回收。
// 在这里它不只是展示：右滑 = 记得，左滑 = 还没，直接把复习结果记进去。
const THRESHOLD = 110
const VELOCITY = 620

export default function SwipeDeck({ items = [], onSwipe, onOpen, renderCard, emptyHint, skin = 'paper' }) {
  const [leaving, setLeaving] = useState(null)
  const [index, setIndex] = useState(0)
  const cards = useMemo(() => items.slice(index, index + 3), [items, index])

  useEffect(() => { setIndex(0) }, [items])

  const top = cards[0]
  const x = useMotionValue(0)
  const sx = useSpring(x, SPRINGS.follow)
  const rotate = useTransform(x, [-220, 0, 220], [-14, 0, 14])
  const saveOpacity = useTransform(x, [24, 120], [0, 1])
  const skipOpacity = useTransform(x, [-120, -24], [1, 0])
  const progress = useTransform(x, [-THRESHOLD, 0, THRESHOLD], [1, 0, 1])
  const behindScale = useTransform(progress, [0, 1], [1, 0.06])

  const busyRef = useRef(false)

  const commit = useCallback((dir) => {
    if (!top || busyRef.current) return
    busyRef.current = true
    setLeaving({ card: top, dir })
    onSwipe?.(top, dir)
    window.setTimeout(() => {
      setLeaving(null)
      setIndex((i) => i + 1)
      x.set(0)
      busyRef.current = false
    }, 220)
  }, [onSwipe, top, x])

  if (!top) {
    return (
      <div className="coisle-deck-empty">
        <span>{emptyHint || '这一组已经过完了'}</span>
      </div>
    )
  }

  return (
    <div className="coisle-deck" role="group" aria-label="闪卡展示栏">
      <div className="coisle-deck-stack">
        {cards.slice(1).reverse().map((card, ri) => {
          const depth = cards.length - 1 - ri
          return (
            <div
              key={card.id}
              className={`coisle-deck-card is-behind is-skin-${skin}`}
              style={{
                transform: `translateY(${depth * -10}px) scale(${1 - depth * 0.045})`,
                opacity: 1 - depth * 0.25,
                zIndex: 1,
              }}
              aria-hidden="true"
            >
              {renderCard?.(card, { behind: true })}
            </div>
          )
        })}

        <AnimatePresence>
          {leaving && (
            <motion.div
              key={`leave-${leaving.card.id}`}
              className={`coisle-deck-card is-skin-${skin}`}
              style={{ zIndex: 5 }}
              initial={{ x: x.get(), rotate: rotate.get(), opacity: 1 }}
              animate={{ x: leaving.dir > 0 ? 620 : -620, rotate: leaving.dir > 0 ? 18 : -18, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 70, damping: 17 }}
            >
              {renderCard?.(leaving.card, {})}
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div
          key={top.id}
          className={`coisle-deck-card is-top is-skin-${skin}`}
          style={{ x: sx, rotate, zIndex: 6 }}
          drag="x"
          dragElastic={0.85}
          dragConstraints={{ left: 0, right: 0 }}
          dragMomentum={false}
          onDragEnd={(_, info) => {
            const far = Math.abs(info.offset.x) > THRESHOLD
            const fast = Math.abs(info.velocity.x) > VELOCITY
            if (far || fast) commit(Math.sign(info.offset.x || info.velocity.x))
          }}
          onTap={() => onOpen?.(top)}
          whileTap={{ cursor: 'grabbing' }}
          role="button"
          tabIndex={0}
          aria-label="闪卡，左右拖动来评分，点击打开"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') commit(1)
            if (e.key === 'ArrowLeft') commit(-1)
            if (e.key === 'Enter') onOpen?.(top)
          }}
        >
          {renderCard?.(top, {})}
          <motion.span className="coisle-deck-stamp is-save" style={{ opacity: saveOpacity }} aria-hidden="true">记得</motion.span>
          <motion.span className="coisle-deck-stamp is-skip" style={{ opacity: skipOpacity }} aria-hidden="true">还没</motion.span>
        </motion.div>
      </div>

      <div className="coisle-deck-foot">
        <button type="button" className="coisle-deck-btn is-skip" onClick={() => commit(-1)}>还没</button>
        <span className="coisle-deck-count">{index + 1} / {items.length}</span>
        <button type="button" className="coisle-deck-btn is-save" onClick={() => commit(1)}>记得</button>
      </div>
      <div className="coisle-deck-hint">左右拖动评分 · 点卡片打开这一张</div>
    </div>
  )
}