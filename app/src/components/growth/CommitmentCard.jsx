import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { Clock3, Flag, PenLine, Pause, Play, Square, Trash2 } from 'lucide-react'
import { Btn, Spinner, Tag } from '../ui/ui.jsx'
import SignaturePad from '../motion/SignaturePad.jsx'
import { getCommitment, saveCommitmentApi } from '../../lib/api.js'
import { focusTimer } from '../../lib/focus-timer.js'
import { commitmentLock } from '../../lib/commitment-lock.js'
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
    desc: '开始后，导航里的娱乐入口会进入锁定态；紧急退出随时可用，退出不扣分、不写画像。',
  },
  {
    value: 'strict',
    label: '严格',
    title: '全站学习锁',
    desc: '开始后全站进入学习锁：完成当前任务，或通过 2–3 道练习题（答对 ≥2）才解锁；随时可以紧急退出。',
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
  const lock = useSyncExternalStore(commitmentLock.subscribe, commitmentLock.getSnapshot, commitmentLock.getSnapshot)
  const [settings, setSettings] = useState({ level: 'remind', focusMinutes: 25 })
  const [status, setStatus] = useState('loading')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [active, setActive] = useState(readActive)
  const [signature, setSignature] = useState(readSignature)
  const [draft, setDraft] = useState('')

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

  // 锁状态由 StudyLock（Shell 常驻）负责完成/记录；这里只同步本页的 active 标记。
  useEffect(() => {
    const onLock = (event) => {
      const detail = event?.detail
      if (!detail || !active || detail.sessionId !== active.id) return
      if (detail.status === 'completed' || detail.status === 'aborted') {
        writeActive(null)
        setActive(null)
      }
    }
    window.addEventListener('coisle:commitment-lock', onLock)
    return () => window.removeEventListener('coisle:commitment-lock', onLock)
  }, [active])

  // 兼容升级前的会话：本机有 active、但还没有学习锁时，恢复成对应的锁。
  useEffect(() => {
    if (status !== 'ready' || !active || settings.level === 'remind') return
    if (lock.status !== 'idle') return
    commitmentLock.start({
      level: settings.level,
      sessionId: active.id,
      minutes: active.minutes,
      startedAt: active.startedAt,
      task: settings.level === 'strict' ? null : { title: '完成这次专注', target: 'chat' },
    })
  }, [status, active, settings.level, lock.status])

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
    writeActive(session)
    setActive(session)
    // 「承诺」锁娱乐入口，「严格」进入全站学习锁；都由 Shell 常驻的 StudyLock 呈现。
    commitmentLock.start({
      level: settings.level === 'strict' ? 'strict' : 'commit',
      sessionId: session.id,
      minutes,
      startedAt: session.startedAt,
      task: settings.level === 'strict' ? null : { title: '完成这次专注', target: 'chat' },
    })
    // 保留教练先前设置的当前任务；没有时才用通用标签。
    const previousTask = focusTimer.getSnapshot().task
    focusTimer.setTask(previousTask && previousTask !== '承诺专注' ? previousTask : '承诺专注')
    focusTimer.start(minutes)
  }

  // 「结束本次」= 紧急退出：只清理本地锁与计时，不写 session、不扣分、不写画像。
  const end = async () => {
    setBusy('end')
    try {
      if (timer.running) focusTimer.pause()
      commitmentLock.abort('manual')
      writeActive(null)
      setActive(null)
    } finally {
      setBusy('')
    }
  }

  const level = LEVELS.find((item) => item.value === settings.level) || LEVELS[0]
  const lockActive = lock.status === 'active'
  // 多笔落墨只更新草稿；点「保存签名」才写入本机 localStorage。
  const saveSignature = () => {
    if (!draft) return
    writeScoped(SIGNATURE_KEY, draft)
    setSignature(draft)
    setDraft('')
  }
  const clearSignature = () => {
    removeScoped(SIGNATURE_KEY)
    setSignature('')
    setDraft('')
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
        承诺是给自己看的。三档只影响「开始后锁住多少」：
        <b>任何时候都能紧急退出；退出不羞辱、不扣分、不写进画像。</b>
      </p>

      <div className="commitment-levels" role="radiogroup" aria-label="承诺等级">
        {LEVELS.map((item) => (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={settings.level === item.value}
            className={`commitment-level${settings.level === item.value ? ' is-on' : ''}`}
            disabled={busy === 'save' || status === 'loading' || lockActive}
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
          <span className="ui-field-hint" style={{ margin: 0 }}>
            可以签真名、昵称或画一个代号；只保存在本机浏览器，不用于身份验证，可随时清除。
          </span>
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
                alt="本机保存的承诺签名"
                style={{ display: 'block', width: '100%', maxHeight: 92, objectFit: 'contain' }}
              />
            </div>
            <Btn size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={clearSignature}>
              清除签名
            </Btn>
          </div>
        ) : (
          <>
            <SignaturePad
              label="承诺签名"
              hint="可以写多笔；写完点「保存签名」才会写入本机，之前只是草稿，不会自动提交。"
              onDraft={(value) => setDraft(value || '')}
            />
            <div className="ui-row" style={{ flexWrap: 'wrap' }}>
              <Btn size="sm" variant="primary" icon={<PenLine size={12} />} onClick={saveSignature} disabled={!draft}>
                保存签名
              </Btn>
              <span className="ui-field-hint">
                {draft ? '草稿已就绪；保存前不会离开这台浏览器内存。' : '还没有落笔。写一两笔或画个代号都算。'}
              </span>
            </div>
          </>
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
            {!active && !timer.running && !timer.done ? (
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
              结束就是紧急退出：不扣分、不写画像。严格模式会在全站显示学习锁，完成当前任务或通过练习后自动解除。
            </span>
          </div>
        </div>
      ) : (
        <p className="ui-field-hint">选择「承诺」或「严格」后，这里会出现一个可随时结束的专注闭环。现在不需要做任何事。</p>
      )}
    </div>
  )
}