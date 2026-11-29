import React from 'react'
import { ArrowUpRight, MessageSquarePlus, NotebookPen, Trash2 } from 'lucide-react'
import Modal from '../ui/Modal.jsx'
import { clearAnnotations, removeAnnotation, updateAnnotation, useAnnotations } from './annotations.js'
import { MarkerQuote, HoldButton } from '../motion-kit/index.js'
import './ai.css'

const fmt = (iso) => {
  try {
    return new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

/**
 * 本机批注查看 / 编辑 / 删除。批注只存在 localStorage（coisle.annotations），
 * 不写笔记正文。引用文本使用全站 MarkerText 的手绘批注质感（R27）。
 */
export default function AnnotationsDialog({ open, onClose, onQuote, onAskSide, onSaveNote }) {
  const items = useAnnotations()
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="本机批注"
      subtitle="只保存在这个浏览器里；不会写入笔记正文，也不会发送给模型。"
      width={640}
      footer={items.length ? (
        <div className="ai-annotation-foot">
          <span className="ui-muted">清空不可撤销 · 请按住确认</span>
          <HoldButton
            label="按住清空全部"
            doneLabel="已清空"
            duration={1200}
            width={168}
            onComplete={() => clearAnnotations()}
          />
        </div>
      ) : undefined}
    >
      {items.length ? (
        <ul className="ai-annotation-list">
          {items.map((item) => (
            <li key={item.id} className="ai-annotation-item">
              <MarkerQuote text={item.text} source={item.source || '未标注来源'} variant="underline" editable={false} />
              <textarea
                className="ai-annotation-note"
                rows={2}
                value={item.note || ''}
                placeholder="写一条自己的批注意见（只存本机）…"
                onChange={(event) => updateAnnotation(item.id, { note: event.target.value })}
                aria-label="批注意见"
              />
              <div className="ai-annotation-meta">
                <span>{fmt(item.createdAt)}</span>
                <span className="ui-spacer" />
                {onQuote ? <button type="button" className="ai-annotation-action" onClick={() => { onQuote(item); onClose?.() }}><ArrowUpRight size={12} /> 引用</button> : null}
                {onAskSide ? <button type="button" className="ai-annotation-action" onClick={() => { onAskSide(item); onClose?.() }}><MessageSquarePlus size={12} /> 侧栏问</button> : null}
                {onSaveNote ? <button type="button" className="ai-annotation-action" onClick={() => onSaveNote(item)}><NotebookPen size={12} /> 存笔记</button> : null}
                <button
                  type="button"
                  className="ai-annotation-delete"
                  onClick={() => removeAnnotation(item.id)}
                  aria-label="删除这条批注"
                >
                  <Trash2 size={12} /> 删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="ai-annotation-empty">
          还没有批注。在对话里选中一段文字，点「批注」即可保存到本机。
        </div>
      )}
    </Modal>
  )
}