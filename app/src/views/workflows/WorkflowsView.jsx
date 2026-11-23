import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, BookOpen, Check, ChevronLeft, ClipboardCheck, Copy, Layers,
  Pencil, Play, Plus, Search, Sparkles, StickyNote, Trash2, Workflow,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import '../../styles/workflows.css'

const STEP_KINDS = [
  { id: 'search', label: '检索', icon: Search },
  { id: 'read', label: '精读', icon: BookOpen },
  { id: 'ask', label: '推演', icon: Sparkles },
  { id: 'note', label: '笔记', icon: StickyNote },
  { id: 'cards', label: '闪卡', icon: Layers },
  { id: 'review', label: '自测', icon: ClipboardCheck },
]

const META = Object.fromEntries(STEP_KINDS.map((k) => [k.id, k]))
const uid = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
const emptyStep = (i = 0) => ({ id: uid('step'), kind: 'ask', title: `步骤 ${i + 1}`, prompt: '' })
const emptyFlow = () => ({ id: '', name: '', desc: '', steps: [emptyStep(0)] })

function normalizeDraft(draft) {
  return {
    ...draft,
    name: String(draft.name || '').trim().slice(0, 80),
    desc: String(draft.desc || '').trim().slice(0, 300),
    steps: draft.steps
      .map((s, i) => ({
        id: s.id || uid('step'),
        kind: META[s.kind] ? s.kind : 'ask',
        title: String(s.title || '').trim().slice(0, 120) || `步骤 ${i + 1}`,
        prompt: String(s.prompt || '').trim().slice(0, 4000),
      }))
      .filter((s) => s.prompt)
      .slice(0, 10),
  }
}

export default function WorkflowsView({ onNavigate, payload = null, onConsumePayload }) {
  const { workflows: doc, saveWorkflows, canChat, offline } = useApp()
  const [toast, showToast] = useToast()
  const flows = doc?.workflows || []
  const [selectedId, setSelectedId] = useState(() => flows[0]?.id || '')
  const selected = useMemo(() => flows.find((f) => f.id === selectedId) || flows[0] || null, [flows, selectedId])
  const [editOpen, setEditOpen] = useState(false)
  const [draft, setDraft] = useState(emptyFlow)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [saving, setSaving] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [runFlow, setRunFlow] = useState(null)
  const [runIndex, setRunIndex] = useState(0)
  const [doneSteps, setDoneSteps] = useState(() => new Set())

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id])

  const persist = async (nextFlows) => {
    const next = { version: 1, workflows: nextFlows }
    await saveWorkflows(next)
  }

  const openCreate = () => {
    setDraft(emptyFlow())
    setEditOpen(true)
  }

  useEffect(() => {
    if (!payload) return
    if (payload.create) openCreate()
    onConsumePayload?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  const openEdit = (flow) => {
    setDraft(JSON.parse(JSON.stringify(flow)))
    setEditOpen(true)
  }

  const saveDraft = async () => {
    const clean = normalizeDraft(draft)
    if (!clean.name) { showToast('给工作流起个名字', 'warn'); return }
    if (!clean.steps.length) { showToast('至少写一个有提示词的步骤', 'warn'); return }
    setSaving(true)
    try {
      const isNew = !clean.id
      const record = {
        ...clean,
        id: clean.id || uid('flow'),
        createdAt: draft.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      const next = isNew ? [record, ...flows] : flows.map((f) => (f.id === record.id ? record : f))
      await persist(next)
      setSelectedId(record.id)
      setEditOpen(false)
      showToast(isNew ? '工作流已创建' : '工作流已更新', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    } finally {
      setSaving(false)
    }
  }

  const removeFlow = async () => {
    if (!deleteTarget) return
    try {
      await persist(flows.filter((f) => f.id !== deleteTarget.id))
      if (selectedId === deleteTarget.id) setSelectedId('')
      setDeleteTarget(null)
      showToast('工作流已删除', 'info')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    }
  }

  const startRun = (flow) => {
    setRunFlow(flow)
    setRunIndex(0)
    setDoneSteps(new Set())
    setRunOpen(true)
  }

  const sendStep = (step) => {
    if (!step?.prompt) return
    onNavigate?.('chat', { prompt: step.prompt })
    setRunOpen(false)
  }

  const completeStep = () => {
    if (!runFlow) return
    setDoneSteps((prev) => new Set(prev).add(runIndex))
    setRunIndex((i) => Math.min(runFlow.steps.length - 1, i + 1))
  }

  const copyAll = async () => {
    if (!runFlow) return
    const text = runFlow.steps.map((s, i) => `${i + 1}. ${s.title}\n${s.prompt}`).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      showToast('全部步骤已复制', 'success')
    } catch {
      showToast('浏览器拒绝了剪贴板访问', 'warn')
    }
  }

  const runStep = runFlow?.steps?.[runIndex]
  const progress = runFlow?.steps?.length ? Math.round((doneSteps.size / runFlow.steps.length) * 100) : 0

  return (
    <div className="flow-view">
      <header className="plan-header">
        <div>
          <div className="ui-mono plan-overline">RESEARCH &amp; LEARNING FLOWS · 工作流</div>
          <h1 className="serif-display plan-title">把学习拆成可执行的步子</h1>
          <p className="ui-muted">
            自定义科研/学习流程，每一步都能直接送进对话、落成笔记或生成闪卡。{offline ? ' · 离线模式只保存在浏览器' : ''}
          </p>
        </div>
        <div className="ui-row" style={{ flexWrap: 'wrap' }}>
          <Btn size="sm" variant="ghost" onClick={openCreate} icon={<Plus size={12} />}>新建工作流</Btn>
          {selected && <Btn size="sm" variant="primary" onClick={() => startRun(selected)} disabled={!selected.steps.length} icon={<Play size={12} />}>运行「{selected.name}」</Btn>}
        </div>
      </header>

      <div className="flow-layout">
        <aside className="flow-list">
          {flows.map((flow, i) => (
            <button
              key={flow.id}
              type="button"
              className={`flow-list-item${selected?.id === flow.id ? ' is-on' : ''}`}
              onClick={() => setSelectedId(flow.id)}
              style={{ '--i': i }}
            >
              <span className="flow-list-icon"><Workflow size={15} /></span>
              <span className="flow-list-copy">
                <b>{flow.name}</b>
                <small>{flow.steps.length} 步{flow.preset ? ' · 预设' : ''}</small>
              </span>
              <ChevronLeft size={13} className="flow-list-arrow" />
            </button>
          ))}
          {!flows.length && <div className="ui-muted flow-list-empty">还没有工作流</div>}
        </aside>

        <main className="flow-main">
          {selected ? (
            <>
              <div className="glass flow-hero">
                <div className="flow-hero-head">
                  <div>
                    <div className="ui-mono flow-kicker">{selected.preset ? 'PRESET FLOW' : 'CUSTOM FLOW'}</div>
                    <h2 className="flow-name serif-display">{selected.name}</h2>
                    {selected.desc && <p className="ui-muted">{selected.desc}</p>}
                  </div>
                  <div className="ui-row">
                    <IconBtn label="编辑" onClick={() => openEdit(selected)}><Pencil size={14} /></IconBtn>
                    <IconBtn label="删除" onClick={() => setDeleteTarget(selected)}><Trash2 size={14} /></IconBtn>
                  </div>
                </div>
                <div className="flow-hero-foot">
                  <div className="flow-steps-mini">
                    {selected.steps.map((s, i) => {
                      const meta = META[s.kind] || META.ask
                      return (
                        <span key={s.id} className="flow-mini-step" title={s.title}>
                          <meta.icon size={11} /> {meta.label}
                          {i < selected.steps.length - 1 && <ArrowRight size={10} />}
                        </span>
                      )
                    })}
                  </div>
                  <Btn size="sm" variant="primary" onClick={() => startRun(selected)} icon={<Play size={12} />}>开始运行</Btn>
                </div>
              </div>

              <div className="flow-step-list">
                {selected.steps.map((s, i) => {
                  const meta = META[s.kind] || META.ask
                  return (
                    <article key={s.id} className="glass flow-step" style={{ '--i': i }}>
                      <div className="flow-step-index ui-mono">{String(i + 1).padStart(2, '0')}</div>
                      <div className="flow-step-body">
                        <div className="flow-step-head">
                          <Tag tone="accent"><meta.icon size={10} /> {meta.label}</Tag>
                          <b>{s.title}</b>
                        </div>
                        <p>{s.prompt}</p>
                      </div>
                      <Btn size="sm" variant="ghost" onClick={() => sendStep(s)} disabled={!canChat && !offline} icon={<ArrowRight size={11} />}>送进对话</Btn>
                    </article>
                  )
                })}
              </div>
            </>
          ) : (
            <EmptyState
              icon={<Workflow size={22} />}
              title="还没有工作流"
              desc="从「论文精读」「概念吃透」「考试冲刺」开始，或写一套自己的科研/复习流程。"
              actions={<Btn variant="primary" onClick={openCreate} icon={<Plus size={13} />}>新建第一个</Btn>}
            />
          )}
        </main>
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={draft.id ? '编辑工作流' : '新建工作流'}
        subtitle="每一步写清「要 AI 做什么」。最多 10 步，提示词越具体越可复用。"
        width={760}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setEditOpen(false)}>取消</Btn>
            <Btn size="sm" variant="primary" onClick={saveDraft} disabled={saving} icon={saving ? <Spinner size={12} /> : <Check size={12} />}>保存</Btn>
          </>
        )}
      >
        <div className="ui-stack flow-editor">
          <div className="form-grid">
            <div className="ui-field">
              <span className="ui-field-label">名称</span>
              <input className="ui-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="例如：组会前速读论文" autoFocus />
            </div>
            <div className="ui-field">
              <span className="ui-field-label">一句话说明</span>
              <input className="ui-input" value={draft.desc} onChange={(e) => setDraft({ ...draft, desc: e.target.value })} placeholder="这套流程帮你完成什么" />
            </div>
          </div>

          {draft.steps.map((step, i) => {
            const meta = META[step.kind] || META.ask
            return (
              <div key={step.id} className="flow-editor-step">
                <div className="flow-editor-step-head">
                  <span className="ui-mono">STEP {String(i + 1).padStart(2, '0')}</span>
                  <div className="flow-kind-picker">
                    {STEP_KINDS.map((k) => (
                      <button
                        key={k.id}
                        type="button"
                        className={`flow-kind${step.kind === k.id ? ' is-on' : ''}`}
                        onClick={() => setDraft({ ...draft, steps: draft.steps.map((s) => (s.id === step.id ? { ...s, kind: k.id } : s)) })}
                      >
                        <k.icon size={11} /> {k.label}
                      </button>
                    ))}
                  </div>
                  <span className="ui-spacer" />
                  <IconBtn
                    label="删除这一步"
                    onClick={() => setDraft({ ...draft, steps: draft.steps.filter((s) => s.id !== step.id) })}
                    disabled={draft.steps.length <= 1}
                  >
                    <Trash2 size={13} />
                  </IconBtn>
                </div>
                <input
                  className="ui-input"
                  value={step.title}
                  onChange={(e) => setDraft({ ...draft, steps: draft.steps.map((s) => (s.id === step.id ? { ...s, title: e.target.value } : s)) })}
                  placeholder={`${meta.label}这一步要做什么`}
                />
                <textarea
                  className="ui-textarea"
                  rows={3}
                  value={step.prompt}
                  onChange={(e) => setDraft({ ...draft, steps: draft.steps.map((s) => (s.id === step.id ? { ...s, prompt: e.target.value } : s)) })}
                  placeholder="写给 AI 的具体指令，例如：按「问题—方法—证据边界」拆解这篇论文，指出哪些结论有数据支撑。"
                />
              </div>
            )
          })}

          <Btn
            size="sm"
            variant="ghost"
            onClick={() => setDraft({ ...draft, steps: [...draft.steps, emptyStep(draft.steps.length)] })}
            disabled={draft.steps.length >= 10}
            icon={<Plus size={12} />}
          >
            再加一步
          </Btn>
        </div>
      </Modal>

      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="删除这个工作流？" subtitle="只删除流程定义，已经生成的笔记和闪卡会保留。" footer={(
        <>
          <Btn size="sm" variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Btn>
          <Btn size="sm" variant="primary" onClick={removeFlow}>删除</Btn>
        </>
      )}>
        <p className="ui-muted">{deleteTarget?.name}</p>
      </Modal>

      <Modal
        open={runOpen}
        onClose={() => setRunOpen(false)}
        title={`运行「${runFlow?.name || ''}」`}
        subtitle="一步一确认：你可以把当前步骤送进对话，或标记完成后继续。"
        width={640}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setRunOpen(false)}>退出</Btn>
            <Btn size="sm" variant="ghost" onClick={copyAll} icon={<Copy size={12} />}>复制全部</Btn>
            <Btn size="sm" variant="primary" onClick={() => sendStep(runStep)} disabled={!runStep?.prompt} icon={<ArrowRight size={12} />}>送进对话</Btn>
          </>
        )}
      >
        {runFlow && (
          <div className="flow-run">
            <div className="flow-run-progress">
              <span className="ui-mono">{progress}% · 第 {runIndex + 1} / {runFlow.steps.length} 步</span>
              <div className="flow-run-track"><i style={{ width: `${progress}%` }} /></div>
            </div>
            <div className="flow-run-dots">
              {runFlow.steps.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  className={`flow-run-dot${i === runIndex ? ' is-on' : ''}${doneSteps.has(i) ? ' is-done' : ''}`}
                  onClick={() => setRunIndex(i)}
                >
                  {doneSteps.has(i) ? <Check size={11} /> : String(i + 1)}
                </button>
              ))}
            </div>
            {runStep && (
              <div className="flow-run-card">
                <div className="flow-run-head">
                  <Tag tone="accent">{(META[runStep.kind] || META.ask).label}</Tag>
                  <b>{runStep.title}</b>
                </div>
                <p>{runStep.prompt}</p>
                <div className="flow-run-actions">
                  <Btn size="sm" variant="ghost" onClick={() => setRunIndex((i) => Math.min(runFlow.steps.length - 1, i + 1))}>跳过</Btn>
                  <Btn size="sm" variant="primary" onClick={completeStep} icon={<Check size={12} />}>完成，下一步</Btn>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}