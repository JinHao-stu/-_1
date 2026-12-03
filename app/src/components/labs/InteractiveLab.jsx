import React, {
  useCallback, useEffect, useId, useMemo, useRef, useState,
} from 'react'
import './labs.css'
import { MathText } from '../../lib/math.jsx'
import {
  LAB_PROTOCOL,
  LAB_KIND_LABELS,
  LAB_DERIVE_LABELS,
  DERIVE_ALIASES,
  LAB_KINDS,
  defaultQuestionsFor,
} from './registry.js'
import { normalizeModelSpec } from '../../lib/ui-protocol.js'
import SimModelBlock from '../ui/blocks/SimModelBlock.jsx'

// ============================================================
// COISLE Labs · 交互实验渲染器
// 协议：coisle.lab/v1
//
// 对外导出：
//   LabRenderer (default)  渲染一个 lab spec
//   parseLabSpec(text)     从模型输出中提取 ```coisle-lab 代码块 → { text, labs }
//   normalizeLab(raw)      校验 / 夹取 / 清洗单个 spec
//   hasLabSpec(text)       快速判断是否含实验块
//
// 安全边界：模型提供的 HTML 只在 sandbox="allow-scripts" 的 iframe 中运行，
// 绝不进入父页面 DOM；iframe 与外界的消息使用 coisle.lab/v1 白名单协议。
// ============================================================

const KIND_SET = new Set(LAB_KINDS)
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

// ------------------------------------------------------------
// 基础工具
// ------------------------------------------------------------
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function finite(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function clean(value, max = 400) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function blockText(value, max = 4000) {
  return String(value == null ? '' : value).trim().slice(0, max)
}

function fmtNum(value, digits = 3) {
  const v = Number(value)
  if (!Number.isFinite(v)) return '—'
  const abs = Math.abs(v)
  if (abs === 0) return '0'
  if (abs >= 1000) return v.toFixed(0)
  if (abs >= 100) return v.toFixed(1).replace(/\.0$/, '')
  if (abs >= 10) return v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
  if (abs >= 1) return v.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '')
  return v.toFixed(Math.max(digits, 4)).replace(/0+$/, '').replace(/\.$/, '')
}

function fmtPct(probability, digits = 1) {
  const p = clamp(finite(probability), 0, 1)
  return `${(p * 100).toFixed(digits)}%`
}

function hashString(str) {
  let h = 2166136261
  const s = String(str || '')
  for (let i = 0; i < s.length; i += 1) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  }
  return (h >>> 0).toString(36)
}

function mulberry32(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gaussian(rng) {
  let u = 0
  let v = 0
  while (u === 0) u = rng()
  while (v === 0) v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function describe(values) {
  const n = values.length
  if (!n) return { mean: 0, sd: 0, skew: 0 }
  let mean = 0
  for (const v of values) mean += v
  mean /= n
  let m2 = 0
  let m3 = 0
  for (const v of values) {
    const d = v - mean
    m2 += d * d
    m3 += d * d * d
  }
  m2 /= n
  m3 /= n
  const sd = Math.sqrt(Math.max(0, m2))
  return { mean, sd, skew: sd > 0 ? m3 / (sd * sd * sd) : 0 }
}

function pathFrom(points) {
  return points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')
}

function niceStep(max, count = 5) {
  if (!(max > 0)) return 1
  const raw = max / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  const norm = raw / pow
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10
  return step * pow
}

function ticksFor(max, count = 5) {
  const step = niceStep(max, count)
  const out = []
  for (let v = 0; v <= max + step * 0.5; v += step) out.push(Number(v.toFixed(6)))
  return out
}

// ------------------------------------------------------------
// Spec 规范化（所有外部输入都经过这里）
// ------------------------------------------------------------
function normalizeDerive(value) {
  const key = String(value || '').trim().toLowerCase()
  return DERIVE_ALIASES[key] || 'custom'
}

function normalizeControls(list) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const raw of list.slice(0, 10)) {
    if (!raw || typeof raw !== 'object') continue
    const id = clean(raw.id, 48).replace(/[^A-Za-z0-9_-]/g, '')
    if (!id || seen.has(id)) continue
    const min = finite(raw.min, 0)
    let max = finite(raw.max, 100)
    if (!(max > min)) max = min + 1
    const step = Math.abs(finite(raw.step, 1)) || (max - min) / 100
    const value = clamp(finite(raw.value, (min + max) / 2), min, max)
    out.push({
      id,
      label: clean(raw.label, 60) || id,
      min,
      max,
      step,
      value,
      unit: clean(raw.unit, 12),
      scale: raw.scale === 'log' && min > 0 ? 'log' : 'linear',
    })
    seen.add(id)
  }
  return out
}

function normalizeQuestions(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const raw of list.slice(0, 6)) {
    const obj = typeof raw === 'string' ? { prompt: raw } : raw
    if (!obj || typeof obj !== 'object') continue
    const prompt = clean(obj.prompt ?? obj.question, 500)
    if (!prompt) continue
    let options = []
    if (Array.isArray(obj.options)) {
      for (const optRaw of obj.options.slice(0, 6)) {
        const opt = typeof optRaw === 'string' ? { text: optRaw } : optRaw
        if (!opt || typeof opt !== 'object') continue
        const label = clean(opt.text ?? opt.label, 240)
        if (!label) continue
        options.push({
          text: label,
          correct: opt.correct === true || opt.correct === 1 || String(opt.correct).toLowerCase() === 'true',
          feedback: clean(opt.feedback, 400),
        })
      }
    }
    if (Number.isInteger(obj.answer) && obj.answer >= 0 && obj.answer < options.length) {
      options = options.map((opt, i) => ({ ...opt, correct: i === obj.answer }))
    }
    let found = false
    options = options.map((opt) => {
      if (!opt.correct) return opt
      if (found) return { ...opt, correct: false }
      found = true
      return opt
    })
    const correctIndex = options.findIndex((opt) => opt.correct)
    out.push({
      id: clean(obj.id, 60) || `q-${out.length + 1}`,
      prompt,
      hint: clean(obj.hint, 240),
      options: options.length >= 2 ? options : [],
      correctIndex: options.length >= 2 ? correctIndex : -1,
      reveal: blockText(obj.reveal ?? obj.explain ?? obj.explanation, 1600),
    })
  }
  return out
}

/**
 * 校验、夹取并清洗一个 lab spec。
 * 接受对象或 JSON 字符串；无效时返回 null。
 */
export function normalizeLab(raw) {
  let source = raw
  if (typeof source === 'string') {
    const s = source.trim()
    if (!s) return null
    try {
      source = JSON.parse(s)
    } catch {
      return null
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null

  const protocolRaw = source.protocol == null ? LAB_PROTOCOL : String(source.protocol)
  if (protocolRaw !== LAB_PROTOCOL && !protocolRaw.startsWith('coisle.lab/')) return null

  const deriveRaw = source.derive == null ? '' : String(source.derive).slice(0, 40)
  const derive = normalizeDerive(deriveRaw)
  const html = typeof source.html === 'string' ? source.html.slice(0, 160000) : ''
  let kind = KIND_SET.has(source.kind) ? source.kind : (html ? 'html' : 'simulation')
  if (kind === 'html' && !html) kind = derive === 'custom' ? 'html' : 'simulation'

  const title = clean(source.title, 120)
  const controls = normalizeControls(source.controls)
  const questions = normalizeQuestions(source.questions)
  const explanation = blockText(source.explanation, 4000)

  if (!title && !deriveRaw && !html && !explanation && !questions.length) return null

  const fallbackTitle = LAB_DERIVE_LABELS[derive] || '交互实验'
  const resolvedTitle = title || fallbackTitle
  const idBase = clean(source.id, 64).replace(/[^A-Za-z0-9_-]/g, '')
  const id = idBase || `lab-${hashString(`${resolvedTitle}|${derive}|${JSON.stringify(controls)}`).slice(0, 8)}`

  // 声明式模型（参数 → 表达式 → 曲线）：与 sim 块共用同一份规格校验与表达式白名单，
  // 不在这里另写一套求值规则，否则两条渲染路径会对同一个 spec 给出不同结论。
  const model = normalizeModelSpec(source.model || source) || null

  return {
    protocol: LAB_PROTOCOL,
    protocolRaw,
    id,
    title: resolvedTitle,
    subtitle: clean(source.subtitle, 240),
    kind,
    kindLabel: LAB_KIND_LABELS[kind] || LAB_KIND_LABELS.simulation,
    derive,
    deriveRaw,
    deriveLabel: LAB_DERIVE_LABELS[derive] || LAB_DERIVE_LABELS.custom,
    controls,
    model,
    html,
    mode: clean(source.mode, 20),
    questions,
    explanation,
    predict: clean(source.predict && typeof source.predict === 'object' ? source.predict.prompt : source.predict, 300),
    task: clean(source.task, 400),
    observe: clean(source.observe, 300),
    challenge: clean(source.challenge, 300),
  }
}

const LAB_FENCE_SOURCE = '```(?:coisle-lab|coisle-labs|coisle\\.lab)\\s*([\\s\\S]*?)```'

/**
 * 从模型输出中提取实验块。与 parseCardsBlock 用法一致：
 *   const { text, labs } = parseLabSpec(acc)
 * - 无论解析是否成功，协议代码块都会从正文中移除，避免把原始 JSON 展示给用户。
 * - 一次最多保留 3 个实验。
 * - 传入对象时直接规范化并返回单个实验。
 */
export function parseLabSpec(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const lab = normalizeLab(input)
    return { text: '', labs: lab ? [lab] : [] }
  }
  const raw = String(input == null ? '' : input)
  const labs = []
  const execRe = new RegExp(LAB_FENCE_SOURCE, 'gi')
  let match
  let attempts = 0
  while ((match = execRe.exec(raw)) && attempts < 8) {
    attempts += 1
    try {
      const lab = normalizeLab(JSON.parse(match[1].trim()))
      if (lab) labs.push(lab)
    } catch {
      // 解析失败的协议块同样移除，只保留可读正文。
    }
  }
  const cleanRe = new RegExp(LAB_FENCE_SOURCE, 'gi')
  const text = raw.replace(cleanRe, '').replace(/\n{3,}/g, '\n\n').trim()
  return { text, labs: labs.slice(0, 3) }
}

export function hasLabSpec(text) {
  return /```(?:coisle-lab|coisle-labs|coisle\.lab)\b/i.test(String(text || ''))
}

// ------------------------------------------------------------
// 通用控件
// ------------------------------------------------------------
function formatControlValue(control, value) {
  if (control.scale === 'log' && control.unit === '%') return fmtNum(value, 2)
  return fmtNum(value, 2)
}

function logToPosition(control, value) {
  const v = clamp(value, control.min, control.max)
  return Math.round((Math.log(v / control.min) / Math.log(control.max / control.min)) * 1000)
}

function positionToLog(control, position) {
  const t = clamp(position, 0, 1000) / 1000
  const raw = control.min * ((control.max / control.min) ** t)
  const step = control.step || 0.1
  return clamp(Math.round(raw / step) * step, control.min, control.max)
}

function SliderControl({ control, value, onChange }) {
  const isLog = control.scale === 'log' && control.min > 0
  const rawValue = isLog ? logToPosition(control, value) : value
  const inputProps = isLog
    ? { min: 0, max: 1000, step: 1 }
    : { min: control.min, max: control.max, step: control.step || 0.01 }

  const onInput = (event) => {
    const raw = Number(event.target.value)
    onChange(isLog ? positionToLog(control, raw) : clamp(raw, control.min, control.max))
  }

  return (
    <label className="lab-control">
      <span className="lab-control-head">
        <span className="lab-control-label">{control.label}</span>
        <span className="lab-control-value">
          {formatControlValue(control, value)}
          {control.unit ? <span className="lab-control-unit">{control.unit}</span> : null}
        </span>
      </span>
      <input
        className="lab-range"
        type="range"
        value={rawValue}
        onChange={onInput}
        {...inputProps}
        aria-label={control.label}
      />
      <span className="lab-control-range" aria-hidden="true">
        <span>{fmtNum(control.min, 2)}{control.unit === '%' ? '%' : ''}</span>
        <span>{fmtNum(control.max, 2)}{control.unit === '%' ? '%' : ''}</span>
      </span>
    </label>
  )
}

function useLabControls(lab, defaults, onEvent) {
  const controls = useMemo(() => {
    const overrides = new Map((lab.controls || []).map((c) => [c.id, c]))
    return defaults.map((def) => {
      const override = overrides.get(def.id)
      if (!override) return def
      return {
        ...def,
        label: override.label || def.label,
        unit: override.unit || def.unit,
        value: clamp(finite(override.value, def.value), def.min, def.max),
      }
    })
  }, [lab, defaults])

  const [values, setValues] = useState(() => Object.fromEntries(
    controls.map((control) => [control.id, control.value]),
  ))
  const setValue = useCallback((id, value) => {
    setValues((prev) => ({ ...prev, [id]: value }))
    onEvent?.('control', { id, value })
  }, [onEvent])

  return { controls, values, setValue }
}

function Controls({ controls, values, setValue }) {
  return (
    <div className="lab-controls">
      {controls.map((control) => (
        <SliderControl
          key={control.id}
          control={control}
          value={values[control.id]}
          onChange={(next) => setValue(control.id, next)}
        />
      ))}
    </div>
  )
}

function Stats({ items }) {
  return (
    <div className="lab-stats">
      {items.map((item) => (
        <div key={item.label} className={`lab-stat${item.tone ? ` is-${item.tone}` : ''}`}>
          <span className="lab-stat-label">{item.label}</span>
          <span className="lab-stat-value">
            {item.value}
            {item.unit ? <span className="lab-stat-unit">{item.unit}</span> : null}
          </span>
          {item.hint ? <span className="lab-stat-hint">{item.hint}</span> : null}
        </div>
      ))}
    </div>
  )
}

function StageBar({ children, actions }) {
  return (
    <div className="lab-stage-bar">
      <div className="lab-stage-legend">{children}</div>
      {actions ? <div className="lab-stage-actions">{actions}</div> : null}
    </div>
  )
}

function LegendDot({ kind = 'accent', children }) {
  return (
    <span className="lab-legend">
      <span className={`lab-legend-swatch is-${kind}`} />
      {children}
    </span>
  )
}

// ------------------------------------------------------------
// 实验 1 · 中心极限定理
// ------------------------------------------------------------
const CLT_DEFAULTS = [
  { id: 'n', label: '样本量 n', min: 1, max: 200, step: 1, value: 5, unit: '' },
  { id: 'batch', label: '每轮抽样组数', min: 100, max: 1200, step: 100, value: 800, unit: '组' },
]
const CLT_XMAX = 4
const CLT_BINS = 44
const CLT_W = 560
const CLT_H = 258
const CLT_PAD = { l: 34, r: 14, t: 16, b: 30 }

function normalPdf(x, mu, sigma) {
  if (!(sigma > 0)) return 0
  const z = (x - mu) / sigma
  return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI))
}

export function CltLab({ lab, onEvent }) {
  const { controls, values, setValue } = useLabControls(lab, CLT_DEFAULTS, onEvent)
  const [seed, setSeed] = useState(11)
  const n = clamp(Math.round(values.n), 1, 200)
  const batch = clamp(Math.round(values.batch), 100, 1200)

  const sampleMeans = useMemo(() => {
    const rng = mulberry32((0xc0151e ^ Math.imul(seed, 2654435761) ^ Math.imul(n, 97)) >>> 0)
    const out = new Array(batch)
    for (let i = 0; i < batch; i += 1) {
      let sum = 0
      for (let j = 0; j < n; j += 1) sum += -Math.log(1 - rng())
      out[i] = sum / n
    }
    return out
  }, [n, batch, seed])

  const hist = useMemo(() => {
    const counts = new Array(CLT_BINS).fill(0)
    for (const value of sampleMeans) {
      const idx = value >= CLT_XMAX ? CLT_BINS - 1 : Math.floor((value / CLT_XMAX) * CLT_BINS)
      counts[clamp(idx, 0, CLT_BINS - 1)] += 1
    }
    return counts
  }, [sampleMeans])

  const stats = useMemo(() => describe(sampleMeans), [sampleMeans])
  const se = 1 / Math.sqrt(n)
  const binWidth = CLT_XMAX / CLT_BINS
  const normalScale = batch * binWidth

  const plotW = CLT_W - CLT_PAD.l - CLT_PAD.r
  const plotH = CLT_H - CLT_PAD.t - CLT_PAD.b
  const normalPeak = normalScale * normalPdf(1, 1, se)
  const yMax = Math.max(1, ...hist, normalPeak) * 1.12
  const xPx = (x) => CLT_PAD.l + (x / CLT_XMAX) * plotW
  const yPx = (count) => CLT_PAD.t + plotH - (count / yMax) * plotH

  const bellPoints = useMemo(() => {
    const pts = []
    for (let i = 0; i <= 180; i += 1) {
      const x = (i / 180) * CLT_XMAX
      pts.push([xPx(x), yPx(normalScale * normalPdf(x, 1, se))])
    }
    return pts
  }, [n, batch, yMax]) // eslint-disable-line react-hooks/exhaustive-deps

  const expPoints = useMemo(() => {
    const pts = []
    for (let i = 0; i <= 120; i += 1) {
      const x = (i / 120) * CLT_XMAX
      pts.push([x, Math.exp(-x)])
    }
    return pts
  }, [])

  const SW = 292
  const SH = CLT_H
  const sPad = { l: 28, r: 12, t: 16, b: 30 }
  const sPlotW = SW - sPad.l - sPad.r
  const sPlotH = SH - sPad.t - sPad.b
  const sx = (x) => sPad.l + (x / CLT_XMAX) * sPlotW
  const sy = (density) => sPad.t + sPlotH - (density / 1.06) * sPlotH
  const expPath = pathFrom(expPoints.map(([x, y]) => [sx(x), sy(y)]))
  const expArea = `${expPath} L${sx(CLT_XMAX)},${sy(0)} L${sx(0)},${sy(0)} Z`

  const verdict = n <= 2
    ? 'n 很小时，样本均值几乎继承了原始分布的右偏。'
    : n < 10
      ? '开始收窄，但偏斜仍清晰可见。'
      : n < 30
        ? '正快速接近钟形——这就是常说的“n ≈ 30”经验区间。'
        : '已经很接近正态；标准误继续按 √n 缩小。'

  return (
    <>
      <Controls controls={controls} values={values} setValue={setValue} />

      <StageBar
        actions={(
          <button
            type="button"
            className="lab-chip"
            onClick={() => {
              setSeed((s) => s + 1)
              onEvent?.('sample', { n, batch })
            }}
          >
            重新抽样
          </button>
        )}
      >
        <LegendDot kind="accent">样本均值直方图</LegendDot>
        <LegendDot kind="accent2">正态近似 N(1, 1/√n)</LegendDot>
      </StageBar>

      <div className="lab-stage lab-split">
        <div className="lab-chart-block">
          <div className="lab-chart-title">原始分布 · Exp(1)</div>
          <svg className="lab-svg" viewBox={`0 0 ${SW} ${SH}`} role="img" aria-label="指数分布的概率密度曲线，向右偏">
            <defs>
              <linearGradient id="lab-clt-src" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.30" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <line key={t} x1={sPad.l} x2={SW - sPad.r} y1={sPad.t + sPlotH * t} y2={sPad.t + sPlotH * t} stroke="var(--line)" strokeWidth="1" />
            ))}
            <path d={expArea} fill="url(#lab-clt-src)" />
            <path d={expPath} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
            {[0, 1, 2, 3, 4].map((tick) => (
              <g key={tick}>
                <line x1={sx(tick)} x2={sx(tick)} y1={sPad.t + sPlotH} y2={sPad.t + sPlotH + 4} stroke="var(--ink-3)" strokeWidth="1" />
                <text x={sx(tick)} y={SH - 10} textAnchor="middle">{tick}</text>
              </g>
            ))}
            <text x={sPad.l} y={SH - 10} textAnchor="start" className="lab-axis-caption">x</text>
            <text x={SW - sPad.r} y={sPad.t + 12} textAnchor="end" className="lab-axis-caption">μ = 1 · σ = 1 · 偏度 2</text>
          </svg>
        </div>

        <div className="lab-chart-block">
          <div className="lab-chart-title">样本均值的抽样分布 · n = {n}</div>
          <svg className="lab-svg" viewBox={`0 0 ${CLT_W} ${CLT_H}`} role="img" aria-label={`样本量 ${n} 时 ${batch} 个样本均值的直方图与正态近似`}>
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <line key={t} x1={CLT_PAD.l} x2={CLT_W - CLT_PAD.r} y1={CLT_PAD.t + plotH * t} y2={CLT_PAD.t + plotH * t} stroke="var(--line)" strokeWidth="1" />
            ))}
            {hist.map((count, i) => {
              const x = xPx((i / CLT_BINS) * CLT_XMAX)
              const w = Math.max(0.8, plotW / CLT_BINS - 1.4)
              const h = Math.max(0, (count / yMax) * plotH)
              return (
                <rect
                  key={i}
                  x={x + 0.7}
                  y={CLT_PAD.t + plotH - h}
                  width={w}
                  height={h}
                  rx="1.4"
                  fill="var(--accent)"
                  fillOpacity="0.34"
                  stroke="var(--accent)"
                  strokeOpacity="0.55"
                  strokeWidth="0.7"
                />
              )
            })}
            <path d={pathFrom(bellPoints)} fill="none" stroke="var(--accent-2)" strokeWidth="2.4" strokeLinecap="round" />
            <line
              x1={xPx(1)}
              x2={xPx(1)}
              y1={CLT_PAD.t}
              y2={CLT_PAD.t + plotH}
              stroke="var(--ink-3)"
              strokeWidth="1"
              strokeDasharray="3 4"
            />
            {[0, 1, 2, 3, 4].map((tick) => (
              <g key={tick}>
                <line x1={xPx(tick)} x2={xPx(tick)} y1={CLT_PAD.t + plotH} y2={CLT_PAD.t + plotH + 4} stroke="var(--ink-3)" strokeWidth="1" />
                <text x={xPx(tick)} y={CLT_H - 10} textAnchor="middle">{tick}</text>
              </g>
            ))}
            <text x={CLT_PAD.l - 6} y={CLT_PAD.t + 8} textAnchor="end" className="lab-axis-caption">频数</text>
            <text x={CLT_PAD.l} y={CLT_H - 10} textAnchor="start" className="lab-axis-caption">均值</text>
          </svg>
        </div>
      </div>

      <Stats
        items={[
          { label: '均值的位置', value: fmtNum(stats.mean, 3), hint: '总体 μ = 1' },
          { label: '观测标准差', value: fmtNum(stats.sd, 3), hint: `理论 σ/√n = ${fmtNum(se, 3)}` },
          { label: '均值分布的偏度', value: fmtNum(stats.skew, 2), hint: 'n 越大越接近 0' },
          { label: '每轮样本', value: batch, unit: '组', hint: `每组 n = ${n}` },
        ]}
      />

      <div className="lab-note">
        <span className="lab-note-kicker">LIVE</span>
        <span>标准误 = σ/√n = 1/√{n} ≈ {fmtNum(se, 3)}。{verdict}</span>
      </div>
    </>
  )
}

// ------------------------------------------------------------
// 实验 2 · 线性回归
// ------------------------------------------------------------
const REG_DEFAULTS = [
  { id: 'slope', label: '真实斜率', min: -2, max: 2, step: 0.1, value: 0.8 },
  { id: 'intercept', label: '真实截距', min: -2, max: 4, step: 0.1, value: 1 },
  { id: 'noise', label: '噪声 σ', min: 0, max: 2, step: 0.05, value: 0.6 },
  { id: 'curve', label: '曲率（制造非线性）', min: 0, max: 1, step: 0.05, value: 0 },
]
const REG_W = 680
const REG_H = 372
const REG_PAD = { l: 42, r: 16, t: 16, b: 34 }
const REG_X_MIN = 0
const REG_X_MAX = 10
const REG_Y_MIN = -2
const REG_Y_MAX = 11

function trueRegressionY(x, slope, intercept, curve) {
  return intercept + slope * x + curve * 0.14 * (x - 5) * (x - 5)
}

function generateRegressionPoints(slope, intercept, noise, curve, seed) {
  const rng = mulberry32((0x5eed ^ Math.imul(seed + 1, 2654435761)) >>> 0)
  const count = 9
  const points = []
  for (let i = 0; i < count; i += 1) {
    const base = 0.55 + (i / (count - 1)) * 8.9
    const x = clamp(base + (rng() - 0.5) * 0.26, REG_X_MIN + 0.1, REG_X_MAX - 0.1)
    const y = trueRegressionY(x, slope, intercept, curve) + noise * gaussian(rng) * 1.05
    points.push({ x, y: clamp(y, REG_Y_MIN + 0.2, REG_Y_MAX - 0.2) })
  }
  return points
}

function linearFit(points) {
  const n = points.length
  if (n < 2) return { a: 0, b: 0, r2: 0, sse: 0, rsd: 0, seB: 0, xbar: 0 }
  let xbar = 0
  let ybar = 0
  for (const p of points) {
    xbar += p.x
    ybar += p.y
  }
  xbar /= n
  ybar /= n
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (const p of points) {
    const dx = p.x - xbar
    const dy = p.y - ybar
    sxx += dx * dx
    sxy += dx * dy
    syy += dy * dy
  }
  const b = sxx > 1e-12 ? sxy / sxx : 0
  const a = ybar - b * xbar
  let sse = 0
  for (const p of points) {
    const pred = a + b * p.x
    sse += (p.y - pred) ** 2
  }
  const r2 = syy > 1e-12 ? clamp(1 - sse / syy, 0, 1) : 0
  const dof = Math.max(1, n - 2)
  const rsd = Math.sqrt(sse / dof)
  const seB = sxx > 1e-12 ? rsd / Math.sqrt(sxx) : 0
  return { a, b, r2, sse, rsd, seB, xbar }
}

function solve3(matrix, vector) {
  const m = matrix.map((row, i) => [...row, vector[i]])
  for (let col = 0; col < 3; col += 1) {
    let pivot = col
    for (let row = col + 1; row < 3; row += 1) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row
    }
    if (Math.abs(m[pivot][col]) < 1e-12) return null
    if (pivot !== col) {
      const tmp = m[pivot]
      m[pivot] = m[col]
      m[col] = tmp
    }
    const div = m[col][col]
    for (let j = col; j < 4; j += 1) m[col][j] /= div
    for (let row = 0; row < 3; row += 1) {
      if (row === col) continue
      const factor = m[row][col]
      if (!factor) continue
      for (let j = col; j < 4; j += 1) m[row][j] -= factor * m[col][j]
    }
  }
  return [m[0][3], m[1][3], m[2][3]]
}

function quadraticFit(points) {
  if (points.length < 6) return null
  const s = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  const t = [0, 0, 0]
  for (const p of points) {
    const basis = [1, p.x, p.x * p.x]
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) s[i][j] += basis[i] * basis[j]
      t[i] += basis[i] * p.y
    }
  }
  const coef = solve3(s, t)
  if (!coef) return null
  let sse = 0
  let mean = 0
  for (const p of points) mean += p.y
  mean /= points.length
  let sst = 0
  for (const p of points) {
    const pred = coef[0] + coef[1] * p.x + coef[2] * p.x * p.x
    sse += (p.y - pred) ** 2
    sst += (p.y - mean) ** 2
  }
  return { coef, r2: sst > 1e-12 ? clamp(1 - sse / sst, 0, 1) : 0 }
}

function regressionWarnings(points, fit) {
  const warnings = []
  const n = points.length
  if (n < 3) {
    warnings.push({ key: 'small', title: '样本过少', detail: '少于 3 个点时，拟合和 R² 几乎没有信息量。' })
    return warnings
  }

  const quad = quadraticFit(points)
  if (quad && quad.r2 - fit.r2 > 0.08) {
    warnings.push({
      key: 'curvature',
      title: '线性假设可能不成立',
      detail: `二次项把 R² 从 ${fmtNum(fit.r2, 3)} 提到 ${fmtNum(quad.r2, 3)}，残差可能呈系统弯曲。`,
    })
  }

  if (fit.rsd > 1e-9) {
    let worst = 0
    for (const p of points) {
      const z = Math.abs(p.y - (fit.a + fit.b * p.x)) / fit.rsd
      if (z > worst) worst = z
    }
    if (worst > 2.2) {
      warnings.push({
        key: 'outlier',
        title: '存在离群 / 强影响点',
        detail: `最大标准化残差约 ${fmtNum(worst, 1)}σ，最小二乘的系数可能被个别点拉偏。`,
      })
    }
  }

  if (n >= 6) {
    const left = []
    const right = []
    for (const p of points) {
      const res = p.y - (fit.a + fit.b * p.x)
      if (p.x < fit.xbar) left.push(res)
      else right.push(res)
    }
    if (left.length >= 3 && right.length >= 3) {
      const variance = (arr) => {
        const mean = arr.reduce((sum, v) => sum + v, 0) / arr.length
        return arr.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, arr.length - 1)
      }
      const v1 = variance(left)
      const v2 = variance(right)
      const ratio = v1 > 1e-12 && v2 > 1e-12 ? Math.max(v1, v2) / Math.min(v1, v2) : 1
      if (ratio > 4.2) {
        warnings.push({
          key: 'hetero',
          title: '残差方差可能不齐（异方差）',
          detail: `左右两侧残差方差相差约 ${fmtNum(ratio, 1)} 倍；普通最小二乘的区间估计会受影响。`,
        })
      }
    }
  }

  return warnings
}

export function RegressionLab({ lab, onEvent }) {
  const { controls, values, setValue } = useLabControls(lab, REG_DEFAULTS, onEvent)
  const [seed, setSeed] = useState(7)
  const [points, setPoints] = useState(() => generateRegressionPoints(
    values.slope, values.intercept, values.noise, values.curve, 7,
  ))
  const [showResiduals, setShowResiduals] = useState(true)
  const dragRef = useRef(null)
  const svgRef = useRef(null)
  const clipId = `lab-reg-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  useEffect(() => {
    setPoints(generateRegressionPoints(
      values.slope, values.intercept, values.noise, values.curve, seed,
    ))
  }, [values.slope, values.intercept, values.noise, values.curve, seed])

  const fit = useMemo(() => linearFit(points), [points])
  const warnings = useMemo(() => regressionWarnings(points, fit), [points, fit])

  const plotW = REG_W - REG_PAD.l - REG_PAD.r
  const plotH = REG_H - REG_PAD.t - REG_PAD.b
  const xPx = (x) => REG_PAD.l + ((x - REG_X_MIN) / (REG_X_MAX - REG_X_MIN)) * plotW
  const yPx = (y) => REG_PAD.t + ((REG_Y_MAX - y) / (REG_Y_MAX - REG_Y_MIN)) * plotH

  const toData = (event) => {
    const svg = svgRef.current
    if (!svg) return null
    const rect = svg.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    const vx = ((event.clientX - rect.left) / rect.width) * REG_W
    const vy = ((event.clientY - rect.top) / rect.height) * REG_H
    const x = REG_X_MIN + ((vx - REG_PAD.l) / plotW) * (REG_X_MAX - REG_X_MIN)
    const y = REG_Y_MAX - ((vy - REG_PAD.t) / plotH) * (REG_Y_MAX - REG_Y_MIN)
    return {
      x: clamp(x, REG_X_MIN, REG_X_MAX),
      y: clamp(y, REG_Y_MIN, REG_Y_MAX),
    }
  }

  const movePoint = useCallback((index, dx, dy) => {
    setPoints((prev) => prev.map((p, i) => (i === index
      ? {
        x: clamp(p.x + dx, REG_X_MIN, REG_X_MAX),
        y: clamp(p.y + dy, REG_Y_MIN, REG_Y_MAX),
      }
      : p)))
  }, [])

  const onPointerMove = (event) => {
    if (dragRef.current == null) return
    const next = toData(event)
    if (!next) return
    const index = dragRef.current
    setPoints((prev) => prev.map((p, i) => (i === index ? next : p)))
  }

  const endDrag = () => {
    if (dragRef.current != null) onEvent?.('point-drag-end', { index: dragRef.current })
    dragRef.current = null
  }

  const xTicks = [0, 2, 4, 6, 8, 10]
  const yTicks = [-2, 0, 2, 4, 6, 8, 10]

  const fitLine = [
    [xPx(REG_X_MIN), yPx(clamp(fit.a + fit.b * REG_X_MIN, REG_Y_MIN - 3, REG_Y_MAX + 3))],
    [xPx(REG_X_MAX), yPx(clamp(fit.a + fit.b * REG_X_MAX, REG_Y_MIN - 3, REG_Y_MAX + 3))],
  ]
  const trueLine = [0, 10].map((x) => [
    xPx(x),
    yPx(clamp(trueRegressionY(x, values.slope, values.intercept, values.curve), REG_Y_MIN - 3, REG_Y_MAX + 3)),
  ])

  return (
    <>
      <Controls controls={controls} values={values} setValue={setValue} />

      <StageBar
        actions={(
          <>
            <button
              type="button"
              className={`lab-chip${showResiduals ? ' is-on' : ''}`}
              onClick={() => setShowResiduals((v) => !v)}
            >
              残差 {showResiduals ? '开' : '关'}
            </button>
            <button
              type="button"
              className="lab-chip"
              onClick={() => {
                setSeed((s) => s + 1)
                onEvent?.('regenerate', { seed: seed + 1 })
              }}
            >
              重新生成
            </button>
          </>
        )}
      >
        <LegendDot kind="accent">最小二乘拟合</LegendDot>
        <LegendDot kind="accent2">真实关系</LegendDot>
        <LegendDot kind="warn">残差</LegendDot>
      </StageBar>

      <div className="lab-stage">
        <svg
          ref={svgRef}
          className="lab-svg lab-svg-drag"
          viewBox={`0 0 ${REG_W} ${REG_H}`}
          role="img"
          aria-label="可拖动数据点的散点图，带最小二乘拟合线、真实关系线与残差"
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <defs>
            <clipPath id={clipId}>
              <rect
                x={REG_PAD.l}
                y={REG_PAD.t}
                width={plotW}
                height={plotH}
                rx="4"
              />
            </clipPath>
          </defs>

          {yTicks.map((tick) => (
            <g key={`y-${tick}`}>
              <line
                x1={REG_PAD.l}
                x2={REG_W - REG_PAD.r}
                y1={yPx(tick)}
                y2={yPx(tick)}
                stroke="var(--line)"
                strokeWidth="1"
              />
              <text x={REG_PAD.l - 8} y={yPx(tick) + 3.5} textAnchor="end">{tick}</text>
            </g>
          ))}
          {xTicks.map((tick) => (
            <g key={`x-${tick}`}>
              <line
                x1={xPx(tick)}
                x2={xPx(tick)}
                y1={REG_PAD.t}
                y2={REG_PAD.t + plotH}
                stroke="var(--line)"
                strokeWidth="1"
              />
              <text x={xPx(tick)} y={REG_H - 12} textAnchor="middle">{tick}</text>
            </g>
          ))}

          <g clipPath={`url(#${clipId})`}>
            <path d={pathFrom(trueLine)} fill="none" stroke="var(--accent-2)" strokeWidth="1.8" strokeDasharray="5 5" opacity="0.85" />
            <path d={pathFrom(fitLine)} fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />

            {showResiduals && points.map((point, i) => {
              const pred = fit.a + fit.b * point.x
              return (
                <line
                  key={`res-${i}`}
                  x1={xPx(point.x)}
                  x2={xPx(point.x)}
                  y1={yPx(point.y)}
                  y2={yPx(pred)}
                  stroke="var(--sem-warn)"
                  strokeWidth="1.4"
                  strokeDasharray="3 3"
                  opacity="0.8"
                />
              )
            })}

            {points.map((point, i) => (
              <circle
                key={`pt-${i}`}
                cx={xPx(point.x)}
                cy={yPx(point.y)}
                r="6.4"
                className="lab-drag-point"
                fill="var(--accent)"
                stroke="var(--bg-1)"
                strokeWidth="2"
                tabIndex={0}
                role="button"
                aria-label={`数据点 ${i + 1}，x=${fmtNum(point.x, 2)}，y=${fmtNum(point.y, 2)}；方向键微调`}
                onPointerDown={(event) => {
                  event.preventDefault()
                  dragRef.current = i
                  try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
                }}
                onKeyDown={(event) => {
                  const step = event.shiftKey ? 0.05 : 0.2
                  let dx = 0
                  let dy = 0
                  if (event.key === 'ArrowLeft') dx = -step
                  if (event.key === 'ArrowRight') dx = step
                  if (event.key === 'ArrowUp') dy = step
                  if (event.key === 'ArrowDown') dy = -step
                  if (dx || dy) {
                    event.preventDefault()
                    movePoint(i, dx, dy)
                  }
                }}
              />
            ))}
          </g>

          <text x={REG_PAD.l} y={REG_H - 12} textAnchor="start" className="lab-axis-caption">x</text>
          <text x={REG_PAD.l - 6} y={REG_PAD.t + 4} textAnchor="end" className="lab-axis-caption">y</text>
        </svg>
        <div className="lab-drag-hint">拖动圆点改变数据；选中圆点后可用方向键微调（Shift 更细）。</div>
      </div>

      <Stats
        items={[
          { label: '拟合斜率 b', value: fmtNum(fit.b, 3), hint: `标准误 ≈ ${fmtNum(fit.seB, 3)}` },
          { label: '拟合截距 a', value: fmtNum(fit.a, 3), hint: `真实截距 ${fmtNum(values.intercept, 2)}` },
          { label: 'R²', value: fmtNum(fit.r2, 3), hint: '线性解释的方差比例' },
          { label: '残差 RMSE', value: fmtNum(fit.rsd, 3), hint: `n = ${points.length}` },
        ]}
      />

      <div className={`lab-assumption${warnings.length ? ' has-warning' : ' is-ok'}`}>
        <div className="lab-assumption-head">
          <span className="lab-note-kicker">{warnings.length ? 'CHECK' : 'OK'}</span>
          <span>{warnings.length ? '假设检查发现值得停一下的信号' : '残差未显示明显的弯曲或强影响点'}</span>
        </div>
        {warnings.length ? (
          <ul className="lab-warning-list">
            {warnings.map((warning) => (
              <li key={warning.key}>
                <strong>{warning.title}</strong>
                <span>{warning.detail}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="lab-assumption-body">这只是启发式提示，不等同于正式检验；真实分析仍要看残差图、样本来源与研究设计。</p>
        )}
      </div>
    </>
  )
}

// ------------------------------------------------------------
// 实验 3 · 贝叶斯更新
// ------------------------------------------------------------
const BAYES_DEFAULTS = [
  { id: 'prior', label: '基础率 / 先验', min: 0.1, max: 90, step: 0.1, value: 1, unit: '%', scale: 'log' },
  { id: 'sensitivity', label: '灵敏度 P(+|病)', min: 50, max: 100, step: 1, value: 99, unit: '%' },
  { id: 'falsePositive', label: '假阳性率 P(+|健康)', min: 0.5, max: 50, step: 0.5, value: 5, unit: '%' },
]
const BAYES_W = 360
const BAYES_H = 250
const BAYES_PAD = { l: 38, r: 14, t: 16, b: 34 }
const BAYES_CURVE_MIN = 0.001
const BAYES_CURVE_MAX = 0.9

function posteriorOf(prior, sensitivity, falsePositive) {
  const denom = sensitivity * prior + falsePositive * (1 - prior)
  if (!(denom > 0)) return 0
  return clamp((sensitivity * prior) / denom, 0, 1)
}

export function BayesLab({ lab, onEvent }) {
  const { controls, values, setValue } = useLabControls(lab, BAYES_DEFAULTS, onEvent)
  const prior = clamp(values.prior / 100, 0.0005, 0.99)
  const sensitivity = clamp(values.sensitivity / 100, 0.001, 1)
  const falsePositive = clamp(values.falsePositive / 100, 0.0001, 1)
  const posterior = posteriorOf(prior, sensitivity, falsePositive)
  const lr = sensitivity / Math.max(falsePositive, 1e-9)

  const per10000 = 10000
  const tp = Math.round(per10000 * prior * sensitivity)
  const fp = Math.round(per10000 * (1 - prior) * falsePositive)
  const positives = Math.max(1, tp + fp)

  const plotW = BAYES_W - BAYES_PAD.l - BAYES_PAD.r
  const plotH = BAYES_H - BAYES_PAD.t - BAYES_PAD.b
  const bx = (p) => BAYES_PAD.l + (Math.log(clamp(p, BAYES_CURVE_MIN, BAYES_CURVE_MAX) / BAYES_CURVE_MIN) / Math.log(BAYES_CURVE_MAX / BAYES_CURVE_MIN)) * plotW
  const by = (q) => BAYES_PAD.t + (1 - clamp(q, 0, 1)) * plotH

  const curve = useMemo(() => {
    const pts = []
    for (let i = 0; i <= 200; i += 1) {
      const t = i / 200
      const p = BAYES_CURVE_MIN * ((BAYES_CURVE_MAX / BAYES_CURVE_MIN) ** t)
      pts.push([bx(p), by(posteriorOf(p, sensitivity, falsePositive))])
    }
    return pts
  }, [sensitivity, falsePositive])

  const reference = [[bx(BAYES_CURVE_MIN), by(BAYES_CURVE_MIN)], [bx(BAYES_CURVE_MAX), by(BAYES_CURVE_MAX)]]
  const priorTicks = [
    { p: 0.001, label: '0.1%' },
    { p: 0.01, label: '1%' },
    { p: 0.1, label: '10%' },
    { p: 0.5, label: '50%' },
    { p: 0.9, label: '90%' },
  ]
  const strength = lr >= 10 ? '强证据' : lr >= 5 ? '中等证据' : lr >= 2 ? '弱证据' : '几乎无区分度'

  return (
    <>
      <Controls controls={controls} values={values} setValue={setValue} />

      <div className="lab-stage lab-split lab-bayes-stage">
        <div className="lab-chart-block">
          <div className="lab-chart-title">先验 → 后验（0–100%）</div>
          <div className="lab-bar-pair" role="img" aria-label={`先验 ${fmtPct(prior)}，后验 ${fmtPct(posterior)}`}>
            <div className="lab-bar-col">
              <div className="lab-bar-track">
                <div className="lab-bar-fill is-prior" style={{ height: `${Math.max(2, prior * 100)}%` }} />
              </div>
              <div className="lab-bar-label">先验</div>
              <div className="lab-bar-value">{fmtPct(prior, 1)}</div>
            </div>
            <div className="lab-bar-col">
              <div className="lab-bar-track">
                <div className="lab-bar-fill is-posterior" style={{ height: `${Math.max(2, posterior * 100)}%` }} />
              </div>
              <div className="lab-bar-label">后验</div>
              <div className="lab-bar-value">{fmtPct(posterior, 1)}</div>
            </div>
          </div>
          <div className="lab-bar-caption">检测阳性后的患病概率</div>
        </div>

        <div className="lab-chart-block">
          <div className="lab-chart-title">后验概率随基础率变化</div>
          <svg className="lab-svg" viewBox={`0 0 ${BAYES_W} ${BAYES_H}`} role="img" aria-label="固定灵敏度与假阳性率时，后验概率随先验基础率变化的曲线">
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <line
                key={t}
                x1={BAYES_PAD.l}
                x2={BAYES_W - BAYES_PAD.r}
                y1={by(t)}
                y2={by(t)}
                stroke="var(--line)"
                strokeWidth="1"
              />
            ))}
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <text key={`y-${t}`} x={BAYES_PAD.l - 8} y={by(t) + 3.5} textAnchor="end">{Math.round(t * 100)}%</text>
            ))}
            <path d={pathFrom(reference)} fill="none" stroke="var(--ink-3)" strokeWidth="1.2" strokeDasharray="3 4" />
            <path d={pathFrom(curve)} fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
            <line
              x1={bx(prior)}
              x2={bx(prior)}
              y1={BAYES_PAD.t}
              y2={BAYES_PAD.t + plotH}
              stroke="var(--accent-2)"
              strokeWidth="1.4"
              strokeDasharray="4 4"
            />
            <circle cx={bx(prior)} cy={by(posterior)} r="5.2" fill="var(--accent-2)" stroke="var(--bg-1)" strokeWidth="2" />
            {priorTicks.map((tick) => (
              <g key={tick.label}>
                <line x1={bx(tick.p)} x2={bx(tick.p)} y1={BAYES_PAD.t + plotH} y2={BAYES_PAD.t + plotH + 4} stroke="var(--ink-3)" strokeWidth="1" />
                <text x={bx(tick.p)} y={BAYES_H - 12} textAnchor="middle">{tick.label}</text>
              </g>
            ))}
            <text x={BAYES_PAD.l} y={BAYES_H - 12} textAnchor="start" className="lab-axis-caption">先验</text>
          </svg>
          <div className="lab-bar-caption">虚线：后验 = 先验（无信息参考）</div>
        </div>
      </div>

      <Stats
        items={[
          { label: '后验 P(病|+)', value: fmtPct(posterior, 1), tone: 'accent' },
          { label: '似然比 LR+', value: fmtNum(lr, 1), hint: strength },
          { label: '每万人真阳性', value: tp, hint: `占阳性者 ${fmtPct(tp / positives, 1)}` },
          { label: '每万人假阳性', value: fp, hint: `阳性者共约 ${tp + fp} 人` },
        ]}
      />

      <div className="lab-note">
        <span className="lab-note-kicker">LIVE</span>
        <span>
          每 10,000 人：病人约 {Math.round(prior * per10000)} 人 → 真阳性 {tp}；健康人约 {per10000 - Math.round(prior * per10000)} 人 → 假阳性 {fp}。
          因此阳性者约 {tp + fp} 人，其中约 {tp} 人真患病（{fmtPct(posterior, 1)}）。
        </span>
      </div>
    </>
  )
}

// ------------------------------------------------------------
// 实验 4 · 抛体运动
// ------------------------------------------------------------
const PROJECTILE_DEFAULTS = [
  { id: 'speed', label: '初速度 v₀', min: 10, max: 60, step: 1, value: 25, unit: 'm/s' },
  { id: 'angle', label: '发射角 θ', min: 5, max: 85, step: 1, value: 45, unit: '°' },
  { id: 'gravity', label: '重力 g', min: 1.6, max: 20, step: 0.1, value: 9.81, unit: 'm/s²' },
]
const PROJ_W = 660
const PROJ_H = 340
const PROJ_PAD = { l: 46, r: 18, t: 18, b: 38 }

export function ProjectileLab({ lab, onEvent }) {
  const { controls, values, setValue } = useLabControls(lab, PROJECTILE_DEFAULTS, onEvent)
  const [progress, setProgress] = useState(1)
  const rafRef = useRef(null)

  const v0 = values.speed
  const angleDeg = values.angle
  const gravity = Math.max(0.1, values.gravity)
  const rad = (angleDeg * Math.PI) / 180
  const vx = v0 * Math.cos(rad)
  const vy = v0 * Math.sin(rad)
  const flightTime = (2 * vy) / gravity
  const range = vx * flightTime
  const apex = (vy * vy) / (2 * gravity)

  useEffect(() => {
    setProgress(1)
  }, [values.speed, values.angle, values.gravity])

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
  }, [])

  const launch = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    setProgress(0)
    const started = performance.now()
    const duration = 1200
    const tick = (now) => {
      const t = clamp((now - started) / duration, 0, 1)
      setProgress(t)
      if (t < 1) rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    onEvent?.('launch', { speed: v0, angle: angleDeg, gravity })
  }

  const plotW = PROJ_W - PROJ_PAD.l - PROJ_PAD.r
  const plotH = PROJ_H - PROJ_PAD.t - PROJ_PAD.b
  const xMax = Math.max(1, range * 1.06)
  const yMax = Math.max(1, apex * 1.16)
  const px = (x) => PROJ_PAD.l + (x / xMax) * plotW
  const py = (y) => PROJ_PAD.t + ((yMax - y) / yMax) * plotH

  const pathPoints = useMemo(() => {
    const pts = []
    const steps = 160
    for (let i = 0; i <= steps; i += 1) {
      const t = (i / steps) * flightTime
      pts.push([px(vx * t), py(Math.max(0, vy * t - 0.5 * gravity * t * t))])
    }
    return pts
  }, [flightTime, vx, vy, gravity, xMax, yMax]) // eslint-disable-line react-hooks/exhaustive-deps

  const traveled = useMemo(() => {
    const pts = []
    const steps = Math.max(1, Math.round(160 * progress))
    for (let i = 0; i <= steps; i += 1) {
      const t = (i / steps) * flightTime * progress
      pts.push([px(vx * t), py(Math.max(0, vy * t - 0.5 * gravity * t * t))])
    }
    return pts
  }, [progress, flightTime, vx, vy, gravity, xMax, yMax]) // eslint-disable-line react-hooks/exhaustive-deps

  const tNow = flightTime * progress
  const dotX = px(vx * tNow)
  const dotY = py(Math.max(0, vy * tNow - 0.5 * gravity * tNow * tNow))
  const xt = ticksFor(xMax)
  const yt = ticksFor(yMax)

  return (
    <>
      <Controls controls={controls} values={values} setValue={setValue} />

      <StageBar
        actions={(
          <>
            <button type="button" className="lab-chip is-on" onClick={launch}>发射</button>
            <button type="button" className="lab-chip" onClick={() => setValue('gravity', 9.81)}>地球</button>
            <button type="button" className="lab-chip" onClick={() => setValue('gravity', 1.62)}>月球</button>
            <button type="button" className="lab-chip" onClick={() => setValue('gravity', 3.72)}>火星</button>
          </>
        )}
      >
        <LegendDot kind="accent">轨迹</LegendDot>
        <LegendDot kind="accent2">当前抛体</LegendDot>
      </StageBar>

      <div className="lab-stage">
        <svg className="lab-svg" viewBox={`0 0 ${PROJ_W} ${PROJ_H}`} role="img" aria-label={`初速度 ${v0} 米每秒、角度 ${angleDeg} 度的抛体轨迹，射程约 ${fmtNum(range, 1)} 米`}>
          {yt.map((tick) => (
            <g key={`y-${tick}`}>
              <line
                x1={PROJ_PAD.l}
                x2={PROJ_W - PROJ_PAD.r}
                y1={py(tick)}
                y2={py(tick)}
                stroke="var(--line)"
                strokeWidth="1"
              />
              <text x={PROJ_PAD.l - 8} y={py(tick) + 3.5} textAnchor="end">{fmtNum(tick, 1)}</text>
            </g>
          ))}
          {xt.map((tick) => (
            <g key={`x-${tick}`}>
              <line x1={px(tick)} x2={px(tick)} y1={PROJ_PAD.t} y2={PROJ_PAD.t + plotH} stroke="var(--line)" strokeWidth="1" />
              <text x={px(tick)} y={PROJ_H - 14} textAnchor="middle">{fmtNum(tick, 1)}</text>
            </g>
          ))}

          <line x1={PROJ_PAD.l} x2={PROJ_W - PROJ_PAD.r} y1={py(0)} y2={py(0)} stroke="var(--ink-2)" strokeWidth="1.6" />
          {apex > 0 && (
            <g>
              <line x1={px(range / 2)} x2={px(range / 2)} y1={py(apex)} y2={py(0)} stroke="var(--accent-2)" strokeWidth="1" strokeDasharray="3 4" opacity="0.55" />
              <text x={px(range / 2) + 5} y={py(apex) - 5} textAnchor="start" className="lab-axis-caption">最高点 {fmtNum(apex, 1)} m</text>
            </g>
          )}

          <path d={pathFrom(pathPoints)} fill="none" stroke="var(--accent)" strokeWidth="2" strokeDasharray="5 4" opacity="0.5" />
          <path d={pathFrom(traveled)} fill="none" stroke="var(--accent)" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx={dotX} cy={dotY} r="6" fill="var(--accent-2)" stroke="var(--bg-1)" strokeWidth="2.4" />

          {range > 0 && (
            <g>
              <line x1={px(range)} x2={px(range)} y1={py(0)} y2={py(0) - 8} stroke="var(--accent)" strokeWidth="2" />
              <text x={px(range)} y={py(0) - 12} textAnchor="middle" className="lab-axis-caption">射程 {fmtNum(range, 1)} m</text>
            </g>
          )}

          <text x={PROJ_W - PROJ_PAD.r} y={PROJ_H - 14} textAnchor="end" className="lab-axis-caption">水平距离 / m</text>
        </svg>
      </div>

      <Stats
        items={[
          { label: '射程 R', value: fmtNum(range, 1), unit: 'm' },
          { label: '最高点 H', value: fmtNum(apex, 1), unit: 'm' },
          { label: '飞行时间 T', value: fmtNum(flightTime, 2), unit: 's' },
          { label: '水平初速 vₓ', value: fmtNum(vx, 1), unit: 'm/s', hint: `竖直 v_y = ${fmtNum(vy, 1)}` },
        ]}
      />

      <div className="lab-note">
        <span className="lab-note-kicker">MODEL</span>
        <span>无空气阻力、平坦地面的理想模型。R = v₀²sin(2θ)/g；当前参数下 R ≈ {fmtNum(range, 1)} m。互补角（如 30° 与 60°）射程相同。</span>
      </div>
    </>
  )
}

// ------------------------------------------------------------
// 实验 5 · 安全 HTML 沙箱
// ------------------------------------------------------------
const HTML_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'">`

const HTML_BASE_CSS = `<style>
  :root {
    color-scheme: light;
    --bg-0: #f6f3ee; --bg-1: #fcfaf6; --bg-2: #f0ece5;
    --ink-0: #241f2b; --ink-1: #4c4560; --ink-2: #857ea0; --ink-3: #b3adc7;
    --accent: #b05a6b; --accent-2: #b7864c;
    --accent-soft: rgba(168, 68, 106, 0.10); --accent-2-soft: rgba(122, 99, 214, 0.10);
    --line: rgba(36, 31, 43, 0.12);
    --sem-mastered: #2c907c; --sem-warn: #c14b63; --sem-info: #4d7fb5;
    --font-serif: 'Newsreader', 'Songti SC', 'STSong', 'Noto Serif SC', serif;
    --font-sans: 'Inter', 'Noto Sans SC', -apple-system, 'PingFang SC', 'Hiragino Sans GB', sans-serif;
    --font-mono: 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace;
  }
  html[data-theme='dark'] {
    color-scheme: dark;
    --bg-0: #16141b; --bg-1: #1d1a22; --bg-2: #26222e;
    --ink-0: #f1eef5; --ink-1: #cbc4d8; --ink-2: #948ca6; --ink-3: #625b73;
    --accent: #d184a0; --accent-2: #a794ff;
    --accent-soft: rgba(209, 132, 160, 0.14); --accent-2-soft: rgba(167, 148, 255, 0.12);
    --line: rgba(241, 238, 245, 0.14);
    --sem-mastered: #5fd6bd; --sem-warn: #f08a9e; --sem-info: #7db3e0;
  }
  html { background: var(--bg-1); }
  body {
    margin: 0; padding: 6px; min-height: 0; overflow-x: hidden;
    background: transparent; color: var(--ink-0);
    font-family: var(--font-sans); font-size: 14px; line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }
  *, *::before, *::after { box-sizing: border-box; }
  h1, h2, h3 { font-family: var(--font-serif); font-weight: 500; line-height: 1.28; margin: 0 0 8px; }
  p { margin: 0 0 8px; }
  button, input, select, textarea { font: inherit; color: inherit; }
  svg, canvas, img { max-width: 100%; }
  a { color: var(--accent); }
</style>`

// iframe 内运行的桥：只做三件事——上报高度、通知 ready、转发受限事件。
// 不读取父页面，不执行父页面指令（只接受 init / ping / reset 三种白名单消息）。
const HTML_BRIDGE_SOURCE = `<script>
(function () {
  var TOKEN = 'coisle.lab/v1';
  var lastHeight = 0;
  var lastSent = 0;

  function safe(value) {
    if (value == null) return null;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.slice(0, 500);
    try { return JSON.parse(JSON.stringify(value)); } catch (err) { return null; }
  }

  function post(type, extra) {
    try {
      var msg = { __coisleLab: TOKEN, type: type };
      if (extra) {
        for (var key in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, key)) msg[key] = extra[key];
        }
      }
      parent.postMessage(msg, '*');
    } catch (err) { /* sandboxed host may block; fallback is handled by parent */ }
  }

  function measure() {
    try {
      var body = document.body;
      var root = document.documentElement;
      var height = Math.max(
        body ? body.scrollHeight : 0,
        body ? body.offsetHeight : 0,
        root.scrollHeight,
        root.offsetHeight,
        root.clientHeight
      );
      var now = Date.now();
      if (Math.abs(height - lastHeight) >= 2 && now - lastSent > 120) {
        lastHeight = height;
        lastSent = now;
        post('height', { height: Math.round(height) });
      }
    } catch (err) { /* ignore */ }
  }

  function setTheme(dark) {
    try {
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    } catch (err) { /* ignore */ }
  }

  window.__coisleLab = {
    emit: function (name, payload) {
      post('event', {
        name: String(name || 'event').slice(0, 80),
        payload: safe(payload)
      });
    },
    requestHeight: measure
  };

  window.addEventListener('message', function (event) {
    if (event.source !== parent) return;
    var data = event.data || {};
    if (!data || data.__coisleLab !== TOKEN) return;
    if (data.type === 'init') { setTheme(!!data.dark); measure(); }
    if (data.type === 'ping') measure();
    if (data.type === 'reset') { try { location.reload(); } catch (err) { /* ignore */ } }
  });

  function ready() { post('ready'); measure(); }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTheme(false); ready(); });
  } else {
    ready();
  }

  try {
    if (window.ResizeObserver) {
      new ResizeObserver(measure).observe(document.documentElement);
      if (document.body) new ResizeObserver(measure).observe(document.body);
    }
  } catch (err) { /* ignore */ }
  window.addEventListener('load', measure);
  window.addEventListener('resize', measure);
  setInterval(measure, 900);
})();
</script>`

export function buildHtmlDocument(html) {
  const injection = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${HTML_CSP}${HTML_BASE_CSS}${HTML_BRIDGE_SOURCE}`
  const source = String(html || '')
  if (/<html[\s>]/i.test(source)) {
    if (/<head[\s>]/i.test(source)) {
      return source.replace(/<head([^>]*)>/i, (match, attrs) => `<head${attrs}>${injection}`)
    }
    return source.replace(/<html([^>]*)>/i, (match, attrs) => `<html${attrs}><head>${injection}</head>`)
  }
  return `<!doctype html><html lang="zh-CN"><head>${injection}</head><body>${source}</body></html>`
}

function HtmlLab({ lab, onEvent }) {
  const [doc, setDoc] = useState(() => buildHtmlDocument(lab.html))
  const [status, setStatus] = useState('loading')
  const [height, setHeight] = useState(280)
  const [reloadKey, setReloadKey] = useState(0)
  const [dark, setDark] = useState(() => (
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark'
  ))
  const iframeRef = useRef(null)
  const timerRef = useRef(null)

  useEffect(() => {
    setDoc(buildHtmlDocument(lab.html))
    setStatus('loading')
    setHeight(280)
  }, [lab.html])

  // 即使 iframe 的 load 事件都没有触发（被扩展或策略拦截），也给出可恢复的提示。
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setStatus((prev) => (prev === 'ready' ? prev : 'blocked'))
    }, 1900)
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [doc, reloadKey])

  useEffect(() => {
    const root = document.documentElement
    const read = () => setDark(root.getAttribute('data-theme') === 'dark')
    read()
    const observer = new MutationObserver(read)
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  const postInit = useCallback(() => {
    const frame = iframeRef.current
    const win = frame?.contentWindow
    if (!win) return
    try {
      win.postMessage({ __coisleLab: LAB_PROTOCOL, type: 'init', dark }, '*')
    } catch { /* ignore */ }
  }, [dark])

  useEffect(() => {
    const onMessage = (event) => {
      const frame = iframeRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const data = event.data
      if (!data || typeof data !== 'object' || data.__coisleLab !== LAB_PROTOCOL) return
      if (data.type === 'ready') {
        setStatus('ready')
        if (timerRef.current) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
        postInit()
      } else if (data.type === 'height') {
        const next = Number(data.height)
        if (Number.isFinite(next)) setHeight(clamp(Math.round(next), 180, 760))
      } else if (data.type === 'event') {
        const name = clean(data.name, 80) || 'event'
        onEvent?.(`html:${name}`, data.payload)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [postInit, onEvent])

  useEffect(() => {
    if (status === 'ready') postInit()
  }, [dark, status, postInit])

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])

  const onLoad = () => {
    postInit()
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setStatus((prev) => (prev === 'ready' ? prev : 'blocked'))
    }, 1600)
  }

  return (
    <>
      <div className="lab-stage-bar">
        <div className="lab-stage-legend">
          <span className="lab-legend"><span className="lab-legend-swatch is-accent" />SANDBOX · allow-scripts · no same-origin</span>
        </div>
        <div className="lab-stage-actions">
          <button
            type="button"
            className="lab-chip"
            onClick={() => {
              setStatus('loading')
              setHeight(280)
              setReloadKey((k) => k + 1)
            }}
          >
            重载页面
          </button>
        </div>
      </div>

      <div className="lab-html-wrap">
        {status === 'blocked' && (
          <div className="lab-html-fallback" role="status">
            <div className="lab-html-fallback-head">
              <strong>沙箱脚本没有响应</strong>
              <button
                type="button"
                className="lab-chip"
                onClick={() => {
                  setStatus('loading')
                  setReloadKey((k) => k + 1)
                }}
              >
                重试
              </button>
            </div>
            <p>浏览器可能拦截了 iframe 或内联脚本。静态内容仍可能显示；动态交互不可用。下面的原理与预测题不受影响。</p>
            <details>
              <summary>查看只读 HTML 源</summary>
              <pre className="lab-html-source">{lab.html.slice(0, 20000)}</pre>
            </details>
          </div>
        )}
        <iframe
          key={reloadKey}
          ref={iframeRef}
          className="lab-html-frame"
          title={`沙箱实验：${lab.title}`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          loading="eager"
          srcDoc={doc}
          style={{ height: `${height}px` }}
          onLoad={onLoad}
        />
      </div>
    </>
  )
}

// ------------------------------------------------------------
// 问题（先预测，再揭晓）与解释
// ------------------------------------------------------------
function LabQuestions({ questions, onEvent, labId }) {
  const [picked, setPicked] = useState({})
  const [revealed, setRevealed] = useState({})
  if (!Array.isArray(questions) || !questions.length) return null

  return (
    <div className="lab-questions">
      <div className="lab-section-label">
        <span>PREDICT THEN REVEAL · 先预测，再揭晓</span>
        <span className="lab-section-count">{questions.length} 题</span>
      </div>
      {questions.map((question, qi) => {
        const isOpen = !question.options.length
        const isRevealed = Boolean(revealed[question.id])
        const pick = picked[question.id]
        return (
          <div className="lab-q" key={`${question.id}-${qi}`}>
            <div className="lab-q-head">
              <span className="lab-q-index">{String(qi + 1).padStart(2, '0')}</span>
              <p className="lab-q-prompt">{question.prompt}</p>
            </div>
            {question.hint ? <p className="lab-q-hint">{question.hint}</p> : null}

            {!isOpen && (
              <div className="lab-q-options" role="group" aria-label={question.prompt}>
                {question.options.map((option, oi) => {
                  const chosen = pick === oi
                  const showCorrect = isRevealed && option.correct
                  const showWrong = isRevealed && chosen && !option.correct
                  return (
                    <button
                      key={oi}
                      type="button"
                      className={[
                        'lab-q-option',
                        chosen ? 'is-picked' : '',
                        showCorrect ? 'is-correct' : '',
                        showWrong ? 'is-wrong' : '',
                        isRevealed ? 'is-locked' : '',
                      ].filter(Boolean).join(' ')}
                      disabled={isRevealed}
                      aria-pressed={chosen}
                      onClick={() => setPicked((prev) => ({ ...prev, [question.id]: oi }))}
                    >
                      <span className="lab-q-letter">{LETTERS[oi] || oi + 1}</span>
                      <span>{option.text}</span>
                      {showCorrect ? <span className="lab-q-mark">✓</span> : null}
                      {showWrong ? <span className="lab-q-mark">×</span> : null}
                    </button>
                  )
                })}
              </div>
            )}

            {isRevealed && !isOpen && pick != null && question.options[pick]?.feedback ? (
              <div className={`lab-q-feedback ${question.options[pick].correct ? 'is-ok' : 'is-warn'}`}>
                {question.options[pick].feedback}
              </div>
            ) : null}

            <div className="lab-q-foot">
              <button
                type="button"
                className="lab-reveal-btn"
                disabled={!isRevealed && pick == null && !isOpen}
                onClick={() => {
                  if (!isRevealed) {
                    if (pick == null && !isOpen) return
                    setRevealed((prev) => ({ ...prev, [question.id]: true }))
                    onEvent?.('quiz-reveal', {
                      labId,
                      questionId: question.id,
                      picked: pick == null ? null : pick,
                      correct: pick == null ? null : pick === question.correctIndex,
                    })
                  } else {
                    setRevealed((prev) => ({ ...prev, [question.id]: false }))
                  }
                }}
              >
                {isRevealed ? '收起答案' : (pick == null && !isOpen ? '先猜一个，再揭晓' : '揭晓结果')}
              </button>
              {!isRevealed && pick == null && !isOpen ? (
                <span className="lab-q-wait">还没有选择；可以先凭直觉选一个。</span>
              ) : null}
            </div>

            {isRevealed && question.reveal ? (
              <div className="lab-reveal">
                <span className="lab-note-kicker">REVEAL</span>
                <p><MathText text={question.reveal} /></p>
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function LabExplanation({ text }) {
  if (!text) return null
  const paragraphs = String(text).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  return (
    <div className="lab-explanation">
      <div className="lab-section-label">
        <span>WHY IT WORKS · 原理</span>
      </div>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>
          {paragraph.split('\n').map((line, li) => (
            <React.Fragment key={li}>
              {li > 0 ? <br /> : null}
              <MathText text={line} />
            </React.Fragment>
          ))}
        </p>
      ))}
    </div>
  )
}

/**
 * 声明式模型实验：直接把规格交给 sim 块那一份渲染器（同一个受控表达式求值器、
 * 同一套白名单），不在 lab 里再实现一遍曲线绘制。
 */
function ModelLab({ lab, onEvent }) {
  const block = useMemo(() => ({
    type: 'sim',
    engine: 'model',
    title: lab.title,
    caption: lab.subtitle || lab.task || '拖动参数，先看预测再看图',
    model: lab.model,
    controls: lab.controls,
    task: lab.task,
  }), [lab])
  return (
    <div className="lab-model" data-lab-id={lab.id} onDoubleClick={() => onEvent?.({ type: 'lab:open', labId: lab.id })}>
      <SimModelBlock block={block} />
    </div>
  )
}

function UnsupportedLab({ lab }) {
  return (
    <div className="lab-unsupported">
      <span className="lab-note-kicker">UNSUPPORTED</span>
      <p>
        这个实验声明了 <code>{lab.deriveRaw || lab.derive}</code>，但当前组件没有对应的仿真。
        你仍可以阅读下面的原理与预测题；若来自模型，请在协议中使用
        <code> clt / regression / bayes / projectile </code> 或 <code>kind:&quot;html&quot;</code>。
      </p>
    </div>
  )
}

// ------------------------------------------------------------
// LabRenderer
// ------------------------------------------------------------
/**
 * @param {object} props
 * @param {object|string} props.spec  lab spec（对象或 JSON 字符串）
 * @param {(name: string, payload?: any) => void} [props.onEvent]
 * @param {boolean} [props.compact]   更紧凑的内边距（聊天内嵌）
 * @param {string} [props.className]
 */
export default function LabRenderer({ spec, onEvent, compact = false, className = '' }) {
  const lab = useMemo(() => normalizeLab(spec), [spec])

  if (!lab) {
    return (
      <div className={`lab-renderer lab-invalid ${className}`.trim()} role="alert">
        实验规格无效：需要 <code>protocol: &quot;coisle.lab/v1&quot;</code>，并提供 title、derive 或 html。
      </div>
    )
  }

  const questions = lab.questions.length
    ? lab.questions
    : (lab.kind === 'html' ? [] : defaultQuestionsFor(lab.derive))
  const props = { lab, onEvent }
  let body
  if (lab.kind === 'html' && lab.html) body = <HtmlLab {...props} />
  else if (lab.derive === 'clt') body = <CltLab {...props} />
  else if (lab.derive === 'regression') body = <RegressionLab {...props} />
  else if (lab.derive === 'bayes') body = <BayesLab {...props} />
  else if (lab.derive === 'projectile') body = <ProjectileLab {...props} />
  // 声明式模型走这里：模型自己写的"参数 → 表达式 → 曲线"是 S10 之后的正路，
  // 之前表里没有 model，任何自建实验都会掉进下面的 UNSUPPORTED 文本框。
  else if (lab.model && (lab.derive === 'model' || lab.derive === 'custom')) body = <ModelLab {...props} />
  else body = <UnsupportedLab lab={lab} />

  return (
    <div className={`lab-renderer${compact ? ' is-compact' : ''} ${className}`.trim()}>
      {body}
      <LabExplanation text={lab.explanation} />
      <LabQuestions questions={questions} onEvent={onEvent} labId={lab.id} />
    </div>
  )
}

export { LabRenderer, LabQuestions, LabExplanation }