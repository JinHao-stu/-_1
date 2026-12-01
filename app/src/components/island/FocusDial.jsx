import React, { useMemo } from 'react'

const TICKS = 60
const CENTER = 88
const OUTER = 82

const pad = (value) => String(Math.max(0, Math.floor(Number(value) || 0))).padStart(2, '0')

/** 极简环形计时盘：60 格刻度，走过的刻度变长变深，中间是大号剩余时间与两行说明。 */
export default function FocusDial({ mm, ss, pct, caption, sub, done }) {
  const elapsed = Math.round(Math.min(100, Math.max(0, Number(pct) || 0)) / 100 * TICKS)
  const ticks = useMemo(() => Array.from({ length: TICKS }, (_, index) => {
    const on = index < elapsed
    const quarter = index % 5 === 0
    const inner = on ? (quarter ? 66 : 71) : (quarter ? 73 : 76)
    return (
      <line
        key={index}
        x1={CENTER}
        y1={CENTER - OUTER}
        x2={CENTER}
        y2={CENTER - inner}
        transform={`rotate(${(index * 360) / TICKS} ${CENTER} ${CENTER})`}
        className={on ? 'is-on' : ''}
      />
    )
  }), [elapsed])

  return (
    <div className="island-focus-dial" role="img" aria-label={`剩余 ${pad(mm)}:${pad(ss)}，${caption}`}>
      <svg className="island-focus-ticks" viewBox="0 0 176 176" aria-hidden="true">{ticks}</svg>
      <div className="island-focus-center">
        <svg className="island-focus-sun" viewBox="0 0 24 24" aria-hidden="true">
          {done
            ? <path d="M5 12.5 10 17.5 19 7.5" />
            : (
              <>
                <path d="M12 4.5v3" />
                <path d="M6.6 8.1l1.5 1.5" />
                <path d="M17.4 8.1l-1.5 1.5" />
                <path d="M7.5 16a4.5 4.5 0 0 1 9 0" />
                <path d="M3.5 16h17" />
              </>
            )}
        </svg>
        <span className="island-focus-time">{pad(mm)}:{pad(ss)}</span>
        <span className="island-focus-caption">{caption}</span>
        <span className="island-focus-sub">{sub}</span>
      </div>
    </div>
  )
}
