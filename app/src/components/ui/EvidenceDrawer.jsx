/**
 * 证据抽屉（S19 · W14）：点一块内容，看它凭什么、查过没有、当时怎么定的。
 *
 * 三条纪律：
 *  - 只读服务端算出来的链（/api/evidence/trace），前端不自己拼因果、不编来源；
 *  - 没有戳就明说「有出处 ≠ 已核实」，不把来源数当成交付资格；
 *  - 「复核」走独立查证会话（/api/verify/claim-package）：查证者没有账本写句柄，
 *    它只能产出一条带签名的戳，改不了掌握度，也改不了这份文档。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ShieldCheck, ShieldAlert, Link2, RefreshCw, X, Loader2 } from 'lucide-react'
import { api } from '../../lib/api.js'
import { Btn } from './ui.jsx'
import './blocks/blocks.css'

const text = (value, max = 600) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)

/** 从一块内容里取一句可核验的论断：优先结论，其次图注/标题，最后正文首句。 */
export function claimOfBlock(block) {
  if (!block || typeof block !== 'object') return ''
  const candidates = [block.conclusion, block.md, block.caption, block.title, block.prompt]
  for (const raw of candidates) {
    const value = text(raw, 800)
    if (!value) continue
    const first = value.replace(/^#+\s*/gm, '').split(/[\n。！？!?]/).map((part) => part.trim()).filter((part) => part.length >= 8)[0] || ''
    if (first) return first.slice(0, 600)
  }
  return ''
}

/** 一块内容挂着的来源：evidence / source / sources 三种历史写法都要读得动。 */
export function sourcesOfBlock(block) {
  const rows = []
  const push = (value) => {
    if (!value) return
    if (typeof value === 'string') {
      const url = /^https?:\/\//i.test(value.trim()) ? value.trim().slice(0, 600) : ''
      rows.push({ id: url ? '' : `src_${rows.length + 1}`, title: url ? '' : text(value, 160), url, tier: 'L2' })
      return
    }
    if (typeof value !== 'object') return
    rows.push({
      id: text(value.id || value.evidenceId, 100),
      title: text(value.title || value.name, 200),
      url: /^https?:\/\//i.test(String(value.url || '')) ? String(value.url).trim().slice(0, 600) : '',
      tier: ['L0', 'L1', 'L2', 'L3'].includes(value.tier) ? value.tier : 'L2',
      truncatedAt: Number(value.truncatedAt) || 0,
      chars: Number(value.chars) || 0,
    })
  }
  if (Array.isArray(block?.evidence)) block.evidence.forEach(push)
  else if (block?.evidence) push(block.evidence)
  push(block?.source)
  if (Array.isArray(block?.sources)) block.sources.forEach(push)
  const seen = new Set()
  return rows.filter((row) => {
    const key = row.url || row.title || row.id
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 12)
}

const VERDICT_LABELS = {
  verified: { label: '已核实', tone: 'ok', icon: ShieldCheck, note: '三轮对抗核验通过并盖戳，签名链自洽。' },
  verified_failed: { label: '查过没过', tone: 'warn', icon: ShieldAlert, note: '核验记录存在但没有一次通过：只能当假设讲。' },
  sources_only: { label: '只有出处', tone: 'warn', icon: Link2, note: '挂了来源，可还没有查证戳——有出处不等于已核实。' },
  no_evidence: { label: '无证据', tone: 'bad', icon: ShieldAlert, note: '既没有来源也没有戳，这一格应当只作为待查问题。' },
  signature_broken: { label: '签名链断裂', tone: 'bad', icon: ShieldAlert, note: '有戳的签名对不上：这条链路不可信，先修接线再重盖。' },
  no_claim: { label: '未选论断', tone: 'muted', icon: Link2, note: '先选中一句论断，再去翻它挂过哪些来源。' },
}

const TIER_LABELS = { L0: '口头/摘要', L1: '摘要或截断', L2: '可回溯正文', L3: '一手原始材料' }
const STEP_TONES = { 'verification.stamped': 'ok', 'assembly.blocked': 'bad', 'ui.regen.blocked': 'bad', 'ui.regen.needs_reverify': 'warn', 'verifier.write_denied': 'bad', 'disclosure.blocked': 'warn' }

export default function EvidenceDrawer({ open, onClose, block, doc, conversationId, onStamped }) {
  const claim = useMemo(() => claimOfBlock(block), [block])
  const blockSources = useMemo(() => sourcesOfBlock(block), [block])
  const [state, setState] = useState({ loading: true, error: '', trace: null, rate: null, note: '' })
  const [verifying, setVerifying] = useState(false)
  const [verifyNote, setVerifyNote] = useState('')

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    setState({ loading: true, error: '', trace: null, rate: null, note: '' })
    api('/api/evidence/trace', {
      method: 'POST',
      body: {
        claim,
        claimId: text(block?.claimId, 100),
        conceptId: text(doc?.meta?.lesson?.conceptId || doc?.meta?.conceptId, 100),
        conversationId: text(conversationId, 100),
        stamps: Array.isArray(doc?.meta?.stamps) ? doc.meta.stamps.slice(0, 24) : [],
        evidence: blockSources,
      },
    }).then((data) => {
      if (cancelled) return
      setState({ loading: false, error: '', trace: data?.trace || null, rate: data?.rate || null, note: text(data?.note, 400) })
    }).catch((error) => {
      if (cancelled) return
      setState({ loading: false, error: text(error?.message || '证据链读不出来', 200), trace: null, rate: null, note: '' })
    })
    return () => { cancelled = true }
  }, [open, claim, blockSources, conversationId, doc, block])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => { if (event.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const reverify = useCallback(async () => {
    if (!claim || verifying) return
    setVerifying(true)
    setVerifyNote('')
    try {
      const result = await api('/api/verify/claim-package', { method: 'POST', body: { claim, sources: blockSources, rounds: 3 } })
      const stamp = result?.stamp || null
      if (stamp) {
        onStamped?.(stamp)
        const refreshed = await api('/api/evidence/trace', { method: 'POST', body: { claim, conversationId: text(conversationId, 100), stamps: [stamp], evidence: blockSources } }).catch(() => null)
        if (refreshed) setState({ loading: false, error: '', trace: refreshed.trace || null, rate: refreshed.rate || null, note: text(refreshed.note, 400) })
        setVerifyNote(result?.pass ? '复核完成：三轮都过，已盖上新的戳。' : `复核完成：裁决为 ${text(result?.verdict, 24) || '未通过'}，按未证实处理。`)
      } else {
        setVerifyNote(text(result?.note || '复核没有产出戳：这次不能当作已核实。', 240))
      }
    } catch (error) {
      setVerifyNote(text(error?.message || '复核失败，稍后再试（不影响当前内容）', 200))
    } finally {
      setVerifying(false)
    }
  }, [claim, verifying, blockSources, onStamped, conversationId])

  const trace = state.trace
  const verdict = VERDICT_LABELS[trace?.verdict] || VERDICT_LABELS.no_claim
  const Icon = verdict.icon
  const stamps = Array.isArray(trace?.stamps) ? trace.stamps : []
  const sources = Array.isArray(trace?.sources) ? trace.sources : []
  const replay = Array.isArray(trace?.replay) ? trace.replay : []

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="evd-backdrop"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
            onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}
          />
          <motion.aside
            className="evd-drawer"
            role="dialog" aria-modal="true" aria-label="证据链与决策回放"
            initial={{ x: '100%', opacity: 0.6 }} animate={{ x: 0, opacity: 1 }} exit={{ x: '100%', opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <header className="evd-head">
              <div className="evd-head-text">
                <span className="evd-kicker">证据链</span>
                <h3 className="evd-title">{block?.title || block?.caption || '这一块内容'}</h3>
                <p className="evd-claim" title={claim}>{claim || '这一块没有可抽取的结论句。'}</p>
              </div>
              <button type="button" className="evd-close" onClick={() => onClose?.()} aria-label="关闭证据抽屉"><X size={16} /></button>
            </header>

            <div className="evd-body">
              <div className={`evd-verdict is-${verdict.tone}`}>
                <Icon size={16} aria-hidden="true" />
                <div>
                  <b>{verdict.label}</b>
                  <span>{state.error || state.note || verdict.note}</span>
                </div>
              </div>

              {state.loading ? (
                <p className="evd-loading"><Loader2 size={14} className="evd-spin" /> 正在翻这条论断的账…</p>
              ) : null}

              {state.rate && state.rate.allowed === false ? (
                <p className="evd-throttled">{text(state.rate.reason, 200)}</p>
              ) : null}

              {!state.loading && sources.length ? (
                <section className="evd-section">
                  <h4>来源 <span className="evd-count">{sources.length}</span></h4>
                  <ul className="evd-sources">
                    {sources.map((row, index) => (
                      <li key={row.url || row.title || index}>
                        <span className={`evd-tier is-${text(row.tier, 4).toLowerCase()}`}>{TIER_LABELS[row.tier] || '未分级'}</span>
                        {row.url
                          ? <a href={row.url} target="_blank" rel="noreferrer noopener">{text(row.title || row.url, 120)}</a>
                          : <span>{text(row.title, 120)}</span>}
                        {row.truncated ? <em className="evd-trunc">正文被截断，不能单独支撑结论</em> : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {!state.loading && !sources.length ? (
                <p className="evd-empty">这一格没有登记任何可点开的来源。</p>
              ) : null}

              {!state.loading && stamps.length ? (
                <section className="evd-section">
                  <h4>查证戳 <span className="evd-count">{stamps.length}</span></h4>
                  <ul className="evd-stamps">
                    {stamps.map((stamp) => (
                      <li key={stamp.id}>
                        <div className="evd-stamp-top">
                          <b className={`evd-stamp-verdict is-${stamp.pass ? 'ok' : 'warn'}`}>{text(stamp.verdict, 28)}</b>
                          <span className="evd-stamp-at">{text(stamp.at, 24).replace('T', ' ').slice(0, 16)}</span>
                        </div>
                        <p>{text(stamp.reason || '（无补充说明）', 200)}</p>
                        <div className="evd-stamp-meta">
                          <span>{stamp.signatureOk ? '签名链自洽' : `签名异常：${text(stamp.signatureReason, 40) || '无法验证'}`}</span>
                          <span>轮次 {stamp.rounds?.length || 0}/3</span>
                          <span>模型 {text(stamp.model || stamp.modelTier, 40) || '未记名'}</span>
                          <span>规则 {text(stamp.versions?.rules, 32) || '—'}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {!state.loading && replay.length ? (
                <section className="evd-section">
                  <h4>决策回放 <span className="evd-count">{replay.length}</span></h4>
                  <ol className="evd-replay">
                    {replay.map((row, index) => (
                      <li key={`${row.at}-${index}`} className={`evd-step is-${STEP_TONES[row.type] || 'idle'}`}>
                        <span className="evd-step-dot" aria-hidden="true" />
                        <div>
                          <b>{text(row.what, 40)}</b>
                          {row.why ? <p>{text(row.why, 200)}</p> : null}
                          {row.detail ? <span className="evd-step-detail">{text(row.detail, 160)}</span> : null}
                        </div>
                        <time>{text(row.at, 24).slice(11, 16)}</time>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}

              {!state.loading && trace?.missingSteps?.length ? (
                <section className="evd-section">
                  <h4>这条链缺什么</h4>
                  <ul className="evd-missing">{trace.missingSteps.map((line, index) => <li key={index}>{text(line, 200)}</li>)}</ul>
                </section>
              ) : null}
            </div>

            <footer className="evd-foot">
              <div className="evd-foot-note">
                {verifyNote ? text(verifyNote, 220) : `戳由独立查证会话盖写：它改不了掌握度，也改不了这份文档。${state.rate && Number.isFinite(state.rate.remaining) ? ` · 本分钟还能查 ${state.rate.remaining} 次` : ''}`}
              </div>
              <div className="evd-foot-actions">
                <Btn size="sm" onClick={() => onClose?.()}>关闭</Btn>
                <Btn size="sm" variant="primary" onClick={reverify} disabled={!claim || state.loading || verifying}>
                  {verifying ? <Loader2 size={14} className="evd-spin" /> : <RefreshCw size={14} />} 复核这一块
                </Btn>
              </div>
            </footer>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}
