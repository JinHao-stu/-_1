import React, { useState } from 'react'
import { BookOpen, Clapperboard, FileText, Link2, Plus } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { Btn } from '../../components/ui/ui.jsx'
import { useApp } from '../../lib/app-context.jsx'

const KINDS = [
  { id: 'note', label: '念头 / 笔记', icon: FileText, folder: '知栖' },
  { id: 'book', label: '书 / 长文', icon: BookOpen, folder: '知栖/书' },
  { id: 'video', label: '剧 / 视频课', icon: Clapperboard, folder: '知栖/视频' },
]

/**
 * 放进宫殿：一格可以是一条笔记、一本书、一部剧或一门视频课。
 * 只创建一篇 Markdown（来源、目录骨架、阅读/观看进度），不复制用户的文件。
 */
export default function PalaceAdd({ open, onClose, onDone }) {
  const { createNote, refreshVault } = useApp()
  const [kind, setKind] = useState('note')
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [toc, setToc] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    const name = title.trim()
    if (!name || busy) return
    setBusy(true)
    setError('')
    try {
      const meta = KINDS.find((item) => item.id === kind) || KINDS[0]
      const tocLines = toc.split('\n').map((line) => line.trim()).filter(Boolean)
      const content = [
        `# ${name}`,
        '',
        url.trim() ? `> 来源：${url.trim()}` : '',
        '',
        `## ${kind === 'video' ? '观看进度' : '阅读进度'}`,
        tocLines.length
          ? tocLines.map((line) => `## ${line.replace(/^#+\s*/, '')}`).join('\n\n')
          : (kind === 'video'
            ? '## 第 1 集\n\n## 第 2 集\n\n## 第 3 集'
            : '## 第一节\n\n## 第二节\n\n## 第三节'),
        '',
        '## 笔记',
        '',
        '（在这里写摘录、想法和问题；也可以点「和这一格聊」让 AI 一起读。）',
      ].filter((line) => line !== null).join('\n')
      await createNote({ title: name, folder: meta.folder, content })
      await refreshVault?.()
      onDone?.({ title: name, kind })
      onClose?.()
      setTitle('')
      setUrl('')
      setToc('')
    } catch (err) {
      setError(String(err?.message || '放进宫殿失败').slice(0, 200))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="放进宫殿" subtitle="一格可以是一条笔记、一本书、一部剧或一门视频课。只创建 Markdown 骨架，不复制、不改动你的原文件。" width={620}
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
        <label className="palace-add-field"><span>名字</span><input className="ui-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：《反脆弱》/ 一档播客 / 一个念头" autoFocus /></label>
        <label className="palace-add-field"><span>来源链接（可选）</span><input className="ui-input" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…（书/视频/网页）" /></label>
        <label className="palace-add-field"><span>目录 / 分集（可选，一行一节）</span><textarea className="ui-textarea" rows={4} value={toc} onChange={(event) => setToc(event.target.value)} placeholder={'第一章 反脆弱\n第二章 随机性\n第三章 选择权'} /></label>
        {error ? <p className="palace-add-error">{error}</p> : null}
        <p className="palace-add-hint"><Link2 size={11} /> 创建后在宫殿里点开这一格：进度、卡片、灵感、和这一格聊都会在同一个房间。</p>
      </div>
    </Modal>
  )
}
