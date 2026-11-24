import React from 'react'
import './bloub-avatar.css'

// Bloub-style mascot (MIT-inspired interaction): one black blob, two white eyes, an orbiting dot.
export default function BloubAvatar({ size = 44, state = 'idle', className = '', label = 'COISLE Agent' }) {
  return (
    <span
      className={`bloub-avatar is-${state}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
      title={label}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <g className="bloub-blob">
          <path
            d="M50 7C77 7 93 25 93 50C93 77 75 93 50 93C24 93 7 76 7 50C7 24 23 7 50 7Z"
            fill="#17151a"
          />
          <path
            d="M20 34C25 22 37 15 50 15C66 15 79 25 84 39C72 31 60 28 48 30C36 32 26 38 20 44Z"
            fill="#fff"
            opacity=".055"
          />
        </g>
        <g className="bloub-eyes">
          <g className="bloub-eye">
            <rect x="33" y="39" width="10" height="21" rx="5" fill="#fff" />
          </g>
          <g className="bloub-eye bloub-eye-right">
            <rect x="57" y="39" width="10" height="21" rx="5" fill="#fff" />
          </g>
        </g>
        <circle className="bloub-orbit" cx="50" cy="50" r="39" fill="none" stroke="#17151a" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="9 236" opacity=".55" />
      </svg>
    </span>
  )
}