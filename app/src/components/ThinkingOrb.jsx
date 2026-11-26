import React from 'react'
import '../styles/thinking-orb.css'

// 克制的“思考态”：玻璃球 + 低频旋光，可被 prefers-reduced-motion 关闭。
export default function ThinkingOrb({ size = 42, className = '' }) {
  return (
    <span
      className={`thinking-orb${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role="status"
      aria-label="思考中"
    />
  )
}