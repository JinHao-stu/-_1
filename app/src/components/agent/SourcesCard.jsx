import React from 'react'
import { ExternalLink, Globe2 } from 'lucide-react'
import { Tag } from '../ui/ui.jsx'

// 来源卡片：标题 + 域名 + 链接 + 可核对摘要。所有链接在新标签页打开。
export default function SourcesCard({ data, compact = false }) {
  const results = Array.isArray(data?.results) ? data.results.filter((item) => item?.url) : []
  if (!results.length) return null
  const engine = data.engine === 'bing' ? 'Bing' : data.engine === 'baidu' ? '百度' : data.engine === 'duckduckgo' ? 'DuckDuckGo' : data.engine === 'web' || !data.engine ? '联网' : data.engine
  const at = data.at ? new Date(data.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
  return (
    <section className={`agent-sources${compact ? ' is-compact' : ''}`} aria-label="联网来源">
      <header className="agent-sources-head">
        <span className="ui-row" style={{ gap: 6 }}>
          <Globe2 size={13} />
          <b>联网来源</b>
        </span>
        <span className="agent-sources-meta ui-mono">{engine}{at ? ` · ${at}` : ''} · {results.length} 条</span>
      </header>
      <ol className="agent-source-list">
        {results.slice(0, 6).map((item, index) => (
          <li key={`${item.url}-${index}`} className="agent-source-item">
            <a className="agent-source-title" href={item.url} target="_blank" rel="noreferrer noopener">
              <span className="agent-source-index">W{index + 1}</span>
              <span>{item.title || item.url}</span>
              <ExternalLink size={11} />
            </a>
            <div className="agent-source-meta">
              <Tag tone="outline">{item.domain || (() => { try { return new URL(item.url).hostname.replace(/^www\./, '') } catch { return '网页' } })()}</Tag>
              {item.snippet ? <span className="agent-source-snippet">{item.snippet}</span> : null}
            </div>
          </li>
        ))}
      </ol>
      <div className="agent-sources-note">来源是实时检索结果，不代表已做全文核验；引用时请保留链接。</div>
    </section>
  )
}