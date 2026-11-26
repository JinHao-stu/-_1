import React from 'react'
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

export default function ParamSliders({ params = [], values = {}, onChange, onReset }) {
  if (!Array.isArray(params) || !params.length) return null
  return (
    <div className="ui-param-list">
      {params.map((param) => {
        const value = values[param.id] ?? param.value
        return (
          <label className="ui-param-row" key={param.id}>
            <span>{param.label || param.id}</span>
            <input
              type="range"
              min={param.min}
              max={param.max}
              step={param.step}
              value={value}
              aria-label={param.label || param.id}
              onChange={(event) => onChange?.(param.id, Number(event.target.value))}
            />
            <span className="ui-param-value">{formatValue(value)}</span>
          </label>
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