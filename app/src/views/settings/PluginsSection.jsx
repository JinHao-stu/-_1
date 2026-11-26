import React, { useRef, useState } from 'react'
import {
  FileJson, Github, Package, Pencil, PlugZap, Plus, ShieldCheck, Star, Trash2, Upload,
} from 'lucide-react'
import { useApp } from '../../lib/app-context.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Switch, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import '../../styles/plugins.css'

const INSTRUCTIONS_MAX = 20000
const IMPORT_MAX_BYTES = 2 * 1024 * 1024

const EMPTY_FORM = {
  name: '', description: '', author: '', version: '1.0.0',
  type: 'prompt', instructions: '', permissions: '', enabled: true,
}

const TYPE_LABEL = { prompt: '提示包', connector: '连接器清单' }
const SOURCE_LABEL = { local: '本地', import: '导入', github: 'GitHub' }

function permissionsToText(list) {
  return Array.isArray(list) ? list.join(', ') : ''
}

function parsePermissions(text) {
  const out = []
  for (const raw of String(text || '').split(/[,，\n]/)) {
    const value = raw.trim().slice(0, 100)
    if (!value || out.includes(value)) continue
    out.push(value)
    if (out.length >= 20) break
  }
  return out
}

// 本地插件包：提示包与连接器清单只保存在本机，不会被服务端执行。
// 可执行的 MCP 远程连接在「MCP Server」区块管理。
export default function PluginsSection({ showToast: showToastProp } = {}) {
  const {
    plugins = [], addPlugin, updatePlugin, deletePlugin, importPlugins, learnGithub, offline, cloud,
  } = useApp()
  const [toast, localToast] = useToast()
  const showToast = typeof showToastProp === 'function' ? showToastProp : localToast

  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [formSource, setFormSource] = useState('local')
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)

  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importing, setImporting] = useState(false)
  const fileRef = useRef(null)

  const [ghUrl, setGhUrl] = useState('')
  const [ghLoading, setGhLoading] = useState(false)
  const [ghError, setGhError] = useState('')
  const [ghPreview, setGhPreview] = useState(null)
  const [ghSaving, setGhSaving] = useState(false)

  const enabledCount = plugins.filter((p) => p.enabled !== false).length

  const openNew = () => {
    setEditing(null)
    setFormSource('local')
    setForm({ ...EMPTY_FORM })
    setOpen(true)
  }

  const openEdit = (plugin) => {
    setEditing(plugin)
    setFormSource(plugin.source || 'local')
    setForm({
      name: plugin.name || '',
      description: plugin.description || '',
      author: plugin.author || '',
      version: plugin.version || '1.0.0',
      type: plugin.type === 'connector' ? 'connector' : 'prompt',
      instructions: plugin.instructions || '',
      permissions: permissionsToText(plugin.permissions),
      enabled: plugin.enabled !== false,
    })
    setOpen(true)
  }

  const save = async () => {
    const payload = {
      name: form.name.trim(),
      description: form.description.trim(),
      author: form.author.trim() || '本地用户',
      version: form.version.trim() || '1.0.0',
      type: form.type,
      instructions: form.instructions.trim(),
      permissions: parsePermissions(form.permissions),
      enabled: form.enabled,
    }
    if (!payload.name || !payload.instructions) {
      showToast('插件名称与指令不能为空', 'warn')
      return
    }
    if (payload.instructions.length > INSTRUCTIONS_MAX) {
      showToast(`指令不能超过 ${INSTRUCTIONS_MAX} 字`, 'warn')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await updatePlugin(editing.id, payload)
        showToast('插件已更新', 'success')
      } else {
        await addPlugin({ ...payload, source: formSource })
        showToast(formSource === 'github' ? 'GitHub 草稿已保存（默认停用，审查后再启用）' : `插件已添加 · ${cloud ? '已同步到云端' : '仅保存在本机'}`, 'success')
      }
      setOpen(false)
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    } finally {
      setSaving(false)
    }
  }

  const toggle = async (plugin) => {
    try {
      await updatePlugin(plugin.id, { enabled: plugin.enabled === false })
    } catch (err) {
      showToast(err.message || '更新失败', 'warn')
    }
  }

  const remove = async () => {
    if (!deleteTarget) return
    try {
      await deletePlugin(deleteTarget.id)
      setDeleteTarget(null)
      showToast('插件已删除', 'success')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    }
  }

  const readImportFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > IMPORT_MAX_BYTES) {
      showToast('JSON 文件不能超过 2MB', 'warn')
      return
    }
    try {
      setImportText(await file.text())
    } catch (err) {
      showToast(err.message || '无法读取文件', 'warn')
    }
  }

  const doImport = async () => {
    const text = importText.trim()
    if (!text) {
      showToast('请粘贴插件 JSON', 'warn')
      return
    }
    if (text.length > IMPORT_MAX_BYTES) {
      showToast('导入内容不能超过 2MB', 'warn')
      return
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      showToast('JSON 格式无效，请检查括号与引号', 'warn')
      return
    }
    setImporting(true)
    try {
      const result = await importPlugins(parsed)
      const imported = Number(result?.imported) || 0
      const skipped = Number(result?.skipped) || 0
      showToast(`已导入 ${imported} 个插件${skipped ? `，跳过 ${skipped} 个无效条目` : ''}`, 'success')
      if (imported) {
        setImportOpen(false)
        setImportText('')
      }
    } catch (err) {
      showToast(err.message || '导入失败', 'warn')
    } finally {
      setImporting(false)
    }
  }

  const fetchGithub = async () => {
    const url = ghUrl.trim()
    if (!url) {
      showToast('请粘贴 GitHub 仓库地址', 'warn')
      return
    }
    setGhLoading(true)
    setGhError('')
    try {
      const data = await learnGithub(url)
      setGhPreview(data)
      if (!String(data?.readme || '').trim()) {
        showToast('已读取仓库信息，但该仓库没有可用的 README', 'warn')
      }
    } catch (err) {
      setGhPreview(null)
      setGhError(err.message || '读取 GitHub 失败')
      showToast(err.message || '读取 GitHub 失败', 'warn')
    } finally {
      setGhLoading(false)
    }
  }

  const saveGithubDraft = async () => {
    if (!ghPreview) return
    const readme = String(ghPreview.readme || '').trim()
    if (!readme) {
      showToast('没有 README 文本，无法生成提示插件草稿', 'warn')
      return
    }
    setGhSaving(true)
    try {
      await addPlugin({
        name: (ghPreview.title || ghPreview.repo || 'GitHub 学习草稿').slice(0, 100),
        description: (ghPreview.description || `从 ${ghPreview.repo} 的 README 学习`).slice(0, 500),
        author: (ghPreview.repo || 'GitHub').slice(0, 120),
        version: '1.0.0',
        type: 'prompt',
        instructions: readme.slice(0, INSTRUCTIONS_MAX),
        permissions: [],
        enabled: false,
        source: 'github',
      })
      showToast('已保存为提示插件草稿 · 默认停用，请审查后再启用', 'success')
    } catch (err) {
      showToast(err.message || '保存草稿失败', 'warn')
    } finally {
      setGhSaving(false)
    }
  }

  const openGithubEditor = () => {
    if (!ghPreview) return
    setEditing(null)
    setFormSource('github')
    setForm({
      name: (ghPreview.title || ghPreview.repo || 'GitHub 学习草稿').slice(0, 100),
      description: (ghPreview.description || `从 ${ghPreview.repo} 的 README 学习`).slice(0, 500),
      author: (ghPreview.repo || 'GitHub').slice(0, 120),
      version: '1.0.0',
      type: 'prompt',
      instructions: String(ghPreview.readme || '').slice(0, INSTRUCTIONS_MAX),
      permissions: '',
      enabled: false,
    })
    setOpen(true)
  }

  return (
    <>
      <section id="s-plugins" className="glass settings-section plugins-section">
        <div className="settings-section-head">
          <div>
            <div className="settings-section-title">{cloud ? '插件与提示包' : '本地插件包'}</div>
            <div className="settings-section-desc">
              提示包把可复用的上下文与指令保存在{cloud ? '你的 Qoder 云端账号' : '本机'}；连接器只登记清单与权限声明。插件不是可执行程序，服务端从不运行其中的任何代码。
            </div>
          </div>
          <div className="ui-row plugins-head-actions">
            <Tag tone="mastered">{cloud ? 'Real · 云端' : 'Real · 本地'}</Tag>
            <Btn size="sm" variant="ghost" onClick={() => setImportOpen(true)} icon={<FileJson size={12} />}>导入 JSON</Btn>
            <Btn size="sm" variant="primary" onClick={openNew} icon={<Plus size={12} />}>添加插件</Btn>
          </div>
        </div>

        <div className="plugins-summary">
          <span>{plugins.length} 个插件</span>
          <span>·</span>
          <span>{enabledCount} 个已启用</span>
          <span>·</span>
          <span>{cloud ? '随 Qoder 账号云端同步' : '仅保存在本机'} {offline ? '（当前为离线降级模式）' : ''}</span>
        </div>

        {plugins.length ? (
          <div className="plugins-list">
            {plugins.map((plugin) => {
              const isConnector = plugin.type === 'connector'
              return (
                <div key={plugin.id} className={`plugin-item${plugin.enabled === false ? ' is-off' : ''}`}>
                  <div className="plugin-item-main">
                    <div className="plugin-item-head">
                      <span className="plugin-item-icon">{isConnector ? <PlugZap size={14} /> : <Package size={14} />}</span>
                      <span className="plugin-item-name">{plugin.name}</span>
                      <Tag tone={isConnector ? 'info' : 'accent'}>{TYPE_LABEL[isConnector ? 'connector' : 'prompt']}</Tag>
                      {plugin.enabled !== false ? <Tag tone="mastered">已启用</Tag> : <Tag tone="outline">已停用</Tag>}
                      <span className="plugin-item-version">v{plugin.version || '1.0.0'}</span>
                    </div>
                    <div className="plugin-item-meta">
                      {SOURCE_LABEL[plugin.source] || '本地'} · {plugin.author || '本地用户'} · {isConnector ? '仅登记清单，不执行' : '提示注入候选'}
                    </div>
                    {plugin.description && <div className="plugin-item-desc">{plugin.description}</div>}
                    {Array.isArray(plugin.permissions) && plugin.permissions.length > 0 && (
                      <div className="plugin-perms">
                        <span className="plugin-perms-label">权限声明</span>
                        {plugin.permissions.map((permission) => (
                          <span key={permission} className="plugin-perm">{permission}</span>
                        ))}
                      </div>
                    )}
                    <div className="plugin-instructions">{plugin.instructions}</div>
                    {isConnector && (
                      <div className="plugin-connector-note">
                        <ShieldCheck size={12} /> 连接器类型只保存 manifest 与权限声明：不会自动连接外部服务，也不会执行其中内容。
                      </div>
                    )}
                  </div>
                  <div className="plugin-item-actions">
                    <Switch on={plugin.enabled !== false} onChange={() => toggle(plugin)} label="启用插件" />
                    <IconBtn label="编辑" onClick={() => openEdit(plugin)}><Pencil size={13} /></IconBtn>
                    <IconBtn label="删除" onClick={() => setDeleteTarget(plugin)}><Trash2 size={13} /></IconBtn>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <EmptyState
            icon={<Package size={20} />}
            title={cloud ? '还没有插件包' : '还没有本地插件包'}
            desc={`插件包是你自己的提示上下文：写作规范、检查清单、领域术语表。它只保存在${cloud ? '你的 Qoder 云端账号' : '本机'}，不会被当成代码执行。`}
            actions={<Btn variant="ghost" onClick={openNew}>添加第一个插件</Btn>}
          />
        )}

        <div className="plugin-planned">
          <span className="plugin-item-icon"><PlugZap size={14} /></span>
          <div className="plugin-planned-main">
            <div className="plugin-planned-title">MCP / 远程工具连接器</div>
            <div className="ui-muted">远程 HTTP/SSE MCP 已可由服务端实际连接、列出并调用工具；OAuth 与 stdio 执行仍未开放，stdio 条目仅保存配置。</div>
          </div>
          <Tag tone="info">已接入</Tag>
        </div>

        <div className="plugin-gh-card">
          <div className="plugin-gh-head">
            <div>
              <div className="plugin-gh-title"><Github size={15} /> 从 GitHub 学习</div>
              <div className="ui-muted" style={{ marginTop: 4 }}>
                粘贴公开仓库地址，读取 README 作为提示插件草稿。只读取公开文本，不执行仓库代码、不处理 token；GitHub 匿名 API 限流为每小时 60 次。
              </div>
            </div>
            <Tag tone="info">只读公开 README</Tag>
          </div>

          <div className="plugin-gh-input-row">
            <input
              className="ui-input"
              value={ghUrl}
              onChange={(e) => setGhUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') fetchGithub() }}
              placeholder="https://github.com/owner/repo 或 raw.githubusercontent.com/..."
              aria-label="GitHub 仓库地址"
            />
            <Btn variant="primary" size="sm" onClick={fetchGithub} disabled={ghLoading}>
              {ghLoading ? <Spinner size={12} /> : <Github size={12} />} 获取预览
            </Btn>
          </div>
          {offline && <div className="plugin-gh-error">离线模式下无法请求 GitHub；{cloud ? '请检查云端连接后重试。' : '请先启动本地服务。'}</div>}
          {ghError && <div className="plugin-gh-error">{ghError}</div>}

          {ghPreview && (
            <div className="plugin-gh-preview">
              <div className="plugin-gh-repo">
                <span className="plugin-gh-repo-name">{ghPreview.repo}</span>
                <span className="plugin-gh-stars"><Star size={12} /> {ghPreview.stars ?? 0}</span>
                <a className="plugin-gh-link" href={ghPreview.sourceUrl} target="_blank" rel="noreferrer">原仓库</a>
              </div>
              {ghPreview.description && <div className="plugin-gh-desc">{ghPreview.description}</div>}
              {Array.isArray(ghPreview.topics) && ghPreview.topics.length > 0 && (
                <div className="plugin-gh-topics">
                  {ghPreview.topics.map((topic) => <Tag key={topic} tone="outline">{topic}</Tag>)}
                </div>
              )}
              <div className="plugin-gh-readme-label">
                README 摘要
                {String(ghPreview.readme || '').length > 6000 ? `（仅显示前 6000 字，共 ${String(ghPreview.readme || '').length} 字）` : ''}
              </div>
              {String(ghPreview.readme || '').trim() ? (
                <pre className="plugin-readme">{String(ghPreview.readme).slice(0, 6000)}</pre>
              ) : (
                <div className="plugin-gh-error">该仓库没有可读取的 README。</div>
              )}
              <div className="plugin-gh-actions">
                <Btn variant="primary" size="sm" onClick={saveGithubDraft} disabled={ghSaving || !String(ghPreview.readme || '').trim()}>
                  {ghSaving ? <Spinner size={12} /> : <Upload size={12} />} 保存为提示包草稿
                </Btn>
                <Btn variant="ghost" size="sm" onClick={openGithubEditor} disabled={!String(ghPreview.readme || '').trim()}>
                  <Pencil size={12} /> 审阅并编辑
                </Btn>
                <span className="ui-muted">草稿默认停用，保存后可在上方审查。</span>
              </div>
            </div>
          )}
        </div>
      </section>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? '编辑插件' : (formSource === 'github' ? '审阅 GitHub 草稿' : '添加插件')}
        subtitle={cloud ? '插件随 Qoder 账号保存在云端；提示包会作为上下文候选，连接器仅登记清单。' : '插件只保存在本机；提示包会作为上下文候选，连接器仅登记清单。'}
        width={680}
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
              <input className="ui-input" maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：论文精读模板" autoFocus />
            </div>
            <div className="ui-field">
              <span className="ui-field-label">一句话说明</span>
              <input className="ui-input" maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="什么时候使用" />
            </div>
            <div className="ui-field">
              <span className="ui-field-label">类型</span>
              <select className="ui-select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                <option value="prompt">prompt · {cloud ? '提示包' : '本地提示包'}</option>
                <option value="connector">connector · 连接器清单（不执行）</option>
              </select>
            </div>
            <div className="ui-field">
              <span className="ui-field-label">作者 / 版本</span>
              <div className="plugin-form-inline">
                <input className="ui-input" maxLength={120} value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} placeholder="本地用户" />
                <input className="ui-input plugin-version-input" maxLength={40} value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} placeholder="1.0.0" />
              </div>
            </div>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">{form.type === 'connector' ? '连接器 manifest / 说明（仅登记）' : '指令 / 上下文'}</span>
            <textarea
              className="ui-textarea"
              rows={10}
              maxLength={INSTRUCTIONS_MAX}
              value={form.instructions}
              onChange={(e) => setForm({ ...form, instructions: e.target.value })}
              placeholder={form.type === 'connector' ? '例如：{"name":"my-connector","transport":"stdio","note":"仅登记，不会被启动"}' : '把可复用的提示、检查清单或术语表写在这里。'}
            />
            <span className="ui-field-hint">
              {form.instructions.length} / {INSTRUCTIONS_MAX} 字。{form.type === 'connector' ? '连接器不会被执行，也不会自动联网。' : `保存后仅作为${cloud ? '云端' : '本地'}提示上下文，不会执行其中任何代码。`}
            </span>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">权限声明（逗号分隔，最多 20 项）</span>
            <input className="ui-input" value={form.permissions} onChange={(e) => setForm({ ...form, permissions: e.target.value })} placeholder="例如：read-only, note:read" />
            <span className="ui-field-hint">权限只是声明文本，用于提醒；服务端不会据此授予任何实际能力。</span>
          </div>
          <div className="ui-row">
            <Switch on={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} label="启用" />
            <span className="ui-muted">保存后立即启用；GitHub 草稿建议审查后再启用。</span>
          </div>
        </div>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="导入插件 JSON"
        subtitle="支持 { version, plugins: [...] }、插件数组或单个 { plugin } 对象；导入条目会重新分配 ID。"
        width={640}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setImportOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={doImport} disabled={importing}>
              {importing ? <Spinner size={12} /> : <Upload size={12} />} 导入
            </Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-row">
            <Btn variant="ghost" size="sm" onClick={() => fileRef.current?.click()} icon={<FileJson size={12} />}>选择 JSON 文件</Btn>
            <input ref={fileRef} type="file" accept="application/json,.json" onChange={readImportFile} hidden />
            <span className="ui-muted">最大 2MB</span>
          </div>
          <textarea
            className="ui-textarea plugin-import-textarea"
            rows={12}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={'{\n  "version": 1,\n  "plugins": [\n    {\n      "name": "示例提示包",\n      "description": "说明",\n      "type": "prompt",\n      "instructions": "可复用的提示内容",\n      "permissions": []\n    }\n  ]\n}'}
          />
          <div className="ui-field-hint">导入的插件 source 标记为 import；超过 20000 字或缺少名称/指令的条目会被跳过。</div>
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除这个插件？"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>取消</Btn>
            <Btn variant="danger" size="sm" onClick={remove}><Trash2 size={12} /> 删除</Btn>
          </>
        )}
      >
        <div className="ui-muted">{deleteTarget?.name}</div>
      </Modal>

      {!showToastProp && <SwipeToast toast={toast} />}
    </>
  )
}