import React, { useEffect, useState } from 'react'
import { Btn } from '../ui.jsx'

function formatValue(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  const abs = Math.abs(n)
  if (abs >= 1000) return n.toFixed(0)
  if (abs >= 10) return String(Math.round(n * 10) / 10)
  if (abs >= 1) return String(Math.round(n * 100) / 100)
  return String(Math.round(n * 1000) / 1000)
}

function clampParam(value, param) {
  const min = Number.isFinite(Number(param?.min)) ? Number(param.min) : -1e6
  const max = Number.isFinite(Number(param?.max)) ? Number(param.max) : 1e6
  return Math.max(min, Math.min(max, value))
}

/** 单个参数：滑块粗调 + 数字框精确输入，两者实时联动。 */
function ParamRow({ param, value, onChange }) {
  const [draft, setDraft] = useState(() => formatValue(value))
  useEffect(() => {
    setDraft(formatValue(value))
  }, [value])
  const commit = () => {
    const parsed = Number(draft)
    if (Number.isFinite(parsed)) onChange?.(clampParam(parsed, param))
    else setDraft(formatValue(value))
  }
  return (
    <label className="ui-param-row">
      <span>{param.label || param.id}</span>
      <input
        type="range"
        min={param.min}
        max={param.max}
        step={param.step}
        value={value}
        aria-label={param.label || param.id}
        onChange={(event) => onChange?.(Number(event.target.value))}
      />
      <input
        className="ui-param-number"
        type="text"
        inputMode="decimal"
        value={draft}
        aria-label={`${param.label || param.id} 数值`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); commit(); event.currentTarget.blur() }
          if (event.key === 'Escape') { setDraft(formatValue(value)); event.currentTarget.blur() }
        }}
      />
    </label>
  )
}

export default function ParamSliders({ params = [], values = {}, onChange, onReset }) {
  if (!Array.isArray(params) || !params.length) return null
  return (
    <div className="ui-param-list">
      {params.map((param) => {
        const value = values[param.id] ?? param.value
        return (
          <ParamRow
            key={param.id}
            param={param}
            value={value}
            onChange={(next) => onChange?.(param.id, next)}
          />
        )
      })}
      {onReset ? (
        <div className="ui-param-reset">
          <Btn size="sm" variant="ghost" onClick={onReset}>恢复默认</Btn>
        </div>
      ) : null}
    </div>
  )
}