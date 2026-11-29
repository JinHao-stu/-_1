import React from 'react'
import { Quote, X } from 'lucide-react'
import MarkerText, { Mark } from '../motion/MarkerText.jsx'
import './kit.css'

/**
 * Marker Quote · R27 批注质感
 * 复用全站 MarkerText 的手绘描边（下划线 / 高亮 / 圈选），让引用与批注不再
 * 是普通灰底 blockquote。点击「引用图标」可编辑（交给调用方），X 删除。
 */
export default function MarkerQuote({
  text = '',
  source = '',
  variant = 'underline',
  editable = true,
  onEdit,
  onRemove,
  className = '',
}) {
  return (
    <div className={`mk-root mk-marker-quote ${className}`.trim()}>
      <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start' }}>
        <span style={{ flex: 'none', marginTop: 2, color: 'var(--accent)' }}><Quote size={11} /></span>
        <MarkerText className="mk-marker-ink">
          <Mark variant={variant}>{String(text).slice(0, 420)}</Mark>
        </MarkerText>
      </div>
      <span className="mk-marker-hint">
        {source || '对话选区'}
        {editable && onEdit ? (
          <button type="button" onClick={() => onEdit(text)} style={{ marginLeft: 8, border: 0, background: 'none', color: 'var(--accent)', cursor: 'pointer', font: 'inherit' }}>编辑</button>
        ) : null}
        {onRemove ? (
          <button type="button" onClick={() => onRemove()} style={{ marginLeft: 8, border: 0, background: 'none', color: 'var(--mk-muted)', cursor: 'pointer', font: 'inherit' }} aria-label="删除引用"><X size={9} style={{ verticalAlign: '-1px' }} /> 删除</button>
        ) : null}
      </span>
    </div>
  )
}