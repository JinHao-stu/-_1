import React, { useState } from 'react'
import { BrainCircuit, ClipboardPaste, Pencil, Plus, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Switch, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'

// 自定义技能：用户把自己的方法写成指令，对话时注入 system prompt。
// 支持粘贴 SKILL.md（YAML frontmatter）或 JSON 技能包。

function normalizeImported(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = String(raw.name || raw.title || '').trim().slice(0, 120)
  const instructions = String(raw.instructions || raw.body || raw.content || raw.prompt || '').trim().slice(0, 8000)
  if (!name || !instructions) return null
  return {
    name,
    description: String(raw.description || raw.desc || '').trim().slice(0, 300),
    instructions,
    enabled: raw.enabled !== false,
  }
}

function parseSkillText(raw) {
  const text = String(raw || '').trim()
  if (!text) return []
  if (text.startsWith('{') || text.startsWith('[')) {
    let data
    try { data = JSON.parse(text) } catch { return [] }
    const list = Array.isArray(data) ? data : Array.isArray(data.skills) ? data.skills : Array.isArray(data.pack?.skills) ? data.pack.skills : [data]
    return list.map(normalizeImported).filter(Boolean)
  }
  const front = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/)
  if (front) {
    const meta = {}
    for (const line of front[1].split(/\r?\n/)) {
      const idx = line.indexOf(':')
      if (idx > 0) meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '')
    }
    const item = normalizeImported({ name: meta.name, description: meta.description, instructions: front[2] })
    if (item) return [item]
  }
  const heading = text.match(/^#\s+(.+)\r?\n([\s\S]*)$/)
  if (heading) {
    const item = normalizeImported({ name: heading[1], instructions: heading[2] })
    if (item) return [item]
  }
  const firstLine = text.split(/\r?\n/)[0]
  const rest = text.split(/\r?\n/).slice(1).join('\n')
  if (firstLine.length <= 80 && rest.trim()) {
    const item = normalizeImported({ name: firstLine, instructions: rest })
    if (item) return [item]
  }
  return []
}

export default function SkillsSection() {
  const { skills = [], addSkill, updateSkill, deleteSkill, cloud } = useApp()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ name: '', description: '', instructions: '', enabled: true })
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importing, setImporting] = useState(false)
  const [toast, showToast] = useToast()

  const openNew = () => {
    setEditing(null)
    setForm({ name: '', description: '', instructions: '', enabled: true })
    setOpen(true)
  }

  const openEdit = (s) => {
    setEditing(s)
    setForm({ name: s.name, description: s.description || '', instructions: s.instructions || '', enabled: s.enabled !== false })
    setOpen(true)
  }

  const save = async () => {
    if (!form.name.trim() || !form.instructions.trim()) {
      showToast('技能名称与指令不能为空', 'warn')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await updateSkill(editing.id, form)
        showToast('技能已更新', 'success')
      } else {
        await addSkill(form)
        showToast('技能已添加 · 之后的对话会按需加载', 'success')
      }
      setOpen(false)
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    } finally {
      setSaving(false)
    }
  }

  const toggle = async (s) => {
    try {
      await updateSkill(s.id, { enabled: !s.enabled })
    } catch (err) {
      showToast(err.message || '更新失败', 'warn')
    }
  }

  const remove = async () => {
    if (!deleteTarget) return
    try {
      await deleteSkill(deleteTarget.id)
      setDeleteTarget(null)
      showToast('技能已删除', 'success')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    }
  }

  const doImport = async () => {
    const list = parseSkillText(importText)
    if (!list.length) {
      showToast('没有识别出技能：请粘贴 SKILL.md 或 { "skills": [...] }', 'warn')
      return
    }
    setImporting(true)
    let added = 0
    try {
      for (const item of list.slice(0, 30)) {
        await addSkill(item)
        added += 1
      }
      showToast(`已导入 ${added} 个技能`, 'success')
      setImportOpen(false)
      setImportText('')
    } catch (err) {
      showToast(`导入中断：${err.message || '保存失败'}（已导入 ${added} 个）`, 'warn')
    } finally {
      setImporting(false)
    }
  }

  return (
    <>
      <section id="s-skills" className="glass settings-section">
        <div className="settings-section-head">
          <div>
            <div className="settings-section-title">自定义技能</div>
            <div className="settings-section-desc">把可复用的方法写成指令，例如「三步检查回归前提」。启用后会在对话上下文中按需注入；{cloud ? '技能随你的 Qoder 账号云端同步。' : '所有内容只保存在本机。'}</div>
          </div>
          <div className="ui-row">
            <Tag tone="mastered">{cloud ? 'Real · 云端' : 'Real · 本地'}</Tag>
            <Btn size="sm" variant="ghost" onClick={() => setImportOpen(true)} icon={<ClipboardPaste size={12} />}>导入技能包</Btn>
            <Btn size="sm" variant="primary" onClick={openNew} icon={<Plus size={12} />}>添加技能</Btn>
          </div>
        </div>

        {skills.length ? (
          <div className="ui-stack" style={{ gap: 8 }}>
            {skills.map((s) => (
              <div key={s.id} className="memory-row" style={{ marginBottom: 0 }}>
                <div className="ui-between" style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="ui-row" style={{ gap: 8 }}>
                      <BrainCircuit size={14} color="var(--accent)" />
                      <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-0)' }}>{s.name}</span>
                      {s.enabled !== false ? <Tag tone="mastered">已启用</Tag> : <Tag tone="outline">已停用</Tag>}
                    </div>
                    {s.description && <div className="ui-muted" style={{ marginTop: 4 }}>{s.description}</div>}
                    <div className="ui-mono" style={{ marginTop: 6, whiteSpace: 'pre-wrap', maxHeight: 48, overflow: 'hidden' }}>{s.instructions}</div>
                  </div>
                  <div className="ui-row" style={{ flex: 'none' }}>
                    <Switch on={s.enabled !== false} onChange={() => toggle(s)} label="启用技能" />
                    <IconBtn label="编辑" onClick={() => openEdit(s)}><Pencil size={13} /></IconBtn>
                    <IconBtn label="删除" onClick={() => setDeleteTarget(s)}><Trash2 size={13} /></IconBtn>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<BrainCircuit size={20} />}
            title="还没有自定义技能"
            desc="技能不是插件市场，而是你自己的方法库：把有效的解题步骤、检查清单、写作规范写下来，COISLE 会在合适的问题里带上它。"
            actions={<Btn variant="ghost" onClick={openNew}>写第一个技能</Btn>}
          />
        )}

        <div className="ui-muted" style={{ marginTop: 12 }}>
          MCP Server 配置请在「MCP Server」分区导入；技能包支持 SKILL.md 与 JSON。
        </div>
      </section>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? '编辑技能' : '添加技能'}
        subtitle="写成可执行的步骤或检查清单；不要写个人信息。"
        width={620}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={save} disabled={saving}>{saving ? <Spinner size={12} /> : null} 保存</Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="form-grid">
            <div className="ui-field">
              <span className="ui-field-label">名称</span>
              <input className="ui-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：回归诊断三步法" autoFocus />
            </div>
            <div className="ui-field">
              <span className="ui-field-label">一句话说明</span>
              <input className="ui-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="什么时候用" />
            </div>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">指令</span>
            <textarea className="ui-textarea" rows={9} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} placeholder="1. 先……&#10;2. 再……&#10;3. 如果……则……" />
            <span className="ui-field-hint">建议 3–8 步，包含触发条件和停止条件。最多 8000 字。</span>
          </div>
          <div className="ui-row">
            <Switch on={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} label="启用" />
            <span className="ui-muted">保存后立即启用</span>
          </div>
        </div>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="导入技能包"
        subtitle="支持 SKILL.md（--- name / description --- 正文）、JSON 技能数组或 { skills: [...] }；也接受「首行名称 + 正文」。"
        width={660}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setImportText('---\nname: 回归诊断三步法\ndescription: 线性回归结果出来后的自检顺序\n---\n1. 先看残差图……\n2. 再查共线性……\n3. 最后报告置信区间与样本量。')}>填入示例</Btn>
            <Btn size="sm" variant="ghost" onClick={() => setImportOpen(false)}>取消</Btn>
            <Btn size="sm" variant="primary" onClick={doImport} disabled={importing} icon={importing ? <Spinner size={12} /> : <ClipboardPaste size={12} />}>
              {importing ? '导入中' : '导入'}
            </Btn>
          </>
        )}
      >
        <div className="ui-field">
          <span className="ui-field-label">技能内容</span>
          <textarea
            className="ui-textarea"
            rows={12}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={'---\nname: 技能名称\ndescription: 何时使用\n---\n具体执行步骤……'}
            autoFocus
          />
          <span className="ui-field-hint">单次最多导入 30 个；重名不会覆盖，建议导入后检查列表。</span>
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除这个技能？"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>取消</Btn>
            <Btn variant="danger" size="sm" onClick={remove}><Trash2 size={12} /> 删除</Btn>
          </>
        )}
      >
        <div className="ui-muted">{deleteTarget?.name}</div>
      </Modal>

      <SwipeToast toast={toast} />
    </>
  )
}