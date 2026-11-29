import React from 'react'
import './motion.css'

// Marker text（Kokunot marker-text 的意图）：像马克笔划过一句话。
// 三重渐变模拟笔触边缘的不齐，不是一条规整的高亮条。
export default function MarkerText({ children, tone = 'accent', className = '' }) {
  return (
    <mark className={`coisle-marker is-${tone} ${className}`.trim()}>
      <span>{children}</span>
    </mark>
  )
}
