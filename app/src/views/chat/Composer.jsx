import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, FileText, ListTree, MessageSquare, Paperclip, Pencil, Puzzle, Sparkles, Square, Users, X } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { extractFileApi } from '../../lib/api.js'
import { parseDocumentFile } from '../../lib/parse-file.js'
import { filterMentionItems, findMentionQuery, insertMention } from '../../lib/mentions.js'
import { appendTranscript } from '../../lib/speech.js'
import { useApp } from '../../lib/app-context.jsx'
import PlusMenu from '../../components/ai/PlusMenu.jsx'
import ModelSelector from '../../components/ai/ModelSelector.jsx'
import ContextChips from '../../components/ai/ContextChips.jsx'
import SpeechButton from '../../components/ai/SpeechButton.jsx'
import AiVoiceFallback from '../../components/ai/AiVoiceFallback.jsx'
import { useReasoningEffort, writeReasoningEffort } from '../../components/ai/chat-prefs.js'
import MarkerText, { Mark } from '../../components/motion/MarkerText.jsx'
import { MentionPicker, FileDrop } from '../../components/motion-kit/index.js'
import '../../styles/chat-tools.css'

function findSlashQuery(text, cursor = String(text || '').length) {
  const source = String(text || '')
  const position = Math.max(0, Math.min(Number.isFinite(Number(cursor)) ? Number(cursor) : source.length, source.length))
  const fragment = source.slice(0, position)
  const match = fragment.match(/(^|\s)\/([\w一-龥-]*)$/u)
  if (!match) return null
  const start = position - match[2].length - 1
  return { start, end: position, query: match[2] }
}

// 统一入口输入框：首页 hero 与对话底部 dock 共用。
// 底栏排布：+ 菜单 / 附件 / 语音 …… 模型与思考强度 / 发送；上下文 chips 在下方一行。
export default function Composer({
  value,
  onChange,
  onSend,
  onMentionSelect,
  queued = [],
  onSendQueued,
  onRemoveQueued,
  mentionItems = [],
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
  mcp = null,
  onResearch,
  onLab,
  onTimer,
  hint,
  hintTone,
  profileLabel,
  profiles = [],
  activeProfileId,
  onSelectProfile,
  onManageModels,
  onCreateProfile,
  sttProfileId,
  sttModel = 'whisper-1',
  sttPreferServer = false,
  offline = false,
  autoFocus = false,
  strict = false,
  onToggleStrict,
  onNavigate,
  contextItems = [],
  reasoningEffort,
  onReasoningEffortChange,
  focusSignal = 0,
  quotes = [],
  onUpdateQuote,
  onRemoveQuote,
  onPickTool,
  onAttachContext,
  slashItems = [],
}) {
  const chatEffort = useReasoningEffort()
  const effortValue = reasoningEffort || chatEffort
  const app = useApp()
  const composerRef = useRef(null)
  const ref = useRef(null)
  const fileRef = useRef(null)
  const mentionListRef = useRef(null)
  const sendingRef = useRef(false)
  const mentionListId = useId()
  const [reading, setReading] = useState(false)
  const [importProgress, setImportProgress] = useState(null)
  const importControllerRef = useRef(null)
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [mentionQuery, setMentionQuery] = useState(null)
  const [activeMention, setActiveMention] = useState(0)
  const [slashQuery, setSlashQuery] = useState(null)
  const [activeSlash, setActiveSlash] = useState(0)
  const [editingQuote, setEditingQuote] = useState(null)
  const [dragActive, setDragActive] = useState(false)
  const [speechNotice, setSpeechNotice] = useState('')
  const [speechFallback, setSpeechFallback] = useState(false)
  const [voiceFallbackOpen, setVoiceFallbackOpen] = useState(false)
  const mentionItemsSafe = Array.isArray(mentionItems) ? mentionItems : []
  const mentionMatches = useMemo(
    () => filterMentionItems(mentionItemsSafe, mentionQuery?.query || '', 8),
    [mentionItemsSafe, mentionQuery?.query],
  )
  const mentionOpen = Boolean(mentionQuery)
  const activeIndex = mentionMatches.length ? Math.max(0, Math.min(activeMention, mentionMatches.length - 1)) : -1
  const slashSource = Array.isArray(slashItems) ? slashItems : []
  const slashMatches = useMemo(() => {
    const q = String(slashQuery?.query || '').toLowerCase()
    const list = slashSource.filter((item) => {
      const hay = `${item.label || ''} ${item.name || ''} ${item.hint || ''} ${(item.aliases || []).join(' ')}`.toLowerCase()
      return !q || hay.includes(q)
    })
    return list.slice(0, 12)
  }, [slashSource, slashQuery?.query])
  const slashOpen = Boolean(slashQuery) && slashMatches.length > 0
  const activeSlashIndex = slashMatches.length ? Math.max(0, Math.min(activeSlash, slashMatches.length - 1)) : -1

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(220, el.scrollHeight)}px`
  }, [value])

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    if (focusSignal) ref.current?.focus()
  }, [focusSignal])

  useEffect(() => () => importControllerRef.current?.abort(), [])

  const importStatusText = () => {
    if (!importProgress) return '解析中…'
    const percent = Math.round((importProgress.progress || 0) * 100)
    if (importProgress.status === 'recognizing text') return `本地 OCR ${percent}%${importProgress.page ? ` · 第 ${importProgress.page}/${importProgress.pageCount || 1} 页` : ''}`
    if (importProgress.status === 'rendering page for OCR') return `渲染第 ${importProgress.page}/${importProgress.pageCount || 1} 页…`
    return `解析中 ${percent}%`
  }

  useEffect(() => {
    if (!mentionOpen || activeIndex < 0) return
    mentionListRef.current?.querySelector(`[id="${mentionListId}-${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [mentionOpen, activeIndex, mentionListId])

  useEffect(() => {
    if (!slashOpen || activeSlashIndex < 0) return
    const list = document.querySelector('.mk-mention-list')
    list?.querySelectorAll('.mk-mention-row')?.[activeSlashIndex]?.scrollIntoView({ block: 'nearest' })
  }, [slashOpen, activeSlashIndex])

  const applySlash = (item) => {
    if (!item) return
    const token = slashQuery
    if (token) {
      const next = `${String(value || '').slice(0, token.start)}${String(value || '').slice(token.end)}`.replace(/\s{2,}/g, ' ')
      onChange?.(next)
    }
    setSlashQuery(null)
    if (['skill', 'plugin', 'mcp', 'tool'].includes(item.kind)) onPickTool?.(item)
    else item.run?.(item)
    requestAnimationFrame(() => ref.current?.focus())
  }

  const send = async () => {
    const text = String(value || '').trim()
    if ((!text && !attachments.length) || disabled || streaming || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setMentionQuery(null)
    setSlashQuery(null)
    setError('')
    try {
      await onSend?.(text, attachments)
    } catch (err) {
      setError(err?.message || '发送失败，请重试')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const updateMentionQuery = (element) => {
    const slash = slashSource.length ? findSlashQuery(element.value, element.selectionStart) : null
    if (slash) {
      setSlashQuery(slash)
      setActiveSlash(0)
      setMentionQuery(null)
      return
    }
    setSlashQuery(null)
    if (!onMentionSelect && !mentionItemsSafe.length) {
      setMentionQuery(null)
      return
    }
    setMentionQuery(findMentionQuery(element.value, element.selectionStart))
    setActiveMention(0)
  }

  const selectMention = (item) => {
    if (!item) return
    const cursor = mentionQuery?.end ?? ref.current?.selectionStart ?? String(value || '').length
    const next = insertMention(String(value || ''), item, cursor)
    onChange?.(next.text)
    onMentionSelect?.(item)
    setMentionQuery(null)
    requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.setSelectionRange(next.cursor, next.cursor)
    })
  }

  const pickFiles = async (fileList) => {
    const files = [...(fileList || [])].slice(0, 4)
    if (!files.length) return
    importControllerRef.current?.abort()
    const controller = new AbortController()
    importControllerRef.current = controller
    setReading(true)
    setImportProgress(null)
    setError('')
    try {
      const added = []
      const warnings = []
      for (const file of files) {
        if (controller.signal.aborted) throw new DOMException('文件解析已取消', 'AbortError')
        if (file.size > 12 * 1024 * 1024) { setError(`${file.name} 超过 12MB`); continue }
        const ext = (file.name.split('.').pop() || '').toLowerCase()
        if (['pdf', 'docx', 'doc', 'rtf', 'html', 'htm', 'png', 'jpg', 'jpeg', 'webp'].includes(ext) || file.type.includes('pdf') || file.type.includes('wordprocessingml') || ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
          let parsed = null
          if (ext === 'html' || ext === 'htm') {
            const raw = await file.text()
            const body = new DOMParser().parseFromString(raw, 'text/html').body
            parsed = { text: String(body?.innerText || body?.textContent || '').slice(0, 300000), kind: 'html' }
          } else {
            parsed = await parseDocumentFile(file, {
              signal: controller.signal,
              onProgress: (progress) => setImportProgress({ name: file.name, ...progress }),
            })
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
          if (!parsed?.text) throw new Error(`${file.name} 没有提取到正文（扫描 PDF 与图片会自动进行本地 OCR）`)
          added.push({
            name: file.name,
            size: file.size,
            content: parsed.text,
            kind: parsed.kind,
            pages: parsed.pages,
            ocr: parsed.ocr,
            pageSources: parsed.pageSources,
            warnings: parsed.warnings,
            truncated: parsed.truncated,
          })
          if (parsed.warnings?.length) warnings.push(...parsed.warnings)
        } else if (/\.(md|markdown|txt|json|csv|tex|bib|xml|log)$/i.test(file.name) || file.type.startsWith('text/')) {
          const content = await file.text()
          added.push({ name: file.name, size: file.size, content: content.slice(0, 120000), kind: 'text' })
        } else {
          setError(`${file.name}：暂不支持该类型`)
        }
      }
      if (controller.signal.aborted) return
      if (added.length) onAttachmentsChange?.([...attachments, ...added].slice(0, 4))
      if (warnings.length) setError(`已保留可识别正文；${warnings.join('；')}`)
    } catch (err) {
      if (err?.name !== 'AbortError' && !controller.signal.aborted) setError(err.message || '文件解析失败')
    } finally {
      if (importControllerRef.current === controller) {
        importControllerRef.current = null
        setReading(false)
        setImportProgress(null)
      }
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return
    if (slashOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveSlash((current) => e.key === 'ArrowDown'
          ? (current + 1) % slashMatches.length
          : (current - 1 + slashMatches.length) % slashMatches.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        applySlash(slashMatches[activeSlashIndex])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setSlashQuery(null)
        return
      }
    }
    if (mentionOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (!mentionMatches.length) return
        setActiveMention((current) => e.key === 'ArrowDown'
          ? (current + 1) % mentionMatches.length
          : (current - 1 + mentionMatches.length) % mentionMatches.length)
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault()
        selectMention(mentionMatches[activeIndex])
        return
      }
      if (e.key === 'Escape' || e.key === 'Tab') {
        if (e.key === 'Escape') e.preventDefault()
        setMentionQuery(null)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  const chips = Array.isArray(toolChips) ? toolChips : []
  const referenceCount = useMemo(
    () => (String(value || '').match(/(^|\s)@[^\s@]+/g) || []).length,
    [value],
  )
  const contextList = useMemo(() => {
    const base = Array.isArray(contextItems) && contextItems.length
      ? contextItems
      : [
          { id: 'page', label: '页面', value: '对话' },
          { id: 'notes', label: '笔记', value: String(app?.notes?.length || 0), title: '当前可检索的笔记数量' },
          { id: 'due', label: '待复习', value: String(app?.cards?.stats?.due || 0), title: '今天到期的闪卡' },
          { id: 'memory', label: '记忆', value: String(app?.memory?.length || 0), title: '允许引用的记忆条数' },
        ]
    const list = [...base]
    if (attachments.length) {
      list.push({ id: 'attachments', label: '附件', value: String(attachments.length), icon: FileText, title: attachments.map((item) => item.name).join('、') })
    }
    if (referenceCount) {
      list.push({ id: 'references', label: '引用', value: String(referenceCount), icon: MessageSquare, title: '输入框里的 @ 引用数量' })
    }
    return list
  }, [contextItems, attachments, referenceCount, app?.notes?.length, app?.cards?.stats?.due, app?.memory?.length])

  return (
    <div
      className={`composer ai-composer${large ? ' is-large' : ''}${dragActive ? ' is-drag' : ''}`}
      onDragEnter={(event) => { if (event.dataTransfer?.types?.includes('Files')) { event.preventDefault(); setDragActive(true) } }}
      onDragOver={(event) => { if (event.dataTransfer?.types?.includes('Files')) { event.preventDefault(); setDragActive(true) } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragActive(false) }}
      onDrop={(event) => {
        if (!event.dataTransfer?.files?.length) return
        event.preventDefault()
        setDragActive(false)
        pickFiles(event.dataTransfer.files)
      }}
    >
      {queued.length > 0 && (
        <div className="composer-queue" aria-label="待发送的追问">
          <span className="composer-queue-label">{streaming ? '回答生成中 · 稍后自动发送' : `${queued.length} 条待发送`}</span>
          {queued.map((item) => (
            <div key={item.id} className="composer-queue-item">
              <span>{String(item.text || '').slice(0, 160)}</span>
              <button type="button" onClick={() => onSendQueued?.(item.id)} title="现在发送">发送</button>
              <button type="button" onClick={() => onRemoveQueued?.(item.id)} aria-label="删除这条追问">×</button>
            </div>
          ))}
        </div>
      )}
      {quotes.length > 0 && (
        <div className="composer-quotes" aria-label="引用上下文">
          {quotes.map((quote) => (
            <div
              key={quote.id}
              className={`composer-quote${editingQuote === quote.id ? ' is-editing' : ''}`}
              onClick={() => setEditingQuote((current) => current === quote.id ? null : quote.id)}
            >
              <MarkerText className="composer-quote-ink">
                <Mark variant={quote.variant || 'underline'}>{String(quote.text || '').slice(0, 220)}</Mark>
              </MarkerText>
              <span className="composer-quote-meta">
                <MessageSquare size={9} /> {quote.source || '选区'}
                {quote.role === 'assistant' ? ' · 助手' : quote.role === 'user' ? ' · 我' : ''}
              </span>
              {editingQuote === quote.id ? (
                <textarea
                  className="composer-quote-edit"
                  autoFocus
                  value={quote.text}
                  rows={2}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => onUpdateQuote?.(quote.id, { text: event.target.value })}
                  onBlur={() => setEditingQuote(null)}
                  aria-label="编辑引用内容"
                />
              ) : null}
              <span className="composer-quote-actions">
                <button type="button" onClick={(event) => { event.stopPropagation(); setEditingQuote(quote.id) }} aria-label="编辑引用"><Pencil size={10} /></button>
                <button type="button" onClick={(event) => { event.stopPropagation(); onRemoveQuote?.(quote.id) }} aria-label="删除引用"><X size={10} /></button>
              </span>
            </div>
          ))}
        </div>
      )}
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
                <FileText size={11} /> {a.name}{a.pages ? ` · ${a.pages}页` : ''}{a.ocr ? ' · OCR' : ''}
              </button>
              <button type="button" aria-label="移除附件" onClick={() => onAttachmentsChange?.(attachments.filter((_, idx) => idx !== i))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {mentionOpen && (
        <MentionPicker
          open
          items={mentionMatches.map((item) => ({
            ...item,
            hint: item.kind === 'conversation' ? '对话上下文 · 注入最近消息' : item.kind === 'member' ? `${item.teamName || '专家团'} · 成员` : '专家团',
          }))}
          activeIndex={activeIndex}
          onHover={(index) => setActiveMention(index)}
          onSelect={(item) => selectMention(item)}
          head="引用专家或对话"
          empty="没有匹配项；可输入 @专家 或 @对话 查看。"
        />
      )}
      {slashOpen && (
        <MentionPicker
          open
          className="composer-slash-panel"
          items={slashMatches}
          activeIndex={activeSlashIndex}
          onHover={(index) => setActiveSlash(index)}
          onSelect={(item) => applySlash(item)}
          head="命令、技能、插件与 MCP"
          empty="没有匹配命令"
          kindLabel={(item) => item.kind === 'command' ? '/命令' : item.kind === 'skill' ? '/技能' : item.kind === 'plugin' ? '/插件' : item.kind === 'mcp' ? '/MCP' : '/工具'}
        />
      )}
      <textarea
        ref={ref}
        className="composer-input"
        rows={1}
        value={value || ''}
        placeholder={placeholder}
        onChange={(e) => {
          onChange?.(e.target.value)
          updateMentionQuery(e.target)
        }}
        onSelect={(e) => updateMentionQuery(e.target)}
        onBlur={() => { setMentionQuery(null); setSlashQuery(null) }}
        onKeyDown={onKeyDown}
        disabled={disabled}
        aria-label="输入消息"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={mentionOpen}
        aria-controls={mentionOpen ? mentionListId : undefined}
        aria-activedescendant={mentionOpen && activeIndex >= 0 ? `${mentionListId}-${activeIndex}` : undefined}
      />
      <div className="composer-bar">
        <PlusMenu
          planMode={planMode}
          onTogglePlan={onTogglePlan}
          onUpload={() => fileRef.current?.click()}
          onNavigate={onNavigate}
          skills={skills}
          plugins={plugins}
          onPickTool={onAddToolChip}
          onAttach={onAttachContext}
          onResearch={onResearch}
          onLab={onLab}
          onTimer={onTimer}
          onMcp={() => onNavigate?.('settings', { section: 'mcp' })}
          mcp={mcp}
        />
        <button
          type="button"
          className="ai-bar-btn"
          aria-label="添加附件"
          title="添加附件（PDF / DOCX / 图片 / Markdown）"
          onClick={() => fileRef.current?.click()}
          disabled={reading}
        >
          <Paperclip size={15} />
        </button>
        <SpeechButton
          value={value}
          onChange={onChange}
          disabled={disabled || reading}
          onNotice={(message) => setSpeechNotice(message)}
          onFallback={() => setSpeechFallback(true)}
        />
        {reading && (
          <span className="composer-mode" aria-live="polite" title={importProgress?.name}>
            {importStatusText()}
            <button type="button" aria-label="取消文件解析" onClick={() => importControllerRef.current?.abort()} style={{ display: 'inline-flex', border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 2 }}>
              <X size={11} />
            </button>
          </span>
        )}
        <span className="ui-spacer" />
        {profiles.length ? (
          <ModelSelector
            profiles={profiles}
            activeId={activeProfileId}
            onSelect={onSelectProfile}
            onManage={onManageModels}
            onCreate={onCreateProfile}
            offline={offline}
            effort={effortValue}
            onEffortChange={onReasoningEffortChange || writeReasoningEffort}
          />
        ) : profileLabel ? (
          <span className="ui-mono" style={{ marginRight: 4, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {profileLabel}
          </span>
        ) : null}
        {streaming ? (
          <button type="button" className="composer-send" onClick={onStop} aria-label="停止生成" title="停止生成">
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button type="button" className="composer-send" onClick={send} disabled={disabled || sending || reading || (!String(value || '').trim() && !attachments.length)} aria-label="发送" aria-busy={sending}>
            <ArrowUp size={17} />
          </button>
        )}
      </div>

      <ContextChips items={contextList} />

      {(speechNotice || speechFallback) && (
        <div className="ai-speech-notice" role="status">
          {speechNotice ? <span>{speechNotice}</span> : null}
          {speechFallback ? (
            <button
              type="button"
              className="ai-speech-fallback"
              onClick={() => setVoiceFallbackOpen((open) => !open)}
            >
              {voiceFallbackOpen ? '收起录音转写' : '改用录音转写（备用）'}
            </button>
          ) : null}
        </div>
      )}
      <AiVoiceFallback
        open={voiceFallbackOpen}
        onClose={() => setVoiceFallbackOpen(false)}
        onInsert={(text) => {
          onChange?.(appendTranscript(value, text))
          requestAnimationFrame(() => ref.current?.focus())
        }}
        profileId={sttProfileId}
        model={sttModel}
        disabled={disabled || reading}
      />

      <input ref={fileRef} type="file" multiple accept=".pdf,.docx,.doc,.rtf,.png,.jpg,.jpeg,.webp,.md,.markdown,.txt,.json,.csv,.tex,.bib,.xml,image/png,image/jpeg,image/webp,text/*" hidden onChange={(e) => pickFiles(e.target.files)} />
      <FileDrop open={dragActive} onFiles={(files) => pickFiles(files)} />
      {error && <div className="composer-hint" style={{ color: 'var(--sem-warn)', textAlign: 'left' }}>{error}</div>}
      <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.name || '文件预览'} subtitle={preview ? `${Math.round((preview.size || 0) / 1024)} KB${preview.truncated ? ' · 已截断' : ''}` : ''} width={760}>
        <pre style={{ maxHeight: '55vh', overflow: 'auto', whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono)', fontSize: 12.5, lineHeight: 1.7, color: 'var(--ink-1)' }}>{preview?.content || ''}</pre>
      </Modal>
      {hint && <div className="composer-hint" style={hintTone === 'warn' ? { color: 'var(--sem-warn)' } : undefined}>{hint}</div>}
    </div>
  )
}