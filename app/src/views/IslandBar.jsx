import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity, BellRing, BookOpen, Bot, ChartLine, ChevronDown, Clock3, FlaskConical, Music2, Plus,
  Settings2, ShieldCheck, Sparkles, Stethoscope, Timer, Upload, Volume2,
} from 'lucide-react'
import CoisleMark from '../components/CoisleMark.jsx'
import TimerPane from '../components/island/TimerPane.jsx'
import SoundPane from '../components/island/SoundPane.jsx'
import ClockPane from '../components/island/ClockPane.jsx'
import { islandStore } from '../components/island/island-store.js'
import { musicEngine } from '../components/island/music-engine.js'
import { ambientEngine } from '../components/island/ambient-engine.js'
import { unlockAlarm } from '../components/island/alarm.js'
import { focusTimer } from '../lib/focus-timer.js'
import '../components/island/island.css'

export const DEFAULT_AGENTS = [
  { id: 'general', name: '通用助手', icon: Sparkles, desc: '什么问题都可以开始' },
  { id: 'tutor', name: '苏格拉底导师', icon: Stethoscope, desc: '先诊断，再引导，不直接喂答案', instructions: '你是苏格拉底式导师。先判断用户卡在哪里，用 1–2 个最小问题引导；不要一次性给完整答案；在学生尝试后再给提示。' },
  { id: 'research', name: '文献研究员', icon: BookOpen, desc: '多库检索、证据分级、指出反例', instructions: '你是严谨的科研文献研究员。区分元数据、摘要、全文、定量核对与独立复现；不编造文献；主动指出反例、边界和证据不足。' },
  { id: 'critic', name: '同行审稿人', icon: ShieldCheck, desc: '反驳、找漏洞、要求证据', instructions: '你是严格的同行审稿人。优先指出论证漏洞、未说明假设、过度声明与不可复现之处；给出可执行的修改建议；语气专业不对人。' },
  { id: 'analyst', name: '数据科学家', icon: ChartLine, desc: '数据清洗、统计、可视化与实验', instructions: '你是数据分析师。先确认数据结构与假设，再给分析步骤；能给出可交互实验或图表时优先给出；明确统计结论的边界。' },
  { id: 'lab', name: '实验设计师', icon: FlaskConical, desc: '把抽象概念变成可操作实验', instructions: '你是交互实验设计师。尽量把概念变成可调参数、可预测、可验证的小实验；先让用户预测，再展示结果。' },
]

const TABS = [
  { id: 'timer', label: '计时', icon: Timer },
  { id: 'sound', label: '声音', icon: Music2 },
  { id: 'clock', label: '时钟', icon: Clock3 },
  { id: 'model', label: '模型', icon: Bot },
]

function pad(value) { return String(Math.max(0, Math.floor(Number(value) || 0))).padStart(2, '0') }

function Waveform({ live = true, count = 4 }) {
  return (
    <span className={`island-wave${live ? ' is-live' : ''}`} aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => <i key={index} style={{ animationDelay: `${index * 0.11}s` }} />)}
    </span>
  )
}

export default function IslandBar({
  profiles = [], activeId, onSelectModel, agent, agents = DEFAULT_AGENTS,
  onSelectAgent, onManage, onCreate, onImportAgent, onOpenAssistant, onOpenBrowser, offline,
}) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('timer')
  const [importing, setImporting] = useState(false)
  const ref = useRef(null)
  const fileRef = useRef(null)
  const activeModel = profiles.find((p) => p.id === activeId) || profiles[0]
  const activeAgent = agent || agents[0]
  const ready = Boolean(activeModel && (activeModel.hasKey || activeModel.type === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(activeModel.baseUrl || '')))
  const [previewId, setPreviewId] = useState(() => activeId || profiles[0]?.id || '')
  const [paused, setPaused] = useState(false)
  // 时钟也收进岛里，不再单独开一个东西。
  const [now, setNow] = useState(() => new Date())
  const [clockOpen, setClockOpen] = useState(false)
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const ss = String(now.getSeconds()).padStart(2, '0')
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()]
  const previewModel = profiles.find((p) => p.id === previewId) || activeModel
  const island = useSyncExternalStore(islandStore.subscribe, islandStore.getSnapshot, islandStore.getSnapshot)
  const timer = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)
  const music = useSyncExternalStore(musicEngine.subscribe, musicEngine.getSnapshot, musicEngine.getSnapshot)
  const ambient = useSyncExternalStore(ambientEngine.subscribe, ambientEngine.getSnapshot, ambientEngine.getSnapshot)
  const musicOn = Boolean(music.playing || ambient.active.length)

  const clock = new Date(island.now || Date.now())
  const clockLabel = `${pad(clock.getHours())}:${pad(clock.getMinutes())}`
  const timerLive = timer.running || timer.done || island.ringing
  const timerLabel = `${pad(Math.floor(timer.remaining / 60))}:${pad(timer.remaining % 60)}`
  const audioLive = music.playing || ambient.active.length > 0

  useEffect(() => {
    if (!profiles.length) { setPreviewId(''); return }
    setPreviewId((current) => (current && profiles.some((p) => p.id === current) ? current : (activeId || profiles[0].id)))
  }, [profiles, activeId])

  useEffect(() => {
    if (activeId) setPreviewId(activeId)
  }, [activeId])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    const onComplete = () => {
      unlockAlarm()
      islandStore.ring('专注结束')
      setTab('timer')
      setOpen(true)
    }
    // 快捷入口 / 「/专注」/ 侧栏计时按钮都派发 focus-open；岛必须接住它。
    const onOpenFocus = (event) => {
      const minutes = Number(event?.detail?.minutes)
      if (Number.isFinite(minutes) && minutes > 0) focusTimer.start(minutes)
      setTab('timer')
      setOpen(true)
    }
    window.addEventListener('coisle:focus-complete', onComplete)
    window.addEventListener('coisle:focus-open', onOpenFocus)
    return () => {
      window.removeEventListener('coisle:focus-complete', onComplete)
      window.removeEventListener('coisle:focus-open', onOpenFocus)
    }
  }, [])

  // 岛上的音乐按钮与首页「音乐」快捷入口都靠这个事件把声音面板叫出来。
  useEffect(() => {
    const onOpenSound = () => {
      setTab('sound')
      setOpen(true)
    }
    window.addEventListener('coisle:player-open', onOpenSound)
    return () => window.removeEventListener('coisle:player-open', onOpenSound)
  }, [])

  const importFile = async (file) => {
    if (!file) return
    setImporting(true)
    try {
      const text = await file.text()
      const data = JSON.parse(text)
      const list = Array.isArray(data) ? data : data.agents || [data]
      onImportAgent?.(list)
    } catch {
      onImportAgent?.(null)
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const openTab = (next) => {
    setTab(next)
    setOpen(true)
  }

  return (
    <div ref={ref} className={`island${open ? ' is-open' : ''}${island.ringing ? ' is-ringing' : ''}`}>
      {island.ringing ? <span className="island-ring-aura" aria-hidden="true" /> : null}
      <div className="island-bar">
        <span className="island-brand" aria-label="COISLE">
          <CoisleMark size={19} strokeWidth={1.7} />
          <b>COISLE</b>
        </span>
        <span className="island-divider island-divider-brand" />
        <span className={`island-status${offline || !ready ? ' is-warn' : ''}`} />
        <div
          className="island-quick-models"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          {previewModel ? (
            <button
              type="button"
              className={`island-quick-model${previewModel.id === activeId ? ' is-on' : ' is-preview'}`}
              onClick={() => {
                if (previewModel.id === activeId) openTab('model')
                else { setPreviewId(previewModel.id); onSelectModel?.(previewModel.id) }
              }}
              title={previewModel.id === activeId ? `${previewModel.name} · ${previewModel.type}` : `点击切换到 ${previewModel.name}`}
            >
              <motion.span
                key={previewModel.id}
                className="island-quick-model-text"
                initial={{ opacity: 0, y: 6, filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              >
                <b>{previewModel.model}</b>
                <small>{previewModel.name}{previewModel.id === activeId ? '' : ' · 点击切换'}</small>
              </motion.span>
            </button>
          ) : (
            <button type="button" className="island-quick-model" onClick={() => { setOpen(false); onCreate?.() }}>
              <b>添加模型</b><small>OpenAI / Claude / Gemini</small>
            </button>
          )}
          {profiles.length > 1 ? (
            <span className="island-model-dots" aria-label="模型轮替">
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`island-model-dot${p.id === activeId ? ' is-on' : ''}${p.id === previewModel?.id ? ' is-preview' : ''}`}
                  aria-label={`切换到 ${p.model}`}
                  onClick={(event) => { event.stopPropagation(); setPreviewId(p.id); onSelectModel?.(p.id) }}
                />
              ))}
            </span>
          ) : null}
        </div>
        <span className="island-divider" />
        <button
          type="button"
          className={`island-media-pill${timerLive ? ' is-live' : ''}${island.ringing ? ' is-ringing' : ''}`}
          style={{ '--isl-progress': timerLive && timer.total ? `${Math.min(100, Math.max(0, ((timer.total - timer.remaining) / timer.total) * 100))}%` : '0%' }}
          onClick={() => openTab(timerLive ? 'timer' : 'clock')}
          title={timerLive ? `计时 ${timerLabel}，点击打开` : `时钟 ${clockLabel}，点击打开`}
        >
          {timerLive ? <Timer size={12} /> : <Clock3 size={12} />}
          <span className="island-media-digits">{timerLive ? timerLabel : clockLabel}</span>
          {timer.running ? <span className="island-timer-dot" aria-hidden="true" /> : null}
        </button>
        {audioLive ? (
          <button
            type="button"
            className="island-audio-pill"
            onClick={() => openTab('sound')}
            title={music.playing ? `正在播放：${musicEngine.currentTrack()?.title || '音乐'}` : `环境声 ${ambient.active.length} 种在播`}
          >
            <Volume2 size={12} />
            <Waveform />
            {music.playing ? <span className="island-audio-label">{musicEngine.currentTrack()?.title?.slice(0, 12) || '音乐'}</span> : null}
          </button>
        ) : null}
        <span className="island-divider" />
        <div className="island-clock-wrap">
          <button
            type="button"
            className={`island-clock${clockOpen ? ' is-on' : ''}`}
            onClick={() => setClockOpen((v) => !v)}
            title="时钟"
            aria-label={`当前时间 ${hhmm}`}
            aria-expanded={clockOpen}
          >
            {hhmm}
          </button>
          <AnimatePresence>
            {clockOpen && (
              <motion.div
                className="island-clock-panel"
                initial={{ opacity: 0, y: -8, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.985 }}
                transition={{ type: 'spring', stiffness: 380, damping: 26 }}
              >
                <div className="island-clock-time">
                  {hhmm}<span>.{ss}</span>
                </div>
                <div className="island-clock-date">
                  {now.getFullYear()} 年 {now.getMonth() + 1} 月 {now.getDate()} 日 · {weekday}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <button
          type="button"
          className={`island-music${musicOn ? ' is-on' : ''}`}
          onClick={() => window.dispatchEvent(new CustomEvent('coisle:player-open'))}
          title={musicOn ? '正在播放 · 点开声音面板' : '环境声与音乐'}
          aria-label={musicOn ? '正在播放，打开声音面板' : '打开环境声与音乐'}
        >
          {musicOn ? (
            <span className="island-eq" aria-hidden="true"><i /><i /><i /></span>
          ) : (
            <Music2 size={13} />
          )}
          {musicEngine.currentTrack()?.title ? <span className="island-music-name">{musicEngine.currentTrack().title}</span> : null}
        </button>
        <span className="island-divider" />
        <button
          type="button"
          className="island-agent"
          onClick={() => { setOpen(false); onOpenAssistant?.() }}
          title="唤起 COISLE 全局 AI"
        >
          <activeAgent.icon size={14} /> <span className="island-agent-name">{activeAgent.name}</span>
          <span className="island-live" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`island-agent-more${open ? ' is-on' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label="展开灵动岛"
        >
          <ChevronDown size={13} className="island-chevron" />
        </button>
      </div>

      <AnimatePresence>
        {island.ringing ? (
          <motion.div
            className="island-ring-toast"
            initial={{ opacity: 0, y: -8, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 28 }}
            role="alert"
          >
            <BellRing size={15} />
            <div>
              <b>时间到</b>
              <span>{island.ringLabel || '专注结束'} · 起来活动一下</span>
            </div>
            <button type="button" className="island-ring-stop" onClick={() => islandStore.stopRing()}>停止闹钟</button>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {island.longUse?.reminder && !island.ringing ? (
          <motion.div
            className="island-break-bubble"
            initial={{ opacity: 0, y: -8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            role="status"
          >
            <Activity size={14} />
            <div>
              <b>已经连续使用 {island.longUse.minutes} 分钟</b>
              <span>起身活动 2 分钟，让眼睛和腰背休息一下。</span>
            </div>
            <button type="button" className="island-btn island-btn-primary" onClick={() => { focusTimer.start(2); islandStore.markBreak(); setTab('timer'); setOpen(true) }}>
              休息 2 分钟
            </button>
            <button type="button" className="island-text-btn" onClick={() => islandStore.dismissReminder()}>稍后</button>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {open && (
          <motion.div
            className="island-panel"
            initial={{ opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.985 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="island-tabbar" role="tablist" aria-label="灵动岛功能">
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  className={tab === item.id ? 'is-on' : ''}
                  onClick={() => setTab(item.id)}
                >
                  <item.icon size={13} /> {item.label}
                  {tab === item.id ? <motion.span layoutId="island-tab-pill" className="island-tab-pill" transition={{ type: 'spring', stiffness: 480, damping: 34 }} /> : null}
                </button>
              ))}
              <button type="button" className="island-tab-more" onClick={() => setOpen(false)} aria-label="收起"><ChevronDown size={13} /></button>
            </div>

            <div className="island-panel-body">
              {tab === 'timer' ? <TimerPane /> : null}
              {tab === 'sound' ? <SoundPane onOpenBrowser={onOpenBrowser} /> : null}
              {tab === 'clock' ? <ClockPane /> : null}
              {tab === 'model' ? (
                <div className="island-model-pane">
                  <div className="island-panel-head">
                    <span>MODEL · 模型</span>
                    <button type="button" onClick={() => { setOpen(false); onManage?.() }}><Settings2 size={13} /> 管理</button>
                  </div>
                  <div className="island-tabs island-model-list">
                    {profiles.length ? profiles.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`island-tab${p.id === activeId ? ' is-on' : ''}`}
                        onClick={() => onSelectModel?.(p.id)}
                      >
                        <b>{p.model}</b>
                        <small>{p.name} · {p.type}{p.id === activeId ? ' · 当前' : ' · 点击切换'}</small>
                      </button>
                    )) : (
                      <button type="button" className="island-tab is-on" onClick={() => { setOpen(false); onCreate?.() }}>
                        <b>添加模型</b><small>OpenAI / Claude / Gemini / Ollama</small>
                      </button>
                    )}
                    <button type="button" className="island-tab island-tab-add" onClick={() => { setOpen(false); onCreate?.() }}>
                      <Plus size={15} /><small>添加</small>
                    </button>
                  </div>

                  <div className="island-panel-head" style={{ marginTop: 14 }}>
                    <span>EXPERT · 专家团</span>
                    <button type="button" onClick={() => fileRef.current?.click()} disabled={importing}>
                      <Upload size={13} /> {importing ? '导入中…' : '导入专家'}
                    </button>
                  </div>
                  <div className="island-agents">
                    {agents.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        className={`island-agent-item${activeAgent.id === a.id ? ' is-on' : ''}`}
                        onClick={() => onSelectAgent?.(a)}
                        title={a.desc}
                      >
                        <a.icon size={15} />
                        <span><b>{a.name}</b><small>{a.desc}</small></span>
                      </button>
                    ))}
                  </div>
                  <div className="island-foot">
                    <Bot size={12} /> 专家会改变回答方式；模型与专家都只影响本机会话。
                  </div>
                  <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => importFile(e.target.files?.[0])} />
                </div>
              ) : null}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}