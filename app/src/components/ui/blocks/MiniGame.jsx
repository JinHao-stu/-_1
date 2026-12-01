import React, { useEffect, useMemo, useRef, useState } from 'react'
import { MathText } from '../../../lib/math.jsx'
import { Btn, EmptyState } from '../ui.jsx'
import SandboxFrame from '../../labs/SandboxFrame.jsx'
import { getGame, getGameHtml } from '../../labs/games/index.js'
import { plinkoTrial, diceMeanTrial, mulberry32, hashSeed, DICE_THEORY } from '../../../lib/stat-games.js'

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
    // 字体加载完成、面板展开、页面滚动都会改变条目位置；只看 window.resize 会连线漂移。
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    if (observer && containerRef.current) observer.observe(containerRef.current)
    if (typeof document !== 'undefined') document.fonts?.ready?.then?.(measure).catch(() => {})
    const scrollParent = containerRef.current?.closest('.chat-scroll, .ui-scroll, main') || window
    scrollParent.addEventListener?.('scroll', measure, { passive: true })
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
      scrollParent.removeEventListener?.('scroll', measure)
    }
  }, [links])

  const reset = () => {
    clearTimeout(timer.current)
    setSelected(null)
    setLinks([])
    setLines([])
    setWrong(null)
    setAttempts(0)
    // 重开时清空引用：否则旧 DOM 尺寸还会被拿来画线。
    leftRefs.current = []
    rightRefs.current = []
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

// ------------------------------------------------------------------
// 6. 弹球板（plinko）：小球随机下落，叠加成钟形（直观中心极限定理）
// ------------------------------------------------------------------
function PlinkoGame({ block }) {
  const [n, setN] = useState(Math.max(2, Math.min(16, Number(block.n) || 8)))
  const [ballCount, setBallCount] = useState(Math.max(50, Math.min(2000, Number(block.ballCount) || 600)))
  const [distribution, setDistribution] = useState(block.distribution === 'skewed' ? 'skewed' : 'uniform')
  const [nonce, setNonce] = useState(0)
  const [challenge, setChallenge] = useState(() => ({ score: 0, drops: 0, hits: 0, best: 0, finished: false, last: null }))

  const trial = useMemo(() => {
    const random = mulberry32(hashSeed(`plinko:${JSON.stringify({ n, ballCount, distribution })}:${nonce}`))
    return plinkoTrial({ ballCount, n, distribution, random })
  }, [n, ballCount, distribution, nonce])

  const { slots } = trial
  const rows = n
  const slotW = 40
  const boardW = Math.max(240, (rows + 1) * slotW)
  const pegArea = 150
  const barArea = 110
  const boardH = pegArea + barArea
  const top = 26
  const maxCount = Math.max(1, ...slots)
  const maxBar = barArea - 30
  const centerX = boardW / 2

  const pegs = []
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c <= r; c += 1) {
      pegs.push({
        x: centerX - (r * slotW) / 2 + c * slotW,
        y: top + (r * (pegArea - top - 18)) / Math.max(1, rows - 1 || 1),
      })
    }
  }

  // 目标槽随当前 n 与偏度派生：改滑块后目标必须跟着变，否则挑战与面板对不上。
  const target = Math.round(rows * (distribution === 'skewed' ? 0.62 : 0.5))

  const dropOne = () => {
    // 单颗球的真实随机路径：复用同一个 plinko 纯函数，保持与直方图一致。
    const one = plinkoTrial({ ballCount: 1, n: rows, distribution, random: Math.random })
    const slot = one.slots.findIndex((count) => count > 0)
    const distance = Math.abs(slot - target)
    const gain = distance === 0 ? 10 : distance === 1 ? 5 : 0
    setChallenge((prev) => {
      if (prev.finished || prev.drops >= 12) return prev
      const drops = prev.drops + 1
      const hits = prev.hits + (gain > 0 ? 1 : 0)
      const score = prev.score + gain
      return {
        ...prev,
        drops,
        hits,
        score,
        best: Math.max(prev.best, score),
        finished: drops >= 12,
        last: { slot, gain },
      }
    })
  }

  const resetChallenge = () => {
    setChallenge((prev) => ({ score: 0, drops: 0, hits: 0, best: prev.best, finished: false, last: null }))
  }

  return (
    <div className="ui-game">
      <GameBar stats={[
        { label: '小球', value: trial.total },
        { label: '钉层 n', value: rows },
        { label: '单层偏度', value: distribution === 'skewed' ? '偏右 62%' : '公平 50%' },
      ]} />
      <div className="ui-game-challenge">
        <div className="ui-game-challenge-head">
          <span className="ui-game-stat">挑战：把球送进目标槽 <b>{target}</b></span>
          <span className="ui-game-stat">得分 <b>{challenge.score}</b></span>
          <span className="ui-game-stat">剩余 <b>{Math.max(0, 12 - challenge.drops)}</b></span>
          <span className="ui-game-stat">最佳 <b>{challenge.best}</b></span>
        </div>
        <div className="ui-game-actions">
          <Btn size="sm" variant="primary" onClick={dropOne} disabled={challenge.finished}>{challenge.drops ? '再投一颗' : '开始投球挑战'}</Btn>
          <Btn size="sm" onClick={resetChallenge}>重开挑战</Btn>
        </div>
        {challenge.last ? (
          <p className="ui-muted">
            最近一颗落在槽 {challenge.last.slot}：
            {challenge.last.gain === 10 ? '正中目标 +10 分' : challenge.last.gain === 5 ? '相邻槽 +5 分' : '没命中，0 分'}。
            {challenge.finished ? ` 挑战结束，得分 ${challenge.score}；目标槽本身概率高，但单颗仍可能偏。` : ''}
          </p>
        ) : (
          <p className="ui-muted">先预测：目标槽在 {target}。投 12 颗球，能中几颗？</p>
        )}
      </div>
      <svg viewBox={`0 0 ${boardW} ${boardH}`} role="img" aria-label="弹球板：小球随机下落，底部槽位堆成钟形" className="ui-plinko-board">
        {pegs.map((peg, index) => (
          <circle key={`peg-${index}`} cx={peg.x} cy={peg.y} r={3} fill="var(--ink-3)" />
        ))}
        {slots.map((count, index) => {
          const x = centerX + (index - rows / 2) * slotW
          const h = (count / maxCount) * maxBar
          return (
            <g key={`slot-${index}`}>
              <rect
                x={x - slotW / 2 + 5}
                y={pegArea + (maxBar - h)}
                width={slotW - 10}
                height={h}
                rx={4}
                fill={index === target ? 'var(--accent-2)' : 'var(--accent)'}
                opacity={0.85}
              />
              <text x={x} y={pegArea + maxBar + 14} textAnchor="middle" fontSize={10} fill={index === target ? 'var(--accent-2)' : 'var(--ink-2)'}>{count}</text>
            </g>
          )
        })}
        <line x1={8} y1={pegArea + maxBar + 22} x2={boardW - 8} y2={pegArea + maxBar + 22} stroke="var(--line-strong)" strokeWidth={1} />
      </svg>
      <div className="ui-game-sliders">
        <label>钉子层数 n
          <input type="range" min={2} max={16} step={1} value={n} onChange={(event) => setN(Number(event.target.value))} />
          <b>{n}</b>
        </label>
        <label>小球数
          <input type="range" min={100} max={2000} step={50} value={ballCount} onChange={(event) => setBallCount(Number(event.target.value))} />
          <b>{ballCount}</b>
        </label>
      </div>
      <div className="ui-game-actions">
        <Btn size="sm" variant={distribution === 'uniform' ? 'primary' : 'ghost'} onClick={() => setDistribution('uniform')}>公平钉子</Btn>
        <Btn size="sm" variant={distribution === 'skewed' ? 'primary' : 'ghost'} onClick={() => setDistribution('skewed')}>偏右钉子</Btn>
        <Btn size="sm" onClick={() => setNonce((value) => value + 1)}>换一批小球</Btn>
      </div>
      <p className="ui-muted">
        单层偏一点没关系（偏右钉子更明显）：层数 n 越多、小球越多，底部的堆形就越像一座钟——这就是中心极限定理用肉眼看的样子。
      </p>
      <div className="ui-game-result">中心大约在 {Math.round(rows * (distribution === 'skewed' ? 0.62 : 0.5))} / {rows} 的位置。拖大 n，看看钟形是不是出来了。</div>
    </div>
  )
}

// ------------------------------------------------------------------
// 7. 重骰子（dice_heavy）：一次掷 n 枚骰子取平均，右侧直方图收窄
// ------------------------------------------------------------------
function DiceHeavyGame({ block }) {
  const [dice, setDice] = useState(Math.max(1, Math.min(12, Number(block.dice) || 3)))
  const throws = Math.max(200, Math.min(2000, Number(block.throws) || 800))
  const [nonce, setNonce] = useState(0)

  const result = useMemo(() => {
    const random = mulberry32(hashSeed(`dice:${dice}:${throws}:${nonce}`))
    return diceMeanTrial({ dice, throws, random })
  }, [dice, throws, nonce])

  const { counts, bins } = result
  const maxCount = Math.max(1, ...counts)
  const totalW = 300
  const barH = 120
  const slotW = totalW / bins

  return (
    <div className="ui-game ui-dice-heavy" style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) minmax(260px, 1.2fr)', gap: 14, alignItems: 'start' }}>
      <div>
        <p className="ui-muted" style={{ marginBottom: 6 }}>一次掷 <b>{dice}</b> 枚骰子，取平均；拖大 n，右边的直方图会越来越窄。</p>
        <GameBar stats={[
          { label: '平均', value: result.mean },
          { label: '标准差', value: result.sd },
        ]} />
        <div className="ui-game-sliders">
          <label>一次掷几枚 n
            <input type="range" min={1} max={12} step={1} value={dice} onChange={(event) => setDice(Number(event.target.value))} />
            <b>{dice}</b>
          </label>
        </div>
        <div className="ui-game-actions">
          <Btn size="sm" variant="primary" onClick={() => setNonce((value) => value + 1)}>再掷一轮</Btn>
        </div>
        <p className="ui-muted">理论值：平均 3.5，标准差 √(35/12) ≈ {DICE_THEORY.sd}。n 越大，标准差越小（σ/√n 的感觉就出来了）。</p>
      </div>
      <svg viewBox={`0 0 ${totalW} ${barH + 34}`} role="img" aria-label="重骰子直方图" className="ui-dice-histogram">
        {counts.map((count, index) => {
          const h = (count / maxCount) * barH
          const x = index * slotW
          return (
            <g key={`bar-${index}`}>
              <rect x={x + 1} y={barH - h} width={slotW - 2} height={h} rx={2} fill="var(--accent)" opacity={0.8} />
            </g>
          )
        })}
        <line x1={0} y1={barH + 1} x2={totalW} y2={barH + 1} stroke="var(--line-strong)" strokeWidth={1} />
        <text x={0} y={barH + 16} fontSize={9} fill="var(--ink-3)">1</text>
        <text x={totalW / 2 - 4} y={barH + 16} fontSize={9} fill="var(--ink-3)" textAnchor="middle">3.5</text>
        <text x={totalW - 10} y={barH + 16} fontSize={9} fill="var(--ink-3)" textAnchor="end">6</text>
      </svg>
    </div>
  )
}

// ------------------------------------------------------------------
// 8. 沙箱 HTML 游戏（market_shop / mayor / plinko_challenge）
// 真实可玩：定价/预算/投球，有目标、分数与反馈。HTML 只来自内置目录，
// 模型只能选择游戏 id 与参数，不能注入脚本。
// ------------------------------------------------------------------
function SandboxGame({ block }) {
  const game = getGame(block.game)
  if (!game) {
    return <p className="ui-muted">这个沙箱游戏暂不可用：{block.game}</p>
  }
  const html = getGameHtml(game.id, {
    mode: block.mode || game.defaultMode,
    ballCount: block.ballCount,
    n: block.n,
    targetScore: block.targetScore,
  })
  return (
    <div className="ui-game-html">
      <div className="ui-game-html-head">
        <span className="ui-game-stat">沙箱 HTML</span>
        <span className="ui-game-stat">目标 <b>{game.concept}</b></span>
        <span className="ui-game-stat">allow-scripts · 无网络</span>
      </div>
      <SandboxFrame
        html={html}
        title={`沙箱小游戏：${game.title}`}
        onEvent={(name, payload) => {
          window.dispatchEvent(new CustomEvent('coisle:game-event', {
            detail: { game: game.id, name, payload },
          }))
        }}
      />
    </div>
  )
}

export default function MiniGame({ block }) {
  if (['market_shop', 'mayor', 'plinko_challenge', 'open_2048', 'open_hanoi', 'open_nim', 'open_life', 'math_defender'].includes(block.game)) {
    return <SandboxGame block={block} />
  }
  if (block.game === 'memory') return <MemoryGame block={block} />
  if (block.game === 'connect') return <ConnectGame block={block} />
  if (block.game === 'rush') return <RushGame block={block} />
  if (block.game === 'matching') return <MatchingGame block={block} />
  if (block.game === 'plinko') return <PlinkoGame block={block} />
  if (block.game === 'dice_heavy') return <DiceHeavyGame block={block} />
  if (block.game === 'ordering') return <OrderingGame block={block} />
  // sorting 与未知玩法没有实现，不能拿排序题冒充：明说并给出可玩的兜底。
  return (
    <EmptyState
      title={`暂不支持「${block.game || '未知'}」玩法`}
      desc="这一版没有画出这个互动，但下面的讲解与题目仍然有效；可以让它换成配对、连线或排序。"
    />
  )
}