import React, { useEffect, useMemo, useRef, useState } from 'react'
import { MathText } from '../../../lib/math.jsx'
import { Btn } from '../ui.jsx'

function hashSeed(value) {
  let hash = 2166136261
  const source = String(value ?? '')
  for (let index = 0; index < source.length; index += 1) {
    hash = Math.imul(hash ^ source.charCodeAt(index), 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle(list, seed) {
  const random = mulberry32(hashSeed(seed))
  const out = [...list]
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    ;[out[index], out[swap]] = [out[swap], out[index]]
  }
  return out
}

function GameBar({ stats = [] }) {
  return (
    <div className="ui-game-bar">
      {stats.map((stat) => (
        <span className="ui-game-stat" key={stat.label}>{stat.label} <b>{stat.value}</b></span>
      ))}
    </div>
  )
}

function Text({ value }) {
  return <MathText text={String(value ?? '')} />
}

// ------------------------------------------------------------------
// 1. 配对翻牌（memory）
// ------------------------------------------------------------------
function MemoryGame({ block }) {
  const items = block.items || []
  const cards = useMemo(() => {
    const raw = items.flatMap((item, pair) => [{ pair, text: item.a }, { pair, text: item.b }])
    return shuffle(raw, `memory:${JSON.stringify(items)}`).map((card, index) => ({ ...card, key: index }))
  }, [items])
  const [flipped, setFlipped] = useState([])
  const [matched, setMatched] = useState(() => new Set())
  const [moves, setMoves] = useState(0)
  const [wrong, setWrong] = useState(false)
  const lock = useRef(false)
  const timer = useRef(null)
  const total = items.length
  const done = total > 0 && matched.size === total

  useEffect(() => () => clearTimeout(timer.current), [])

  const reset = () => {
    clearTimeout(timer.current)
    lock.current = false
    setFlipped([])
    setMatched(new Set())
    setMoves(0)
    setWrong(false)
  }

  const flip = (index) => {
    if (lock.current || done) return
    if (matched.has(cards[index].pair) || flipped.includes(index)) return
    const next = [...flipped, index]
    setFlipped(next)
    if (next.length < 2) return
    lock.current = true
    setMoves((value) => value + 1)
    const [first, second] = next
    if (cards[first].pair === cards[second].pair) {
      const pair = cards[first].pair
      timer.current = setTimeout(() => {
        setMatched((previous) => new Set(previous).add(pair))
        setFlipped([])
        lock.current = false
      }, 380)
    } else {
      setWrong(true)
      timer.current = setTimeout(() => {
        setFlipped([])
        setWrong(false)
        lock.current = false
      }, 760)
    }
  }

  return (
    <div className="ui-game">
      <GameBar stats={[{ label: '已配对', value: `${matched.size}/${total}` }, { label: '翻牌次数', value: moves }]} />
      <div className="ui-game-board memory">
        {cards.map((card, index) => {
          const isMatched = matched.has(card.pair)
          const isUp = isMatched || flipped.includes(index)
          const classes = [
            'ui-game-card', 'is-memory',
            isUp ? 'is-down' : '',
            isMatched ? 'is-matched' : '',
            wrong && flipped.includes(index) ? 'is-wrong' : '',
          ].filter(Boolean).join(' ')
          return (
            <button
              key={card.key}
              type="button"
              className={classes}
              disabled={isMatched || done}
              onClick={() => flip(index)}
              aria-label={isUp ? card.text : `第 ${index + 1} 张未翻开的牌`}
            >
              {isUp ? <Text value={card.text} /> : '?'}
            </button>
          )
        })}
      </div>
      {done ? (
        <div className="ui-game-result">
          全部配对完成，共翻牌 {moves} 次。说一说：哪一对最容易记混？为什么？
        </div>
      ) : null}
      {done || moves ? (
        <div className="ui-game-actions">
          <Btn size="sm" onClick={reset}>重来</Btn>
        </div>
      ) : null}
    </div>
  )
}

// ------------------------------------------------------------------
// 2. 配对选择（matching）
// ------------------------------------------------------------------
function MatchingGame({ block }) {
  const items = block.items || []
  const rightItems = useMemo(
    () => shuffle(items.map((item, pair) => ({ ...item, pair })), `match:${JSON.stringify(items)}`),
    [items],
  )
  const [selected, setSelected] = useState(null)
  const [matched, setMatched] = useState(() => new Set())
  const [wrong, setWrong] = useState(null)
  const [attempts, setAttempts] = useState(0)
  const timer = useRef(null)
  const done = items.length > 0 && matched.size === items.length

  useEffect(() => () => clearTimeout(timer.current), [])

  const reset = () => {
    clearTimeout(timer.current)
    setSelected(null)
    setMatched(new Set())
    setWrong(null)
    setAttempts(0)
  }

  const pickRight = (pair) => {
    if (selected === null || matched.has(pair) || done) return
    setAttempts((value) => value + 1)
    if (selected === pair) {
      setMatched((previous) => new Set(previous).add(pair))
      setSelected(null)
    } else {
      setWrong(pair)
      timer.current = setTimeout(() => setWrong(null), 620)
      setSelected(null)
    }
  }

  return (
    <div className="ui-game">
      <GameBar stats={[{ label: '已配对', value: `${matched.size}/${items.length}` }, { label: '尝试', value: attempts }]} />
      <div className="ui-game-board pairs">
        <div className="ui-game-board">
          {items.map((item, index) => (
            <button
              key={`left-${index}`}
              type="button"
              className={`ui-game-card${selected === index ? ' is-selected' : ''}${matched.has(index) ? ' is-matched' : ''}`}
              disabled={matched.has(index) || done}
              onClick={() => setSelected(index)}
            >
              <Text value={item.a} />
            </button>
          ))}
        </div>
        <div className="ui-game-board">
          {rightItems.map((item) => (
            <button
              key={`right-${item.pair}`}
              type="button"
              className={`ui-game-card${matched.has(item.pair) ? ' is-matched' : ''}${wrong === item.pair ? ' is-wrong' : ''}`}
              disabled={matched.has(item.pair) || done}
              onClick={() => pickRight(item.pair)}
            >
              <Text value={item.b} />
            </button>
          ))}
        </div>
      </div>
      {done ? <div className="ui-game-result">全部配对完成，用了 {attempts} 次尝试。哪一对最难区分？</div> : null}
      {done || attempts ? <div className="ui-game-actions"><Btn size="sm" onClick={reset}>重来</Btn></div> : null}
    </div>
  )
}

// ------------------------------------------------------------------
// 3. 概念连线（connect）：SVG 画线
// ------------------------------------------------------------------
function ConnectGame({ block }) {
  const items = block.items || []
  const rightItems = useMemo(
    () => shuffle(items.map((item, pair) => ({ ...item, pair })), `connect:${JSON.stringify(items)}`),
    [items],
  )
  const [selected, setSelected] = useState(null)
  const [links, setLinks] = useState([])
  const [wrong, setWrong] = useState(null)
  const [attempts, setAttempts] = useState(0)
  const [lines, setLines] = useState([])
  const containerRef = useRef(null)
  const leftRefs = useRef([])
  const rightRefs = useRef([])
  const timer = useRef(null)
  const done = items.length > 0 && links.length === items.length

  useEffect(() => () => clearTimeout(timer.current), [])

  useEffect(() => {
    const measure = () => {
      const container = containerRef.current
      if (!container) return
      const base = container.getBoundingClientRect()
      const next = links.map((pair) => {
        const left = leftRefs.current[pair]?.getBoundingClientRect()
        const right = rightRefs.current[pair]?.getBoundingClientRect()
        if (!left || !right) return null
        return {
          pair,
          x1: left.right - base.left,
          y1: left.top + left.height / 2 - base.top,
          x2: right.left - base.left,
          y2: right.top + right.height / 2 - base.top,
        }
      }).filter(Boolean)
      setLines(next)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [links])

  const reset = () => {
    clearTimeout(timer.current)
    setSelected(null)
    setLinks([])
    setLines([])
    setWrong(null)
    setAttempts(0)
  }

  const pickRight = (pair) => {
    if (selected === null || links.includes(pair) || done) return
    setAttempts((value) => value + 1)
    if (selected === pair) {
      setLinks((previous) => [...previous, pair])
      setSelected(null)
    } else {
      setWrong(pair)
      timer.current = setTimeout(() => setWrong(null), 620)
      setSelected(null)
    }
  }

  return (
    <div className="ui-game">
      <GameBar stats={[{ label: '已连对', value: `${links.length}/${items.length}` }, { label: '尝试', value: attempts }]} />
      <div className="ui-game-connect" ref={containerRef}>
        <svg className="ui-game-connect-lines" aria-hidden="true">
          {lines.map((line) => (
            <line key={line.pair} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
          ))}
        </svg>
        <div className="ui-game-board pairs" style={{ position: 'relative', zIndex: 1 }}>
          <div className="ui-game-board">
            {items.map((item, index) => (
              <button
                key={`left-${index}`}
                type="button"
                ref={(element) => { leftRefs.current[index] = element }}
                className={`ui-game-card${selected === index ? ' is-selected' : ''}${links.includes(index) ? ' is-matched' : ''}`}
                disabled={links.includes(index) || done}
                onClick={() => setSelected(index)}
              >
                <Text value={item.a} />
              </button>
            ))}
          </div>
          <div className="ui-game-board">
            {rightItems.map((item) => (
              <button
                key={`right-${item.pair}`}
                type="button"
                ref={(element) => { rightRefs.current[item.pair] = element }}
                className={`ui-game-card${links.includes(item.pair) ? ' is-matched' : ''}${wrong === item.pair ? ' is-wrong' : ''}`}
                disabled={links.includes(item.pair) || done}
                onClick={() => pickRight(item.pair)}
              >
                <Text value={item.b} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="ui-muted">先点左边的概念，再点右边对应的解释；连对的会画上一条线。</p>
      {done ? <div className="ui-game-result">全部连对，用了 {attempts} 次尝试。说说你的判断依据。</div> : null}
      {done || attempts ? <div className="ui-game-actions"><Btn size="sm" onClick={reset}>重来</Btn></div> : null}
    </div>
  )
}

// ------------------------------------------------------------------
// 4. 排序（ordering / sorting）
// ------------------------------------------------------------------
function OrderingGame({ block }) {
  const items = block.items || []
  const [nonce, setNonce] = useState(0)
  const shuffled = useMemo(
    () => shuffle(items.map((item, index) => ({ ...item, order: index })), `order:${JSON.stringify(items)}:${nonce}`),
    [items, nonce],
  )
  const [picked, setPicked] = useState([])
  const done = items.length > 0 && picked.length === items.length
  const correctCount = picked.filter((value, index) => value === index).length

  const reset = () => {
    setPicked([])
    setNonce((value) => value + 1)
  }

  return (
    <div className="ui-game">
      <GameBar stats={[{ label: '已选', value: `${picked.length}/${items.length}` }]} />
      <div className="ui-game-board ordering">
        {shuffled.map((item) => {
          const position = picked.indexOf(item.order)
          const isPicked = position >= 0
          return (
            <button
              key={`${item.order}-${item.a}`}
              type="button"
              className={`ui-game-card${isPicked ? ' is-selected' : ''}`}
              disabled={isPicked || done}
              onClick={() => setPicked((previous) => [...previous, item.order])}
              aria-label={`${item.a}${isPicked ? `，已排第 ${position + 1}` : ''}`}
            >
              {isPicked ? <span className="ui-game-order">{position + 1}</span> : null}
              <Text value={item.a} />
              {item.b ? <span className="ui-muted"> → <Text value={item.b} /></span> : null}
            </button>
          )
        })}
      </div>
      <p className="ui-muted">按正确顺序依次点击；选完会自动判分。</p>
      {done ? (
        <div className="ui-game-result">
          {correctCount === items.length
            ? `顺序完全正确。说说每一步为什么必须排在这里。`
            : `有 ${correctCount}/${items.length} 个位置正确。再想一步：哪两个顺序最容易颠倒？`}
        </div>
      ) : null}
      {done || picked.length ? <div className="ui-game-actions"><Btn size="sm" onClick={reset}>重来</Btn></div> : null}
    </div>
  )
}

// ------------------------------------------------------------------
// 5. 限时选择闯关（rush）
// ------------------------------------------------------------------
function RushGame({ block }) {
  const questions = block.questions || []
  const timeLimit = Math.max(5, Number(block.timeLimitSec) || 20)
  const [status, setStatus] = useState('ready')
  const [index, setIndex] = useState(0)
  const [score, setScore] = useState(0)
  const [lives, setLives] = useState(block.lives || 3)
  const [timeLeft, setTimeLeft] = useState(timeLimit)
  const [chosen, setChosen] = useState(null)
  const [notice, setNotice] = useState('')
  const advance = useRef(null)
  const question = questions[index]

  useEffect(() => () => clearTimeout(advance.current), [])

  const start = () => {
    clearTimeout(advance.current)
    setStatus('playing')
    setIndex(0)
    setScore(0)
    setLives(block.lives || 3)
    setTimeLeft(timeLimit)
    setChosen(null)
    setNotice('')
  }

  const answer = (optionIndex) => {
    if (status !== 'playing' || chosen !== null || !question) return
    const correct = optionIndex >= 0 && question.options[optionIndex]?.correct === true
    const nextLives = correct ? lives : lives - 1
    if (correct) setScore((value) => value + 10)
    else setLives(nextLives)
    setChosen(optionIndex >= 0 ? optionIndex : 'timeout')
    setNotice(correct ? '答对了' : optionIndex < 0 ? '时间到' : '答错了')
    advance.current = setTimeout(() => {
      if (index + 1 >= questions.length) {
        setStatus('done')
      } else if (nextLives <= 0) {
        setStatus('over')
      } else {
        setIndex((value) => value + 1)
        setChosen(null)
        setNotice('')
        setTimeLeft(timeLimit)
      }
    }, 820)
  }

  useEffect(() => {
    if (status !== 'playing' || chosen !== null) return undefined
    if (timeLeft <= 0) {
      answer(-1)
      return undefined
    }
    const timer = setTimeout(() => setTimeLeft((value) => value - 1), 1000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, timeLeft, chosen, index])

  if (!questions.length) return null

  if (status === 'ready') {
    return (
      <div className="ui-game">
        <p className="ui-muted">
          {questions.length} 道题，每题 {timeLimit} 秒，{block.lives || 3} 条命。答对 +10 分。
        </p>
        <div className="ui-game-actions"><Btn size="sm" variant="primary" onClick={start}>开始闯关</Btn></div>
      </div>
    )
  }

  if (status === 'done' || status === 'over') {
    return (
      <div className="ui-game">
        <div className="ui-game-result">
          {status === 'done' ? '闯关完成！' : '生命值用完了。'}
          得分 {score}，答对 {Math.round(score / 10)}/{questions.length} 题。
          {status === 'over' && question?.feedback ? ` 提示：${question.feedback}` : ''}
        </div>
        <div className="ui-game-actions"><Btn size="sm" variant="primary" onClick={start}>再来一局</Btn></div>
      </div>
    )
  }

  return (
    <div className="ui-game">
      <GameBar stats={[
        { label: '第', value: `${index + 1}/${questions.length}` },
        { label: '得分', value: score },
        { label: '生命', value: `${Math.max(0, lives)}` },
        { label: '剩余', value: `${Math.max(0, timeLeft)}s` },
      ]} />
      <div className="ui-game-timer" aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(100, (timeLeft / timeLimit) * 100))}%` }} />
      </div>
      <div className="ui-game-rush-question"><Text value={question.question} /></div>
      <div className="ui-game-rush-options">
        {question.options.map((option, optionIndex) => {
          const isChosen = chosen === optionIndex
          const reveal = chosen !== null
          const classes = [
            'ui-game-card',
            reveal && option.correct ? 'is-correct' : '',
            reveal && isChosen && !option.correct ? 'is-wrong' : '',
          ].filter(Boolean).join(' ')
          return (
            <button
              key={optionIndex}
              type="button"
              className={classes}
              disabled={reveal}
              onClick={() => answer(optionIndex)}
            >
              <Text value={option.text} />
            </button>
          )
        })}
      </div>
      {notice ? <p className="ui-muted">{notice}{question.feedback ? ` · ${question.feedback}` : ''}</p> : null}
    </div>
  )
}

export default function MiniGame({ block }) {
  if (block.game === 'memory') return <MemoryGame block={block} />
  if (block.game === 'connect') return <ConnectGame block={block} />
  if (block.game === 'rush') return <RushGame block={block} />
  if (block.game === 'matching') return <MatchingGame block={block} />
  return <OrderingGame block={block} />
}