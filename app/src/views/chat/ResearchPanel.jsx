import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, ArrowUpRight, Check, ChevronDown, ChevronUp, Copy, Database,
  ExternalLink, FileText, Info, Layers, RefreshCw, Search, Sparkles,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, Spinner } from '../../components/ui/ui.jsx'
import Markdown from '../../lib/markdown.jsx'
import {
  RESEARCH_SOURCES, buildContextBlock, countBySource, detectDisagreements, filterBySource,
  formatAuthors, formatCitationCount, formatYear, getEvidenceMeta,
  resultKey, searchResearch, sourceMeta, summarizeResearch, truncate,
} from '../../lib/research.js'

/*
 * ResearchPanel
 *
 * 集成方式：
 *   <ResearchPanel
 *     open={open}
 *     onClose={() => setOpen(false)}
 *     initialQuery={input}
 *     onAttach={(textBlock, meta) => {
 *       // textBlock: 可直接插入对话上下文的紧凑文本块
 *       // meta: { query, results, selected }
 *       setInput((prev) => prev ? `${prev}\n\n${textBlock}` : textBlock)
 *     }}
 *   />
 *
 * 所有网络与知识边界说明见 ../../lib/research.js。本组件不声称全文或定量核验。
 */

const SUGGESTIONS = [
  'graph neural networks',
  'large language model reasoning',
  'retrieval augmented generation',
  '因果推断 双重差分',
]

const PANEL_CSS = `
.rp-root { display: flex; flex-direction: column; gap: 14px; }
.rp-search { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rp-searchbox {
  flex: 1 1 320px; min-width: 220px; display: flex; align-items: center; gap: 9px;
  height: 44px; padding: 0 14px; border-radius: 16px;
  border: 1px solid var(--line-strong); background: var(--bg-glass-strong);
  transition: border-color .16s ease, box-shadow .16s ease;
}
.rp-searchbox:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.rp-searchbox svg { color: var(--ink-3); flex: none; }
.rp-input {
  flex: 1; min-width: 0; border: none; outline: none; background: transparent;
  color: var(--ink-0); font-size: 14px; font-family: inherit;
}
.rp-input::placeholder { color: var(--ink-3); }
.rp-limit { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--ink-2); }
.rp-select {
  height: 34px; border-radius: 10px; border: 1px solid var(--line-strong);
  background: var(--bg-1); color: var(--ink-1); font-size: 12px; padding: 0 8px;
}
.rp-suggestions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.rp-suggestions > span { font-size: 11px; color: var(--ink-3); }
.rp-suggestion {
  border: 1px solid var(--line); background: var(--bg-1); color: var(--ink-1);
  border-radius: 999px; padding: 4px 10px; font-size: 11.5px; cursor: pointer;
  transition: all .14s ease;
}
.rp-suggestion:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.rp-statusbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 7px;
  padding: 3px 0 1px;
}
.rp-source {
  display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px;
  border-radius: 999px; border: 1px solid var(--line); background: var(--bg-1);
  color: var(--ink-1); font-size: 11px; white-space: nowrap;
}
.rp-source.is-fail { color: var(--sem-warn, #a35a35); border-color: rgba(179, 90, 53, .32); }
.rp-source-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.rp-source-count { color: var(--ink-3); font-family: var(--font-mono); font-size: 10px; }
.rp-status-meta { margin-left: auto; font-family: var(--font-mono); font-size: 10px; color: var(--ink-3); }
.rp-diag { font-size: 11.5px; color: var(--ink-2); }
.rp-diag summary { cursor: pointer; color: var(--sem-warn, #a35a35); }
.rp-diag ul { margin: 6px 0 0; padding-left: 18px; line-height: 1.7; }
.rp-tabs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
.rp-tab {
  display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px;
  border-radius: 999px; border: 1px solid transparent; background: transparent;
  color: var(--ink-2); font-size: 12px; cursor: pointer; white-space: nowrap; flex: none;
  transition: all .14s ease;
}
.rp-tab:hover { background: var(--bg-2); color: var(--ink-1); }
.rp-tab.is-on { background: var(--accent-soft); color: var(--accent); border-color: rgba(168, 68, 106, .28); font-weight: 600; }
.rp-tab-count { font-family: var(--font-mono); font-size: 10px; color: var(--ink-3); }
.rp-tab.is-on .rp-tab-count { color: var(--accent); }
.rp-resultline { display: flex; align-items: center; gap: 10px; font-size: 11.5px; color: var(--ink-2); }
.rp-resultline b { color: var(--ink-0); font-weight: 600; }
.rp-linkbtn {
  border: none; background: transparent; color: var(--ink-2); font-size: 11.5px;
  cursor: pointer; padding: 2px 5px; border-radius: 6px; font-family: inherit;
}
.rp-linkbtn:hover { color: var(--accent); background: var(--accent-soft); }
.rp-list { display: flex; flex-direction: column; gap: 9px; }
.rp-card {
  display: flex; gap: 11px; padding: 13px 14px; border-radius: 16px;
  border: 1px solid var(--line); background: var(--bg-glass-strong);
  transition: border-color .16s ease, box-shadow .16s ease;
}
.rp-card:hover { border-color: var(--line-strong); box-shadow: 0 12px 28px -26px rgba(36, 31, 43, .55); }
.rp-card.is-selected { border-color: rgba(168, 68, 106, .28); }
.rp-check {
  flex: none; width: 20px; height: 20px; margin-top: 2px; border-radius: 6px;
  border: 1px solid var(--line-strong); background: var(--bg-1); color: #fff;
  display: grid; place-items: center; cursor: pointer; transition: all .14s ease;
}
.rp-check.is-on { background: var(--accent); border-color: var(--accent); }
.rp-card-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }
.rp-title { font-size: 14px; font-weight: 600; line-height: 1.5; color: var(--ink-0); text-decoration: none; }
.rp-title:hover { color: var(--accent); }
.rp-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.rp-badge {
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px;
  border-radius: 6px; font-size: 10px; font-weight: 600; letter-spacing: .02em;
}
.rp-badge-level { border: 1px solid var(--line-strong); color: var(--ink-2); background: var(--bg-1); }
.rp-badge-level.is-l2 { color: var(--sem-info, #4c6fa8); border-color: rgba(76, 111, 168, .3); background: var(--sem-info-soft, rgba(76, 111, 168, .1)); }
.rp-badge-multi { color: var(--accent-2); border: 1px solid rgba(183, 134, 76, .28); background: var(--accent-2-soft); }
.rp-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 11.5px; color: var(--ink-2); line-height: 1.55; }
.rp-meta span { display: inline-flex; align-items: center; gap: 4px; }
.rp-meta svg { color: var(--ink-3); }
.rp-doi { font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-3); overflow-wrap: anywhere; }
.rp-abstract {
  margin: 0; font-size: 12px; line-height: 1.7; color: var(--ink-1);
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.rp-abstract.is-open { display: block; }
.rp-abstract-missing { font-size: 11.5px; color: var(--ink-3); font-style: italic; }
.rp-conflict {
  border: 1px solid rgba(179, 90, 53, .28); background: rgba(179, 90, 53, .07);
  border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 4px;
}
.rp-conflict-head { display: flex; align-items: center; gap: 5px; color: var(--sem-warn, #a35a35); font-size: 11px; font-weight: 600; }
.rp-conflict-row { font-size: 11px; color: var(--ink-2); line-height: 1.55; }
.rp-conflict-row b { color: var(--ink-1); font-weight: 600; }
.rp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; margin-top: 1px; }
.rp-action {
  display: inline-flex; align-items: center; gap: 4px; height: 25px; padding: 0 8px;
  border: 1px solid transparent; border-radius: 7px; background: transparent;
  color: var(--ink-2); font-size: 11px; cursor: pointer; text-decoration: none; font-family: inherit;
}
.rp-action:hover { color: var(--accent); background: var(--accent-soft); }
.rp-action.is-copied { color: var(--sem-mastered, #3d7d62); }
.rp-empty { padding: 12px 0 4px; }
.rp-intro {
  border: 1px dashed var(--line-strong); border-radius: 18px; background: var(--bg-1);
  padding: 15px 16px; display: flex; flex-direction: column; gap: 11px;
}
.rp-intro-head { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 600; color: var(--ink-0); }
.rp-intro-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.rp-intro-card {
  border: 1px solid var(--line); border-radius: 12px; background: var(--bg-glass-strong);
  padding: 9px 10px; display: flex; flex-direction: column; gap: 3px;
}
.rp-intro-card b { font-size: 11.5px; color: var(--ink-1); display: flex; align-items: center; gap: 5px; }
.rp-intro-card span { font-size: 10.5px; color: var(--ink-3); line-height: 1.5; }
.rp-intro-note { font-size: 10.5px; color: var(--ink-3); line-height: 1.6; }
.rp-loading { display: flex; flex-direction: column; gap: 9px; padding: 6px 0; }
.rp-skeleton {
  height: 82px; border-radius: 16px; border: 1px solid var(--line);
  background: linear-gradient(100deg, var(--bg-1) 30%, var(--bg-2) 50%, var(--bg-1) 70%);
  background-size: 220% 100%; animation: rp-shimmer 1.35s ease infinite;
}
@keyframes rp-shimmer { from { background-position: 120% 0; } to { background-position: -120% 0; } }
.rp-error {
  display: flex; align-items: flex-start; gap: 9px; padding: 12px 14px; border-radius: 14px;
  border: 1px solid rgba(179, 90, 53, .26); background: rgba(179, 90, 53, .07);
  color: var(--ink-1); font-size: 12.5px; line-height: 1.6;
}
.rp-error svg { color: var(--sem-warn, #a35a35); flex: none; margin-top: 2px; }
.rp-summary {
  border: 1px solid var(--line-strong); border-radius: 16px; background: var(--bg-1);
  padding: 13px 15px; display: flex; flex-direction: column; gap: 9px;
}
.rp-summary-head { display: flex; align-items: center; gap: 8px; font-size: 12.5px; font-weight: 600; color: var(--ink-0); }
.rp-summary-note { font-size: 10.5px; color: var(--ink-3); line-height: 1.6; }
.rp-summary .md { font-size: 12.5px; }
.rp-foot {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap; width: 100%;
}
.rp-foot-note {
  flex: 1 1 320px; font-size: 10.5px; color: var(--ink-3); line-height: 1.6;
  display: flex; align-items: flex-start; gap: 5px;
}
.rp-foot-note svg { flex: none; margin-top: 1px; }
.rp-foot-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.rp-empty-title { font-size: 15px; font-weight: 600; color: var(--ink-0); margin-bottom: 5px; }
@media (max-width: 640px) {
  .rp-searchbox { flex-basis: 100%; }
  .rp-status-meta { margin-left: 0; width: 100%; }
  .rp-foot-actions { width: 100%; }
  .rp-foot-actions .ui-btn-primary { flex: 1; justify-content: center; }
  .rp-intro-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`

function SourceBadge({ sourceKey }) {
  const meta = sourceMeta(sourceKey)
  return (
    <span className="rp-badge" style={{ color: meta.color, background: meta.tint }} title={meta.label}>
      <Database size={10} /> {meta.short}
    </span>
  )
}

function ResultCard({ item, index, selected, expanded, onToggle, onToggleExpand }) {
  const [copied, setCopied] = useState(false)
  const key = resultKey(item, index)
  const level = getEvidenceMeta(item)
  const conflicts = detectDisagreements(item)
  const doiUrl = item.doi ? `https://doi.org/${item.doi}` : ''
  const href = item.url || doiUrl
  const abstractId = `rp-abs-${String(key).replace(/[^a-zA-Z0-9_-]/g, '_')}`

  const copyDoi = async () => {
    const value = doiUrl || item.url
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <article className={`rp-card${selected ? ' is-selected' : ''}`}>
      <button
        type="button"
        className={`rp-check${selected ? ' is-on' : ''}`}
        aria-label={selected ? '从上下文移除' : '加入上下文'}
        aria-pressed={selected}
        onClick={() => onToggle(key)}
      >
        {selected && <Check size={13} />}
      </button>
      <div className="rp-card-body">
        <div>
          {href ? (
            <a className="rp-title" href={href} target="_blank" rel="noreferrer noopener">{item.title}</a>
          ) : (
            <span className="rp-title">{item.title}</span>
          )}
        </div>
        <div className="rp-badges">
          {(item.sources || []).map((s) => <SourceBadge key={s} sourceKey={s} />)}
          <span className={`rp-badge rp-badge-level${level.key === 'L2' ? ' is-l2' : ''}`} title={level.hint}>
            <FileText size={10} /> {level.label}
          </span>
          {(item.sources || []).length > 1 && (
            <span className="rp-badge rp-badge-multi" title="多个库返回了同一篇文献（已去重）">
              <Layers size={10} /> {item.sources.length} 库共同收录
            </span>
          )}
        </div>
        <div className="rp-meta">
          <span>{formatYear(item)}</span>
          {item.venue && <span title={item.venue}>{truncate(item.venue, 90)}</span>}
          <span title={item.meta?.citationCountKnown ? '引用数来自各库返回，可能不一致' : '该来源未提供引用数'}>
            {item.meta?.citationCountKnown ? `${formatCitationCount(item)} 次引用` : '引用数未知'}
          </span>
          <span>{formatAuthors(item.authors, 3)}</span>
        </div>
        {item.doi && <div className="rp-doi">DOI: {item.doi}</div>}
        {conflicts.length > 0 && (
          <div className="rp-conflict">
            <div className="rp-conflict-head"><AlertTriangle size={12} /> 多库不一致</div>
            {conflicts.map((c) => (
              <div className="rp-conflict-row" key={c.field}>
                <b>{c.label}</b> · {truncate(c.summary, 220)}
              </div>
            ))}
          </div>
        )}
        {item.abstract ? (
          <>
            <p className={`rp-abstract${expanded ? ' is-open' : ''}`} id={abstractId}>{item.abstract}</p>
            <button
              type="button"
              className="rp-linkbtn"
              style={{ alignSelf: 'flex-start', paddingLeft: 0 }}
              onClick={() => onToggleExpand(key)}
              aria-expanded={expanded}
              aria-controls={abstractId}
            >
              {expanded ? <>收起摘要 <ChevronUp size={11} /></> : <>展开摘要 <ChevronDown size={11} /></>}
            </button>
          </>
        ) : (
          <div className="rp-abstract-missing">该库未返回摘要：仅有 L1 元数据，不能据此判断正文内容。</div>
        )}
        <div className="rp-actions">
          {href && (
            <a className="rp-action" href={href} target="_blank" rel="noreferrer noopener">
              <ExternalLink size={11} /> 打开原文
            </a>
          )}
          {doiUrl && (
            <button type="button" className={`rp-action${copied ? ' is-copied' : ''}`} onClick={copyDoi}>
              {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? '已复制 DOI' : '复制 DOI'}
            </button>
          )}
          {item.url && doiUrl && item.url !== doiUrl && (
            <a className="rp-action" href={item.url} target="_blank" rel="noreferrer noopener">
              <ArrowUpRight size={11} /> 来源页
            </a>
          )}
          {item.meta?.oaUrl && item.meta.oaUrl !== href && (
            <a className="rp-action" href={item.meta.oaUrl} target="_blank" rel="noreferrer noopener">
              <ArrowUpRight size={11} /> 开放获取
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

export default function ResearchPanel({
  open = true,
  onClose,
  onAttach,
  onSaveToVault,
  onCompanionRead,
  initialQuery = '',
  profileId,
  width = 980,
  autoSearch = true,
  closeOnAttach = true,
  allowSummarize = false,
}) {
  const [draft, setDraft] = useState(String(initialQuery || ''))
  const [limit, setLimit] = useState(12)
  const [data, setData] = useState(null)
  const [searchedQuery, setSearchedQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [activeSource, setActiveSource] = useState('all')
  const [selected, setSelected] = useState(new Set())
  const [expanded, setExpanded] = useState(new Set())
  const [attaching, setAttaching] = useState(false)
  const [attachError, setAttachError] = useState(null)
  const [summary, setSummary] = useState({ loading: false, error: null, text: '', count: 0 })
  const abortRef = useRef(null)
  const autoKeyRef = useRef('')

  const runSearch = useCallback(async (rawQuery) => {
    const q = String(rawQuery ?? '').trim()
    if (!q) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    setData(null)
    setAttachError(null)
    setSearchedQuery(q)
    setActiveSource('all')
    setExpanded(new Set())
    setSummary({ loading: false, error: null, text: '', count: 0 })
    try {
      const res = await searchResearch({ q, limit, signal: controller.signal })
      if (controller.signal.aborted) return
      setData(res)
      setSelected(new Set((res.results || []).map((item, index) => resultKey(item, index))))
    } catch (err) {
      if (err?.name === 'AbortError') return
      setData(null)
      setError(err?.message || '多库检索失败')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [limit])

  useEffect(() => {
    if (!open) return
    const q = String(initialQuery || '').trim()
    if (!q) return
    setDraft(q)
    if (autoSearch && autoKeyRef.current !== `${q}::${limit}`) {
      autoKeyRef.current = `${q}::${limit}`
      runSearch(q)
    }
  }, [open, initialQuery, autoSearch, runSearch, limit])

  useEffect(() => () => abortRef.current?.abort(), [])

  const statusMap = useMemo(() => {
    const map = {}
    for (const s of data?.sources || []) map[s.source] = s
    return map
  }, [data])
  const counts = useMemo(() => countBySource(data?.results || []), [data])
  const visible = useMemo(() => filterBySource(data?.results || [], activeSource), [data, activeSource])
  const failedSources = useMemo(() => (data?.sources || []).filter((s) => !s.ok), [data])
  const visibleKeys = useMemo(() => visible.map((item, index) => resultKey(item, index)), [visible])
  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every((key) => selected.has(key))
  const selectedResults = useMemo(
    () => (data?.results || []).filter((item, index) => selected.has(resultKey(item, index))),
    [data, selected],
  )

  const toggleSelect = (key) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleExpand = (key) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) visibleKeys.forEach((key) => next.delete(key))
      else visibleKeys.forEach((key) => next.add(key))
      return next
    })
  }

  const handleSave = async () => {
    if (!onSaveToVault || !selectedResults.length) return
    setAttaching(true)
    setAttachError(null)
    try {
      await onSaveToVault(selectedResults, searchedQuery || draft)
      if (closeOnAttach) close()
    } catch (err) {
      setAttachError(err?.message || '保存到笔记库失败')
    } finally {
      setAttaching(false)
    }
  }

  const handleCompanion = () => {
    if (!onCompanionRead || !selectedResults.length) return
    const block = buildContextBlock({ query: searchedQuery || draft, results: selectedResults })
    onCompanionRead(block, { query: searchedQuery || draft, results: selectedResults })
    if (closeOnAttach) close()
  }

  const handleAttach = async () => {
    if (!onAttach || !selectedResults.length) return
    const block = buildContextBlock({ query: searchedQuery || draft, results: selectedResults })
    if (!block) return
    setAttaching(true)
    setAttachError(null)
    try {
      await Promise.resolve(onAttach(block, {
        query: searchedQuery,
        results: selectedResults,
        selected: selectedResults.map((item, index) => resultKey(item, index)),
      }))
      if (closeOnAttach) onClose?.()
    } catch (err) {
      setAttachError(err?.message || '加入对话上下文失败')
    } finally {
      setAttaching(false)
    }
  }

  const handleSummarize = async () => {
    const list = selectedResults.length ? selectedResults : (data?.results || [])
    if (!list.length) return
    setSummary({ loading: true, error: null, text: '', count: list.length })
    try {
      const res = await summarizeResearch({
        query: searchedQuery || draft,
        results: list,
        profileId,
        limit,
      })
      setSummary({ loading: false, error: null, text: res.text || '', count: res.count || list.length })
    } catch (err) {
      setSummary({ loading: false, error: err?.message || '证据表生成失败', text: '', count: 0 })
    }
  }

  const submit = (event) => {
    event?.preventDefault?.()
    runSearch(draft)
  }

  const applySuggestion = (text) => {
    setDraft(text)
    runSearch(text)
  }

  const close = () => {
    abortRef.current?.abort()
    onClose?.()
  }

  const footer = (
    <div className="rp-foot">
      <div className="rp-foot-note">
        <Info size={12} />
        <span>
          L1 仅元数据，L2 仅元数据 + 公开摘要；均未做全文核验，不据摘要断言定量结果。
          {data ? ` 本次检索 ${data.sources?.filter((s) => s.ok).length || 0}/4 个库可用。` : ''}
        </span>
      </div>
      <div className="rp-foot-actions">
        {attachError && <span style={{ color: 'var(--sem-warn, #a35a35)', fontSize: 11 }}>{attachError}</span>}
        <Btn variant="ghost" size="sm" onClick={close}>关闭</Btn>
        {onSaveToVault && (
          <Btn variant="ghost" size="sm" onClick={handleSave} disabled={!selectedResults.length || attaching}>
            保存到笔记库（{selectedResults.length}）
          </Btn>
        )}
        {onCompanionRead && (
          <Btn variant="ghost" size="sm" onClick={handleCompanion} disabled={!selectedResults.length}>
            AI 伴读
          </Btn>
        )}
        <Btn
          variant="primary"
          size="sm"
          onClick={handleAttach}
          disabled={!onAttach || !selectedResults.length || attaching}
          title={onAttach ? '把选中文献的紧凑摘要块加入当前对话上下文' : '当前使用方式未提供 onAttach'}
        >
          {attaching ? <Spinner size={13} /> : <Layers size={13} />}
          {attaching ? '加入中…' : `加入对话上下文（${selectedResults.length}）`}
        </Btn>
      </div>
    </div>
  )

  return (
    <Modal
      open={open}
      onClose={close}
      title="多库文献研究"
      subtitle="Crossref · OpenAlex · Semantic Scholar · arXiv 并行检索；去重后保留来源标签与证据级别。"
      width={width}
      footer={footer}
    >
      <style>{PANEL_CSS}</style>
      <div className="rp-root">
        <form className="rp-search" onSubmit={submit}>
          <label className="rp-searchbox">
            <Search size={16} />
            <input
              className="rp-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="输入研究问题或关键词，例如：retrieval augmented generation"
              aria-label="文献检索关键词"
              autoFocus
            />
            {draft && (
              <button
                type="button"
                className="ui-icon-btn"
                style={{ width: 22, height: 22 }}
                aria-label="清空关键词"
                onClick={() => setDraft('')}
              >
                ×
              </button>
            )}
          </label>
          <label className="rp-limit">
            每库条数
            <select className="rp-select" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
              {[6, 12, 20, 30].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <Btn type="submit" variant="primary" size="md" disabled={loading || !draft.trim()} icon={<Search size={14} />}>
            {loading ? '检索中…' : '多库检索'}
          </Btn>
        </form>

        {!data && !loading && !error && (
          <>
            <div className="rp-suggestions">
              <span>试试：</span>
              {SUGGESTIONS.map((text) => (
                <button key={text} type="button" className="rp-suggestion" onClick={() => applySuggestion(text)}>
                  {text}
                </button>
              ))}
            </div>
            <div className="rp-intro">
              <div className="rp-intro-head"><Database size={14} color="var(--accent)" /> 四个公开库并行检索、去重、保留来源标签</div>
              <div className="rp-intro-grid">
                <div className="rp-intro-card">
                  <b><span className="rp-source-dot" style={{ background: sourceMeta('crossref').color }} /> Crossref</b>
                  <span>DOI 注册元数据；期刊、会议、书籍章节</span>
                </div>
                <div className="rp-intro-card">
                  <b><span className="rp-source-dot" style={{ background: sourceMeta('openalex').color }} /> OpenAlex</b>
                  <span>开放学术图谱；引用数与摘要覆盖较好</span>
                </div>
                <div className="rp-intro-card">
                  <b><span className="rp-source-dot" style={{ background: sourceMeta('semantic_scholar').color }} /> Semantic Scholar</b>
                  <span>语义检索；匿名访问可能触发限流</span>
                </div>
                <div className="rp-intro-card">
                  <b><span className="rp-source-dot" style={{ background: sourceMeta('arxiv').color }} /> arXiv</b>
                  <span>预印本；通常不提供引用数</span>
                </div>
              </div>
              <div className="rp-intro-note">
                输入关键词后开始。单库失败会如实显示，不用编造条目补齐；跨库同名条目按 DOI / arXiv ID / 标题去重。
              </div>
            </div>
          </>
        )}

        {loading && (
          <>
            <div className="rp-statusbar">
              <span className="rp-source"><Spinner size={11} /> 正在并行检索 4 个公开文献库…</span>
            </div>
            <div className="rp-loading" aria-label="检索中">
              {[0, 1, 2].map((i) => <div className="rp-skeleton" key={i} />)}
            </div>
          </>
        )}

        {error && !loading && (
          <div className="rp-error" role="alert">
            <AlertTriangle size={16} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, marginBottom: 2 }}>检索失败</div>
              <div>{error}</div>
              <div style={{ marginTop: 8 }}>
                <Btn size="sm" variant="ghost" onClick={() => runSearch(draft)} icon={<RefreshCw size={12} />}>重试</Btn>
              </div>
            </div>
          </div>
        )}

        {data && !loading && (
          <>
            <div className="rp-statusbar">
              {RESEARCH_SOURCES.map((source) => {
                const status = statusMap[source.key]
                const ok = status ? status.ok : false
                const count = status?.count ?? counts[source.key] ?? 0
                return (
                  <span
                    key={source.key}
                    className={`rp-source${status && !status.ok ? ' is-fail' : ''}`}
                    title={status?.error || (ok ? `${source.label} 返回 ${count} 条（已参与去重）` : '未返回状态')}
                  >
                    <span className="rp-source-dot" style={{ background: ok ? source.color : 'var(--ink-3)' }} />
                    {source.short}
                    <span className="rp-source-count">{status ? (ok ? count : '失败') : '—'}</span>
                  </span>
                )
              })}
              <span className="rp-status-meta">
                {data.results.length} 条去重结果 / 原始 {data.rawCount} 条 · {(data.tookMs / 1000).toFixed(1)}s
              </span>
            </div>

            {failedSources.length > 0 && (
              <details className="rp-diag">
                <summary>{failedSources.length} 个来源本次未返回（查看原因，不影响已返回结果）</summary>
                <ul>
                  {failedSources.map((s) => (
                    <li key={s.source}><b>{s.label}</b>：{s.error || '未知错误'}（{s.ms}ms）</li>
                  ))}
                </ul>
              </details>
            )}

            {data.cleanedQuery && data.cleanedQuery !== data.query && (
              <div className="rp-resultline">
                <span>查询已轻量规范化：<b>{data.cleanedQuery}</b></span>
              </div>
            )}

            <div className="rp-tabs" role="tablist" aria-label="按来源筛选">
              <button
                type="button"
                role="tab"
                aria-selected={activeSource === 'all'}
                className={`rp-tab${activeSource === 'all' ? ' is-on' : ''}`}
                onClick={() => setActiveSource('all')}
              >
                全部 <span className="rp-tab-count">{data.results.length}</span>
              </button>
              {RESEARCH_SOURCES.map((source) => (
                <button
                  key={source.key}
                  type="button"
                  role="tab"
                  aria-selected={activeSource === source.key}
                  className={`rp-tab${activeSource === source.key ? ' is-on' : ''}`}
                  onClick={() => setActiveSource(source.key)}
                  title={statusMap[source.key]?.error || `${source.label} 收录的已去重结果`}
                >
                  <span className="rp-source-dot" style={{ background: source.color }} />
                  {source.short}
                  <span className="rp-tab-count">{counts[source.key] || 0}</span>
                </button>
              ))}
            </div>

            {allowSummarize && data.results.length > 0 && (
              <div className="rp-resultline">
                <Btn
                  size="sm"
                  variant="subtle"
                  onClick={handleSummarize}
                  disabled={summary.loading}
                  icon={summary.loading ? <Spinner size={12} /> : <Sparkles size={13} />}
                >
                  {summary.loading ? '正在生成证据表…' : `用当前模型生成证据表（${selectedResults.length || data.results.length} 条）`}
                </Btn>
                <span style={{ color: 'var(--ink-3)' }}>可选；只基于上方记录，不读全文。</span>
              </div>
            )}

            {summary.error && (
              <div className="rp-error" role="alert">
                <AlertTriangle size={15} />
                <span>{summary.error}</span>
              </div>
            )}
            {summary.text && (
              <section className="rp-summary">
                <div className="rp-summary-head">
                  <Sparkles size={14} color="var(--accent)" /> 证据表
                  <span className="ui-spacer" />
                  <button type="button" className="ui-icon-btn" style={{ width: 22, height: 22 }} aria-label="清空证据表" onClick={() => setSummary({ loading: false, error: null, text: '', count: 0 })}>×</button>
                </div>
                <Markdown text={summary.text} />
                <div className="rp-summary-note">
                  基于 {summary.count} 条检索记录生成；引用编号对应加入上下文的条目。模型没有阅读全文，摘要级发现仍需原文核验。
                </div>
              </section>
            )}

            {visible.length > 0 ? (
              <>
                <div className="rp-resultline">
                  <span><b>{visible.length}</b> 条结果{activeSource !== 'all' ? `（${sourceMeta(activeSource).label}）` : ''}</span>
                  <span className="ui-spacer" />
                  <button type="button" className="rp-linkbtn" onClick={toggleAllVisible}>
                    {allVisibleSelected ? '取消全选' : '全选当前'}
                  </button>
                  <span className="ui-mono">已选 {selectedResults.length}</span>
                </div>
                <div className="rp-list">
                  {visible.map((item, index) => {
                    const key = resultKey(item, index)
                    return (
                      <ResultCard
                        key={`${key}-${index}`}
                        item={item}
                        index={index}
                        selected={selected.has(key)}
                        expanded={expanded.has(key)}
                        onToggle={toggleSelect}
                        onToggleExpand={toggleExpand}
                      />
                    )
                  })}
                </div>
              </>
            ) : (
              <div className="rp-empty">
                <EmptyState
                  icon={<Search size={22} />}
                  title={failedSources.length === 4 ? '四个来源都没有返回结果' : '没有匹配的结果'}
                  desc={failedSources.length === 4
                    ? '本次网络下所有公开库均失败或超时。请查看上方失败原因，稍后重试；COISLE 不会用编造条目填补空白。'
                    : '可以换更具体的关键词、减少中文口语化修饰，或把主题拆成英文术语再试。'}
                  actions={<Btn size="sm" variant="ghost" onClick={() => runSearch(draft)} icon={<RefreshCw size={12} />}>重试</Btn>}
                />
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}