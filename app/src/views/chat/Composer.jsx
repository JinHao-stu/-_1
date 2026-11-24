import React, { useEffect, useRef, useState } from 'react'
import { ArrowUp, FileText, ListTree, Puzzle, Sparkles, Square, X } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import ToolDock from '../../components/chat/ToolDock.jsx'
import { extractFileApi } from '../../lib/api.js'
import { parseDocumentFile } from '../../lib/parse-file.js'
import VoicePill from '../../components/bits/micro/VoicePill.jsx'
import '../../styles/chat-tools.css'

// 统一入口输入框：首页 hero 与对话底部 dock 共用。
export default function Composer({
  value,
  onChange,
  onSend,
  onStop,
  streaming = false,
  disabled = false,
  large = false,
  placeholder = '今天想弄懂什么？',
  mode = 'auto',
  onModeChange,
  attachments = [],
  onAttachmentsChange,
  toolChips = [],
  onAddToolChip,
  onRemoveToolChip,
  planMode = false,
  onTogglePlan,
  skills = [],
  plugins = [],
  onResearch,
  onLab,
  onTimer,
  hint,
  hintTone,
  profileLabel,
  autoFocus = false,
  strict = false,
  onToggleStrict,
}) {
  const ref = useRef(null)
  const fileRef = useRef(null)
  const [reading, setReading] = useState(false)
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(220, el.scrollHeight)}px`
  }, [value])

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  const send = () => {
    const text = String(value || '').trim()
    if ((!text && !attachments.length) || disabled || streaming) return
    onSend?.(text, attachments)
  }

  const pickFiles = async (fileList) => {
    const files = [...(fileList || [])].slice(0, 4)
    if (!files.length) return
    setReading(true)
    setError('')
    try {
      const added = []
      for (const file of files) {
        if (file.size > 12 * 1024 * 1024) { setError(`${file.name} 超过 12MB`); continue }
        const ext = (file.name.split('.').pop() || '').toLowerCase()
        if (['pdf', 'docx', 'doc', 'rtf', 'html', 'htm'].includes(ext) || file.type.includes('pdf') || file.type.includes('wordprocessingml')) {
          let parsed = null
          if (ext === 'html' || ext === 'htm') {
            const raw = await file.text()
            const body = new DOMParser().parseFromString(raw, 'text/html').body
            parsed = { text: String(body?.innerText || body?.textContent || '').slice(0, 300000), kind: 'html' }
          } else {
            try { parsed = await parseDocumentFile(file) } catch { parsed = null }
          }
          if (!parsed?.text && (ext === 'doc' || ext === 'rtf')) {
            const buffer = await file.arrayBuffer()
            const bytes = new Uint8Array(buffer)
            let binary = ''
            const chunk = 0x8000
            for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
            const data = btoa(binary)
            const res = await extractFileApi({ name: file.name, mime: file.type, data })
            if (res?.text) parsed = res
          }
          if (!parsed?.text) throw new Error(`${file.name} 没有提取到正文（PDF 可尝试重新导出为文本型 PDF）`)
          added.push({ name: file.name, size: file.size, content: parsed.text, kind: parsed.kind, pages: parsed.pages, truncated: parsed.truncated })
        } else if (/\.(md|markdown|txt|json|csv|tex|bib|xml|log)$/i.test(file.name) || file.type.startsWith('text/')) {
          const content = await file.text()
          added.push({ name: file.name, size: file.size, content: content.slice(0, 120000), kind: 'text' })
        } else {
          setError(`${file.name}：暂不支持该类型`)
        }
      }
      if (added.length) onAttachmentsChange?.([...attachments, ...added].slice(0, 4))
    } catch (err) {
      setError(err.message || '文件解析失败')
    } finally {
      setReading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  const chips = Array.isArray(toolChips) ? toolChips : []

  return (
    <div className={`composer${large ? ' is-large' : ''}`}>
      {(attachments.length > 0 || planMode || chips.length > 0) && (
        <div className="composer-chips">
          {planMode && (
            <span className="composer-chip is-plan">
              <ListTree size={11} /> 计划模式
              <button type="button" aria-label="关闭计划模式" onClick={() => onTogglePlan?.()}>
                <X size={11} />
              </button>
            </span>
          )}
          {chips.map((chip) => (
            <span key={`${chip.type}:${chip.id}`} className={`composer-chip is-${chip.type}`}>
              {chip.type === 'plugin' ? <Puzzle size={11} /> : <Sparkles size={11} />}
              {(chip.type === 'plugin' ? '插件 · ' : '技能 · ') + chip.name}
              <button type="button" aria-label={`移除 ${chip.name}`} onClick={() => onRemoveToolChip?.(chip)}>
                <X size={11} />
              </button>
            </span>
          ))}
          {attachments.map((a, i) => (
            <span key={`${a.name}-${i}`} className="attach-chip">
              <button type="button" onClick={() => setPreview(a)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: 'transparent', color: 'inherit', fontSize: 'inherit' }}>
                <FileText size={11} /> {a.name}{a.pages ? ` · ${a.pages}页` : ''}
              </button>
              <button type="button" aria-label="移除附件" onClick={() => onAttachmentsChange?.(attachments.filter((_, idx) => idx !== i))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        className="composer-input"
        rows={1}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={onKeyDown}
        disabled={disabled}
        aria-label="输入消息"
      />
      <div className="composer-bar">
        <ToolDock
          onUpload={() => fileRef.current?.click()}
          planMode={planMode}
          onTogglePlan={onTogglePlan}
          onResearch={onResearch}
          onLab={onLab}
          onTimer={onTimer}
          skills={skills}
          plugins={plugins}
          onPickTool={onAddToolChip}
        />
        {reading && <span className="composer-mode" aria-live="polite">解析中…</span>}
        <span className="ui-spacer" />
        {profileLabel && (
          <span className="ui-mono" style={{ marginRight: 4, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {profileLabel}
          </span>
        )}
        <VoicePill
          size={30}
          accentColor="var(--accent)"
          iconColor="var(--ink-2)"
          background="var(--bg-glass)"
          onTranscript={(t) => {
          const q = String(t || '').trim()
          if (!q) return
          const next = String(value || '').trim() ? `${String(value).trimEnd()} ${q}` : q
          onChange?.(next)
          requestAnimationFrame(() => ref.current?.focus())
          }}
        />
        {streaming ? (
          <button type="button" className="composer-send" onClick={onStop} aria-label="停止生成" title="停止生成">
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button type="button" className="composer-send" onClick={send} disabled={disabled || (!value.trim() && !attachments.length)} aria-label="发送">
            <ArrowUp size={17} />
          </button>
        )}
      </div>
      <input ref={fileRef} type="file" multiple accept=".pdf,.docx,.doc,.rtf,.md,.markdown,.txt,.json,.csv,.tex,.bib,.xml,text/*" hidden onChange={(e) => pickFiles(e.target.files)} />
      {error && <div className="composer-hint" style={{ color: 'var(--sem-warn)', textAlign: 'left' }}>{error}</div>}
      <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.name || '文件预览'} subtitle={preview ? `${Math.round((preview.size || 0) / 1024)} KB${preview.truncated ? ' · 已截断' : ''}` : ''} width={760}>
        <pre style={{ maxHeight: '55vh', overflow: 'auto', whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono)', fontSize: 12.5, lineHeight: 1.7, color: 'var(--ink-1)' }}>{preview?.content || ''}</pre>
      </Modal>
      {hint && <div className="composer-hint" style={hintTone === 'warn' ? { color: 'var(--sem-warn)' } : undefined}>{hint}</div>}
    </div>
  )
}