import React, { useEffect, useMemo, useState } from 'react'
import BlockFrame from './BlockFrame.jsx'
import PlotChart from './PlotChart.jsx'
import ParamSliders from './ParamSliders.jsx'

export default function PlotBlock({ block }) {
  const params = Array.isArray(block.params) ? block.params : []
  const signature = useMemo(
    () => JSON.stringify(params.map((param) => [param.id, param.value, param.min, param.max])),
    [params],
  )
  const initial = useMemo(
    () => Object.fromEntries(params.map((param) => [param.id, param.value])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  )
  const [values, setValues] = useState(initial)
  useEffect(() => setValues(initial), [initial])

  const series = block.series.map((item) => ({ label: item.label, expr: item.expr, color: item.color }))

  return (
    <BlockFrame type="plot" title={block.title} caption={block.caption} evidence={block.evidence}>
      <PlotChart
        series={series}
        xMin={block.xMin}
        xMax={block.xMax}
        samples={block.samples}
        params={values}
        varName="x"
        yMin={block.yMin}
        yMax={block.yMax}
        xLabel={block.xLabel || 'x'}
        yLabel={block.yLabel}
        grid={block.grid}
      />
      <ParamSliders
        params={params}
        values={values}
        onChange={(id, value) => setValues((previous) => ({ ...previous, [id]: value }))}
        onReset={params.length ? () => setValues(initial) : null}
      />
    </BlockFrame>
  )
}