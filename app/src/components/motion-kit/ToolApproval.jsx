import React from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ShieldAlert, Sparkles, X } from 'lucide-react'
import './kit.css'

/**
 * Tool Approval · R14 工具审批卡
 * 当输入框通过 / 命令选择技能、插件或 MCP 时，先把「将注入什么」摊开，
 * 明确允许/拒绝；不会静默启用。动效沿用本站 spring 280/26。
 */
export default function ToolApproval({
  tool,
  onApprove,
  onDeny,
  className = '',
}) {
  const reduce = useReducedMotion()
  if (!tool) return null
  const Icon = tool.type === 'plugin' ? Sparkles : ShieldAlert
  return (
    <motion.div
      className={`mk-root mk-approval ${className}`.trim()}
      initial={reduce ? false : { opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 280, damping: 26 }}
      role="alertdialog"
      aria-label="工具注入确认"
    >
      <div className="mk-approval-head">
        <span className="mk-approval-ico" aria-hidden="true"><Icon size={15} /></span>
        <span className="mk-approval-copy">
          <b>允许本轮注入{tool.type === 'plugin' ? '插件' : tool.type === 'mcp' ? 'MCP 工具' : '技能'}「{tool.name}」？</b>
          <span>{tool.description || tool.instructions?.slice(0, 140) || '说明会随本条消息发送给模型；不会执行本地脚本。'}</span>
        </span>
        <button type="button" className="ui-icon-btn" style={{ width: 22, height: 22 }} onClick={() => onDeny?.(tool)} aria-label="取消">
          <X size={12} />
        </button>
      </div>
      {tool.instructions ? (
        <details className="mk-approval-detail">
          <summary>查看将注入的原文（{String(tool.instructions).length} 字）</summary>
          <pre>{String(tool.instructions).slice(0, 2000)}</pre>
        </details>
      ) : null}
      <div className="mk-approval-foot">
        <button type="button" className="mk-approval-deny mk-btn" onClick={() => onDeny?.(tool)}>只在本次使用</button>
        <button type="button" className="mk-approval-allow mk-btn" onClick={() => onApprove?.(tool)}>允许并加入</button>
      </div>
    </motion.div>
  )
}