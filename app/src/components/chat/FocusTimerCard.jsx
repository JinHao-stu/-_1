import React, { useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Maximize2, Pause, Play, RotateCcw, Timer } from 'lucide-react'
import Counter from '../bits/comp/Counter.jsx'

const PRESETS = [15, 25, 45]

// 对话内嵌的专注计时：只在本机运行，不打卡、不上报、不制造连续天数。
export default function FocusTimerCard({ tool, onOpenFull, className = '' }) {
  const initial = Math.max(5, Math.min(90, Number(tool?.minutes) || 25))
  const [minutes, setMinutes] = useState(initial)
  const [left, setLeft] = useState(initial * 60)
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(false)
  const tick = useRef(null)
  const reduce = useReducedMotion()

  useEffect(() => () => { if (tick.current) clearInterval(tick.current) }, [])

  useEffect(() => {
    if (!running) {
      if (tick.current) clearInterval(tick.current)
      return undefined
    }
    tick.current = setInterval(() => {
      setLeft((value) => {
        if (value <= 1) {
          clearInterval(tick.current)
          setRunning(false)
          setDone(true)
          return 0
        }
        return value - 1
      })
    }, 1000)
    return () => clearInterval(tick.current)
  }, [running])

  const total = Math.max(1, minutes * 60)
  const pct = useMemo(() => Math.min(100, Math.max(0, ((total - left) / total) * 100)), [left, total])
  const mm = String(Math.floor(left / 60)).padStart(2, '0')
  const ss = String(left % 60).padStart(2, '0')
  const task = String(tool?.task || '').trim()

  const choose = (value) => {
    setRunning(false)
    setDone(false)
    setMinutes(value)
    setLeft(value * 60)
  }

  return (
    <motion.section
      className={`focus-card ${running ? 'is-running' : ''} ${done ? 'is-done' : ''} ${className}`.trim()}
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      aria-label="专注计时"
    >
      <header className="focus-head">
        <span className="focus-kicker"><Timer size={13} /> 专注计时</span>
        {task ? <span className="focus-task" title={task}>{task}</span> : null}
        <span className="focus-spacer" />
        {onOpenFull ? (
          <button type="button" className="focus-link" onClick={onOpenFull}>
            <Maximize2 size={11} /> 完整计时器
          </button>
        ) : null}
      </header>

      <div className="focus-body">
        <div className="focus-time" aria-live="polite">
          <span className="focus-clock timer-counter">
            <Counter value={Number(mm)} minDigits={2} direction="down" duration={0.34} fade={0.22} motionBlur={false} />
            <span className="timer-colon">:</span>
            <Counter value={Number(ss)} minDigits={2} direction="down" duration={0.34} fade={0.22} motionBlur={false} />
          </span>
          <span className="focus-state">{done ? '完成' : running ? '专注中' : '待开始'}</span>
        </div>
        <div className="focus-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
          <span className="focus-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="focus-controls">
          <button
            type="button"
            className="focus-btn is-primary"
            onClick={() => {
              if (done) { setDone(false); setLeft(total) }
              else setRunning((value) => !value)
            }}
          >
            {done ? <RotateCcw size={12} /> : running ? <Pause size={12} /> : <Play size={12} />}
            {done ? '再来一轮' : running ? '暂停' : '开始'}
          </button>
          <button
            type="button"
            className="focus-btn"
            onClick={() => { setRunning(false); setDone(false); setLeft(total) }}
          >
            <RotateCcw size={12} /> 重置
          </button>
          <span className="focus-spacer" />
          {PRESETS.map((value) => (
            <button
              key={value}
              type="button"
              className={`focus-preset${minutes === value ? ' is-on' : ''}`.trim()}
              onClick={() => choose(value)}
            >
              {value} 分
            </button>
          ))}
        </div>
      </div>

      <div className="focus-note">
        {done
          ? '计时结束。把成果写进笔记或做一次闪卡复习，会更容易留下。'
          : '计时只在本机运行；暂停不会扣分，也不会生成打卡数据。'}
      </div>
    </motion.section>
  )
}