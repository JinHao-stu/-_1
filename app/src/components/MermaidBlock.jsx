import React, { useEffect, useId, useMemo, useState } from 'react'

// Mermaid 按需加载：只有出现 ```mermaid 时才下载 chunk；失败降级为源码块。
export default function MermaidBlock({ code }) {
  const reactId = useId()
  const id = useMemo(() => `mmd-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}-${Math.random().toString(36).slice(2, 7)}`, [reactId])
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  const [themeTick, setThemeTick] = useState(0)

  useEffect(() => {
    if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return undefined
    const observer = new MutationObserver(() => setThemeTick((value) => value + 1))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const mermaid = (await import('mermaid')).default
        const dark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark'
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: 'var(--sans, system-ui)' })
        const result = await mermaid.render(id, String(code || ''))
        if (!cancelled) { setSvg(result.svg); setError('') }
      } catch (err) {
        if (!cancelled) { setSvg(''); setError(String(err?.message || err).slice(0, 200)) }
      }
    })()
    return () => { cancelled = true }
  }, [code, id, themeTick])

  if (error || !svg) {
    return (
      <div className="md-pre">
        <div className="md-pre-head">
          <span>mermaid</span>
          <span style={{ fontSize: 11, opacity: 0.6 }}>{error ? '图渲染失败，已显示源码' : '正在渲染…'}</span>
        </div>
        <pre><code>{code}</code></pre>
      </div>
    )
  }
  return (
    <div
      className="md-mermaid"
      style={{ overflowX: 'auto', padding: '8px 4px' }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}