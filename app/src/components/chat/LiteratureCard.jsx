import React, { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { BookOpen, ExternalLink, Layers, RefreshCw, Save, Search } from 'lucide-react'
import { formatAuthors, formatYear, sourceMeta } from '../../lib/research.js'

function SourceTags({ sources }) {
  const list = Array.isArray(sources) ? sources : []
  if (!list.length) return null
  return (
    <span className="lit-sources">
      {list.slice(0, 4).map((key) => {
        const meta = sourceMeta(key)
        return <span key={key} className="lit-source" style={{ color: meta.color }}>{meta.short}</span>
      })}
    </span>
  )
}

// 对话内嵌的紧凑文献卡：只展示多库真实返回的元数据/摘要，不做全文核验声称。
export default function LiteratureCard({
  tool,
  onExpand,
  onSave,
  onAttach,
  onRetry,
  className = '',
}) {
  const reduce = useReducedMotion()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [attached, setAttached] = useState(false)
  const [actionError, setActionError] = useState('')

  const query = tool?.query || ''
  const results = Array.isArray(tool?.results) ? tool.results : []
  const loading = Boolean(tool?.loading)
  const error = tool?.error || ''

  const handleSave = async () => {
    if (!onSave || !results.length || saving) return
    setSaving(true)
    setActionError('')
    try {
      await onSave(results, query)
      setSaved(true)
    } catch (err) {
      setActionError(err?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleAttach = async () => {
    if (!onAttach || !results.length) return
    try {
      await onAttach(results, query)
      setAttached(true)
    } catch (err) {
      setActionError(err?.message || '加入失败')
    }
  }

  return (
    <motion.section
      className={`lit-card ${className}`.trim()}
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      aria-label="文献检索"
    >
      <header className="lit-head">
        <span className="lit-kicker"><BookOpen size={13} /> 文献检索</span>
        <span className="lit-query" title={query}>{query || '未命名检索'}</span>
        <span className="lit-spacer" />
        {results.length ? <span className="ui-mono">{results.length} 条</span> : null}
        <button type="button" className="lit-link" onClick={() => onExpand?.(query)}>
          <Search size={11} /> 查看全部
        </button>
      </header>

      {loading ? (
        <div className="lit-state">
          <span className="lit-loading-dots" aria-hidden="true"><i /><i /><i /></span>
          正在并行检索 Crossref / OpenAlex / Semantic Scholar / arXiv…
        </div>
      ) : error ? (
        <div className="lit-state is-error">
          <span>{error}</span>
          {onRetry ? (
            <button type="button" className="lit-link" onClick={() => onRetry(query)}>
              <RefreshCw size={11} /> 重试
            </button>
          ) : null}
        </div>
      ) : !results.length ? (
        <div className="lit-state">没有检索到可用结果。可以换个更具体的检索词，或打开完整面板调整来源。</div>
      ) : (
        <ol className="lit-results">
          {results.slice(0, 5).map((item, index) => {
            const href = item.url || (item.doi ? `https://doi.org/${item.doi}` : '')
            return (
              <li key={item.id || item.doi || item.title || index} className="lit-result">
                <span className="lit-result-index" aria-hidden="true">{index + 1}</span>
                <span className="lit-result-main">
                  <span className="lit-result-title">
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer noopener">{item.title || '未命名文献'} <ExternalLink size={10} /></a>
                    ) : (item.title || '未命名文献')}
                  </span>
                  <span className="lit-result-meta">
                    {formatAuthors(item.authors, 2)} · {formatYear(item)} · {item.venue || '来源未知'}
                    {item.doi ? <span className="ui-mono"> · DOI {item.doi}</span> : null}
                    <SourceTags sources={item.sources} />
                  </span>
                </span>
              </li>
            )
          })}
        </ol>
      )}

      {actionError ? <div className="lit-action-error">{actionError}</div> : null}

      {results.length > 0 && (
        <footer className="lit-foot">
          <span className="lit-foot-note">L1/L2 均为元数据或公开摘要，未做全文核验。</span>
          <span className="lit-spacer" />
          <button type="button" className="lit-action" onClick={handleSave} disabled={saving || saved}>
            <Save size={12} /> {saved ? '已保存' : saving ? '保存中…' : '保存到笔记库'}
          </button>
          <button type="button" className="lit-action is-primary" onClick={handleAttach} disabled={attached}>
            <Layers size={12} /> {attached ? '已加入' : '加入上下文'}
          </button>
        </footer>
      )}
    </motion.section>
  )
}