import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './labs.css'
import { buildHtmlDocument } from './InteractiveLab.jsx'
import { LAB_PROTOCOL } from './registry.js'

// ============================================================
// SandboxFrame · 内置 HTML 游戏的唯一渲染入口
//
// 安全边界（与 coisle.lab/v1 一致）：
//  - iframe sandbox="allow-scripts"，没有 same-origin；
//  - 不接收模型提供的任意 HTML，只接收 games/index.js 里的固定字符串；
//  - CSP 由 buildHtmlDocument 注入：default-src 'none'、connect-src 'none'；
//  - 高度由 iframe 通过 postMessage 上报，父页面夹到 180–760。
// ============================================================

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export default function SandboxFrame({
  html,
  title = '沙箱小游戏',
  onEvent,
  minHeight = 260,
  maxHeight = 760,
  className = '',
}) {
  const [doc, setDoc] = useState(() => buildHtmlDocument(html))
  const [height, setHeight] = useState(minHeight)
  const [status, setStatus] = useState('loading')
  const [reloadKey, setReloadKey] = useState(0)
  const frameRef = useRef(null)
  const timerRef = useRef(null)
  const dark = useMemo(() => (
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark'
  ), [reloadKey])

  useEffect(() => {
    setDoc(buildHtmlDocument(html))
    setStatus('loading')
    setHeight(minHeight)
  }, [html, minHeight])

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setStatus((prev) => (prev === 'ready' ? prev : 'blocked'))
    }, 2200)
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [doc, reloadKey])

  const postInit = useCallback(() => {
    const win = frameRef.current?.contentWindow
    if (!win) return
    try {
      win.postMessage({ __coisleLab: LAB_PROTOCOL, type: 'init', dark }, '*')
    } catch { /* sandboxed host may block */ }
  }, [dark])

  useEffect(() => {
    const onMessage = (event) => {
      const frame = frameRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const data = event.data
      if (!data || typeof data !== 'object' || data.__coisleLab !== LAB_PROTOCOL) return
      if (data.type === 'ready') {
        setStatus('ready')
        if (timerRef.current) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
        postInit()
      } else if (data.type === 'height') {
        const next = Number(data.height)
        if (Number.isFinite(next)) setHeight(clamp(Math.round(next), minHeight, maxHeight))
      } else if (data.type === 'event') {
        onEvent?.(`html:${String(data.name || 'event').slice(0, 80)}`, data.payload)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [postInit, onEvent, minHeight, maxHeight])

  useEffect(() => {
    if (status === 'ready') postInit()
  }, [status, postInit])

  return (
    <div className={`lab-sandbox-frame ${className}`.trim()}>
      {status === 'blocked' ? (
        <div className="lab-html-fallback" role="status">
          <div className="lab-html-fallback-head">
            <strong>沙箱脚本没有响应</strong>
            <button
              type="button"
              className="lab-chip"
              onClick={() => {
                setStatus('loading')
                setReloadKey((key) => key + 1)
              }}
            >
              重试
            </button>
          </div>
          <p>浏览器可能拦截了 iframe 或内联脚本。小游戏的静态说明仍可阅读，但动态交互不可用。</p>
        </div>
      ) : null}
      <iframe
        key={reloadKey}
        ref={frameRef}
        className="lab-html-frame"
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={doc}
        style={{ height: `${height}px` }}
        onLoad={() => {
          postInit()
          if (timerRef.current) clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => {
            setStatus((prev) => (prev === 'ready' ? prev : 'blocked'))
          }, 1800)
        }}
      />
    </div>
  )
}