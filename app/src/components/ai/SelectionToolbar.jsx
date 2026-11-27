import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Highlighter, MessageCircleQuestion, Quote } from 'lucide-react'
import './ai.css'

/**
 * 划词工具条：在消息区域内选中文字后出现「引用 / 追问 / 批注」。
 * 只监听指定容器内的选区，不会干扰输入框自身的文本选择。
 */
export default function SelectionToolbar({
  containerRef,
  onQuote,
  onAsk,
  onAnnotate,
  disabled = false,
}) {
  const [state, setState] = useState(null)

  useEffect(() => {
    if (disabled) { setState(null); return undefined }
    const container = containerRef?.current
    if (!container) return undefined

    const hide = () => setState(null)

    const read = () => {
      const selection = window.getSelection?.()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) { hide(); return }
      const text = String(selection.toString() || '').trim()
      if (text.length < 2 || text.length > 900) { hide(); return }
      const range = selection.getRangeAt(0)
      const anchor = range.commonAncestorContainer
      const element = anchor?.nodeType === 1 ? anchor : anchor?.parentElement
      if (!element || !container.contains(element)) { hide(); return }
      if (element.closest?.('input, textarea, [contenteditable="true"]')) { hide(); return }
      let rect
      try { rect = range.getBoundingClientRect() } catch { hide(); return }
      if (!rect || (!rect.width && !rect.height)) { hide(); return }
      const width = 236
      const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8))
      const top = rect.top > 54 ? rect.top - 44 : rect.bottom + 8
      setState({ text, left, top, width })
    }

    const onPointerUp = (event) => {
      if (!container.contains(event.target)) { hide(); return }
      // 等浏览器完成选区更新
      setTimeout(read, 0)
    }
    const onKeyUp = (event) => {
      if (event.key === 'Escape') { hide(); return }
      setTimeout(read, 0)
    }
    const onScroll = () => hide()

    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('keyup', onKeyUp)
    container.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('keyup', onKeyUp)
      container.removeEventListener('scroll', onScroll, true)
    }
  }, [containerRef, disabled])

  const act = (handler) => {
    const text = state?.text
    setState(null)
    try { window.getSelection()?.removeAllRanges() } catch { /* ignore */ }
    if (text) handler?.(text)
  }

  if (!state || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="ai-selection-toolbar"
      role="toolbar"
      aria-label="选中文字的操作"
      style={{ left: state.left, top: state.top, width: state.width }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button type="button" onClick={() => act(onQuote)} title="把选区插入输入框">
        <Quote size={12} /> 引用
      </button>
      <button type="button" onClick={() => act(onAsk)} title="带着选区向助手追问">
        <MessageCircleQuestion size={12} /> 追问
      </button>
      <button type="button" onClick={() => act(onAnnotate)} title="只保存在本机的批注">
        <Highlighter size={12} /> 批注
      </button>
    </div>,
    document.body,
  )
}