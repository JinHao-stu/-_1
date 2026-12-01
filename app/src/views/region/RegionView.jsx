import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'
import { Btn } from '../../components/ui/ui.jsx'
import './region.css'

const REGION_PATH = '/region/index.html'
const BRIDGE = 'coisle.region.v1'

/**
 * 自治区：上游界面以独立构建产物 + iframe 沙箱接入。
 * 两边只通过 postMessage 交换最小信息（主题、身份、任务、产物），
 * 存储与设置完全分开，升级一方不会拖垮另一方。
 */
export default function RegionView({ onNavigate, onLegacy, cloud = true, user = null, theme = 'light', currentConcept = null, conversationTitle = '' }) {
  const frameRef = useRef(null)
  const [ready, setReady] = useState(false)
  const [log, setLog] = useState([])

  const push = useCallback((payload) => {
    const frame = frameRef.current
    if (!frame?.contentWindow) return
    try { frame.contentWindow.postMessage({ bridge: BRIDGE, ...payload }, frame.src) } catch { /* frame not attached */ }
  }, [])

  // 上下文下行：主题、身份、当前概念与对话，让自治区看起来像长在全站里
  useEffect(() => {
    if (!ready) return
    push({
      type: 'coisle:context',
      theme,
      user: user ? { id: String(user.id || ''), name: String(user.name || user.handle || '') } : null,
      concept: currentConcept ? { id: currentConcept.id, name: currentConcept.name, mastery: currentConcept.mastery } : null,
      conversationTitle: String(conversationTitle || '').slice(0, 120),
      at: new Date().toISOString(),
    })
  }, [ready, theme, user, currentConcept, conversationTitle, push])

  useEffect(() => {
    const onMessage = (event) => {
      // 只接受同源、且带桥标识的消息，避免任意脚本伪造产物
      if (event.origin !== window.location.origin) return
      const data = event.data
      if (!data || data.bridge !== BRIDGE) return
      if (data.type === 'coisle:ready') { setReady(true); return }
      if (data.type === 'coisle:artifact' && data.artifact) {
        const artifact = {
          kind: String(data.artifact.kind || 'note').slice(0, 20),
          id: String(data.artifact.id || '').slice(0, 80),
          title: String(data.artifact.title || '自治区产物').slice(0, 160),
          view: String(data.artifact.view || 'vault').slice(0, 20),
          payload: data.artifact.payload && typeof data.artifact.payload === 'object' ? data.artifact.payload : {},
        }
        setLog((items) => [`${artifact.title} · ${artifact.kind}`, ...items].slice(0, 6))
        onNavigate?.('chat', { prompt: `我把自治区的「${artifact.title}」带回来了，请基于它继续。` })
        return
      }
      if (data.type === 'coisle:task' && data.text) {
        onNavigate?.('chat', { prompt: String(data.text).slice(0, 2000) })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [onNavigate])

  const src = useMemo(() => (cloud ? REGION_PATH : `${REGION_PATH}?local=1`), [cloud])

  return (
    <div className="region-shell">
      <header className="region-bar">
        <div className="ui-row" style={{ gap: 8 }}>
          <Btn size="sm" variant="ghost" onClick={() => onLegacy?.()}><ArrowLeft size={12} /> 旧版专家团</Btn>
          <span className="ui-mono" style={{ fontSize: 10.5, opacity: 0.7 }}>自治区 · 独立沙箱</span>
          <span className={`ui-tag ${ready ? 'ui-tag-accent' : 'ui-tag-outline'}`}>{ready ? '桥已连接' : '等待加载'}</span>
        </div>
        <div className="ui-row" style={{ gap: 8 }}>
          {log.length ? <span className="ui-muted" style={{ fontSize: 11 }}>{log[0]}</span> : null}
          <Btn size="sm" variant="ghost" onClick={() => { setReady(false); frameRef.current?.contentWindow?.location.reload() }}><RefreshCw size={12} /> 重载</Btn>
          <a className="ui-btn ui-btn-subtle ui-btn-sm" href={REGION_PATH} target="_blank" rel="noreferrer"><ExternalLink size={12} /> 新窗口</a>
        </div>
      </header>
      <div className="region-note">
        <ShieldCheck size={12} /> 自治区的设置、密钥与数据都独立存放，不与全站共用；这里跑不了本地引擎进程，需要工程级执行时走桌面端或外部 agent 服务。
      </div>
      <iframe
        ref={frameRef}
        className="region-frame"
        title="共屿自治区"
        src={src}
        // 需要写文件与本地存储：自治区自己管自己的配置，因此允许 same-origin，但不给顶层导航权
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
        allow="clipboard-read; clipboard-write; fullscreen"
        referrerPolicy="no-referrer"
        onLoad={() => push({ type: 'coisle:hello' })}
      />
    </div>
  )
}
