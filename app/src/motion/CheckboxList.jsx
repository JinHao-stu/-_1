import React from 'react'
import './motion.css'

// Checkbox list：勾选时勾号是一笔"画"出来的（stroke-dashoffset 过渡），
// 文字同时变灰划线。用于作业 / 待办，比一个方块打勾更像"完成了一件事"。
function CheckMark({ checked }) {
  return (
    <span className={`coisle-check${checked ? ' is-on' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
      </svg>
    </span>
  )
}

export default function CheckboxList({
  items = [],
  onToggle,
  onRemove,
  emptyHint = '还没有待办',
  renderMeta = null,
}) {
  if (!items.length) return <div className="coisle-checklist-empty">{emptyHint}</div>
  return (
    <ul className="coisle-checklist">
      {items.map((item) => {
        const checked = Boolean(item.done)
        return (
          <li key={item.id} className={`coisle-checkitem${checked ? ' is-done' : ''}`}>
            <button
              type="button"
              className="coisle-checkitem-main"
              onClick={() => onToggle?.(item.id)}
              aria-pressed={checked}
            >
              <CheckMark checked={checked} />
              <span className="coisle-checkitem-text">{item.text}</span>
              {renderMeta ? <span className="coisle-checkitem-meta">{renderMeta(item)}</span> : null}
            </button>
            {onRemove ? (
              <button type="button" className="coisle-checkitem-x" onClick={() => onRemove(item.id)} aria-label="移除">×</button>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}