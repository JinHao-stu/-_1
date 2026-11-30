import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  Bold, ChevronDown, ChevronRight, Code2, Compass, Download, FilePlus2, FileText, Folder, FolderClosed,
  FolderOpen, GitBranch, Heading2, Import, Italic, Layers, Link2, Maximize2, MessageSquare, Minimize2, Network, Plus, RefreshCw,
  Search, Star, StickyNote, Trash2, Wand2, X,
} from 'lucide-react'
import ReactMarkdown from '../../lib/markdown.jsx'
import GraphView from './GraphView.jsx'
import SessionOrigin from '../../components/SessionOrigin.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { Btn, EmptyState, IconBtn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import PillNav from '../../components/bits/comp/PillNav.jsx'
import { readFavorites, toggleFavorite } from '../../lib/favorites.js'
import BorderGlow from '../../components/bits/comp/BorderGlow.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { runJsonTask, normalizeFlashcards } from '../../lib/ai.js'
import './vault-branch.css'
import { revealPath } from '../../lib/api.js'
import { parseDocumentFile, planDocumentImports, buildDocumentImportPayloadFiles } from '../../lib/parse-file.js'
import { normalizeAssetMetadata, uploadOriginal, withSourceFrontmatter } from '../../lib/assets.js'
import SourceDocumentViewer from '../../components/SourceDocumentViewer.jsx'

function linkMatchesNote(link, note) {
  if (!note) return false
  if (link.resolvedPath === note.path) return true
  const t = String(link.target || '').trim()
  const base = t.split('/').pop()
  return t === note.title || t === note.path.replace(/\.md$/i, '') || base === note.title || base === note.name
}

function buildTree(notes) {
  const root = { name: '', fullPath: '', folders: new Map(), files: [] }
  for (const n of notes) {
    const parts = n.path.split('/')
    const file = parts.pop()
    let node = root
    for (const part of parts) {
      if (!node.folders.has(part)) {
        node.folders.set(part, { name: part, fullPath: node.fullPath ? `${node.fullPath}/${part}` : part, folders: new Map(), files: [] })
      }
      node = node.folders.get(part)
    }
    node.files.push(n)
  }
  return root
}

function safeTitle(title) {
  return String(title || '').trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 80) || '未命名笔记'
}

function wordCount(text) {
  const t = String(text || '').replace(/```[\s\S]*?```/g, ' ')
  const cn = (t.match(/[一-龥]/g) || []).length
  const en = (t.replace(/[一-龥]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length
  return cn + en
}

const NoteEditor = forwardRef(function NoteEditor({
  note, onSave, onOpenWikilink, onGenerateCards, onRename, onDelete, onReveal, onViewSource,
}, ref) {
  const [content, setContent] = useState(note.content ?? '')
  const [status, setStatus] = useState('saved')
  const [mode, setMode] = useState('edit')
  const [zen, setZen] = useState(false)
  const [zenProgress, setZenProgress] = useState(0)
  const zenRef = useRef(null)
  const contentRef = useRef(content)
  const dirtyRef = useRef(false)
  const suppressedRef = useRef(false)
  const loaded = note.content != null
  const timerRef = useRef(null)
  const taRef = useRef(null)
  const pathRef = useRef(note.path)
  const saveFnRef = useRef(onSave)
  saveFnRef.current = onSave

  useEffect(() => {
    if (pathRef.current !== note.path) {
      // 切换笔记前，把上一篇尚未落盘的修改写回原路径，避免快速切换丢字
      if (dirtyRef.current) {
        if (timerRef.current) clearTimeout(timerRef.current)
        saveFnRef.current({ path: pathRef.current, content: contentRef.current }).catch(() => {})
      }
      pathRef.current = note.path
      const next = note.content ?? ''
      setContent(next)
      contentRef.current = next
      dirtyRef.current = false
      setStatus('saved')
      setMode('edit')
      setZen(false)
      return
    }
    // 大库按需拉取正文后同步到编辑器（用户正在输入时不覆盖）
    if (!dirtyRef.current && note.content != null && note.content !== contentRef.current) {
      setContent(note.content)
      contentRef.current = note.content
    }
  }, [note.path, note.content, note.body])

  const persist = async (value) => {
    if (!loaded) return
    setStatus('saving')
    try {
      await saveFnRef.current({ path: pathRef.current, content: value })
      dirtyRef.current = false
      setStatus('saved')
    } catch {
      setStatus('error')
    }
  }

  const update = (value) => {
    setContent(value)
    contentRef.current = value
    dirtyRef.current = true
    setStatus('unsaved')
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => persist(value), 800)
  }

  useImperativeHandle(ref, () => ({
    getContent: () => contentRef.current,
    flush: async () => {
      if (loaded && dirtyRef.current) await persist(contentRef.current)
    },
    suppress: () => {
      suppressedRef.current = true
      dirtyRef.current = false
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    isLoaded: () => loaded,
  }), [loaded])

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    if (dirtyRef.current && !suppressedRef.current) saveFnRef.current({ path: pathRef.current, content: contentRef.current }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault()
        if (!loaded) return
        if (timerRef.current) clearTimeout(timerRef.current)
        persist(contentRef.current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const insert = (prefix, suffix = '', placeholder = '') => {
    const ta = taRef.current
    if (!ta) return
    const start = ta.selectionStart ?? content.length
    const end = ta.selectionEnd ?? content.length
    const selected = content.slice(start, end) || placeholder
    const next = `${content.slice(0, start)}${prefix}${selected}${suffix}${content.slice(end)}`
    update(next)
    requestAnimationFrame(() => {
      ta.focus()
      const pos = start + prefix.length + selected.length
      ta.setSelectionRange(pos, pos)
    })
  }

  const statusText = { saved: '已保存', saving: '保存中…', unsaved: '未保存', error: '保存失败' }[status]
  const links = (content.match(/\[\[[^\]]+\]\]/g) || []).length

  return (
    <div className="note-pane">
      <div className="note-head">
        <div className="note-head-top">
          <span className="note-crumb">{note.path}</span>
          <span className="ui-spacer" />
          <span className={`note-save${status === 'saved' ? ' is-saved' : ''}`}>{status === 'saving' && <Spinner size={10} />} {statusText}</span>
        </div>
        <div className="note-title">{note.title}</div>
        <div className="note-tools">
          <div className="note-tabs">
            {[['edit', '编辑'], ['preview', '预览'], ['split', '分屏']].map(([v, label]) => (
              <button key={v} type="button" className={`note-tab${mode === v ? ' is-on' : ''}`} onClick={() => setMode(v)}>{label}</button>
            ))}
          </div>
          {mode !== 'preview' && (
            <span className="ui-row" style={{ gap: 1 }}>
              <IconBtn label="标题" onClick={() => insert('## ')}><Heading2 size={13} /></IconBtn>
              <IconBtn label="加粗" onClick={() => insert('**', '**', '加粗')}><Bold size={13} /></IconBtn>
              <IconBtn label="斜体" onClick={() => insert('*', '*', '斜体')}><Italic size={13} /></IconBtn>
              <IconBtn label="行内代码" onClick={() => insert('`', '`', 'code')}><Code2 size={13} /></IconBtn>
              <IconBtn label="双链" onClick={() => insert('[[', ']]', '笔记名')}><Link2 size={13} /></IconBtn>
            </span>
          )}
          <span className="ui-spacer" />
          <div className="note-actions">
            <Btn size="sm" variant="ghost" onClick={onGenerateCards} icon={<Layers size={12} />}>生成闪卡</Btn>
            <IconBtn label="沉浸阅读" onClick={() => { setMode('preview'); setZen(true) }}><Maximize2 size={14} /></IconBtn>
            <IconBtn label="重命名" onClick={onRename}><StickyNote size={14} /></IconBtn>
            {onViewSource && <Btn size="sm" variant="ghost" onClick={onViewSource} icon={<FileText size={13} />}>查看原文</Btn>}
            <IconBtn label="在 Finder 中显示" onClick={onReveal}><FolderOpen size={14} /></IconBtn>
            <IconBtn label="删除笔记" onClick={onDelete}><Trash2 size={14} /></IconBtn>
          </div>
        </div>
      </div>

      <div className={`note-body${mode === 'split' ? ' note-split' : ''}`}>
        {!loaded && (
          <div className="note-preview" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--ink-2)' }}>
            <Spinner size={16} /> 正在读取笔记正文…
          </div>
        )}
        {loaded && mode !== 'preview' && (
          <textarea
            ref={taRef}
            className="note-editor"
            value={content}
            spellCheck={false}
            onChange={(e) => update(e.target.value)}
            onBlur={() => { if (dirtyRef.current && timerRef.current) { clearTimeout(timerRef.current); persist(contentRef.current) } }}
            placeholder="# 开始写… 用 [[双链]] 连接另一篇笔记"
          />
        )}
        {loaded && mode !== 'edit' && (
          <div className="note-preview">
            <ReactMarkdown text={content} onWikilink={onOpenWikilink} />
          </div>
        )}
      </div>

      <div className="note-footer">
        <span>{loaded ? `${wordCount(content)} 字` : '读取中'}</span>
        <span>{loaded ? `${links} 个双链` : '—'}</span>
        <span>{loaded ? `${content.split('\n').length} 行` : '—'}</span>
        <span className="ui-spacer" />
        <span>⌘S 保存 · 自动保存已开启</span>
      </div>

      {zen && (
        <div className="note-zen" role="dialog" aria-modal="true" aria-label={`沉浸阅读：${note.title}`}>
          <div className="note-zen-bar">
            <span className="ui-mono">{note.path}</span>
            <span className="ui-spacer" />
            <Btn size="sm" variant="ghost" onClick={() => setZen(false)} icon={<Minimize2 size={12} />}>退出沉浸</Btn>
          </div>
          <div
            className="note-zen-scroll"
            ref={zenRef}
            onScroll={(e) => {
              const el = e.currentTarget
              const max = el.scrollHeight - el.clientHeight
              setZenProgress(max > 0 ? Math.min(1, el.scrollTop / max) : 1)
            }}
          >
            <article className="note-zen-body">
              <h1 className="note-zen-title">{note.title}</h1>
              <ReactMarkdown text={content} onWikilink={(p) => { setZen(false); onOpenWikilink(p) }} />
            </article>
          </div>
          <div className="note-zen-progress" aria-hidden="true"><i style={{ width: `${Math.round(zenProgress * 100)}%` }} /></div>
        </div>
      )}
    </div>
  )
})

export default function VaultView({ payload, onConsumePayload, onNavigate }) {
  const {
    notes, vault, cards, canChat, offline, cloud,
    saveNote, createNote, deleteNote, importNotes, addCards, updateCard, refreshVault, loadNoteContent, config,
  } = useApp()
  const [mode, setMode] = useState('notes')
  const [graphLocal, setGraphLocal] = useState(false)
  const [branchMode, setBranchMode] = useState(() => {
    try { return localStorage.getItem('coisle.vault.branch') !== '0' } catch { return true }
  })
  const [activePath, setActivePath] = useState(() => {
    if (payload?.path) return payload.path
    try { return localStorage.getItem('coisle.lastNote') || null } catch { return null }
  })
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState(null)
  const [favorites, setFavorites] = useState(readFavorites)
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [openFolders, setOpenFolders] = useState({})
  const [newOpen, setNewOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newFolder, setNewFolder] = useState('')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [renameTarget, setRenameTarget] = useState(null)
  const [noteMenu, setNoteMenu] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiCards, setAiCards] = useState([])
  const [busy, setBusy] = useState(false)
  const [importProgress, setImportProgress] = useState(null)
  const [sourceAsset, setSourceAsset] = useState(null)
  const importControllerRef = useRef(null)
  const [toast, showToast] = useToast()
  const editorRef = useRef(null)
  const searchRef = useRef(null)
  const importRef = useRef(null)
  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!payload) return
    if (payload.path) {
      setActivePath(payload.path)
      setMode('notes')
    }
    if (payload.create) {
      setNewTitle(payload.create)
      setNewOpen(true)
      onConsumePayload?.()
      return
    }
    if (payload.newNote) {
      setNewTitle('')
      setNewFolder('')
      setNewOpen(true)
      onConsumePayload?.()
      return
    }
    if (payload.search) {
      if (payload.q) {
        setQuery(String(payload.q))
        setMode('notes')
      }
      setTimeout(() => searchRef.current?.focus(), 80)
    }
    onConsumePayload?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload])

  useEffect(() => {
    if (!activePath) return
    try { localStorage.setItem('coisle.lastNote', activePath) } catch { /* ignore */ }
  }, [activePath])

  useEffect(() => () => importControllerRef.current?.abort(), [])

  useEffect(() => {
    if (!notes.length) return
    if (!activePath || !notes.some((n) => n.path === activePath)) setActivePath(notes[0].path)
  }, [activePath, notes])

  const active = useMemo(() => notes.find((n) => n.path === activePath) || null, [notes, activePath])
  const originalAsset = useMemo(() => {
    const meta = active?.frontmatter || {}
    if (!meta.asset_id) return null
    return normalizeAssetMetadata({
      id: meta.asset_id, name: meta.source_name, type: meta.source_type,
      size: meta.source_size, hash: meta.source_hash,
    })
  }, [active?.frontmatter])

  // 大库按需加载正文（列表接口为控制体积可能返回 content:null）
  useEffect(() => {
    if (active && active.content == null) {
      loadNoteContent(active.path).catch((err) => showToast(err.message || '读取笔记失败', 'warn'))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.path, active?.content])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return notes.filter((n) => {
      if (favoriteOnly && !favorites.has(n.path)) return false
      if (tagFilter && !(n.tags || []).includes(tagFilter)) return false
      if (!q) return true
      return String(n.title).toLowerCase().includes(q)
        || String(n.path).toLowerCase().includes(q)
        || String(n.body || n.content || '').toLowerCase().includes(q)
        || (n.tags || []).some((t) => String(t).toLowerCase().includes(q))
    })
  }, [notes, query, tagFilter, favoriteOnly, favorites])

  const tree = useMemo(() => buildTree(filtered), [filtered])

  const backlinks = useMemo(() => {
    if (!active) return []
    return notes.filter((n) => n.path !== active.path && (n.links || []).some((l) => linkMatchesNote(l, active)))
  }, [notes, active])

  const linkedCards = useMemo(() => (active ? cards.items.filter((c) => c.notePath === active.path) : []), [cards.items, active])

  const tagCounts = useMemo(() => {
    const map = new Map()
    for (const n of notes) for (const t of n.tags || []) map.set(t, (map.get(t) || 0) + 1)
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [notes])

  const folders = useMemo(() => [...new Set(notes.map((n) => n.folder).filter(Boolean))], [notes])

  const toggleFolder = (key) => setOpenFolders((s) => ({ ...s, [key]: !(s[key] ?? true) }))

  const selectNote = (path) => {
    setActivePath(path)
    setMode('notes')
    setNoteMenu(null)
  }

  useEffect(() => {
    if (!noteMenu) return undefined
    const onDown = (event) => {
      if (event.target.closest?.('.vault-context-menu')) return
      setNoteMenu(null)
    }
    const onKey = (event) => { if (event.key === 'Escape') setNoteMenu(null) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [noteMenu])

  const openNoteMenu = (event, note) => {
    event.preventDefault()
    event.stopPropagation()
    const width = 240
    const height = 330
    setNoteMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
      path: note.path,
      title: note.title || note.name || '笔记',
    })
  }

  const noteContentFor = async (note) => {
    if (!note) return ''
    if (note.path === active?.path) return editorRef.current?.getContent() ?? note.content ?? note.body ?? ''
    if (note.content != null) return note.content
    const loaded = await loadNoteContent(note.path).catch(() => null)
    return loaded?.content || note.body || ''
  }

  const copyNoteLink = async (note) => {
    try {
      await navigator.clipboard.writeText(`[[${note.title || note.name || note.path}]]`)
      showToast('已复制笔记双链', 'success')
    } catch {
      showToast('浏览器未允许复制，请手动选择文本', 'warn')
    }
    setNoteMenu(null)
  }

  const moveNoteToCanvas = async (note) => {
    setNoteMenu(null)
    const content = await noteContentFor(note)
    onNavigate?.('canvas', {
      title: note.title || note.name || '笔记',
      body: content || note.body || '',
      path: note.path,
    })
    showToast('已把笔记送到画布', 'success')
  }

  const askAIAboutNote = async (note) => {
    setNoteMenu(null)
    const content = await noteContentFor(note)
    onNavigate?.('chat', {
      prompt: [
        `请帮我理解这篇笔记《${note.title || note.name || note.path}》。`,
        '先给出三句话摘要，再列出关键概念、可能的前置知识、以及我可以马上做的 3 个练习。',
        '',
        String(content || note.body || '').slice(0, 6000),
      ].join('\n'),
    })
  }

  const exportNote = async (note) => {
    setNoteMenu(null)
    const content = await noteContentFor(note)
    if (!content) { showToast('这篇笔记还没有可导出的正文', 'warn'); return }
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${safeTitle(note.title || note.name || 'note')}.md`
    anchor.click()
    URL.revokeObjectURL(url)
    showToast('已导出 Markdown', 'success')
  }

  const startRename = (note) => {
    setNoteMenu(null)
    setRenameTarget(note)
    setRenameValue(note.title || note.name || '')
    setRenameOpen(true)
  }

  const openWikilink = async (target) => {
    const hit = notes.find((n) => n.title === target || n.path === `${target}.md` || n.name === target || n.path === target)
    if (hit) { selectNote(hit.path); return }
    setNewTitle(target)
    setNewOpen(true)
  }

  const create = async () => {
    const title = safeTitle(newTitle)
    setBusy(true)
    try {
      const res = await createNote({ title, folder: newFolder.trim(), content: undefined })
      setNewOpen(false)
      setNewTitle('')
      setNewFolder('')
      setActivePath(res.path)
      setMode('notes')
      showToast(`已创建「${title}」`, 'success')
    } catch (err) {
      showToast(err.message || '创建失败', 'warn')
    } finally {
      setBusy(false)
    }
  }

  const doRename = async () => {
    const target = renameTarget || active
    if (!target) return
    const nextTitle = safeTitle(renameValue)
    if (nextTitle === target.title) { setRenameOpen(false); setRenameTarget(null); return }
    setBusy(true)
    try {
      const content = target.path === active?.path
        ? (editorRef.current?.getContent() ?? active.content ?? '')
        : await noteContentFor(target)
      if (!content) { showToast('笔记正文尚未读取完成，请稍后再试', 'warn'); setBusy(false); return }
      if (target.path === active?.path) await editorRef.current?.flush()
      const folder = target.path.includes('/') ? target.path.split('/').slice(0, -1).join('/') : ''
      const newPath = `${folder ? `${folder}/` : ''}${nextTitle}.md`
      const nextContent = content.replace(/^title:\s*.*$/m, `title: ${nextTitle}`)
      const result = await saveNote({ path: newPath, oldPath: target.path, content: nextContent })
      if (target.path === active?.path) setActivePath(newPath)
      // 关联闪卡跟随笔记改名，避免卡片指向不存在的旧路径
      const affected = cards.items.filter((c) => c.notePath === target.path)
      await Promise.all(affected.map((c) => updateCard(c.id, { notePath: newPath }).catch(() => {})))
      setRenameOpen(false)
      setRenameTarget(null)
      showToast(result?.rewrittenLinks ? `已重命名，同步更新 ${result.rewrittenLinks} 篇笔记的双链` : '已重命名', 'success')
    } catch (err) {
      showToast(err.message || '重命名失败', 'warn')
    } finally {
      setBusy(false)
    }
  }

  const doDelete = async () => {
    if (!deleteTarget) return
    try {
      // 先停掉自动保存，避免删除后旧内容被 cleanup 重新写回
      if (deleteTarget.path === activePath) editorRef.current?.suppress()
      await deleteNote(deleteTarget.path)
      if (deleteTarget.path === activePath) setActivePath(null)
      setDeleteTarget(null)
      showToast('已移到回收站（data/.trash）', 'success')
    } catch (err) {
      showToast(err.message || '删除失败', 'warn')
    }
  }

  const doImport = async (fileList) => {
    const files = [...(fileList || [])]
    if (!files.length || importControllerRef.current) return
    const controller = new AbortController()
    importControllerRef.current = controller
    setImportProgress({ name: files[0].name, status: 'reading file', progress: 0 })
    const parsedFiles = []
    try {
      // OCR is memory-intensive: parse sequentially and reuse one worker within each PDF.
      for (const file of files) {
        try {
          setImportProgress({ name: file.name, status: 'reading file', progress: 0 })
          // Direct text and parsed documents share validation, cancellation and truncation.
          const parsed = await parseDocumentFile(file, {
            signal: controller.signal,
            onProgress: (progress) => setImportProgress({ name: file.name, ...progress }),
          })
          parsedFiles.push({ name: file.name, file, parsed })
        } catch (error) {
          if (error?.name === 'AbortError' || controller.signal.aborted) throw error
          parsedFiles.push({ name: file.name, parsed: null, error: error?.message || '文件解析失败' })
        }
      }
      if (controller.signal.aborted) return
      const { imports, skipped } = planDocumentImports(parsedFiles)
      const payloadFiles = buildDocumentImportPayloadFiles(parsedFiles)
      const originalFiles = parsedFiles.filter((item) => item.file && String(item.parsed?.text ?? item.parsed?.content ?? '').trim())
      const assetWarnings = []
      // Persist each successfully parsed source once. Import still proceeds when
      // storage fails, but the note explicitly says that only parsed text survived.
      for (let index = 0; index < payloadFiles.length; index += 1) {
        const file = originalFiles[index]?.file
        if (!file) continue
        setImportProgress({ name: file.name, status: 'uploading original', progress: 0 })
        try {
          const asset = await uploadOriginal(file, { signal: controller.signal })
          payloadFiles[index].content = withSourceFrontmatter(payloadFiles[index].content, asset)
        } catch (assetError) {
          if (assetError?.name === 'AbortError' || controller.signal.aborted) throw assetError
          assetWarnings.push(`${file.name}：原文未持久化（${assetError?.message || '存储失败'}）`)
          payloadFiles[index].content = payloadFiles[index].content.replace(
            '保留原文供检索、讲解与出题引用。',
            '原文未持久化，当前笔记仅包含解析文本。',
          )
        }
      }
      if (controller.signal.aborted) return
      if (!payloadFiles.length) {
        showToast(skipped.length ? skipped.map((item) => `${item.name}：${item.reason}`).join('；') : '请选择 .md / .txt / .pdf / .docx / PNG / JPG / WebP 文件', 'warn')
        return
      }
      try {
        const imported = await importNotes(payloadFiles)
        const importWarnings = [
          ...assetWarnings,
          ...skipped.map((item) => `${item.name}：${item.reason}`),
          ...imports.flatMap((item) => item.warnings || []),
        ]
        showToast(`已导入 ${imported.length} 篇到「导入」${importWarnings.length ? `；${importWarnings.join('；')}` : ''}`, importWarnings.length ? 'warn' : 'success')
        if (imported[0]) setActivePath(imported[0])
      } catch (err) {
        showToast(err.message || '导入失败', 'warn')
      }
    } catch (error) {
      if (error?.name !== 'AbortError' && !controller.signal.aborted) showToast(error.message || '导入失败', 'warn')
    } finally {
      if (importControllerRef.current === controller) importControllerRef.current = null
      setImportProgress(null)
      if (importRef.current) importRef.current.value = ''
    }
  }

  const openGenerateCards = async () => {
    if (!active) return
    if (!canChat) {
      showToast('先接入模型 API 才能生成闪卡', 'warn')
      onNavigate?.('settings')
      return
    }
    setAiOpen(true)
    setAiBusy(true)
    setAiCards([])
    try {
      const json = await runJsonTask('flashcards', {
        title: active.title,
        content: active.content ?? editorRef.current?.getContent() ?? '',
        count: 6,
        tags: active.tags || [],
        existing: cards.items,
      })
      setAiCards(normalizeFlashcards(json))
    } catch (err) {
      showToast(err.message || '生成失败', 'warn')
      setAiOpen(false)
    } finally {
      setAiBusy(false)
    }
  }

  const saveGenerated = async () => {
    if (!aiCards.length) return
    try {
      const res = await addCards(aiCards.map((c) => ({ ...c, notePath: active.path })), 'ai')
      showToast(`已加入 ${res.added?.length ?? aiCards.length} 张闪卡`, 'success')
      setAiOpen(false)
      setAiCards([])
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const reveal = async (path) => {
    if (cloud) { showToast('云端笔记不支持打开本地文件夹；可用导入/导出迁移 .md', 'warn'); return }
    if (offline) { showToast('本地服务未启动，无法打开文件夹', 'warn'); return }
    try { await revealPath(path || ''); } catch (err) { showToast(err.message || '打开失败', 'warn') }
  }

  const renderFolder = (node, depth = 0, parentKey = '') => {
    const items = []
    for (const [name, child] of node.folders) {
      const key = `${parentKey}/${name}`
      const open = openFolders[key] ?? true
      items.push(
        <div key={key}>
          <button type="button" className="tree-folder" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => toggleFolder(key)}>
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {open ? <FolderOpen size={13} color="var(--accent)" /> : <FolderClosed size={13} color="var(--ink-3)" />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
            <span className="deck-count">{child.files.length || ''}</span>
          </button>
          {open && renderFolder(child, depth + 1, key)}
        </div>,
      )
    }
    for (const n of node.files) {
      items.push(
        <button
          key={n.path}
          type="button"
          className={`tree-file${n.path === activePath ? ' is-active' : ''}`}
          style={{ paddingLeft: 20 + depth * 14 }}
          onClick={() => selectNote(n.path)}
          onContextMenu={(event) => openNoteMenu(event, n)}
        >
          <StickyNote size={12} style={{ flex: 'none' }} />
          <span>{n.title}</span>
        </button>,
      )
    }
    return items
  }

  const renderBranch = (node, depth = 0, parentKey = '') => {
    const entries = []
    for (const [name, child] of node.folders) {
      entries.push({ type: 'folder', name, child, key: `${parentKey}/${name}` })
    }
    for (const n of node.files) entries.push({ type: 'file', note: n })

    return (
      <div className={`branch-level${depth === 0 ? ' is-root' : ''}`}>
        {entries.map((entry, i) => {
          const last = i === entries.length - 1
          const itemStyle = { '--i': i }
          if (entry.type === 'folder') {
            const open = openFolders[entry.key] ?? true
            return (
              <div key={entry.key} className={`branch-item${last ? ' is-last' : ''}`} style={itemStyle}>
                <span className="branch-elbow" aria-hidden="true" />
                <button type="button" className="tree-folder branch-folder" onClick={() => toggleFolder(entry.key)}>
                  {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  {open ? <FolderOpen size={13} color="var(--accent)" /> : <FolderClosed size={13} color="var(--ink-3)" />}
                  <span className="branch-name">{entry.name}</span>
                  <span className="deck-count">{entry.child.files.length || ''}</span>
                </button>
                {open && renderBranch(entry.child, depth + 1, entry.key)}
              </div>
            )
          }
          const n = entry.note
          return (
            <div key={n.path} className={`branch-item${last ? ' is-last' : ''}`} style={itemStyle}>
              <span className="branch-elbow" aria-hidden="true" />
              <button
                type="button"
                className={`tree-file branch-file${n.path === activePath ? ' is-active' : ''}`}
                onClick={() => selectNote(n.path)}
                onContextMenu={(event) => openNoteMenu(event, n)}
              >
                <StickyNote size={12} style={{ flex: 'none' }} />
                <span className="branch-name">{n.title}</span>
              </button>
            </div>
          )
        })}
      </div>
    )
  }

  const rootName = vault.root ? vault.root.split('/').pop() : (config?.vaultPath || '笔记库')

  return (
    <div className="vault-view">
      <aside className={`vault-col vault-tree${branchMode ? ' is-branch' : ''}`}>
        <div className="vault-col-head">
          <div className="vault-col-title">
            <span className="vault-name" title={vault.root}>{rootName}</span>
            <span className="vault-sub">{vault.stats.notes} 篇</span>
          </div>
          <div className="ui-row" style={{ gap: 4 }}>
            <PillNav
              id="vault-pill"
              className="vault-pillnav"
              options={[{ id: 'notes', label: '笔记' }, { id: 'graph', label: '图谱' }]}
              value={mode}
              onChange={(next) => setMode(next)}
            />
            <span className="ui-spacer" />
            <IconBtn label="刷新" onClick={() => refreshVault().catch((e) => showToast(e.message, 'warn'))}><RefreshCw size={13} /></IconBtn>
            <IconBtn
              label={branchMode ? '切换为列表' : '切换为分支'}
              onClick={() => {
                setBranchMode((v) => {
                  const next = !v
                  try { localStorage.setItem('coisle.vault.branch', next ? '1' : '0') } catch { /* ignore */ }
                  return next
                })
              }}
              style={branchMode ? { color: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}
            ><GitBranch size={13} /></IconBtn>
          </div>
          <div className="vault-search">
            <Search size={13} />
            <input
              ref={searchRef}
              className="ui-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索标题、正文、标签…"
            />
          </div>
          {tagFilter && (
            <div className="ui-row">
              <Tag tone="accent">#{tagFilter}</Tag>
              <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => setTagFilter(null)}>清除筛选</button>
            </div>
          )}
          <div className="ui-row" style={{ gap: 6 }}>
            <Btn size="sm" variant="primary" onClick={() => { setNewTitle(''); setNewFolder(active?.folder || ''); setNewOpen(true) }} icon={<FilePlus2 size={12} />}>新建</Btn>
            <Btn size="sm" variant="ghost" onClick={() => importRef.current?.click()} disabled={Boolean(importProgress)} icon={<Import size={12} />}>导入</Btn>
            <input ref={importRef} type="file" accept=".md,.markdown,.txt,.csv,.tsv,.json,.pdf,.docx,.html,.htm,.png,.jpg,.jpeg,.webp,text/markdown,text/plain,text/csv,application/json,image/png,image/jpeg,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple hidden onChange={(e) => doImport(e.target.files)} />
            <Btn size="sm" variant={favoriteOnly ? 'primary' : 'ghost'} onClick={() => setFavoriteOnly((value) => !value)} icon={<Star size={12} fill={favoriteOnly ? 'currentColor' : 'none'} />}>收藏 {favorites.size}</Btn>
            <span className="ui-spacer" />
            <IconBtn label="连接 Obsidian 库" onClick={() => onNavigate?.('settings')}><Folder size={13} /></IconBtn>
          </div>
          {importProgress && (
            <div className="ui-row" style={{ gap: 6, minWidth: 0 }} aria-live="polite">
              <span className="ui-mono" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {importProgress.status === 'recognizing text' ? `本地 OCR ${Math.round((importProgress.progress || 0) * 100)}% · 第 ${importProgress.page}/${importProgress.pageCount || 1} 页` : `解析中 ${Math.round((importProgress.progress || 0) * 100)}%`}
              </span>
              <span className="ui-spacer" />
              <Btn size="sm" variant="ghost" onClick={() => importControllerRef.current?.abort()}>取消识别</Btn>
            </div>
          )}
        </div>
        <div className="tree-scroll">
          {filtered.length ? (branchMode ? renderBranch(tree) : renderFolder(tree)) : (
            <div className="ui-muted" style={{ padding: 12 }}>
              {notes.length ? '没有匹配的笔记。' : '还没有笔记。点击「新建」，或在设置中连接你的 Obsidian 库。'}
            </div>
          )}
        </div>
      </aside>

      <section className="vault-col vault-main">
        <SessionOrigin kinds={['note', 'mindmap']} onNavigate={onNavigate} />
        {mode === 'graph' ? (
          <GraphView notes={notes} activePath={activePath} initialLocal={graphLocal} onOpenNote={(path) => { selectNote(path) }} />
        ) : active ? (
          <NoteEditor
            ref={editorRef}
            note={active}
            onSave={saveNote}
            onOpenWikilink={openWikilink}
            onGenerateCards={openGenerateCards}
            onRename={() => { setRenameValue(active.title); setRenameOpen(true) }}
            onDelete={() => setDeleteTarget(active)}
            onReveal={() => reveal(active.path)}
            onViewSource={originalAsset ? () => setSourceAsset({ ...originalAsset, notePath: active.path }) : undefined}
          />
        ) : (
          <EmptyState
            icon={<StickyNote size={22} />}
            title="选一篇笔记，或开始写"
            desc={cloud ? '笔记以 Markdown 保存在你的 Qoder 账号下，换设备登录后自动出现；可随时导入/导出 .md。' : offline ? '本地服务未启动，当前是降级数据。启动后即可读写真实的 Obsidian 库。' : '你的笔记以标准 .md 保存；可以在设置里指向已有的 Obsidian vault，不会改动目录结构。'}
            actions={(
              <>
                <Btn variant="primary" onClick={() => { setNewTitle(''); setNewOpen(true) }} icon={<Plus size={13} />}>新建笔记</Btn>
                <Btn variant="ghost" onClick={() => importRef.current?.click()} icon={<Import size={13} />}>导入资料</Btn>
              </>
            )}
          />
        )}
      </section>

      {mode !== 'graph' && (
      <aside className="vault-col vault-inspector">
        {active ? (
          <>
            <div className="vault-col-head">
              <div className="vault-col-title">
                <span className="vault-name">笔记详情</span>
                <Tag tone="outline">{active.folder || '根目录'}</Tag>
              </div>
            </div>
            <BorderGlow
              className="inspector-glow"
              color="var(--glow)"
              style={{
                flex: 1, minHeight: 0, borderRadius: 24, padding: 0,
                background: 'transparent', border: 'none', display: 'flex', flexDirection: 'column',
              }}
            >
            <div className="inspector-scroll">
              <div className="inspector-block">
                <div className="inspector-label">标签</div>
                <div className="tag-cloud">
                  {(active.tags || []).length ? active.tags.map((t) => (
                    <button key={t} type="button" className="ui-tag ui-tag-accent" style={{ border: 'none' }} onClick={() => { setTagFilter(t); setMode('notes') }}>#{t}</button>
                  )) : <span className="ui-muted">还没有标签。在正文里写 #标签，或在 frontmatter 的 tags 中添加。</span>}
                </div>
              </div>

              <div className="inspector-block">
                <div className="inspector-label">反向链接 {backlinks.length}</div>
                {backlinks.length ? backlinks.map((n) => (
                  <button key={n.path} type="button" className="backlink" onClick={() => selectNote(n.path)}>
                    <b>{n.title}</b>
                    <span>{n.path}</span>
                  </button>
                )) : <span className="ui-muted">还没有其他笔记链接到这里。在别处写 [[{active.title}]] 即可。</span>}
              </div>

              <div className="inspector-block">
                <div className="inspector-label">出链 {(active.links || []).length}</div>
                {(active.links || []).length ? active.links.map((l, i) => {
                  const hit = notes.find((n) => linkMatchesNote(l, n))
                  return (
                    <button key={`${l.target}-${i}`} type="button" className="backlink" onClick={() => (hit ? selectNote(hit.path) : openWikilink(l.target))}>
                      <b>[[{l.alias || l.target}]]</b>
                      <span>{hit ? hit.path : '未创建 · 点击创建'}</span>
                    </button>
                  )
                }) : <span className="ui-muted">这篇笔记还没有双链。</span>}
              </div>

              <div className="inspector-block">
                <div className="inspector-label">闪卡</div>
                <div className="ui-muted">{linkedCards.length} 张闪卡来自这篇笔记。</div>
                <div className="ui-row">
                  <Btn size="sm" variant="primary" onClick={openGenerateCards} icon={<Wand2 size={12} />}>AI 生成闪卡</Btn>
                  <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('cards')} icon={<Layers size={12} />}>去复习</Btn>
                </div>
              </div>

              <div className="inspector-block">
                <div className="inspector-label">收藏</div>
                <Btn
                  size="sm"
                  variant={favorites.has(active.path) ? 'primary' : 'ghost'}
                  onClick={() => { setFavorites(toggleFavorite(active.path)); showToast(favorites.has(active.path) ? '已取消收藏' : '已收藏这篇笔记', 'success') }}
                  icon={<Star size={12} fill={favorites.has(active.path) ? 'currentColor' : 'none'} />}
                >
                  {favorites.has(active.path) ? '已收藏' : '收藏这篇笔记'}
                </Btn>
              </div>

              <div className="inspector-block">
                <div className="inspector-label">文件</div>
                <div className="ui-mono" style={{ wordBreak: 'break-all' }}>{active.path}</div>
                <div className="ui-row" style={{ flexWrap: 'wrap' }}>
                  {!cloud && <Btn size="sm" variant="ghost" onClick={() => reveal(active.path)} icon={<FolderOpen size={12} />}>在 Finder 中显示</Btn>}
                  <Btn size="sm" variant="ghost" onClick={async () => { try { await navigator.clipboard.writeText(`[[${active.title}]]`); showToast('已复制双链', 'success') } catch { showToast('浏览器未允许复制，请手动选择文本', 'warn') } }} icon={<Link2 size={12} />}>复制双链</Btn>
                  <Btn size="sm" variant="ghost" onClick={() => { setGraphLocal(true); setMode('graph') }} icon={<Compass size={12} />}>局部图谱</Btn>
                </div>
              </div>

              <div className="inspector-block">
                <div className="inspector-label">全库标签</div>
                <div className="tag-cloud">
                  {tagCounts.slice(0, 12).map(([t, c]) => (
                    <button key={t} type="button" className="ui-tag" style={{ border: 'none' }} onClick={() => { setTagFilter(t); setMode('notes') }}>#{t} <span style={{ opacity: 0.6 }}>{c}</span></button>
                  ))}
                </div>
              </div>
            </div>
            </BorderGlow>
          </>
        ) : (
          <div className="inspector-scroll">
            <div className="inspector-block">
              <div className="inspector-label">笔记库</div>
              <div className="ui-muted">{vault.stats.notes} 篇笔记 · {vault.stats.links} 条双链 · {vault.stats.tags} 个标签</div>
              <div className="ui-mono" style={{ wordBreak: 'break-all' }}>{vault.root}</div>
            </div>
          </div>
        )}
      </aside>
      )}

      {sourceAsset && (
        <SourceDocumentViewer
          open
          asset={sourceAsset}
          notePath={sourceAsset.notePath}
          getNoteContent={() => editorRef.current?.getContent() ?? active?.content ?? ''}
          saveNote={saveNote}
          onClose={() => setSourceAsset(null)}
          onSaved={() => showToast('原文标注已保存到笔记', 'success')}
        />
      )}

      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="新建笔记"
        subtitle="文件名即标题；保存为标准 Markdown，可直接用 Obsidian 打开。"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setNewOpen(false)}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={create} disabled={busy || !newTitle.trim()}>
              {busy ? <Spinner size={12} /> : <Plus size={12} />} 创建
            </Btn>
          </>
        )}
      >
        <div className="ui-stack">
          <div className="ui-field">
            <span className="ui-field-label">标题</span>
            <input className="ui-input" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="例如：方差分析" autoFocus />
          </div>
          <div className="ui-field">
            <span className="ui-field-label">文件夹（可选）</span>
            <input className="ui-input" list="coisle-folders" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="例如：统计推断" />
            <datalist id="coisle-folders">
              {folders.map((f) => <option key={f} value={f} />)}
            </datalist>
          </div>
        </div>
      </Modal>

      <Modal
        open={renameOpen}
        onClose={() => { setRenameOpen(false); setRenameTarget(null) }}
        title={renameTarget ? `重命名「${renameTarget.title || renameTarget.name || '笔记'}」` : '重命名笔记'}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => { setRenameOpen(false); setRenameTarget(null) }}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={doRename} disabled={busy || !renameValue.trim()}>保存</Btn>
          </>
        )}
      >
        <div className="ui-field">
          <span className="ui-field-label">新标题</span>
          <input className="ui-input" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} autoFocus />
          <span className="ui-field-hint">文件名会同步修改，并自动更新其他笔记里的 [[双链]]。</span>
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除这篇笔记？"
        subtitle="会移到 data/.trash，可从那里恢复。"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>取消</Btn>
            <Btn variant="danger" size="sm" onClick={doDelete}><Trash2 size={12} /> 删除</Btn>
          </>
        )}
      >
        <div className="ui-muted">{deleteTarget?.path}</div>
      </Modal>

      <Modal
        open={aiOpen}
        onClose={() => { setAiOpen(false); setAiCards([]) }}
        title="从这篇笔记生成闪卡"
        subtitle={active ? `《${active.title}》 · 生成后可移除不需要的卡片；入库后在卡片库逐张编辑` : ''}
        width={620}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => { setAiOpen(false); setAiCards([]) }}>取消</Btn>
            <Btn variant="primary" size="sm" onClick={saveGenerated} disabled={aiBusy || !aiCards.length}>
              <Plus size={12} /> 加入 {aiCards.length} 张
            </Btn>
          </>
        )}
      >
        {aiBusy ? (
          <div className="ui-empty" style={{ padding: 30 }}>
            <Spinner size={20} />
            <div className="ui-muted">正在阅读笔记并拆成最小问答卡…</div>
          </div>
        ) : aiCards.length ? (
          <div className="ui-stack" style={{ maxHeight: 420, overflowY: 'auto' }}>
            {aiCards.map((c, i) => (
              <div key={i} className="ui-card" style={{ padding: 12 }}>
                <div className="ui-row" style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>{c.front}</div>
                    <div className="ui-muted">{c.back}</div>
                    {c.tags?.length > 0 && <div className="ui-row" style={{ marginTop: 6 }}>{c.tags.map((t) => <Tag key={t}>#{t}</Tag>)}</div>}
                  </div>
                  <IconBtn label="移除" onClick={() => setAiCards((list) => list.filter((_, idx) => idx !== i))}><X size={13} /></IconBtn>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="ui-muted">没有生成可用的卡片，请重试或换一个模型。</div>
        )}
      </Modal>

      {noteMenu ? (
        <div
          className="vault-context-menu"
          role="menu"
          aria-label={`${noteMenu.title} 的笔记菜单`}
          style={{ left: noteMenu.x, top: noteMenu.y }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="vault-context-title">{noteMenu.title}</div>
          <button type="button" role="menuitem" onClick={() => selectNote(noteMenu.path)}><FileText size={12} /><span>打开</span></button>
          <button type="button" role="menuitem" onClick={() => startRename(notes.find((n) => n.path === noteMenu.path) || noteMenu)}><FilePlus2 size={12} /><span>重命名</span></button>
          <button type="button" role="menuitem" onClick={() => copyNoteLink(notes.find((n) => n.path === noteMenu.path) || noteMenu)}><Link2 size={12} /><span>复制双链</span></button>
          <button type="button" role="menuitem" onClick={() => moveNoteToCanvas(notes.find((n) => n.path === noteMenu.path) || noteMenu)}><Network size={12} /><span>移到画布</span></button>
          <button type="button" role="menuitem" onClick={() => askAIAboutNote(notes.find((n) => n.path === noteMenu.path) || noteMenu)}><MessageSquare size={12} /><span>问 AI</span></button>
          <button type="button" role="menuitem" onClick={() => exportNote(notes.find((n) => n.path === noteMenu.path) || noteMenu)}><Download size={12} /><span>导出 Markdown</span></button>
          <div className="vault-context-sep" />
          <button type="button" role="menuitem" onClick={() => { setFavorites(toggleFavorite(noteMenu.path)); setNoteMenu(null); showToast(favorites.has(noteMenu.path) ? '已取消收藏' : '已收藏这篇笔记', 'success') }}><Star size={12} /><span>{favorites.has(noteMenu.path) ? '取消收藏' : '收藏'}</span></button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => { setDeleteTarget(notes.find((n) => n.path === noteMenu.path) || noteMenu); setNoteMenu(null) }}><Trash2 size={12} /><span>删除（移到回收站）</span></button>
        </div>
      ) : null}

      <SwipeToast toast={toast} />
    </div>
  )
}