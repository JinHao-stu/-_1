import React from 'react'
import { Code2, Copy, Eye, GitBranch, RotateCcw } from 'lucide-react'
import './ai.css'

/**
 * 消息操作条：助手消息 复制 / 预览（Markdown 原文与渲染切换）/ 重试；用户消息只有复制。
 */
export default function MessageActions({
  role = 'assistant',
  onCopy,
  preview = false,
  onTogglePreview,
  onRetry,
  onBranch,
  retryLabel = '重试',
  busy = false,
  className = '',
}) {
  return (
    <div className={`ai-msg-actions${role === 'user' ? ' is-user' : ''} ${className}`.trim()}>
      <button type="button" className="ai-msg-action" onClick={onCopy} title="复制这条消息">
        <Copy size={12} /> 复制
      </button>
      {role === 'assistant' && onTogglePreview ? (
        <button
          type="button"
          className={`ai-msg-action${preview ? ' is-on' : ''}`}
          onClick={onTogglePreview}
          aria-pressed={preview}
          title={preview ? '显示渲染结果' : '查看 Markdown 原文'}
        >
          {preview ? <Eye size={12} /> : <Code2 size={12} />}
          {preview ? '渲染' : '原文'}
        </button>
      ) : null}
      {onBranch ? (
        <button type="button" className="ai-msg-action" onClick={onBranch} title="从这里开一条新对话，原对话保留">
          <GitBranch size={12} /> 分枝
        </button>
      ) : null}
      {role === 'assistant' && onRetry ? (
        <button type="button" className="ai-msg-action" onClick={onRetry} disabled={busy} title="用同样的问题重试">
          <RotateCcw size={12} /> {retryLabel}
        </button>
      ) : null}
    </div>
  )
}