import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight, BookOpen, Check, ChevronLeft, ClipboardCheck, Copy, Layers,
  Pencil, Play, Plus, Search, Sparkles, Square, StickyNote, Trash2, Workflow,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { createWorkflowExecutor, saveWorkflowReport } from '../../lib/workflow-executor.js'
import { runWorkflow, workflowRunMarkdown } from '../../lib/workflow-runner.js'
import { observeWorkflowStep } from '../../lib/observation.js'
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
  const app = useApp()
  const { workflows: doc, saveWorkflows, canChat, offline, notes, cards, experiences, memory, skills, plugins, config, activeProfile, createNote, addCards, logRun } = app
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
  const [runResult, setRunResult] = useState(null)
  const [reportPath, setReportPath] = useState('')
  const [reportError, setReportError] = useState('')
  const [reportSaving, setReportSaving] = useState(false)
  const runController = useRef(null)
  const runToken = useRef(0)
  const reportAttempt = useRef(null)
  const reportSavingRef = useRef(false)
  const liveOutput = useRef(new Map())
  const observedSteps = useRef(new Set())
  const running = ['running', 'stopping'].includes(runResult?.status)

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

  useEffect(() => () => {
    runToken.current += 1
    runController.current?.abort()
  }, [])

  const closeRun = () => {
    if (running) {
      runController.current?.abort()
      return
    }
    setRunOpen(false)
  }

  const persistReport = async () => {
    const attempt = reportAttempt.current
    if (!attempt || reportSavingRef.current) return false
    reportSavingRef.current = true
    setReportSaving(true)
    setReportError('')
    try {
      const report = await saveWorkflowReport({ workflow: attempt.flow, run: attempt.run, context: { createNote, logRun } })
      if (runToken.current === attempt.token) setReportPath(report.path || '')
      return true
    } catch (error) {
      if (runToken.current === attempt.token) setReportError(`运行已结束，但报告保存失败：${error?.message || '请重试'}`)
      return false
    } finally {
      reportSavingRef.current = false
      if (runToken.current === attempt.token) setReportSaving(false)
    }
  }

  const startRun = async (flow) => {
    if (!flow?.steps?.length || runController.current || reportSavingRef.current) return
    const token = ++runToken.current
    const controller = new AbortController()
    runController.current = controller
    reportAttempt.current = null
    liveOutput.current = new Map()
    observedSteps.current = new Set()
    setRunFlow(flow)
    setReportPath('')
    setReportError('')
    setReportSaving(false)
    setRunResult({ status: 'running', results: flow.steps.map((step, index) => ({ ...step, index, status: 'pending', error: '', output: null })) })
    setRunOpen(true)
    const execute = createWorkflowExecutor({ config, activeProfile, canChat, notes, cards, experiences, memory, skills, plugins, createNote, addCards }, {
      onLiveOutput: ({ stepId, delta, text }) => {
        if (runToken.current !== token) return
        liveOutput.current.set(stepId, text || `${liveOutput.current.get(stepId) || ''}${delta || ''}`)
        setRunResult((current) => ({
          ...current,
          results: current.results.map((item) => item.id === stepId ? { ...item, liveText: liveOutput.current.get(stepId) } : item),
        }))
      },
    })
    try {
      const result = await runWorkflow({
        workflow: flow,
        execute,
        signal: controller.signal,
        onStep: ({ run, status, stepId, index }) => {
          if (runToken.current === token && stepId && ['succeeded', 'failed', 'stopped'].includes(status)) {
            const seen = observedSteps.current
            const key = `${stepId}:${status}`
            if (!seen.has(key)) {
              seen.add(key)
              // 观测写回：节点跑完记一次参与度。节点失败属于工程结果（模型超时、
              // 检索没命中），不是「这个概念答错了」，所以不带 conceptId、不进掌握度。
              observeWorkflowStep(flow, run?.results?.find((item) => item.id === stepId) || { id: stepId, index }, status)
            }
          }
          if (runToken.current === token) setRunResult(run)
        },
      })
      if (runToken.current !== token) return
      runController.current = null
      reportAttempt.current = { flow, run: result, token }
      const reportSaved = await persistReport()
      if (runToken.current === token) {
        const message = result.status === 'completed'
          ? (reportSaved ? '工作流已执行并保存报告' : '工作流已执行，报告保存失败，可单独重试')
          : result.status === 'stopped' ? '工作流已停止，部分产出已保留' : '工作流在某一步失败，部分产出已保留'
        showToast(message, result.status === 'completed' && reportSaved ? 'success' : 'warn')
      }
    } finally {
      if (runToken.current === token) runController.current = null
    }
  }

  const stopRun = () => {
    setRunResult((current) => ({ ...current, status: 'stopping' }))
    runController.current?.abort()
  }

  const sendStep = (step) => {
    if (!step?.prompt) return
    onNavigate?.('chat', { prompt: step.prompt })
    setRunOpen(false)
  }

  const copyAll = async () => {
    if (!runFlow) return
    const text = runResult ? workflowRunMarkdown(runFlow, runResult) : runFlow.steps.map((s, i) => `${i + 1}. ${s.title}\n${s.prompt}`).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      showToast(runResult ? '本次实际运行报告已复制' : '全部步骤已复制', 'success')
    } catch {
      showToast('浏览器拒绝了剪贴板访问', 'warn')
    }
  }

  const runStep = runResult?.results?.find((item) => item.status === 'running') || runResult?.results?.find((item) => item.status === 'failed') || null
  const completedSteps = runResult?.results?.filter((item) => item.status === 'succeeded').length || 0
  const progress = runResult?.results?.length ? Math.round((completedSteps / runResult.results.length) * 100) : 0
  const runLabels = { running: '执行中', stopping: '正在停止', completed: '已完成', failed: '执行失败', stopped: '已停止' }
  const stepLabels = { pending: '待执行', running: '执行中', succeeded: '已完成', failed: '失败', stopped: '已停止', skipped: '已跳过' }

  return (
    <div className="flow-view">
      <header className="plan-header">
        <div>
          <div className="ui-mono plan-overline">RESEARCH &amp; LEARNING FLOWS · 工作流</div>
          <h1 className="serif-display plan-title">把学习拆成可执行的步子</h1>
          <p className="ui-muted">
            自定义科研/学习流程，点击运行后会真实执行检索、模型推演、笔记保存与闪卡生成，并留下可回溯报告。{offline ? ' · 离线模式只保存在浏览器' : ''}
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
        onClose={closeRun}
        title={`运行「${runFlow?.name || ''}」`}
        subtitle={running ? '系统正在按顺序执行真实步骤；停止后会保留已完成产出并保存部分报告。' : '这里展示每一步的真实状态、产出与失败原因。运行报告会保存到「工作流产出」。'}
        width={760}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={closeRun}>{running ? '停止并退出' : '关闭'}</Btn>
            <Btn size="sm" variant="ghost" onClick={copyAll} icon={<Copy size={12} />}>复制报告</Btn>
            {running
              ? <Btn size="sm" variant="primary" onClick={stopRun} disabled={runResult?.status === 'stopping'} icon={<Square size={12} />}>停止运行</Btn>
              : reportSaving
                ? <Btn size="sm" variant="primary" disabled icon={<Spinner size={12} />}>保存报告中</Btn>
                : <>
                  {reportError && <Btn size="sm" variant="ghost" onClick={persistReport}>重试保存报告</Btn>}
                  <Btn size="sm" variant="primary" onClick={() => startRun(runFlow)} disabled={!runFlow?.steps?.length} icon={<Play size={12} />}>重新运行</Btn>
                </>}
          </>
        )}
      >
        {runFlow && runResult && (
          <div className="flow-run">
            <div className="flow-run-progress">
              <span className="ui-mono" role="status">{runLabels[runResult.status] || runResult.status} · {progress}% · 已完成 {completedSteps} / {runResult.results.length} 步</span>
              <div className="flow-run-track"><i style={{ width: `${progress}%` }} /></div>
            </div>
            <div className="flow-run-dots" aria-label="步骤状态">
              {runResult.results.map((item) => (
                <span key={item.id} className={`flow-run-dot is-${item.status}`} title={`${item.title} · ${stepLabels[item.status]}`}>
                  {item.status === 'succeeded' ? <Check size={11} /> : item.status === 'running' ? <Spinner size={11} /> : item.index + 1}
                </span>
              ))}
            </div>
            {runStep && (
              <div className={`flow-run-card is-${runStep.status}`}>
                <div className="flow-run-head">
                  <Tag tone="accent">{(META[runStep.kind] || META.ask).label}</Tag>
                  <b>{runStep.title}</b>
                  <span className="ui-mono flow-run-state">{stepLabels[runStep.status]}</span>
                </div>
                <p>{runStep.prompt}</p>
                {runStep.error && <p className="flow-run-error" role="alert">{runStep.error}</p>}
              </div>
            )}
            <div className="flow-run-results" aria-live="polite">
              {runResult.results.map((item) => (
                <details key={item.id} className={`flow-run-result is-${item.status}`} open={item.status === 'running' || item.status === 'failed'}>
                  <summary>
                    <span>{item.status === 'succeeded' ? <Check size={12} /> : String(item.index + 1).padStart(2, '0')}</span>
                    <b>{item.title}</b>
                    <small>{stepLabels[item.status]}</small>
                  </summary>
                  <div className="flow-run-result-body">
                    <p>{item.prompt}</p>
                    {item.error && <p className="flow-run-error" role="alert">{item.error}</p>}
                    {item.liveText && item.status === 'running' && <pre>{item.liveText.slice(-4000)}</pre>}
                    {item.output?.text && <pre>{item.output.text}</pre>}
                    {item.output?.ref && <span className="ui-mono">已保存引用：{item.output.ref}</span>}
                    {!item.output?.text && !item.error && !item.liveText && <span className="ui-muted">尚无产出</span>}
                  </div>
                </details>
              ))}
            </div>
            {reportPath && <p className="flow-run-saved" role="status">运行报告已保存：{reportPath}</p>}
            {reportError && <p className="flow-run-error" role="alert">{reportError}</p>}
          </div>
        )}
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}