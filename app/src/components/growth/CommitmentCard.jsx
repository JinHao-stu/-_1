import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Clock3, Flag, PenLine, Pause, Play, Square, Trash2 } from 'lucide-react'
import { Btn, Spinner, Tag } from '../ui/ui.jsx'
import SignaturePad from '../motion/SignaturePad.jsx'
import { getCommitment, recordCommitmentSessionApi, saveCommitmentApi } from '../../lib/api.js'
import { focusTimer } from '../../lib/focus-timer.js'
import { readScoped, removeScoped, writeScoped } from '../../lib/owner-scope.js'

const ACTIVE_KEY = 'coisle.commitment.active'
const SIGNATURE_KEY = 'coisle.commitment.signature'
const LEVELS = [
  {
    value: 'remind',
    label: '提醒',
    title: '只是提醒',
    desc: '在合适的时候轻轻提一句，不新增任何打卡或记录压力。',
  },
  {
    value: 'commit',
    label: '承诺',
    title: '开始一次专注',
    desc: '你可以为一段专注按下开始，页面上显示剩余时间；什么时候结束由你决定。',
  },
  {
    value: 'strict',
    label: '严格',
    title: '更明确的提醒',
    desc: '同样是自愿的专注闭环，只是提醒更明确。随时可以退出，没有惩罚。',
  },
]
const MINUTES_MIN = 5
const MINUTES_MAX = 120

function readActive() {
  try {
    const raw = JSON.parse(readScoped(ACTIVE_KEY) || 'null')
    if (raw && raw.id && raw.startedAt) return raw
  } catch { /* ignore */ }
  return null
}

function writeActive(value) {
  if (value) writeScoped(ACTIVE_KEY, JSON.stringify(value))
  else removeScoped(ACTIVE_KEY)
}

function mmss(seconds) {
  const value = Math.max(0, Number(seconds) || 0)
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

// 承诺签名只存本机 localStorage；顺手校验一下，避免旧数据把 img 弄坏。
function readSignature() {
  try {
    const value = readScoped(SIGNATURE_KEY) || ''
    return /^data:image\/(png|jpeg|webp);/.test(value) ? value : ''
  } catch { return '' }
}

export default function CommitmentCard() {
  const timer = useSyncExternalStore(focusTimer.subscribe, focusTimer.getSnapshot, focusTimer.getSnapshot)
  const [settings, setSettings] = useState({ level: 'remind', focusMinutes: 25 })
  const [status, setStatus] = useState('loading')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [active, setActive] = useState(readActive)
  const [signature, setSignature] = useState(readSignature)
  const completedRef = useRef('')

  useEffect(() => {
    let alive = true
    getCommitment()
      .then((data) => {
        if (!alive) return
        setSettings({
          level: ['remind', 'commit', 'strict'].includes(data?.level) ? data.level : 'remind',
          focusMinutes: Math.min(MINUTES_MAX, Math.max(MINUTES_MIN, Number(data?.focusMinutes) || 25)),
        })
        setStatus('ready')
      })
      .catch(() => { if (alive) setStatus('error') })
    return () => { alive = false }
  }, [])

  const finishSession = async (session, completed) => {
    if (!session) return
    const payload = {
      id: session.id,
      minutes: session.minutes,
      startedAt: session.startedAt,
      endedAt: new Date().toISOString(),
      completed,
    }
    writeActive(null)
    setActive(null)
    try { await recordCommitmentSessionApi(payload) } catch { /* 记录失败不影响学习 */ }
  }

  // 计时自然结束时，把这次承诺记完；不弹窗、不强迫继续。
  useEffect(() => {
    if (!timer.done || !active || completedRef.current === active.id) return
    completedRef.current = active.id
    finishSession(active, true)
  }, [timer.done, active])

  const save = async (patch) => {
    setBusy('save')
    setError('')
    const previous = settings
    setSettings((value) => ({ ...value, ...patch }))
    try {
      const data = await saveCommitmentApi(patch)
      setSettings({
        level: ['remind', 'commit', 'strict'].includes(data?.level) ? data.level : previous.level,
        focusMinutes: Math.min(MINUTES_MAX, Math.max(MINUTES_MIN, Number(data?.focusMinutes) || previous.focusMinutes)),
      })
    } catch (err) {
      setSettings(previous)
      setError(err.message || '没能保存承诺等级，稍后再试')
    } finally {
      setBusy('')
    }
  }

  const start = async () => {
    const minutes = settings.focusMinutes
    const session = {
      id: `commit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      startedAt: new Date().toISOString(),
      minutes,
    }
    completedRef.current = ''
    writeActive(session)
    setActive(session)
    focusTimer.setTask('承诺专注')
    focusTimer.start(minutes)
    try {
      await recordCommitmentSessionApi({ ...session, completed: false })
    } catch { /* 本地计时继续，记录可稍后补 */ }
  }

  const end = async () => {
    setBusy('end')
    try {
      if (timer.running) focusTimer.pause()
      await finishSession(active, timer.done === true)
    } finally {
      setBusy('')
    }
  }

  const level = LEVELS.find((item) => item.value === settings.level) || LEVELS[0]
  const saveSignature = (dataUrl) => {
    if (dataUrl) {
      writeScoped(SIGNATURE_KEY, dataUrl)
      setSignature(dataUrl)
    } else {
      removeScoped(SIGNATURE_KEY)
      setSignature('')
    }
  }
  const committed = settings.level !== 'remind'
  const activeLabel = timer.done ? '已完成' : timer.running ? '专注中' : timer.remaining < timer.total ? '已暂停' : '待开始'

  return (
    <div className="growth-card commitment-card">
      <div className="growth-card-head">
        <span className="growth-kicker"><Flag size={13} /> 承诺等级 · Commitment</span>
        <span className="ui-mono">当前 · {level.title}</span>
      </div>
      <p className="growth-desc">
        承诺是给自己看的，不是给系统交作业。三档只影响提醒的力度：
        <b>随时可以退出，退出不扣分、不写进画像。</b>
      </p>

      <div className="commitment-levels" role="radiogroup" aria-label="承诺等级">
        {LEVELS.map((item) => (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={settings.level === item.value}
            className={`commitment-level${settings.level === item.value ? ' is-on' : ''}`}
            disabled={busy === 'save' || status === 'loading'}
            onClick={() => save({ level: item.value })}
          >
            <span className="commitment-level-label">{item.label}</span>
            <span className="commitment-level-desc">{item.desc}</span>
          </button>
        ))}
      </div>

      <div
        className="commitment-signature"
        style={{
          marginTop: 16,
          paddingTop: 14,
          borderTop: '1px dashed var(--line)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <span className="ui-field-label" style={{ margin: 0 }}><PenLine size={12} /> 签下这个承诺</span>
          <span className="ui-field-hint" style={{ margin: 0 }}>签名只保存在本机浏览器，可随时清除。</span>
        </div>
        {signature ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div
              style={{
                flex: '1 1 180px',
                minWidth: 0,
                borderRadius: 12,
                border: '1px solid var(--line)',
                background: 'var(--bg-1)',
                padding: '4px 10px',
              }}
            >
              <img
                src={signature}
                alt="我的承诺签名"
                style={{ display: 'block', width: '100%', maxHeight: 92, objectFit: 'contain' }}
              />
            </div>
            <Btn size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={() => saveSignature(null)}>
              清除签名
            </Btn>
          </div>
        ) : (
          <SignaturePad
            label="承诺签名"
            hint="按住并拖动签名；笔迹只保存在本机，可撤销或清除。"
            onChange={saveSignature}
          />
        )}
      </div>

      <div className="commitment-focus-setting">
        <span className="ui-field-label" style={{ margin: 0 }}><Clock3 size={12} /> 专注时长</span>
        <div className="ui-row" style={{ flexWrap: 'wrap' }}>
          {[15, 25, 45, 60].map((minutes) => (
            <button
              key={minutes}
              type="button"
              className={`quick-chip${settings.focusMinutes === minutes ? ' is-on' : ''}`}
              disabled={busy === 'save'}
              onClick={() => save({ focusMinutes: minutes })}
            >
              {minutes} 分钟
            </button>
          ))}
          <input
            className="ui-input commitment-minutes"
            type="number"
            min={MINUTES_MIN}
            max={MINUTES_MAX}
            value={settings.focusMinutes}
            aria-label="自定义专注时长（分钟）"
            onChange={(e) => setSettings((value) => ({ ...value, focusMinutes: e.target.value === '' ? '' : Number(e.target.value) }))}
            onBlur={() => {
              const minutes = Math.round(Number(settings.focusMinutes))
              if (!Number.isFinite(minutes) || minutes < MINUTES_MIN || minutes > MINUTES_MAX) {
                setSettings((value) => ({ ...value, focusMinutes: 25 }))
                return
              }
              if (minutes !== settings.focusMinutes) save({ focusMinutes: minutes })
            }}
          />
          <span className="ui-field-hint">{MINUTES_MIN}–{MINUTES_MAX} 分钟，只影响这一次专注</span>
        </div>
      </div>

      {error ? <div className="growth-error" role="alert">{error}</div> : null}

      {status === 'error' ? (
        <p className="ui-muted">暂时读不到承诺设置；先前的选择不受影响，稍后刷新即可。</p>
      ) : null}

      {committed ? (
        <div className={`commitment-focus${timer.running ? ' is-running' : ''}`}>
          <div className="commitment-focus-clock">
            <span className="commitment-clock-value">{mmss(timer.remaining)}</span>
            <span className="commitment-clock-state">
              <Tag tone={timer.done ? 'mastered' : timer.running ? 'accent' : 'outline'}>{activeLabel}</Tag>
              {active ? <span className="ui-mono">本次承诺 · {active.minutes} 分钟</span> : <span className="ui-mono">还没有开始的承诺</span>}
            </span>
          </div>
          <div className="ui-row" style={{ flexWrap: 'wrap' }}>
            {!timer.running && !timer.done ? (
              <Btn size="sm" variant="primary" icon={<Play size={12} />} onClick={start} disabled={busy === 'end' || busy === 'save'}>
                开始一次专注
              </Btn>
            ) : null}
            {timer.running ? (
              <Btn size="sm" variant="ghost" icon={<Pause size={12} />} onClick={() => focusTimer.pause()}>暂停</Btn>
            ) : null}
            {!timer.running && !timer.done && timer.remaining < timer.total ? (
              <Btn size="sm" variant="ghost" icon={<Play size={12} />} onClick={() => focusTimer.resume()}>继续</Btn>
            ) : null}
            {timer.done ? (
              <Btn size="sm" variant="primary" icon={<Play size={12} />} onClick={start} disabled={busy === 'end'}>
                再来一轮
              </Btn>
            ) : null}
            {active ? (
              <Btn size="sm" variant="ghost" icon={busy === 'end' ? <Spinner size={12} /> : <Square size={12} />} onClick={end} disabled={busy === 'end'}>
                结束本次
              </Btn>
            ) : null}
            <span className="ui-field-hint">
              结束是主动选择，不是失败；这一轮的记录只用于你自己回看。
            </span>
          </div>
        </div>
      ) : (
        <p className="ui-field-hint">选择「承诺」或「严格」后，这里会出现一个可随时结束的专注闭环。现在不需要做任何事。</p>
      )}
    </div>
  )
}