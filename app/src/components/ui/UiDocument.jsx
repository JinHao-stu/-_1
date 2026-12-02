import React, { Component, useEffect, useMemo, useState } from 'react'
import Markdown from '../../lib/markdown.jsx'
import { MathText } from '../../lib/math.jsx'
import LabCard from '../labs/LabCard.jsx'
import ExperimentLibrary from '../labs/ExperimentLibrary.jsx'
import { getBuiltinLab } from '../labs/registry.js'
import { importPlanApi, apiUrl } from '../../lib/api.js'
import { embedUrlFor } from '../../lib/browser.js'
import { useApp } from '../../lib/app-context.jsx'
import { Btn } from './ui.jsx'
import BlockFrame from './blocks/BlockFrame.jsx'
import SvgBlock from './blocks/SvgBlock.jsx'
import IconBlock from './blocks/IconBlock.jsx'
import DiagramBlock from './blocks/DiagramBlock.jsx'
import PlotBlock from './blocks/PlotBlock.jsx'
import ImageBlock from './blocks/ImageBlock.jsx'
import MiniGame from './blocks/MiniGame.jsx'
import SimModelBlock from './blocks/SimModelBlock.jsx'
import CodeBlock from './blocks/CodeBlock.jsx'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import { enforceRegistry } from '../../lib/block-registry.js'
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
  plinko: '弹球板',
  dice_heavy: '重骰子',
  market_shop: '开小店 / 当市长',
  mayor: '当市长',
  plinko_challenge: '弹球板挑战',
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

function ZoomFrame({ children, label = '图' }) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const drag = React.useRef(null)
  const change = (next) => setScale(Math.max(0.5, Math.min(3, Math.round(next * 20) / 20)))
  return (
    <div className="ui-zoom">
      <div className="ui-zoom-bar">
        <span className="ui-zoom-label">{label} · 可缩放 / 拖动</span>
        <div className="ui-zoom-actions">
          <Btn size="sm" onClick={() => change(scale - 0.2)} disabled={scale <= 0.5}>缩小</Btn>
          <Btn size="sm" onClick={() => change(scale + 0.2)} disabled={scale >= 3}>放大</Btn>
          <Btn size="sm" onClick={() => { change(1); setOffset({ x: 0, y: 0 }) }}>1:1</Btn>
        </div>
      </div>
      <div
        className="ui-zoom-viewport"
        onPointerDown={(event) => { drag.current = { x: event.clientX - offset.x, y: event.clientY - offset.y }; event.currentTarget.setPointerCapture?.(event.pointerId) }}
        onPointerMove={(event) => {
          if (!drag.current) return
          setOffset({ x: event.clientX - drag.current.x, y: event.clientY - drag.current.y })
        }}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
      >
        <div
          className="ui-zoom-canvas"
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
        >
          {children}
        </div>
      </div>
    </div>
  )
}

function FigureBlock({ block }) {
  const shapes = Array.isArray(block.shapes) ? block.shapes : []
  const width = Number(block.width) > 0 ? Number(block.width) : 480
  const height = Number(block.height) > 0 ? Number(block.height) : 260
  if (!shapes.length) {
    // 结构不完整的图必须自己降级：让它抛出去，用户看到的就是一句"展示块降级"而不是原有文字。
    return (
      <BlockFrame type="figure" title={block.title} caption={block.caption || '这张图缺少可绘制的形状，先保留文字说明'} evidence={block.evidence}>
        {block.md ? <Markdown text={String(block.md).slice(0, 2000)} /> : null}
      </BlockFrame>
    )
  }
  return (
    <BlockFrame type="figure" title={block.title} caption={block.caption} evidence={block.evidence}>
      <div className="ui-svg-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" style={{ width: '100%', height: 'auto' }} aria-label={block.title || '示意图'}>
          {shapes.map((shape, index) => {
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
      mode: block.mode || '',
      controls: (base.controls || []).map((control) => ({ ...control, ...(overrides.get(control.id) || {}) })),
      predict: block.predict?.prompt || block.caption || '',
      task: block.task || '',
      observe: '观察曲线、直方图或读数是否立刻跟着滑块变化；说出变化的方向。',
      challenge: '合上书，用一句话解释“为什么参数变了，结果会这样变”，再举一个反例。',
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

function QuizBlock({ block, onQuiz, frameType = 'quiz', lead = '' }) {
  const [answers, setAnswers] = useState({})
  const [submitted, setSubmitted] = useState({})
  const correctAnswers = Array.isArray(block.answers) ? block.answers : []
  const hasAnswer = (index) => Number.isInteger(correctAnswers[index])
    && correctAnswers[index] >= 0
    && correctAnswers[index] < (block.items?.[index]?.options?.length || 0)
  return (
    <BlockFrame type={frameType} title={block.title} caption={block.caption} evidence={block.evidence}>
      {lead ? <p className="ui-muted" style={{ marginBottom: 8 }}>{lead}</p> : null}
      {block.items.map((item, index) => (
        <div key={index} style={{ marginBottom: 14 }}>
          <div style={{ marginBottom: 6 }}><MathText text={item.question} /></div>
          <div style={{ display: 'grid', gap: 6 }}>
            {item.options.map((option, optionIndex) => {
              const selected = answers[index] === optionIndex
              const locked = submitted[index]
              const isCorrect = locked && hasAnswer(index) && correctAnswers[index] === optionIndex
              const isWrongPick = locked && selected && hasAnswer(index) && correctAnswers[index] !== optionIndex
              return (
                <button
                  key={optionIndex}
                  type="button"
                  onClick={() => !locked && setAnswers({ ...answers, [index]: optionIndex })}
                  style={{
                    textAlign: 'left', padding: '8px 12px', borderRadius: 10, cursor: locked ? 'default' : 'pointer',
                    border: `1px solid ${isCorrect ? 'var(--sem-mastered)' : isWrongPick ? 'var(--sem-warn)' : selected ? 'var(--accent)' : 'var(--line)'}`,
                    background: isCorrect ? 'var(--sem-mastered-soft)' : isWrongPick ? 'var(--sem-warn-soft)' : selected ? 'var(--accent-soft)' : 'var(--bg-0)',
                  }}
                >
                  <MathText text={option.text} />
                  {isCorrect ? <span className="ui-mono" style={{ marginLeft: 8, color: 'var(--sem-mastered)' }}>正确</span> : null}
                  {isWrongPick ? <span className="ui-mono" style={{ marginLeft: 8, color: 'var(--sem-warn)' }}>你的选择</span> : null}
                </button>
              )
            })}
          </div>
          {submitted[index] ? (
            <div style={{ marginTop: 6 }}>
              {hasAnswer(index) ? (
                <p className="ui-muted" style={{ margin: 0, color: correctAnswers[index] === answers[index] ? 'var(--sem-mastered)' : 'var(--sem-warn)' }}>
                  {correctAnswers[index] === answers[index] ? '答对了。' : `不对。正确答案是 ${String.fromCharCode(65 + correctAnswers[index])}。`}
                </p>
              ) : (
                <p className="ui-muted" style={{ margin: 0 }}>答案已记录；本题没有提供参考答案，可看下面的解释自查。</p>
              )}
              {item.options[answers[index]]?.feedback ? <p className="ui-muted" style={{ marginTop: 4 }}>{item.options[answers[index]].feedback}</p> : null}
              {hasAnswer(index) && correctAnswers[index] !== answers[index] && item.options[correctAnswers[index]]?.feedback ? (
                <p className="ui-muted" style={{ marginTop: 2 }}>正确项解释：{item.options[correctAnswers[index]].feedback}</p>
              ) : null}
            </div>
          ) : (
            <Btn
              size="sm"
              variant="primary"
              style={{ marginTop: 8 }}
              disabled={answers[index] === undefined}
              onClick={() => {
                setSubmitted({ ...submitted, [index]: true })
                const correct = hasAnswer(index) ? correctAnswers[index] : null
                onQuiz?.({
                  itemIndex: index,
                  optionIndex: answers[index],
                  correctIndex: correct,
                  correct: correct === null ? null : correct === answers[index],
                  item,
                  block,
                })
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

function bvidOf(block) {
  if (block?.provider !== 'bilibili') return ''
  const direct = String(block.id || '').match(/BV[0-9A-Za-z]{10}/)?.[0]
  if (direct) return direct
  try { return new URL(String(block.url || '')).pathname.match(/BV[0-9A-Za-z]{10}/)?.[0] || '' } catch { return '' }
}

function VideoBlock({ block }) {
  const [native, setNative] = useState(false)
  const [failed, setFailed] = useState('')
  const bvid = bvidOf(block)
  // 与站内浏览器共用同一个播放器地址构造：带 page/high_quality/danmaku，
  // 少了 page 时 B 站多 P 视频常直接报「视频链接失效」。
  const src = block.provider === 'youtube'
    ? embedUrlFor('youtube', { videoId: block.id }, '', 0)
    : embedUrlFor('bilibili', { bvid: block.id, videoId: block.id }, block.url || '', 0)
  const href = block.provider === 'bilibili' && bvid ? `https://www.bilibili.com/video/${bvid}` : (block.url || '')
  return (
    <BlockFrame type="video" title={block.title} caption={block.caption} evidence={block.evidence}>
      {native ? (
        <div className="ui-video-native">
          <video controls playsInline preload="metadata" src={apiUrl(`/api/media/bilibili/stream?bvid=${encodeURIComponent(bvid)}`)}
            onError={() => setFailed('直连播放失败：B 站风控/版权限制。切回内嵌播放器，或点“在站内浏览器打开”。')} />
          {failed ? <p className="ui-muted">{failed}</p> : null}
          <button type="button" className="ui-btn ui-btn-subtle ui-btn-sm" onClick={() => { setNative(false); setFailed('') }}>返回内嵌播放器</button>
        </div>
      ) : (
        <>
          <iframe
            title="伴看视频"
            data-frame-kind="external-video"
            className="ui-external-embed"
            src={src}
            style={{ width: '100%', aspectRatio: '16 / 9', border: 0, borderRadius: 10 }}
            sandbox="allow-scripts allow-same-origin allow-presentation"
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="no-referrer"
          />
          <div className="ui-row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <span className={`ui-tag ${block.verified ? 'ui-tag-accent' : 'ui-tag-outline'}`} title={block.verified ? '已用视频站接口确认这条视频存在，标题取自视频本身' : '没有核验到这条视频，可能打不开或与主题不符'}>
              {block.verified ? '已核验' : '未核验'}
            </span>
            {block.verified && block.author ? <span className="ui-muted" style={{ fontSize: 11.5 }}>UP：{block.author}</span> : null}
            {bvid ? <Btn size="sm" variant="ghost" onClick={() => setNative(true)}>本地直连播放</Btn> : null}
            {href ? <a className="ui-btn ui-btn-subtle ui-btn-sm" href={href} target="_blank" rel="noreferrer">在站内浏览器打开</a> : null}
            <span className="ui-muted" style={{ fontSize: 11.5 }}>黑屏或提示无法播放时，用右侧按钮在站内浏览器继续。</span>
          </div>
        </>
      )}
      {block.checkpoints.length ? (
        <ul className="ui-muted" style={{ marginTop: 8, paddingLeft: 18 }}>
          {block.checkpoints.map((point, index) => <li key={index}>{Math.floor(point.t / 60)}:{String(Math.floor(point.t % 60)).padStart(2, '0')} · <MathText text={point.ask} /></li>)}
        </ul>
      ) : null}
    </BlockFrame>
  )
}

function VideoSuggestionBlock({ block }) {
  const [playing, setPlaying] = useState(false)
  const isPlayer = block.provider === 'bilibili' || block.provider === 'youtube'
  const playerUrl = isPlayer && block.id
    ? (block.provider === 'youtube'
      ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(block.id)}`
      : `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(block.id)}&autoplay=0`)
    : ''
  const href = block.url || block.id || ''
  return (
    <BlockFrame type="video_suggestion" title={block.title} caption={block.reason} evidence={block.evidence}>
      <p className="ui-muted" style={{ marginBottom: 8 }}>你也可以看这个：{block.reason}</p>
      {isPlayer && playerUrl ? (
        block.provider === 'bilibili' || playing ? (
          <iframe
            title={block.title}
            data-frame-kind="external-video"
            className="ui-external-embed"
            src={playerUrl}
            style={{ width: '100%', aspectRatio: '16 / 9', border: 0, borderRadius: 10 }}
            sandbox="allow-scripts allow-same-origin allow-presentation"
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="no-referrer"
          />
        ) : (
          <Btn size="sm" onClick={() => setPlaying(true)}>加载 YouTube 播放器（国内网络可能无法加载，可改用站内浏览器）</Btn>
        )
      ) : null}
      {href ? (
        <p style={{ marginTop: 8 }}>
          <Btn size="sm" variant="ghost" onClick={() => window.open(href, '_blank', 'noopener')}>
            打开（{block.provider === 'wiki' ? '维基百科' : block.provider === 'baike' ? '百科' : '链接'}）
          </Btn>
        </p>
      ) : null}
    </BlockFrame>
  )
}

function ReviewNoteBlock({ block, onSave }) {
  const [status, setStatus] = useState('idle')
  const items = Array.isArray(block.items) ? block.items : []
  const save = async () => {
    if (!onSave || status === 'loading' || status === 'done' || !items.length) return
    setStatus('loading')
    try { await onSave(items); setStatus('done') } catch { setStatus('error') }
  }
  return (
    <BlockFrame type="review_note" title={block.title || '复习笔记'} caption={block.caption} evidence={block.evidence}>
      <ul className="ui-review-note">
        {items.map((item, index) => (
          <li key={index}><b>{item.k}</b>：{item.v}</li>
        ))}
      </ul>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {onSave ? <Btn size="sm" variant={status === 'done' ? 'ghost' : 'primary'} onClick={save} disabled={status === 'loading' || status === 'done'}>{status === 'loading' ? '存入中…' : status === 'done' ? '已存为笔记' : '存为复习笔记'}</Btn> : null}
        <span className="ui-muted">写入笔记库后，可以在复习、图谱与计划里继续用。</span>
      </div>
      {status === 'error' ? <p className="ui-muted" style={{ color: 'var(--sem-warn)' }}>没有存入；检查本地服务或稍后重试。</p> : null}
    </BlockFrame>
  )
}

function MistakeSetBlock({ block }) {
  return (
    <BlockFrame type="mistake_set" title={block.title || '错题集'} caption={block.caption} evidence={block.evidence}>
      <div className="ui-mistake-set">
        {(block.items || []).map((item, index) => (
          <div className="ui-mistake-row" key={index}>
            <div className="ui-mistake-wrong">错答：{item.wrong}</div>
            <div className="ui-mistake-right">改正：{item.right}</div>
            <div className="ui-mistake-why">为什么：{item.why}</div>
          </div>
        ))}
      </div>
    </BlockFrame>
  )
}

function FlashcardsBlock({ block, onSave }) {
  const [revealed, setRevealed] = useState(() => new Set())
  const [status, setStatus] = useState('idle')
  const items = Array.isArray(block.items) ? block.items : []
  const save = async () => {
    if (!onSave || status === 'loading' || status === 'done') return
    setStatus('loading')
    try {
      await onSave(items)
      setStatus('done')
    } catch {
      setStatus('error')
    }
  }
  return (
    <BlockFrame type="flashcards" title={block.title || '闪卡'} caption={block.caption} evidence={block.evidence}>
      <div className="ui-flashcards">
        {(block.items || []).map((item, index) => {
          const open = revealed.has(index)
          return (
            <button
              key={index}
              type="button"
              className={`ui-flashcard${open ? ' is-open' : ''}`}
              onClick={() => {
                const next = new Set(revealed)
                if (open) next.delete(index)
                else next.add(index)
                setRevealed(next)
              }}
              aria-expanded={open}
            >
              <span className="ui-flashcard-q">{index + 1}. {item.q}</span>
              <span className="ui-flashcard-a">{open ? item.a : '点一下看答案'}</span>
            </button>
          )
        })}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {onSave ? (
          <Btn size="sm" variant={status === 'done' ? 'ghost' : 'primary'} onClick={save} disabled={status === 'loading' || status === 'done'}>
            {status === 'loading' ? '存入中…' : status === 'done' ? '已存入闪卡' : '存入我的闪卡'}
          </Btn>
        ) : null}
        <span className="ui-muted">先默读正面，点开对答案；能合上再答对的卡，才是真的记住了。</span>
      </div>
      {status === 'error' ? <p className="ui-muted" style={{ color: 'var(--sem-warn)' }}>没有存入；检查本地服务或稍后重试。</p> : null}
    </BlockFrame>
  )
}

function OnePageBlock({ block }) {
  return (
    <BlockFrame type="one_page" title={block.title || '一页小结'} caption={block.caption} evidence={block.evidence}>
      <Markdown text={block.md} />
    </BlockFrame>
  )
}

function LabLibraryBlock({ block, onEvent }) {
  return (
    <div className="ui-block ui-block-lab-library" style={{ padding: 0, border: 0, background: 'transparent', boxShadow: 'none' }}>
      <ExperimentLibrary
        title={block.title || '实验库：先挑一个动手'}
        prompt={block.prompt}
        selected={block.selected}
        onEvent={(name, payload) => onEvent?.('lab-library', { name, payload, block })}
      />
    </div>
  )
}

const PLAN_KIND_LABELS = {
  practice: '强制练习',
  homework: '课后作业',
  recitation: '背诵',
  review: '复习',
  todo: '任务',
  assignment: '作业',
}

function PlanTasksBlock({ block, onEvent }) {
  const { plan } = useApp()
  const [status, setStatus] = useState('idle')
  const [message, setMessage] = useState('')
  const items = block.items || []
  const planItems = useMemo(() => items.map((item) => (item.kind === 'homework'
    ? { kind: 'assignment', title: item.title, course: item.course, due: item.due, status: 'todo', note: `${item.start || ''} 开始 · 约 ${item.minutes} 分钟` }
    : { kind: 'todo', text: `${item.title}${item.start ? `（${item.start} · ${item.minutes} 分钟）` : ''}`, due: item.due })), [items])

  const addToPlan = async () => {
    setStatus('loading')
    setMessage('')
    try {
      const result = await importPlanApi(planItems, plan?.revision)
      const imported = result?.imported || {}
      const count = Number(imported.todos || 0) + Number(imported.assignments || 0)
      setStatus('done')
      setMessage(`已加入计划：${count || items.length} 项；可在「计划」里按时间执行。`)
      onEvent?.('plan-tasks', { action: 'import', count, block })
    } catch (error) {
      setStatus('error')
      setMessage(error?.message || '加入计划失败；本地服务未启动时可先手动记下截止时间。')
    }
  }

  return (
    <BlockFrame type="plan_tasks" title={block.title || '严格老师：强制作业与日程'} caption={block.note} evidence={block.evidence}>
      <div className="ui-plan-tasks">
        {items.map((item, index) => (
          <div className={`ui-plan-task is-${item.kind}`} key={index}>
            <div className="ui-plan-task-when">
              <span>{item.due || '今天'}</span>
              {item.start ? <b>{item.start}</b> : null}
            </div>
            <div className="ui-plan-task-body">
              <div className="ui-plan-task-kind">{PLAN_KIND_LABELS[item.kind] || '任务'} · {item.minutes} 分钟</div>
              <div className="ui-plan-task-title">{item.title}</div>
              {item.course || item.note ? <div className="ui-plan-task-note">{[item.course, item.note].filter(Boolean).join(' · ')}</div> : null}
            </div>
          </div>
        ))}
      </div>
      <div className="ui-plan-actions">
        <Btn size="sm" variant="primary" onClick={addToPlan} disabled={status === 'loading' || status === 'done'}>
          {status === 'loading' ? '正在加入…' : status === 'done' ? '已加入计划' : '加入我的计划'}
        </Btn>
        <span className="ui-muted">用现有 /api/plan/import 写入，不新增路由。</span>
      </div>
      {message ? <p className={status === 'error' ? 'ui-plan-error' : 'ui-plan-ok'}>{message}</p> : null}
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
    case 'figure': return <ZoomFrame label={block.title || '图表'}><FigureBlock block={block} /></ZoomFrame>
    case 'svg': return <ZoomFrame label={block.title || '示意图'}><SvgBlock block={block} /></ZoomFrame>
    case 'icon': return <IconBlock block={block} />
    case 'diagram': return <DiagramBlock block={block} />
    case 'plot': return <PlotBlock block={block} />
    case 'plot3d': return <PlotBlock block={block} />
    case 'code': return <CodeBlock block={block} onEvent={onEvent} />
    case 'image': return <ZoomFrame label={block.title || block.alt || '图片'}><ImageBlock block={block} /></ZoomFrame>
    case 'sim':
      if (block.engine === 'model') return <SimModelBlock block={block} />
      return <SimBlock block={block} onEvent={onEvent} />
    case 'game': return <GameBlock block={block} />
    case 'quiz': return <QuizBlock block={block} onQuiz={onQuiz} />
    case 'diagnostic': return <QuizBlock block={block} onQuiz={onQuiz} frameType="diagnostic" lead="先测一下：不要求全对，只用来决定怎么讲。" />
    case 'post_check': return <QuizBlock block={block} onQuiz={onQuiz} frameType="post_check" lead="后测：不看提示，再做一次。" />
    case 'steps': return <StepsBlock block={block} />
    case 'compare': return <CompareBlock block={block} />
    case 'video': return <VideoBlock block={block} />
    case 'video_suggestion': return <VideoSuggestionBlock block={block} />
    case 'review_note': return <ReviewNoteBlock block={block} onSave={onSaveNote} />
    case 'mistake_set': return <MistakeSetBlock block={block} />
    case 'flashcards': return <FlashcardsBlock block={block} onSave={onSaveCards} />
    case 'one_page': return <OnePageBlock block={block} />
    case 'lab_library': return <LabLibraryBlock block={block} onEvent={onEvent} />
    case 'plan_tasks': return <PlanTasksBlock block={block} onEvent={onEvent} />
    default: return <UnknownBlock block={block} />
  }
}

export default function UiDocument({ doc, onQuiz, onEvent, docKey, onSaveCards, onSaveNote, onRegenerateBlock, onOpenEvidence }) {
  const [segment, setSegment] = useState(0)
  // 排版与内容契约由注册表统一执行：模型看到的规则、校验的规则、渲染的规则是同一份。
  const blocks = enforceRegistry(doc && Array.isArray(doc.blocks) ? doc.blocks : []).blocks
  const lessonMeta = doc?.meta?.lesson || {}
  const segmentSize = Math.max(4, Math.min(12, Number(lessonMeta.segmentSize) || 8))
  const longDoc = lessonMeta.longForm === true || blocks.length > 10
  const totalSegments = longDoc ? Math.ceil(blocks.length / segmentSize) : 1
  const safeSegment = Math.min(segment, Math.max(0, totalSegments - 1))

  useEffect(() => {
    setSegment(0)
  }, [docKey ?? doc])

  if (!doc || !Array.isArray(doc.blocks)) return null
  const fallback = doc.meta?.fallbackText || ''
  const start = longDoc ? safeSegment * segmentSize : 0
  const shown = longDoc ? blocks.slice(start, start + segmentSize) : blocks
  const isLast = !longDoc || safeSegment >= totalSegments - 1
  const go = (next) => {
    setSegment(Math.max(0, Math.min(totalSegments - 1, next)))
  }

  return (
    <div className="ui-document" style={{ marginTop: 8 }}>
      {longDoc ? (
        <div className="ui-document-segments" role="navigation" aria-label="课程分段">
          <div className="ui-document-segment-info">
            <span className="ui-document-segment-kicker">课程分段</span>
            <b>第 {safeSegment + 1} / {totalSegments} 段</b>
            <span className="ui-muted">本段 {shown.length} 块 · 共 {blocks.length} 块，避免一次性渲染卡住</span>
          </div>
          <div className="ui-document-segment-actions">
            <Btn size="sm" onClick={() => go(safeSegment - 1)} disabled={safeSegment <= 0}>上一段</Btn>
            <Btn size="sm" variant="primary" onClick={() => go(safeSegment + 1)} disabled={isLast}>下一段</Btn>
          </div>
        </div>
      ) : null}
      {shown.map((block, index) => (
        <div className="ui-block-shell" key={`${start + index}-${block.type}-${block.title || ''}`}>
          {onOpenEvidence || onRegenerateBlock ? (
            <div className="ui-block-actions">
              {onOpenEvidence ? (
                <button type="button" onClick={() => onOpenEvidence(block, start + index)} aria-label="看这一块的证据链">
                  <ShieldCheck size={12} aria-hidden="true" />看证据
                </button>
              ) : null}
              {onRegenerateBlock ? (
                <button type="button" onClick={() => onRegenerateBlock(block, start + index)} aria-label="只重生成这一块">
                  <RefreshCw size={12} aria-hidden="true" />重生成这一块
                </button>
              ) : null}
            </div>
          ) : null}
          <BlockBoundary
            type={block.type}
            fallback={block.caption || block.title || block.md || fallback}
          >
            {renderBlock(block, { onQuiz, onEvent })}
          </BlockBoundary>
        </div>
      ))}
      {longDoc ? (
        <div className="ui-document-segments is-bottom">
          <span className="ui-muted">看完这一段再继续；当前 {safeSegment + 1} / {totalSegments}</span>
          <div className="ui-document-segment-actions">
            <Btn size="sm" onClick={() => go(safeSegment - 1)} disabled={safeSegment <= 0}>上一段</Btn>
            <Btn size="sm" variant="primary" onClick={() => go(safeSegment + 1)} disabled={isLast}>下一段</Btn>
          </div>
        </div>
      ) : null}
      {fallback && isLast ? (
        <details className="ui-doc-fallback">
          <summary>文字版说明</summary>
          <Markdown text={fallback} />
        </details>
      ) : null}
    </div>
  )
}