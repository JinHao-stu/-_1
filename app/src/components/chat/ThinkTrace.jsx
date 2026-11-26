import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Brain, Check, ChevronDown, CircleDot, Loader2 } from 'lucide-react'

function fmtDuration(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value < 1000) return `${Math.round(value)} 毫秒`
  if (value < 60000) return `${(value / 1000).toFixed(1)} 秒`
  return `${Math.floor(value / 60000)} 分 ${Math.round((value % 60000) / 1000)} 秒`
}

/**
 * 思考过程 · ai-elements Reasoning 风格：
 * 一行灰字 + 左对齐细线内容，不抢正文的视觉重量；流式时标题走微光扫过。
 * 只展示真实信息：上游返回的 reasoning 片段 + 本地真实管线步骤。
 */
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
  const label = running ? '正在思考' : duration ? `思考了 ${duration}` : '思考过程'

  return (
    <section className={`think-trace${open ? ' is-open' : ''}${streaming ? ' is-streaming' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="think-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
      >
        <span className={`think-icon${running ? ' is-running' : ''}`} aria-hidden="true">
          {running ? <Loader2 size={12} className="think-spin" /> : <Brain size={12} />}
        </span>
        <span className={`think-label${running ? ' is-shimmer' : ''}`}>{label}</span>
        {Array.isArray(steps) && steps.length > 0 ? <span className="think-count">{steps.length} 步</span> : null}
        <span className="think-spacer" />
        {model ? <span className="think-model">{model}</span> : null}
        <ChevronDown size={13} className="think-chevron" aria-hidden="true" />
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
            transition={reduce ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="think-body-inner">
              {Array.isArray(steps) && steps.length > 0 && (
                <ol className="think-steps">
                  {steps.map((step, index) => (
                    <li key={step.id || index} className={`think-step is-${step.status || 'done'}`}>
                      <span className="think-step-rail" aria-hidden="true">
                        <span className="think-step-dot">
                          {step.status === 'running'
                            ? <Loader2 size={9} className="think-spin" />
                            : step.status === 'done'
                              ? <Check size={9} />
                              : <CircleDot size={8} />}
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