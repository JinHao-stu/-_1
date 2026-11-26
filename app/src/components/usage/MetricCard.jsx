import React from 'react'
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import Sparkline from '../ui/Sparkline.jsx'
import { deltaDirection, formatCompact, formatDelta, formatFull } from './utils.js'

const DELTA_ICON = { up: ArrowUpRight, down: ArrowDownRight, flat: Minus }

/**
 * 指标卡：大数字 + 单位 + 真实周期变化 + 迷你趋势。
 * 上一周期没有记录（pct = null）时不显示变化标签，而不是编造 0%。
 */
export default function MetricCard({
  label, value, unit, delta = null, deltaLabel = '', hint = '', spark = [], sparkDates = null,
  index = 0, loading = false, format = formatCompact,
}) {
  const dir = deltaDirection(delta)
  const Icon = DELTA_ICON[dir] || Minus
  const display = loading ? '—' : format(value)

  return (
    <article className="usage2-kpi" style={{ '--i': index }}>
      <div className="usage2-kpi-top">
        <span className="usage2-kpi-label">{label}</span>
        {delta != null && !loading ? (
          <span className={`usage2-kpi-delta is-${dir}`} title={`${deltaLabel} ${formatDelta(delta)}`}>
            <Icon size={11} aria-hidden="true" />
            {formatDelta(delta)}
          </span>
        ) : null}
      </div>

      <div className="usage2-kpi-value-row">
        <b className="usage2-kpi-value" title={loading ? undefined : formatFull(value)}>{display}</b>
        <span className="usage2-kpi-unit">{unit}</span>
      </div>

      {delta != null && !loading ? <span className="usage2-kpi-vs">{deltaLabel}</span> : null}
      {hint ? <p className="usage2-kpi-hint">{hint}</p> : null}

      <div className="usage2-kpi-spark" aria-hidden={spark.every((n) => !Number(n)) ? 'true' : undefined}>
        <Sparkline
          values={spark}
          dates={sparkDates}
          height={38}
          unit=""
          showAxis={false}
          emptyLabel=""
          ariaLabel={`${label}近 14 天趋势`}
          formatValue={(v) => formatFull(v)}
        />
      </div>
    </article>
  )
}