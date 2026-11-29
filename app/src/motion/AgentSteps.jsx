import React from 'react'
import './motion.css'

// Agent steps（Kokonut ai-loading 的意图）：把一次多智能体执行拆成一步步。
// 每个成员一个点 + 一条连线，状态用颜色和脉冲区分：
//   done 实心绿、running 呼吸的强调色、error 红、idle 灰。
export default function AgentSteps({ steps = [], title = '' }) {
  if (!steps.length) return null
  return (
    <div className="coisle-agentsteps" aria-label={title || '执行步骤'}>
      {steps.map((step, index) => (
        <div
          key={step.id || `${step.label}-${index}`}
          className={`coisle-agentstep is-${step.status || 'idle'}`}
          style={{ '--i': index }}
        >
          <span className="coisle-agentstep-dot" aria-hidden="true" />
          <span className="coisle-agentstep-label">{step.label}</span>
          {step.hint ? <span className="coisle-agentstep-hint">{step.hint}</span> : null}
        </div>
      ))}
    </div>
  )
}
