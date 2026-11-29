import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Brain, Copy, Download, Eye, EyeOff, Grid3x3, MessageSquare, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import BlockFrame from './BlockFrame.jsx'
import PlotChart, { SurfacePlot3D } from './PlotChart.jsx'
import ParamSliders from './ParamSliders.jsx'
import { Btn } from '../ui.jsx'
import { evaluateExpression, validateExpression } from '../../../lib/ui-protocol.js'
import {
  DEFAULT_SURFACE,
  PLOT_FUNCTION_PRESETS,
  SERIES_COLORS,
  SURFACE_EXAMPLES,
  SURFACE_MODES,
  buildChartPrompt,
  chartImageDataUrl,
  copyChartImage,
  downloadSvg,
  expressionIssue,
  formatNumber,
  saveChartToCanvas,
  sendPromptToComposer,
  seriesSummary,
  sortPointSeries,
} from '../../../lib/plot-studio.js'

const MAX_SERIES = 8

const colorFor = (item, index) => item || SERIES_COLORS[index % SERIES_COLORS.length]

function buildInitial(block) {
  const rawParams = Array.isArray(block.params) ? block.params : []
  const values = Object.fromEntries(rawParams.map((param) => {
    const fallback = Number.isFinite(Number(param?.min)) ? Number(param.min) : 0
    return [param.id, Number.isFinite(Number(param?.value)) ? Number(param.value) : fallback]
  }))
  const rawSeries = Array.isArray(block.series) ? block.series : []
  const series = rawSeries.map((item, index) => {
    const points = Array.isArray(item.points) ? sortPointSeries(item.points) : null
    return {
      id: `seed_${index}`,
      label: item.label || (points?.length ? `可拖点曲线 ${index + 1}` : `曲线 ${index + 1}`),
      expr: points?.length ? '' : String(item.expr || item.yExpr || ''),
      color: colorFor(item.color, index),
      visible: item.hidden !== true,
      lift: Number(item.lift) || 0,
      points: points?.length ? points : null,
    }
  })
  return { values, series }
}

function initialSurface(block) {
  if (block.type === 'plot3d') {
    const pointCloud = Array.isArray(block.points) && block.points.length > 0
    return {
      expr: String(block.expr || ''),
      mode: block.mode === 'scatter' || (pointCloud && !block.expr) ? 'scatter' : 'surface',
      xMin: Number.isFinite(Number(block.xMin)) ? Number(block.xMin) : DEFAULT_SURFACE.xMin,
      xMax: Number.isFinite(Number(block.xMax)) ? Number(block.xMax) : DEFAULT_SURFACE.xMax,
      yMin: Number.isFinite(Number(block.yMin)) ? Number(block.yMin) : DEFAULT_SURFACE.yMin,
      yMax: Number.isFinite(Number(block.yMax)) ? Number(block.yMax) : DEFAULT_SURFACE.yMax,
      res: Math.max(8, Math.min(40, Number(block.res) || 26)),
      label: block.title || '三维曲面',
    }
  }
  if (block.surface) {
    const source = block.surface
    return {
      expr: String(source.expr || DEFAULT_SURFACE.expr),
      mode: source.mode === 'scatter' ? 'scatter' : 'surface',
      xMin: Number.isFinite(Number(source.xMin)) ? Number(source.xMin) : DEFAULT_SURFACE.xMin,
      xMax: Number.isFinite(Number(source.xMax)) ? Number(source.xMax) : DEFAULT_SURFACE.xMax,
      yMin: Number.isFinite(Number(source.yMin)) ? Number(source.yMin) : DEFAULT_SURFACE.yMin,
      yMax: Number.isFinite(Number(source.yMax)) ? Number(source.yMax) : DEFAULT_SURFACE.yMax,
      res: Math.max(8, Math.min(40, Number(source.res) || 26)),
      label: source.label || DEFAULT_SURFACE.label,
    }
  }
  return { ...DEFAULT_SURFACE, mode: 'surface', res: 26, label: DEFAULT_SURFACE.label }
}

function SeriesRow({
  item, index, epoch, selected, params, varName, xMin, xMax, canRemove,
  onSelect, onCommit, onToggle, onRemove,
}) {
  const [draft, setDraft] = useState(item.expr)
  const [error, setError] = useState('')
  useEffect(() => {
    setDraft(item.expr)
    setError('')
  }, [item.id, epoch]) // eslint-disable-line react-hooks/exhaustive-deps

  if (item.points?.length) {
    return (
      <div className={`ui-plot-series-row${selected ? ' is-selected' : ''}${item.visible ? '' : ' is-hidden'}`}>
        <button type="button" className="ui-plot-series-main" onClick={() => onSelect(index)}>
          <span className="ui-plot-dot" style={{ background: item.color }} />
          <span className="ui-plot-series-label">{item.label}</span>
          <span className="ui-plot-series-meta">可拖点曲线 · {item.points.length} 个控制点</span>
        </button>
        <div className="ui-plot-series-actions">
          <button type="button" onClick={() => onToggle(index)} aria-label={item.visible ? '隐藏曲线' : '显示曲线'} title={item.visible ? '隐藏曲线' : '显示曲线'}>
            {item.visible ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
          {canRemove ? (
            <button type="button" onClick={() => onRemove(index)} aria-label="删除曲线" title="删除曲线"><Trash2 size={13} /></button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div className={`ui-plot-series-row is-expr${selected ? ' is-selected' : ''}${item.visible ? '' : ' is-hidden'}`}>
      <div className="ui-plot-series-line">
        <button type="button" className="ui-plot-series-select" onClick={() => onSelect(index)} aria-label={`选中 ${item.label}`} title="选中这条曲线">
          <span className="ui-plot-dot" style={{ background: item.color }} />
        </button>
        <input
          className="ui-plot-expr-input"
          value={draft}
          spellCheck={false}
          aria-label={`${item.label} 的表达式`}
          onChange={(event) => {
            const next = event.target.value
            setDraft(next)
            const issue = expressionIssue(next, { varName, xMin, xMax, params })
            setError(issue)
            if (!issue) onCommit(index, next)
          }}
          onFocus={() => onSelect(index)}
        />
        <div className="ui-plot-series-actions">
          <button type="button" onClick={() => onToggle(index)} aria-label={item.visible ? '隐藏曲线' : '显示曲线'} title={item.visible ? '隐藏曲线' : '显示曲线'}>
            {item.visible ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
          {canRemove ? (
            <button type="button" onClick={() => onRemove(index)} aria-label="删除曲线" title="删除曲线"><Trash2 size={13} /></button>
          ) : null}
        </div>
      </div>
      {error ? <div className="ui-plot-error" role="status">{error}</div> : null}
    </div>
  )
}

export default function PlotBlock({ block }) {
  const is3DBlock = block.type === 'plot3d'
  const params = Array.isArray(block.params) ? block.params : []
  const signature = useMemo(() => JSON.stringify({
    title: block.title,
    params: params.map((param) => [param.id, param.value, param.min, param.max]),
    series: block.series,
    xMin: block.xMin,
    xMax: block.xMax,
    yMin: block.yMin,
    yMax: block.yMax,
    expr: block.expr,
    type: block.type,
    mode: block.mode,
    surface: block.surface,
  }), [block, params])

  const initial = useMemo(() => buildInitial(block), [signature]) // eslint-disable-line react-hooks/exhaustive-deps
  const [values, setValues] = useState(initial.values)
  const [series, setSeries] = useState(initial.series)
  const [selected, setSelected] = useState(initial.series.length ? 0 : -1)
  const [epoch, setEpoch] = useState(0)
  const [tab, setTab] = useState(is3DBlock || block.mode === '3d' || block.surface ? '3d' : '2d')
  const [gridOn, setGridOn] = useState(block.grid !== false)
  const [view, setView] = useState(null)
  const [viewReset, setViewReset] = useState(0)
  const [view3dReset, setView3dReset] = useState(0)
  const [surface, setSurface] = useState(() => initialSurface(block))
  const [surfaceDraft, setSurfaceDraft] = useState(() => initialSurface(block).expr)
  const [surfaceError, setSurfaceError] = useState('')
  const [surfaceData, setSurfaceData] = useState(null)
  const [pointCloudOn, setPointCloudOn] = useState(() => Boolean(is3DBlock && Array.isArray(block.points) && block.points.length))
  const [newExpr, setNewExpr] = useState('')
  const [addError, setAddError] = useState('')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState(null)
  const counterRef = useRef(0)
  const noticeTimer = useRef(null)
  const chartRef = useRef(null)

  useEffect(() => {
    const next = buildInitial(block)
    const nextSurface = initialSurface(block)
    setValues(next.values)
    setSeries(next.series)
    setSelected(next.series.length ? 0 : -1)
    setEpoch((value) => value + 1)
    setTab(block.type === 'plot3d' || block.mode === '3d' || block.surface ? '3d' : '2d')
    setGridOn(block.grid !== false)
    setSurface(nextSurface)
    setSurfaceDraft(nextSurface.expr)
    setSurfaceError('')
    setSurfaceData(null)
    setPointCloudOn(Boolean(block.type === 'plot3d' && Array.isArray(block.points) && block.points.length))
    setViewReset((value) => value + 1)
    setView3dReset((value) => value + 1)
  }, [signature]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current) }, [])

  const showNotice = (text, tone = 'info') => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    setNotice({ text, tone })
    noticeTimer.current = setTimeout(() => setNotice(null), 4200)
  }

  const xMin = Number.isFinite(Number(block.xMin)) ? Number(block.xMin) : -10
  const xMax = Number.isFinite(Number(block.xMax)) && Number(block.xMax) > xMin ? Number(block.xMax) : 10
  const varName = 'x'

  const updateSeries = (index, patch) => {
    setSeries((previous) => previous.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  const addExpression = (raw) => {
    const expr = String(raw || '').trim()
    const issue = expressionIssue(expr, { varName, xMin, xMax, params: values })
    if (issue) { setAddError(issue); return }
    if (series.length >= MAX_SERIES) { setAddError(`最多同时显示 ${MAX_SERIES} 条曲线，请先删除一条`); return }
    counterRef.current += 1
    const id = `user_${counterRef.current}`
    setSeries((previous) => [...previous, {
      id,
      label: expr,
      expr,
      color: SERIES_COLORS[previous.length % SERIES_COLORS.length],
      visible: true,
      lift: 0,
      points: null,
    }])
    setSelected(series.length)
    setNewExpr('')
    setAddError('')
  }

  const removeSeries = (index) => {
    setSeries((previous) => previous.filter((_, i) => i !== index))
    setSelected((current) => (current === index ? Math.max(0, index - 1) : current > index ? current - 1 : current))
  }

  const surfaceIssue = (expr) => {
    if (!String(expr || '').trim()) return '请输入表达式'
    // 用真实采样判断，避免只检查语法而放过“整片无定义”。
    const probe = sampleProbe(expr, surface, values)
    return probe
  }

  const applySurfaceExpr = (expr) => {
    setPointCloudOn(false)
    setSurface((previous) => ({ ...previous, expr, label: '自定义曲面' }))
  }

  const chooseExample = (example) => {
    setPointCloudOn(false)
    setSurface({ ...example, mode: surface.mode, res: 26 })
    setSurfaceDraft(example.expr)
    setSurfaceError('')
    setSurfaceData(null)
    setView3dReset((value) => value + 1)
  }

  const targetElement = () => chartRef.current?.querySelector('canvas, svg') || null

  const handleCopyImage = async () => {
    setBusy('copy')
    try {
      await copyChartImage(targetElement())
      showNotice('图像已复制到剪贴板，可直接粘贴', 'success')
    } catch (error) {
      showNotice(error?.message || '复制失败，请改用导出 SVG', 'warn')
    } finally { setBusy('') }
  }

  const handleExportSvg = () => {
    try {
      const target = targetElement()
      downloadSvg(`${is3DBlock || tab === '3d' ? '三维图' : '函数图'}.svg`, target)
      showNotice('SVG 已开始下载', 'success')
    } catch (error) {
      showNotice(error?.message || '导出失败', 'warn')
    }
  }

  const savePromptBody = () => {
    if (tab === '3d') {
      const pointCount = pointCloudOn && Array.isArray(block.points) ? block.points.length : 0
      const lines = [
        surface.expr ? `z = ${surface.expr}` : `三维散点：${pointCount} 个点`,
        `定义域：x ∈ [${formatNumber(surface.xMin)}, ${formatNumber(surface.xMax)}]，y ∈ [${formatNumber(surface.yMin)}, ${formatNumber(surface.yMax)}]`,
        `显示方式：${surface.mode === 'scatter' ? '三维散点' : '曲面'}`,
      ]
      if (surfaceData && Number.isFinite(surfaceData.zMin)) lines.push(`高度范围：${formatNumber(surfaceData.zMin)} → ${formatNumber(surfaceData.zMax)}`)
      if (Object.keys(values).length) {
        lines.push(`参数：${Object.entries(values).map(([id, value]) => `${id}=${formatNumber(value)}`).join('，')}`)
      }
      lines.push('（由 COISLE 生成式图表保存）')
      return lines.join('\n')
    }
    const lines = [seriesSummary(series, values)]
    if (view) lines.push(`视窗：x ∈ [${formatNumber(view.xMin)}, ${formatNumber(view.xMax)}]，y ∈ [${formatNumber(view.yMin)}, ${formatNumber(view.yMax)}]`)
    if (series[selected]) lines.push(`选中：${series[selected].label}`)
    lines.push('（由 COISLE 生成式图表保存）')
    return lines.filter(Boolean).join('\n')
  }

  const handleSave = async (attachToMindmap) => {
    setBusy(attachToMindmap ? 'mindmap' : 'canvas')
    try {
      const title = block.title || (tab === '3d' ? surface.label : '生成式图表')
      const image = chartImageDataUrl(targetElement())
      const result = await saveChartToCanvas({ title, image, body: savePromptBody(), attachToMindmap })
      const where = attachToMindmap ? '思维导图' : '画布'
      showNotice(result?.node?.image ? `已保存到${where}（含图像）` : `已保存到${where}（图像过大，仅保留表达式）`, 'success')
    } catch (error) {
      showNotice(error?.message || '保存失败，请确认本地服务已启动', 'warn')
    } finally { setBusy('') }
  }

  const handleAsk = () => {
    const title = block.title || '生成式图表'
    const prompt = tab === '3d'
      ? buildChartPrompt({
        title,
        mode: '3d',
        surface: {
          ...surface,
          pointCount: pointCloudOn && Array.isArray(block.points) ? block.points.length : 0,
          zMin: surfaceData?.zMin,
          zMax: surfaceData?.zMax,
        },
      })
      : buildChartPrompt({
        title,
        series,
        params: values,
        selectedSeries: selected >= 0 ? series[selected] : null,
        view,
      })
    const result = sendPromptToComposer(prompt)
    if (result.ok) showNotice('已把这段图与表达式放进输入框，检查后发送', 'success')
    else if (result.copied) showNotice('没找到输入框，提示词已复制到剪贴板', 'info')
    else showNotice('无法写入输入框，请手动复制图表信息', 'warn')
  }

  const selectedSeries = series[selected] || null
  const showTabs = !is3DBlock

  return (
    <BlockFrame type="plot" title={block.title} caption={block.caption} evidence={block.evidence}>
      <div className="ui-plot-studio">
        <div className="ui-plot-topline">
          {showTabs ? (
            <div className="ui-plot-tabs" role="tablist" aria-label="图表维度">
              <button type="button" role="tab" aria-selected={tab === '2d'} className={tab === '2d' ? 'is-active' : ''} onClick={() => setTab('2d')}>函数图像</button>
              <button type="button" role="tab" aria-selected={tab === '3d'} className={tab === '3d' ? 'is-active' : ''} onClick={() => setTab('3d')}>三维曲面</button>
            </div>
          ) : <span className="ui-plot-mode-tag">三维</span>}
          <div className="ui-plot-toolbar">
            {tab === '2d' ? (
              <Btn size="sm" variant="ghost" icon={<Grid3x3 size={12} />} onClick={() => setGridOn((value) => !value)} aria-pressed={gridOn}>
                {gridOn ? '网格开' : '网格关'}
              </Btn>
            ) : null}
            <Btn size="sm" variant="ghost" icon={<RotateCcw size={12} />} onClick={() => (tab === '2d' ? setViewReset((value) => value + 1) : setView3dReset((value) => value + 1))}>
              复位
            </Btn>
          </div>
        </div>

        <div className="ui-plot-canvas-area" ref={chartRef}>
          {tab === '2d' ? (
            <PlotChart
              series={series}
              xMin={xMin}
              xMax={xMax}
              samples={block.samples || 240}
              params={values}
              varName={varName}
              yMin={block.yMin}
              yMax={block.yMax}
              xLabel={block.xLabel || varName}
              yLabel={block.yLabel}
              grid={gridOn}
              selectedIndex={selected}
              onSelect={setSelected}
              onPointMove={(index, pointIndex, point) => {
                setSeries((previous) => previous.map((item, i) => {
                  if (i !== index || !item.points) return item
                  return { ...item, points: item.points.map((p, j) => (j === pointIndex ? { ...p, x: point.x, y: point.y } : p)) }
                }))
              }}
              onLift={(index, lift) => updateSeries(index, { lift })}
              onViewChange={setView}
              resetSignal={viewReset}
            />
          ) : (
            <SurfacePlot3D
              expr={surface.expr}
              mode={surface.mode}
              xMin={surface.xMin}
              xMax={surface.xMax}
              yMin={surface.yMin}
              yMax={surface.yMax}
              res={surface.res}
              params={values}
              points={pointCloudOn && Array.isArray(block.points) ? block.points : []}
              resetSignal={view3dReset}
              onData={setSurfaceData}
            />
          )}
        </div>

        <div className="ui-plot-selection" aria-live="polite">
          {tab === '2d' && selectedSeries ? (
            <>
              <span className="ui-plot-dot" style={{ background: selectedSeries.color }} />
              <span>
                已选中 <strong>{selectedSeries.label}</strong>
                {selectedSeries.points?.length ? `（拖动圆点可改曲线）` : '（拖动圆点可上下平移）'}
              </span>
              <button type="button" className="ui-plot-inline-btn" onClick={handleAsk}><MessageSquare size={12} /> 带这段图去问 AI</button>
            </>
          ) : tab === '3d' ? (
            <>
              <span>
                {pointCloudOn && !surface.expr
                  ? `三维散点：${Array.isArray(block.points) ? block.points.length : 0} 个点`
                  : <>z = <code>{surface.expr}</code></>}
              </span>
              <button type="button" className="ui-plot-inline-btn" onClick={handleAsk}><MessageSquare size={12} /> 带这段图去问 AI</button>
            </>
          ) : (
            <span className="ui-muted">点击曲线或控制点即可选中；滚轮缩放、拖动空白处平移。</span>
          )}
        </div>

        <div className="ui-plot-actions">
          <Btn size="sm" variant="ghost" icon={<Copy size={12} />} onClick={handleCopyImage} disabled={busy === 'copy'}>复制图像</Btn>
          <Btn size="sm" variant="ghost" icon={<Download size={12} />} onClick={handleExportSvg}>导出 SVG</Btn>
          <Btn size="sm" variant="ghost" icon={<Save size={12} />} onClick={() => handleSave(false)} disabled={busy === 'canvas'}>保存到画布</Btn>
          <Btn size="sm" variant="ghost" icon={<Brain size={12} />} onClick={() => handleSave(true)} disabled={busy === 'mindmap'}>保存到思维导图</Btn>
          <Btn size="sm" variant="primary" icon={<MessageSquare size={12} />} onClick={handleAsk}>问 AI</Btn>
        </div>

        {tab === '2d' ? (
          <div className="ui-plot-editor">
            <div className="ui-plot-editor-title">曲线</div>
            <div className="ui-plot-series-list">
              {series.map((item, index) => (
                <SeriesRow
                  key={`${epoch}-${item.id}`}
                  item={item}
                  index={index}
                  epoch={epoch}
                  selected={index === selected}
                  params={values}
                  varName={varName}
                  xMin={xMin}
                  xMax={xMax}
                  canRemove={series.length > 1}
                  onSelect={setSelected}
                  onCommit={(targetIndex, expr) => updateSeries(targetIndex, { expr, label: expr })}
                  onToggle={(targetIndex) => updateSeries(targetIndex, { visible: !series[targetIndex].visible })}
                  onRemove={removeSeries}
                />
              ))}
            </div>
            <div className="ui-plot-add">
              <div className="ui-plot-presets">
                {PLOT_FUNCTION_PRESETS.map((preset) => (
                  <button type="button" key={preset.expr} onClick={() => addExpression(preset.expr)}>{preset.label}</button>
                ))}
              </div>
              <div className="ui-plot-add-row">
                <input
                  value={newExpr}
                  spellCheck={false}
                  placeholder="自定义表达式，如 sin(x)*exp(-x/5)"
                  aria-label="添加函数表达式"
                  onChange={(event) => {
                    setNewExpr(event.target.value)
                    if (addError) setAddError('')
                  }}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addExpression(newExpr) } }}
                />
                <Btn size="sm" variant="ghost" icon={<Plus size={12} />} onClick={() => addExpression(newExpr)} disabled={series.length >= MAX_SERIES}>添加函数</Btn>
              </div>
              {addError ? <div className="ui-plot-error" role="status">{addError}</div> : null}
            </div>
            <ParamSliders
              params={params}
              values={values}
              onChange={(id, value) => setValues((previous) => ({ ...previous, [id]: value }))}
              onReset={params.length ? () => setValues(initial.values) : null}
            />
          </div>
        ) : (
          <div className="ui-plot-editor">
            <div className="ui-plot-editor-title">z = f(x, y)</div>
            <div className="ui-plot-add-row">
              <input
                value={surfaceDraft}
                spellCheck={false}
                placeholder="例如 sin(x)*cos(y)"
                aria-label="三维曲面表达式"
                onChange={(event) => {
                  const next = event.target.value
                  setSurfaceDraft(next)
                  const issue = surfaceIssue(next)
                  setSurfaceError(issue)
                  if (!issue) applySurfaceExpr(next)
                }}
              />
            </div>
            {surfaceError ? <div className="ui-plot-error" role="status">{surfaceError}</div> : null}
            <div className="ui-plot-presets">
              {SURFACE_EXAMPLES.map((example) => (
                <button type="button" key={example.id} onClick={() => chooseExample(example)}>{example.label}</button>
              ))}
            </div>
            <div className="ui-plot-mode-row">
              {SURFACE_MODES.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={surface.mode === item.id ? 'is-active' : ''}
                  aria-pressed={surface.mode === item.id}
                  onClick={() => setSurface((previous) => ({ ...previous, mode: item.id }))}
                >
                  {item.label}
                </button>
              ))}
              <span className="ui-muted">定义域：x、y ∈ [{formatNumber(surface.xMin)}, {formatNumber(surface.xMax)}]</span>
            </div>
            <ParamSliders
              params={params}
              values={values}
              onChange={(id, value) => setValues((previous) => ({ ...previous, [id]: value }))}
              onReset={params.length ? () => setValues(initial.values) : null}
            />
          </div>
        )}

        {notice ? <div className={`ui-plot-notice is-${notice.tone}`} role="status">{notice.text}</div> : null}
      </div>
    </BlockFrame>
  )
}

/** 3D 表达式探针：先查语法，再小网格采样，避免整片无定义也放行。 */
function sampleProbe(expr, surface, params) {
  const source = String(expr || '').trim()
  if (!source) return '请输入表达式'
  if (!validateExpression(source)) return '表达式无法解析：只支持 x、y 与常见数学函数'
  let finite = 0
  for (let i = 0; i < 5; i += 1) {
    for (let j = 0; j < 5; j += 1) {
      const x = surface.xMin + ((surface.xMax - surface.xMin) * i) / 4
      const y = surface.yMin + ((surface.yMax - surface.yMin) * j) / 4
      const value = evaluateExpression(source, { ...params, x, y })
      if (Number.isFinite(value)) finite += 1
    }
  }
  if (!finite) return '在这个定义域内没有有限值，换一个表达式或区间试试'
  return ''
}