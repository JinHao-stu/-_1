import React from 'react'
import { Loader2 } from 'lucide-react'

export function Btn({ children, variant = 'ghost', size = 'md', className = '', icon, ...props }) {
  return (
    <button type="button" className={`ui-btn ui-btn-${variant} ui-btn-${size} ${className}`} {...props}>
      {icon}
      {children}
    </button>
  )
}

export function IconBtn({ children, className = '', label, ...props }) {
  return (
    <button type="button" className={`ui-icon-btn ${className}`} aria-label={label} title={label} {...props}>
      {children}
    </button>
  )
}

export function Tag({ children, tone = 'neutral', ...props }) {
  return <span className={`ui-tag ui-tag-${tone}`} {...props}>{children}</span>
}

export function SectionLabel({ children, right }) {
  return (
    <div className="ui-section-label">
      <span>{children}</span>
      {right}
    </div>
  )
}

export function Switch({ on, onChange, label }) {
  return (
    <button
      type="button"
      className={`coisle-switch${on ? ' is-on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange?.(!on)}
    />
  )
}

export function Spinner({ size = 16 }) {
  return <Loader2 size={size} className="ui-spin" aria-label="加载中" />
}

export function EmptyState({ icon, title, desc, actions, className = '' }) {
  return (
    <div className={`ui-empty ${className}`}>
      {icon && <div className="ui-empty-icon">{icon}</div>}
      <div className="ui-empty-title serif-display">{title}</div>
      {desc && <div className="ui-empty-desc">{desc}</div>}
      {actions && <div className="ui-empty-actions">{actions}</div>}
    </div>
  )
}

export function Kbd({ children }) {
  return <kbd className="ui-kbd">{children}</kbd>
}

export function Divider({ label }) {
  return <div className="ui-divider">{label && <span>{label}</span>}</div>
}