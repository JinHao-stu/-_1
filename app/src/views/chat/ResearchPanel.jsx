import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, ArrowUpRight, Check, ChevronDown, ChevronUp, Copy, Database,
  Download, ExternalLink, FileText, Info, Layers, RefreshCw, Search, Sparkles,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, Spinner } from '../../components/ui/ui.jsx'
import Markdown from '../../lib/markdown.jsx'
import { useApp } from '../../lib/app-context.jsx'
import {
  buildResearchReportPayload, MAX_RESEARCH_PROFILES, runMultiModelResearch,
  selectResearchProfiles, synthesizeResearchReport, toggleResearchProfileSelection,
} from '../../lib/ai.js'
import { exportDoc, exportMarkdown, exportPdf } from '../../lib/exporters.js'
import {
  RESEARCH_SOURCES, buildContextBlock, countBySource, detectDisagreements, filterBySource,
  formatAuthors, formatCitationCount, formatYear, getEvidenceMeta,
  resultKey, searchResearch, sourceMeta, truncate,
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

function emptyResearchState() {
  return {
    loading: false,
    error: null,
    outputs: [],
    synthesis: { loading: false, error: null, text: '', profile: null },
    query: '',
    snapshotId: '',
    results: [],
  }
}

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
.rp-tabpanel { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.rp-tabpanel:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 8px; }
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
.rp-models {
  display: flex; flex-direction: column; gap: 9px; padding: 12px 14px;
  border: 1px solid var(--line-strong); border-radius: 16px; background: var(--bg-1);
}
.rp-models-head { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 600; color: var(--ink-0); }
.rp-model-options { display: flex; flex-wrap: wrap; gap: 7px; }
.rp-model-option {
  display: flex; align-items: flex-start; gap: 7px; padding: 8px 10px; cursor: pointer;
  border: 1px solid var(--line); border-radius: 11px; background: var(--bg-glass-strong);
  color: var(--ink-1); font-size: 11.5px;
}
.rp-model-option:has(input:checked) { border-color: rgba(168, 68, 106, .4); background: var(--accent-soft); }
.rp-model-option input { margin-top: 2px; accent-color: var(--accent); }
.rp-model-copy { display: flex; flex-direction: column; gap: 2px; }
.rp-model-copy small { color: var(--ink-3); font-family: var(--font-mono); font-size: 10px; }
.rp-model-note { font-size: 10.5px; color: var(--ink-3); line-height: 1.6; }
.rp-model-output {
  display: flex; flex-direction: column; gap: 8px; padding: 12px 14px;
  border: 1px solid var(--line); border-radius: 14px; background: var(--bg-glass-strong);
}
.rp-model-output.is-error { border-color: rgba(179, 90, 53, .28); }
.rp-model-output-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12px; font-weight: 600; color: var(--ink-0); }
.rp-model-output-head small { color: var(--ink-3); font-family: var(--font-mono); font-size: 10px; font-weight: 400; }
.rp-model-output .md { font-size: 12px; }
.rp-export-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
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

const RESEARCH_TAB_KEYS = ['all', ...RESEARCH_SOURCES.map((source) => source.key)]

export function handleResearchTabKeyDown(event, activeSource, onChange) {
  const currentIndex = Math.max(0, RESEARCH_TAB_KEYS.indexOf(activeSource))
  let nextIndex
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % RESEARCH_TAB_KEYS.length
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + RESEARCH_TAB_KEYS.length) % RESEARCH_TAB_KEYS.length
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = RESEARCH_TAB_KEYS.length - 1
  else return
  event.preventDefault()
  const nextSource = RESEARCH_TAB_KEYS[nextIndex]
  onChange(nextSource)
  const tabs = event.currentTarget?.parentElement?.querySelectorAll('[role="tab"]')
  tabs?.[nextIndex]?.focus()
}

export function ResearchSourceTabs({ value, onChange, counts = {}, total = counts.all ?? 0, statusMap = {}, panelId, children }) {
  const tabId = (source) => `${panelId}-tab-${source}`
  const onTabKeyDown = (event) => handleResearchTabKeyDown(event, value, onChange)
  return (
    <>
      <div className="rp-tabs" role="tablist" aria-label="按来源筛选">
        <button
          type="button"
          role="tab"
          id={tabId('all')}
          aria-controls={panelId}
          aria-selected={value === 'all'}
          tabIndex={value === 'all' ? 0 : -1}
          className={`rp-tab${value === 'all' ? ' is-on' : ''}`}
          onClick={() => onChange('all')}
          onKeyDown={onTabKeyDown}
        >
          全部 <span className="rp-tab-count">{total}</span>
        </button>
        {RESEARCH_SOURCES.map((source) => (
          <button
            key={source.key}
            type="button"
            role="tab"
            id={tabId(source.key)}
            aria-controls={panelId}
            aria-selected={value === source.key}
            tabIndex={value === source.key ? 0 : -1}
            className={`rp-tab${value === source.key ? ' is-on' : ''}`}
            onClick={() => onChange(source.key)}
            onKeyDown={onTabKeyDown}
            title={statusMap[source.key]?.error || `${source.label} 收录的已去重结果`}
          >
            <span className="rp-source-dot" style={{ background: source.color }} />
            {source.short}
            <span className="rp-tab-count">{counts[source.key] || 0}</span>
          </button>
        ))}
      </div>
      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={tabId(value)}
        tabIndex={0}
        className="rp-tabpanel"
      >
        {children}
      </div>
    </>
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
  const [research, setResearch] = useState(emptyResearchState)
  const [selectedProfileIds, setSelectedProfileIds] = useState([])
  const [exporting, setExporting] = useState('')
  const [exportError, setExportError] = useState(null)
  const researchResultsPanelId = useId()
  const abortRef = useRef(null)
  const researchAbortRef = useRef(null)
  const autoKeyRef = useRef('')
  const { config } = useApp()
  const availableProfiles = useMemo(() => selectResearchProfiles(config, profileId), [config, profileId])
  const selectedProfiles = useMemo(
    () => selectedProfileIds.map((id) => availableProfiles.find((profile) => profile.id === id)).filter(Boolean),
    [availableProfiles, selectedProfileIds],
  )

  useEffect(() => {
    setSelectedProfileIds((current) => {
      const valid = current.filter((id) => availableProfiles.some((profile) => profile.id === id))
      return valid.length >= 2 ? valid : availableProfiles.slice(0, 2).map((profile) => profile.id)
    })
  }, [availableProfiles])

  const runSearch = useCallback(async (rawQuery) => {
    const q = String(rawQuery ?? '').trim()
    if (!q) return
    abortRef.current?.abort()
    researchAbortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    setData(null)
    setAttachError(null)
    setExportError(null)
    setResearch(emptyResearchState())
    setSearchedQuery(q)
    setActiveSource('all')
    setExpanded(new Set())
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

  useEffect(() => () => {
    abortRef.current?.abort()
    researchAbortRef.current?.abort()
  }, [])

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
    const query = searchedQuery || draft
    const snapshotId = data?.snapshotId || ''
    const block = buildContextBlock({ query, snapshotId, results: selectedResults })
    onCompanionRead(block, { query, snapshotId, results: selectedResults })
    if (closeOnAttach) close()
  }

  const handleAttach = async () => {
    if (!onAttach || !selectedResults.length) return
    const snapshotId = data?.snapshotId || ''
    const block = buildContextBlock({ query: searchedQuery || draft, snapshotId, results: selectedResults })
    if (!block) return
    setAttaching(true)
    setAttachError(null)
    try {
      await Promise.resolve(onAttach(block, {
        query: searchedQuery,
        snapshotId,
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

  const handleRunResearch = async () => {
    if (selectedProfiles.length < 2) {
      setResearch((current) => ({ ...current, error: '请先配置并选择至少 2 个可用且不重复的模型；不会重复调用同一模型冒充多模型研究。' }))
      return
    }
    const list = selectedResults.length ? selectedResults : (data?.results || [])
    const snapshotId = data?.snapshotId || ''
    if (!list.length || !snapshotId) {
      setResearch((current) => ({ ...current, error: '缺少服务端证据快照，不能调用模型生成研究结论。请重新检索。' }))
      return
    }
    researchAbortRef.current?.abort()
    const controller = new AbortController()
    researchAbortRef.current = controller
    const query = searchedQuery || draft
    setExportError(null)
    setResearch({
      ...emptyResearchState(),
      loading: true,
      query,
      snapshotId,
      results: list,
      outputs: selectedProfiles.map((profile) => ({
        profile: { id: profile.id, name: profile.name || profile.model, model: profile.model },
        status: 'pending',
        text: '',
        error: null,
      })),
    })
    const applyOutput = (record) => {
      if (controller.signal.aborted) return
      setResearch((current) => ({
        ...current,
        outputs: current.outputs.map((item) => item.profile.id === record.profile.id ? record : item),
      }))
    }
    try {
      const outputs = await runMultiModelResearch({
        profiles: selectedProfiles,
        payload: { query, snapshotId, results: list, limit },
        signal: controller.signal,
        onResult: applyOutput,
      })
      if (controller.signal.aborted) return
      setResearch((current) => ({
        ...current,
        outputs,
        synthesis: { loading: true, error: null, text: '', profile: null },
      }))
      const successful = outputs.filter((record) => record.status === 'complete')
      if (!successful.length) {
        setResearch((current) => ({
          ...current,
          error: '所有独立模型调用均失败或未通过证据校验；保留真实错误，不生成综合结论。',
          synthesis: { loading: false, error: '没有成功的独立模型输出，无法生成综合报告。', text: '', profile: null },
        }))
        return
      }
      const synthesis = await synthesizeResearchReport({
        query,
        snapshotId,
        results: list,
        outputs,
        profileId: successful[0].profile.id,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setResearch((current) => ({
        ...current,
        synthesis: { loading: false, error: null, text: synthesis.text, profile: synthesis.profile },
      }))
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') return
      setResearch((current) => ({
        ...current,
        error: err?.message || '多模型研究失败',
        synthesis: { loading: false, error: err?.message || '综合报告生成失败', text: '', profile: null },
      }))
    } finally {
      if (!controller.signal.aborted) setResearch((current) => ({ ...current, loading: false }))
    }
  }

  const researchReport = useMemo(() => {
    if (research.loading || !research.outputs.length) return null
    return buildResearchReportPayload({
      query: research.query,
      snapshotId: research.snapshotId,
      results: research.results,
      outputs: research.outputs,
      synthesis: research.synthesis,
    })
  }, [research])

  const handleExport = async (format) => {
    const payload = researchReport
    if (!payload) return
    setExporting(format)
    setExportError(null)
    try {
      if (format === 'md') exportMarkdown(payload)
      if (format === 'pdf') exportPdf(payload)
      if (format === 'docx') await exportDoc(payload)
    } catch (err) {
      setExportError(err?.message || '研究报告导出失败')
    } finally {
      setExporting('')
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
    researchAbortRef.current?.abort()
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

        {allowSummarize && (
          <section className="rp-models" aria-label="多模型研究配置">
            <div className="rp-models-head"><Sparkles size={14} color="var(--accent)" /> 选择独立研究模型</div>
            {availableProfiles.length > 0 && (
              <div className="rp-model-options">
                {availableProfiles.map((profile) => {
                  const checked = selectedProfileIds.includes(profile.id)
                  const disabled = research.loading || (checked
                    ? selectedProfileIds.length <= 2
                    : selectedProfileIds.length >= MAX_RESEARCH_PROFILES)
                  return (
                    <label key={profile.id} className="rp-model-option">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => setSelectedProfileIds((current) => toggleResearchProfileSelection(current, profile.id, availableProfiles.map((item) => item.id)))}
                      />
                      <span className="rp-model-copy">
                        <span>{profile.name || profile.id}</span>
                        <small>{profile.model}</small>
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
            <div className="rp-model-note">
              {!config
                ? '正在读取已配置模型…'
                : availableProfiles.length < 2
                  ? '多模型研究需要至少 2 个可用且不重复的模型配置。请前往「设置 → 模型与 API」添加并配置 API Key 或本地模型；不会复制同一模型冒充多模型。'
                  : `已选 ${selectedProfiles.length} 个模型；独立调用同时进行，每个调用最多 90 秒，随后由首个成功模型综合。`}
            </div>
          </section>
        )}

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

            <ResearchSourceTabs
              value={activeSource}
              onChange={setActiveSource}
              counts={counts}
              total={data.results.length}
              statusMap={statusMap}
              panelId={researchResultsPanelId}
            >

            {allowSummarize && data.results.length > 0 && (
              <div className="rp-resultline">
                <Btn
                  size="sm"
                  variant="subtle"
                  onClick={handleRunResearch}
                  disabled={research.loading || selectedProfiles.length < 2 || !data.snapshotId}
                  title={data.snapshotId ? '各模型独立使用同一份服务端证据，再显式综合分歧与限制' : '证据快照暂不可用；检索和附加上下文不受影响'}
                  icon={research.loading ? <Spinner size={12} /> : <Sparkles size={13} />}
                >
                  {research.loading ? '多模型研究与综合中…' : `用 ${selectedProfiles.length} 个模型独立研究并综合（${selectedResults.length || data.results.length} 条）`}
                </Btn>
                <span style={{ color: 'var(--ink-3)' }}>
                  {data.snapshotId ? '仅基于服务端快照；保留每个模型的输出与失败原因。' : '证据快照暂不可用；仍可检索和附加上下文。'}
                </span>
              </div>
            )}

            {research.error && (
              <div className="rp-error" role="alert">
                <AlertTriangle size={15} />
                <span>{research.error}</span>
              </div>
            )}
            {research.outputs.length > 0 && (
              <section className="rp-summary">
                <div className="rp-summary-head"><Layers size={14} color="var(--accent)" /> 独立模型输出</div>
                {research.outputs.map((record) => (
                  <article key={record.profile.id} className={`rp-model-output${record.status === 'error' ? ' is-error' : ''}`}>
                    <div className="rp-model-output-head">
                      <span>{record.profile.name}</span><small>{record.profile.model}</small>
                      <span className="ui-spacer" />
                      <span>{record.status === 'pending' ? '等待中' : record.status === 'complete' ? '已完成' : '失败'}</span>
                    </div>
                    {record.status === 'error' && (
                      <div className="rp-error"><AlertTriangle size={14} /><span>{record.error}</span></div>
                    )}
                    {record.text && <Markdown text={record.text} />}
                  </article>
                ))}
              </section>
            )}
            {research.synthesis.loading && (
              <div className="rp-resultline"><Spinner size={13} /> 正在比较独立输出并生成显式综合…</div>
            )}
            {research.synthesis.error && (
              <div className="rp-error" role="alert">
                <AlertTriangle size={15} /><span>综合失败：{research.synthesis.error}</span>
              </div>
            )}
            {research.synthesis.text && (
              <section className="rp-summary">
                <div className="rp-summary-head">
                  <Sparkles size={14} color="var(--accent)" /> 综合报告
                  <span className="ui-spacer" />
                  <small>{research.synthesis.profile?.name} · {research.synthesis.profile?.model}</small>
                </div>
                <Markdown text={research.synthesis.text} />
                <div className="rp-summary-note">
                  综合基于 {research.results.length} 条服务端绑定记录；明确比较分歧与证据限制。失败模型没有输出，不能视为同意或反对。
                </div>
              </section>
            )}
            {researchReport && (
              <div className="rp-export-actions">
                <span className="rp-model-note">导出实际报告（含独立输出、失败记录、综合与文献证据）</span>
                <Btn size="sm" variant="ghost" disabled={Boolean(exporting)} icon={<Download size={12} />} onClick={() => handleExport('md')}>Markdown</Btn>
                <Btn size="sm" variant="ghost" disabled={Boolean(exporting)} onClick={() => handleExport('pdf')}>PDF</Btn>
                <Btn size="sm" variant="ghost" disabled={Boolean(exporting)} onClick={() => handleExport('docx')}>DOCX</Btn>
              </div>
            )}
            {exportError && <div className="rp-error" role="alert"><AlertTriangle size={15} /><span>{exportError}</span></div>}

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
            </ResearchSourceTabs>
          </>
        )}
      </div>
    </Modal>
  )
}