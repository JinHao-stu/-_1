/**
 * 证据抽屉（S19 · W14）：点一块内容，看它凭什么、查过没有、当时怎么定的。
 *
 * 三条纪律：
 *  - 只读服务端算出来的链（/api/evidence/trace），前端不自己拼因果、不编来源；
 *  - 没有戳就明说「有出处 ≠ 已核实」，不把来源数当成交付资格；
 *  - 「复核」走独立查证会话（/api/verify/claim-package）：查证者没有账本写句柄，
 *    它只能产出一条带签名的戳，改不了掌握度，也改不了这份文档。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ShieldCheck, ShieldAlert, ShieldQuestion, Link2, RefreshCw, X, Loader2, Scissors } from 'lucide-react'
import { api } from '../../lib/api.js'
import { Btn } from './ui.jsx'
import './blocks/blocks.css'

const text = (value, max = 600) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const TIER_RANK = { L3: 3, L2: 2, L1: 1, L0: 0 }
const TIER_LABELS = { L0: '口头/转述', L1: '摘要或截断', L2: '可回溯正文', L3: '一手材料' }
const ROUND_LABELS = { pass: '过', fail: '不过', skipped: '跳过', running: '进行中' }
const STEP_TONES = {
  'verification.stamped': 'ok',
  'assembly.blocked': 'bad',
  'ui.regen.blocked': 'bad',
  'ui.regen.needs_reverify': 'warn',
  'verifier.write_denied': 'bad',
  'disclosure.blocked': 'warn',
}

const VERDICTS = {
  verified: { label: '已核实', tone: 'ok', icon: ShieldCheck, blurb: '三轮对抗核验通过并盖戳，签名链自洽。' },
  verified_failed: { label: '查过没过', tone: 'warn', icon: ShieldQuestion, blurb: '查过，但没有一次通过：只能当假设讲。' },
  sources_only: { label: '只有出处', tone: 'warn', icon: Link2, blurb: '挂了来源，但还没有查证戳——有出处不等于已核实。' },
  no_evidence: { label: '无证据', tone: 'bad', icon: ShieldAlert, blurb: '既没有来源也没有戳，这一格只该作为待查问题。' },
  signature_broken: { label: '签名链断裂', tone: 'bad', icon: ShieldAlert, blurb: '有戳的签名对不上：这条链不可信，先修接线再重盖。' },
  no_claim: { label: '未选论断', tone: 'muted', icon: ShieldQuestion, blurb: '先选中一句论断，再去翻它挂过哪些来源。' },
}

/** 从一块内容里取一句可核验的论断：优先结论，其次正文首句、图注、标题。 */
export function claimOfBlock(block) {
  if (!block || typeof block !== 'object') return ''
  for (const raw of [block.conclusion, block.md, block.caption, block.title, block.prompt]) {
    const value = text(raw, 800)
    if (!value) continue
    const first = value
      .replace(/^#+\s*/gm, '')
      .split(/[\n。！？!?]/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 8)[0]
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
    const url = /^https?:\/\//i.test(String(value.url || '')) ? String(value.url).trim().slice(0, 600) : ''
    rows.push({
      id: text(value.id || value.evidenceId, 100),
      title: text(value.title || value.name, 200),
      url,
      tier: ['L0', 'L1', 'L2', 'L3'].includes(value.tier) ? value.tier : 'L2',
      truncatedAt: Number(value.truncatedAt) || 0,
      chars: Number(value.chars) || 0,
    })
  }
  if (Array.isArray(block?.evidence)) block.evidence.forEach(push)
  else if (block?.evidence) push(block.evidence)
  push(block?.source)
  if (Array.isArray(block?.sources)) block.sources.forEach(push)
  const byKey = new Map()
  for (const row of rows) {
    const key = row.url || row.id || row.title
    if (!key || byKey.has(key)) continue
    byKey.set(key, row)
  }
  return [...byKey.values()].slice(0, 12)
}

// 抽屉是给学习者看的：块类型说中文名，不要把 PROSE / LAB_LIBRARY 这种内部标识符甩到界面上。
const BLOCK_TYPE_LABELS = {
  prose: '正文', figure: '图示', svg: '插图', icon: '图标', diagram: '结构图', plot: '图表', plot3d: '三维图',
  code: '现场生成', image: '图片', sim: '实验', game: '游戏', quiz: '考核', diagnostic: '诊断', post_check: '课后检查',
  steps: '分步讲解', compare: '对比', video: '视频', video_suggestion: '视频建议', review_note: '复习笔记',
  mistake_set: '错题集', flashcards: '闪卡', one_page: '一页小结', lab_library: '实验槽位', plan_tasks: '任务清单',
}

const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

export default function EvidenceDrawer({ open, onClose, block, doc, conversationId, onStamped }) {
  const claim = useMemo(() => claimOfBlock(block), [block])
  const blockSources = useMemo(() => sourcesOfBlock(block), [block])
  const [state, setState] = useState({ loading: false, error: '', trace: null, rate: null, note: '' })
  const [verifying, setVerifying] = useState(false)
  const [verifyNote, setVerifyNote] = useState('')
  const panelRef = useRef(null)
  const returnFocusRef = useRef(null)
  const reduceMotion = useReducedMotion()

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

  /* 焦点管理：打开时把焦点移进抽屉并记住来源，关闭时交还——否则键盘用户会被丢回页面顶部。 */
  useEffect(() => {
    if (!open) return undefined
    returnFocusRef.current = document.activeElement
    const timer = setTimeout(() => panelRef.current?.focus?.(), 40)
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { onClose?.(); return }
      if (event.key !== 'Tab') return
      const nodes = panelRef.current?.querySelectorAll('button, a[href], [tabindex]:not([tabindex="-1"])')
      const focusable = [...(nodes || [])].filter((node) => !node.hasAttribute('disabled'))
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown)
      const back = returnFocusRef.current
      if (back && document.contains(back)) back.focus?.()
    }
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
  const meta = VERDICTS[trace?.verdict] || VERDICTS.no_claim
  const Icon = meta.icon
  const stamps = Array.isArray(trace?.stamps) ? trace.stamps : []
  const sources = [...(Array.isArray(trace?.sources) ? trace.sources : [])]
    .sort((a, b) => (TIER_RANK[b.tier] ?? 0) - (TIER_RANK[a.tier] ?? 0))
  const replay = Array.isArray(trace?.replay) ? trace.replay : []
  const passedRounds = stamps.length ? Math.max(...stamps.map((stamp) => (stamp.rounds || []).filter((round) => round.status === 'pass').length)) : 0
  const anim = (delay) => (reduceMotion ? {} : {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.26, delay, ease: [0.22, 1, 0.36, 1] },
  })

  // 必须挂到 body：抽屉渲染在对话 DOM 深处，祖先的层叠上下文会让灵动岛（z-index 900）压在标题上。
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="evd-backdrop"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
            onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}
          />
          <motion.aside
            ref={panelRef}
            className="evd-drawer"
            role="dialog" aria-modal="true" aria-label="证据链与决策回放" tabIndex={-1}
            initial={{ x: reduceMotion ? 0 : '100%', opacity: reduceMotion ? 1 : 0.7 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: reduceMotion ? 0 : '100%', opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <header className="evd-head">
              <span className={`evd-verdict-dot is-${meta.tone}`} aria-hidden="true" />
              <div className="evd-head-text">
                <span className="evd-kicker">证据链 · {BLOCK_TYPE_LABELS[String(block?.type || '').toLowerCase()] || '内容块'}</span>
                <h3 className="evd-title">{text(block?.title || block?.caption || claim || '这一格内容', 64)}</h3>
              </div>
              <button type="button" className="evd-close" onClick={() => onClose?.()} aria-label="关闭证据抽屉"><X size={16} /></button>
            </header>

            <div className="evd-body">
              <section className={`evd-verdict is-${meta.tone}`} {...anim(0)}>
                <Icon size={17} aria-hidden="true" />
                <div className="evd-verdict-main">
                  <b>{meta.label}</b>
                  <p>{state.error || state.note || meta.blurb}</p>
                </div>
                <div className="evd-score">
                  <span><b>{sources.length}</b>来源</span>
                  <span><b>{stamps.length}</b>戳</span>
                  <span><b>{replay.length}</b>步</span>
                </div>
              </section>

              {claim ? (
                <p className="evd-claim" {...anim(0.02)} title={claim}>论断原文：{claim}</p>
              ) : (
                <p className="evd-claim is-empty" {...anim(0.02)}>这一块没有可抽取的结论句（可能是纯排版或纯交互块）。</p>
              )}

              {state.loading ? (
                <div className="evd-skeleton" aria-live="polite">
                  <span className="evd-skeleton-line is-wide" />
                  <span className="evd-skeleton-line" />
                  <span className="evd-skeleton-line is-short" />
                  <span className="evd-loading"><Loader2 size={13} className="evd-spin" /> 正在翻这条论断的账…</span>
                </div>
              ) : null}

              {state.rate && state.rate.allowed === false ? (
                <p className="evd-throttled">{text(state.rate.reason, 200)}</p>
              ) : null}

              {!state.loading && trace?.missingSteps?.length ? (
                <section className="evd-gaps" {...anim(0.04)}>
                  <h4>这条链缺什么</h4>
                  <ul>{trace.missingSteps.map((line, index) => <li key={index}>{text(line, 200)}</li>)}</ul>
                </section>
              ) : null}

              {!state.loading ? (
                <section className="evd-section" {...anim(0.06)}>
                  <h4>来源 <span className="evd-count">{sources.length}</span></h4>
                  {sources.length ? (
                    <ul className="evd-sources">
                      {sources.map((row, index) => (
                        <li key={row.url || row.id || index} className={`evd-source is-${text(row.tier, 3).toLowerCase()}`}>
                          <span className="evd-tier">{TIER_LABELS[row.tier] || '未分级'}</span>
                          <div className="evd-source-main">
                            {row.url
                              ? <a href={row.url} target="_blank" rel="noreferrer noopener">{text(row.title || hostOf(row.url) || row.url, 120)}</a>
                              : <span>{text(row.title || '未命名来源', 120)}</span>}
                            <span className="evd-source-host">
                              {hostOf(row.url) || '本地登记'}
                              {row.chars ? ` · ${row.chars} 字` : ''}
                            </span>
                          </div>
                          {row.truncated ? (
                            <em className="evd-trunc" title="正文被截断，不能单独支撑结论"><Scissors size={11} aria-hidden="true" />截断</em>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="evd-empty">这一格没有登记任何可点开的来源——它现在只能当作待查问题。</p>
                  )}
                </section>
              ) : null}

              {!state.loading && stamps.length ? (
                <section className="evd-section" {...anim(0.08)}>
                  <h4>查证戳 <span className="evd-count">{stamps.length}</span></h4>
                  <ul className="evd-stamps">
                    {stamps.map((stamp) => (
                        <li key={stamp.id} className={stamp.pass ? 'is-pass' : 'is-fail'}>
                          <div className="evd-stamp-top">
                            <b className={`evd-stamp-verdict is-${stamp.pass ? 'ok' : 'warn'}`}>{text(stamp.verdict, 28)}</b>
                            <span className="evd-stamp-rounds">
                              {(stamp.rounds || []).map((round, index) => (
                                <span key={index} className={`evd-round is-${round.status === 'pass' ? 'pass' : round.status === 'fail' ? 'fail' : 'idle'}`} title={`${round.name || `第 ${round.round} 轮`}：${round.detail || ROUND_LABELS[round.status] || round.status}`}>
                                  {index + 1}
                                </span>
                              ))}
                            </span>
                            <span className="evd-stamp-at">{text(stamp.at, 24).slice(5, 16).replace('T', ' ')}</span>
                          </div>
                          {stamp.reason ? <p className="evd-stamp-reason">{text(stamp.reason, 200)}</p> : null}
                          {(stamp.atoms || []).length ? (
                            <div className="evd-atoms" title="这条戳逐条核过的事实原子">
                              {stamp.atoms.slice(0, 8).map((atom, index) => (
                                <code key={index}>{text(atom.text || atom.kind, 24)}</code>
                              ))}
                              {(stamp.atoms || []).length > 8 ? <span className="evd-atoms-more">+{(stamp.atoms || []).length - 8}</span> : null}
                            </div>
                          ) : (
                            <p className="evd-stamp-none">这条戳没有登记事实原子：它核的是整句结论，粒度到不了数字。</p>
                          )}
                          <div className="evd-stamp-meta">
                            <span className={stamp.signatureOk ? 'is-ok' : 'is-bad'}>{stamp.signatureOk ? '签名链自洽' : `签名异常${stamp.signatureReason ? `：${text(stamp.signatureReason, 30)}` : ''}`}</span>
                            <span>{(stamp.rounds || []).filter((round) => round.status === 'pass').length}/{(stamp.rounds || []).length || 3} 轮通过</span>
                            <span>模型 {text(stamp.model || stamp.modelTier, 28) || '未记名'}</span>
                            <span>规则 {text(stamp.versions?.rules, 26) || '—'}</span>
                          </div>
                        </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {!state.loading && !stamps.length && trace?.adjacentStamps?.length ? (
                <section className="evd-section" {...anim(0.09)}>
                  <h4>同文档其它论断的戳 <span className="evd-count">{trace.adjacentStamps.length}</span></h4>
                  <ul className="evd-adjacent">
                    {trace.adjacentStamps.map((row) => (
                      <li key={row.id}>
                        <span className={`evd-adjacent-verdict is-${row.pass ? 'ok' : 'warn'}`}>{text(row.verdict, 24)}</span>
                        <p title={row.claim}>{text(row.claim, 96)}</p>
                      </li>
                    ))}
                  </ul>
                  <p className="evd-hint">它们核的是上面那些句子，给不了本句担保——要这一句也被核过，点下面的复核。</p>
                </section>
              ) : null}

              {!state.loading && replay.length ? (
                <section className="evd-section" {...anim(0.1)}>
                  <h4>决策回放 <span className="evd-count">{replay.length}</span></h4>
                  <ol className="evd-replay">
                    {replay.map((row, index) => (
                      <li key={`${row.at}-${index}`} className={`evd-step is-${STEP_TONES[row.type] || 'idle'}`}>
                        <span className="evd-step-dot" aria-hidden="true" />
                        <div className="evd-step-main">
                          <b>{text(row.what, 40)}</b>
                          {row.why ? <p>{text(row.why, 200)}</p> : null}
                          {row.detail ? <span className="evd-step-detail">{text(row.detail, 160)}</span> : null}
                        </div>
                        <time dateTime={row.at}>{text(row.at, 24).slice(5, 16).replace('T', ' ')}</time>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}
            </div>

            <footer className="evd-foot">
              <div className="evd-foot-row">
                <span className="evd-rate-pill" title="独立查证会话每次盖戳都会占用一次额度">
                  {state.rate ? `本分钟 ${state.rate.used}/${state.rate.max} 次` : '额度状态未知'}
                </span>
                <span className="evd-foot-note">{verifyNote || '查证者没有账本写句柄：它只能产出一条带签名的戳。'}</span>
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
    </AnimatePresence>,
    document.body,
  )
}
