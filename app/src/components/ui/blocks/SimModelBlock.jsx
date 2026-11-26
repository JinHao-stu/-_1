import React, { useEffect, useMemo, useState } from 'react'
import { MathText } from '../../../lib/math.jsx'
import BlockFrame from './BlockFrame.jsx'
import PlotChart from './PlotChart.jsx'
import ParamSliders from './ParamSliders.jsx'

/**
 * sim 的声明式模型：参数 → 表达式模型 → 曲线。
 * 与 PlotChart 共用受控表达式求值器，不加载任何新库。
 */
export default function SimModelBlock({ block }) {
  const { model } = block
  const controls = Array.isArray(block.controls) ? block.controls : []
  const signature = useMemo(
    () => JSON.stringify(controls.map((control) => [control.id, control.value, control.min, control.max])),
    [controls],
  )
  const initial = useMemo(
    () => Object.fromEntries(controls.map((control) => [control.id, control.value])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  )
  const [values, setValues] = useState(initial)
  useEffect(() => setValues(initial), [initial])

  const series = model.series.map((item) => ({
    label: item.label,
    yExpr: item.y,
    xExpr: item.x || '',
    color: item.color,
  }))

  return (
    <BlockFrame type="sim" title={block.title} caption={block.caption} evidence={block.evidence}>
      {block.predict?.prompt ? (
        <p className="ui-muted" style={{ marginBottom: 8 }}>
          先预测：<MathText text={block.predict.prompt} />
        </p>
      ) : null}
      <PlotChart
        series={series}
        xMin={model.range.min}
        xMax={model.range.max}
        samples={model.range.samples}
        params={values}
        varName={model.var}
        yMin={model.yMin}
        yMax={model.yMax}
        xLabel={model.xLabel || model.var}
        yLabel={model.yLabel}
      />
      <ParamSliders
        params={controls}
        values={values}
        onChange={(id, value) => setValues((previous) => ({ ...previous, [id]: value }))}
        onReset={controls.length ? () => setValues(initial) : null}
      />
      {block.task ? (
        <p className="ui-muted" style={{ marginTop: 8 }}>
          任务：<MathText text={block.task} />
        </p>
      ) : null}
    </BlockFrame>
  )
}