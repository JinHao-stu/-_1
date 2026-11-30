import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle, Captions, FileText, Highlighter, ListChecks, Loader2, MessageSquareQuote, PanelRightClose,
  Send, Sparkles, Timer, Trash2, Upload, X,
} from 'lucide-react'
import Markdown from '../../lib/markdown.jsx'
import { useApp } from '../../lib/app-context.jsx'
import { askAgentApi, getJson } from '../../lib/api.js'
import { streamChatWithReasoning } from '../../components/chat/chat-stream.js'
import {
  CHECKPOINT_SYSTEM, COMPANION_SYSTEM, buildPageContext, clearSubtitleCache, loadSubtitleCache,
  localCheckpoints, noteTimeline, parseSubtitleText, saveSubtitleCache, secondsLabel,
  subtitleCheckpoints, untimedFramework,
} from '../../lib/browser.js'

function friendlyError(err) {
  if (!err) return 'AI 调用失败'
  if (err.code === 'OFFLINE') return '本地服务未连接，或网络不可达。'
  if (err.status === 401 || err.code === 'login_required') return '需要先登录 Qoder 账号。'
  if (err.code === 'NO_PROFILE') return '还没有配置模型：请到「设置 → 模型」添加一个。'
  return String(err.message || 'AI 调用失败').slice(0, 220)
}

function normalizeCheckpoints(data) {
  let list = data?.json
  if (!Array.isArray(list) && Array.isArray(list?.checkpoints)) list = list.checkpoints
  if (!Array.isArray(list) && Array.isArray(list?.items)) list = list.items
  if (!Array.isArray(list)) {
    const match = String(data?.text || '').match(/\[[\s\S]*\]/)
    if (match) {
      try {
        const parsed = JSON.parse(match[0])
        if (Array.isArray(parsed)) list = parsed
      } catch { /* ignore malformed output */ }
    }
  }
  return (Array.isArray(list) ? list : [])
    .map((item, index) => ({
      question: String(item?.question || item?.q || `检查点 ${index + 1}`).slice(0, 220),
      quote: String(item?.quote || item?.evidence || '').replace(/\s+/g, ' ').trim().slice(0, 240),
    }))
    .filter((item) => item.question)
    .slice(0, 3)
}

function messageId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export default function CompanionPanel({
  tab, videoNote, selectedText, getSelection, onClearSelection, onHighlight, onSeek,
  onOpenExternal, onCollapse, isMobile, showToast,
}) {
  const { activeProfile, canChat } = useApp()
  const [thread, setThread] = useState([])
  const [busy, setBusy] = useState(false)
  const [question, setQuestion] = useState('')
  const [checkpoints, setCheckpoints] = useState([])
  const [customLines, setCustomLines] = useState([])
  const [subtitleName, setSubtitleName] = useState('')
  const [subtitleOpen, setSubtitleOpen] = useState(false)
  const [subtitleDraft, setSubtitleDraft] = useState('')
  const [subtitleError, setSubtitleError] = useState('')
  const abortRef = useRef(null)
  const scrollRef = useRef(null)
  const subtitleFileRef = useRef(null)

  useEffect(() => {
    const cached = loadSubtitleCache(tab?.url)
    setCustomLines(cached.lines)
    setSubtitleName(cached.name)
    setSubtitleOpen(false)
    setSubtitleDraft('')
    setSubtitleError('')
  }, [tab?.url])

  useEffect(() => {
    setThread([])
    setCheckpoints([])
    setBusy(false)
    try { abortRef.current?.abort() } catch { /* ignore */ }
    abortRef.current = null
  }, [tab?.url])

  useEffect(() => () => {
    try { abortRef.current?.abort() } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [thread])

  // 换页 / 换标签时回到顶部，避免第一张上下文卡被卷到标题下面
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = 0
  }, [tab?.id, tab?.mode])

  const isVideo = tab?.kind === 'bilibili' || tab?.kind === 'youtube'
  const mediaLines = Array.isArray(tab?.media?.transcriptLines) ? tab.media.transcriptLines : []
  const effectiveLines = customLines.length ? customLines : mediaLines
  const timedLines = effectiveLines.filter((line) => Number.isFinite(Number(line.start)))
  const plainLines = effectiveLines.filter((line) => !Number.isFinite(Number(line.start)) && String(line.text || '').trim())
  const hasTranscript = Boolean(tab?.media?.transcriptAvailable) || timedLines.length > 0
  const hasAnyText = effectiveLines.length > 0
  const source = tab?.source || {}
  const untimed = useMemo(() => untimedFramework({
    title: tab?.title || tab?.media?.title || '',
    description: source.description || tab?.media?.description || '',
  }), [tab?.title, tab?.media?.title, tab?.media?.description, source.description])
  const timeline = useMemo(() => {
    const merged = []
    const seen = new Set()
    for (const item of [...subtitleCheckpoints(effectiveLines).map((entry) => ({ ...entry, source: 'subtitle' })), ...noteTimeline(videoNote).filter((entry) => Number.isFinite(entry.seconds))]) {
      if (!Number.isFinite(item.seconds) || seen.has(item.seconds)) continue
      seen.add(item.seconds)
      merged.push(item)
    }
    return merged.slice(0, 12)
  }, [effectiveLines, videoNote])
  const untimedNote = useMemo(
    () => noteTimeline(videoNote).filter((entry) => !Number.isFinite(entry.seconds)).slice(0, 6),
    [videoNote],
  )

  const applySubtitle = (text, name) => {
    const lines = parseSubtitleText(text)
    if (!lines.length) {
      setSubtitleError('没有解析出字幕行。支持 SRT / VTT、每行以 00:12 或 [00:12] 开头的文本，以及 JSON。')
      return
    }
    setCustomLines(lines)
    setSubtitleName(String(name || '粘贴的字幕/转写').slice(0, 120))
    saveSubtitleCache(tab?.url, lines, name)
    setSubtitleOpen(false)
    setSubtitleDraft('')
    setSubtitleError('')
    showToast(`已解析 ${lines.length} 行${lines.some((line) => Number.isFinite(Number(line.start))) ? '，可生成时间轴检查点' : '（没有时间戳，将作为转写提纲）'}`, 'success')
  }

  const importSubtitleFile = async (file) => {
    if (!file) return
    try {
      const text = await file.text()
      applySubtitle(text, file.name)
    } catch (error) {
      setSubtitleError(String(error?.message || '读取字幕文件失败').slice(0, 200))
    } finally {
      if (subtitleFileRef.current) subtitleFileRef.current.value = ''
    }
  }

  const clearSubtitle = () => {
    setCustomLines([])
    setSubtitleName('')
    clearSubtitleCache(tab?.url)
    showToast('已清除用户提供的字幕/转写，回到视频自身字幕状态', 'info')
  }

  const subtitleContext = () => {
    if (!effectiveLines.length) return ''
    const label = customLines.length ? (subtitleName || '用户提供的字幕/转写') : '视频自带字幕'
    const body = effectiveLines.slice(0, 400).map((line) => (
      `${Number.isFinite(Number(line.start)) ? `[${secondsLabel(line.start)}] ` : ''}${String(line.text || '').trim()}`
    )).join('\n')
    return `\n\n${label}（${effectiveLines.length} 行，最多截取 6000 字）：\n${body.slice(0, 6000)}`
  }
  const rawDescription = String(source.description || '').trim()
  const usableDescription = rawDescription && !/^[-—–·.\s]+$/.test(rawDescription) ? rawDescription : ''
  const summary = String(usableDescription || source.text || '').replace(/\s+/g, ' ').trim().slice(0, 150)
  const contextReady = Boolean(String(source.text || '').trim())
  const hasUrl = Boolean(tab?.url)

  const updateAssistant = (id, patch) => {
    setThread((prev) => prev.map((item) => (item.id === id ? { ...item, ...(typeof patch === 'function' ? patch(item) : patch) } : item)))
  }

  const run = async ({ label, prompt, selection = '' }) => {
    if (busy) return
    if (!hasUrl) { showToast('先打开一个页面，再让 AI 陪看', 'info'); return }
    if (canChat === false) { showToast(friendlyError({ code: 'NO_PROFILE' }), 'warn'); return }
    const context = `${buildPageContext(tab, selection)}${subtitleContext()}`
    const assistantId = messageId('a')
    setThread((prev) => [
      ...prev.slice(-11),
      { id: messageId('u'), role: 'user', text: label },
      { id: assistantId, role: 'assistant', text: '', streaming: true },
    ])
    setBusy(true)
    const controller = new AbortController()
    abortRef.current = controller
    let acc = ''
    try {
      const result = await streamChatWithReasoning({
        messages: [{ role: 'user', content: `${context}\n\n用户：${prompt}` }],
        system: COMPANION_SYSTEM,
        profileId: activeProfile?.id,
        temperature: 0.4,
        maxTokens: 1000,
      }, {
        onDelta: (text) => {
          acc += text
          setThread((prev) => prev.map((item) => (item.id === assistantId ? { ...item, text: acc } : item)))
        },
        signal: controller.signal,
      })
      if (result?.aborted || controller.signal.aborted) {
        updateAssistant(assistantId, { streaming: false, text: acc || '已停止' })
        return
      }
      if (!acc.trim()) throw new Error('模型返回了空内容')
      updateAssistant(assistantId, { streaming: false, text: acc })
    } catch (streamError) {
      if (streamError?.name === 'AbortError') {
        updateAssistant(assistantId, { streaming: false, text: acc || '已停止' })
        return
      }
      // /api/chat 的流式接口不可用时，回落到 /api/agent（全局 AI 工具链的现有形式）。
      try {
        const data = await askAgentApi({
          system: COMPANION_SYSTEM,
          persona: '',
          context,
          message: prompt,
          temperature: 0.4,
          maxTokens: 1000,
          allowTools: true,
        })
        const fallbackText = String(data?.text || data?.rest || '').trim()
        if (!fallbackText) throw streamError
        updateAssistant(assistantId, { streaming: false, text: fallbackText })
      } catch (fallbackError) {
        const message = friendlyError(fallbackError)
        updateAssistant(assistantId, { streaming: false, text: acc, error: message })
        showToast(message, 'warn')
      }
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  const summarize = () => run({
    label: '总结这一页',
    prompt: '请用 4–6 个要点总结这一页（先给一句话结论），并指出 2 处最关键的原文。',
  })

  const explainSelection = () => {
    const selection = String(getSelection?.() || selectedText || '').trim()
    if (!selection) {
      showToast('先在阅读模式里选中一段文字；内嵌页面无法读取选区，可切到阅读模式再选。', 'info')
      return
    }
    run({
      label: `解释选中段落（${selection.length} 字）`,
      prompt: '请解释这段选中的文字，并说明它在整页里的作用。',
      selection,
    })
  }

  const sendQuestion = (event) => {
    event?.preventDefault?.()
    const value = question.trim()
    if (!value || busy) return
    setQuestion('')
    run({ label: value, prompt: value })
  }

  const generateCheckpoints = async () => {
    if (busy) return
    if (!hasUrl) { showToast('先打开一个页面，再生成检查点', 'info'); return }
    if (canChat === false) { showToast(friendlyError({ code: 'NO_PROFILE' }), 'warn'); return }
    setBusy(true)
    const assistantId = messageId('a')
    setThread((prev) => [
      ...prev.slice(-11),
      { id: messageId('u'), role: 'user', text: '生成 3 个检查点' },
      { id: assistantId, role: 'assistant', kind: 'checkpoints', checkpoints: [], text: '' },
    ])
    const context = `${buildPageContext(tab)}${subtitleContext()}`
    try {
      const data = await getJson({
        system: CHECKPOINT_SYSTEM,
        messages: [{ role: 'user', content: context }],
        profileId: activeProfile?.id,
        temperature: 0.3,
        maxTokens: 900,
        task: 'json',
      })
      const list = normalizeCheckpoints(data)
      if (!list.length) throw new Error('模型没有返回可用检查点')
      setCheckpoints(list)
      updateAssistant(assistantId, { checkpoints: list })
      showToast('已生成 3 个检查点，点击可定位正文/字幕', 'success')
    } catch {
      const fallbackText = String(source.text || '').trim()
        || effectiveLines.map((line) => line.text).join('\n')
        || String(source.description || tab?.media?.description || '')
      const local = localCheckpoints(fallbackText)
      if (local.length) {
        setCheckpoints(local)
        updateAssistant(assistantId, { checkpoints: local })
        showToast('模型不可用，已按正文/字幕段落生成 3 个检查点', 'info')
      } else {
        updateAssistant(assistantId, { error: '正文/字幕不足或模型不可用，没能生成检查点。无字幕视频请先粘贴字幕或转写文本。' })
        showToast('正文/字幕不足，无法生成检查点', 'warn')
      }
    } finally {
      setBusy(false)
    }
  }

  const openCheckpoint = (quote) => {
    if (!quote) { showToast('这个检查点没有可定位的原文', 'info'); return }
    onHighlight?.(quote)
  }

  return (
    <aside className="browser-companion glass" aria-label="AI 伴看">
      <header className="browser-companion-head">
        <div>
          <div className="ui-mono browser-companion-kicker"><Sparkles size={12} /> AI 伴看 · COMPANION</div>
          <div className="browser-companion-title">{hasUrl ? (tab.title || tab.url) : '一起看这一页'}</div>
        </div>
        <button
          type="button"
          className="ui-btn ui-btn-text ui-btn-sm browser-companion-collapse"
          onClick={onCollapse}
          title={isMobile ? '回到页面' : '收起伴看面板'}
          aria-label={isMobile ? '回到页面' : '收起伴看面板'}
        >
          {isMobile ? <X size={14} /> : <PanelRightClose size={14} />}
        </button>
      </header>

      <div className="browser-companion-scroll" ref={scrollRef}>
        {!hasUrl ? (
          <div className="browser-companion-empty">
            <Sparkles size={20} />
            <b>打开一个页面，我就开始读</b>
            <p className="ui-muted">标题、正文与字幕都会经由 COISLE 服务端读取。你可以让我总结、解释选中段落、生成检查点，或直接提问。</p>
          </div>
        ) : (
          <>
            <div className="browser-context-card">
              <div className="browser-context-title">{tab.title || tab.host || tab.url}</div>
              <div className="browser-context-meta">
                <span className="browser-chip">{tab.host || '网页'}</span>
                {source.chars ? <span className="browser-chip">正文 {source.chars} 字</span> : null}
                {isVideo && hasTranscript ? <span className="browser-chip is-ok"><Captions size={10} /> {customLines.length ? '用户字幕' : '有字幕'}</span> : null}
                {isVideo && !hasTranscript ? <span className="browser-chip is-warn"><Captions size={10} /> 无字幕 · 可粘贴</span> : null}
                {isVideo && customLines.length && !timedLines.length ? <span className="browser-chip"><FileText size={10} /> 转写无时间戳</span> : null}
                {tab.mode === 'reader' ? <span className="browser-chip">阅读模式</span> : null}
              </div>
              <p className="browser-context-summary">
                {tab.readerLoading ? '正在读取正文…' : summary || (contextReady ? '正文已读取。' : '还没读到正文，AI 只能依据标题回答。')}
              </p>
              {!tab.readerLoading && !contextReady ? (
                <div className="browser-context-warn">
                  <AlertCircle size={12} /> 服务端没有读到正文{tab.metaError ? `：${String(tab.metaError).replace(/[。.\s]+$/, '')}` : ''}。可切到阅读模式重试，或直接在下方提问。
                </div>
              ) : null}
            </div>

            <div className="browser-companion-actions">
              <button type="button" className="browser-action-btn" onClick={summarize} disabled={busy}>
                <Sparkles size={13} /> 总结这一页
              </button>
              <button type="button" className="browser-action-btn" onClick={explainSelection} disabled={busy}>
                <Highlighter size={13} /> 解释选中段落
              </button>
              <button type="button" className="browser-action-btn" onClick={generateCheckpoints} disabled={busy}>
                <ListChecks size={13} /> 生成 3 个检查点
              </button>
              <button type="button" className="browser-action-btn" onClick={onOpenExternal}>
                <MessageSquareQuote size={13} /> 系统浏览器对照
              </button>
            </div>

            {selectedText ? (
              <div className="browser-selection-chip">
                <Highlighter size={11} />
                <span>已选中 {selectedText.length} 字：{selectedText.slice(0, 42)}{selectedText.length > 42 ? '…' : ''}</span>
                <button type="button" onClick={onClearSelection} aria-label="清除选区"><X size={11} /></button>
              </div>
            ) : null}

            {isVideo ? (
              <section className="browser-timeline">
                <div className="browser-timeline-head">
                  <div className="ui-mono browser-section-head"><Timer size={12} /> 字幕与时间轴</div>
                  <span className={`browser-chip${hasTranscript ? ' is-ok' : ' is-warn'}`}>
                    <Captions size={10} />
                    {customLines.length
                      ? `用户字幕 · ${timedLines.length ? `${timedLines.length} 行` : '无时间戳'}`
                      : hasTranscript
                        ? `字幕 · ${timedLines.length || mediaLines.length} 行`
                        : '无字幕'}
                  </span>
                </div>
                {timeline.length ? (
                  <div className="browser-timeline-list">
                    {timeline.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="browser-timeline-item"
                        onClick={() => onSeek?.(item.seconds)}
                        title={`跳到 ${item.time}`}
                      >
                        <span className="browser-timeline-time">{item.time}</span>
                        <span className="browser-timeline-label">{item.label}</span>
                        {item.source === 'note' ? <span className="browser-chip">笔记</span> : null}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="browser-timeline-empty">
                    {hasAnyText
                      ? (timedLines.length
                        ? '字幕已读取，但没能解析出可跳转的时间轴。'
                        : '你提供的转写没有时间戳：可以作为阅读提纲，但不能生成可跳转检查点；补上 00:12 这类时间标记后会生成时间轴。')
                      : '该视频没有可用字幕/转写。粘贴或上传字幕后这里会出现可跳转的检查点；在那之前，AI 不会假装看过视频。'}
                  </p>
                )}

                {!hasTranscript && untimed.items.length ? (
                  <div className="browser-untimed">
                    <div className="ui-mono"><FileText size={11} /> 按简介整理的无时间戳框架</div>
                    <ol>
                      {untimed.items.map((item) => <li key={item.id}>{item.text}</li>)}
                    </ol>
                    <p>{untimed.note}</p>
                  </div>
                ) : null}

                {plainLines.length ? (
                  <div className="browser-untimed">
                    <div className="ui-mono"><FileText size={11} /> 转写提纲（无时间戳）</div>
                    <ol>
                      {plainLines.slice(0, 6).map((item, index) => (
                        <li key={`plain-${index}`}>{String(item.text).slice(0, 160)}</li>
                      ))}
                    </ol>
                  </div>
                ) : null}

                {!hasTranscript && untimedNote.length ? (
                  <div className="browser-timeline-note-list">
                    <div className="ui-mono">视频伴学笔记（无时间戳）</div>
                    {untimedNote.map((item) => <div key={item.id} className="browser-timeline-note">{item.label}</div>)}
                  </div>
                ) : null}

                <div className="browser-subtitle-tools">
                  {customLines.length ? <span className="browser-subtitle-name"><FileText size={10} /> {subtitleName || '用户提供的字幕/转写'}</span> : null}
                  <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => setSubtitleOpen((open) => !open)}>
                    <Upload size={11} /> {customLines.length ? '替换字幕/转写' : '粘贴/上传字幕或转写'}
                  </button>
                  {customLines.length ? (
                    <button type="button" className="ui-btn ui-btn-text ui-btn-sm browser-subtitle-clear" onClick={clearSubtitle}>
                      <Trash2 size={11} /> 清除
                    </button>
                  ) : null}
                  <input
                    ref={subtitleFileRef}
                    type="file"
                    accept=".srt,.vtt,.txt,.json,text/plain,application/json"
                    hidden
                    onChange={(event) => importSubtitleFile(event.target.files?.[0])}
                  />
                  <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => subtitleFileRef.current?.click()}>
                    <FileText size={11} /> 选择文件
                  </button>
                </div>

                {subtitleOpen ? (
                  <div className="browser-subtitle-editor">
                    <textarea
                      className="ui-textarea"
                      rows={4}
                      value={subtitleDraft}
                      onChange={(event) => setSubtitleDraft(event.target.value)}
                      placeholder={'粘贴 SRT / VTT / 转写文本。带时间的行示例：\n00:01:23,000 --> 00:01:25,000\n这里讲的是……\n也支持每行以 [01:23] 开头，或 JSON。'}
                      aria-label="粘贴字幕或转写文本"
                    />
                    {subtitleError ? <p className="browser-subtitle-error"><AlertCircle size={11} /> {subtitleError}</p> : null}
                    <div className="ui-row" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="ui-btn ui-btn-primary ui-btn-sm"
                        disabled={!subtitleDraft.trim()}
                        onClick={() => applySubtitle(subtitleDraft, '粘贴的字幕/转写')}
                      >
                        解析并生成检查点
                      </button>
                      <button type="button" className="ui-btn ui-btn-text ui-btn-sm" onClick={() => { setSubtitleOpen(false); setSubtitleError('') }}>取消</button>
                    </div>
                    <p className="ui-muted browser-subtitle-hint">只保存在本机，按当前视频链接记忆；不会上传到服务器。</p>
                  </div>
                ) : null}
              </section>
            ) : null}

            <div className="browser-thread" aria-live="polite">
              {thread.length === 0 ? (
                <p className="browser-thread-hint">答案会流式显示在这里。检查点生成后，点击会高亮正文对应段落。</p>
              ) : null}
              {thread.map((item) => (
                <div key={item.id} className={`browser-msg is-${item.role}`}>
                  {item.role === 'user' ? (
                    <div className="browser-msg-user">{item.text}</div>
                  ) : (
                    <div className="browser-msg-ai">
                      {item.kind === 'checkpoints' ? (
                        item.checkpoints?.length ? (
                          <div className="browser-msg-checkpoints">
                            {item.checkpoints.map((checkpoint, index) => (
                              <button key={`${item.id}-${index}`} type="button" onClick={() => openCheckpoint(checkpoint.quote)}>
                                <b>{index + 1}.</b>
                                <span>{checkpoint.question}</span>
                                {checkpoint.quote ? <em>「{checkpoint.quote.slice(0, 46)}{checkpoint.quote.length > 46 ? '…' : ''}」</em> : null}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="browser-msg-loading"><Loader2 size={13} className="ui-spin" /> 正在生成检查点…</div>
                        )
                      ) : (
                        <>
                          {item.text ? <Markdown text={item.text} /> : null}
                          {item.streaming ? <span className="browser-stream-cursor" aria-hidden="true" /> : null}
                          {item.error ? <div className="browser-msg-error"><AlertCircle size={12} /> {item.error}</div> : null}
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {checkpoints.length && !thread.some((item) => item.kind === 'checkpoints') ? (
                <div className="browser-msg is-assistant">
                  <div className="browser-msg-ai">
                    <div className="browser-msg-checkpoints">
                      {checkpoints.map((checkpoint, index) => (
                        <button key={`cp-${index}`} type="button" onClick={() => openCheckpoint(checkpoint.quote)}>
                          <b>{index + 1}.</b><span>{checkpoint.question}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>

      <form className="browser-companion-composer" onSubmit={sendQuestion}>
        <textarea
          className="ui-textarea"
          rows={2}
          value={question}
          disabled={!hasUrl}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              sendQuestion(event)
            }
          }}
          placeholder={hasUrl ? '就这一页提问…（Enter 发送，Shift+Enter 换行）' : '打开页面后可以提问'}
          aria-label="就这一页提问"
        />
        <button type="submit" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!hasUrl || busy || !question.trim()}>
          {busy ? <Loader2 size={13} className="ui-spin" /> : <Send size={13} />} 发送
        </button>
      </form>
    </aside>
  )
}