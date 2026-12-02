import React, { useCallback, useEffect, useRef, useState } from 'react'
import { BookOpen, FolderPlus, FlaskConical, MoonStar, RefreshCw, Search, Sprout } from 'lucide-react'
import { dreamApi, createSeedApi, createProjectApi } from '../../lib/api.js'
import { Btn, Spinner, Tag } from '../../components/ui/ui.jsx'
import SwipeToast from '../../components/bits/micro/SwipeToast.jsx'
import { useToast } from '../shared.js'
import { useApp } from '../../lib/app-context.jsx'
import { observeSeed } from '../../lib/observation.js'
import './dream.css'

const todaySeed = () => new Date().toISOString().slice(0, 10)
const freshSeed = () => `${todaySeed()}-${Math.random().toString(36).slice(2, 7)}`

export default function DreamView({ onNavigate }) {
  const { notes = [], createNote } = useApp()
  const [conceptA, setConceptA] = useState('')
  const [conceptB, setConceptB] = useState('')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState({})
  const [toast, showToast] = useToast()
  const requestRef = useRef(0)

  const load = useCallback(async (seed, extra = {}) => {
    const request = ++requestRef.current
    setLoading(true)
    setError('')
    try {
      const result = await dreamApi({ seed, ...extra })
      if (request !== requestRef.current) return
      setData(result)
    } catch (err) {
      if (request !== requestRef.current) return
      setError(err?.message || '梦境联想生成失败，请稍后重试')
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load(todaySeed())
  }, [load])

  const saveSeed = async (hypothesis, index) => {
    const key = `seed:${index}`
    setSaved((prev) => ({ ...prev, [key]: 'saving' }))
    try {
      await createSeedApi({
        text: `${hypothesis.title}：${hypothesis.text}\n\n可验证的小实验：${hypothesis.experiment}\n检索问题：${hypothesis.query}`.slice(0, 2000),
        source: '梦境联想',
        concepts: (hypothesis.sources || []).map((item) => item.title).filter(Boolean),
      })
      setSaved((prev) => ({ ...prev, [key]: 'done' }))
      observeSeed('adopt', { id: `dream-${todaySeed()}-${index}`, concepts: (hypothesis.sources || []).map((item) => item.title) }, '梦境联想采纳为种子')
      showToast('已存为种子 · 可在「经验」里继续推进', 'success')
    } catch (err) {
      setSaved((prev) => ({ ...prev, [key]: '' }))
      showToast(err?.message || '种子保存失败', 'warn')
    }
  }

  const saveProject = async (hypothesis, index) => {
    const key = `project:${index}`
    setSaved((prev) => ({ ...prev, [key]: 'saving' }))
    try {
      await createProjectApi({
        title: hypothesis.title.slice(0, 60),
        question: `${hypothesis.text}\n\n可验证的小实验：${hypothesis.experiment}\n检索问题：${hypothesis.query}`.slice(0, 2000),
        depth: 'study',
      })
      setSaved((prev) => ({ ...prev, [key]: 'done' }))
      showToast('已存为项目 · 可在「经验」里查看', 'success')
    } catch (err) {
      setSaved((prev) => ({ ...prev, [key]: '' }))
      showToast(err?.message || '项目保存失败', 'warn')
    }
  }

  const pairs = Array.isArray(data?.pairs) ? data.pairs : []
  const hypotheses = Array.isArray(data?.hypotheses) ? data.hypotheses : []

  return (
    <div className="dream-view">
      <header className="dream-head">
        <div className="dream-title-row">
          <span className="dream-mark"><MoonStar size={18} /></span>
          <div>
            <div className="ui-mono dream-kicker">DREAM ASSOCIATION</div>
            <h1>梦境联想</h1>
          </div>
          <span className="ui-spacer" />
          <Btn size="sm" variant="subtle" onClick={() => load(freshSeed())} disabled={loading}>
            {loading ? <Spinner size={12} /> : <RefreshCw size={12} />} 再做一个
          </Btn>
        </div>
        <p className="dream-intro">
          从相距较远、位于不同文件夹的两个概念出发，生成「如果把它们放在一起会怎样」的可检验假设。
          取样是确定性的；每次最多调用一次模型，没有模型时用规则模板。假设不是事实，存为种子或项目由你决定。
        </p>
        <div className="dream-picker">
          <label>
            <span>概念 A</span>
            <select value={conceptA} onChange={(event) => setConceptA(event.target.value)}>
              <option value="">自动选</option>
              {notes.slice(0, 200).map((note) => <option key={note.path || note.title} value={note.title}>{note.title || note.path}</option>)}
            </select>
          </label>
          <span className="dream-picker-x">×</span>
          <label>
            <span>概念 B</span>
            <select value={conceptB} onChange={(event) => setConceptB(event.target.value)}>
              <option value="">自动选</option>
              {notes.slice(0, 200).map((note) => <option key={note.path || note.title} value={note.title}>{note.title || note.path}</option>)}
            </select>
          </label>
          <Btn size="sm" variant="primary" onClick={() => load(freshSeed(), { conceptA, conceptB })} disabled={loading || !conceptA || !conceptB || conceptA === conceptB}>
            让它们相遇
          </Btn>
        </div>
        <div className="dream-meta">
          <Tag tone="outline">seed · {data?.seed || todaySeed()}</Tag>
          <Tag tone={data?.fallback ? 'outline' : 'info'}>{data?.fallback ? '规则模板' : data?.model?.model ? `模型 · ${data.model.model}` : '规则模板'}</Tag>
          <Tag tone="outline">{pairs.length} 组远距概念</Tag>
          {data?.reason ? <span className="dream-reason">{data.reason}</span> : null}
        </div>
      </header>

      {error ? (
        <div className="dream-error" role="alert">
          <span>{error}</span>
          <Btn size="sm" variant="ghost" onClick={() => load(freshSeed())}>重试</Btn>
        </div>
      ) : null}

      {loading && !hypotheses.length ? (
        <div className="dream-loading"><Spinner size={16} /> 正在从知识图谱的远处取样，并生成假设…</div>
      ) : null}

      {!loading && !error && !hypotheses.length ? (
        <div className="dream-empty">
          <p>{data?.reason || '笔记太少，暂时找不到相距足够远的两个概念。'}</p>
          <Btn size="sm" variant="primary" onClick={() => onNavigate?.('vault', { newNote: true })}>
            <BookOpen size={13} /> 去写两篇不同主题的笔记
          </Btn>
        </div>
      ) : null}

      <div className="dream-grid">
        {hypotheses.map((hypothesis, index) => (
          <article key={hypothesis.id || index} className="dream-card">
            <div className="dream-pair">
              {(hypothesis.sources || []).map((source) => (
                <button
                  key={source.path}
                  type="button"
                  className="dream-pair-chip"
                  onClick={() => onNavigate?.('vault', { path: source.path })}
                  title={source.path}
                >
                  <BookOpen size={11} /> {source.title}
                </button>
              ))}
              <span className="dream-pair-distance ui-mono">
                {pairs[hypothesis.pairIndex]?.distance == null ? '暂无直接连接' : `图距 ${pairs[hypothesis.pairIndex]?.distance}`}
              </span>
            </div>
            <h2>{hypothesis.title}</h2>
            <p className="dream-hypothesis">{hypothesis.text}</p>
            <div className="dream-field">
              <span className="dream-field-label"><FlaskConical size={12} /> 可验证的小实验</span>
              <p>{hypothesis.experiment || '先各找一条核心假设，只改一个条件做最小对照。'}</p>
            </div>
            <div className="dream-field">
              <span className="dream-field-label"><Search size={12} /> 建议检索</span>
              <p className="ui-mono">{hypothesis.query || '把两个概念名放在一起检索，看看有没有交叉研究。'}</p>
            </div>
            <div className="dream-actions">
              <Btn
                size="sm"
                variant={saved[`seed:${index}`] === 'done' ? 'subtle' : 'primary'}
                disabled={Boolean(saved[`seed:${index}`])}
                onClick={() => saveSeed(hypothesis, index)}
              >
                {saved[`seed:${index}`] === 'saving' ? <Spinner size={11} /> : <Sprout size={12} />}
                {saved[`seed:${index}`] === 'done' ? '已存种子' : '存为种子'}
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                disabled={Boolean(saved[`project:${index}`])}
                onClick={() => saveProject(hypothesis, index)}
              >
                {saved[`project:${index}`] === 'saving' ? <Spinner size={11} /> : <FolderPlus size={12} />}
                {saved[`project:${index}`] === 'done' ? '已存项目' : '存为项目'}
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                onClick={async () => {
                  try {
                    await createNote?.({
                      title: `梦境：${String(hypothesis.title || '联想').slice(0, 40)}`,
                      folder: '收件箱',
                      content: `# 梦境：${hypothesis.title || '联想'}\n\n${hypothesis.text || ''}\n\n## 可验证的小实验\n\n${hypothesis.experiment || ''}\n\n## 建议检索\n\n${hypothesis.query || ''}\n`,
                    })
                    showToast('已存为笔记 · 收件箱', 'success')
                  } catch (err) { showToast(err?.message || '保存失败', 'warn') }
                }}
              >
                <BookOpen size={12} /> 存为笔记
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                onClick={() => onNavigate?.('chat', { prompt: `继续探索这个联想：${hypothesis.title || ''}\n\n${hypothesis.text || ''}\n\n先帮我判断它是否可检验，再给出一个最小验证步骤。` })}
              >
                继续探索
              </Btn>
              <Tag tone="outline">置信度 {hypothesis.confidence === 'medium' ? '中' : '低 · 待验证'}</Tag>
            </div>
          </article>
        ))}
      </div>

      {data?.note ? <div className="dream-note">{data.note}</div> : null}
      <SwipeToast toast={toast} />
    </div>
  )
}