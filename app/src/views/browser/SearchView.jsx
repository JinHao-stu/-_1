import React, { useMemo, useState } from 'react'
import {
  ArrowUpRight, BookOpen, Clock3, ExternalLink, Globe2, Loader2, Pause, Play, Search, ShieldAlert,
  Sparkles, Square, Star, Trash2, Wand2,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import { hostOf } from '../../lib/browser.js'

const SUGGESTIONS = [
  'Transformer 注意力机制 是什么',
  '间隔复习 最新研究',
  '经济学 边际效用 直观解释',
  '如何读懂一篇论文的摘要',
]

export function SearchHome({ query = '', favorites = [], onOpenFavorite, onQuery, onAi, aiBusy }) {
  const [draft, setDraft] = useState(query)
  return (
    <div className="browser-search-home">
      <div className="browser-search-hero">
        <span className="browser-search-mark"><Search size={22} /></span>
        <div className="ui-mono browser-search-kicker">SEARCH · 站内搜索</div>
        <h2 className="serif-display">直接说你想找什么</h2>
        <p>地址栏不用先想网址。输入一句话，结果留在 COISLE 里；点开用阅读模式或官方播放器，不让第三方脚本在我们页面里跑。</p>
        <form
          className="browser-search-form"
          onSubmit={(event) => { event.preventDefault(); if (draft.trim()) onQuery?.(draft.trim()) }}
        >
          <Search size={14} />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="例如：为什么梯度下降会震荡？"
            aria-label="站内搜索"
            autoCapitalize="off"
            spellCheck={false}
          />
          <button type="submit" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!draft.trim()}>搜索</button>
          <button
            type="button"
            className="browser-search-ai-btn"
            onClick={() => draft.trim() && onAi?.(draft.trim())}
            disabled={!draft.trim() || aiBusy}
            title="AI 先给计划，再检索、读 1–2 页并给带来源的摘要"
          >
            {aiBusy ? <Loader2 size={13} className="ui-spin" /> : <Wand2 size={13} />} AI 浏览
          </button>
        </form>
        <div className="browser-search-chips">
          {SUGGESTIONS.map((item) => (
            <button key={item} type="button" onClick={() => onQuery?.(item)}>{item}</button>
          ))}
        </div>
      </div>
      {favorites.length ? (
        <div className="browser-search-favs">
          <div className="ui-mono browser-search-favs-head"><Star size={11} /> 收藏</div>
          <div className="browser-search-fav-list">
            {favorites.map((item) => (
              <button key={item.url} type="button" onClick={() => onOpenFavorite?.(item.url)}>
                <span><b>{item.title}</b><em>{item.host}</em></span>
                <ExternalLink size={11} />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="browser-search-rules">
        <span><Globe2 size={12} /> 结果不跳外部搜索引擎</span>
        <span><BookOpen size={12} /> 点开：阅读模式 / 官方播放器</span>
        <span><Sparkles size={12} /> AI 浏览：计划 → 检索 → 读 1–2 页 → 带来源摘要</span>
      </div>
    </div>
  )
}

export function SearchSkeleton() {
  return (
    <div className="browser-search-list" aria-live="polite" aria-busy="true">
      {[0, 1, 2, 3].map((index) => (
        <div className="browser-search-card is-skeleton" key={index}>
          <div className="browser-skeleton-bar is-short" />
          <div className="browser-skeleton-bar" />
          <div className="browser-skeleton-bar" />
        </div>
      ))}
    </div>
  )
}

export function SearchResults({
  query, search, onOpen, onReadOne, aiState, onAi, onRetry, aiBusy,
}) {
  const results = Array.isArray(search?.results) ? search.results : []
  const loading = search?.loading
  const error = search?.error
  return (
    <div className="browser-search-page">
      <header className="browser-search-head">
        <div>
          <div className="ui-mono browser-search-kicker">SEARCH · 站内结果</div>
          <h2 className="serif-display">「{query}」</h2>
          <div className="browser-search-meta">
            {loading ? <span><Loader2 size={11} className="ui-spin" /> 正在检索…</span> : null}
            {!loading && error ? <span className="is-warn"><ShieldAlert size={11} /> 检索失败</span> : null}
            {!loading && !error ? <span>{results.length} 条结果{search?.engine ? ` · ${search.engine}` : ''}</span> : null}
            {search?.at ? <span className="ui-mono">{new Date(search.at).toLocaleTimeString('zh-CN', { hour12: false })}</span> : null}
          </div>
        </div>
        <div className="browser-search-head-actions">
          <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={() => onAi?.(query)} disabled={aiBusy}>
            {aiBusy ? <Loader2 size={12} className="ui-spin" /> : <Wand2 size={12} />} AI 浏览
          </button>
          <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onRetry} disabled={loading}>重新搜索</button>
        </div>
      </header>

      {aiState?.active || aiState?.summary ? (
        <AiBrowseInline ai={aiState} onOpenSource={onOpen} />
      ) : null}

      {loading ? <SearchSkeleton /> : null}

      {!loading && error ? (
        <div className="browser-search-error">
          <ShieldAlert size={18} />
          <b>这次没有搜到可用结果</b>
          <p>{error}</p>
          <div className="ui-row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={onRetry}>重试</button>
          </div>
          <p className="ui-muted">检索走服务端 360 / 百度 / Bing / DuckDuckGo 多通道；全部失败时会明确告诉你原因，不会拿空结果冒充成功。</p>
        </div>
      ) : null}

      {!loading && !error ? (
        <>
          {results.length ? (
            <div className="browser-search-list">
              {results.map((item, index) => (
                <article className="browser-search-card" key={`${item.url}-${index}`}>
                  <div className="browser-search-card-top">
                    <span className="browser-search-rank">{String(index + 1).padStart(2, '0')}</span>
                    <button type="button" className="browser-search-domain" onClick={() => onOpen?.(item.url)}>
                      {hostOf(item.url) || '网页'} <ArrowUpRight size={10} />
                    </button>
                    {item.engine ? <span className="browser-chip">{item.engine}</span> : null}
                  </div>
                  <button type="button" className="browser-search-title" onClick={() => onOpen?.(item.url)}>
                    {item.title || item.url}
                  </button>
                  <p className="browser-search-snippet">{item.snippet || '（没有摘要，点开由服务端读正文）'}</p>
                  <div className="browser-search-card-actions">
                    <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onOpen?.(item.url)}>
                      <BookOpen size={11} /> 阅读模式打开
                    </button>
                    <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onOpen?.(item.url, { embed: true })}>
                      <Globe2 size={11} /> 尝试内嵌
                    </button>
                    <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => onReadOne?.(item)}>
                      <Sparkles size={11} /> AI 只读这一页
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="browser-search-error is-soft">
              <Search size={18} />
              <b>没有匹配的结果</b>
              <p>换一个更具体的说法，或加上作者、年份、教材名。也可以直接用 AI 浏览，让它先给检索计划。</p>
            </div>
          )}
          <p className="browser-search-foot">
            结果来自服务端公开检索；点开后会先尝试内嵌，站点用 X-Frame-Options/CSP 拒绝时自动切到阅读模式。AI 只依据读到的正文回答。
          </p>
        </>
      ) : null}
    </div>
  )
}

export function AiBrowseInline({ ai, onOpenSource }) {
  const plan = ai?.plan?.steps || []
  const sources = useMemo(() => (Array.isArray(ai?.sources) ? ai.sources : []), [ai?.sources])
  if (!ai) return null
  return (
    <section className={`browser-ai-card is-${ai.phase || 'idle'}`} aria-label="AI 浏览">
      <header className="browser-ai-card-head">
        <div>
          <div className="ui-mono"><Wand2 size={11} /> AI BROWSE · 计划</div>
          <b>{ai.phaseLabel || '准备中'}</b>
        </div>
        {ai.takeover ? <span className="browser-chip is-warn"><Pause size={10} /> 已接管</span> : null}
      </header>
      <ol className="browser-ai-plan">
        {plan.map((step) => (
          <li key={step.id} className={`is-${step.status}`}>
            <span className="browser-ai-plan-dot" aria-hidden="true" />
            <span>{step.label}</span>
            {step.status === 'running' ? <Loader2 size={11} className="ui-spin" /> : null}
          </li>
        ))}
      </ol>
      {ai.pages?.length ? (
        <div className="browser-ai-read">
          <span className="ui-mono">已读</span>
          {ai.pages.map((page) => (
            <button key={page.index} type="button" onClick={() => onOpenSource?.(page.url)}>
              {page.index}. {page.title || hostOf(page.url) || page.url}
            </button>
          ))}
        </div>
      ) : null}
      {ai.summary ? (
        <div className="browser-ai-summary">
          <Markdown text={ai.summary} />
        </div>
      ) : null}
      {ai.error ? <p className="browser-ai-error"><ShieldAlert size={12} /> {ai.error}</p> : null}
      {sources.length ? (
        <div className="browser-ai-sources">
          <span className="ui-mono">来源</span>
          {sources.map((item) => (
            <button key={`${item.index}-${item.url}`} type="button" onClick={() => onOpenSource?.(item.url)}>
              <b>[{item.index}]</b> {item.title || hostOf(item.url) || item.url}
              <em>{hostOf(item.url)}</em>
            </button>
          ))}
        </div>
      ) : null}
      {ai.phase === 'done' && !ai.takeover ? <p className="browser-ai-foot">摘要只依据上面列出的已读页面；没读到的结果不会写成结论。</p> : null}
    </section>
  )
}

export function AiBrowseBar({
  ai, onTakeover, onResume, onStop, onReadCurrent, onToggleDetail, onOpenSearchTab, onOpenSource,
}) {
  if (!ai?.active) return null
  const busy = ['planning', 'searching', 'reading', 'summarizing', 'single'].includes(ai.phase)
  return (
    <div className={`browser-ai-bar is-${ai.phase || 'idle'}${ai.takeover ? ' is-takeover' : ''}`} role="status" aria-live="polite">
      <span className="browser-ai-bar-mark" aria-hidden="true">
        {busy ? <Loader2 size={13} className="ui-spin" /> : ai.takeover ? <Pause size={13} /> : <Sparkles size={13} />}
      </span>
      <div className="browser-ai-bar-copy">
        <b>{ai.phaseLabel || 'AI 浏览'}</b>
        <span>{ai.notice || 'AI 先给计划，再检索、读 1–2 页；你可以随时接管。'}</span>
      </div>
      <div className="browser-ai-bar-actions">
        <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onToggleDetail}>
          {ai.showDetail ? '收起详情' : '计划 / 摘要'}
        </button>
        <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onOpenSearchTab}>回到结果页</button>
        {ai.takeover ? (
          <>
            <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={onReadCurrent}><BookOpen size={11} /> 让它读当前页</button>
            <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" onClick={onResume}><Play size={11} /> 继续 AI 浏览</button>
          </>
        ) : busy ? (
          <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={onTakeover}><Pause size={11} /> 接管 / 暂停</button>
        ) : (
          <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={onStop}><Square size={10} /> 结束</button>
        )}
      </div>
      {ai.showDetail ? (
        <div className="browser-ai-bar-detail">
          <AiBrowseInline ai={ai} onOpenSource={onOpenSource} />
        </div>
      ) : null}
    </div>
  )
}

export function HistoryPanel({ history = [], onOpen, onClear }) {
  return (
    <div className="browser-history-panel">
      <div className="browser-fav-pop-head"><Clock3 size={11} /> 历史 · {history.length}</div>
      {history.length ? (
        <div className="browser-history-list">
          {history.map((item) => (
            <div className="browser-history-row" key={`${item.url}-${item.at}`}>
              <button type="button" className="browser-history-open" onClick={() => onOpen(item.url)}>
                <b>{item.title || item.host}</b>
                <em>{item.host} · {item.at ? new Date(item.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</em>
              </button>
            </div>
          ))}
          <button type="button" className="browser-history-clear" onClick={onClear}><Trash2 size={11} /> 清空历史</button>
        </div>
      ) : (
        <p className="browser-fav-empty">还没有浏览记录。打开网页或搜索结果后会记录在这里。</p>
      )}
    </div>
  )
}