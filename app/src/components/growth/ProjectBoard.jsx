import React, { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Circle, CircleCheck, FlaskConical, Plus, Trash2 } from 'lucide-react'
import { Btn, EmptyState, Spinner, Tag } from '../ui/ui.jsx'
import {
  createProjectApi, deleteProjectApi, getProjects, patchProjectApi,
} from '../../lib/api.js'

const DEPTHS = [
  { value: 'skim', label: '略读', hint: '先看清轮廓，不追求完整' },
  { value: 'study', label: '学习', hint: '理解并练习，能讲清关键步骤' },
  { value: 'research', label: '研究', hint: '带着自己的问题去查证与产出' },
]
const STATUSES = [
  { value: 'active', label: '进行中' },
  { value: 'paused', label: '暂停' },
  { value: 'done', label: '已完成' },
]

const depthLabel = (value) => DEPTHS.find((item) => item.value === value)?.label || value
const statusLabel = (value) => STATUSES.find((item) => item.value === value)?.label || value
const claimLabel = { open: '待验证', supported: '有支撑', refuted: '被反驳' }

export default function ProjectBoard({ refreshKey = 0, onChanged, onNavigate }) {
  const [items, setItems] = useState([])
  const [status, setStatus] = useState('loading')
  const [openId, setOpenId] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  const load = async () => {
    try {
      const data = await getProjects()
      setItems(Array.isArray(data?.items) ? data.items : [])
      setStatus('ready')
    } catch {
      setStatus('error')
    }
  }

  useEffect(() => { load() }, [refreshKey])

  const counts = useMemo(() => ({
    active: items.filter((item) => item.status === 'active').length,
    done: items.filter((item) => item.status === 'done').length,
  }), [items])

  const apply = (data) => {
    if (Array.isArray(data?.items)) setItems(data.items)
    else if (data?.project) setItems((prev) => prev.map((item) => (item.id === data.project.id ? data.project : item)))
    onChanged?.()
  }

  const update = async (project, patch, key = 'patch') => {
    setBusy(`${key}:${project.id}`)
    setError('')
    try {
      const data = await patchProjectApi(project.id, patch)
      apply(data)
    } catch (err) {
      setError(err.message || '更新失败，稍后再试')
    } finally {
      setBusy('')
    }
  }

  const remove = async (project) => {
    if (!window.confirm(`删除项目「${project.title}」？任务与 claim 会一起删除。`)) return
    setBusy(`delete:${project.id}`)
    try {
      const data = await deleteProjectApi(project.id)
      apply(data)
      setOpenId('')
    } catch (err) {
      setError(err.message || '删除失败')
    } finally {
      setBusy('')
    }
  }

  const create = async (payload) => {
    setBusy('create')
    setError('')
    try {
      const data = await createProjectApi(payload)
      apply(data)
      setCreating(false)
      if (data?.project?.id) setOpenId(data.project.id)
    } catch (err) {
      setError(err.message || '创建失败')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="growth-card project-board">
      <div className="growth-card-head">
        <span className="growth-kicker"><FlaskConical size={13} /> 项目 · Project</span>
        <span className="ui-row" style={{ gap: 10 }}>
          <span className="ui-mono">{counts.active} 进行中</span>
          <Btn size="sm" variant="ghost" icon={<Plus size={12} />} onClick={() => setCreating((value) => !value)}>
            新建项目
          </Btn>
        </span>
      </div>
      <p className="growth-desc">
        项目是用来回答一个问题的容器：深度自选，任务与 claim 随着理解往前走。做不完也可以暂停，不算失败。
      </p>

      {creating ? <CreateForm busy={busy === 'create'} onCancel={() => setCreating(false)} onSubmit={create} /> : null}
      {error ? <div className="growth-error" role="alert">{error}</div> : null}

      {status === 'loading' ? (
        <div className="growth-loading"><Spinner size={14} /><span>正在读取项目…</span></div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<FlaskConical size={18} />}
          title="还没有项目"
          desc="把一条种子「开成项目」，或者直接新建。问题比日程更重要：先写下你想回答什么。"
          actions={(
            <Btn size="sm" variant="primary" icon={<Plus size={12} />} onClick={() => setCreating(true)}>
              新建第一个项目
            </Btn>
          )}
        />
      ) : (
        <ul className="project-list">
          {items.map((project) => {
            const open = openId === project.id
            const tasksDone = project.tasks.filter((task) => task.done).length
            return (
              <li key={project.id} className={`project-card is-${project.status}`}>
                <button type="button" className="project-card-head" onClick={() => setOpenId(open ? '' : project.id)} aria-expanded={open}>
                  <span className="project-title">{project.title}</span>
                  <span className="ui-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <Tag tone="outline">{depthLabel(project.depth)}</Tag>
                    <Tag tone={project.status === 'done' ? 'mastered' : project.status === 'paused' ? 'warn' : 'accent'}>{statusLabel(project.status)}</Tag>
                    <span className="ui-mono">{tasksDone}/{project.tasks.length} 任务</span>
                    <span className="ui-mono">{project.claims.length} claim</span>
                    {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </span>
                </button>
                {!open && project.question ? <p className="project-question-preview">{project.question}</p> : null}

                {open ? (
                  <div className="project-detail">
                    <label className="ui-field">
                      <span className="ui-field-label">标题</span>
                      <input
                        className="ui-input"
                        defaultValue={project.title}
                        maxLength={200}
                        onBlur={(e) => {
                          const title = e.target.value.trim()
                          if (title && title !== project.title) update(project, { title })
                        }}
                      />
                    </label>
                    <label className="ui-field">
                      <span className="ui-field-label">想回答的问题</span>
                      <textarea
                        className="ui-textarea"
                        rows={2}
                        defaultValue={project.question}
                        maxLength={2000}
                        onBlur={(e) => {
                          const question = e.target.value.trim()
                          if (question !== project.question) update(project, { question })
                        }}
                      />
                    </label>

                    <div className="ui-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <span className="ui-field-label" style={{ margin: 0 }}>深度</span>
                      {DEPTHS.map((depth) => (
                        <button key={depth.value} type="button"
                          className={`quick-chip${project.depth === depth.value ? ' is-on' : ''}`}
                          title={depth.hint}
                          onClick={() => update(project, { depth: depth.value })}>
                          {depth.label}
                        </button>
                      ))}
                      <span className="ui-field-label" style={{ margin: 0, marginLeft: 6 }}>状态</span>
                      {STATUSES.map((option) => (
                        <button key={option.value} type="button"
                          className={`quick-chip${project.status === option.value ? ' is-on' : ''}`}
                          onClick={() => update(project, { status: option.value })}>
                          {option.label}
                        </button>
                      ))}
                    </div>

                    <div className="project-columns">
                      <div className="project-column">
                        <div className="ui-section-label">任务</div>
                        {project.tasks.length === 0 ? <p className="ui-muted">还没有任务。先加一个下一步，小到 15 分钟能做完。</p> : (
                          <ul className="project-task-list">
                            {project.tasks.map((task) => (
                              <li key={task.id}>
                                <button type="button" className={`project-task${task.done ? ' is-done' : ''}`}
                                  onClick={() => update(project, { task: { id: task.id, done: !task.done } })}>
                                  {task.done ? <CircleCheck size={14} /> : <Circle size={14} />}
                                  <span>{task.text}</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                        <AddInline placeholder="添加任务，Enter 保存" busy={busy === `patch:${project.id}`}
                          onAdd={(value) => update(project, { addTask: value })} />
                      </div>

                      <div className="project-column">
                        <div className="ui-section-label">Claims</div>
                        {project.claims.length === 0 ? <p className="ui-muted">还没有 claim。写下一个你目前相信、但愿意被检验的说法。</p> : (
                          <ul className="project-claim-list">
                            {project.claims.map((claim) => (
                              <li key={claim.id} className="project-claim">
                                <span className="project-claim-text">{claim.text}</span>
                                <button type="button" className={`ui-tag ui-tag-${claim.status === 'supported' ? 'mastered' : claim.status === 'refuted' ? 'warn' : 'outline'}`}
                                  title="点击切换：待验证 → 有支撑 → 被反驳"
                                  onClick={() => update(project, {
                                    claim: {
                                      id: claim.id,
                                      status: claim.status === 'open' ? 'supported' : claim.status === 'supported' ? 'refuted' : 'open',
                                    },
                                  })}>
                                  {claimLabel[claim.status] || claim.status}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                        <AddInline placeholder="添加 claim，Enter 保存" busy={busy === `patch:${project.id}`}
                          onAdd={(value) => update(project, { addClaim: value })} />
                      </div>
                    </div>

                    {project.artifacts.length ? (
                      <div className="project-artifacts">
                        <div className="ui-section-label">产出</div>
                        <div className="ui-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                          {project.artifacts.map((artifact, index) => <Tag key={`${artifact}-${index}`} tone="info">{artifact}</Tag>)}
                        </div>
                      </div>
                    ) : null}

                    <div className="ui-row" style={{ flexWrap: 'wrap' }}>
                      <span className="ui-mono" style={{ color: 'var(--ink-3)' }}>
                        {project.createdAt ? `创建于 ${new Date(project.createdAt).toLocaleDateString('zh-CN')}` : '创建时间未知'}
                        {project.seedId ? ' · 来自种子' : ''}
                      </span>
                      <span style={{ flex: 1 }} />
                      {onNavigate ? (
                        <Btn size="sm" variant="ghost" onClick={() => onNavigate('chat', { prompt: `围绕项目「${project.title}」的问题：${project.question}。先别给结论，帮我判断下一步最值得查证的是什么。` })}>
                          带着问题进对话
                        </Btn>
                      ) : null}
                      <Btn size="sm" variant="ghost" icon={<Trash2 size={12} />} disabled={Boolean(busy)} onClick={() => remove(project)}>
                        删除项目
                      </Btn>
                    </div>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function AddInline({ placeholder, busy, onAdd }) {
  const [value, setValue] = useState('')
  const submit = () => {
    const text = value.trim()
    if (!text) return
    onAdd(text)
    setValue('')
  }
  return (
    <div className="project-add-row">
      <input
        className="ui-input"
        value={value}
        maxLength={300}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
      />
      <Btn size="sm" variant="ghost" icon={busy ? <Spinner size={12} /> : <Plus size={12} />} onClick={submit} disabled={!value.trim() || busy}>
        添加
      </Btn>
    </div>
  )
}

function CreateForm({ busy, onCancel, onSubmit }) {
  const [title, setTitle] = useState('')
  const [question, setQuestion] = useState('')
  const [depth, setDepth] = useState('study')
  return (
    <div className="seed-promote-form">
      <label className="ui-field">
        <span className="ui-field-label">项目标题</span>
        <input className="ui-input" value={title} maxLength={200} placeholder="例如：把贝叶斯定理讲给朋友听" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="ui-field">
        <span className="ui-field-label">想回答的问题</span>
        <textarea className="ui-textarea" rows={2} value={question} maxLength={2000} placeholder="一个具体、可检验的问题" onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <div className="ui-row" style={{ flexWrap: 'wrap' }}>
        {DEPTHS.map((item) => (
          <button key={item.value} type="button" title={item.hint}
            className={`quick-chip${depth === item.value ? ' is-on' : ''}`}
            onClick={() => setDepth(item.value)}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="ui-row">
        <Btn size="sm" variant="primary" disabled={busy || !title.trim()} onClick={() => onSubmit({ title: title.trim(), question: question.trim(), depth })}>
          {busy ? <Spinner size={12} /> : '创建'}
        </Btn>
        <Btn size="sm" variant="ghost" onClick={onCancel}>取消</Btn>
      </div>
    </div>
  )
}