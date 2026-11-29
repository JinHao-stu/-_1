import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { AlarmClock, CalendarDays, Clock3, Timer } from 'lucide-react'
import { focusTimer } from '../../lib/focus-timer.js'
import { islandStore } from './island-store.js'

function pad(value) { return String(Math.max(0, Math.floor(Number(value) || 0))).padStart(2, '0') }

export default function ClockPane() {
  const island = useSyncExternalStore(islandStore.subscribe, islandStore.getSnapshot, islandStore.getSnapshot)
  const timer = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const nowDate = new Date(now)
  const time = `${pad(nowDate.getHours())}:${pad(nowDate.getMinutes())}:${pad(nowDate.getSeconds())}`
  const date = nowDate.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
  const zone = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '本地时区' } catch { return '本地时区' }
  })()
  const endAt = timer.running ? new Date(Date.now() + timer.remaining * 1000) : null
  return (
    <div className="island-pane island-clock-pane">
      <div className="island-clock-copy">
        <div className="ui-mono island-kicker"><Clock3 size={11} /> CLOCK · 时钟</div>
        <div className="island-clock-time">{time}</div>
        <div className="island-clock-date"><CalendarDays size={12} /> {date}</div>
        <div className="island-clock-zone ui-mono">{zone}</div>
      </div>
      <div className="island-clock-cards">
        <div className="island-clock-card">
          <span className="ui-mono"><Timer size={11} /> 计时</span>
          <b>{timer.running ? `${pad(Math.floor(timer.remaining / 60))}:${pad(timer.remaining % 60)}` : timer.done ? '已完成' : '未开始'}</b>
          <small>{endAt ? `预计 ${endAt.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })} 结束` : '在「计时」页开始一轮专注'}</small>
        </div>
        <div className="island-clock-card">
          <span className="ui-mono"><AlarmClock size={11} /> 久用提醒</span>
          <b>{island.longUse?.minutes || 0} 分钟</b>
          <small>{island.longUse?.reminder ? '该起身活动一下了' : `连续使用 ${island.longUse?.threshold || 45} 分钟会提醒`}</small>
        </div>
      </div>
      <p className="island-clock-foot">时钟与计时同一秒刷新；收起岛后仍然走时，到点会响铃并亮起岛体。</p>
    </div>
  )
}