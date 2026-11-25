import React from 'react'

// Code 39 is self-checking and widely supported by handheld scanners.
// Each character is 9 elements (bar/space alternating), 3 of them wide.
const PATTERNS = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw',
  E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn',
  I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww',
  M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn',
  Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn', Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '$': 'nwnwnwnnn',
  '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn', '*': 'nwnnwnwnn',
}

const WIDE = 3
const NARROW = 1

export function code39Modules(value) {
  const text = String(value || '').toUpperCase().replace(/[^0-9A-Z.\- $/+%]/g, '').slice(0, 28)
  if (!text) return []
  const chars = ['*', ...text, '*']
  const modules = []
  chars.forEach((char, index) => {
    const pattern = PATTERNS[char]
    if (!pattern) return
    for (let i = 0; i < 9; i += 1) modules.push({ bar: i % 2 === 0, width: pattern[i] === 'w' ? WIDE : NARROW })
    if (index < chars.length - 1) modules.push({ bar: false, width: NARROW })
  })
  return modules
}

export default function Code39({ value = '', height = 34, className = '', color = 'currentColor', showText = false }) {
  const modules = code39Modules(value)
  if (!modules.length) return null
  const total = modules.reduce((sum, module) => sum + module.width, 0)
  let cursor = 0
  const bars = []
  modules.forEach((module, index) => {
    if (module.bar) bars.push(<rect key={index} x={cursor} y="0" width={module.width} height="100" />)
    cursor += module.width
  })
  const label = String(value || '').toUpperCase()
  return (
    <span className={`code39${className ? ` ${className}` : ''}`}>
      <svg
        viewBox={`0 0 ${total} 100`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`条形码 ${label}`}
        style={{ height, color, fill: 'currentColor', display: 'block', width: '100%' }}
      >
        <title>{label}</title>
        {bars}
      </svg>
      {showText ? <span className="code39-text">{label}</span> : null}
    </span>
  )
}