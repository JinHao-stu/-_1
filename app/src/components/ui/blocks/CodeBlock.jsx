import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import MermaidBlock from '../../MermaidBlock.jsx'
import BlockFrame from './BlockFrame.jsx'
import { Btn } from '../ui.jsx'

const BRIDGE = 'coisle.sandbox.v1'
const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com https://esm.sh https://cdnjs.cloudflare.com",
  "img-src data: https:",
  "font-src data: https:",
  'connect-src https:',
].join('; ')

// 引导脚本：把尺寸、错误与「用户想继续问」回传给宿主。
// 沙箱不给 allow-same-origin，所以这里能做的只有渲染与上报，拿不到共屿的存储与身份。
const BOOTSTRAP = [
  '<script>(function(){',
  'var post=function(m){try{parent.postMessage(Object.assign({bridge:"' + BRIDGE + '"},m),"*")}catch(e){}};',
  'var size=function(){var h=Math.max(document.body?document.body.scrollHeight:0,140);post({type:"size",height:Math.min(h,4000)})};',
  'window.COISLE={send:function(t){post({type:"prompt",text:String(t||"").slice(0,2000)})},resize:size};',
  'window.addEventListener("error",function(e){post({type:"error",message:String(e&&e.message||"未知错误").slice(0,300)})});',
  'window.addEventListener("unhandledrejection",function(e){post({type:"error",message:"异步错误："+String((e&&e.reason&&e.reason.message)||e&&e.reason||"").slice(0,240)})});',
  'document.addEventListener("DOMContentLoaded",function(){size();setTimeout(size,400)});',
  'post({type:"ready"});',
  '})();</' + 'script>',
].join('')

function buildDoc(block) {
  const body = block.kind === 'svg'
    ? `<div style="margin:0;font:500 14px system-ui">${block.code}</div>`
    : block.code
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<base target="_blank">',
    '<style>:root{color-scheme:light dark}body{margin:0;background:transparent;color:#221d2c;font:400 14px/1.6 system-ui,-apple-system,"PingFang SC",sans-serif}',
    '@media (prefers-color-scheme:dark){body{color:#e8e4f2}}img,svg{max-width:100%}</style>',
    '</head><body>',
    body,
    BOOTSTRAP,
    '</body></html>',
  ].join('')
}

/**
 * 现场生成块的沙箱渲染器。
 * 出错不静默：把错误原样回喂给模型重做（最多由用户决定重试几次），
 * 而不是悄悄退回一张内置卡片——那正是「越用越死板」的来源。
 */
export default function CodeBlock({ block, onEvent }) {
  const frameRef = useRef(null)
  const [state, setState] = useState({ ready: false, error: '', height: block.height || 480 })
  const [nonce, setNonce] = useState(0)

  const doc = useMemo(() => buildDoc(block), [block.code, block.kind, nonce])

  useEffect(() => {
    const onMessage = (event) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return
      const data = event.data
      if (!data || data.bridge !== BRIDGE) return
      if (data.type === 'size') setState((current) => ({ ...current, ready: true, height: Math.max(140, Math.min(4000, Number(data.height) || current.height)) }))
      if (data.type === 'error') setState((current) => ({ ...current, ready: true, error: String(data.message || '渲染出错').slice(0, 300) }))
      if (data.type === 'ready') setState((current) => ({ ...current, ready: true }))
      if (data.type === 'prompt' && data.text) onEvent?.('code-prompt', { prompt: String(data.text).slice(0, 2000) })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [onEvent])

  const retry = useCallback(() => {
    setState({ ready: false, error: '', height: block.height || 480 })
    setNonce((value) => value + 1)
  }, [block.height])

  const regenerate = () => onEvent?.('code-regenerate', {
    kind: block.kind,
    caption: block.caption,
    error: state.error,
    prompt: `刚才生成的「${block.caption}」渲染失败：${state.error}。请重写这段代码（kind=${block.kind}），保留同样的教学意图，不要再犯同一个错误。`,
  })

  if (block.kind === 'mermaid') {
    return (
      <BlockFrame type="code" title={block.title || '结构图'} caption={block.caption} evidence={block.evidence}>
        <MermaidBlock code={block.code} />
      </BlockFrame>
    )
  }

  return (
    <BlockFrame type="code" title={block.title || '现场生成'} caption={block.caption} evidence={block.evidence}>
      {state.error ? (
        <div className="ui-block-error" role="alert">
          <AlertTriangle size={14} /> <b>这块没渲染成功：</b>{state.error}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <Btn size="sm" variant="ghost" onClick={retry}><RefreshCw size={12} /> 再渲染一次</Btn>
            <Btn size="sm" variant="subtle" onClick={regenerate}>让 AI 重写这段代码</Btn>
          </div>
        </div>
      ) : null}
      {!state.ready && !state.error ? (
        <p className="ui-muted" style={{ margin: '6px 0' }}>{(block.loadingMessages || ['正在生成这个交互…'])[0]}</p>
      ) : null}
      <iframe
        ref={frameRef}
        title={block.caption || block.title || '现场生成的交互'}
        srcDoc={doc}
        sandbox="allow-scripts allow-popups allow-forms"
        style={{ width: '100%', height: state.height, border: 'none', display: 'block', borderRadius: 12 }}
        referrerPolicy="no-referrer"
      />
    </BlockFrame>
  )
}
