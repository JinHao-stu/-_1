import React from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, ListTree, PencilLine, Play, ShieldAlert } from 'lucide-react'
import { MathText } from '../../lib/math.jsx'

const clean = (value, max = 400) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
const lines = (value, max = 8) => (Array.isArray(value) ? value : [])
  .map((v) => (typeof v === 'string' ? clean(v, 300) : clean(v?.text ?? v?.title ?? '', 300)))
  .filter(Boolean)
  .slice(0, max)

export function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') return null
  const goal = clean(raw.goal ?? raw.objective ?? raw.title, 300)
  const steps = (Array.isArray(raw.steps) ? raw.steps : [])
    .map((step, index) => {
      if (typeof step === 'string') return { title: clean(step, 160), detail: '', success: '' }
      return {
        title: clean(step?.title ?? step?.name ?? step?.step ?? `第 ${index + 1} 步`, 160),
        detail: clean(step?.detail ?? step?.description ?? step?.action ?? '', 500),
        success: clean(step?.success ?? step?.done ?? step?.criteria ?? step?.successCriteria ?? '', 300),
      }
    })
    .filter((step) => step.title)
    .slice(0, 8)
  if (!goal && !steps.length) return null
  return {
    goal,
    assumptions: lines(raw.assumptions, 4),
    steps,
    risks: lines(raw.risks, 3),
    firstAction: clean(raw.firstAction ?? raw.first_action ?? '', 300),
  }
}

// 从模型输出中提取 ```plan 代码块；解析失败的块也会被移除，避免 JSON 泄进正文。
export function parsePlanBlock(input) {
  let plan = null
  const re = /```(?:plan|coisle-plan)\s*([\s\S]*?)```/gi
  const text = String(input || '').replace(re, (_all, body) => {
    try {
      const parsed = normalizePlan(JSON.parse(String(body).trim()))
      if (parsed && !plan) plan = parsed
    } catch { /* 丢弃坏块 */ }
    return ''
  }).replace(/\n{3,}/g, '\n\n').trim()
  return { text, plan }
}

export default function PlanCard({
  plan,
  onStart,
  onAdjust,
  disabled = false,
  started = false,
  className = '',
}) {
  const reduce = useReducedMotion()
  if (!plan) return null
  const steps = Array.isArray(plan.steps) ? plan.steps : []
  const assumptions = Array.isArray(plan.assumptions) ? plan.assumptions : []
  const risks = Array.isArray(plan.risks) ? plan.risks : []

  return (
    <motion.section
      className={`plan-card ${className}`.trim()}
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      aria-label="计划"
    >
      <header className="plan-head">
        <span className="plan-kicker"><ListTree size={13} /> 计划模式</span>
        <span className="plan-count ui-mono">{steps.length} 步</span>
      </header>

      {plan.goal ? (
        <div className="plan-goal">
          <span className="plan-goal-label">目标</span>
          <h3 className="plan-goal-text serif-display"><MathText text={plan.goal} /></h3>
        </div>
      ) : null}

      {assumptions.length > 0 && (
        <div className="plan-block">
          <div className="plan-block-label">前提假设</div>
          <ul className="plan-assumptions">
            {assumptions.map((item, index) => <li key={index}><MathText text={item} /></li>)}
          </ul>
        </div>
      )}

      {steps.length > 0 && (
        <ol className="plan-steps">
          {steps.map((step, index) => (
            <li key={index} className="plan-step">
              <span className="plan-step-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <span className="plan-step-main">
                <span className="plan-step-title"><MathText text={step.title} /></span>
                {step.detail ? <span className="plan-step-detail"><MathText text={step.detail} /></span> : null}
                {step.success ? (
                  <span className="plan-step-success">
                    <ArrowRight size={10} /> 完成标准：<MathText text={step.success} />
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      )}

      {risks.length > 0 && (
        <div className="plan-block plan-risks">
          <div className="plan-block-label"><ShieldAlert size={12} /> 风险与不确定</div>
          <ul>{risks.map((item, index) => <li key={index}><MathText text={item} /></li>)}</ul>
        </div>
      )}

      {plan.firstAction ? (
        <div className="plan-first">
          <span className="plan-first-label">先做这一步</span>
          <span><MathText text={plan.firstAction} /></span>
        </div>
      ) : null}

      <footer className="plan-foot">
        <button
          type="button"
          className="plan-btn is-primary"
          onClick={() => onStart?.(plan)}
          disabled={disabled || started}
        >
          <Play size={13} /> {started ? '已开始执行' : '开始执行'}
        </button>
        <button type="button" className="plan-btn" onClick={() => onAdjust?.(plan)} disabled={disabled}>
          <PencilLine size={13} /> 调整计划
        </button>
        <span className="plan-foot-note">计划由模型提出；执行时仍需你逐步确认。</span>
      </footer>
    </motion.section>
  )
}