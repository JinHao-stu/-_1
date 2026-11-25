import React, { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BookOpen, Brain, ClipboardPaste, Download, ExternalLink, FilePlus2, Link2, Loader2, Play, Send, StickyNote, Trash2, X,
} from 'lucide-react'
import { Btn, IconBtn } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { AnimatedList, BorderGlow, SplitText } from '../../components/bits/index.js'
import AgentAvatar from '../../components/AgentAvatar.jsx'
import { parseDocumentFile } from '../../lib/parse-file.js'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import {
  addTeamSourceApi, addTeamTaskApi, deleteTeamSourceApi, getTeamSourceApi, getTeamSources, readUrlApi,
} from '../../lib/api.js'

const TABS = [
  { key: 'link', label: '链接', icon: Link2 },
  { key: 'paste', label: '粘贴', icon: ClipboardPaste },
  { key: 'file', label: '文件', icon: FilePlus2 },
  { key: 'sources', label: '来源', icon: BookOpen },
]

function markdownFor(source) {
  const origin = source.fileName
    ? `用户上传的文件：${source.fileName}`
    : (source.url ? source.url : '用户粘贴的文本')
  return [
    `# ${source.title || '未命名资料'}`,
    '',
    `> 来源：${origin}`,
    `> 收录：${new Date().toLocaleString('zh-CN')}`,
    '',
    String(source.text || ''),
  ].join('\n')
}

function promptFor(source) {
  const body = String(source.text || '').slice(0, 4000)
  const origin = source.fileName
    ? `用户上传的文件：${source.fileName}`
    : (source.url ? source.url : '用户粘贴的文本')
  return [
    `请只基于下面的材料回答，并标出依据；材料里没有的内容明确写「材料未提供」，不要补充外部事实。`,
    `标题：${source.title || '未命名材料'}`,
    `来源：${origin}`,
    '材料正文：',
    body,
  ].join('\n')
}

export default function ResearchDesk({ open, team, member, onClose, onSend, onTasksChanged }) {
  const { addMemory, createNote, memory = [] } = useApp()
  const [toast, showToast] = useToast()
  const [tab, setTab] = useState('link')
  const [url, setUrl] = useState('')
  const [pasted, setPasted] = useState('')
  const [sources, setSources] = useState([])
  const [selected, setSelected] = useState(null)
  const [share, setShare] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return undefined
    let alive = true
    setError('')
    setSelected(null)
    getTeamSources(team.id)
      .then((data) => { if (alive) setSources(Array.isArray(data?.sources) ? data.sources.filter((s) => !s.memberId || s.memberId === member.id) : []) })
      .catch(() => { /* 来源库读取失败时仍可继续阅读 */ })
    return () => { alive = false }
  }, [open, team.id, member.id])

  if (!open) return null

  const refreshSources = async () => {
    const data = await getTeamSources(team.id)
    const list = Array.isArray(data?.sources) ? data.sources.filter((s) => !s.memberId || s.memberId === member.id) : []
    setSources(list)
    return list
  }

  const readLink = async () => {
    const target = url.trim()
    if (!target || busy) return
    setBusy('read')
    setError('')
    try {
      const data = await readUrlApi(target)
      const source = data?.source || {}
      setSelected({
        id: '',
        url: source.url || target,
        finalUrl: source.finalUrl || source.url || target,
        title: source.title || target.replace(/^https?:\/\//, '').slice(0, 80),
        text: source.text || '',
        chars: source.chars || String(source.text || '').length,
        fetchedAt: source.fetchedAt || '',
      })
      setTab('sources')
      showToast('已读取公开正文，可发给专家或收录到来源库')
    } catch (err) {
      setError(err.message || '读取网页失败')
    } finally {
      setBusy('')
    }
  }

  const collectPaste = async () => {
    const text = pasted.trim()
    if (!text || busy) return
    setBusy('paste')
    setError('')
    try {
      const firstLine = text.split('\n').map((line) => line.trim()).find(Boolean) || '粘贴材料'
      const data = await addTeamSourceApi(team.id, {
        memberId: share ? '' : member.id,
        title: firstLine.slice(0, 80),
        text,
      })
      setPasted('')
      await refreshSources()
      setSelected(data?.source || null)
      setTab('sources')
      showToast('已收录到来源库')
    } catch (err) {
      setError(err.message || '收录失败')
    } finally {
      setBusy('')
    }
  }

  const parseFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) return
    setBusy('file')
    setError('')
    try {
      const parsed = await parseDocumentFile(file)
      if (!parsed?.text) {
        setError('这个文件没有可提取的文字（图片型 PDF 请先做 OCR）。')
        return
      }
      setSelected({
        id: '',
        url: '',
        finalUrl: '',
        title: file.name.replace(/\.[^.]+$/, '').slice(0, 80) || '上传文件',
        fileName: file.name,
        origin: 'file',
        text: String(parsed.text).slice(0, 12000),
        chars: parsed.chars || String(parsed.text).length,
        fetchedAt: '',
      })
      setTab('sources')
      showToast('已解析文件，可收录、发给专家或生成任务')
    } catch (err) {
      setError(err.message || '文件解析失败')
    } finally {
      setBusy('')
    }
  }

  const collectSelected = async () => {
    if (!selected || selected.id || busy) return
    setBusy('save')
    try {
      const data = await addTeamSourceApi(team.id, {
        memberId: share ? '' : member.id,
        url: selected.url,
        title: selected.title,
        text: selected.text,
      })
      await refreshSources()
      setSelected(data?.source || null)
      showToast('已收录到来源库')
    } catch (err) {
      showToast(err.message || '收录失败', 'warn')
    } finally {
      setBusy('')
    }
  }

  const openSource = async (id) => {
    if (busy) return
    setBusy(id)
    try {
      const data = await getTeamSourceApi(team.id, id)
      setSelected(data?.source || null)
    } catch (err) {
      showToast(err.message || '来源读取失败', 'warn')
    } finally {
      setBusy('')
    }
  }

  const dropSource = async (id) => {
    if (busy) return
    setBusy(id)
    try {
      await deleteTeamSourceApi(team.id, id)
      await refreshSources()
      if (selected?.id === id) setSelected(null)
      showToast('来源已移除')
    } catch (err) {
      showToast(err.message || '移除失败', 'warn')
    } finally {
      setBusy('')
    }
  }

  const sendToMember = () => {
    if (!selected?.text) return
    onSend?.(promptFor(selected))
    showToast(`材料已放入与 ${member.name} 的输入框`)
    onClose?.()
  }

  const rememberSource = async () => {
    if (!selected?.text || busy) return
    setBusy('remember')
    try {
      await addMemory({
        kind: 'Fact',
        text: `材料《${selected.title || '未命名'}》：${String(selected.text).slice(0, 240)}`,
        source: selected.url ? `研究台 · ${selected.url}` : `研究台 · ${member.name}`,
        teamId: team.id,
        memberId: member.id,
      })
      showToast(`已记入 ${member.name} 的私有记忆`)
    } catch {
      showToast('记忆保存失败', 'warn')
    } finally {
      setBusy('')
    }
  }

  const createProbeTask = async () => {
    if (!selected?.text || busy) return
    setBusy('task')
    try {
      const data = await addTeamTaskApi(team.id, {
        memberId: member.id,
        text: `基于材料《${String(selected.title || '未命名').slice(0, 40)}》出 3 道验证题：先不给答案，等我提交后再逐题讲解。`,
      })
      onTasksChanged?.(Array.isArray(data?.tasks) ? data.tasks : [])
      showToast('已加入任务队列（待审批）')
    } catch (err) {
      showToast(err.message || '任务创建失败', 'warn')
    } finally {
      setBusy('')
    }
  }

  const saveAsNote = async () => {
    if (!selected?.text || busy) return
    setBusy('note')
    try {
      await createNote({
        title: `资料：${String(selected.title || '未命名').slice(0, 60)}`,
        folder: '团队资料',
        content: markdownFor(selected),
      })
      showToast('已保存到笔记 · 团队资料')
    } catch (err) {
      showToast(err.message || '保存笔记失败', 'warn')
    } finally {
      setBusy('')
    }
  }

  const exportMarkdown = () => {
    if (!selected?.text) return
    const blob = new Blob([markdownFor(selected)], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${String(selected.title || 'research-note').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)}.md`
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    showToast('已导出 Markdown')
  }

  const privateMemoryCount = (memory || []).filter((m) => m.memberId === member.id && (!m.teamId || m.teamId === team.id)).length
  const host = (() => {
    try { return new URL(selected?.finalUrl || selected?.url || '').hostname } catch { return '' }
  })()

  return (
    <AnimatePresence>
      <motion.button
        type="button"
        className="tc-desk-scrim"
        aria-label="关闭研究台"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
      />
      <motion.aside
        className="tc-desk"
        role="dialog"
        aria-label={`${member.name} 的研究台`}
        initial={{ x: 46, opacity: 0, scale: 0.985 }}
        animate={{ x: 0, opacity: 1, scale: 1 }}
        exit={{ x: 46, opacity: 0, scale: 0.985 }}
        transition={{ type: 'spring', stiffness: 340, damping: 34 }}
      >
        <header className="tc-desk-head">
          <AgentAvatar name={member.name} role={member.role} size={34} status="online" />
          <div className="tc-desk-title">
            <b>研究台</b>
            <small>{member.name} · 阅读、来源库与审批任务</small>
          </div>
          <IconBtn label="关闭研究台" onClick={onClose}><X size={14} /></IconBtn>
        </header>

        <div className="tc-desk-tabs" role="tablist" aria-label="研究台视图">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`tc-desk-tab${tab === key ? ' is-on' : ''}`}
              onClick={() => { setTab(key); if (key !== 'sources') setSelected(null) }}
            >
              <Icon size={11} /> {label}
              {key === 'sources' ? <span className="ui-mono">{sources.length}</span> : null}
            </button>
          ))}
        </div>

        {error ? <div className="tc-desk-error">{error}</div> : null}

        {tab !== 'sources' ? (
          <label className="tc-desk-share">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
            <span>收录后共享给全队（群聊专家都能检索）</span>
          </label>
        ) : null}

        <div className="tc-desk-body">
          {tab === 'link' ? (
            <section className="tc-desk-block">
              <label className="ui-field">
                <span className="ui-field-label">公开网页 / arXiv / DOI 链接</span>
                <input
                  className="ui-input"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://arxiv.org/abs/..."
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); readLink() } }}
                />
              </label>
              <Btn size="sm" variant="primary" disabled={!url.trim() || Boolean(busy)} icon={busy === 'read' ? <Loader2 size={11} className="tc-spin" /> : <BookOpen size={11} />} onClick={readLink}>
                {busy === 'read' ? '读取中…' : '读取正文'}
              </Btn>
              <p className="tc-desk-hint">只读取公网可访问的文本页面；私网、内网地址会被拒绝。读取后可发给专家、记入私有记忆或生成审批任务。</p>
            </section>
          ) : null}

          {tab === 'paste' ? (
            <section className="tc-desk-block">
              <label className="ui-field">
                <span className="ui-field-label">粘贴材料（讲义、摘要、审稿意见）</span>
                <textarea
                  className="ui-textarea"
                  rows={8}
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder="把材料正文贴到这里，第一行会作为标题。"
                />
              </label>
              <Btn size="sm" variant="primary" disabled={!pasted.trim() || Boolean(busy)} icon={<ClipboardPaste size={11} />} onClick={collectPaste}>
                {busy === 'paste' ? '收录中…' : '收录到来源库'}
              </Btn>
            </section>
          ) : null}

          {tab === 'file' ? (
            <section className="tc-desk-block">
              <div className="tc-desk-file">
                <FilePlus2 size={22} />
                <b>把讲义 / 论文 / 审稿意见拖进来</b>
                <small>支持 PDF、DOCX、PPTX、TXT、Markdown；解析在本地完成，不上传原文件。</small>
                <label className={`tc-desk-file-btn${busy === 'file' ? ' is-busy' : ''}`}>
                  {busy === 'file' ? <><Loader2 size={12} className="tc-spin" /> 解析中…</> : '选择文件'}
                  <input type="file" accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.csv,.json,.html" onChange={parseFile} disabled={Boolean(busy)} />
                </label>
              </div>
              <p className="tc-desk-hint">文件解析后会先进入预览，确认后再收录到这位专家的来源库；不会自动发给模型。</p>
            </section>
          ) : null}

          {tab === 'sources' ? (
            selected ? (
              <BorderGlow className="tc-desk-reader" color="rgba(188, 90, 126, 0.42)">
                <div className="tc-desk-reader-head">
                  <span className="ui-mono">SOURCE</span>
                  <button type="button" className="tc-desk-back" onClick={() => setSelected(null)}>返回列表</button>
                </div>
                <h3 className="tc-desk-reader-title"><SplitText text={selected.title || '未命名材料'} /></h3>
                <div className="tc-desk-meta">
                  {host ? <span className="ui-mono">{host}</span> : null}
                  <span className="ui-mono">{(selected.chars || selected.text?.length || 0).toLocaleString()} 字
                  {selected.id && selected.memberId === '' ? <span className="tc-shared-badge">全队共享</span> : null}</span>
                  {selected.url ? <a href={selected.finalUrl || selected.url} target="_blank" rel="noreferrer"><ExternalLink size={10} /> 原文</a> : <span className="ui-mono">{selected.fileName || '粘贴材料'}</span>}
                </div>
                <div className="tc-desk-text">{selected.text}</div>
                <div className="tc-desk-actions">
                  {selected.id ? (
                    <>
                      <Btn size="sm" variant="primary" icon={<Send size={11} />} onClick={sendToMember}>发给专家</Btn>
                      <Btn size="sm" variant="ghost" icon={<Brain size={11} />} disabled={Boolean(busy)} onClick={rememberSource}>{busy === 'remember' ? '记录中…' : '记入记忆'}</Btn>
                      <Btn size="sm" variant="ghost" icon={<Play size={11} />} disabled={Boolean(busy)} onClick={createProbeTask}>{busy === 'task' ? '创建中…' : '生成任务'}</Btn>
                      <IconBtn label="移除来源" onClick={() => dropSource(selected.id)}><Trash2 size={12} /></IconBtn>
                    </>
                  ) : (
                    <>
                      <Btn size="sm" variant="primary" icon={<BookOpen size={11} />} disabled={Boolean(busy)} onClick={collectSelected}>{busy === 'save' ? '收录中…' : '收录到来源库'}</Btn>
                      <Btn size="sm" variant="ghost" icon={<Send size={11} />} onClick={sendToMember}>直接发给专家</Btn>
                    </>
                  )}
                  {selected.text ? (
                    <>
                      <Btn size="sm" variant="ghost" icon={<StickyNote size={11} />} disabled={Boolean(busy)} onClick={saveAsNote}>{busy === 'note' ? '保存中…' : '存为笔记'}</Btn>
                      <IconBtn label="导出 Markdown" onClick={exportMarkdown}><Download size={12} /></IconBtn>
                    </>
                  ) : null}
                </div>
              </BorderGlow>
            ) : (
              <section className="tc-desk-block">
                <div className="tc-desk-list-head">
                  <span>这位专家的来源库</span>
                  <span className="ui-mono">{sources.length} 条 · 记忆 {privateMemoryCount}</span>
                </div>
                <AnimatedList
                  className="tc-desk-list"
                  items={sources.map((source) => ({
                    id: source.id,
                    content: (
                      <button type="button" className="tc-desk-source" onClick={() => openSource(source.id)} disabled={Boolean(busy)}>
                        <span className="tc-desk-source-title">{source.title || '未命名来源'}</span>
                        <span className="tc-desk-source-meta">
                          <span className="ui-mono">{(source.chars || 0).toLocaleString()} 字</span>
                          {source.memberId ? null : <span className="tc-shared-badge">共享</span>}
                          {source.url ? <span className="ui-mono">{source.url.replace(/^https?:\/\//, '').slice(0, 28)}…</span> : <span className="ui-mono">粘贴</span>}
                        </span>
                      </button>
                    ),
                  }))}
                />
                {!sources.length ? <div className="ui-muted">还没有来源。先读取一个链接，或粘贴一段材料。</div> : null}
              </section>
            )
          ) : null}
        </div>

        <footer className="tc-desk-foot">
          <span className="ui-mono">READ → REMEMBER → TASK → CHAT</span>
          <span className="tc-desk-foot-name">{member.name}</span>
        </footer>
      </motion.aside>
      <SwipeToast toast={toast} />
    </AnimatePresence>
  )
}