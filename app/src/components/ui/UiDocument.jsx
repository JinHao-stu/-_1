import React, { useMemo, useState } from 'react'
import Markdown from '../../lib/markdown.jsx'
import { MathText } from '../../lib/math.jsx'
import LabCard from '../labs/LabCard.jsx'
import { getBuiltinLab } from '../labs/registry.js'
import { Btn, Tag } from './ui.jsx'

const VARIANTS = {
  intuition: '直觉',
  formal: '形式',
  example: '例子',
  counterexample: '反例',
  summary: '小结',
}

function Block({ title, children }) {
  return (
    <section style={{ margin: '14px 0', padding: '14px 16px', background: 'var(--bg-1)', border: '1px solid var(--line)', borderRadius: 14 }}>
      {title ? <div className="ui-mono" style={{ fontSize: 11, opacity: 0.6, marginBottom: 8 }}>{title}</div> : null}
      {children}
    </section>
  )
}

function ProseBlock({ block }) {
  return (
    <Block title={VARIANTS[block.variant] || '讲解'}>
      <Markdown text={block.md} />
    </Block>
  )
}

function FigureBlock({ block }) {
  return (
    <Block title="图示">
      <svg viewBox={`0 0 ${block.width} ${block.height}`} role="img" style={{ width: '100%', height: 'auto' }}>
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
    </Block>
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
  if (!spec) return <Unknown text={`不支持的实验：${block.engine}`} />
  return (
    <Block title={`交互实验 · ${block.engine}`}>
      {block.predict?.prompt ? <p className="ui-muted" style={{ marginBottom: 8 }}>先预测：<MathText text={block.predict.prompt} /></p> : null}
      <LabCard spec={spec} onEvent={(name, payload) => onEvent?.('lab', { name, payload, engine: block.engine })} />
      {block.task ? <p className="ui-muted" style={{ marginTop: 8 }}>任务：<MathText text={block.task} /></p> : null}
    </Block>
  )
}

function GameBlock({ block, onEvent }) {
  const items = block.items || []
  const [picked, setPicked] = useState([])
  const [matched, setMatched] = useState([])
  const ordering = block.game !== 'matching'
  const done = ordering ? picked.length >= items.length : matched.length >= items.length
  const reset = () => { setPicked([]); setMatched([]) }
  const choose = (index) => {
    onEvent?.('game', { game: block.game, index })
    if (ordering) {
      if (!picked.includes(index)) setPicked([...picked, index])
      return
    }
    if (picked.length === 0) { setPicked([index]); return }
    if (picked[0] !== index) setMatched([...matched, picked[0]])
    setPicked([])
  }
  return (
    <Block title={`小游戏 · ${block.game === 'matching' ? '配对' : '排序'}`}>
      {block.prompt ? <p style={{ marginBottom: 8 }}><MathText text={block.prompt} /></p> : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {items.map((item, index) => {
          const order = picked.indexOf(index)
          const isMatched = matched.includes(index)
          return (
            <button
              key={index}
              type="button"
              onClick={() => choose(index)}
              disabled={isMatched || done}
              style={{
                padding: '8px 12px', borderRadius: 10, border: '1px solid var(--line)',
                background: isMatched ? 'var(--bg-2)' : 'var(--bg-0)',
                opacity: isMatched ? 0.55 : 1, cursor: 'pointer', textAlign: 'left',
              }}
            >
              {ordering && order >= 0 ? <Tag>{order + 1}</Tag> : null}
              <MathText text={item.a} />{item.b ? <> → <MathText text={item.b} /></> : null}
            </button>
          )
        })}
      </div>
      {done ? <p className="ui-muted" style={{ marginTop: 8 }}>{ordering ? '顺序已排好。说说你为什么这样排？' : '配对完成。哪一对最难？'}</p> : null}
      {picked.length || matched.length ? <Btn size="sm" variant="ghost" onClick={reset} style={{ marginTop: 8 }}>重来</Btn> : null}
    </Block>
  )
}

function QuizBlock({ block, onQuiz }) {
  const [answers, setAnswers] = useState({})
  const [submitted, setSubmitted] = useState({})
  return (
    <Block title="主动考核">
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
    </Block>
  )
}

function StepsBlock({ block }) {
  const [shown, setShown] = useState(1)
  return (
    <Block title="分步例题">
      {block.items.slice(0, shown).map((item, index) => (
        <div key={index} style={{ marginBottom: 10 }}>
          <div style={{ fontWeight: 600 }}>{index + 1}. <MathText text={item.title} /></div>
          {item.md ? <Markdown text={item.md} /> : null}
        </div>
      ))}
      {shown < block.items.length ? <Btn size="sm" onClick={() => setShown(shown + 1)}>下一步</Btn> : null}
    </Block>
  )
}

function CompareBlock({ block }) {
  return (
    <Block title="对比">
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
    </Block>
  )
}

function VideoBlock({ block }) {
  const [playing, setPlaying] = useState(false)
  const src = block.provider === 'youtube'
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(block.id)}`
    : `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(block.id)}&autoplay=0`
  return (
    <Block title="视频伴看">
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
    </Block>
  )
}

function Unknown({ text }) {
  return <Block title="未支持的展示块"><p className="ui-muted">{text}</p></Block>
}

export default function UiDocument({ doc, onQuiz, onEvent }) {
  if (!doc || !Array.isArray(doc.blocks)) return null
  return (
    <div className="ui-document" style={{ marginTop: 8 }}>
      {doc.blocks.map((block, index) => {
        switch (block.type) {
          case 'prose': return <ProseBlock key={index} block={block} />
          case 'figure': return <FigureBlock key={index} block={block} />
          case 'sim': return <SimBlock key={index} block={block} onEvent={onEvent} />
          case 'game': return <GameBlock key={index} block={block} onEvent={onEvent} />
          case 'quiz': return <QuizBlock key={index} block={block} onQuiz={onQuiz} />
          case 'steps': return <StepsBlock key={index} block={block} />
          case 'compare': return <CompareBlock key={index} block={block} />
          case 'video': return <VideoBlock key={index} block={block} />
          default: return <Unknown key={index} text={`不支持的展示块：${block.type}`} />
        }
      })}
      {doc.meta?.fallbackText ? <div style={{ marginTop: 8 }}><Markdown text={doc.meta.fallbackText} /></div> : null}
    </div>
  )
}