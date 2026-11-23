import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDownToLine, BookOpenCheck, Globe2, MessageSquareQuote, Search,
  Send, Sparkles, ThumbsDown, ThumbsUp, Trash2, UserRound,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useApp } from '../../lib/app-context.jsx'
import {
  deleteCommunityApi, getCommunity, importCommunityApi, publishCommunityApi, voteCommunityApi,
} from '../../lib/api.js'
import { useToast } from '../shared.js'
import '../../styles/community.css'

const SORTS = [{ id: 'top', label: '最有用' }, { id: 'new', label: '最新' }]

export default function CommunityView({ onNavigate }) {
  const { experiences, refreshExperiences, offline, cloud } = useApp()
  const [feed, setFeed] = useState({ posts: [], stats: { posts: 0, helpful: 0, imports: 0 } })
  const [sort, setSort] = useState('top')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [publishOpen, setPublishOpen] = useState(false)
  const [cardId, setCardId] = useState('')
  const [alias, setAlias] = useState(() => {
    try { return localStorage.getItem('coisle.communityAlias') || '' } catch { return '' }
  })
  const [publishing, setPublishing] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [toast, showToast] = useToast()

  const localCards = useMemo(
    () => (experiences || []).filter((c) => c.status !== 'seed' && c.source !== '官方种子'),
    [experiences],
  )

  const load = useCallback(async (nextSort = sort, nextQuery = query) => {
    if (offline) {
      setFeed({ posts: [], stats: { posts: 0, helpful: 0, imports: 0 } })
      setError('社区经验池需要连接服务端')
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const data = await getCommunity({ sort: nextSort, q: nextQuery })
      setFeed(data)
      setError('')
    } catch (err) {
      setError(err.message || '社区加载失败')
    } finally {
      setLoading(false)
    }
  }, [offline, sort, query])

  useEffect(() => { load(sort, query) }, [sort]) // eslint-disable-line react-hooks/exhaustive-deps

  const submitSearch = (e) => {
    e.preventDefault()
    load(sort, query)
  }

  const publish = async () => {
    if (!cardId) { showToast('先选一张本地经验卡', 'warn'); return }
    setPublishing(true)
    try {
      const name = alias.trim()
      if (name) { try { localStorage.setItem('coisle.communityAlias', name) } catch { /* ignore */ } }
      const result = await publishCommunityApi({ cardId, authorName: name || undefined })
      showToast(result.created ? '已发布到知识社区' : '已更新你在社区的这条经验', 'success')
      setPublishOpen(false)
      await load(sort, query)
    } catch (err) {
      showToast(err.message || '发布失败', 'warn')
    } finally {
      setPublishing(false)
    }
  }

  const vote = async (post, helpful) => {
    if (busyId) return
    setBusyId(post.id)
    try {
      const updated = await voteCommunityApi(post.id, helpful)
      setFeed((prev) => ({ ...prev, posts: prev.posts.map((p) => (p.id === updated.id ? updated : p)) }))
    } catch (err) {
      showToast(err.message || '反馈失败', 'warn')
    } finally {
      setBusyId('')
    }
  }

  const take = async (post) => {
    if (busyId) return
    setBusyId(post.id)
    try {
      const result = await importCommunityApi(post.id)
      await refreshExperiences()
      setFeed((prev) => ({
        ...prev,
        posts: prev.posts.map((p) => (p.id === post.id ? { ...p, imports: (p.imports || 0) + 1 } : p)),
        stats: { ...prev.stats, imports: (prev.stats?.imports || 0) + 1 },
      }))
      showToast(result.added ? '已导入到你的本地经验库' : '你的库里已有这张卡', result.added ? 'success' : 'info')
    } catch (err) {
      showToast(err.message || '导入失败', 'warn')
    } finally {
      setBusyId('')
    }
  }

  const remove = async () => {
    if (!deleteTarget) return
    try {
      await deleteCommunityApi(deleteTarget.id)
      setFeed((prev) => ({ ...prev, posts: prev.posts.filter((p) => p.id !== deleteTarget.id) }))
      setDeleteTarget(null)
      showToast('已从社区移除', 'success')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    }
  }

  return (
    <div className="cm-view">
      <header className="cm-hero glass">
        <div className="cm-hero-main">
          <div className="ui-mono cm-kicker"><Globe2 size={12} /> COMMUNITY KNOWLEDGE · 跨用户经验池</div>
          <h1 className="serif-display cm-title">把一个人的卡点，变成所有人的路标</h1>
          <p className="ui-muted">
            发布你验证过的经验卡，复用别人的解法。导入会落进你的本地经验库，投票与采用数跨设备累计。
            {offline ? ' · 当前离线，社区不可用' : cloud ? ' · 随 Qoder 账号同步' : ' · 本地服务模式'}
          </p>
        </div>
        <div className="cm-hero-side">
          <div className="ui-row">
            {onNavigate && <Btn variant="ghost" size="sm" onClick={() => onNavigate('commons')}>本地经验库</Btn>}
            <Btn variant="primary" size="sm" onClick={() => setPublishOpen(true)} disabled={offline} icon={<Send size={12} />}>分享经验</Btn>
          </div>
          <div className="cm-stats">
            <div><b>{feed.stats?.posts || 0}</b><span>条经验</span></div>
            <div><b>{feed.stats?.helpful || 0}</b><span>次有用</span></div>
            <div><b>{feed.stats?.imports || 0}</b><span>次采用</span></div>
          </div>
        </div>
      </header>

      <div className="cm-toolbar">
        <form className="cm-search" onSubmit={submitSearch}>
          <Search size={13} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索标题、领域、误解或解法…" />
          <Btn size="sm" variant="ghost" type="submit">搜索</Btn>
        </form>
        <div className="cm-sorts">
          {SORTS.map((s) => (
            <button key={s.id} type="button" className={`cm-sort${sort === s.id ? ' is-on' : ''}`} onClick={() => setSort(s.id)}>{s.label}</button>
          ))}
        </div>
      </div>

      {error && !loading && (
        <div className="cm-error glass">
          <span>{error}</span>
          <Btn size="sm" variant="ghost" onClick={() => load(sort, query)}>重试</Btn>
        </div>
      )}

      {loading ? (
        <div className="cm-loading"><Spinner size={18} /> 正在读取社区经验…</div>
      ) : feed.posts?.length ? (
        <div className="cm-feed">
          {feed.posts.map((post, i) => (
            <article key={post.id} className="cm-card glass" style={{ '--i': i }}>
              <div className="cm-card-top">
                <div className="cm-card-meta">
                  <Tag tone="info"><BookOpenCheck size={10} /> {post.domain || '未分类'}</Tag>
                  <span className="cm-author"><UserRound size={11} /> {post.author || '匿名研究者'} · {post.authorMark}</span>
                  {post.mine && <Tag tone="accent">我发布的</Tag>}
                </div>
                <div className="cm-votes">
                  <button type="button" className={`cm-vote${post.myVote === 1 ? ' is-on' : ''}`} onClick={() => vote(post, true)} disabled={post.mine || busyId === post.id} title="有用">
                    <ThumbsUp size={12} /> {post.helpful || 0}
                  </button>
                  <button type="button" className={`cm-vote is-down${post.myVote === -1 ? ' is-on' : ''}`} onClick={() => vote(post, false)} disabled={post.mine || busyId === post.id} title="没帮助">
                    <ThumbsDown size={12} /> {post.unhelpful || 0}
                  </button>
                </div>
              </div>
              <h3 className="cm-card-title serif-display">{post.title}</h3>
              {post.trigger && <p className="cm-line"><span>触发</span>{post.trigger}</p>}
              {post.misconception && <p className="cm-line"><span>误解</span>{post.misconception}</p>}
              <p className="cm-line is-solution"><span>解法</span>{post.solution}</p>
              {post.counterExample && <p className="cm-line"><span>反例</span>{post.counterExample}</p>}
              {post.boundary && <p className="cm-line"><span>边界</span>{post.boundary}</p>}
              <div className="cm-card-foot">
                <span className="ui-mono cm-license">{post.license || 'CC BY-SA 4.0'} · 已采用 {post.imports || 0} 次</span>
                <div className="ui-row">
                  {post.mine && <Btn size="sm" variant="ghost" onClick={() => setDeleteTarget(post)} icon={<Trash2 size={11} />}>撤回</Btn>}
                  <Btn size="sm" variant="subtle" onClick={() => take(post)} disabled={offline || busyId === post.id} icon={busyId === post.id ? <Spinner size={11} /> : <ArrowDownToLine size={11} />}>
                    {post.mine ? '再导入到本地' : '采用到本地'}
                  </Btn>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Globe2 size={20} />}
          title={query ? '没有匹配的经验' : '社区还很安静'}
          desc={query ? '换个关键词，或清空搜索看看全部经验。' : '把你的第一张经验卡分享出来：真实卡点 + 可执行解法 + 适用边界，比空泛的鸡汤更有用。'}
          actions={<Btn variant="ghost" onClick={() => (query ? (setQuery(''), load(sort, '')) : setPublishOpen(true))}>{query ? '清空搜索' : '分享第一张'}</Btn>}
        />
      )}

      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title="分享到知识社区"
        subtitle="只发布你选中的一张经验卡；发布前请确认没有个人信息。"
        width={640}
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setPublishOpen(false)}>取消</Btn>
            <Btn size="sm" variant="primary" onClick={publish} disabled={publishing || !cardId} icon={publishing ? <Spinner size={12} /> : <Sparkles size={12} />}>
              {publishing ? '发布中' : '发布'}
            </Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">署名（可留空）</span>
            <input className="ui-input" value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="例如：小林 · 统计系" maxLength={40} />
            <span className="ui-field-hint">只显示这个署名与脱敏标记，不公开账号 ID。</span>
          </div>
          <div className="ui-field">
            <span className="ui-field-label">选择本地经验卡</span>
            {localCards.length ? (
              <div className="cm-pick-list">
                {localCards.map((card) => (
                  <button key={card.id} type="button" className={`cm-pick${cardId === card.id ? ' is-on' : ''}`} onClick={() => setCardId(card.id)}>
                    <MessageSquareQuote size={14} />
                    <span>
                      <b>{card.title}</b>
                      <small>{card.domain || '未分类'} · {card.status === 'published' ? '已发布' : card.status || '候选'}</small>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="ui-muted">本地还没有可分享的经验卡，先去「经验」页新建一张。</div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="从社区撤回这条经验？"
        footer={(
          <>
            <Btn size="sm" variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Btn>
            <Btn size="sm" variant="danger" onClick={remove}><Trash2 size={12} /> 撤回</Btn>
          </>
        )}
      >
        <div className="ui-muted">{deleteTarget?.title}</div>
      </Modal>

      <SwipeToast toast={toast} />
    </div>
  )
}