import React, { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { ChevronDown, Download, RotateCcw, Sparkles } from 'lucide-react'
import './labs.css'
import LabRenderer, { normalizeLab } from './InteractiveLab.jsx'
import { getBuiltinLab, isBuiltinLabId, defaultQuestionsFor, listBuiltinLabs } from './registry.js'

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
  const exportRun = () => {
    try {
      const payload = { lab: resolved?.id || resolved?.title || '', at: new Date().toISOString(), progress, lastEvent: lastEvent || null, spec: resolved }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `coisle-lab-${Date.now().toString(36)}.json`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch { /* ignore */ }
  }
  const [progress, setProgress] = useState({ predicted: false, operated: false, observed: false, challenged: false })
  const [pickedId, setPickedId] = useState('')
  const bodyId = `lab-body-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const resolved = useMemo(() => resolveInput(pickedId ? getBuiltinLab(pickedId) : spec), [spec, pickedId])
  const builtin = Boolean(resolved && isBuiltinLabId(resolved.id)
    && (typeof spec === 'string' || Boolean(pickedId) || resolved.protocolRaw === 'coisle.lab/v1'))
  const builtinLabs = useMemo(() => listBuiltinLabs(), [])

  useEffect(() => {
    setPickedId('')
  }, [spec])
  const questions = useMemo(() => (
    resolved?.questions?.length ? resolved.questions : defaultQuestionsFor(resolved?.derive)
  ), [resolved])

  useEffect(() => {
    setProgress({
      predicted: questions.length === 0,
      operated: false,
      observed: false,
      challenged: false,
    })
    setLastEvent(null)
  }, [resolved?.id, questions.length])

  const handleEvent = useCallback((name, payload) => {
    setLastEvent({ name, payload })
    if (name === 'control') setProgress((prev) => ({ ...prev, operated: true }))
    if (name === 'quiz-reveal') setProgress((prev) => ({ ...prev, predicted: true, operated: true }))
    if (/game-over|html:game-over|html:day|html:year/.test(String(name))) {
      setProgress((prev) => ({ ...prev, operated: true, challenged: true }))
    }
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
          <div className="lab-switcher" aria-label="换一个实验">
            <span className="lab-switcher-label">实验库</span>
            {builtinLabs.map((lab) => (
              <button
                key={lab.id}
                type="button"
                className={`lab-chip${resolved.id === lab.id ? ' is-on' : ''}`}
                onClick={() => setPickedId(lab.id)}
                aria-pressed={resolved.id === lab.id}
              >
                {lab.id === 'clt' ? '中心极限' : lab.id === 'regression' ? '回归' : lab.id === 'bayes' ? '贝叶斯' : '抛体'}
              </button>
            ))}
          </div>
        </div>

        <div className="lab-card-actions">
          <button
            type="button"
            className="lab-icon-btn"
            onClick={() => {
              setRunKey((key) => key + 1)
              setLastEvent(null)
              setProgress({
                predicted: questions.length === 0,
                operated: false,
                observed: false,
                challenged: false,
              })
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
            onClick={exportRun}
            title="导出本次实验记录（参数、进度、最后事件）"
            aria-label="导出实验记录"
          >
            <Download size={13} />
            <span className="lab-action-label">记录</span>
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
          <div className="lab-quest" aria-label="实验闯关：预测、操作、观察、挑战">
            <div className="lab-quest-head">
              <span>EXPERIMENT QUEST · 四步通关</span>
              <span className="lab-quest-count">
                {[progress.predicted, progress.operated, progress.observed, progress.challenged].filter(Boolean).length}/4
              </span>
            </div>
            <ol className="lab-quest-list">
              <li className={progress.predicted ? 'is-done' : ''}>
                <span className="lab-quest-index">01</span>
                <div>
                  <strong>预测</strong>
                  <p>{resolved.predict || questions[0]?.prompt || '先在心里猜一个答案：拖动参数后，结果会往哪边变？'}</p>
                </div>
              </li>
              <li className={progress.operated ? 'is-done' : ''}>
                <span className="lab-quest-index">02</span>
                <div>
                  <strong>操作</strong>
                  <p>{resolved.task || '拖动至少一个滑块，改变实验参数；观察图和读数有没有立刻跟着变。'}</p>
                </div>
              </li>
              <li className={progress.observed ? 'is-done' : ''}>
                <span className="lab-quest-index">03</span>
                <div>
                  <strong>观察</strong>
                  <p>{resolved.observe || '说出一个你亲眼看到的变化：曲线更窄、直方图更集中，或读数变小。'}</p>
                  {!progress.observed ? (
                    <button type="button" className="lab-chip" onClick={() => setProgress((prev) => ({ ...prev, observed: true }))}>
                      我观察到变化了
                    </button>
                  ) : <span className="lab-quest-done">已观察</span>}
                </div>
              </li>
              <li className={progress.challenged ? 'is-done' : ''}>
                <span className="lab-quest-index">04</span>
                <div>
                  <strong>挑战</strong>
                  <p>{resolved.challenge || '合上解释，用一句话说出“为什么参数变了，结果会这样变”，再举一个反例。'}</p>
                  {!progress.challenged ? (
                    <button type="button" className="lab-chip" onClick={() => setProgress((prev) => ({ ...prev, challenged: true }))}>
                      我完成了挑战
                    </button>
                  ) : <span className="lab-quest-done">已完成</span>}
                </div>
              </li>
            </ol>
          </div>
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