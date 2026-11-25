import React, { useEffect, useMemo, useState } from 'react'
import { BookMarked, Check, FlaskConical, Plus, Sparkles, Trash2 } from 'lucide-react'
import Modal from './ui/Modal.jsx'
import SwipeToast from './bits/micro/SwipeToast.jsx'
import { Btn, IconBtn, Tag } from './ui/ui.jsx'
import { useToast } from '../views/shared.js'
import { useApp } from '../lib/app-context.jsx'
import { STUDY_METHODS, normalizeStudyMethods, normalizeCustomMethods, studyMethodPrompt, studyPrescription } from '../lib/learning-methods.js'
import './study-methods.css'

const LEVEL_LABEL = { A: '证据 A', B: '证据 B', C: '证据 C' }

function citationLine(citation) {
  if (!citation) return ''
  return `${citation.authors} (${citation.year}) · ${citation.title}`
}

export function StudyMethodFlow({ limit = 3 }) {
  const { config } = useApp()
  const ids = normalizeStudyMethods(config?.prefs?.studyMethods)
  const customs = normalizeCustomMethods(config?.prefs?.customMethods).slice(0, 1)
  if (!ids.length && !customs.length) return null
  const picked = ids.slice(0, limit).map((id) => STUDY_METHODS.find((method) => method.id === id)).filter(Boolean)
  const items = [...picked, ...customs]
  return (
    <div className="study-method-flow" aria-label="本轮学习法流程">
      {items.map((method, index) => {
        const full = method.steps?.length ? method.steps.slice(0, 3).join(' → ') : (method.summary || method.directive || '')
        return (
          <span key={method.id || method.name} className="study-method-flow-item" style={{ animationDelay: `${index * 70}ms` }} title={full}>
            <b>{method.name}</b>
            <small>{full.length > 34 ? `${full.slice(0, 34)}…` : full}</small>
            <i className={`study-method-flow-dot is-${(method.evidence?.level || 'C').toLowerCase()}`} aria-hidden="true" />
          </span>
        )
      })}
    </div>
  )
}


export function StudyPrescription({ onNavigate, dueCount = 0 }) {
  const { config } = useApp()
  const rows = studyPrescription(config?.prefs, { limit: 3 })
  if (!rows.length) return null
  return (
    <section className="study-prescription" aria-label="今日学习处方">
      <div className="study-prescription-head">
        <span className="ui-mono"><Sparkles size={12} /> TODAY'S METHOD · 今日学习处方</span>
        <span className="study-prescription-meta">{dueCount ? `${dueCount} 张到期卡` : '按当前学习法执行'}</span>
      </div>
      <div className="study-prescription-rows">
        {rows.map((row, index) => (
          <button
            key={row.id}
            type="button"
            className="study-prescription-row"
            style={{ animationDelay: `${index * 60}ms` }}
            onClick={() => onNavigate?.(row.action.view, row.action.payload || null)}
          >
            <span className={`study-prescription-index is-${row.level.toLowerCase()}`}>{index + 1}</span>
            <span className="study-prescription-text">
              <b>{row.title}</b>
              <small>{row.hint}</small>
            </span>
            <span className="study-prescription-go">{row.action.label} →</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export default function StudyMethodPicker({ compact = true }) {
  const { config, saveConfig } = useApp()
  const [toast, showToast] = useToast()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState([])
  const [customs, setCustoms] = useState([])
  const [busy, setBusy] = useState(false)
  const [building, setBuilding] = useState(false)
  const [form, setForm] = useState({ name: '', summary: '', steps: '', directive: '', citation: '' })

  const saved = useMemo(() => normalizeStudyMethods(config?.prefs?.studyMethods), [config?.prefs?.studyMethods])
  const savedCustoms = useMemo(() => normalizeCustomMethods(config?.prefs?.customMethods), [config?.prefs?.customMethods])
  const activeCount = saved.length + savedCustoms.length

  useEffect(() => {
    if (!open) return
    setDraft(saved)
    setCustoms(savedCustoms)
    setBuilding(false)
    setForm({ name: '', summary: '', steps: '', directive: '', citation: '' })
  }, [open, saved, savedCustoms])

  const toggle = (id) => {
    setDraft((list) => list.includes(id) ? list.filter((item) => item !== id) : (list.length >= 4 ? list : [...list, id]))
  }

  const persist = async (nextDraft, nextCustoms) => {
    setBusy(true)
    try {
      await saveConfig({ prefs: { studyMethods: nextDraft, customMethods: nextCustoms } })
      showToast('学习法已保存，下一轮讲解按新流程执行')
      return true
    } catch (err) {
      showToast(err.message || '学习法保存失败', 'warn')
      return false
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    if (await persist(normalizeStudyMethods(draft), normalizeCustomMethods(customs))) setOpen(false)
  }

  const addCustom = async () => {
    const name = form.name.trim()
    const directive = form.directive.trim()
    const steps = form.steps.split('\n').map((step) => step.trim()).filter(Boolean).slice(0, 6)
    if (!name || (!directive && !steps.length)) {
      showToast('写一个名称，再加步骤或指令', 'warn')
      return
    }
    const item = {
      id: `custom_${Date.now().toString(36)}`,
      name: name.slice(0, 40),
      summary: form.summary.trim().slice(0, 160),
      steps,
      directive: directive.slice(0, 500),
      citation: form.citation.trim().slice(0, 200),
      createdAt: new Date().toISOString(),
    }
    const next = [...customs, item].slice(-8)
    setCustoms(next)
    setBuilding(false)
    setForm({ name: '', summary: '', steps: '', directive: '', citation: '' })
    if (await persist(normalizeStudyMethods(draft), normalizeCustomMethods(next))) {
      showToast('自定义学习法已启用')
    }
  }

  const removeCustom = async (id) => {
    const next = customs.filter((item) => item.id !== id)
    setCustoms(next)
    await persist(normalizeStudyMethods(draft), normalizeCustomMethods(next))
  }

  return (
    <>
      <button
        type="button"
        className={`study-method-trigger${compact ? ' is-compact' : ''}`}
        onClick={() => setOpen(true)}
        title="选择或自定义学习法：只改变教学流程，不降低事实标准"
      >
        <span className="study-method-trigger-icon"><Sparkles size={12} /></span>
        <span>学习法{activeCount ? ` · ${activeCount}` : ' · 默认'}</span>
        {activeCount ? <span className="study-method-pulse" aria-hidden="true" /> : null}
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="学习法编排"
        width={720}
        subtitle="依据学习科学证据选择流程；内置最多 4 个，自定义最多 8 个（每轮取前 3 个执行）。只改变教学顺序，不降低事实标准。"
        footer={(
          <>
            <span className="study-method-foot-note">已选 {draft.length}/4 个内置 · {customs.length} 个自定义</span>
            <Btn size="sm" variant="ghost" onClick={() => setOpen(false)}>取消</Btn>
            <Btn size="sm" variant="primary" disabled={busy} onClick={save} icon={<Check size={12} />}>{busy ? '保存中…' : '保存并应用'}</Btn>
          </>
        )}
      >
        <div className="study-method-body">
          <div className="study-method-grid">
            {STUDY_METHODS.map((method) => {
              const on = draft.includes(method.id)
              const stat = (config?.prefs?.methodStats || {})[method.id]
              const accuracy = stat?.total ? Math.round((stat.correct / stat.total) * 100) : 0
              return (
                <button
                  key={method.id}
                  type="button"
                  className={`study-method-card${on ? ' is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() => toggle(method.id)}
                >
                  <span className="study-method-card-top">
                    <b>{method.name}</b>
                    <span className={`study-method-level is-${method.evidence.level.toLowerCase()}`}>{LEVEL_LABEL[method.evidence.level]}</span>
                    <span className={`study-method-check${on ? ' is-on' : ''}`}>{on ? <Check size={11} /> : null}</span>
                  </span>
                  <small>{method.short}</small>
                  <span className="study-method-steps">{method.steps.join(' → ')}</span>
                  <span className="study-method-evidence" title={`${method.evidence.summary} · ${citationLine(method.evidence.citations[0])}${method.evidence.citations[1] ? ` · ${citationLine(method.evidence.citations[1])}` : ''}`}>
                    <BookMarked size={10} /> {citationLine(method.evidence.citations[0])}
                  </span>
                  {stat ? <span className="study-method-stats">你的记录：{stat.sessions} 次 · {stat.total ? `${accuracy}%` : '待作答'}</span> : null}
                </button>
              )
            })}
          </div>

          <div className="study-method-custom">
            <div className="study-method-custom-head">
              <span><FlaskConical size={12} /> 我的学习法</span>
              <Btn size="sm" variant="ghost" icon={<Plus size={11} />} onClick={() => setBuilding((value) => !value)}>{building ? '收起' : '新建'}</Btn>
            </div>

            {customs.length ? (
              <div className="study-method-custom-list">
                {customs.map((item) => (
                  <div key={item.id} className="study-method-custom-item">
                    <div>
                      <b>{item.name}</b>
                      <small>{item.summary || item.steps.join(' → ') || item.directive.slice(0, 80)}</small>
                      {item.citation ? <span className="ui-mono">依据：{item.citation}</span> : null}
                    </div>
                    <IconBtn label={`删除 ${item.name}`} onClick={() => removeCustom(item.id)}><Trash2 size={11} /></IconBtn>
                  </div>
                ))}
              </div>
            ) : <p className="ui-muted">把你自己验证有效的流程写成学习法；它会和内置方法一起进入讲解、出题与评分。</p>}

            {building ? (
              <div className="study-method-builder">
                <div className="ui-field"><span className="ui-field-label">名称</span><input className="ui-input" maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：三遍复述法" /></div>
                <div className="ui-field"><span className="ui-field-label">一句话说明</span><input className="ui-input" maxLength={160} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} placeholder="它解决什么学习问题" /></div>
                <div className="ui-field"><span className="ui-field-label">步骤（每行一步）</span><textarea className="ui-textarea" rows={3} maxLength={800} value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} placeholder={'先复述\n再对照材料\n最后做一道迁移题'} /></div>
                <div className="ui-field"><span className="ui-field-label">给模型的执行指令</span><textarea className="ui-textarea" rows={3} maxLength={500} value={form.directive} onChange={(e) => setForm({ ...form, directive: e.target.value })} placeholder="先让学习者闭卷复述，再对照材料补缺，最后给一道迁移题并评分。" /></div>
                <div className="ui-field"><span className="ui-field-label">依据（可选）</span><input className="ui-input" maxLength={200} value={form.citation} onChange={(e) => setForm({ ...form, citation: e.target.value })} placeholder="论文 / 课程 / 你自己的对照实验" /></div>
                <div className="ui-row"><Btn size="sm" variant="primary" icon={<Check size={12} />} onClick={addCustom}>添加并启用</Btn><Btn size="sm" variant="ghost" onClick={() => setBuilding(false)}>取消</Btn></div>
              </div>
            ) : null}
          </div>

          <div className="study-method-preview">
            <span className="ui-mono">将注入下一轮讲解的指令</span>
            <pre>{studyMethodPrompt({ studyMethods: draft, customMethods: customs }) || '（未选择学习法，使用默认引导流程）'}</pre>
          </div>
        </div>
      </Modal>
      <SwipeToast toast={toast} />
    </>
  )
}