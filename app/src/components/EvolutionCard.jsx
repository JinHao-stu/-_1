import React, { useMemo, useState } from 'react'
import { Brain, Check, RefreshCw, Sparkles, Wand2, X } from 'lucide-react'
import { Btn, Spinner, Tag } from './ui/ui.jsx'
import SwipeToast from './bits/micro/SwipeToast.jsx'
import { useToast } from '../views/shared.js'
import { useApp } from '../lib/app-context.jsx'
import { getJson } from '../lib/api.js'
import './evolution.css'

const KIND_LABEL = { Fact: '事实', Lesson: '教训', Pattern: '模式' }
const PREF_LABEL = { style: '回答风格', temperature: '温度', defaultMode: '默认模式' }

const clip = (text, max = 220) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max)}…` : s
}

function normalizeResult(json) {
  const raw = json && typeof json === 'object' ? json : {}
  const prefs = raw.prefs && typeof raw.prefs === 'object' ? raw.prefs : null
  const memoryAdd = (Array.isArray(raw.memoryAdd) ? raw.memoryAdd : [])
    .filter((m) => m && String(m.text || '').trim())
    .slice(0, 3)
    .map((m, i) => ({
      key: `add_${i}`,
      kind: ['Fact', 'Lesson', 'Pattern'].includes(m.kind) ? m.kind : 'Lesson',
      text: String(m.text).trim().slice(0, 300),
      confidence: Math.min(1, Math.max(0.3, Number(m.confidence) || 0.7)),
    }))
  const memoryFix = (Array.isArray(raw.memoryFix) ? raw.memoryFix : [])
    .filter((m) => m && m.id && String(m.text || '').trim())
    .slice(0, 2)
    .map((m, i) => ({
      key: `fix_${i}`,
      id: String(m.id),
      text: String(m.text).trim().slice(0, 300),
      reason: String(m.reason || '').trim().slice(0, 160),
    }))
  const skillAdd = (Array.isArray(raw.skillAdd) ? raw.skillAdd : [])
    .filter((s) => s && String(s.name || '').trim() && String(s.instructions || '').trim())
    .slice(0, 1)
    .map((s, i) => ({
      key: `skill_${i}`,
      name: String(s.name).trim().slice(0, 60),
      description: String(s.description || '').trim().slice(0, 200),
      instructions: String(s.instructions).trim().slice(0, 1200),
    }))
  return { summary: String(raw.summary || '').trim(), prefs, memoryAdd, memoryFix, skillAdd }
}

export default function EvolutionCard() {
  const { canChat, runs = [], memory = [], skills = [], config, addMemory, updateMemory, addSkill, saveConfig } = useApp()
  const [toast, showToast] = useToast()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [dismissed, setDismissed] = useState(() => new Set())
  const [applied, setApplied] = useState(() => new Set())
  const [prefsApplied, setPrefsApplied] = useState(false)

  const memoryById = useMemo(() => {
    const map = new Map()
    for (const m of memory) map.set(m.id, m)
    return map
  }, [memory])

  const analyze = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    setResult(null)
    setDismissed(new Set())
    setApplied(new Set())
    setPrefsApplied(false)
    try {
      const recentRuns = [...runs]
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 12)
        .map((r) => ({
          title: clip(r.title || r.question, 100),
          status: r.status,
          mode: r.mode,
          model: r.model,
          createdAt: r.createdAt,
          durationMs: r.durationMs,
          steps: Array.isArray(r.steps) ? r.steps.length : 0,
        }))
      const context = {
        当前偏好: config?.prefs || {},
        最近回执: recentRuns,
        记忆: memory.slice(0, 40).map((m) => ({ id: m.id, kind: m.kind, text: clip(m.text, 200), confidence: m.confidence, quotable: m.quotable !== false })),
        技能: skills.slice(0, 12).map((s) => ({ name: s.name, description: clip(s.description, 120), instructions: clip(s.instructions, 260) })),
      }
      const data = await getJson({
        system: '你是 COISLE 的自我进化审阅器。只根据提供的真实记录提出可审核的改进，宁缺毋滥，不编造记录中没有的事实。只输出 JSON，不要 Markdown 代码块，不要解释。格式：{"summary":"一句话总结","prefs":{"style":"","temperature":0.6,"defaultMode":""},"memoryAdd":[{"kind":"Fact|Lesson|Pattern","text":"","confidence":0.8}],"memoryFix":[{"id":"已存在的记忆id","text":"修正后的文本","reason":""}],"skillAdd":[{"name":"","description":"","instructions":""}]}。memoryAdd 最多 3 条；memoryFix 最多 2 条，且 id 必须来自提供的记忆；skillAdd 最多 1 条。没有把握的字段直接省略。全部用中文。',
        messages: [{ role: 'user', content: JSON.stringify(context) }],
        temperature: 0.2,
        maxTokens: 1600,
      })
      const parsed = normalizeResult(data?.json)
      setResult(parsed)
      if (!parsed.summary && !parsed.prefs && !parsed.memoryAdd.length && !parsed.memoryFix.length && !parsed.skillAdd.length) {
        setError('模型没有给出可审核的改动。继续积累一些对话回执后再试。')
      }
    } catch (err) {
      setError(err.message || '分析失败，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  const prefsPatch = useMemo(() => {
    if (!result?.prefs) return null
    const next = {}
    if (result.prefs.style && typeof result.prefs.style === 'string') next.style = result.prefs.style.slice(0, 40)
    const temp = Number(result.prefs.temperature)
    if (Number.isFinite(temp) && temp >= 0 && temp <= 1.5) next.temperature = temp
    if (result.prefs.defaultMode && typeof result.prefs.defaultMode === 'string') next.defaultMode = result.prefs.defaultMode.slice(0, 40)
    return Object.keys(next).length ? next : null
  }, [result])

  const applyPrefs = async () => {
    if (!prefsPatch) return
    try {
      await saveConfig({ prefs: { ...(config?.prefs || {}), ...prefsPatch } })
      setPrefsApplied(true)
      showToast('偏好已更新', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const saveMemory = async (item) => {
    try {
      await addMemory({ kind: item.kind, text: item.text, confidence: item.confidence, source: 'RSI 审阅' })
      setApplied((prev) => new Set(prev).add(item.key))
      showToast('已写入记忆', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const fixMemory = async (item) => {
    try {
      await updateMemory(item.id, { text: item.text })
      setApplied((prev) => new Set(prev).add(item.key))
      showToast('记忆已修正', 'success')
    } catch (err) {
      showToast(err.message || '修正失败', 'warn')
    }
  }

  const saveSkill = async (item) => {
    try {
      await addSkill({ name: item.name, description: item.description, instructions: item.instructions })
      setApplied((prev) => new Set(prev).add(item.key))
      showToast('技能已保存', 'success')
    } catch (err) {
      showToast(err.message || '保存失败', 'warn')
    }
  }

  const dismiss = (key) => setDismissed((prev) => new Set(prev).add(key))

  const pending = result
    ? result.memoryAdd.filter((x) => !dismissed.has(x.key) && !applied.has(x.key)).length
      + result.memoryFix.filter((x) => !dismissed.has(x.key) && !applied.has(x.key)).length
      + result.skillAdd.filter((x) => !dismissed.has(x.key) && !applied.has(x.key)).length
      + (prefsPatch && !prefsApplied ? 1 : 0)
    : 0

  return (
    <>
    <div className="evolution">
      <div className="settings-section-head settings-card-head">
        <div className="settings-head-copy">
          <div className="ui-mono settings-overline">RSI · SELF-IMPROVEMENT</div>
          <h2 className="settings-section-title">自进化审阅</h2>
          <p className="settings-section-desc">
            基于最近回执、记忆与技能，提出提示词偏好、记忆修正和技能草案。只优化提示词/技能/记忆，不改代码；全部需要你确认后才写入。
          </p>
        </div>
        <div className="settings-head-side">
          <Btn size="sm" variant="primary" onClick={analyze} disabled={!canChat || busy} icon={busy ? <Spinner size={12} /> : <Sparkles size={12} />}>
            {busy ? '审阅中…' : '分析最近记录'}
          </Btn>
        </div>
      </div>

      {!canChat && (
        <div className="evolution-note">接入模型后才能运行自进化审阅。</div>
      )}

      {error && <div className="evolution-note is-warn">{error}</div>}

      {result && (
        <div className="evolution-body">
          {result.summary && (
            <div className="evolution-summary">
              <Wand2 size={14} />
              <span>{result.summary}</span>
            </div>
          )}

          {prefsPatch && !prefsApplied && (
            <div className="evolution-item">
              <div className="evolution-item-head">
                <Tag tone="accent">偏好</Tag>
                <span className="evolution-item-title">调整回答偏好</span>
                <span className="ui-spacer" />
                <Btn size="sm" variant="ghost" onClick={() => dismiss('prefs')} icon={<X size={11} />}>忽略</Btn>
                <Btn size="sm" variant="primary" onClick={applyPrefs} icon={<Check size={11} />}>应用</Btn>
              </div>
              <div className="evolution-diff">
                {Object.entries(prefsPatch).map(([key, value]) => (
                  <div key={key} className="evolution-diff-row">
                    <span className="ui-mono">{PREF_LABEL[key] || key}</span>
                    <span className="evolution-old">{String(config?.prefs?.[key] ?? '—')}</span>
                    <span className="evolution-arrow">→</span>
                    <span className="evolution-new">{String(value)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {prefsApplied && <div className="evolution-done"><Check size={12} /> 偏好已应用</div>}

          {result.memoryFix.map((item) => {
            const original = memoryById.get(item.id)
            if (!original || dismissed.has(item.key) || applied.has(item.key)) return null
            return (
              <div key={item.key} className="evolution-item">
                <div className="evolution-item-head">
                  <Tag tone="warn">记忆修正</Tag>
                  <span className="evolution-item-title">{KIND_LABEL[original.kind] || original.kind || '记忆'}</span>
                  <span className="ui-spacer" />
                  <Btn size="sm" variant="ghost" onClick={() => dismiss(item.key)} icon={<X size={11} />}>忽略</Btn>
                  <Btn size="sm" variant="primary" onClick={() => fixMemory(item)} icon={<Check size={11} />}>修正</Btn>
                </div>
                <div className="evolution-fix">
                  <div className="evolution-old">{original.text}</div>
                  <div className="evolution-new">{item.text}</div>
                  {item.reason && <div className="evolution-reason">{item.reason}</div>}
                </div>
              </div>
            )
          })}

          {result.memoryAdd.map((item) => (
            dismissed.has(item.key) || applied.has(item.key) ? null : (
              <div key={item.key} className="evolution-item">
                <div className="evolution-item-head">
                  <Tag tone="outline">{KIND_LABEL[item.kind] || item.kind}</Tag>
                  <span className="evolution-item-title">建议写入记忆</span>
                  <span className="ui-spacer" />
                  <Btn size="sm" variant="ghost" onClick={() => dismiss(item.key)} icon={<X size={11} />}>忽略</Btn>
                  <Btn size="sm" variant="primary" onClick={() => saveMemory(item)} icon={<Brain size={11} />}>保存</Btn>
                </div>
                <div className="evolution-text">{item.text}</div>
                <div className="evolution-meta ui-mono">置信度 {Math.round(item.confidence * 100)}%</div>
              </div>
            )
          ))}

          {result.skillAdd.map((item) => (
            dismissed.has(item.key) || applied.has(item.key) ? null : (
              <div key={item.key} className="evolution-item">
                <div className="evolution-item-head">
                  <Tag tone="accent">技能草案</Tag>
                  <span className="evolution-item-title">{item.name}</span>
                  <span className="ui-spacer" />
                  <Btn size="sm" variant="ghost" onClick={() => dismiss(item.key)} icon={<X size={11} />}>忽略</Btn>
                  <Btn size="sm" variant="primary" onClick={() => saveSkill(item)} icon={<Check size={11} />}>保存</Btn>
                </div>
                {item.description && <div className="evolution-text">{item.description}</div>}
                <pre className="evolution-code">{item.instructions}</pre>
              </div>
            )
          ))}

          {!pending && (
            <div className="evolution-done"><Check size={12} /> 已处理完这次建议。 <button type="button" className="evolution-link" onClick={analyze}>再分析一次</button></div>
          )}
        </div>
      )}

      {result && pending > 0 && (
        <div className="evolution-foot ui-mono">
          还有 {pending} 项待确认 · 不会自动写入任何内容
          <span className="ui-spacer" />
          <button type="button" className="evolution-link" onClick={analyze}><RefreshCw size={10} /> 重新分析</button>
        </div>
      )}
    </div>
    <SwipeToast toast={toast} />
    </>
  )
}