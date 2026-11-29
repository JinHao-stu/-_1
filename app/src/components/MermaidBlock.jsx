import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react'

// Mermaid 按需加载：只有出现 ```mermaid 时才下载 chunk；失败降级为源码块。
// 图可以缩放 / 拖动 —— 这是用户明确要的「图不能只是死的图片」。
export default function MermaidBlock({ code }) {
  const reactId = useId()
  const id = useMemo(() => `mmd-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}-${Math.random().toString(36).slice(2, 7)}`, [reactId])
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  const [themeTick, setThemeTick] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const dragRef = useRef(null)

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
        // securityLevel: 'strict' 已由 mermaid 自己清洗；再剥一层 script / on* 做纵深防御
        const cleaned = String(result.svg || '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
          .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
          .replace(/javascript:/gi, '')
        if (!cancelled) { setSvg(cleaned); setError('') }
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
    <div className="md-mermaid">
      <div className="md-mermaid-tools">
        <button type="button" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.15).toFixed(2)))} aria-label="缩小"><ZoomOut size={12} /></button>
        <button type="button" onClick={() => setZoom((z) => Math.min(3, +(z + 0.15).toFixed(2)))} aria-label="放大"><ZoomIn size={12} /></button>
        <button type="button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }} aria-label="复位"><Maximize2 size={12} /></button>
      </div>
      <div
        className="md-mermaid-stage"
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return
          e.preventDefault()
          setZoom((z) => Math.max(0.4, Math.min(3, +(z - e.deltaY * 0.0015).toFixed(3))))
        }}
        onPointerDown={(e) => {
          dragRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
          try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return
          setPan({ x: e.clientX - dragRef.current.x, y: e.clientY - dragRef.current.y })
        }}
        onPointerUp={() => { dragRef.current = null }}
        onPointerCancel={() => { dragRef.current = null }}
      >
        <div
          className="md-mermaid-canvas"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>
  )
}