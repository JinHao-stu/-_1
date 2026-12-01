import React, { useEffect, useMemo, useState } from 'react'
import { Brain, RefreshCw, Target } from 'lucide-react'
import { Btn, EmptyState, SectionLabel, Spinner, Tag } from './ui/ui.jsx'
import { getTwin, patchTwinApi, recomputeTwin } from '../lib/api.js'
import { useApp } from '../lib/app-context.jsx'

const PACE_LABELS = { slow: '慢一点', normal: '正常', fast: '快一点' }

function pct(value) {
  return `${Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 100)}%`
}

export default function TwinPanel() {
  const { plan, cards, runs } = useApp()
  const [twin, setTwin] = useState(null)
  const [status, setStatus] = useState('loading')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    try {
      const data = await getTwin()
      setTwin(data.twin)
      setStatus('ready')
    } catch {
      setStatus('error')
    }
  }

  useEffect(() => { load() }, [])

  // 服务端画像还没算出来时，先用本机已有的掌握度投影，避免整块像“死”的。
  const localConcepts = useMemo(() => (
    (Array.isArray(plan?.mastery?.concepts) ? plan.mastery.concepts : [])
      .filter((concept) => concept && (concept.name || concept.id))
      .map((concept) => ({
        id: String(concept.name || concept.id),
        pKnown: Number(concept.mastery) || 0,
        evidence: Number(concept.attempts) || 0,
        misconceptions: {},
        dismissed: [],
        local: true,
      }))
      .filter((concept) => concept.evidence > 0)
      .sort((a, b) => a.pKnown - b.pKnown)
      .slice(0, 8)
  ), [plan?.mastery?.concepts])

  const serverConcepts = useMemo(() => {
    const list = Object.entries(twin?.concepts || {}).map(([id, value]) => ({ id, ...value }))
    return list.sort((a, b) => a.pKnown - b.pKnown).slice(0, 8)
  }, [twin])
  const concepts = serverConcepts.length ? serverConcepts : localConcepts
  const usingLocal = !serverConcepts.length && localConcepts.length > 0
  const reviewCount = Array.isArray(cards?.reviews) ? cards.reviews.length : 0
  const runCount = Array.isArray(runs) ? runs.length : 0

  const misconceptions = useMemo(() => (
    Object.entries(twin?.misconceptions || {})
      .filter(([, value]) => Number(value?.count) > 0)
      .map(([code, value]) => ({ code, ...value }))
      .sort((a, b) => b.count - a.count)
  ), [twin])

  const calibration = twin?.calibration?.summary || { status: 'empty', n: 0 }

  const patch = async (body) => {
    setBusy(true)
    try {
      const data = await patchTwinApi(body)
      setTwin(data.twin)
    } catch { /* 保留旧状态 */ } finally { setBusy(false) }
  }

  const recompute = async () => {
    setBusy(true)
    try {
      const data = await recomputeTwin()
      setTwin(data.twin)
    } catch { /* ignore */ } finally { setBusy(false) }
  }

  if (status === 'loading') {
    return <div style={{ padding: 20, display: 'flex', gap: 10, alignItems: 'center' }}><Spinner /><span className="ui-muted">正在读取学习者画像…</span></div>
  }
  if (status === 'error' && !localConcepts.length) {
    return <div style={{ padding: 20 }}><span className="ui-muted">画像暂时读不到（不影响学习）；做几道题后会先用本机记录生成。</span></div>
  }

  return (
    <section style={{ marginTop: 16, padding: '20px 22px', background: 'var(--bg-1)', border: '1px solid var(--line)', borderRadius: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Brain size={16} />
        <SectionLabel>学习者画像 · TWIN</SectionLabel>
        <span className="ui-muted" style={{ fontSize: 12 }}>{usingLocal ? '本机投影 · 服务端画像还在攒证据' : '每条结论都能追溯证据，也可以纠正'}</span>
        <span style={{ flex: 1 }} />
        <Btn size="sm" variant="ghost" icon={<RefreshCw size={12} />} onClick={recompute} disabled={busy}>重新计算</Btn>
      </div>

      {!concepts.length ? (
        <div style={{ maxWidth: 460, margin: '6px auto 4px', padding: '8px 0' }}>
          <EmptyState
            icon={<Target size={20} />}
            title="画像还是空的"
            desc="做几道题、复习几张卡之后，这里会长出你的掌握度、误解与校准。"
            actions={<Btn size="sm" onClick={recompute} disabled={busy}>从现有记录生成</Btn>}
          />
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 18, marginTop: 14 }}>
          <div>
            <div className="ui-mono" style={{ fontSize: 11, opacity: 0.6, marginBottom: 8 }}>MASTERY · 最薄弱在前{usingLocal ? ' · 本机' : ''}</div>
            {concepts.map((concept) => (
              <div key={concept.id} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span title={concept.id}>{concept.id.length > 28 ? `${concept.id.slice(0, 28)}…` : concept.id}</span>
                  <span className="ui-muted">{pct(concept.pKnown)} · {concept.evidence} 次证据</span>
                </div>
                <div style={{ height: 6, background: 'var(--bg-2)', borderRadius: 6, marginTop: 4, overflow: 'hidden' }}>
                  <div style={{ width: pct(concept.pKnown), height: '100%', background: 'var(--accent)' }} />
                </div>
                {Object.entries(concept.misconceptions || {}).filter(([code]) => !(concept.dismissed || []).includes(code)).map(([code, count]) => (
                  <span key={code} style={{ marginRight: 6 }}><Tag>{code} ×{count}</Tag></span>
                ))}
              </div>
            ))}
          </div>

          <div>
            <div className="ui-mono" style={{ fontSize: 11, opacity: 0.6, marginBottom: 8 }}>CALIBRATION · 你估得准吗</div>
            {calibration.status === 'ok' ? (
              <p className="ui-muted" style={{ lineHeight: 1.7 }}>
                平均信心 {pct(calibration.meanConfidence)} · 实际正确 {pct(calibration.accuracy)} · Brier {calibration.brier}
                <br />差距越大，越说明「感觉会了」和「真的会了」不一致。
              </p>
            ) : (
              <p className="ui-muted" style={{ lineHeight: 1.7 }}>
                证据不足（{calibration.n || 0}/20）。每次作答前选一个信心，攒够 20 次才显示校准。
              </p>
            )}

            <div className="ui-mono" style={{ fontSize: 11, opacity: 0.6, margin: '14px 0 8px' }}>MISCONCEPTIONS · 常见误解</div>
            {misconceptions.length ? misconceptions.map((item) => (
              <div key={item.code} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 12.5 }}>
                <Tag>{item.code} ×{item.count}</Tag>
                <ButtonDismiss disabled={busy} onClick={() => patch({ dismissMisconception: item.code })} />
              </div>
            )) : <p className="ui-muted">暂无。出现误解时会自动归类到这里。</p>}

            <div className="ui-mono" style={{ fontSize: 11, opacity: 0.6, margin: '14px 0 8px' }}>GOALS · 目标</div>
            <label style={{ display: 'block', fontSize: 12.5 }}>
              考试目标掌握度：{pct(twin?.goals?.examGoal ?? 0.8)}
              <input
                type="range" min="0.5" max="0.95" step="0.05"
                value={twin?.goals?.examGoal ?? 0.8}
                onChange={(event) => patch({ goals: { examGoal: Number(event.target.value) } })}
                style={{ width: '100%' }}
              />
            </label>
            <label style={{ display: 'block', fontSize: 12.5, marginTop: 8 }}>
              节奏
              <select
                value={twin?.preferences?.pace || 'normal'}
                onChange={(event) => patch({ preferences: { pace: event.target.value } })}
                style={{ marginLeft: 8 }}
              >
                {Object.entries(PACE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
        </div>
      )}
    </section>
  )
}

function ButtonDismiss({ disabled, onClick }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="ui-muted" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 12 }}>
      不是这样
    </button>
  )
}