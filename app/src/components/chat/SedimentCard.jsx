import React, { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Bookmark, Check, Sprout, WandSparkles, X } from 'lucide-react'

const KIND_LABELS = { Fact: '事实', Lesson: '教训', Pattern: '模式' }

// 对话沉淀卡：模型只「提议」，保存必须由用户点击；忽略同样会被记住。
export default function SedimentCard({
  sediment,
  onSaveMemory,
  onSaveSkill,
  onIgnore,
  className = '',
}) {
  const reduce = useReducedMotion()
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState(sediment?.status || 'pending')
  const [error, setError] = useState('')
  if (!sediment) return null

  const memory = sediment.memory && String(sediment.memory.text || '').trim() ? sediment.memory : null
  const skill = sediment.skill && String(sediment.skill.instructions || '').trim() ? sediment.skill : null
  if (!memory && !skill) return null
  if (status === 'ignored') {
    return <div className={`sediment-card is-ignored ${className}`.trim()}>已忽略本次沉淀建议</div>
  }

  const tookMemory = status === 'saved-memory' || status === 'saved-both'
  const tookSkill = status === 'saved-skill' || status === 'saved-both'

  const save = async (kind) => {
    if (busy) return
    setBusy(kind)
    setError('')
    try {
      if (kind === 'memory') await onSaveMemory?.(memory)
      else await onSaveSkill?.(skill)
      setStatus((prev) => {
        const next = kind === 'memory'
          ? (prev === 'saved-skill' ? 'saved-both' : 'saved-memory')
          : (prev === 'saved-memory' ? 'saved-both' : 'saved-skill')
        onIgnore?.(next, { silent: true })
        return next
      })
    } catch (err) {
      setError(err?.message || '保存失败')
    } finally {
      setBusy('')
    }
  }

  const ignore = () => {
    setStatus('ignored')
    onIgnore?.('ignored')
  }

  return (
    <motion.section
      className={`sediment-card ${className}`.trim()}
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      aria-label="对话沉淀建议"
    >
      <header className="sediment-head">
        <span className="sediment-kicker"><Sprout size={13} /> 沉淀卡</span>
        <span className="sediment-note">模型建议 · 不会自动写入</span>
        <span className="sediment-spacer" />
        <button type="button" className="sediment-ignore" onClick={ignore} aria-label="忽略沉淀建议">
          <X size={12} /> 忽略
        </button>
      </header>

      {memory ? (
        <div className="sediment-block">
          <div className="sediment-block-head">
            <Bookmark size={12} /> 记忆
            <span className="sediment-kind">{KIND_LABELS[memory.kind] || memory.kind || '经验'}</span>
          </div>
          <div className="sediment-text">{memory.text}</div>
          {memory.reason ? <div className="sediment-reason">{memory.reason}</div> : null}
          <button type="button" className="sediment-btn" onClick={() => save('memory')} disabled={tookMemory || busy === 'memory'}>
            {tookMemory ? <Check size={12} /> : <Bookmark size={12} />}
            {tookMemory ? '已保存记忆' : busy === 'memory' ? '保存中…' : '保存记忆'}
          </button>
        </div>
      ) : null}

      {skill ? (
        <div className="sediment-block">
          <div className="sediment-block-head">
            <WandSparkles size={12} /> 技能
            <span className="sediment-kind">{skill.name}</span>
          </div>
          {skill.description ? <div className="sediment-text">{skill.description}</div> : null}
          <div className="sediment-skill-instructions">{skill.instructions}</div>
          <button type="button" className="sediment-btn" onClick={() => save('skill')} disabled={tookSkill || busy === 'skill'}>
            {tookSkill ? <Check size={12} /> : <WandSparkles size={12} />}
            {tookSkill ? '已保存技能' : busy === 'skill' ? '保存中…' : '保存为技能'}
          </button>
        </div>
      ) : null}

      {error ? <div className="sediment-error">{error}</div> : null}
      <div className="sediment-foot">只有你点击保存后，才会写入本地记忆或技能库。</div>
    </motion.section>
  )
}