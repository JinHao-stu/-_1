import React, { Component, useMemo, useState } from 'react'
import Markdown from '../../lib/markdown.jsx'
import { MathText } from '../../lib/math.jsx'
import LabCard from '../labs/LabCard.jsx'
import { getBuiltinLab } from '../labs/registry.js'
import { Btn } from './ui.jsx'
import BlockFrame from './blocks/BlockFrame.jsx'
import SvgBlock from './blocks/SvgBlock.jsx'
import IconBlock from './blocks/IconBlock.jsx'
import DiagramBlock from './blocks/DiagramBlock.jsx'
import PlotBlock from './blocks/PlotBlock.jsx'
import ImageBlock from './blocks/ImageBlock.jsx'
import MiniGame from './blocks/MiniGame.jsx'
import SimModelBlock from './blocks/SimModelBlock.jsx'
import './blocks/blocks.css'

const VARIANTS = {
  intuition: '直觉',
  formal: '形式',
  example: '例子',
  counterexample: '反例',
  summary: '小结',
}

const GAME_TITLES = {
  memory: '配对翻牌',
  connect: '概念连线',
  rush: '限时闯关',
  matching: '配对',
  ordering: '排序',
  sorting: '分类排序',
}

/** 单块错误边界：一个块崩溃不影响整条消息。 */
class BlockBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <BlockFrame type={this.props.type || 'unknown'} title="展示块降级">
          <Markdown text={this.props.fallback || '这个展示块暂时无法渲染，请参考正文。'} />
        </BlockFrame>
      )
    }
    return this.props.children
  }
}

function ProseBlock({ block }) {
  return (
    <BlockFrame
      type="prose"
      title={block.title || VARIANTS[block.variant] || '讲解'}
      caption={block.caption}
      evidence={block.evidence}
    >
      <Markdown text={block.md} />
    </BlockFrame>
  )
}

function FigureBlock({ block }) {
  return (
    <BlockFrame type="figure" title={block.title} caption={block.caption} evidence={block.evidence}>
      <div className="ui-svg-wrap">
        <svg viewBox={`0 0 ${block.width} ${block.height}`} role="img" style={{ width: '100%', height: 'auto' }} aria-label={block.title || '示意图'}>
          {block.shapes.map((shape, index) => {
            const common = { key: index, stroke: 'var(--accent)', fill: 'none', strokeWidth: 1.5 }
            if (shape.type === 'rect') return <rect {...common} x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx || 0} />
            if (shape.type === 'circle') return <circle {...common} cx={shape.cx} cy={shape.cy} r={shape.r} />
            if (shape.type === 'line') return <line {...common} x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} />
            if (shape.type === 'path') return <path {...common} d={shape.d} />
            if (shape.type === 'polyline') return <polyline {...common} points={shape.points} />
            if (shape.type === 'text') return <text key={index} x={shape.x} y={shape.y} fontSize={shape.fontSize || 12} fill={shape.fill || 'var(--ink-1)'}>{shape.text}</text>
            return null
          })}
        </svg>
      </div>
    </BlockFrame>
  )
}

function SimBlock({ block, onEvent }) {
  const spec = useMemo(() => {
    const base = getBuiltinLab(block.engine)
    if (!base) return null
    const overrides = new Map(block.controls.map((control) => [control.id, control]))
    return {
      ...base,
      controls: (base.controls || []).map((control) => ({ ...control, ...(overrides.get(control.id) || {}) })),
    }
  }, [block])
  if (!spec) {
    return <BlockFrame type="sim" title={block.title}><p className="ui-muted">不支持的实验：{block.engine}</p></BlockFrame>
  }
  return (
    <BlockFrame type="sim" title={block.title} caption={block.caption} evidence={block.evidence}>
      {block.predict?.prompt ? <p className="ui-muted" style={{ marginBottom: 8 }}>先预测：<MathText text={block.predict.prompt} /></p> : null}
      <LabCard spec={spec} onEvent={(name, payload) => onEvent?.('lab', { name, payload, engine: block.engine })} />
      {block.task ? <p className="ui-muted" style={{ marginTop: 8 }}>任务：<MathText text={block.task} /></p> : null}
    </BlockFrame>
  )
}

function GameBlock({ block }) {
  return (
    <BlockFrame type="game" title={block.title || GAME_TITLES[block.game] || '小游戏'} caption={block.caption} evidence={block.evidence}>
      {block.prompt ? <p className="ui-muted" style={{ marginBottom: 8 }}><MathText text={block.prompt} /></p> : null}
      <MiniGame block={block} />
    </BlockFrame>
  )
}

function QuizBlock({ block, onQuiz }) {
  const [answers, setAnswers] = useState({})
  const [submitted, setSubmitted] = useState({})
  return (
    <BlockFrame type="quiz" title={block.title} caption={block.caption} evidence={block.evidence}>
      {block.items.map((item, index) => (
        <div key={index} style={{ marginBottom: 14 }}>
          <div style={{ marginBottom: 6 }}><MathText text={item.question} /></div>
          <div style={{ display: 'grid', gap: 6 }}>
            {item.options.map((option, optionIndex) => {
              const selected = answers[index] === optionIndex
              const locked = submitted[index]
              return (
                <button
                  key={optionIndex}
                  type="button"
                  onClick={() => !locked && setAnswers({ ...answers, [index]: optionIndex })}
                  style={{
                    textAlign: 'left', padding: '8px 12px', borderRadius: 10, cursor: locked ? 'default' : 'pointer',
                    border: `1px solid ${selected ? 'var(--accent)' : 'var(--line)'}`,
                    background: selected ? 'var(--accent-soft)' : 'var(--bg-0)',
                  }}
                >
                  <MathText text={option.text} />
                </button>
              )
            })}
          </div>
          {submitted[index] ? <p className="ui-muted" style={{ marginTop: 6 }}>已提交，反馈由服务端判分后返回。</p> : (
            <Btn
              size="sm"
              variant="primary"
              style={{ marginTop: 8 }}
              disabled={answers[index] === undefined}
              onClick={() => {
                setSubmitted({ ...submitted, [index]: true })
                onQuiz?.({ itemIndex: index, optionIndex: answers[index], item, block })
              }}
            >
              提交
            </Btn>
          )}
        </div>
      ))}
    </BlockFrame>
  )
}

function StepsBlock({ block }) {
  const [shown, setShown] = useState(1)
  return (
    <BlockFrame type="steps" title={block.title} caption={block.caption} evidence={block.evidence}>
      {block.items.slice(0, shown).map((item, index) => (
        <div key={index} style={{ marginBottom: 10 }}>
          <div style={{ fontWeight: 600 }}>{index + 1}. <MathText text={item.title} /></div>
          {item.md ? <Markdown text={item.md} /> : null}
        </div>
      ))}
      {shown < block.items.length ? <Btn size="sm" onClick={() => setShown(shown + 1)}>下一步</Btn> : null}
    </BlockFrame>
  )
}

function CompareBlock({ block }) {
  return (
    <BlockFrame type="compare" title={block.title} caption={block.caption} evidence={block.evidence}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr>{block.columns.map((column, index) => <th key={index} style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid var(--line)' }}><MathText text={column} /></th>)}</tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex} style={{ padding: 8, borderBottom: '1px solid var(--line)' }}><MathText text={cell} /></td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </BlockFrame>
  )
}

function VideoBlock({ block }) {
  const [playing, setPlaying] = useState(false)
  const src = block.provider === 'youtube'
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(block.id)}`
    : `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(block.id)}&autoplay=0`
  return (
    <BlockFrame type="video" title={block.title} caption={block.caption} evidence={block.evidence}>
      {!playing ? (
        <Btn size="sm" onClick={() => setPlaying(true)}>加载视频（来自 {block.provider}）</Btn>
      ) : (
        <iframe
          title="伴看视频"
          src={src}
          style={{ width: '100%', aspectRatio: '16 / 9', border: 0, borderRadius: 10 }}
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
          referrerPolicy="no-referrer"
        />
      )}
      {block.checkpoints.length ? (
        <ul className="ui-muted" style={{ marginTop: 8, paddingLeft: 18 }}>
          {block.checkpoints.map((point, index) => <li key={index}>{Math.floor(point.t / 60)}:{String(Math.floor(point.t % 60)).padStart(2, '0')} · <MathText text={point.ask} /></li>)}
        </ul>
      ) : null}
    </BlockFrame>
  )
}

function UnknownBlock({ block, fallback }) {
  const body = block.md || block.fallbackText || block.text || fallback || `不支持的展示块：${block.type || 'unknown'}`
  return (
    <BlockFrame type="unknown" title={block.title || '未支持的展示块'}>
      <Markdown text={String(body)} />
    </BlockFrame>
  )
}

function renderBlock(block, { onQuiz, onEvent }) {
  switch (block.type) {
    case 'prose': return <ProseBlock block={block} />
    case 'figure': return <FigureBlock block={block} />
    case 'svg': return <SvgBlock block={block} />
    case 'icon': return <IconBlock block={block} />
    case 'diagram': return <DiagramBlock block={block} />
    case 'plot': return <PlotBlock block={block} />
    case 'image': return <ImageBlock block={block} />
    case 'sim':
      if (block.engine === 'model') return <SimModelBlock block={block} />
      return <SimBlock block={block} onEvent={onEvent} />
    case 'game': return <GameBlock block={block} />
    case 'quiz': return <QuizBlock block={block} onQuiz={onQuiz} />
    case 'steps': return <StepsBlock block={block} />
    case 'compare': return <CompareBlock block={block} />
    case 'video': return <VideoBlock block={block} />
    default: return <UnknownBlock block={block} />
  }
}

export default function UiDocument({ doc, onQuiz, onEvent }) {
  if (!doc || !Array.isArray(doc.blocks)) return null
  const fallback = doc.meta?.fallbackText || ''
  return (
    <div className="ui-document" style={{ marginTop: 8 }}>
      {doc.blocks.map((block, index) => (
        <BlockBoundary
          key={`${index}-${block.type}-${block.title || ''}`}
          type={block.type}
          fallback={block.caption || block.title || block.md || fallback}
        >
          {renderBlock(block, { onQuiz, onEvent })}
        </BlockBoundary>
      ))}
      {fallback ? (
        <details className="ui-doc-fallback">
          <summary>文字版说明</summary>
          <Markdown text={fallback} />
        </details>
      ) : null}
    </div>
  )
}