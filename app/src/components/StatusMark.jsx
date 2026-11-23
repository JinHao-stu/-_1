import { findStatusPreset } from './personalization.js'
import './status-mark.css'

/** StatusMark — QQ 式灵动状态图标（纯 CSS 动画，随强调色/预设色走） */
export default function StatusMark({ icon = 'focus', size = 18, className = '', title }) {
  const preset = findStatusPreset(icon)
  return (
    <span
      className={`status-mark status-mark--${preset.key}${className ? ` ${className}` : ''}`}
      style={{ '--sm-size': `${size}px`, '--sm-color': preset.color }}
      title={title ?? `${preset.label} · ${preset.hint}`}
      role="img"
      aria-label={preset.label}
    >
      <i /><i /><i />
    </span>
  )
}
