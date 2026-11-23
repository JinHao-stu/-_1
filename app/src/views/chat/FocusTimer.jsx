import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Clock3, Pause, Play, RotateCcw, X } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, Tag } from '../../components/ui/ui.jsx'
import Counter from '../../components/bits/comp/Counter.jsx'

const PRESETS = [
  { min: 15, label: '短专注' },
  { min: 25, label: '番茄钟' },
  { min: 45, label: '深度学习' },
  { min: 60, label: '模拟考试' },
]

export default function FocusTimer({ open, onClose }) {
  const [minutes, setMinutes] = useState(25)
  const [left, setLeft] = useState(25 * 60)
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(false)
  const timer = useRef(null)
  const total = useMemo(() => minutes * 60, [minutes])

  useEffect(() => {
    if (!open) { setRunning(false); setDone(false); setLeft(minutes * 60); return undefined }
    setLeft(minutes * 60)
    setDone(false)
    return () => { if (timer.current) clearInterval(timer.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, minutes])

  useEffect(() => {
    if (!running) { if (timer.current) clearInterval(timer.current); return undefined }
    timer.current = setInterval(() => {
      setLeft((v) => {
        if (v <= 1) {
          clearInterval(timer.current)
          setRunning(false)
          setDone(true)
          return 0
        }
        return v - 1
      })
    }, 1000)
    return () => clearInterval(timer.current)
  }, [running])

  const pct = total ? ((total - left) / total) * 100 : 0
  const mm = String(Math.floor(left / 60)).padStart(2, '0')
  const ss = String(left % 60).padStart(2, '0')
  const ring = 2 * Math.PI * 46

  return (
    <Modal
      open={open}
      onClose={() => { setRunning(false); onClose?.() }}
      title="专注计时"
      subtitle="开始前先确认：这段时间是学习、模拟考试，还是写论文？"
      width={520}
      footer={(
        <>
          <Btn variant="ghost" size="sm" onClick={() => { setRunning(false); setDone(false); setLeft(total) }} icon={<RotateCcw size={12} />}>重置</Btn>
          <Btn
            variant="primary"
            size="sm"
            onClick={() => { if (done) { setDone(false); setLeft(total) } else setRunning((r) => !r) }}
            icon={done ? <RotateCcw size={12} /> : running ? <Pause size={12} /> : <Play size={12} />}
          >
            {done ? '再来一轮' : running ? '暂停' : '开始专注'}
          </Btn>
        </>
      )}
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
        <div style={{ position: 'relative', width: 132, height: 132 }}>
          <svg width="132" height="132" viewBox="0 0 110 110">
            <circle cx="55" cy="55" r="46" fill="none" stroke="var(--line-strong)" strokeWidth="5" />
            <circle
              cx="55" cy="55" r="46" fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round"
              strokeDasharray={ring} strokeDashoffset={ring - (ring * pct) / 100}
              transform="rotate(-90 55 55)" style={{ transition: 'stroke-dashoffset 0.9s linear' }}
            />
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
            <div style={{ textAlign: 'center' }}>
              <div
                className="timer-counter"
                style={{ fontSize: 30, fontWeight: 600, color: 'var(--ink-0)', lineHeight: 1.1 }}
              >
                <Counter value={Number(mm)} minDigits={2} direction="down" duration={0.34} fade={0.22} motionBlur={false} />
                <span className="timer-colon">:</span>
                <Counter value={Number(ss)} minDigits={2} direction="down" duration={0.34} fade={0.22} motionBlur={false} />
              </div>
              <div className="ui-mono">{done ? '完成' : running ? '专注中' : '待开始'}</div>
            </div>
          </div>
        </div>
        <div className="ui-row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
          {PRESETS.map((p) => (
            <button
              key={p.min}
              type="button"
              className={`quick-chip${minutes === p.min ? ' is-on' : ''}`}
              style={minutes === p.min ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}
              onClick={() => { setRunning(false); setDone(false); setMinutes(p.min); setLeft(p.min * 60) }}
            >
              <Clock3 size={12} /> {p.label} · {p.min} 分钟
            </button>
          ))}
        </div>
        {done ? (
          <div className="setup-banner" style={{ width: '100%', justifyContent: 'center' }}>
            <Tag tone="mastered">完成</Tag>
            <span>这段专注已经结束。把成果写进笔记或做一次闪卡复习，会更容易留下。</span>
          </div>
        ) : (
          <div className="ui-muted" style={{ textAlign: 'center', maxWidth: 360 }}>
            计时不是打卡：不记录连续天数，也不会因为你暂停而扣分。只有你主动开始，才会运行。
          </div>
        )}
        <div className="ui-row" style={{ gap: 10 }}>
          <span className="ui-mono">已坚持</span>
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: 22, color: 'var(--accent)' }}>
            <Counter value={Math.round((total - left) / 60)} duration={0.6} suffix=" 分钟" />
          </span>
        </div>
      </div>
    </Modal>
  )
}
