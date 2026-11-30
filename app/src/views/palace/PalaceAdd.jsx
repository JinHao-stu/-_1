import React, { useMemo, useRef, useState } from 'react'
import {
  BookOpen, Clapperboard, FileText, Link2, Loader2, Plus, RefreshCw, Sparkles, Upload, Wand2,
} from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn } from '../../components/ui/ui.jsx'
import { getJson } from '../../lib/api.js'
import { useApp } from '../../lib/app-context.jsx'
import { deletePalaceFile, fetchVideoMeta, palaceFileMarker, putPalaceFile, readEpubMeta, readPdfMeta, readPdfTocByOcr } from './files.js'

const KINDS = [
  { id: 'note', label: '念头 / 笔记', icon: FileText, folder: '知栖' },
  { id: 'book', label: '书 / 长文', icon: BookOpen, folder: '知栖/书' },
  { id: 'video', label: '剧 / 视频课', icon: Clapperboard, folder: '知栖/视频' },
]

const AI_SYSTEM = [
  '你在帮用户把一样东西放进他的记忆宫殿。只输出 JSON，不要代码块：',
  '{"kind":"note|book|video","title":"干净的名字，去掉“我想看/我在追/帮我记”等口语","url":"如果输入里有链接就原样保留，否则空字符串","toc":["目录或分集，一行一条"],"note":"一句你怎么理解这样东西"}',
  '规则：不要编造不存在的章节；用户只给了一个念头时 toc 为空数组；书名不要加书名号以外的装饰。',
].join('\n')

function safeJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(raw) } catch { /* slice */ }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)) } catch { /* ignore */ }
  }
  return null
}

const VIDEO_HOST = /(bilibili\.com|b23\.tv|youtube\.com|youtu\.be)/i

/**
 * 放进宫殿：一格可以是一条笔记、一本书、一部剧或一门视频课。
 * EPUB / PDF 只在本机存一份（IndexedDB），笔记里只留一个标记；
 * 视频链接可以在本地服务里读 B 站分集，读不到时明确要求手填，不假装有目录。
 */
export default function PalaceAdd({ open, onClose, onDone }) {
  const { createNote, refreshVault, activeProfile, canChat } = useApp()
  const fileInputRef = useRef(null)
  const [kind, setKind] = useState('note')
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [toc, setToc] = useState('')
  const [pendingFile, setPendingFile] = useState(null)
  const [fileBusy, setFileBusy] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [videoBusy, setVideoBusy] = useState(false)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [ocrProgress, setOcrProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [aiNote, setAiNote] = useState('')

  const tocLines = useMemo(() => toc.split('\n').map((line) => line.trim()).filter(Boolean), [toc])
  const canVideo = VIDEO_HOST.test(url.trim())

  const reset = () => {
    setTitle('')
    setUrl('')
    setToc('')
    setPendingFile(null)
    setAiNote('')
    setError('')
  }

  const pickFile = async (file) => {
    if (!file) return
    const isEpub = /\.epub$/i.test(file.name) || file.type === 'application/epub+zip'
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
    if (!isEpub && !isPdf) {
      setError('目前只支持 EPUB 和 PDF；其他格式可以记成一条笔记，或先转成 PDF。')
      return
    }
    setFileBusy(true)
    setError('')
    setAiNote('')
    try {
      if (isEpub) {
        const meta = await readEpubMeta(file)
        setPendingFile({ file, type: 'epub', meta })
        setKind('book')
        if (!title.trim()) setTitle(meta.title)
        if (meta.toc.length) setToc(meta.toc.map((item) => `${'  '.repeat(item.depth)}${item.label}`).join('\n'))
        setAiNote(`已从书里读出 ${meta.toc.length} 节目录${meta.author ? ` · ${meta.author}` : ''}。文件只存在这台机器。`)
      } else {
        const meta = await readPdfMeta(file)
        setPendingFile({ file, type: 'pdf', meta })
        setKind('book')
        if (!title.trim()) setTitle(meta.title)
        if (meta.toc.length) setToc(meta.toc.map((item) => `${'  '.repeat(item.depth)}${item.label}`).join('\n'))
        setAiNote(`已读出 ${meta.pages} 页、${meta.toc.length} 节目录${meta.source === 'outline' ? '（来自 PDF 书签）' : meta.source === 'text' ? '（从正文标题推断）' : ''}。扫描版若没有目录，可以手动补。`)
      }
    } catch (err) {
      setError(String(err?.message || '读不了这个文件').slice(0, 220))
    } finally {
      setFileBusy(false)
    }
  }

  const askAi = async () => {
    const source = [title.trim(), url.trim()].filter(Boolean).join('\n')
    if (!source || aiBusy) return
    if (!canChat) { setError('还没有接入模型；可以先手动填写，或在设置里配置 API。'); return }
    setAiBusy(true)
    setError('')
    setAiNote('')
    try {
      const data = await getJson({
        system: AI_SYSTEM,
        messages: [{ role: 'user', content: `用户输入：${source}` }],
        profileId: activeProfile?.id,
        temperature: 0.2,
        maxTokens: 900,
        task: 'json',
      })
      const parsed = safeJson(data?.text || data?.message || data)
      if (!parsed) throw new Error('AI 没有返回可解析的结果')
      const nextKind = ['note', 'book', 'video'].includes(parsed.kind) ? parsed.kind : kind
      setKind(nextKind)
      if (parsed.title) setTitle(String(parsed.title).slice(0, 120))
      if (parsed.url) setUrl(String(parsed.url).slice(0, 900))
      if (Array.isArray(parsed.toc) && parsed.toc.length) setToc(parsed.toc.map((line) => String(line).slice(0, 160)).join('\n'))
      setAiNote(String(parsed.note || '已经替你分好类，提交前可以再改。').slice(0, 300))
      if (nextKind === 'video' && VIDEO_HOST.test(String(parsed.url || url))) {
        await readVideo(String(parsed.url || url), { quiet: true })
      }
    } catch (err) {
      setError(String(err?.message || 'AI 整理失败').slice(0, 220))
    } finally {
      setAiBusy(false)
    }
  }

  const readVideo = async (target = url, { quiet = false } = {}) => {
    const link = String(target || '').trim()
    if (!link || videoBusy) return
    setVideoBusy(true)
    if (!quiet) setError('')
    try {
      const data = await fetchVideoMeta(link)
      if (data?.title && !title.trim()) setTitle(String(data.title).slice(0, 120))
      if (Array.isArray(data?.episodes) && data.episodes.length) {
        setToc(data.episodes.map((episode) => String(episode?.title || episode?.part || episode).slice(0, 160)).join('\n'))
        setAiNote(`读到 ${data.episodes.length} 集，已填进目录。`)
      } else if (!quiet) {
        setAiNote(data?.note || '这个链接没有公开分集；可以先建格，之后手动补。')
      }
    } catch (err) {
      if (!quiet) setError(String(err?.message || '没有读到分集，可以手动填目录').slice(0, 220))
    } finally {
      setVideoBusy(false)
    }
  }

  const ocrPdf = async () => {
    if (!pendingFile || pendingFile.type !== 'pdf' || ocrBusy) return
    setOcrBusy(true)
    setError('')
    setOcrProgress('准备本地 OCR…')
    try {
      const meta = await readPdfTocByOcr(pendingFile.file, {
        onProgress: (progress) => setOcrProgress(`${progress?.status || '识别中'} · ${Math.round((Number(progress?.progress) || 0) * 100)}%`),
      })
      if (meta.toc.length) {
        setToc(meta.toc.map((item) => item.label).join('\n'))
        setAiNote(`OCR 读出 ${meta.pages} 页，找到 ${meta.toc.length} 个像标题的行；提交前可以再改。`)
      } else {
        setAiNote(`OCR 读了 ${meta.pages} 页（${meta.chars} 字），但没有找到明显标题；可以手动补目录。`)
      }
    } catch (err) {
      setError(String(err?.message || 'OCR 失败；可以手动填目录').slice(0, 220))
    } finally {
      setOcrBusy(false)
      setOcrProgress('')
    }
  }

  const submit = async () => {
    const name = title.trim()
    if (!name || busy) return
    setBusy(true)
    setError('')
    let stored = null
    try {
      if (pendingFile) stored = await putPalaceFile(pendingFile.file, { name: pendingFile.file.name, type: pendingFile.type })
      const meta = KINDS.find((item) => item.id === kind) || KINDS[0]
      const sections = tocLines.length
        ? tocLines.map((line) => `### ${line.replace(/^#+\s*/, '')}`).join('\n\n')
        : (kind === 'video'
          ? '### 第 1 集\n\n### 第 2 集\n\n### 第 3 集'
          : '### 第一节\n\n### 第二节\n\n### 第三节')
      const content = [
        url.trim() ? `> 来源：${url.trim()}` : '',
        stored ? `> 本地文件：${stored.name}（只存在这台机器，不会上传）` : '',
        stored ? palaceFileMarker({ id: stored.id, type: stored.type }) : '',
        '',
        '**目录**',
        '',
        sections,
        '',
        '**笔记**',
        '',
        '（在这里写摘录、想法和问题；也可以点「读原文」或「和这一格聊」。）',
      ].filter((line) => line !== null).join('\n')
      await createNote({ title: name, folder: meta.folder, content })
      await refreshVault?.()
      onDone?.({ title: name, kind })
      onClose?.()
      reset()
    } catch (err) {
      if (stored) await deletePalaceFile(stored.id).catch(() => undefined)
      setError(String(err?.message || '放进宫殿失败').slice(0, 220))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="放进宫殿" subtitle="书、剧、视频课或一个念头。EPUB / PDF 只在这台机器存一份，不复制、不改动原文件。" width={640}
      footer={(
        <>
          <Btn variant="ghost" size="sm" onClick={onClose} disabled={busy}>取消</Btn>
          <Btn variant="primary" size="sm" onClick={submit} disabled={busy || !title.trim()} icon={busy ? null : <Plus size={12} />}>{busy ? '放进中…' : '放进这一格'}</Btn>
        </>
      )}>
      <div className="palace-add">
        <div className="palace-add-kinds" role="group" aria-label="放进宫殿的类型">
          {KINDS.map((item) => (
            <button key={item.id} type="button" className={kind === item.id ? 'is-on' : ''} onClick={() => setKind(item.id)}>
              <item.icon size={14} /> {item.label}
            </button>
          ))}
        </div>

        <div className="palace-add-drop">
          <button type="button" className="palace-add-file" onClick={() => fileInputRef.current?.click()} disabled={fileBusy || busy}>
            {fileBusy ? <Loader2 size={16} className="ui-spin" /> : <Upload size={16} />}
            <span>{pendingFile ? pendingFile.file.name : '选本地 EPUB / PDF'}</span>
            {pendingFile ? <small>{pendingFile.file.size >= 1024 * 1024 ? `${(pendingFile.file.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(pendingFile.file.size / 1024))} KB`} · 只存本机</small> : <small>EPUB 会读出目录；PDF 用浏览器阅读</small>}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".epub,.pdf,application/epub+zip,application/pdf"
            hidden
            onChange={(event) => { pickFile(event.target.files?.[0]); event.target.value = '' }}
          />
          {pendingFile ? <button type="button" className="mp-text-btn" onClick={() => setPendingFile(null)}>移除文件</button> : null}
        </div>

        {pendingFile?.type === 'pdf' && !tocLines.length ? (
          <div className="palace-add-ocr">
            <button type="button" className="mp-text-btn" onClick={ocrPdf} disabled={ocrBusy}>
              {ocrBusy ? <Loader2 size={11} className="ui-spin" /> : <Wand2 size={11} />} {ocrBusy ? (ocrProgress || '正在识别…') : 'OCR 找目录'}
            </button>
            <span>扫描版没有书签时用；只在本机识别，可能要一两分钟。</span>
          </div>
        ) : null}

        <label className="palace-add-field"><span>名字</span><input className="ui-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：《反脆弱》/ 一档播客 / 一个念头" autoFocus /></label>
        <div className="palace-add-row">
          <label className="palace-add-field"><span>来源链接（可选）</span><input className="ui-input" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…（书/视频/网页）" /></label>
          {canVideo ? (
            <button type="button" className="mp-text-btn palace-add-inline" onClick={() => readVideo()} disabled={videoBusy}>
              {videoBusy ? <Loader2 size={11} className="ui-spin" /> : <RefreshCw size={11} />} 读取分集
            </button>
          ) : null}
        </div>
        <label className="palace-add-field"><span>目录 / 分集（可选，一行一节）</span><textarea className="ui-textarea" rows={5} value={toc} onChange={(event) => setToc(event.target.value)} placeholder={'第一章 反脆弱\n第二章 随机性\n第三章 选择权'} /></label>

        <div className="palace-add-ai">
          <button type="button" className="mp-text-btn mp-primary" onClick={askAi} disabled={aiBusy || (!title.trim() && !url.trim())}>
            {aiBusy ? <><Loader2 size={11} className="ui-spin" /> 正在分拣…</> : <><Wand2 size={11} /> 交给 AI 整理</>}
          </button>
          <span className="mp-room-note"><Sparkles size={10} /> 只分类、起名、列目录；不会替你写笔记，也不会把文件传走。</span>
        </div>
        {aiNote ? <p className="palace-add-note">{aiNote}</p> : null}
        {error ? <p className="palace-add-error">{error}</p> : null}
        <p className="palace-add-hint"><Link2 size={11} /> 创建后在宫殿里点开这一格：读原文、进度、卡片、灵感、和这一格聊都在同一个房间。</p>
      </div>
    </Modal>
  )
}