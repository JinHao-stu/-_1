import React from 'react'
import { Trash2 } from 'lucide-react'
import Modal from '../ui/Modal.jsx'
import { clearAnnotations, removeAnnotation, useAnnotations } from './annotations.js'
import './ai.css'

const fmt = (iso) => {
  try {
    return new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

/**
 * 本机批注查看 / 删除。批注只存在 localStorage（coisle.annotations），不写笔记正文。
 */
export default function AnnotationsDialog({ open, onClose }) {
  const items = useAnnotations()
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="本机批注"
      subtitle="只保存在这个浏览器里；不会写入笔记正文，也不会发送给模型。"
      width={620}
      footer={items.length ? (
        <button
          type="button"
          className="ui-btn ui-btn-ghost ui-btn-sm"
          onClick={() => clearAnnotations()}
        >
          清空全部
        </button>
      ) : undefined}
    >
      {items.length ? (
        <ul className="ai-annotation-list">
          {items.map((item) => (
            <li key={item.id} className="ai-annotation-item">
              <blockquote>{item.text}</blockquote>
              <div className="ai-annotation-meta">
                <span>{item.source || '未标注来源'}</span>
                <span>{fmt(item.createdAt)}</span>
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