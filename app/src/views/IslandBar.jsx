import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BookOpen, Bot, ChartLine, ChevronDown, FlaskConical, Music, Plus, Settings2, ShieldCheck, Sparkles, Stethoscope, Upload } from 'lucide-react'
import CoisleMark from '../components/CoisleMark.jsx'
import IslandFocus from '../components/IslandFocus.jsx'

export const DEFAULT_AGENTS = [
  { id: 'general', name: '通用助手', icon: Sparkles, desc: '什么问题都可以开始' },
  { id: 'tutor', name: '苏格拉底导师', icon: Stethoscope, desc: '先诊断，再引导，不直接喂答案', instructions: '你是苏格拉底式导师。先判断用户卡在哪里，用 1–2 个最小问题引导；不要一次性给完整答案；在学生尝试后再给提示。' },
  { id: 'research', name: '文献研究员', icon: BookOpen, desc: '多库检索、证据分级、指出反例', instructions: '你是严谨的科研文献研究员。区分元数据、摘要、全文、定量核对与独立复现；不编造文献；主动指出反例、边界和证据不足。' },
  { id: 'critic', name: '同行审稿人', icon: ShieldCheck, desc: '反驳、找漏洞、要求证据', instructions: '你是严格的同行审稿人。优先指出论证漏洞、未说明假设、过度声明与不可复现之处；给出可执行的修改建议；语气专业不对人。' },
  { id: 'analyst', name: '数据科学家', icon: ChartLine, desc: '数据清洗、统计、可视化与实验', instructions: '你是数据分析师。先确认数据结构与假设，再给分析步骤；能给出可交互实验或图表时优先给出；明确统计结论的边界。' },
  { id: 'lab', name: '实验设计师', icon: FlaskConical, desc: '把抽象概念变成可操作实验', instructions: '你是交互实验设计师。尽量把概念变成可调参数、可预测、可验证的小实验；先让用户预测，再展示结果。' },
]

export default function IslandBar({
  profiles = [], activeId, onSelectModel, agent, agents = DEFAULT_AGENTS,
  onSelectAgent, onManage, onCreate, onImportAgent, onOpenAssistant, offline,
}) {
  const [open, setOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const ref = useRef(null)
  const fileRef = useRef(null)
  const activeModel = profiles.find((p) => p.id === activeId) || profiles[0]
  const activeAgent = agent || agents[0]
  const ready = Boolean(activeModel && (activeModel.hasKey || activeModel.type === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(activeModel.baseUrl || '')))
  const [previewId, setPreviewId] = useState(() => activeId || profiles[0]?.id || '')
  const [paused, setPaused] = useState(false)
  // 音乐从灵动岛进出：悬浮球已移除，播放状态由 EnvironmentPlayer 广播。
  const [music, setMusic] = useState({ playing: false, ambientCount: 0, trackName: '' })
  useEffect(() => {
    const onState = (e) => setMusic(e?.detail || { playing: false, ambientCount: 0, trackName: '' })
    window.addEventListener('coisle:player-state', onState)
    return () => window.removeEventListener('coisle:player-state', onState)
  }, [])
  const musicOn = Boolean(music.playing || music.ambientCount)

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

  return (
    <div ref={ref} className={`island${open ? ' is-open' : ''}`}>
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
                if (previewModel.id === activeId) setOpen((value) => !value)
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
        <IslandFocus />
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
            <Music size={13} />
          )}
          {music.trackName ? <span className="island-music-name">{music.trackName}</span> : null}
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
          aria-label="切换专家与模型"
        >
          <ChevronDown size={13} className="island-chevron" />
        </button>
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            className="island-panel"
            initial={{ opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.985 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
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
                  onClick={() => { onSelectModel?.(p.id); setOpen(false) }}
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
                  onClick={() => { onSelectAgent?.(a); setOpen(false) }}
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
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}