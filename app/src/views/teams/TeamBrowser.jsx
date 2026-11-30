import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Bot, ExternalLink, Globe2, Link2, Loader2, RefreshCw,
  Send, Square, UserRound, X,
} from 'lucide-react'
import { teamBrowserApi } from '../../lib/api.js'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import BloubAvatar from '../../components/BloubAvatar.jsx'
import './team-browser.css'

// 每个 Bot 的内置浏览器。和全站 BrowserView 分开：这里只做「查资料 → 读页 → 带来源回群聊」，
// 不接管全局标签页/收藏。交互参考 Tabbit / Orbit 的 agent browser：
// - Bot 自己的会话（每个成员独立 tabs/history/检索记录）
// - 用户随时点「接管」切到可交互网页；点「跟随 Bot」回到阅读模式
// - 读到的正文可以一键入库成团队来源，并把标题 + 链接 + 摘要发回群聊
const EMPTY_SESSION = { query: '', results: [], page: null, mode: 'reader', history: [], error: '' }

function hostOf(url) {
  try { return new URL(url).host } catch { return '' }
}

function timeOf(value) {
  const time = Date.parse(value || '')
  if (!Number.isFinite(time)) return ''
  return new Date(time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function isEmbeddable(url) {
  try {
    const target = new URL(String(url || ''))
    return /^https?:$/.test(target.protocol) && target.origin !== window.location.origin
  } catch {
    return false
  }
}

export default function TeamBrowser({ team, members = [], activeMemberId = '', activity = [], focusSignal = null, onSendToChat, onToast, onClose }) {
  const bots = useMemo(() => members.slice(0, 6), [members])
  const firstBot = activeMemberId && (members.some((member) => member.id === activeMemberId) ? activeMemberId : '')
    || members[0]?.id || ''
  const [botId, setBotId] = useState(firstBot)
  const [sessions, setSessions] = useState({})
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState('')
  const controller = useRef(null)
  const followRef = useRef(true)
  const session = sessions[botId] || EMPTY_SESSION

  useEffect(() => () => { controller.current?.abort() }, [])
  useEffect(() => {
    if (activeMemberId && members.some((member) => member.id === activeMemberId) && activeMemberId !== botId) {
      setBotId(activeMemberId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMemberId])

  const patch = (next) => {
    setSessions((current) => ({ ...current, [botId]: { ...(current[botId] || EMPTY_SESSION), ...next } }))
  }
  const flash = (message) => {
    setToast(message)
    onToast?.(message, 'info')
    setTimeout(() => setToast(''), 2400)
  }

  const bot = members.find((member) => member.id === botId) || null
  const botName = bot?.name || (botId === 'supervisor' ? '大总管' : 'Bot')

  const run = async (payload, key) => {
    controller.current?.abort()
    const local = new AbortController()
    controller.current = local
    setBusy(key)
    patch({ error: '' })
    try {
      const data = await teamBrowserApi(team.id, { ...payload, memberId: botId }, { signal: local.signal })
      return data
    } catch (error) {
      if (error?.name === 'AbortError') return null
      patch({ error: error?.message || '浏览器请求失败' })
      flash(error?.message || '浏览器请求失败')
      return null
    } finally {
      if (controller.current === local) controller.current = null
      setBusy('')
    }
  }

  const search = async (override = '') => {
    const query = String(override || session.query || '').trim()
    if (!query) { flash('先输入要找的资料'); return }
    const data = await run({ action: 'search', query, limit: 6 }, 'search')
    if (!data) return
    patch({
      query,
      results: Array.isArray(data.results) ? data.results : [],
      error: data.results?.length ? '' : '没有检索到结果；可以换关键词或直接粘贴网址。',
    })
  }

  useEffect(() => {
    if (!focusSignal?.query) return
    patch({ query: focusSignal.query })
    if (focusSignal.auto !== false) search(focusSignal.query)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSignal?.id])

  const openPage = async (item) => {
    const url = String(item?.url || '').trim()
    if (!url) return
    const data = await run({ action: 'read', url }, 'read')
    if (!data) return
    patch({
      page: {
        title: data.title || item?.title || url,
        url: data.url || url,
        domain: data.domain || hostOf(data.url || url),
        text: data.text || '',
        snippet: item?.snippet || '',
      },
      mode: 'reader',
      history: [url, ...session.history.filter((entry) => entry !== url)].slice(0, 12),
    })
    followRef.current = true
  }

  const openUrl = () => {
    const raw = String(session.query || '').trim()
    if (!raw) return
    if (/^https?:\/\//i.test(raw)) openPage({ url: raw, title: raw })
    else search(raw)
  }

  const bringBack = async () => {
    if (!session.page) { flash('先读一页，再带回群聊'); return }
    const data = await run({
      action: 'save',
      url: session.page.url,
      title: session.page.title,
      text: session.page.text.slice(0, 8000),
    }, 'save')
    if (!data) return
    const excerpt = String(session.page.text || session.page.snippet || '').replace(/\s+/g, ' ').slice(0, 900)
    const mention = botId === 'supervisor' ? '大总管' : `@${botName}`
    onSendToChat?.([
      `${mention} 这是我在你的浏览器里查到的来源，请读完再回答，并保留标题与链接：`,
      `- 标题：${session.page.title}`,
      `- 链接：${session.page.url}`,
      `- 域名：${session.page.domain || hostOf(session.page.url)}`,
      '',
      excerpt ? `正文摘录：${excerpt}` : '（只拿到链接，正文读取失败或为空；引用时写「缺乏依据」）',
    ].join('\n'), { memberId: botId })
    flash('已入库并填入群聊输入框，确认后发送')
  }

  const stop = () => {
    controller.current?.abort()
    controller.current = null
    setBusy('')
    flash('已停止当前读取')
  }

  const takeOver = () => patch({ mode: session.mode === 'embed' ? 'reader' : 'embed' })

  const activityRows = useMemo(() => (Array.isArray(activity) ? activity : []).slice(0, 8), [activity])

  return (
    <section className="tgb" aria-label="团队内置浏览器">
      <header className="tgb-head">
        <div>
          <span className="tgb-kicker">BOT BROWSER · 每个 Bot 独立</span>
          <h3>查资料 → 读页 → 带来源回群聊</h3>
        </div>
        {onClose ? <button type="button" className="tgb-icon" onClick={onClose} aria-label="关闭浏览器"><X size={13} /></button> : null}
      </header>

      <div className="tgb-bots" role="tablist" aria-label="选择 Bot 的浏览器">
        {bots.map((member) => (
          <button
            key={member.id}
            type="button"
            role="tab"
            aria-selected={botId === member.id}
            className={`tgb-bot${botId === member.id ? ' is-on' : ''}`}
            onClick={() => setBotId(member.id)}
            title={`${member.name} 的浏览器 · ${(sessions[member.id]?.history || []).length} 条历史`}
          >
            <AgentAvatar name={member.name} role={member.role} size={18} />
            <span>{member.name}</span>
          </button>
        ))}
        {!bots.length ? <span className="tgb-muted">这个团队还没有可用的 Bot。</span> : null}
      </div>

      <div className="tgb-bar">
        <span className="tgb-bot-mark">
          {bot ? <AgentAvatar name={bot.name} role={bot.role} size={20} /> : <BloubAvatar size={20} state="idle" label="Bot" />}
        </span>
        <input
          value={session.query}
          onChange={(event) => patch({ query: event.target.value })}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); openUrl() } }}
          placeholder={`为 ${botName} 搜索资料，或粘贴 https:// 链接`}
          aria-label="搜索资料或输入网址"
        />
        {busy ? (
          <button type="button" className="tgb-go is-stop" onClick={stop} title="停止"><Square size={11} /></button>
        ) : (
          <button type="button" className="tgb-go" onClick={openUrl} title="开始检索"><ArrowRight size={12} /></button>
        )}
      </div>

      <div className="tgb-meta">
        <span><Bot size={10} /> {botName} 的独立会话</span>
        <span className="tgb-muted">{session.history.length} 条历史</span>
        <button type="button" className={`tgb-chip${session.mode === 'embed' ? ' is-on' : ''}`} onClick={takeOver} title="在可交互网页与阅读模式之间切换">
          {session.mode === 'embed' ? <BookOpen size={10} /> : <UserRound size={10} />}
          {session.mode === 'embed' ? '回到阅读' : '用户接管'}
        </button>
        <button type="button" className="tgb-chip" onClick={() => { patch(EMPTY_SESSION); flash('已清空这个 Bot 的浏览会话') }} title="清空当前 Bot 的浏览记录">
          <RefreshCw size={10} /> 清空
        </button>
      </div>

      {session.error ? <div className="tgb-note is-warn" role="status">{session.error}</div> : null}
      {busy ? <div className="tgb-note"><Loader2 size={11} className="ui-spin" /> {busy === 'search' ? '正在检索…' : busy === 'read' ? '正在读取正文…' : '正在入库…'}</div> : null}

      <div className="tgb-body">
        {session.mode === 'embed' && session.page && isEmbeddable(session.page.url) ? (
          <div className="tgb-embed">
            <div className="tgb-embed-bar">
              <span className="ui-mono" title={session.page.url}>{session.page.domain || hostOf(session.page.url)}</span>
              <a href={session.page.url} target="_blank" rel="noreferrer">系统浏览器 <ExternalLink size={10} /></a>
            </div>
            <iframe title={session.page.title} src={session.page.url} sandbox="allow-scripts allow-forms allow-popups" referrerPolicy="no-referrer" />
            <p className="tgb-muted">有些站点禁止内嵌；加载失败时切回阅读模式，或用系统浏览器接管。</p>
          </div>
        ) : session.page ? (
          <article className="tgb-page">
            <div className="tgb-page-head">
              <div>
                <h4>{session.page.title}</h4>
                <span className="ui-mono" title={session.page.url}>{session.page.domain || hostOf(session.page.url)}</span>
              </div>
              <div className="tgb-page-actions">
                <button type="button" className="tgb-chip" onClick={() => openPage({ url: session.page.url, title: session.page.title })} disabled={Boolean(busy)}><RefreshCw size={10} /> 重读</button>
                <a className="tgb-chip" href={session.page.url} target="_blank" rel="noreferrer"><ExternalLink size={10} /> 原文</a>
                <button type="button" className="tgb-chip is-primary" onClick={bringBack} disabled={Boolean(busy)}><Send size={10} /> 带回群聊</button>
              </div>
            </div>
            <div className="tgb-reader">{session.page.text || '（服务端没有读到正文；只能引用标题与链接，不要编造正文。）'}</div>
          </article>
        ) : session.results.length ? (
          <div className="tgb-results">
            {session.results.map((item) => (
              <button key={item.url} type="button" className="tgb-result" onClick={() => openPage(item)}>
                <span className="tgb-result-icon"><Globe2 size={12} /></span>
                <span className="tgb-result-copy">
                  <b>{item.title || item.url}</b>
                  <small>{item.snippet || item.domain || hostOf(item.url)}</small>
                  <em className="ui-mono">{item.domain || hostOf(item.url)}</em>
                </span>
                <Link2 size={11} />
              </button>
            ))}
          </div>
        ) : (
          <div className="tgb-empty">
            <Globe2 size={20} />
            <b>{botName} 的浏览器还没有打开页面</b>
            <p>输入关键词检索，或粘贴链接。检索、读页都由这个 Bot 的会话发起；读完后点「带回群聊」把来源交给团队。</p>
          </div>
        )}

        {activityRows.length ? (
          <div className="tgb-activity">
            <div className="tgb-activity-head"><span>Bot 最近检索</span><span>{activityRows.length}</span></div>
            {activityRows.map((item, index) => (
              <div key={`${item.name}_${index}`} className="tgb-act">
                <span className="tgb-act-head">
                  <b>{item.name || 'Bot'}</b>
                  <small>{item.tool === 'search_literature' ? '文献检索' : item.tool === 'read_web' ? '读页' : '网页检索'} · {item.query || ''} · {item.hits || 0} 条 · {timeOf(item.at)}</small>
                </span>
                {(item.sources || []).slice(0, 3).map((source) => (
                  source.url ? (
                    <button key={source.url} type="button" className="tgb-act-source" onClick={() => openPage(source)} title={source.url}>
                      <Link2 size={9} /> {source.title || source.url}
                    </button>
                  ) : null
                ))}
              </div>
            ))}
          </div>
        ) : null}

        {session.history.length ? (
          <div className="tgb-history">
            <span>最近打开</span>
            {session.history.slice(0, 5).map((url) => (
              <button key={url} type="button" onClick={() => openPage({ url, title: url })} title={url}>
                <ArrowLeft size={9} /> {hostOf(url) || url.slice(0, 28)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {toast ? <div className="tgb-toast" role="status">{toast}</div> : null}
    </section>
  )
}