import React, { useSyncExternalStore } from 'react'
import { Pause, Play, Timer, X } from 'lucide-react'
import { focusTimer } from '../../lib/focus-timer.js'
import { removeScoped } from '../../lib/owner-scope.js'

function mmss(seconds) {
  const value = Math.max(0, Number(seconds) || 0)
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

// 承诺 / 严格档下的专注条：随时可暂停、可退出；未完成不羞辱、不扣分。
export default function FocusBar() {
  const state = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)
  const visible = state.running || (state.remaining > 0 && state.remaining < state.total)
  if (!visible) return null
  const exit = () => {
    focusTimer.pause()
    focusTimer.reset(state.minutes)
    try { removeScoped('coisle.commitment.active') } catch { /* ignore */ }
  }
  return (
    <div className={`agent-focus-bar${state.running ? ' is-running' : ''}`} role="status" aria-live="polite">
      <span className="agent-focus-icon"><Timer size={13} /></span>
      <span className="agent-focus-copy">
        <b>{state.done ? '这一段专注完成了' : state.running ? '专注中' : '已暂停'}</b>
        <small>{state.task || '当前专注任务'}</small>
      </span>
      <span className="agent-focus-clock ui-mono">{mmss(state.remaining)}</span>
      <span className="agent-focus-progress" aria-hidden="true"><i style={{ width: `${Math.round(state.pct)}%` }} /></span>
      <button
        type="button"
        className="agent-focus-btn"
        onClick={() => (state.running ? focusTimer.pause() : focusTimer.resume())}
        aria-label={state.running ? '暂停专注' : '继续专注'}
      >
        {state.running ? <Pause size={12} /> : <Play size={12} />}
      </button>
      <button type="button" className="agent-focus-exit" onClick={exit}>
        <X size={12} /> 退出
      </button>
    </div>
  )
}