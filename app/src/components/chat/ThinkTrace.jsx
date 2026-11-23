import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { BrainCircuit, Check, ChevronDown, CircleDot, Loader2 } from 'lucide-react'

function fmtDuration(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value < 1000) return `${Math.round(value)} ms`
  return `${(value / 1000).toFixed(1)} s`
}

// 思考过程：只展示真实信息 —— 上游返回的 reasoning 片段 + 本地真实管线步骤。
// 默认：流式中展开，结束后自动折叠；用户手动展开/折叠后保持当前选择。
export default function ThinkTrace({
  steps = [],
  reasoning = '',
  streaming = false,
  model = '',
  durationMs = 0,
  className = '',
}) {
  const [open, setOpen] = useState(Boolean(streaming))
  const wasStreaming = useRef(Boolean(streaming))
  const reduce = useReducedMotion()
  const bodyId = React.useId()

  useEffect(() => {
    if (streaming) setOpen(true)
    else if (wasStreaming.current) setOpen(false)
    wasStreaming.current = Boolean(streaming)
  }, [streaming])

  const hasContent = Boolean(reasoning) || (Array.isArray(steps) && steps.length > 0)
  if (!hasContent && !streaming) return null

  const duration = fmtDuration(durationMs)
  const running = streaming || steps.some((s) => s.status === 'running')

  return (
    <section className={`think-trace${open ? ' is-open' : ''}${streaming ? ' is-streaming' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="think-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
      >
        <span className="think-icon" aria-hidden="true">
          {running ? <Loader2 size={13} className="think-spin" /> : <BrainCircuit size={13} />}
        </span>
        <span className="think-title">思考过程</span>
        {streaming ? (
          <span className="think-live" aria-label="正在思考">
            <i /><i /><i />
          </span>
        ) : (
          <span className="think-state">{reasoning ? '含模型推理' : '管线记录'}</span>
        )}
        <span className="think-spacer" />
        {model ? <span className="think-model">{model}</span> : null}
        {duration ? <span className="think-duration">{duration}</span> : null}
        <ChevronDown size={14} className="think-chevron" aria-hidden="true" />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="body"
            id={bodyId}
            className="think-body"
            initial={reduce ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={reduce ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="think-body-inner">
              {streaming && <span className="think-shimmer" aria-hidden="true" />}
              {Array.isArray(steps) && steps.length > 0 && (
                <ol className="think-steps">
                  {steps.map((step, index) => (
                    <li key={step.id || index} className={`think-step is-${step.status || 'done'}`}>
                      <span className="think-step-rail" aria-hidden="true">
                        <span className="think-step-dot">
                          {step.status === 'running'
                            ? <Loader2 size={10} className="think-spin" />
                            : step.status === 'done'
                              ? <Check size={10} />
                              : <CircleDot size={9} />}
                        </span>
                      </span>
                      <span className="think-step-copy">
                        <span className="think-step-label">{step.label}</span>
                        {step.detail ? <span className="think-step-detail">{step.detail}</span> : null}
                      </span>
                    </li>
                  ))}
                </ol>
              )}

              {reasoning ? (
                <div className="think-reasoning">
                  <div className="think-reasoning-head">
                    <span>模型推理</span>
                    <span className="ui-mono">上游真实返回</span>
                  </div>
                  <pre className="think-reasoning-text">{reasoning}</pre>
                </div>
              ) : (
                !streaming && (
                  <div className="think-empty">
                    本次模型没有返回可展示的推理内容。上方步骤来自本地管线记录，不是模型内心独白。
                  </div>
                )
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}