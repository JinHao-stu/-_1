import React, { useMemo, useState } from 'react'
import { Download, FileCode2, FolderTree, Import, RefreshCw, Sparkles } from 'lucide-react'
import { Btn, IconBtn, Spinner } from '../../components/ui/ui.jsx'
import MermaidBlock from '../../components/MermaidBlock.jsx'
import { mindmapToMermaid } from '../../lib/mindmap.js'

function download(name, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

// Mermaid 工作台：左侧源码、右侧实时渲染（复用项目已有的 MermaidBlock），
// 支持把当前导图填进来、导出 .mmd、以及把源码导入成新的树分支。
export default function MermaidStudio({ tree, readOnly, busy, onImportSource, onRequestFile, showToast }) {
  const [source, setSource] = useState(() => mindmapToMermaid(tree))
  const [previewKey, setPreviewKey] = useState(0)
  const generated = useMemo(() => mindmapToMermaid(tree), [tree])
  const dirty = source !== generated

  const fillFromTree = () => {
    setSource(generated)
    setPreviewKey((value) => value + 1)
    showToast?.('已用当前导图填充 Mermaid 源码', 'success')
  }

  const importIt = () => {
    if (!source.trim()) { showToast?.('先写一点 Mermaid 源码，或点「从导图填入」', 'warn'); return }
    onImportSource(source)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source)
      showToast?.('Mermaid 源码已复制', 'success')
    } catch {
      showToast?.('浏览器没有允许剪贴板，请手动选中复制', 'warn')
    }
  }

  return (
    <div className="mmmd">
      <div className="mmmd-bar">
        <div className="mmmd-title">
          <FileCode2 size={15} />
          <div>
            <strong>Mermaid 工作台</strong>
            <span>源码编辑 · 实时渲染 · 与导图互相转换</span>
          </div>
        </div>
        <div className="mmmd-actions">
          <Btn size="sm" variant="ghost" onClick={fillFromTree} icon={<RefreshCw size={12} />}>从导图填入</Btn>
          <Btn size="sm" variant="ghost" onClick={copy} icon={<FileCode2 size={12} />}>复制</Btn>
          <Btn size="sm" variant="ghost" onClick={() => download('mindmap.mmd', source, 'text/plain;charset=utf-8')} icon={<Download size={12} />}>下载 .mmd</Btn>
          <Btn size="sm" variant="primary" onClick={importIt} disabled={busy || readOnly} icon={busy ? <Spinner size={12} /> : <Import size={12} />}>
            {busy ? '导入中…' : '导入为新分支'}
          </Btn>
        </div>
      </div>
      <div className="mmmd-body">
        <section className="mmmd-pane mmmd-source">
          <div className="mmmd-pane-head">
            <span className="ui-mono">MERMAID SOURCE</span>
            {dirty ? <span className="mmmd-dirty">已基于导图之外编辑</span> : <span className="mmmd-synced">与导图一致</span>}
          </div>
          <textarea
            className="mmmd-textarea"
            value={source}
            spellCheck={false}
            onChange={(event) => setSource(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
            aria-label="Mermaid 源码"
            placeholder={'mindmap\n  中心主题\n    分支一\n    分支二'}
          />
          <div className="mmmd-file-row">
            <span className="ui-muted">也可以导入文件：</span>
            <button type="button" className="mmmd-file" onClick={() => onRequestFile?.('xmind')} disabled={busy}>
              <FolderTree size={12} /> .xmind
            </button>
            <button type="button" className="mmmd-file" onClick={() => onRequestFile?.('freemind')} disabled={busy}>
              <FolderTree size={12} /> .mm
            </button>
            <IconBtn label="刷新预览" onClick={() => setPreviewKey((value) => value + 1)}><Sparkles size={12} /></IconBtn>
          </div>
        </section>
        <section className="mmmd-pane mmmd-preview">
          <div className="mmmd-pane-head">
            <span className="ui-mono">LIVE PREVIEW</span>
            <span className="mmmd-synced">mermaid 11</span>
          </div>
          <div className="mmmd-preview-body">
            <MermaidBlock key={previewKey} code={source} />
          </div>
        </section>
      </div>
    </div>
  )
}