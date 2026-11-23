import React, { useCallback, useId, useMemo, useState } from 'react'
import { ChevronDown, RotateCcw, Sparkles } from 'lucide-react'
import './labs.css'
import LabRenderer, { normalizeLab } from './InteractiveLab.jsx'
import { getBuiltinLab, isBuiltinLabId } from './registry.js'

// ============================================================
// LabCard · 聊天内嵌的 COISLE 实验卡
//
// 用法：
//   <LabCard spec={lab} />                     // 来自 parseLabSpec(acc)
//   <LabCard spec="clt" />                     // 内置实验 id
//   <LabCard spec={rawJsonString} />           // JSON 文本
//   <LabCard spec={lab} onAskFollowUp={(prompt, spec) => onSend(prompt)} />
//
// 事件：onEvent(name, payload, spec)
//   name: control / sample / regenerate / point-drag-end / launch /
//         quiz-reveal / html:<model-event>
// ============================================================

function resolveInput(input) {
  if (typeof input === 'string') {
    const trimmed = input.trim()
    const builtin = getBuiltinLab(trimmed)
    if (builtin) return builtin
    return normalizeLab(trimmed)
  }
  return normalizeLab(input)
}

function ResetIcon() {
  return <RotateCcw size={13} strokeWidth={2} aria-hidden="true" />
}

function Chevron({ open }) {
  return (
    <ChevronDown
      size={15}
      strokeWidth={2}
      aria-hidden="true"
      style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 180ms ease' }}
    />
  )
}

export default function LabCard({
  spec,
  onEvent,
  onAskFollowUp,
  defaultOpen = true,
  compact = false,
  className = '',
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [runKey, setRunKey] = useState(0)
  const [lastEvent, setLastEvent] = useState(null)
  const bodyId = `lab-body-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const resolved = useMemo(() => resolveInput(spec), [spec])
  const builtin = typeof spec === 'string'
    ? isBuiltinLabId(spec.trim())
    : Boolean(resolved && isBuiltinLabId(resolved.id) && resolved.protocolRaw === 'coisle.lab/v1')

  const handleEvent = useCallback((name, payload) => {
    setLastEvent({ name, payload })
    onEvent?.(name, payload, resolved)
  }, [onEvent, resolved])

  if (!resolved) {
    return (
      <section className={`lab-card is-invalid ${className}`.trim()}>
        <header className="lab-card-head">
          <div className="lab-card-heading">
            <div className="lab-card-eyebrow">
              <span className="lab-live-dot" aria-hidden="true" />
              COISLE LAB · 未通过校验
            </div>
            <h3 className="lab-card-title serif-display">实验暂不可用</h3>
            <p className="lab-card-subtitle">
              该规格缺少可识别的 protocol、title、derive 或 html。消息正文不受影响。
            </p>
          </div>
        </header>
      </section>
    )
  }

  const followUpPrompt = lastEvent?.name === 'quiz-reveal'
    ? `我在「${resolved.title}」里刚揭晓了一道预测题。请根据实验结果继续解释其中的关键机制，并给我一个可以自己验证的小练习。`
    : `关于「${resolved.title}」，请结合实验中的参数和读数，进一步解释它背后的原理，并给我一个可检验的小练习。`

  return (
    <section
      className={[
        'lab-card',
        open ? 'is-open' : 'is-collapsed',
        compact ? 'is-compact' : '',
        className,
      ].filter(Boolean).join(' ')}
      data-lab-id={resolved.id}
      aria-label={`交互实验：${resolved.title}`}
    >
      <header className="lab-card-head">
        <div className="lab-card-heading">
          <div className="lab-card-eyebrow">
            <span className="lab-live-dot" aria-hidden="true" />
            COISLE LAB
            <span className="lab-card-sep" aria-hidden="true">/</span>
            {resolved.kindLabel}
            <span className="lab-card-sep" aria-hidden="true">/</span>
            {resolved.deriveLabel}
          </div>
          <h3 className="lab-card-title serif-display">{resolved.title}</h3>
          {resolved.subtitle ? <p className="lab-card-subtitle">{resolved.subtitle}</p> : null}
          <div className="lab-card-badges">
            {builtin ? <span className="lab-badge is-accent">内置实验</span> : <span className="lab-badge">模型生成</span>}
            <span className="lab-badge is-soft">{resolved.kindLabel}</span>
            {resolved.id ? <span className="lab-badge is-mono">{resolved.id}</span> : null}
          </div>
        </div>

        <div className="lab-card-actions">
          <button
            type="button"
            className="lab-icon-btn"
            onClick={() => {
              setRunKey((key) => key + 1)
              setLastEvent(null)
            }}
            title="重置实验参数与数据"
            aria-label="重置实验"
          >
            <ResetIcon />
            <span className="lab-action-label">重置</span>
          </button>
          <button
            type="button"
            className="lab-icon-btn"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls={bodyId}
            title={open ? '收起实验' : '展开实验'}
          >
            <Chevron open={open} />
            <span className="lab-action-label">{open ? '收起' : '展开'}</span>
          </button>
        </div>
      </header>

      {open ? (
        <div className="lab-card-body" id={bodyId}>
          <LabRenderer
            key={runKey}
            spec={resolved}
            onEvent={handleEvent}
            compact={compact}
          />
        </div>
      ) : (
        <div className="lab-card-collapsed-hint">
          实验已收起 · 点「展开」继续调节参数
        </div>
      )}

      {open && onAskFollowUp ? (
        <footer className="lab-card-foot">
          <span className="lab-card-foot-note">
            <Sparkles size={12} aria-hidden="true" /> 实验只用于探索，不写入成绩或闪卡统计
          </span>
          <button
            type="button"
            className="lab-followup-btn"
            onClick={() => onAskFollowUp(followUpPrompt, resolved)}
          >
            带着结果继续问
          </button>
        </footer>
      ) : null}
    </section>
  )
}