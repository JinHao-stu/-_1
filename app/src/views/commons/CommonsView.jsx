import React, { useMemo, useRef, useState } from 'react'
import {
  BookOpen, Copy, Download, EyeOff, FolderClosed, Pencil, Plus,
  ThumbsDown, ThumbsUp, Trash2, Upload, Wand2,
} from 'lucide-react'
// bits（沿用既有视觉语言）
import AnimatedList from '../../components/bits/comp/AnimatedList.jsx'
import BorderGlow from '../../components/bits/comp/BorderGlow.jsx'
import Counter from '../../components/bits/comp/Counter.jsx'
import StatusMark from '../../components/bits/micro/StatusMark.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import { desensitizeExperienceApi } from '../../lib/api.js'
import { useApp } from '../../lib/app-context.jsx'
import { runJsonTask } from '../../lib/ai.js'
import { useToast } from '../shared.js'

// ============================================================
// 经验 Commons · 本地优先的真实生命周期
// 捕获 → 结构化卡 → 脱敏预览 → 用户授权导出 → 导入复用 → 反馈晋级
// 所有统计均来自本机 data/experiences.json，不伪造跨用户数字。
// ============================================================

const FIELDS = [
  ['trigger', '触发信号', 2],
  ['misconception', '误解', 2],
  ['solution', '解法', 4],
  ['counterExample', '反例', 2],
  ['boundary', '适用边界', 2],
]

const EMPTY_FORM = {
  title: '', domain: '', trigger: '', misconception: '', solution: '',
  counterExample: '', boundary: '', license: 'CC BY-SA 4.0',
}

const STATUS_LABEL = {
  draft: '草稿', candidate: '候选', published: '已发布', retired: '已退休', seed: '种子',
}
const STATUS_TONE = {
  draft: 'neutral', candidate: 'info', published: 'mastered', retired: 'warn', seed: 'accent',
}

const FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'mine', label: '我的卡' },
  { value: 'seed', label: '官方种子' },
  { value: 'imported', label: '导入' },
  { value: 'published', label: '已发布' },
  { value: 'retired', label: '已退休' },
]

function isMine(card) {
  return card.status !== 'seed' && card.source !== 'imported' && card.source !== '官方种子' && !card.importedFrom
}

function sourceOf(card) {
  if (card.status === 'seed' || card.source === '官方种子') {
    return { label: '官方种子', tone: 'accent', detail: card.author || 'COISLE 种子库' }
  }
  if (card.source === 'imported' || card.importedFrom) {
    return { label: '导入', tone: 'info', detail: card.importedFrom || '导入包' }
  }
  return { label: '我的', tone: 'mastered', detail: card.author || '本地用户' }
}

function statusLabel(status) {
  return STATUS_LABEL[status] || status || '未知'
}

// 单张经验卡：六要素 + 来源/状态 + 真实反馈
function ExperienceCardBody({ card, onFeedback, onCopy, onEdit, onDelete, feedbackBusy, copyBusy }) {
  const source = sourceOf(card)
  const mine = isMine(card)
  const ratio = card.validations > 0 ? Math.round((card.positiveFeedback / card.validations) * 100) : null

  return (
    <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, opacity: card.status === 'retired' ? 0.78 : 1 }}>
      {/* 卡头：领域 + 来源 + 状态 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 'var(--r-pill)', background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          {card.domain || '未分类'}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Tag tone={source.tone}>{source.label}</Tag>
          <Tag tone={STATUS_TONE[card.status] || 'neutral'}>{statusLabel(card.status)}</Tag>
          <span className="ui-mono">v{card.version || 1}</span>
        </div>
      </div>

      <div className="serif-display" style={{ fontSize: 19, color: 'var(--ink-0)' }}>{card.title}</div>

      {/* D1 内核：触发信号 / 误解 / 解法 / 反例 / 适用边界 */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 7 }}>
        {FIELDS.map(([key, label]) => (
          <div key={key} style={{ display: 'flex', gap: 10, fontSize: 12.5 }}>
            <span style={{ flex: 'none', width: 60, fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-3)', paddingTop: 2 }}>{label}</span>
            <span style={{ color: card[key] ? 'var(--ink-1)' : 'var(--ink-3)', lineHeight: 1.6 }}>{card[key] || '未填写'}</span>
          </div>
        ))}
      </div>

      {/* 来源与许可：官方种子 / 导入 / 我的，一眼可辨 */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 10.5, color: 'var(--ink-3)', fontFamily: 'var(--font-mono)' }}>
        <span>作者 · {source.detail}</span>
        <span>许可 · {card.license || '未标注'}</span>
        {card.importedFrom && <span>导入自 · {card.importedFrom}</span>}
      </div>

      {/* 卡脚：真实验证数 + 反馈 + 复用 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
          <span style={{ fontSize: 20, color: 'var(--sem-mastered)', fontVariantNumeric: 'tabular-nums' }}>
            <Counter value={Number(card.validations) || 0} duration={0.9} />
          </span>
          <span style={{ fontSize: 11, color: 'var(--ink-2)' }}>次验证</span>
          {ratio != null && <span style={{ fontSize: 10.5, color: 'var(--ink-3)', fontFamily: 'var(--font-mono)' }}>正反馈 {ratio}%</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Btn
            variant="ghost"
            size="sm"
            icon={feedbackBusy === 'up' ? <Spinner size={12} /> : <ThumbsUp size={12} />}
            disabled={Boolean(feedbackBusy)}
            onClick={() => onFeedback(card, true)}
          >
            有帮助
          </Btn>
          <Btn
            variant="ghost"
            size="sm"
            icon={feedbackBusy === 'down' ? <Spinner size={12} /> : <ThumbsDown size={12} />}
            disabled={Boolean(feedbackBusy)}
            onClick={() => onFeedback(card, false)}
          >
            没帮助
          </Btn>
          <Btn
            variant="subtle"
            size="sm"
            icon={copyBusy ? <Spinner size={12} /> : <Copy size={12} />}
            disabled={copyBusy}
            onClick={() => onCopy(card)}
          >
            复制为笔记
          </Btn>
          {mine && (
            <>
              <IconBtn label="编辑这张经验卡" onClick={() => onEdit(card)}><Pencil size={13} /></IconBtn>
              <IconBtn label="删除这张经验卡" onClick={() => onDelete(card)}><Trash2 size={13} /></IconBtn>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default function CommonsView() {
  const {
    experiences, notes, offline, canChat, cloud,
    createNote, loadNoteContent,
    addExperience, updateExperience, deleteExperience, feedbackExperience,
    importExperiencePack, exportExperiencePack,
  } = useApp()

  const [filter, setFilter] = useState('all')
  const [domainFilter, setDomainFilter] = useState(null)
  const [openFolder, setOpenFolder] = useState(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [genOpen, setGenOpen] = useState(false)
  const [genNote, setGenNote] = useState('')
  const [genBusy, setGenBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [feedbackBusy, setFeedbackBusy] = useState(null)
  const [copyBusy, setCopyBusy] = useState(null)
  const [preview, setPreview] = useState(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const fileRef = useRef(null)
  const [toast, showToast] = useToast()

  const stats = useMemo(() => {
    const seeds = experiences.filter((c) => c.status === 'seed').length
    const imported = experiences.filter((c) => c.source === 'imported' || c.importedFrom).length
    const mine = experiences.filter(isMine).length
    const validations = experiences.reduce((sum, c) => sum + (Number(c.validations) || 0), 0)
    return { mine, seeds, imported, validations }
  }, [experiences])

  const counts = useMemo(() => ({
    all: experiences.length,
    mine: stats.mine,
    seed: stats.seeds,
    imported: stats.imported,
    published: experiences.filter((c) => c.status === 'published').length,
    retired: experiences.filter((c) => c.status === 'retired').length,
  }), [experiences, stats])

  const filtered = useMemo(() => {
    let list = experiences
    if (filter === 'mine') list = list.filter(isMine)
    else if (filter === 'seed') list = list.filter((c) => c.status === 'seed')
    else if (filter === 'imported') list = list.filter((c) => c.source === 'imported' || c.importedFrom)
    else if (filter === 'published') list = list.filter((c) => c.status === 'published')
    else if (filter === 'retired') list = list.filter((c) => c.status === 'retired')
    if (domainFilter) list = list.filter((c) => (c.domain || '未分类') === domainFilter)
    return list
  }, [experiences, filter, domainFilter])

  const folders = useMemo(() => {
    const map = new Map()
    for (const card of experiences) {
      const key = card.domain || '未分类'
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(card)
    }
    return [...map.entries()]
      .map(([label, cards]) => ({ label, cards }))
      .sort((a, b) => b.cards.length - a.cards.length)
  }, [experiences])

  // —— 反馈：真实写回服务端（离线时写浏览器快照） ——
  const onFeedback = async (card, helpful) => {
    setFeedbackBusy(`${card.id}:${helpful ? 'up' : 'down'}`)
    const before = card.status
    try {
      const updated = await feedbackExperience(card.id, helpful)
      const next = updated?.status || card.status
      const statusNote = next !== before ? ` · 状态更新为「${statusLabel(next)}」` : ''
      showToast(
        `反馈已记录 · 累计 ${updated?.validations ?? ((Number(card.validations) || 0) + 1)} 次验证${statusNote}`,
        helpful ? 'success' : 'info',
      )
    } catch (err) {
      showToast(err.message || '反馈失败', 'warn')
    } finally {
      setFeedbackBusy(null)
    }
  }

  // —— 复用：把经验卡复制为本地笔记（真实数据，不伪造来源） ——
  const onCopy = async (card) => {
    setCopyBusy(card.id)
    try {
      const source = sourceOf(card)
      const lines = [
        '---',
        `title: ${card.title}`,
        `tags: [经验卡, ${card.domain || '未分类'}]`,
        '---',
        '',
        `# ${card.title}`,
        '',
        '> [!note] 来源',
        `> ${source.label} · 作者：${card.author || '未知'} · 许可：${card.license || '未标注'}`,
        `> 状态：${statusLabel(card.status)} · 本机验证：${card.validations || 0} 次 · 正反馈：${card.positiveFeedback || 0}`,
      ]
      if (card.importedFrom) lines.push(`> 导入自：${card.importedFrom}`)
      lines.push('', '## 触发信号', card.trigger || '未填写', '', '## 常见误解', card.misconception || '未填写', '', '## 有效解法', card.solution || '未填写', '', '## 反例', card.counterExample || '未填写', '', '## 适用边界', card.boundary || '未填写', '')
      await createNote({ title: card.title, folder: '经验卡', content: lines.join('\n') })
      showToast(`「${card.title}」已复制为笔记 · 经验卡/`, 'success')
    } catch (err) {
      showToast(err.message || '复制失败', 'warn')
    } finally {
      setCopyBusy(null)
    }
  }

  // —— 导出/导入：用户显式授权，才离开本机 ——
  const onExport = async () => {
    try {
      const pack = await exportExperiencePack()
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `coisle-experience-pack-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      showToast(`已导出 ${pack.cards?.length || 0} 张可共享卡（草稿与已退休已排除）`, 'success')
    } catch (err) {
      showToast(err.message || '导出失败', 'warn')
    }
  }

  const onImportFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      let pack
      try { pack = JSON.parse(text) } catch { throw new Error('文件不是有效的 JSON') }
      const result = await importExperiencePack(pack)
      showToast(
        `导入完成：新增 ${result.added || 0} 张，跳过 ${result.skipped || 0} 张（按标题+解法去重；导入卡回到候选池）`,
        result.added ? 'success' : 'info',
      )
    } catch (err) {
      showToast(err.message || '导入失败', 'warn')
    }
  }

  // —— 新建 / 编辑表单 ——
  const openCreate = () => {
    setEditingId(null)
    setForm({ ...EMPTY_FORM })
    setPreview(null)
    setFormOpen(true)
  }

  const openEdit = (card) => {
    setEditingId(card.id)
    setForm({
      title: card.title || '',
      domain: card.domain || '',
      trigger: card.trigger || '',
      misconception: card.misconception || '',
      solution: card.solution || '',
      counterExample: card.counterExample || '',
      boundary: card.boundary || '',
      license: card.license || 'CC BY-SA 4.0',
      status: card.status || 'candidate',
    })
    setPreview(null)
    setFormOpen(true)
  }

  const saveForm = async () => {
    if (!String(form.title || '').trim() || !String(form.solution || '').trim()) {
      showToast('标题与解法不能为空', 'warn')
      return
    }
    setSaving(true)
    try {
      if (editingId) {
        await updateExperience(editingId, form)
        showToast('经验卡已更新', 'success')
      } else {
        const card = await addExperience(form)
        showToast(
          `已创建候选卡「${card?.title || form.title}」· 3 次验证后按正反馈比例晋级`,
          'success',
        )
      }
      setFormOpen(false)
      setEditingId(null)
      setPreview(null)
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    } finally {
      setSaving(false)
    }
  }

  const runDesensitize = async () => {
    const text = [form.title, form.domain, form.trigger, form.misconception, form.solution, form.counterExample, form.boundary]
      .filter(Boolean)
      .join('\n\n')
    if (!text.trim()) {
      showToast('表单为空，没有可预览的内容', 'info')
      return
    }
    setPreviewBusy(true)
    try {
      const result = await desensitizeExperienceApi(text)
      setPreview(result)
    } catch (err) {
      showToast(err.message || '脱敏预览失败（需要本地服务在线）', 'warn')
    } finally {
      setPreviewBusy(false)
    }
  }

  // —— 从笔记生成：模型只提炼材料事实，生成后仍需人工核对 ——
  const generateFromNote = async () => {
    const note = notes.find((n) => n.path === genNote)
    if (!note) {
      showToast('请选择一篇笔记', 'info')
      return
    }
    setGenBusy(true)
    try {
      let content = note.content || note.body || ''
      if (!content) {
        const loaded = await loadNoteContent(note.path)
        content = loaded?.content || ''
      }
      if (!String(content).trim()) throw new Error('这篇笔记没有可读取的正文')
      const json = await runJsonTask('experience', { title: note.title || note.name, content })
      const next = {
        ...EMPTY_FORM,
        title: String(json?.title || note.title || '').trim(),
        domain: String(json?.domain || '').trim(),
        trigger: String(json?.trigger || '').trim(),
        misconception: String(json?.misconception || '').trim(),
        solution: String(json?.solution || '').trim(),
        counterExample: String(json?.counterExample || '').trim(),
        boundary: String(json?.boundary || '').trim(),
        license: String(json?.license || 'CC BY-SA 4.0').trim(),
      }
      setEditingId(null)
      setForm(next)
      setPreview(null)
      setGenOpen(false)
      setFormOpen(true)
      showToast('已生成经验卡草稿，请核对事实后再保存为候选卡', 'success')
    } catch (err) {
      showToast(err.message || '生成失败', 'warn')
    } finally {
      setGenBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await deleteExperience(deleteTarget.id)
      showToast('经验卡已删除', 'success')
      setDeleteTarget(null)
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    } finally {
      setDeleting(false)
    }
  }

  const streamItems = filtered.map((card) => ({
    id: card.id,
    content: (
      <div className="coisle-lift" style={{ position: 'relative' }}>
        <BorderGlow color={card.status === 'retired' ? 'var(--sem-warn)' : 'var(--accent)'}>
          <ExperienceCardBody
            card={card}
            onFeedback={onFeedback}
            onCopy={onCopy}
            onEdit={openEdit}
            onDelete={setDeleteTarget}
            feedbackBusy={feedbackBusy && feedbackBusy.split(':')[0] === card.id ? feedbackBusy.split(':')[1] : null}
            copyBusy={copyBusy === card.id}
          />
        </BorderGlow>
      </div>
    ),
  }))

  return (
    <div style={{ height: '100%', display: 'flex', gap: 20, overflow: 'hidden' }}>
      {/* —— 左侧：真实领域归档（来自本机经验卡） —— */}
      <aside style={{ flex: 'none', width: 280, overflowY: 'auto', paddingRight: 2 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
            ARCHIVE · 本地归档
          </span>
          <StatusMark status="Minimal" />
        </div>
        {folders.length === 0 && (
          <div className="ui-muted" style={{ padding: '10px 2px' }}>还没有经验卡。新建一张，或从笔记生成第一张候选卡。</div>
        )}
        {folders.map((folder) => {
          const open = openFolder === folder.label
          const selected = domainFilter === folder.label
          return (
            <div key={folder.label} style={{ marginBottom: 14 }}>
              <button
                onClick={() => {
                  setOpenFolder(open ? null : folder.label)
                  setDomainFilter(selected ? null : folder.label)
                }}
                className="glass coisle-lift"
                style={{
                  width: '100%', borderRadius: 'var(--r-squircle)', padding: '12px 14px',
                  display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer',
                  border: `1px solid ${selected ? 'var(--accent)' : 'var(--line)'}`,
                  background: selected ? 'var(--accent-soft)' : undefined,
                  textAlign: 'left', color: 'var(--ink-0)',
                }}
              >
                <FolderClosed size={16} color="var(--accent)" />
                <span style={{ fontSize: 13, fontWeight: 600 }}>{folder.label}</span>
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--ink-3)' }}>{folder.cards.length} 张</span>
              </button>
              {open && (
                <div style={{ padding: '10px 0 0 14px' }}>
                  {folder.cards.map((card) => (
                    <button
                      key={card.id}
                      onClick={() => {
                        setFilter('all')
                        setDomainFilter(folder.label)
                      }}
                      style={{
                        width: '100%', textAlign: 'left', cursor: 'pointer', marginBottom: 6,
                        padding: '8px 12px', borderRadius: 'var(--r-squircle)', fontSize: 12,
                        border: '1px solid var(--line)', background: 'var(--bg-1)', color: 'var(--ink-1)',
                      }}
                    >
                      · {card.title}
                      {card.status === 'seed' && <span style={{ color: 'var(--ink-3)' }}> · 种子</span>}
                      {card.source === 'imported' && <span style={{ color: 'var(--ink-3)' }}> · 导入</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        <div className="ui-muted" style={{ marginTop: 18, paddingTop: 12, borderTop: '1px solid var(--line)', fontSize: 11 }}>
          数据源：data/experiences.json · 共 {experiences.length} 张卡。这里只展示本机账本，不虚构跨用户数字；想与别人互换经验，请到「知识社区」发布或采用。
        </div>
      </aside>

      {/* —— 右侧：页头 / 真实统计 / 筛选 / 卡流 —— */}
      <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', paddingRight: 4 }}>
        <div style={{ maxWidth: 1000, marginLeft: 0, display: 'flex', flexDirection: 'column', gap: 18, paddingBottom: 24 }}>
          <header>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
              <div>
                <h1 className="serif-display" style={{ fontSize: 34, color: 'var(--ink-0)' }}>经验 Commons</h1>
                <p style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 6 }}>
                  捕获真实卡点 → 结构化经验卡 → 脱敏预览 → 你授权导出 → 导入复用 → 反馈晋级
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Btn variant="primary" size="sm" icon={<Plus size={13} />} onClick={openCreate}>新建经验卡</Btn>
                <Btn variant="ghost" size="sm" icon={<Wand2 size={13} />} onClick={() => { setGenNote(''); setGenOpen(true) }} disabled={!notes.length}>从笔记生成</Btn>
                <Btn variant="subtle" size="sm" icon={<Upload size={13} />} onClick={() => fileRef.current?.click()}>导入包</Btn>
                <Btn variant="subtle" size="sm" icon={<Download size={13} />} onClick={onExport}>导出包</Btn>
                <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={onImportFile} />
              </div>
            </div>
            <div className="setup-banner" style={{ marginTop: 12 }}>
              <span style={{ flex: 1, minWidth: 260 }}>
                <strong>{cloud ? '云端同步。' : '本地优先。'}</strong>所有数字都来自{cloud ? '你的' : '本机'}经验卡：反馈会真实累加验证次数，候选卡在 ≥3 次验证后按正反馈比例晋级（≥60% 发布，&lt;40% 退休）。
                官方种子、导入卡与「我的」卡在卡头明确区分；导出/导入由你手动授权。
              </span>
              <StatusMark status="Minimal" />
            </div>
            {offline && (
              <div className="setup-banner" style={{ marginTop: 8, borderColor: 'var(--sem-warn)' }}>
                <span style={{ flex: 1 }}>{cloud ? '云端暂不可用：经验卡暂时保存在浏览器快照里；恢复连接后会同步。' : '离线降级：经验卡保存在浏览器快照里；导入/导出与反馈使用本地逻辑，脱敏预览和模型生成需要本地服务。'}</span>
              </div>
            )}
          </header>

          {/* 真实统计（无跨用户伪数据） */}
          <div className="glass" style={{ borderRadius: 'var(--r-organic-b)', padding: '16px 26px', display: 'flex', alignItems: 'baseline', gap: 36, flexWrap: 'wrap' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)', marginRight: 'auto' }}>
              LOCAL LEDGER · 本地经验账本
            </span>
            {[
              { label: '我的卡', value: stats.mine, suffix: ' 张' },
              { label: '官方种子', value: stats.seeds, suffix: ' 张' },
              { label: '导入', value: stats.imported, suffix: ' 张' },
              { label: '总验证', value: stats.validations, suffix: ' 次' },
            ].map((item) => (
              <div key={item.label} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span className="serif-display" style={{ fontSize: 26, color: 'var(--ink-0)', fontVariantNumeric: 'tabular-nums' }}>
                  <Counter value={item.value} duration={1} suffix={item.suffix} />
                </span>
                <span style={{ fontSize: 11, color: 'var(--ink-2)' }}>{item.label}</span>
              </div>
            ))}
          </div>

          {/* 生命周期：说明真实的晋级规则 */}
          <div className="glass" style={{ borderRadius: 'var(--r-organic-b)', padding: '12px 18px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)', marginRight: 6 }}>
              LIFECYCLE · 生命周期
            </span>
            {['捕获', '结构化卡', '脱敏预览', '你授权导出', '导入复用', '反馈晋级'].map((step, index) => (
              <React.Fragment key={step}>
                {index > 0 && <span style={{ color: 'var(--ink-3)', fontSize: 11 }}>→</span>}
                <span className="quick-chip" style={{ fontSize: 11.5, padding: '4px 10px', cursor: 'default' }}>{step}</span>
              </React.Fragment>
            ))}
          </div>

          {/* 筛选 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {FILTERS.map((item) => {
              const active = filter === item.value
              return (
                <button
                  key={item.value}
                  className="quick-chip"
                  onClick={() => setFilter(item.value)}
                  style={active ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}
                >
                  {item.label}
                  <span style={{ fontSize: 10.5, opacity: 0.72 }}>{counts[item.value] ?? 0}</span>
                </button>
              )
            })}
            {domainFilter && (
              <button
                className="quick-chip"
                onClick={() => setDomainFilter(null)}
                style={{ borderColor: 'var(--accent-2)', color: 'var(--accent-2)' }}
              >
                领域：{domainFilter} ×
              </button>
            )}
          </div>

          {/* 经验卡流 */}
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', color: 'var(--ink-2)' }}>
                EXPERIENCE CARDS · 经验卡流 · {filtered.length}
              </span>
              <StatusMark status="Minimal" />
            </div>
            {filtered.length === 0 ? (
              <EmptyState
                icon={<BookOpen size={22} />}
                title="这个筛选下还没有经验卡"
                desc="经验卡来自真实卡点。你可以手动新建，或从一篇已有笔记生成候选卡；发布与否由本机反馈决定。"
                actions={<Btn variant="primary" size="sm" icon={<Plus size={13} />} onClick={openCreate}>新建经验卡</Btn>}
              />
            ) : (
              <AnimatedList items={streamItems} />
            )}
          </section>
        </div>
      </div>

      {/* —— 新建 / 编辑表单 —— */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? '编辑经验卡' : '新建经验卡'}
        subtitle="只写真实发生过的触发、误解、解法与边界；保存后进入候选池，由本机反馈决定是否发布。"
        width={720}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setFormOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={saveForm} disabled={saving}>
              {saving ? <Spinner size={12} /> : null}
              {editingId ? '保存修改' : '创建候选卡'}
            </Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="form-grid">
            <div className="ui-field span-2">
              <span className="ui-field-label">标题</span>
              <input className="ui-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="一句话说清这张卡解决什么问题" autoFocus />
            </div>
            <div className="ui-field">
              <span className="ui-field-label">领域</span>
              <input className="ui-input" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} placeholder="例如：统计推断 / 考研数学" />
            </div>
            <div className="ui-field">
              <span className="ui-field-label">许可</span>
              <input className="ui-input" value={form.license} onChange={(e) => setForm({ ...form, license: e.target.value })} placeholder="CC BY-SA 4.0" />
            </div>
          </div>

          {FIELDS.map(([key, label, rows]) => (
            <div className="ui-field" key={key}>
              <span className="ui-field-label">{label}</span>
              <textarea
                className="ui-textarea"
                rows={rows}
                value={form[key] || ''}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                placeholder={key === 'trigger' ? '什么信号出现时，这张卡值得被想起？' : key === 'misconception' ? '常见但错误的做法或理解是什么？' : key === 'solution' ? '可执行的解法，尽量具体。' : key === 'counterExample' ? '一个说明解法边界的反例。' : '在哪些条件下不适用？'}
              />
            </div>
          ))}

          {editingId && (
            <div className="ui-field" style={{ maxWidth: 240 }}>
              <span className="ui-field-label">状态（手动流转）</span>
              <select className="ui-select" value={form.status || 'candidate'} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {['draft', 'candidate', 'published', 'retired'].map((status) => (
                  <option key={status} value={status}>{statusLabel(status)}</option>
                ))}
              </select>
              <span className="ui-field-hint">官方种子卡不可编辑；反馈也会自动推动状态变化。</span>
            </div>
          )}

          <div className="ui-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Btn variant="ghost" size="sm" icon={previewBusy ? <Spinner size={12} /> : <EyeOff size={12} />} onClick={runDesensitize} disabled={previewBusy}>
              脱敏预览
            </Btn>
            <span className="ui-field-hint" style={{ flex: 1, textAlign: 'right', minWidth: 200 }}>
              基础脱敏只处理邮箱、手机号与 15–19 位证件类长数字；姓名、地址等请自行检查。
            </span>
          </div>
          {preview && (
            <div className="ui-card" style={{ padding: 12 }}>
              <div className="ui-mono" style={{ marginBottom: 6 }}>DESENSITIZED PREVIEW · 脱敏预览</div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.7, maxHeight: 220, overflowY: 'auto' }}>
                {preview.text || '（空）'}
              </div>
              <div className="ui-field-hint" style={{ marginTop: 6 }}>
                {preview.note} 已移除：邮箱 {preview.removed?.emails || 0} · 手机/座机 {preview.removed?.phones || 0} · 证件号 {preview.removed?.ids || 0}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* —— 从笔记生成 —— */}
      <Modal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title="从笔记生成经验卡"
        subtitle="模型只负责提炼材料事实，生成后会先填入表单，请你核对后再创建候选卡。"
        width={620}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setGenOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={generateFromNote} disabled={genBusy || !genNote}>
              {genBusy ? <Spinner size={12} /> : <Wand2 size={12} />}
              {genBusy ? '生成中…' : '生成草稿'}
            </Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">选择笔记</span>
            <select className="ui-select" value={genNote} onChange={(e) => setGenNote(e.target.value)}>
              <option value="">选择一篇笔记…</option>
              {notes.map((note) => <option key={note.path} value={note.path}>{note.title || note.name}</option>)}
            </select>
            <span className="ui-field-hint">只读取正文生成结构化草稿，不会自动发布；材料没有依据的字段会写成「未提及」。</span>
          </div>
          {!canChat && (
            <div className="ui-field-hint" style={{ color: 'var(--sem-warn)' }}>
              还没有接入模型；请先到「设置 → 模型与 API」配置后再生成。你仍然可以手动新建经验卡。
            </div>
          )}
          {offline && (
            <div className="ui-field-hint">当前为离线降级模式，模型生成需要本地服务在线。</div>
          )}
        </div>
      </Modal>

      {/* —— 删除确认 —— */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除这张经验卡？"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>取消</Btn>
            <Btn variant="danger" size="sm" onClick={confirmDelete} disabled={deleting}>
              {deleting ? <Spinner size={12} /> : <Trash2 size={12} />} 删除
            </Btn>
          </>
        )}
      >
        <div className="ui-muted">{deleteTarget?.title}</div>
        <div className="ui-field-hint" style={{ marginTop: 8 }}>删除只影响本机 data/experiences.json；已复制出去的笔记与已导出的包不受影响。</div>
      </Modal>

      <SwipeToast toast={toast ? { ...toast, message: toast.text } : null} />
    </div>
  )
}