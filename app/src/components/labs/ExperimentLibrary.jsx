import React, { useMemo, useState } from 'react'
import './labs.css'
import LabCard from './LabCard.jsx'
import SandboxFrame from './SandboxFrame.jsx'
import { listBuiltinLabs } from './registry.js'
import { getGame, getGameHtml, listGames } from './games/index.js'

// ============================================================
// ExperimentLibrary · 「实验库」入口卡
//
// 新用户第一次看到课程时，不需要知道提示词怎么写：
// 这里直接列出内置实验 + 真实 HTML 小游戏，点一下就能试玩。
// 也可由 coisle.ui/v1 的 lab_library 块渲染。
// ============================================================

const EXPERIMENT_CONCEPTS = {
  clt: '统计 · 抽样分布',
  regression: '统计 · 拟合与残差',
  bayes: '概率 · 先验与后验',
  projectile: '物理 · 轨迹',
}

function classNames(...values) {
  return values.filter(Boolean).join(' ')
}

export default function ExperimentLibrary({
  title = '实验库：先挑一个动手',
  prompt = '选一个实验，先预测、再拖滑块、最后完成一个小挑战；每个都能直接试玩。',
  selected = '',
  onEvent,
  className = '',
}) {
  const labs = useMemo(() => listBuiltinLabs(), [])
  const games = useMemo(() => listGames(), [])
  const initial = useMemo(() => {
    if (selected && getGame(selected)) return { kind: 'game', id: selected }
    if (selected && labs.some((lab) => lab.id === selected)) return { kind: 'lab', id: selected }
    return { kind: 'lab', id: labs[0]?.id || '' }
  }, [selected, labs, games])
  const [active, setActive] = useState(initial)
  const activeLab = active.kind === 'lab' ? labs.find((lab) => lab.id === active.id) : null
  const activeGame = active.kind === 'game' ? getGame(active.id) : null

  return (
    <section className={classNames('lab-library', className)} aria-label="实验库">
      <header className="lab-library-head">
        <div>
          <div className="lab-card-eyebrow">
            <span className="lab-live-dot" aria-hidden="true" />
            COISLE LAB LIBRARY
            <span className="lab-card-sep" aria-hidden="true">/</span>
            {labs.length + games.length} 个可玩实验
          </div>
          <h3 className="lab-card-title serif-display">{title}</h3>
          <p className="lab-card-subtitle">{prompt}</p>
        </div>
        <div className="lab-card-badges" aria-hidden="true">
          <span className="lab-badge is-accent">一键试玩</span>
          <span className="lab-badge is-soft">预测 → 操作 → 观察 → 挑战</span>
        </div>
      </header>

      <div className="lab-library-grid" role="list">
        {labs.map((lab) => (
          <button
            key={lab.id}
            type="button"
            role="listitem"
            className={classNames('lab-library-item', active.kind === 'lab' && active.id === lab.id && 'is-active')}
            onClick={() => setActive({ kind: 'lab', id: lab.id })}
            aria-pressed={active.kind === 'lab' && active.id === lab.id}
          >
            <span className="lab-library-kind">实验 · {EXPERIMENT_CONCEPTS[lab.id] || '可调参数'}</span>
            <strong>{lab.title}</strong>
            <span className="lab-library-desc">{lab.subtitle}</span>
            <span className="lab-library-cta">{active.kind === 'lab' && active.id === lab.id ? '正在试玩' : '试玩 →'}</span>
          </button>
        ))}
        {games.map((game) => (
          <button
            key={game.id}
            type="button"
            role="listitem"
            className={classNames('lab-library-item', 'is-game', active.kind === 'game' && active.id === game.id && 'is-active')}
            onClick={() => setActive({ kind: 'game', id: game.id })}
            aria-pressed={active.kind === 'game' && active.id === game.id}
          >
            <span className="lab-library-kind">{game.openSource ? '开源素材 · ' : '游戏 · '}{game.concept}</span>
            <strong>{game.title}</strong>
            <span className="lab-library-desc">{game.subtitle}</span>
            {game.openSource ? <span className="lab-library-license">{game.license} · {game.author.split('；')[0]}</span> : null}
            <span className="lab-library-cta">{active.kind === 'game' && active.id === game.id ? '正在试玩' : '试玩 →'}</span>
          </button>
        ))}
      </div>

      <div className="lab-library-stage">
        {activeLab ? (
          <LabCard
            spec={activeLab}
            defaultOpen
            onEvent={(name, payload) => onEvent?.(name, { ...payload, labId: activeLab.id })}
          />
        ) : null}
        {activeGame ? (
          <div className="lab-library-game">
            <div className="lab-library-game-head">
              <span className="lab-badge is-accent">沙箱 HTML</span>
              <span className="lab-badge">allow-scripts · 无网络</span>
              {activeGame.openSource ? <span className="lab-badge">{activeGame.license}</span> : null}
            </div>
            {activeGame.openSource ? (
              <div className="lab-library-source">
                <span>开源素材 · {activeGame.author}</span>
                <a href={activeGame.source} target="_blank" rel="noreferrer">来源</a>
                <em>{activeGame.why}</em>
              </div>
            ) : null}
            <SandboxFrame
              html={getGameHtml(activeGame.id, { mode: activeGame.defaultMode })}
              title={`沙箱小游戏：${activeGame.title}`}
              onEvent={(name, payload) => onEvent?.(name, { ...payload, gameId: activeGame.id })}
            />
          </div>
        ) : null}
      </div>
    </section>
  )
}