import React, { useMemo, useState } from 'react'
import { LockKeyhole, Pencil, Plus, Route, Target, X } from 'lucide-react'
import { buildMasteryPath, normalizeMastery, updateMasteryConcept } from '../lib/mastery.js'
import { Btn, IconBtn, Tag } from './ui/ui.jsx'
import { useToast } from '../views/shared.js'
import SwipeToast from './bits/micro/SwipeToast.jsx'

export default function MasteryPanel({ mastery, cards, onSave, onStartSession }) {
  const path = useMemo(() => buildMasteryPath(mastery), [mastery])
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [name, setName] = useState('')
  const [prerequisites, setPrerequisites] = useState([])
  const [goal, setGoal] = useState('0.8')
  const [due, setDue] = useState('')
  const [subject, setSubject] = useState('')
  const [examName, setExamName] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, showToast] = useToast()

  const save = async (next, message = '掌握度已更新') => {
    setBusy(true)
    try {
      await onSave(next)
      showToast(message, 'success')
      return true
    } catch (err) {
      showToast(err?.message || '保存失败', 'warn')
      return false
    } finally {
      setBusy(false)
    }
  }

  const openEditor = (concept = null) => {
    setEditingId(concept?.id || null)
    setName(concept?.name || '')
    setPrerequisites(concept?.prerequisites || [])
    setGoal(String(concept?.examGoal ?? 0.8))
    setDue(concept?.examDueDate || '')
    setSubject(concept?.subject || '')
    setExamName(concept?.examName || '')
    setOpen(true)
  }

  const saveConcept = async () => {
    const title = name.trim()
    if (!title) return
    const editing = path.concepts.find((concept) => concept.id === editingId)
    if (editing && path.concepts.some((concept) => concept.id !== editing.id && concept.name === title)) {
      showToast('概念名称重名', 'warn')
      return
    }
    try {
      const next = editing
        ? updateMasteryConcept(mastery, editing.id, { name: title, prerequisites, subject, examName, examGoal: Number(goal), examDueDate: due })
        : normalizeMastery({ ...mastery, concepts: [...path.concepts, {
          id: `concept_${Date.now().toString(36)}`, name: title, prerequisites, subject, examName,
          examGoal: Number(goal), examDueDate: due,
        }] })
      if (await save(next, editing ? '概念与前置关系已更新' : '概念与前置关系已保存')) {
        setEditingId(null)
        setName('')
        setPrerequisites([])
        setGoal('0.8')
        setDue('')
        setSubject('')
        setExamName('')
        setOpen(false)
      }
    } catch (err) {
      showToast(err.message || '前置关系无效', 'warn')
    }
  }

  const seedCards = async () => {
    const existing = new Set(path.concepts.map((concept) => concept.name))
    const topics = [...new Set(cards.map((card) => card.tags?.find(Boolean) || String(card.notePath || '').split('/').pop()?.replace(/\.md$/i, '')).filter(Boolean))]
      .filter((topic) => !existing.has(topic)).slice(0, 40)
    if (!topics.length) { showToast('卡片中的概念都已纳入', 'info'); return }
    await save(normalizeMastery({ ...mastery, concepts: [...path.concepts, ...topics.map((topic) => ({ id: `concept_${topic}`, name: topic, prerequisites: [] }))] }), `已纳入 ${topics.length} 个概念`)
  }

  return (
    <section className="glass mastery-panel" aria-label="知识掌握度">
      <SwipeToast toast={toast} />
      <header className="plan-card-head">
        <div>
          <span className="ui-mono plan-path-overline"><Target size={13} /> MASTERY · 掌握度与前驱知识</span>
          <p className="ui-muted">达到目标且至少完成 3 次有效作答的概念会自动快进；薄弱前驱未掌握时，后续概念保持锁定。</p>
        </div>
        <div className="ui-row">
          <Btn size="sm" variant="ghost" onClick={seedCards} disabled={busy}>从卡片纳入概念</Btn>
          <Btn size="sm" variant="primary" onClick={() => openEditor()} icon={<Plus size={12} />}>添加概念</Btn>
        </div>
      </header>

      <div className="mastery-summary">
        <Tag tone="mastered">已掌握 {path.summary.mastered}</Tag>
        <Tag tone="accent">可学习 {path.summary.unlocked}</Tag>
        <Tag tone="warn">薄弱 {path.summary.weak}</Tag>
        <Tag>快进 {path.summary.fastForwarded}</Tag>
      </div>

      {path.concepts.length ? <div className="mastery-list">
        {path.concepts.map((concept) => (
          <article className="mastery-concept" key={concept.id}>
            <div className="mastery-concept-head">
              <b>{concept.name}</b>
              {concept.mastered ? <Tag tone="mastered">已快进</Tag> : concept.unlocked ? <Tag tone="accent">可学习</Tag> : <Tag tone="warn"><LockKeyhole size={10} /> 待前置</Tag>}
            </div>
            <div className="mastery-meter"><i style={{ width: `${Math.round(concept.mastery * 100)}%` }} /></div>
            <small>{Math.round(concept.mastery * 100)}% · 目标 {Math.round(concept.examGoal * 100)}% · {concept.attempts} 次有效作答{concept.examDueDate ? ` · 考试 ${concept.examDueDate}` : ''}</small>
            {concept.facets ? (
              <small className="mastery-facets">
                即时 {concept.facets.immediate == null ? '—' : `${Math.round(concept.facets.immediate * 100)}%`} · 提示依赖 {concept.facets.hintDependency == null ? '—' : `${Math.round(concept.facets.hintDependency * 100)}%`} · 迁移 {concept.facets.transfer == null ? '—' : `${Math.round(concept.facets.transfer * 100)}%`} · 延迟保持 {concept.facets.retention == null ? '—' : `${Math.round(concept.facets.retention * 100)}%`}
              </small>
            ) : null}
            {(concept.subject || concept.examName) ? <p className="ui-muted">{[concept.subject, concept.examName].filter(Boolean).join(' · ')}</p> : null}
            {concept.blockedBy.length ? <p className="mastery-blocked">先掌握：{concept.blockedBy.join('、')}</p> : null}
            <div className="ui-row">
              <Btn size="sm" variant="primary" disabled={busy || !concept.unlocked || concept.mastered} onClick={() => onStartSession?.(concept.id)}><Route size={11} /> {concept.attempts ? '开始自动验证' : '开始自动学习'}</Btn>
              <span className="ui-muted">诊断 → 来源讲解 → 练习 → 模型评分</span>
              <IconBtn label="编辑概念" disabled={busy} onClick={() => openEditor(concept)}><Pencil size={12} /></IconBtn>
              <IconBtn label="删除概念" disabled={busy} onClick={() => save(normalizeMastery({ ...mastery, concepts: path.concepts.filter((item) => item.id !== concept.id) }))}><X size={12} /></IconBtn>
            </div>
          </article>
        ))}
      </div> : <p className="ui-muted">还没有概念。可手动添加，或从现有闪卡主题自动纳入。</p>}

      {open ? <div className="mastery-editor">
        <label>{editingId ? '编辑概念' : '概念名称'}<input className="ui-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：极限的 ε-δ 定义" /></label>
        <label>前置概念（可多选）<select className="ui-select" multiple value={prerequisites} onChange={(event) => setPrerequisites([...event.target.selectedOptions].map((option) => option.value))}>
          {path.concepts.filter((concept) => concept.id !== editingId).map((concept) => <option key={concept.id} value={concept.id}>{concept.name}</option>)}
        </select></label>
        <label>掌握目标<input className="ui-input" type="number" min="0.5" max="1" step="0.05" value={goal} onChange={(event) => setGoal(event.target.value)} /></label>
        <label>学科（用于隔离多学科来源）<input className="ui-input" value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="例如：数学、物理" /></label>
        <label>考试名称<input className="ui-input" value={examName} onChange={(event) => setExamName(event.target.value)} placeholder="例如：高数期末" /></label>
        <label>考试日期<input className="ui-input" type="date" value={due} onChange={(event) => setDue(event.target.value)} /></label>
        <div className="ui-row"><Btn size="sm" variant="primary" onClick={saveConcept} disabled={busy || !name.trim()}>{editingId ? '保存修改' : '保存概念'}</Btn><Btn size="sm" variant="ghost" onClick={() => setOpen(false)}>取消</Btn></div>
      </div> : null}
    </section>
  )
}
