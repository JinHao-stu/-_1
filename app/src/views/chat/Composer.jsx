import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowUp, AtSign, Eraser, FileText, FlaskConical, ListTree, MessageSquare, Paperclip, Puzzle, Sparkles, Square, Telescope, Timer, Users, X } from 'lucide-react'
import Modal from '../../components/ui/Modal.jsx'
import { extractFileApi } from '../../lib/api.js'
import { parseDocumentFile } from '../../lib/parse-file.js'
import { filterMentionItems, findMentionQuery, insertMention } from '../../lib/mentions.js'
import { appendTranscript } from '../../lib/speech.js'
import { useApp } from '../../lib/app-context.jsx'
import PlusMenu from '../../components/ai/PlusMenu.jsx'
import ModelSelector from '../../components/ai/ModelSelector.jsx'
import SlashMenu from '../../motion/SlashMenu.jsx'
import FollowUpStack from '../../motion/FollowUpStack.jsx'
import ContextChips from '../../components/ai/ContextChips.jsx'
import SpeechButton from '../../components/ai/SpeechButton.jsx'
import AiVoiceFallback from '../../components/ai/AiVoiceFallback.jsx'
import { useReasoningEffort, writeReasoningEffort } from '../../components/ai/chat-prefs.js'
import '../../styles/chat-tools.css'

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

  const send = async () => {
    const text = String(value || '').trim()
    if ((!text && !attachments.length) || disabled || streaming || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setMentionQuery(null)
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

  // 斜杠命令：整段输入只有一个 / 开头的词时才弹出，避免和正文里的斜杠打架。
  const slashMatch = /^\/([^\s/]*)$/.exec(String(value || ''))
  const slashOpen = Boolean(slashMatch)
  const slashQuery = slashMatch ? slashMatch[1] : ''
  const [slashActive, setSlashActive] = useState(0)
  const slashCommands = useMemo(() => {
    const list = [
      { id: 'lab', label: '打开实验', hint: '可交互', icon: FlaskConical, keywords: 'shiyan lab 模拟', run: () => onLab?.() },
      { id: 'timer', label: '专注计时', hint: '25 分钟', icon: Timer, keywords: 'jishi focus 番茄', run: () => onTimer?.() },
      { id: 'research', label: '检索文献', hint: '带证据', icon: Telescope, keywords: 'wenxian paper 检索', run: () => onResearch?.() },
      { id: 'plan', label: planMode ? '退出计划模式' : '进入计划模式', hint: '先规划再执行', icon: ListTree, keywords: 'jihua plan', run: () => onTogglePlan?.() },
      { id: 'mention', label: '引用专家或对话', hint: '@', icon: AtSign, keywords: 'yinyong expert ai', run: () => onChange?.('@') },
      { id: 'clear', label: '清空输入', hint: 'Esc', icon: Eraser, keywords: 'qingkong clear', run: () => onChange?.('') },
    ]
    for (const sk of (skills || [])) {
      list.push({
        id: `skill:${sk.id}`,
        label: `技能 · ${sk.name}`,
        hint: '本轮启用',
        icon: Sparkles,
        keywords: `skill jineng ${sk.desc || ''}`,
        run: () => onAddToolChip?.({ type: 'skill', id: sk.id, name: sk.name }),
      })
    }
    for (const pl of (plugins || [])) {
      list.push({
        id: `plugin:${pl.id}`,
        label: `插件 · ${pl.name}`,
        hint: '本轮启用',
        icon: Puzzle,
        keywords: `plugin chajian ${pl.desc || ''}`,
        run: () => onAddToolChip?.({ type: 'plugin', id: pl.id, name: pl.name }),
      })
    }
    return list
  }, [onAddToolChip, onLab, onChange, onResearch, onTimer, onTogglePlan, planMode, plugins, skills])

  useEffect(() => { setSlashActive(0) }, [slashQuery])

  const runSlash = (cmd) => {
    if (!cmd) return
    onChange?.('')
    setMentionQuery(null)
    cmd.run?.()
    requestAnimationFrame(() => ref.current?.focus())
  }

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return
    if (slashOpen) {
      const list = slashCommands.filter((c) => {
        const q = slashQuery.toLowerCase()
        if (!q) return true
        return `${c.label} ${c.keywords || ''}`.toLowerCase().includes(q)
      })
      if (e.key === 'ArrowDown') { e.preventDefault(); setSlashActive((i) => (list.length ? (i + 1) % list.length : 0)); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSlashActive((i) => (list.length ? (i - 1 + list.length) % list.length : 0)); return }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runSlash(list[Math.min(slashActive, list.length - 1)]); return }
      if (e.key === 'Escape') { e.preventDefault(); onChange?.(''); return }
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
    <div className={`composer ai-composer${large ? ' is-large' : ''}`} ref={composerRef}>
      <FollowUpStack
        anchorRef={composerRef}
        items={queued}
        onSend={onSendQueued}
        onRemove={onRemoveQueued}
        disabled={streaming}
      />
      <SlashMenu
        anchorRef={composerRef}
        open={slashOpen}
        query={slashQuery}
        commands={slashCommands}
        active={slashActive}
        onActiveChange={setSlashActive}
        onRun={runSlash}
        onClose={() => onChange?.('')}
      />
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
        <div className="composer-mention-wrap">
          <div className="composer-mention-head">
            <span>引用专家或对话</span>
            <span className="ui-mono">↑↓ 选择 · Enter 插入</span>
          </div>
          <div id={mentionListId} ref={mentionListRef} className="composer-mention-list" role="listbox" aria-label="专家与对话引用">
            {mentionMatches.map((item, index) => {
              const Icon = item.kind === 'conversation' ? MessageSquare : Users
              return (
                <button
                  type="button"
                  id={`${mentionListId}-${index}`}
                  className={`composer-mention-item${index === activeIndex ? ' is-active' : ''}`}
                  key={`${item.kind}:${item.token}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveMention(index)}
                  onClick={() => selectMention(item)}
                >
                  <span className="composer-mention-icon"><Icon size={14} /></span>
                  <span className="composer-mention-copy">
                    <strong>{item.label || item.name}</strong>
                    <small>{item.kind === 'conversation' ? '对话上下文' : item.kind === 'member' ? `${item.teamName || '专家团'} · 成员` : '专家团'}</small>
                  </span>
                  <span className="composer-mention-kind">{item.kind === 'conversation' ? '@对话' : '@专家'}</span>
                </button>
              )
            })}
            {!mentionMatches.length && <div className="composer-mention-empty">没有匹配项；可输入 @专家 或 @对话 查看。</div>}
          </div>
        </div>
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
        onBlur={() => setMentionQuery(null)}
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
          onResearch={onResearch}
          onLab={onLab}
          onTimer={onTimer}
          onMcp={() => onNavigate?.('settings', { section: 'mcp' })}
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
      {error && <div className="composer-hint" style={{ color: 'var(--sem-warn)', textAlign: 'left' }}>{error}</div>}
      <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.name || '文件预览'} subtitle={preview ? `${Math.round((preview.size || 0) / 1024)} KB${preview.truncated ? ' · 已截断' : ''}` : ''} width={760}>
        <pre style={{ maxHeight: '55vh', overflow: 'auto', whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono)', fontSize: 12.5, lineHeight: 1.7, color: 'var(--ink-1)' }}>{preview?.content || ''}</pre>
      </Modal>
      {hint && <div className="composer-hint" style={hintTone === 'warn' ? { color: 'var(--sem-warn)' } : undefined}>{hint}</div>}
    </div>
  )
}