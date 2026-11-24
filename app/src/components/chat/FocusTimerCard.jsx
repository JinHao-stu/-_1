import React, { useEffect, useSyncExternalStore } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Maximize2, Pause, Play, RotateCcw, Timer } from 'lucide-react'
import Counter from '../bits/comp/Counter.jsx'
import { focusTimer } from '../../lib/focus-timer.js'

const PRESETS = [15, 25, 45]

export default function FocusTimerCard({ tool, onOpenFull, className = '' }) {
  const state = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)
  const reduce = useReducedMotion()
  const task = String(tool?.task || state.task || '').trim()
  const mm = String(Math.floor(state.remaining / 60)).padStart(2, '0')
  const ss = String(state.remaining % 60).padStart(2, '0')

  useEffect(() => {
    if (tool?.task) focusTimer.setTask(tool.task)
    if (tool?.minutes && !state.running && state.remaining === state.total) focusTimer.reset(tool.minutes)
  }, [tool?.task, tool?.minutes])

  return (
    <motion.section
      className={`focus-card ${state.running ? 'is-running' : ''} ${state.done ? 'is-done' : ''} ${className}`.trim()}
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
          <span className="focus-state">{state.done ? '完成' : state.running ? '专注中' : '待开始'}</span>
        </div>
        <div className="focus-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(state.pct)}>
          <span className="focus-fill" style={{ width: `${state.pct}%` }} />
        </div>
        <div className="focus-controls">
          <button
            type="button"
            className="focus-btn is-primary"
            onClick={() => {
              if (state.done) focusTimer.start(state.minutes)
              else if (state.running) focusTimer.pause()
              else if (state.remaining < state.total) focusTimer.resume()
              else focusTimer.start(state.minutes)
            }}
          >
            {state.done ? <RotateCcw size={12} /> : state.running ? <Pause size={12} /> : <Play size={12} />}
            {state.done ? '再来一轮' : state.running ? '暂停' : state.remaining < state.total ? '继续' : '开始'}
          </button>
          <button
            type="button"
            className="focus-btn"
            onClick={() => focusTimer.reset(state.minutes)}
          >
            <RotateCcw size={12} /> 重置
          </button>
          <span className="focus-spacer" />
          {PRESETS.map((value) => (
            <button
              key={value}
              type="button"
              className={`focus-preset${state.minutes === value ? ' is-on' : ''}`.trim()}
              onClick={() => focusTimer.start(value)}
            >
              {value} 分
            </button>
          ))}
        </div>
      </div>

      <div className="focus-note">
        {state.done
          ? '计时结束。右下角的专注助手会主动考你一道题；也可以继续把成果写进笔记或闪卡。'
          : '计时跨页面持续，暂停不会扣分，也不会生成打卡数据。'}
      </div>
    </motion.section>
  )
}