import React, { useMemo, useState } from 'react'
import { FileCode2, FileText, Table2 } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import CopyButton from '../../components/motion/CopyButton.jsx'
import Markdown from '../../lib/markdown.jsx'

// 只从消息正文里提取「真实存在的」代码块、Markdown 表格与显式文件名。
// 没有随消息附带正文的文件只显示名字与来源，不编造内容。
const FILE_EXT = 'md|markdown|txt|js|jsx|mjs|cjs|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|json|jsonl|ya?ml|toml|ini|css|scss|sass|less|html?|xml|sql|sh|bash|zsh|ps1|csv|tsv|xlsx?|docx?|pdf|zip|tar|gz|png|jpe?g|svg|webp'
const FILE_NAME = new RegExp(`\`([A-Za-z0-9_@./-]+\\.(?:${FILE_EXT}))\``, 'gi')
const FILE_LINK = new RegExp(`\\[([^\\]]{1,120}\\.(?:${FILE_EXT}))\\]\\(([^)\\s]+)\\)`, 'gi')
const TABLE_LINE = /^\s*\|.*\|\s*$/
const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/

function langLabel(lang) {
  const key = String(lang || '').toLowerCase()
  if (!key) return '代码'
  const map = {
    js: 'JavaScript', jsx: 'JSX', ts: 'TypeScript', tsx: 'TSX', py: 'Python', rb: 'Ruby',
    sh: 'Shell', bash: 'Shell', zsh: 'Shell', json: 'JSON', yml: 'YAML', yaml: 'YAML',
    css: 'CSS', html: 'HTML', sql: 'SQL', md: 'Markdown', mermaid: 'Mermaid', tex: 'LaTeX',
  }
  return map[key] || key
}

function pushUnique(out, seen, item) {
  const key = `${item.kind}:${String(item.name || item.title || '').slice(0, 40)}:${String(item.text || '').slice(0, 60)}`
  if (seen.has(key)) return
  seen.add(key)
  out.push(item)
}

export function extractArtifacts(input, limit = 8) {
  const source = String(input || '')
  if (!source.trim()) return []
  const out = []
  const seen = new Set()

  const fence = /```([^\n`]*)\n([\s\S]*?)```/g
  let match
  let codeIndex = 0
  while ((match = fence.exec(source))) {
    const info = String(match[1] || '').trim()
    const lang = info.split(/\s+/)[0] || ''
    const text = String(match[2] || '').replace(/\s+$/, '')
    if (text.trim().length < 12) continue
    codeIndex += 1
    const hinted = text.match(/^\s*(?:\/\/|#|--|<!--)\s*([A-Za-z0-9_@./-]+\.[A-Za-z0-9]{1,10})/)
    const name = hinted?.[1] || ''
    pushUnique(out, seen, {
      kind: 'code',
      lang,
      name,
      title: name || `${langLabel(lang)} ${codeIndex > 1 ? codeIndex : ''}`.trim(),
      meta: `${langLabel(lang)} · ${text.split('\n').length} 行`,
      text,
    })
  }

  // 文件名只在围栏外扫描，避免把代码里的字符串误判成附件。
  const unfenced = source.replace(/```[\s\S]*?```/g, '\n')
  const lines = unfenced.split('\n')
  let tableIndex = 0
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (!TABLE_LINE.test(lines[i]) || !TABLE_SEP.test(lines[i + 1])) continue
    const rows = [lines[i], lines[i + 1]]
    let j = i + 2
    while (j < lines.length && TABLE_LINE.test(lines[j])) {
      rows.push(lines[j])
      j += 1
    }
    const body = rows.join('\n')
    tableIndex += 1
    const columns = Math.max(1, (rows[0].split('|').filter((cell) => cell.trim()).length || 1))
    pushUnique(out, seen, {
      kind: 'table',
      title: tableIndex > 1 ? `表格 ${tableIndex}` : '表格',
      meta: `${columns} 列 · ${Math.max(0, rows.length - 2)} 行`,
      text: body,
    })
    i = j - 1
  }

  // 文件名只在围栏外扫描，避免把代码里的字符串误判成附件。
  let fileMatch
  FILE_NAME.lastIndex = 0
  while ((fileMatch = FILE_NAME.exec(unfenced))) {
    const name = fileMatch[1]
    pushUnique(out, seen, {
      kind: 'file',
      name,
      title: name,
      meta: '文件名 · 点击预览',
      text: '',
    })
  }
  FILE_LINK.lastIndex = 0
  while ((fileMatch = FILE_LINK.exec(unfenced))) {
    const name = fileMatch[1]
    const url = fileMatch[2]
    const href = /^(https?:\/\/|mailto:|\/)/i.test(url) ? url : ''
    pushUnique(out, seen, {
      kind: 'file',
      name,
      title: name,
      meta: href ? '链接附件' : '文件名',
      href,
      text: '',
    })
  }

  return out.slice(0, limit)
}

function iconOf(item) {
  if (item.kind === 'code') return FileCode2
  if (item.kind === 'table') return Table2
  return FileText
}

export function ArtifactChips({ text, onOpen, max = 6, className = '' }) {
  const items = useMemo(() => extractArtifacts(text, max), [text, max])
  if (!items.length) return null
  return (
    <div className={`tg10-files${className ? ` ${className}` : ''}`} aria-label="产出附件">
      {items.map((item, index) => {
        const Icon = iconOf(item)
        return (
          <button
            key={`${item.kind}_${item.title}_${index}`}
            type="button"
            className={`tg10-file-chip is-${item.kind}`}
            onClick={() => onOpen?.(item)}
            title={`${item.title} · ${item.meta}`}
          >
            <Icon size={10} />
            <b>{item.title}</b>
            <span>{item.meta}</span>
          </button>
        )
      })}
    </div>
  )
}

export function ArtifactPreview({ artifact, onClose }) {
  const open = Boolean(artifact)
  const kindLabel = artifact?.kind === 'code' ? '代码' : artifact?.kind === 'table' ? '表格' : '文件'
  const body = artifact ? (
    artifact.kind === 'code' ? (
      <pre className="tg10-art-pre"><code>{artifact.text}</code></pre>
    ) : artifact.kind === 'table' ? (
      <div className="tg10-art-table tg-md"><Markdown text={artifact.text} /></div>
    ) : (
      <div className="tg10-art-file">
        <div className="tg10-art-file-glyph"><FileText size={26} /></div>
        <b>{artifact.name || artifact.title}</b>
        <p>{artifact.href ? '这条消息附带了一个外部链接。内容不在本地，打开前请确认来源可信。' : '消息里只提到了这个文件名，没有附带文件正文。这里只展示名称，不冒充文件内容。'}</p>
        {artifact.href ? (
          <a href={artifact.href} target="_blank" rel="noreferrer" className="tg10-art-link">打开附件链接</a>
        ) : null}
      </div>
    )
  ) : null

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={artifact?.title || '产出预览'}
      subtitle={artifact ? `${kindLabel} · ${artifact.meta || ''}` : ''}
      width={860}
      footer={artifact ? (
        <div className="tg10-art-actions">
          <CopyButton
            text={artifact.text || artifact.name || artifact.title || ''}
            compact
            labels={{ copy: artifact.kind === 'file' ? '复制文件名' : '复制内容', copied: '已复制' }}
          />
          <button type="button" className="tg10-art-close" onClick={onClose}>关闭</button>
        </div>
      ) : null}
    >
      {body}
    </Modal>
  )
}

export function ArtifactBlock({ text, max = 6 }) {
  const [preview, setPreview] = useState(null)
  return (
    <>
      <ArtifactChips text={text} max={max} onOpen={setPreview} />
      <ArtifactPreview artifact={preview} onClose={() => setPreview(null)} />
    </>
  )
}