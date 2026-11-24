import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, FileText, Loader2, Minus, Plus, Save, ZoomIn } from 'lucide-react'
import Modal from './ui/Modal.jsx'
import ReactMarkdown from '../lib/markdown.jsx'
import {
  appendSourceAnnotation, getOriginalAsset, MAX_ANNOTATION_NOTE_CHARS, MAX_QUOTE_CHARS,
} from '../lib/assets.js'
import 'pdfjs-dist/web/pdf_viewer.css'
import '../views/vault/source-document.css'

function readableSize(size) {
  const value = Number(size) || 0
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MiB` : `${Math.max(1, Math.round(value / 1024))} KiB`
}

export default function SourceDocumentViewer({ open, asset, notePath, getNoteContent, saveNote, onClose, onSaved }) {
  const [source, setSource] = useState(null)
  const [text, setText] = useState('')
  const [pdf, setPdf] = useState(null)
  const [page, setPage] = useState(1)
  const [pageCount, setPageCount] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [zoom, setZoom] = useState(1)
  const [rendering, setRendering] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selection, setSelection] = useState(null)
  const [quote, setQuote] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const canvasRef = useRef(null)
  const textLayerRef = useRef(null)
  const documentRef = useRef(null)
  const urlsRef = useRef(new Set())
  const controllerRef = useRef(null)
  const renderGeneration = useRef(0)
  const pdfRef = useRef(null)
  pdfRef.current = pdf

  const revokeUrls = useCallback(() => {
    for (const url of urlsRef.current) URL.revokeObjectURL(url)
    urlsRef.current.clear()
  }, [])

  const objectUrl = useCallback((bytes, type) => {
    const url = URL.createObjectURL(new Blob([bytes], { type }))
    urlsRef.current.add(url)
    return url
  }, [])

  useEffect(() => {
    revokeUrls()
    documentRef.current?.destroy().catch(() => {})
    documentRef.current = null
    pdfRef.current = null
    setPdf(null)
    setSource(null)
    setText('')
    setError('')
    setSelection(null)
    setQuote('')
    setNote('')
    setSaveError('')
    setPage(1)
    setPageInput('1')
    setPageCount(1)
    setZoom(1)
    if (!open || !asset?.id) return undefined
    const controller = new AbortController()
    controllerRef.current = controller
    setLoading(true)
    ;(async () => {
      try {
        const loaded = await getOriginalAsset(asset.id, { signal: controller.signal })
        if (controller.signal.aborted) return
        setSource(loaded.asset)
        if (loaded.asset.type === 'application/pdf') {
          const [pdfjs, workerModule] = await Promise.all([
            import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?raw'),
          ])
          if (controller.signal.aborted) return
          // pdfjs-dist's optional text-layer module reads this global while its
          // module is evaluated, before getDocument() is called.
          globalThis.pdfjsLib = pdfjs
          await import('pdfjs-dist/web/pdf_viewer.mjs')
          if (controller.signal.aborted) return
          // The local static server does not label emitted .mjs chunks as JS.
          // A typed blob keeps module-worker loading identical on cloud and local.
          pdfjs.GlobalWorkerOptions.workerSrc = objectUrl(new TextEncoder().encode(workerModule.default), 'text/javascript')
          const url = objectUrl(loaded.bytes, 'application/pdf')
          const task = pdfjs.getDocument({ url, isEvalSupported: false, useWorkerFetch: false })
          documentRef.current = task
          const document = await task.promise
          if (controller.signal.aborted) { await document.destroy().catch(() => {}); return }
          documentRef.current = document
          setPdf(document)
          setPageCount(document.numPages)
        } else if (loaded.asset.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
          const mammoth = await import('mammoth/mammoth.browser.js')
          const result = await mammoth.extractRawText({ arrayBuffer: loaded.bytes.buffer.slice(loaded.bytes.byteOffset, loaded.bytes.byteOffset + loaded.bytes.byteLength) })
          if (!controller.signal.aborted) setText(result.value || '（文档没有可提取的文本）')
        } else if (loaded.asset.type.startsWith('image/')) {
          if (!controller.signal.aborted) setText(objectUrl(loaded.bytes, loaded.asset.type))
        } else {
          if (!controller.signal.aborted) setText(new TextDecoder('utf-8', { fatal: true }).decode(loaded.bytes))
        }
      } catch (loadError) {
        if (loadError?.name !== 'AbortError' && !controller.signal.aborted) setError(loadError?.message || '原文读取失败')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => {
      controller.abort()
      if (controllerRef.current === controller) controllerRef.current = null
      revokeUrls()
    }
  }, [open, asset?.id, objectUrl, revokeUrls])

  useEffect(() => () => {
    renderGeneration.current += 1
    documentRef.current?.destroy().catch(() => {})
  }, [])

  useEffect(() => {
    if (!pdf || !canvasRef.current || !textLayerRef.current) return undefined
    const generation = ++renderGeneration.current
    let renderTask
    let textLayerBuilder
    let cancelled = false
    setRendering(true)
    setError('')
    ;(async () => {
      try {
        const pdfPage = await pdf.getPage(page)
        if (cancelled) return
        const available = canvasRef.current?.parentElement?.clientWidth || 760
        const base = pdfPage.getViewport({ scale: 1 })
        const scale = Math.max(0.2, Math.min(2, (available - 8) / base.width)) * zoom
        const viewport = pdfPage.getViewport({ scale })
        const canvas = canvasRef.current
        if (!canvas || cancelled) return
        const ratio = Math.min(2, window.devicePixelRatio || 1)
        canvas.width = Math.floor(viewport.width * ratio)
        canvas.height = Math.floor(viewport.height * ratio)
        canvas.style.width = `${viewport.width}px`
        canvas.style.height = `${viewport.height}px`
        const context = canvas.getContext('2d', { alpha: false })
        const textContent = await pdfPage.getTextContent()
        if (cancelled) return
        const layer = textLayerRef.current
        layer.replaceChildren()
        layer.style.left = `${canvas.offsetLeft}px`
        layer.style.top = `${canvas.offsetTop}px`
        layer.style.setProperty('--scale-factor', String(viewport.scale))
        layer.style.setProperty('--total-scale-factor', '1')
        const { TextLayer } = await import('pdfjs-dist/web/pdf_viewer.mjs')
        const textLayer = new TextLayer({ container: layer, textContentSource: textContent, viewport })
        renderTask = pdfPage.render({ canvasContext: context, canvas, viewport })
        await Promise.all([renderTask.promise, textLayer.render()])
        if (!cancelled) setRendering(false)
      } catch (renderError) {
        if (!cancelled && renderError?.name !== 'RenderingCancelledException') {
          setError(renderError?.message || 'PDF 页面渲染失败')
          setRendering(false)
        }
      }
    })()
    return () => {
      cancelled = true
      renderTask?.cancel()
    }
  }, [pdf, page, zoom])

  const goToPage = (value) => {
    const next = Math.max(1, Math.min(pageCount, Math.round(Number(value) || 1)))
    setPage(next)
    setPageInput(String(next))
    setSelection(null)
    setQuote('')
  }

  const captureSelection = () => {
    const selected = window.getSelection()
    const anchor = selected?.anchorNode
    if (!selected || !anchor || !textLayerRef.current?.contains(anchor)) return
    const value = selected.toString().trim().slice(0, MAX_QUOTE_CHARS)
    if (value) setSelection({ page, quote: value })
  }

  const persistAnnotation = async () => {
    const annotationPage = selection?.page || page
    if (!selection?.quote || !note.trim() || saving) return
    setSaving(true)
    setSaveError('')
    try {
      const current = typeof getNoteContent === 'function' ? getNoteContent() : ''
      const content = appendSourceAnnotation(current, {
        assetId: asset.id, page: annotationPage, quote: selection.quote, note, timestamp: new Date().toISOString(),
      })
      await saveNote({ path: notePath, content })
      setSelection(null)
      setQuote('')
      setNote('')
      onSaved?.()
    } catch (saveFailure) {
      setSaveError(saveFailure?.message || '标注保存失败，请重试；笔记文本已保留')
    } finally {
      setSaving(false)
    }
  }

  const displayQuote = quote || selection?.quote || ''
  const annotationPage = selection?.page || page
  const markdown = source?.type === 'text/markdown' || /\.(md|markdown)$/i.test(source?.name || '')

  return (
    <Modal open={open} onClose={onClose} title={`查看原文 · ${source?.name || asset?.name || '原文'}`} subtitle={source ? `${readableSize(source.size)} · 标注将保存到当前导入笔记` : '正在安全读取原始文件'} width={1120}>
      <div className="source-viewer">
        <div className="source-toolbar">
          <span className="source-file"><FileText size={15} />{source?.name || asset?.name}</span>
          {pdf && (
            <div className="source-controls" aria-label="PDF 页面导航">
              <button type="button" className="ui-icon-btn" aria-label="上一页" disabled={page <= 1 || rendering} onClick={() => goToPage(page - 1)}><ChevronLeft size={16} /></button>
              <input className="source-page-input" type="number" min="1" max={pageCount} value={pageInput} aria-label="跳转页码" onChange={(event) => setPageInput(event.target.value)} onBlur={() => goToPage(pageInput)} onKeyDown={(event) => { if (event.key === 'Enter') goToPage(pageInput) }} />
              <span className="source-page-total">/ {pageCount}</span>
              <button type="button" className="ui-icon-btn" aria-label="下一页" disabled={page >= pageCount || rendering} onClick={() => goToPage(page + 1)}><ChevronRight size={16} /></button>
            </div>
          )}
          <span className="ui-spacer" />
          {pdf && (
            <div className="source-controls" aria-label="PDF 缩放">
              <button type="button" className="ui-icon-btn" aria-label="缩小" disabled={zoom <= 0.6} onClick={() => setZoom((value) => Math.max(0.6, Math.round((value - 0.2) * 10) / 10))}><Minus size={15} /></button>
              <span className="source-zoom">{Math.round(zoom * 100)}%</span>
              <button type="button" className="ui-icon-btn" aria-label="放大" disabled={zoom >= 2} onClick={() => setZoom((value) => Math.min(2, Math.round((value + 0.2) * 10) / 10))}><Plus size={15} /></button>
              <button type="button" className="ui-icon-btn" aria-label="适合宽度" onClick={() => setZoom(1)}><ZoomIn size={15} /></button>
            </div>
          )}
        </div>

        {error && <div className="source-error" role="alert">{error}</div>}
        <div className="source-layout">
          <div className={`source-document${pdf ? ' is-pdf' : ''}`}>
            {loading && <div className="source-status"><Loader2 className="is-spinning" size={20} />正在读取原文…</div>}
            {!loading && !error && pdf && (
              <div className="pdf-page-wrap" onMouseUp={captureSelection}>
                <canvas ref={canvasRef} className="pdf-canvas" aria-label={`PDF 第 ${page} 页`} />
                <div ref={textLayerRef} className="textLayer pdf-text-layer" />
                {rendering && <div className="source-status"><Loader2 className="is-spinning" size={18} />正在渲染第 {page} 页…</div>}
              </div>
            )}
            {!loading && !error && !pdf && source?.type.startsWith('image/') && <img className="source-image" src={text} alt={source.name} />}
            {!loading && !error && !pdf && !source?.type.startsWith('image/') && (markdown
              ? <article className="source-markdown"><ReactMarkdown text={text} /></article>
              : <pre className="source-text">{text || '（没有可显示的文本）'}</pre>)}
          </div>

          {pdf && (
            <aside className="annotation-panel" aria-label="PDF 标注">
              <div className="annotation-title">页内标注</div>
              <p className="annotation-help">在左侧选中 PDF 文字，再写下笔记。标注会追加到导入笔记。</p>
              {selection ? (
                <>
                  <label className="annotation-label">第 {annotationPage} 页引用</label>
                  <textarea className="source-textarea quote-textarea" value={displayQuote} maxLength={MAX_QUOTE_CHARS} rows={5} onChange={(event) => { setQuote(event.target.value); setSelection((current) => current ? { ...current, quote: event.target.value } : current) }} />
                  <label className="annotation-label" htmlFor="source-annotation-note">我的笔记</label>
                  <textarea id="source-annotation-note" className="source-textarea" value={note} maxLength={MAX_ANNOTATION_NOTE_CHARS} rows={7} placeholder="记录理解、问题或与课程的联系…" onChange={(event) => setNote(event.target.value)} />
                  <div className="annotation-count">{note.length} / {MAX_ANNOTATION_NOTE_CHARS}</div>
                  {saveError && <div className="source-error" role="alert">{saveError}</div>}
                  <button type="button" className="ui-btn ui-btn-primary annotation-save" disabled={saving || !displayQuote.trim() || !note.trim()} onClick={persistAnnotation}>
                    {saving ? <Loader2 className="is-spinning" size={14} /> : <Save size={14} />}{saving ? '保存中…' : '保存到笔记'}
                  </button>
                </>
              ) : <div className="annotation-empty">尚未选择文字<br />可拖动选择当前页的一段原文</div>}
            </aside>
          )}
        </div>
      </div>
    </Modal>
  )
}
