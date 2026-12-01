import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { BellRing, Pause, Play, RotateCcw, Timer, Volume2 } from 'lucide-react'
import { focusTimer } from '../../lib/focus-timer.js'
import { unlockAlarm } from './alarm.js'
import { islandStore } from './island-store.js'

const WHEEL_MINUTES = [5, 10, 15, 20, 25, 30, 45, 50, 60, 90]
const QUICK = [15, 25, 45]
const ITEM_HEIGHT = 40

function pad(value) { return String(Math.max(0, Math.floor(Number(value) || 0))).padStart(2, '0') }

export default function TimerPane() {
  const timer = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)
  const island = useSyncExternalStore(islandStore.subscribe, islandStore.getSnapshot, islandStore.getSnapshot)
  const [selected, setSelected] = useState(() => (QUICK.includes(timer.minutes) ? timer.minutes : 25))
  const [task, setTask] = useState(timer.task || '')
  const wheelRef = useRef(null)
  const idlePreview = !timer.running && !timer.done && timer.remaining === timer.total && selected !== timer.minutes
  const shownSeconds = idlePreview ? selected * 60 : timer.remaining
  const mm = Math.floor(shownSeconds / 60)
  const ss = shownSeconds % 60
  const pct = idlePreview ? 0 : Math.round(Number(timer.pct) || 0)
  const running = timer.running
  const done = timer.done || timer.remaining <= 0
  const endAt = running ? new Date(Date.now() + timer.remaining * 1000) : null

  useEffect(() => { setTask(timer.task || '') }, [timer.task])

  useEffect(() => {
    const index = Math.max(0, WHEEL_MINUTES.indexOf(selected))
    const el = wheelRef.current
    if (el) el.scrollTop = index * ITEM_HEIGHT
  }, [selected])

  const start = () => {
    unlockAlarm()
    islandStore.markVisible()
    if (done) focusTimer.start(selected)
    else if (timer.remaining < timer.total) focusTimer.resume()
    else focusTimer.start(selected)
  }

  const reset = () => focusTimer.reset(selected)

  const onWheelScroll = () => {
    const el = wheelRef.current
    if (!el) return
    const index = Math.max(0, Math.min(WHEEL_MINUTES.length - 1, Math.round(el.scrollTop / ITEM_HEIGHT)))
    const value = WHEEL_MINUTES[index]
    if (value && value !== selected) setSelected(value)
  }

  const saveTask = () => {
    const value = String(task || '').trim().slice(0, 120)
    if (value !== (timer.task || '')) focusTimer.setTask(value)
  }

  const ringText = useMemo(() => {
    if (island.ringing) return '时间到 · 闹钟响铃中'
    if (done) return '上一轮已完成'
    if (running) return '专注中'
    return '准备开始'
  }, [island.ringing, done, running])

  return (
    <div className="island-pane island-timer-pane">
      <div className="island-timer-head">
        <div>
          <div className="ui-mono island-kicker">FOCUS · 计时</div>
          <b className="island-timer-state">{ringText}</b>
        </div>
        <div className="island-timer-quick">
          {QUICK.map((value) => (
            <button
              key={value}
              type="button"
              className={selected === value ? 'is-on' : ''}
              onClick={() => { setSelected(value); focusTimer.reset(value) }}
            >
              {value}m
            </button>
          ))}
        </div>
      </div>

      <div className="island-timer-main">
        <div className="island-timer-dial" style={{ '--pct': `${pct}%` }}>
          <div className="island-timer-dial-inner">
            <span className="island-timer-sun" aria-hidden="true">◐</span>
            <span className="island-timer-big">{pad(mm)}:{pad(ss)}</span>
            <span className="island-timer-label">{done ? '本轮已完成' : running ? '专注中' : '剩余时间'}</span>
          </div>
        </div>
        <div className="island-wheel-wrap" aria-label="选择专注时长">
          <div className="island-wheel-mask" aria-hidden="true" />
          <div className="island-wheel" ref={wheelRef} onScroll={onWheelScroll} role="listbox" aria-label="专注时长（分钟）">
            <div className="island-wheel-pad" aria-hidden="true" />
            {WHEEL_MINUTES.map((value) => (
              <button
                key={value}
                type="button"
                role="option"
                aria-selected={selected === value}
                className={`island-wheel-item${selected === value ? ' is-on' : ''}`}
                onClick={() => { setSelected(value); focusTimer.reset(value); wheelRef.current?.scrollTo({ top: WHEEL_MINUTES.indexOf(value) * ITEM_HEIGHT, behavior: 'smooth' }) }}
              >
                {value}m
              </button>
            ))}
            <div className="island-wheel-pad" aria-hidden="true" />
          </div>
          <span className="ui-mono island-wheel-hint">分钟</span>
        </div>
      </div>

      <div className="island-timer-meta">
        {running && endAt ? <span>预计 {endAt.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })} 结束</span> : <span>可跨页面继续计时</span>}
        {island.ringing ? (
          <button type="button" className="island-ring-stop" onClick={() => islandStore.stopRing()}>
            <Volume2 size={12} /> 停止闹钟
          </button>
        ) : null}
      </div>

      <div className="island-timer-actions">
        {running ? (
          <button type="button" className="island-btn island-btn-primary" onClick={() => focusTimer.pause()}>
            <Pause size={14} /> 暂停
          </button>
        ) : (
          <button type="button" className="island-btn island-btn-primary" onClick={start}>
            {done ? <RotateCcw size={14} /> : <Play size={14} />} {done ? '再来一轮' : timer.remaining < timer.total ? '继续' : '开始'}
          </button>
        )}
        <button type="button" className="island-btn" onClick={reset}><RotateCcw size={13} /> 重置</button>
        <button
          type="button"
          className="island-btn island-btn-ghost"
          onClick={() => { unlockAlarm(); islandStore.ring('测试闹钟'); }}
          title="不等到计时结束，直接试听闹钟与岛体特效"
        >
          <BellRing size={13} /> 试听闹钟
        </button>
      </div>

      <label className="island-task-field">
        <Timer size={12} />
        <input
          value={task}
          onChange={(event) => setTask(event.target.value)}
          onBlur={saveTask}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveTask(); event.currentTarget.blur() } }}
          placeholder="这一轮在专注什么？（可留空）"
          aria-label="专注任务"
        />
      </label>
    </div>
  )
}