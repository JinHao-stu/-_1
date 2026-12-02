/**
 * 格内 EPUB 阅读器：在知栖这一格里直接读原文，划词翻译、存成摘录、问 AI。
 * 文件来自本机 IndexedDB（files.js），不经过网络；只有"翻译/问 AI"会调用用户自己的模型。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Languages, List, Loader2, Plus, Save, Sparkles, X } from 'lucide-react'
import { getJson } from '../../lib/api.js'
import { useApp } from '../../lib/app-context.jsx'
import { getOwnerScope } from '../../lib/owner-scope.js'
import { pullReading, pushPrefs, pushProgress, savedLocationFor } from '../../lib/reading.js'
import { loadEpubLib } from './files.js'

const locationKey = (cellId) => `coisle.palace.epub.v1.${getOwnerScope()}.${cellId}`

function flattenToc(items, depth = 0, out = []) {
  for (const item of Array.isArray(items) ? items : []) {
    const label = String(item?.label || '').trim()
    if (label) out.push({ label, depth, href: String(item?.href || '') })
    if (Array.isArray(item?.subitems) && depth < 3) flattenToc(item.subitems, depth + 1, out)
  }
  return out
}

function safeJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try { return JSON.parse(raw) } catch { /* try slice */ }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)) } catch { /* ignore */ }
  }
  return null
}

function selectionOf(contents) {
  try {
    const win = contents?.window
    const selection = win?.getSelection?.()
    const text = String(selection?.toString?.() || '').replace(/\s+/g, ' ').trim()
    return text.slice(0, 1200)
  } catch {
    return ''
  }
}

export default function EpubReader({ open, cell, record, onClose, onAsk, onExcerpt }) {
  const { activeProfile, canChat } = useApp()
  const viewerRef = useRef(null)
  const bookRef = useRef(null)
  const renditionRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toc, setToc] = useState([])
  const [tocOpen, setTocOpen] = useState(false)
  const [selected, setSelected] = useState('')
  const [translation, setTranslation] = useState(null)
  const [translateBusy, setTranslateBusy] = useState(false)
  const [fontSize, setFontSize] = useState(() => Number(localStorage.getItem('coisle.palace.epub.font') || 100))
  const [theme, setTheme] = useState(() => localStorage.getItem('coisle.palace.epub.theme') || 'paper')
  const [currentHref, setCurrentHref] = useState('')
  const [atStart, setAtStart] = useState(true)
  const [atEnd, setAtEnd] = useState(false)
  const [percent, setPercent] = useState(0)
  const [savedNote, setSavedNote] = useState('')

  const title = useMemo(() => String(cell?.title || record?.name || '未命名').replace(/\.epub$/i, ''), [cell?.title, record?.name])

  useEffect(() => {
    if (!open || !record?.blob) return undefined
    let alive = true
    setLoading(true)
    setError('')
    setToc([])
    setSelected('')
    setTranslation(null)

    ;(async () => {
      try {
        const ePub = await loadEpubLib()
        if (!alive) return
        const buffer = await record.blob.arrayBuffer()
        const book = ePub(buffer)
        bookRef.current = book
        await book.ready
        if (!alive) return
        const navigation = await book.loaded.navigation
        setToc(flattenToc(navigation?.toc))

        const rendition = book.renderTo(viewerRef.current, {
          width: '100%',
          height: '100%',
          flow: 'paginated',
          spread: 'none',
          allowScriptedContent: false,
        })
        renditionRef.current = rendition

        rendition.hooks.content.register((contents) => {
          try {
            const doc = contents.document
            const pick = () => {
              const text = selectionOf(contents)
              if (text) {
                setSelected(text)
                setTranslation(null)
              }
            }
            doc.addEventListener('mouseup', pick)
            doc.addEventListener('touchend', pick)
            doc.addEventListener('click', (event) => {
              if (event.detail < 2) return
              setTimeout(pick, 30)
            })
          } catch { /* some EPUBs disallow hooks; selection can still be typed */ }
        })

        rendition.on('selected', (_cfiRange, contents) => {
          const text = selectionOf(contents)
          if (text) {
            setSelected(text)
            setTranslation(null)
          }
        })

        rendition.on('relocated', (location) => {
          if (!alive) return
          setCurrentHref(String(location?.start?.href || ''))
          setAtStart(Boolean(location?.atStart))
          setAtEnd(Boolean(location?.atEnd))
          setPercent(Math.max(0, Math.min(100, Math.round(Number(location?.start?.percentage || 0) * 100))))
          // 本地即时写 + 去抖上云：换设备还能回到同一页。
          if (location?.start?.cfi) pushProgress(cell.id, location.start.cfi)
        })

        // 打开前与云端对齐一次：拉不到就用本地缓存，不阻塞阅读。
        await pullReading().catch(() => {})
        const saved = savedLocationFor(cell.id)
        await rendition.display(saved || undefined)
        if (alive) setLoading(false)
      } catch (err) {
        if (!alive) return
        setError(String(err?.message || '这本 EPUB 打不开').slice(0, 240))
        setLoading(false)
      }
    })()

    return () => {
      alive = false
      try { renditionRef.current?.destroy() } catch { /* already gone */ }
      try { bookRef.current?.destroy() } catch { /* already gone */ }
      renditionRef.current = null
      bookRef.current = null
    }
  }, [open, record?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const rendition = renditionRef.current
    if (!rendition) return
    try {
      rendition.themes.fontSize(`${fontSize}%`)
      rendition.themes.override('color', theme === 'night' ? '#e8e2d6' : '#2c2822')
      rendition.themes.override('background', theme === 'night' ? '#1c1a17' : theme === 'sepia' ? '#f4ecd8' : '#fbf8f1')
    } catch { /* theme after destroy */ }
    try { localStorage.setItem('coisle.palace.epub.font', String(fontSize)) } catch { /* ignore */ }
    pushPrefs({ fontSize, theme })
    try { localStorage.setItem('coisle.palace.epub.theme', theme) } catch { /* ignore */ }
    pushPrefs({ fontSize, theme })
  }, [fontSize, theme, loading])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const turn = (direction) => {
    try {
      if (direction < 0) renditionRef.current?.prev()
      else renditionRef.current?.next()
    } catch { /* destroy */ }
  }

  const jump = (href) => {
    try { renditionRef.current?.display(href) } catch { /* ignore */ }
    setTocOpen(false)
  }

  const translate = async () => {
    const text = selected.trim()
    if (!text || translateBusy) return
    if (!canChat) { setTranslation({ error: '还没有接入模型，先在设置里配置 API。' }); return }
    setTranslateBusy(true)
    setTranslation(null)
    try {
      const data = await getJson({
        system: [
          '你是一名双语阅读助手。用户在读一本书，选中了一段原文。',
          '只输出 JSON，不要代码块：{"translation":"中文直译或英文原文的释义","note":"一句话解释这段话在说什么、可能难在哪","terms":[{"term":"原词","meaning":"中文"}]}',
          '不要编造原文没有的内容；如果选中的只是一个词，translation 给词典义，note 给一个本书语境下的短例句。',
        ].join('\n'),
        messages: [{ role: 'user', content: `书名：${title}\n选中内容：${text}\n\n请翻译并解释。` }],
        profileId: activeProfile?.id,
        temperature: 0.2,
        maxTokens: 700,
        task: 'json',
      })
      const parsed = safeJson(data?.text || data?.message || data)
      if (!parsed) throw new Error('模型没有返回可解析的解释')
      setTranslation({
        translation: String(parsed.translation || '').slice(0, 1200),
        note: String(parsed.note || '').slice(0, 800),
        terms: Array.isArray(parsed.terms) ? parsed.terms.slice(0, 6).map((item) => ({ term: String(item?.term || '').slice(0, 60), meaning: String(item?.meaning || '').slice(0, 160) })).filter((item) => item.term) : [],
      })
    } catch (err) {
      setTranslation({ error: String(err?.message || '翻译失败').slice(0, 240) })
    } finally {
      setTranslateBusy(false)
    }
  }

  const saveExcerpt = () => {
    const text = selected.trim()
    if (!text) return
    onExcerpt?.({
      quote: text,
      note: translation?.translation ? `${translation.translation}${translation.note ? `\n${translation.note}` : ''}` : '',
    })
    setSavedNote('已存到这一格的卡片')
    setTimeout(() => setSavedNote(''), 2600)
    setSelected('')
    setTranslation(null)
  }

  if (!open) return null

  return createPortal(
    <div className={`mp-reader is-${theme}`} role="dialog" aria-modal="true" aria-label={`${title} 原文阅读`}>
      <header className="mp-reader-head">
        <button type="button" className="mp-reader-icon" onClick={onClose} aria-label="回到这一格"><ArrowLeft size={16} /></button>
        <div className="mp-reader-title">
          <b>{title}</b>
          <span>{record?.name} · 本地 EPUB{percent ? ` · ${percent}%` : ''}</span>
        </div>
        <div className="mp-reader-tools">
          <button type="button" className="mp-reader-icon" onClick={() => setTocOpen((value) => !value)} aria-label="目录"><List size={15} /></button>
          <button type="button" className="mp-reader-icon" onClick={() => setFontSize((value) => Math.max(80, value - 10))} aria-label="缩小字号">A−</button>
          <button type="button" className="mp-reader-icon" onClick={() => setFontSize((value) => Math.min(160, value + 10))} aria-label="放大字号">A+</button>
          <button type="button" className="mp-reader-icon" onClick={() => setTheme((value) => value === 'paper' ? 'sepia' : value === 'sepia' ? 'night' : 'paper')} aria-label="切换阅读底色">
            {theme === 'paper' ? '纸' : theme === 'sepia' ? '褐' : '夜'}
          </button>
          <button type="button" className="mp-reader-icon" onClick={onClose} aria-label="关闭阅读器"><X size={16} /></button>
        </div>
      </header>

      <div className="mp-reader-main">
        {tocOpen ? (
          <aside className="mp-reader-toc">
            <div className="mp-reader-toc-head"><BookOpen size={13} /> 目录 <span>{toc.length}</span></div>
            <div className="mp-reader-toc-list">
              {toc.map((item, index) => (
                <button
                  key={`${item.href}_${index}`}
                  type="button"
                  className={currentHref && item.href && currentHref.includes(item.href.split('#')[0]) ? 'is-current' : ''}
                  style={{ paddingLeft: 12 + item.depth * 12 }}
                  onClick={() => jump(item.href)}
                >
                  {item.label}
                </button>
              ))}
              {!toc.length ? <p>这本书没有可读的目录。</p> : null}
            </div>
          </aside>
        ) : null}

        <div className="mp-reader-stage">
          {loading ? <div className="mp-reader-loading"><Loader2 size={16} className="ui-spin" /> 正在打开原文…</div> : null}
          {error ? <div className="mp-reader-error">{error}<button type="button" onClick={onClose}>回到这一格</button></div> : null}
          <div className="mp-reader-viewer" ref={viewerRef} />
          <button type="button" className="mp-reader-turn is-prev" onClick={() => turn(-1)} disabled={atStart} aria-label="上一页"><ChevronLeft size={18} /></button>
          <button type="button" className="mp-reader-turn is-next" onClick={() => turn(1)} disabled={atEnd} aria-label="下一页"><ChevronRight size={18} /></button>
        </div>
      </div>

      <footer className={`mp-reader-foot ${selected ? 'has-selection' : ''}`}>
        {selected ? (
          <div className="mp-reader-selection">
            <div className="mp-reader-quote">
              <span>选中</span>
              <p>{selected}</p>
              <button type="button" className="mp-reader-icon" onClick={() => { setSelected(''); setTranslation(null) }} aria-label="取消选中"><X size={13} /></button>
            </div>
            {translation?.error ? <p className="mp-inline-error">{translation.error}</p> : null}
            {translation && !translation.error ? (
              <div className="mp-reader-translation">
                <p>{translation.translation}</p>
                {translation.note ? <small>{translation.note}</small> : null}
                {translation.terms.length ? (
                  <div className="mp-reader-terms">
                    {translation.terms.map((item) => <span key={item.term}><b>{item.term}</b> {item.meaning}</span>)}
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="mp-reader-actions">
              <button type="button" className="mp-text-btn mp-primary" onClick={translate} disabled={translateBusy}>
                {translateBusy ? <><Loader2 size={11} className="ui-spin" /> 翻译中…</> : <><Languages size={11} /> 翻译并解释</>}
              </button>
              <button type="button" className="mp-text-btn" onClick={saveExcerpt}><Save size={11} /> 存为摘录</button>
              <button type="button" className="mp-text-btn" onClick={() => onAsk?.(`我在《${title}》里读到：\n\n> ${selected}\n\n请结合上下文解释这段话，并告诉我它和整本书的主线有什么关系。`)}><Sparkles size={11} /> 问 AI</button>
              <span className="mp-spacer" />
              <span className="mp-reader-hint">双击一个词，或拖选一段话</span>
            </div>
          </div>
        ) : (
          <div className="mp-reader-idle">
            <span><Languages size={12} /> 双击词或拖选一段，就能翻译、存摘录、问 AI</span>
            {savedNote ? <span className="mp-reader-saved">{savedNote}</span> : null}
            <span className="mp-spacer" />
            <button type="button" className="mp-text-btn" onClick={() => onAsk?.(`请带我读《${title}》。先根据目录告诉我这本书的主线，再问我一个能暴露我前概念的问题。`)}>
              <Plus size={11} /> 带我读这本书
            </button>
          </div>
        )}
      </footer>
    </div>,
    document.body,
  )
}