/**
 * 格子右上角的水彩图标 + 进度环 + 百分比。
 * 移植自 dsh-palace（MIT, Copyright (c) 2026 dsh-palace contributors）的 Moon.tsx。
 * 框固定 77×95（scale = 1 时的像素，整个格子由外层 transform 缩放）。轴测时图标立起来、带投影，进度环留在地面。
 */
import React from 'react'
import { iconGlyph, iconUrl } from './icons.js'

export function percentText(p) {
  const v = Math.max(0, Math.min(1, p)) * 100
  return `${v >= 10 || v === 0 ? Math.round(v) : v.toFixed(1)}%`
}

export function Moon({ icon, percent, label, onOpen }) {
  const pct = percent === undefined ? undefined : Math.max(0, Math.min(1, percent)) * 100
  const glyph = iconGlyph(icon)
  return (
    <button type="button" className="mp-moon" aria-label={label}
      onPointerDown={onOpen ? e => e.stopPropagation() : undefined}
      onClick={onOpen ? (e) => { e.stopPropagation(); onOpen() } : undefined}>
      <span className="mp-moon-shadow" aria-hidden="true" />
      {/* 光晕和进度环贴在地面上（轴测时跟着地面变成椭圆），只有图标立起来 */}
      <span className="mp-moon-ground" aria-hidden="true">
        <span className="mp-moon-halo" />
        <svg className="mp-moon-ring" viewBox="0 0 100 100">
          <circle className="mp-ring-wash" cx="50" cy="50" r="42" />
          {pct !== undefined && <circle className="mp-ring-progress" cx="50" cy="50" r="42" pathLength="100" strokeDasharray={`${pct} 100`} />}
        </svg>
      </span>
      <span className="mp-moon-relief">
        {glyph ? <span className="mp-moon-emoji" role="img" aria-label={icon}>{glyph}</span> : <img src={iconUrl(icon)} alt="" draggable={false} />}
      </span>
      {percent !== undefined && <span className="mp-moon-pct">{percentText(percent)}</span>}
    </button>
  )
}