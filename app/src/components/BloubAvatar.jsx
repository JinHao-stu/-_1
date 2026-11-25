import React, { useId } from 'react'
import './bloub-avatar.css'

// Bloub-style mascot (MIT-inspired interaction): one blob, two white eyes, an orbiting dot.
// Body colors come from CSS so dark mode keeps the face readable instead of leaving two eyes.
export default function BloubAvatar({ size = 44, state = 'idle', className = '', label = 'COISLE Agent' }) {
  const gid = `bloub-${String(useId()).replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <span
      className={`bloub-avatar is-${state}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
      title={label}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id={`${gid}-body`} x1="18" y1="12" x2="82" y2="92" gradientUnits="userSpaceOnUse">
            <stop offset="0" className="bloub-stop-hi" />
            <stop offset="1" className="bloub-stop-lo" />
          </linearGradient>
        </defs>
        <g className="bloub-blob">
          <path
            className="bloub-body"
            d="M50 7C77 7 93 25 93 50C93 77 75 93 50 93C24 93 7 76 7 50C7 24 23 7 50 7Z"
            fill={`url(#${gid}-body)`}
          />
          <path
            className="bloub-rim"
            d="M20 34C25 22 37 15 50 15C66 15 79 25 84 39C72 31 60 28 48 30C36 32 26 38 20 44Z"
          />
        </g>
        <g className="bloub-eyes">
          <g className="bloub-eye">
            <rect className="bloub-eye-shape" x="33" y="39" width="10" height="21" rx="5" />
          </g>
          <g className="bloub-eye bloub-eye-right">
            <rect className="bloub-eye-shape" x="57" y="39" width="10" height="21" rx="5" />
          </g>
        </g>
        <circle className="bloub-orbit" cx="50" cy="50" r="39" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="9 236" />
      </svg>
    </span>
  )
}