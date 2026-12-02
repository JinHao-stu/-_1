import React, { useEffect, useMemo, useState } from 'react'
import { Archive, ArrowUpRight, FileText, FolderPlus, Sprout, Trash2 } from 'lucide-react'
import { Btn, EmptyState, Spinner, Tag } from '../ui/ui.jsx'
import {
  createSeedApi, deleteSeedApi, getSeeds, patchSeedApi, promoteSeedApi,
} from '../../lib/api.js'
import { observeSeed } from '../../lib/observation.js'

const MAX_TEXT = 2000

function dateLabel(value) {
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return '时间未知'
  return new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function SeedBoard({ refreshKey = 0, onChanged, onNavigate }) {
  const [items, setItems] = useState([])
  const [status, setStatus] = useState('loading')
  const [text, setText] = useState('')
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [promoting, setPromoting] = useState(null)
  const [showArchived, setShowArchived] = useState(false)

  const load = async () => {
    try {
      const data = await getSeeds()
      setItems(Array.isArray(data?.items) ? data.items : [])
      setStatus('ready')
    } catch {
      setStatus('error')
    }
  }

  useEffect(() => { load() }, [refreshKey])

  const visible = useMemo(() => (
    items.filter((item) => (showArchived ? true : item.status !== 'archived'))
  ), [items, showArchived])
  const archivedCount = items.filter((item) => item.status === 'archived').length

  const added = (nextItems) => {
    setItems(Array.isArray(nextItems) ? nextItems : [])
    onChanged?.()
  }

  const add = async () => {
    const content = text.trim()
    if (!content || busy) return
    if (content.length > MAX_TEXT) { setError(`种子最多 ${MAX_TEXT} 字`); return }
    setBusy('add')
    setError('')
    try {
      const data = await createSeedApi({ text: content, source: source.trim() })
      setText('')
      setSource('')
      added(data?.items)
    } catch (err) {
      setError(err.message || '暂时没能保存这条种子，稍后再试')
    } finally {
      setBusy('')
    }
  }

  const promote = async (seed, as, extra = {}) => {
    setBusy(`promote:${seed.id}`)
    setError('')
    try {
      const data = await promoteSeedApi(seed.id, { as, ...extra })
      added(data?.items)
      setPromoting(null)
      // 观测写回：采纳为新概念只是「选择相信这条联想」，没有对错判定，
      // 因此只进参与度，不动掌握度；失败由 observation.js 静默兜住。
      observeSeed('adopt', seed, `种子转成${as === 'project' ? '项目' : '笔记'}`)
    } catch (err) {
      setError(err.message || '转出失败，原文还在这里，可以再试')
    } finally {
      setBusy('')
    }
  }

  const archive = async (seed) => {
    const nextOpen = seed.status === 'archived'
    setBusy(`archive:${seed.id}`)
    try {
      const data = await patchSeedApi(seed.id, { status: nextOpen ? 'open' : 'archived' })
      added(data?.items)
      observeSeed(nextOpen ? 'adopt' : 'discard', seed, nextOpen ? '从归档恢复为待生长' : '丢弃：归档这条种子')
    } catch (err) {
      setError(err.message || '更新失败')
    } finally {
      setBusy('')
    }
  }

  const remove = async (seed) => {
    if (!window.confirm('删除这条种子？删除后无法恢复。')) return
    setBusy(`delete:${seed.id}`)
    try {
      const data = await deleteSeedApi(seed.id)
      added(data?.items)
      observeSeed('discard', seed, '丢弃：删除这条种子')
    } catch (err) {
      setError(err.message || '删除失败')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="growth-card seed-board">
      <div className="growth-card-head">
        <span className="growth-kicker"><Sprout size={13} /> 种子 · Seed</span>
        <span className="ui-mono">{items.filter((item) => item.status !== 'archived').length} 条待生长</span>
      </div>
      <p className="growth-desc">
        先记下，不急着分类。种子可以一直躺着，也可以转成笔记或长成一个项目。
      </p>

      <div className="seed-input-row">
        <input
          id="growth-seed-input"
          className="ui-input seed-input"
          value={text}
          maxLength={MAX_TEXT}
          placeholder="此刻在想什么？按 Enter 保存"
          aria-label="记录一条种子"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add() }
          }}
        />
        <Btn size="sm" variant="primary" onClick={add} disabled={!text.trim() || busy === 'add'}>
          {busy === 'add' ? <Spinner size={12} /> : '记下'}
        </Btn>
      </div>
      <div className="seed-input-row seed-input-meta">
        <input
          className="ui-input"
          value={source}
          maxLength={200}
          placeholder="来源（可选）：书名、对话、突然想到…"
          aria-label="种子来源"
          onChange={(e) => setSource(e.target.value)}
        />
        <span className="ui-field-hint">{text.trim().length} / {MAX_TEXT}</span>
      </div>
      {error ? <div className="growth-error" role="alert">{error}</div> : null}

      {archivedCount > 0 ? (
        <button type="button" className="growth-link" onClick={() => setShowArchived((value) => !value)}>
          {showArchived ? '只看待生长的种子' : `也看看已归档的 ${archivedCount} 条`}
        </button>
      ) : null}

      {status === 'loading' ? (
        <div className="growth-loading"><Spinner size={14} /><span>正在读取种子…</span></div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Sprout size={18} />}
          title={items.length ? '待生长的种子都清空了' : '还没有种子'}
          desc={items.length ? '归档的种子还留着，随时可以看。' : '想到一句就写一句：一个问题、一个想弄懂的概念，都算。不用想好怎么用它。'}
        />
      ) : (
        <ul className="seed-list">
          {visible.map((seed) => (
            <li key={seed.id} className={`seed-item${seed.status === 'archived' ? ' is-archived' : ''}`}>
              <div className="seed-text">{seed.text}</div>
              <div className="seed-meta">
                <span className="ui-mono">{dateLabel(seed.createdAt)}</span>
                {seed.source ? <Tag tone="neutral">{seed.source}</Tag> : null}
                <Tag tone={seed.status === 'archived' ? 'outline' : 'accent'}>{seed.status === 'archived' ? (seed.promotedTo ? '已转出' : '已归档') : '待生长'}</Tag>
                {seed.promotedTo ? <span className="ui-mono" style={{ color: 'var(--ink-3)' }}>→ {seed.promotedTo.split('/').pop()}</span> : null}
              </div>

              {promoting === seed.id ? (
                <PromoteForm
                  seed={seed}
                  busy={busy === `promote:${seed.id}`}
                  onCancel={() => setPromoting(null)}
                  onSubmit={(extra) => promote(seed, 'project', extra)}
                />
              ) : null}

              <div className="seed-actions">
                {!seed.promotedTo ? (
                  <>
                    <Btn size="sm" variant="ghost" icon={<FileText size={12} />} disabled={Boolean(busy)}
                      onClick={() => promote(seed, 'note')}>
                      转成笔记
                    </Btn>
                    <Btn size="sm" variant="ghost" icon={<FolderPlus size={12} />} disabled={Boolean(busy)}
                      onClick={() => { setError(''); setPromoting(promoting === seed.id ? null : seed.id) }}>
                      开成项目
                    </Btn>
                  </>
                ) : null}
                <Btn size="sm" variant="ghost" icon={<Archive size={12} />} disabled={Boolean(busy)}
                  onClick={() => archive(seed)}>
                  {seed.status === 'archived' ? '恢复' : '归档'}
                </Btn>
                <Btn size="sm" variant="ghost" icon={<Trash2 size={12} />} disabled={Boolean(busy)}
                  onClick={() => remove(seed)}>
                  删除
                </Btn>
                {seed.promotedTo && onNavigate ? (
                  <Btn size="sm" variant="ghost" icon={<ArrowUpRight size={12} />}
                    onClick={() => onNavigate(seed.promotedTo.endsWith('.md') ? 'vault' : 'plan')}>
                    去推进
                  </Btn>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function PromoteForm({ seed, busy, onCancel, onSubmit }) {
  const [title, setTitle] = useState(seed.text.slice(0, 40))
  const [question, setQuestion] = useState(seed.text)
  return (
    <div className="seed-promote-form">
      <label className="ui-field">
        <span className="ui-field-label">项目标题</span>
        <input className="ui-input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="ui-field">
        <span className="ui-field-label">想回答的问题</span>
        <textarea className="ui-textarea" rows={2} value={question} maxLength={2000} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <div className="ui-row">
        <Btn size="sm" variant="primary" disabled={busy} onClick={() => onSubmit({ title, question })}>
          {busy ? <Spinner size={12} /> : '创建项目'}
        </Btn>
        <Btn size="sm" variant="ghost" onClick={onCancel}>取消</Btn>
      </div>
    </div>
  )
}