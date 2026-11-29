import React, { useEffect, useId, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  AlertTriangle, Brain, ChevronDown, Circle, CircleDot, Check,
  Flag, FlaskConical, Globe2, ListChecks, ListTree, Loader2, ShieldQuestion, Users, Wrench, X,
} from 'lucide-react'
import { ThinkingSphere } from '../motion-kit/index.js'
import './ai.css'

function fmtDuration(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value < 1000) return `${Math.round(value)} 毫秒`
  if (value < 60000) return `${(value / 1000).toFixed(1)} 秒`
  return `${Math.floor(value / 60000)} 分 ${Math.round((value % 60000) / 1000)} 秒`
}

const TYPE_ICON = {
  plan: ListTree,
  todo: ListChecks,
  reasoning: Brain,
  sources: Globe2,
  tool: Wrench,
  task: CircleDot,
  subagent: Users,
  confirmation: ShieldQuestion,
  checkpoint: Flag,
  test: FlaskConical,
  stack: AlertTriangle,
}

const TYPE_LABEL = {
  plan: '计划',
  todo: '待办',
  reasoning: '推理',
  sources: '来源',
  tool: '工具',
  task: '任务',
  subagent: '子代理',
  confirmation: '确认',
  checkpoint: '检查点',
  test: '测试结果',
  stack: '错误',
}

function StatusMark({ status }) {
  if (status === 'running') return <Loader2 size={9} className="ai-spin" />
  if (status === 'done') return <Check size={9} />
  if (status === 'error') return <X size={9} />
  if (status === 'warn') return <AlertTriangle size={9} />
  return <Circle size={7} fill="currentColor" />
}

function StepDetail({ step }) {
  const type = step.type
  if (type === 'sources' && step.sources?.length) {
    return (
      <div className="ai-trace-sources">
        {step.sources.slice(0, 6).map((source) => (
          source.url ? (
            <a key={source.id} href={source.url} target="_blank" rel="noreferrer noopener" title={source.snippet || source.title}>
              {source.title}
            </a>
          ) : (
            <span key={source.id} title={source.snippet || source.title}>{source.title}</span>
          )
        ))}
        {step.sources.length > 6 ? <span className="ai-trace-more">+{step.sources.length - 6}</span> : null}
      </div>
    )
  }
  if (type === 'plan' && step.meta) {
    return (
      <div className="ai-trace-plan">
        {step.meta.goal ? <span className="ai-trace-plan-goal">{step.meta.goal}</span> : null}
        {step.meta.steps?.length ? (
          <ol>
            {step.meta.steps.slice(0, 8).map((item, index) => (
              <li key={index}>{item.title || item.text || String(item)}</li>
            ))}
          </ol>
        ) : null}
        {step.meta.firstAction ? <span className="ai-trace-plan-first">先做：{step.meta.firstAction}</span> : null}
      </div>
    )
  }
  if (type === 'todo' && step.items?.length) {
    return (
      <ul className="ai-trace-todos">
        {step.items.slice(0, 12).map((item, index) => (
          <li key={index} className={item.done ? 'is-done' : ''}>
            <span className="ai-trace-check" aria-hidden="true">{item.done ? <Check size={9} /> : null}</span>
            {item.text}
          </li>
        ))}
      </ul>
    )
  }
  if (type === 'reasoning' && step.content) {
    return <pre className="ai-trace-reasoning">{step.content}</pre>
  }
  if (type === 'test' && step.meta?.results?.length) {
    return (
      <ul className="ai-trace-tests">
        {step.meta.results.slice(0, 6).map((result, index) => (
          <li key={index} className={result.ok ? 'is-ok' : 'is-warn'}>
            <span>{result.level === 'L2' ? 'L2' : result.ok ? '可达' : '不可达'}</span>
            {result.url || result.title || '链接'}
          </li>
        ))}
      </ul>
    )
  }
  if (type === 'stack' && step.content) {
    return <pre className="ai-trace-stack">{step.content}</pre>
  }
  return null
}

/**
 * 思考链 · Claude 风格：
 * 流式时顶部只有一行 shimmer；展开后是可滚动的步骤区，完成后自动折叠。
 */
export default function Reasoning({
  steps = [],
  reasoning = '',
  streaming = false,
  model = '',
  durationMs = 0,
  title = '思考过程',
  className = '',
  defaultOpen = false,
}) {
  const [open, setOpen] = useState(Boolean(streaming) || defaultOpen)
  const wasStreaming = useRef(Boolean(streaming))
  const reduce = useReducedMotion()
  const bodyId = useId()
  const bodyRef = useRef(null)
  const stickRef = useRef(true)

  useEffect(() => {
    if (streaming) {
      setOpen(true)
    } else if (wasStreaming.current) {
      setOpen(false)
    }
    wasStreaming.current = Boolean(streaming)
  }, [streaming])

  const hasContent = steps.length > 0 || Boolean(reasoning)
  useEffect(() => {
    if (!open || !streaming) return
    const el = bodyRef.current
    if (!el || !stickRef.current) return
    el.scrollTop = el.scrollHeight
  }, [steps, reasoning, streaming, open])

  if (!hasContent && !streaming) return null

  const running = streaming || steps.some((item) => item.status === 'running')
  const duration = fmtDuration(durationMs)
  const label = running ? '思考中…' : duration ? `思考了 ${duration}` : title

  return (
    <section className={`ai-reasoning${open ? ' is-open' : ''}${streaming ? ' is-streaming' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="ai-reasoning-head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={bodyId}
      >
        <span className={`ai-reasoning-icon${running ? ' is-running' : ''}`} aria-hidden="true">
          {running ? <Loader2 size={12} className="ai-spin" /> : <Brain size={12} />}
        </span>
        <span className={`ai-reasoning-label${running ? ' is-shimmer' : ''}`}>{label}</span>
        {steps.length ? <span className="ai-reasoning-count">{steps.length} 步</span> : null}
        <span className="ai-reasoning-spacer" />
        {model ? <span className="ai-reasoning-model">{model}</span> : null}
        <ChevronDown size={13} className="ai-reasoning-chevron" aria-hidden="true" />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="body"
            id={bodyId}
            className="ai-reasoning-body"
            initial={reduce ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={reduce ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <div
              className="ai-reasoning-scroll"
              ref={bodyRef}
              onScroll={(event) => {
                const el = event.currentTarget
                stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
              }}
            >
              {steps.length ? (
                <ol className="ai-trace-list">
                  {steps.map((item, index) => {
                    const Icon = TYPE_ICON[item.type] || CircleDot
                    return (
                      <li key={item.id || index} className={`ai-trace-step is-${item.status || 'done'} is-type-${item.type || 'task'}`}>
                        <span className="ai-trace-rail" aria-hidden="true">
                          <span className="ai-trace-dot"><StatusMark status={item.status} /></span>
                        </span>
                        <div className="ai-trace-copy">
                          <div className="ai-trace-row">
                            <span className="ai-trace-type" title={TYPE_LABEL[item.type] || item.type}>
                              <Icon size={11} />
                              {TYPE_LABEL[item.type] || '步骤'}
                            </span>
                            <span className="ai-trace-label">{item.label}</span>
                          </div>
                          {item.detail ? <span className="ai-trace-detail">{item.detail}</span> : null}
                          <StepDetail step={item} />
                        </div>
                      </li>
                    )
                  })}
                </ol>
              ) : null}

              {!steps.length && reasoning ? (
                <pre className="ai-trace-reasoning">{reasoning}</pre>
              ) : null}

              {streaming && !steps.length && !reasoning ? (
                <div className="ai-trace-waiting">
                  <ThinkingSphere size={46} active label="Thinking" />
                  <span>等待首个 token…</span>
                </div>
              ) : null}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

export { TYPE_LABEL, TYPE_ICON }