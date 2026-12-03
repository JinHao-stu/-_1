import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'
import { Btn } from '../../components/ui/ui.jsx'
import { api, appendEventsApi } from '../../lib/api.js'
import { useEmbedSlot } from '../../lib/embed-schedule.js'
import './region.css'

const REGION_PATH = '/region/index.html'
const MANIFEST_PATH = '/region/region-manifest.json'
const BRIDGE = 'coisle.region.v1'
const READY_MS = 12000
const MAX_AUTO_RELOAD = 2
const MAX_ARTIFACT_CHARS = 64000

/** 崩溃原因要能区分：产物没部署、被主站接管、bundle 自己抛错、桥没握手。 */
function classifyFailure(frame) {
  try {
    const doc = frame?.contentDocument
    if (!doc || !doc.body) return '产物不可读（静态托管未部署 /region）'
    const text = (doc.body.innerText || '').slice(0, 400)
    if (/此页面出错了|Something went wrong|Uncaught|TypeError/.test(text)) return '自治区脚本运行时报错'
    if (/本地服务已启动|npm run build/.test(text)) return '前端未构建，静态托管顶替了接口返回'
    if (!text.trim()) return '空白页（资源 404 或桥未初始化）'
    return `界面已渲染但桥未握手：${text.slice(0, 60)}`
  } catch {
    return '跨文档不可读（沙箱或来源限制）'
  }
}

function reportEvent(event) {
  // 自治区的可观测性不能反过来拖垮界面：任何上报失败都静默
  try { appendEventsApi([event]).catch(() => {}) } catch { /* offline or local mode */ }
}

/**
 * 自治区：上游界面以独立构建产物 + iframe 沙箱接入。
 * 两边只通过 postMessage 交换最小信息（主题、身份、任务、产物），
 * 存储与设置完全分开，升级一方不会拖垮另一方。
 * 崩溃不再表现为白屏：先自检产物与桥，再有限次自动重载，最后给出可读原因与降级出口。
 */
export default function RegionView({ onNavigate, cloud = true, user = null, theme = 'light', currentConcept = null, conversationTitle = '' }) {
  const frameRef = useRef(null)
  const reloadsRef = useRef(0)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState({ phase: 'loading', reason: '' })
  const [manifest, setManifest] = useState(null)
  const [log, setLog] = useState([])
  const [attempt, setAttempt] = useState(0)
  const [brief, setBrief] = useState('')
  // 沙箱自报的实时状态：reconnecting / offline / 空（没渲染出来或已连上）
  const [liveState, setLiveState] = useState('')
  // 站长封禁态：为真时整个界面不加载 iframe，只给关停说明（真拦截在服务端 410）
  const [banned, setBanned] = useState(false)
  // 嵌入面不再自己决定要不要加载：先向全站调度层申请额度（分流 + 节流），
  // 拿不到额度就只给降级出口，不去起 iframe——防崩溃靠"少开"，不是靠"开了再救"。
  const [policy, setPolicy] = useState({ phase: 'checking', mode: '', reason: '', note: '', retryAfterMs: 0, pollIntervalMs: 0 })

  const slot = useEmbedSlot('region', { disabled: banned })
  useEffect(() => {
    if (slot.checking) { setPolicy((current) => ({ ...current, phase: 'checking' })); return }
    setPolicy({
      phase: slot.allowed ? 'allowed' : 'denied',
      mode: slot.mode,
      reason: slot.reason,
      note: slot.note,
      retryAfterMs: slot.retryAfterMs,
      pollIntervalMs: slot.pollIntervalMs,
    })
  }, [slot.checking, slot.allowed, slot.mode, slot.reason, slot.note, slot.retryAfterMs, slot.pollIntervalMs])

  const push = useCallback((payload) => {
    const frame = frameRef.current
    if (!frame?.contentWindow) return
    try { frame.contentWindow.postMessage({ bridge: BRIDGE, ...payload }, frame.src) } catch { /* frame not attached */ }
  }, [])

  // 封禁态：/region/api/health 回 410 = 站长关掉了这一片，直接给终态而不是转圈
  useEffect(() => {
    let cancelled = false
    api('/region/api/health').then(() => {
      if (!cancelled) setBanned(false)
    }).catch((error) => {
      if (cancelled) return
      if (error?.status === 410 || error?.code === 'REGION_DISABLED') setBanned(true)
    })
    return () => { cancelled = true }
  }, [attempt])

  // 产物自检：静态文件在不在、指纹是什么、同步脚本留下了哪些警告。
  useEffect(() => {
    let cancelled = false
    const check = async () => {
      try {
        const response = await fetch(`${MANIFEST_PATH}?t=${Date.now()}`, { credentials: 'same-origin' })
        if (!response.ok) {
          if (!cancelled) setStatus({ phase: 'degraded', reason: `自治区产物未部署（${response.status}）：需要构建后运行 node dev/region-sync.mjs` })
          return
        }
        const data = await response.json()
        if (cancelled) return
        setManifest(data)
        if (Array.isArray(data.warnings) && data.warnings.length) {
          setStatus((current) => (current.phase === 'ready' ? current : { phase: 'warning', reason: data.warnings[0] }))
        }
      } catch {
        if (!cancelled) setStatus({ phase: 'degraded', reason: '读不到 region-manifest.json：静态托管未覆盖 /region' })
      }
    }
    check()
    return () => { cancelled = true }
  }, [])

  // 学习者简报：只取服务端投影好的摘要文本，原始账本不进沙箱。
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    api('/api/learner-state')
      .then((data) => { if (!cancelled) setBrief(String(data?.prompt || '').slice(0, 1800)) })
      .catch(() => { if (!cancelled) setBrief('') })
    return () => { cancelled = true }
  }, [ready])

  // 上下文下行：主题、身份、当前概念、学习者简报与对话标题，让自治区像长在全站里
  useEffect(() => {
    if (!ready) return
    push({
      type: 'coisle:context',
      theme,
      user: user ? { id: String(user.id || ''), name: String(user.name || user.handle || '') } : null,
      // 只给摘要级信息：原始账本与密钥不进沙箱
      concept: currentConcept ? { id: currentConcept.id, name: currentConcept.name, mastery: currentConcept.mastery } : null,
      learnerBrief: brief || '',
      conversationTitle: String(conversationTitle || '').slice(0, 120),
      // 分流结论一起下去：沙箱里的桥据此决定心跳节奏与是否提示"重连式轮询"
      realtime: policy.mode || '',
      pollIntervalMs: policy.pollIntervalMs || 0,
      at: new Date().toISOString(),
    })
  }, [ready, theme, user, currentConcept, brief, conversationTitle, push, policy])

  /*
   * 握手补强（电平式）：沙箱的 ready 只发一次，而宿主的 message 监听可能挂得比它晚，
   * 那一次就永久丢了——之前表现为「界面明明跑着，却判成桥未响应」，只能用户手动点重载。
   * 现在未就绪期间宿主主动 ping；同时检查 iframe 文档是不是我们的产物：
   * 连 script 标签都没有说明它停在旧的坏文档上（vite 构建清空产物后就会出现），
   * 这时自动有限重载一次，不要把恢复动作推给用户。
   */
  useEffect(() => {
    if (ready) return undefined
    if (policy.phase !== 'allowed') return undefined
    let ticks = 0
    const timer = setInterval(() => {
      ticks += 1
      push({ type: 'coisle:ping' })
      let scripts = -1
      try { scripts = frameRef.current?.contentDocument?.querySelectorAll('script').length ?? -1 } catch { scripts = -1 }
      if (scripts === 0 && reloadsRef.current < MAX_AUTO_RELOAD) {
        reloadsRef.current += 1
        setStatus({ phase: 'retrying', reason: '沙箱文档是空的（多半是构建把产物清掉了）· 自动重载' })
        reportEvent({ type: 'region.reloaded', actor: 'system', payload: { reason: 'empty-frame-document', attempt: reloadsRef.current } })
        setAttempt((value) => value + 1)
      }
      if (ticks >= 12) clearInterval(timer)
    }, 1200)
    return () => clearInterval(timer)
  }, [ready, policy.phase, push, attempt])

  /*
   * 沙箱的实时状态是可读的：上游界面在自己重试时会在根节点写 data-live-connection。
   * 宿主把它读出来如实说明，而不是让用户对着「请检查网络连接、登录状态以及广告拦截器」发呆
   * ——那句话在部署形态本身不支持长连接时永远是错的。
   */
  useEffect(() => {
    if (!ready) return undefined
    let timer = null
    const read = () => {
      let state = ''
      try { state = frameRef.current?.contentDocument?.querySelector?.('[data-live-connection]')?.getAttribute('data-live-connection') || '' } catch { state = '' }
      setLiveState((current) => (current === state ? current : state))
    }
    read()
    timer = setInterval(read, 2500)
    return () => clearInterval(timer)
  }, [ready])

  // 桥看门狗：超时即判定崩溃，并做一次有限自动重载，避免用户对着白屏反复手点。
  useEffect(() => {
    if (ready) return undefined
    // 还没批下来、或被节流挡住时，iframe 根本没挂载——这时"没握手"不是崩溃。
    if (banned || policy.phase === 'checking' || policy.phase === 'denied') return undefined
    const timer = setTimeout(() => {
      const reason = classifyFailure(frameRef.current)
      // 界面自己跑得好、只是没跟宿主握手：这不是崩溃。
      // 以前这种情况会被判成"自治区没起来"并反复重载，用户看到的永远是红色故障面板，
      // 而实际上产物是正常的——这正是"专家团的自治区一直有问题"的最后一层。
      if (reason.startsWith('界面已渲染但桥未握手')) {
        setStatus({ phase: 'unlinked', reason })
        reportEvent({ type: 'region.degraded', actor: 'system', payload: { reason, mode: 'rendered-without-bridge', reloads: reloadsRef.current } })
        return
      }
      if (reloadsRef.current < MAX_AUTO_RELOAD) {
        reloadsRef.current += 1
        setStatus({ phase: 'retrying', reason: `${reason} · 自动重载 ${reloadsRef.current}/${MAX_AUTO_RELOAD}` })
        reportEvent({ type: 'region.reloaded', actor: 'system', payload: { reason, attempt: reloadsRef.current } })
        setAttempt((value) => value + 1)
        return
      }
      setStatus({ phase: 'degraded', reason })
      reportEvent({ type: 'region.degraded', actor: 'system', payload: { reason, reloads: reloadsRef.current } })
    }, READY_MS)
    return () => clearTimeout(timer)
  }, [ready, attempt, policy.phase, banned])

  useEffect(() => {
    const onMessage = (event) => {
      // 只接受同源、且带桥标识的消息，避免任意脚本伪造产物
      if (event.origin !== window.location.origin) return
      const data = event.data
      if (!data || data.bridge !== BRIDGE) return
      if (data.type === 'coisle:ready') {
        setReady(true)
        reloadsRef.current = 0
        setStatus({ phase: 'ready', reason: '' })
        reportEvent({ type: 'region.loaded', actor: 'system', payload: { hash: manifest?.indexHash || '', reloads: reloadsRef.current } })
        return
      }
      if (data.type === 'coisle:artifact' && data.artifact) {
        let payload = {}
        try {
          const raw = JSON.stringify(data.artifact.payload ?? {})
          payload = raw.length <= MAX_ARTIFACT_CHARS ? (data.artifact.payload || {}) : { truncated: true, chars: raw.length }
        } catch { payload = { unsafePayload: true } }
        const artifact = {
          kind: String(data.artifact.kind || 'note').slice(0, 20),
          id: String(data.artifact.id || '').slice(0, 80),
          title: String(data.artifact.title || '自治区产物').slice(0, 160),
          view: String(data.artifact.view || 'vault').slice(0, 20),
          payload,
        }
        setLog((items) => [`${artifact.title} · ${artifact.kind}`, ...items].slice(0, 6))
        // 先登记为有版本的产物（来源标 region、按不可信处理），再交给聊天继续。
        api('/api/region/artifact', {
          method: 'POST',
          body: { id: artifact.id, kind: artifact.kind, title: artifact.title, view: artifact.view, payload: artifact.payload },
        }).catch(() => null)
        // 沙箱内容一律按不可信外部产物处理：显式标注来源，不与用户本人的话混为一谈
        onNavigate?.('chat', { prompt: `【来自自治区 · 外部产物，未经全站查证】\n我把自治区的「${artifact.title}」带回来了，请基于它继续，并按外部内容对待。` })
        return
      }
      if (data.type === 'coisle:task' && data.text) {
        onNavigate?.('chat', { prompt: `【来自自治区 · 未校验内容】\n${String(data.text).slice(0, 2000)}` })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [onNavigate, manifest])

  const src = useMemo(() => {
    const base = cloud ? REGION_PATH : `${REGION_PATH}?local=1`
    return attempt ? `${base}${base.includes('?') ? '&' : '?'}r=${attempt}` : base
  }, [cloud, attempt])

  const reload = useCallback((manual) => {
    if (manual) reloadsRef.current = 0
    setReady(false)
    setStatus({ phase: 'loading', reason: '' })
    setAttempt((value) => value + 1)
  }, [])

  const degraded = status.phase === 'degraded'
  const throttled = policy.phase === 'denied'

  // 站长封禁是终态：不申请额度、不挂 iframe、不重试，只说明去哪儿恢复。
  if (banned) {
    return (
      <div className="region-shell">
        <header className="region-bar">
          <div className="ui-row" style={{ gap: 8 }}>
            <span className="ui-mono" style={{ fontSize: 10.5, opacity: 0.7 }}>自治区 · 独立沙箱</span>
            <span className="ui-tag ui-tag-outline">已由站长关闭</span>
          </div>
        </header>
        <div className="region-note">
          <ShieldCheck size={12} /> <b>这一片区域已被关闭，界面没有加载。</b>
          <div style={{ marginTop: 8, fontSize: 11, opacity: 0.75 }}>
            关闭在服务端生效：自治区的接口一律返回 410，即使有人直接打开静态地址也拿不到任何数据。
            恢复入口在管理面板 → 站点管理 → 自治区开关。
          </div>
        </div>
      </div>
    )
  }

  if (throttled) {
    return (
      <div className="region-shell">
        <header className="region-bar">
          <div className="ui-row" style={{ gap: 8 }}>
            <span className="ui-mono" style={{ fontSize: 10.5, opacity: 0.7 }}>自治区 · 独立沙箱</span>
            <span className="ui-tag ui-tag-outline">已限流 · 未加载</span>
          </div>
          <div className="ui-row" style={{ gap: 8 }}>
            <Btn size="sm" variant="ghost" onClick={() => slot.retry()}><RefreshCw size={12} /> 再申请一次</Btn>
            <a className="ui-btn ui-btn-subtle ui-btn-sm" href="/region/index.html" target="_blank" rel="noreferrer"><ExternalLink size={12} /> 新窗口打开</a>
          </div>
        </header>
        <div className="region-note">
          <ShieldCheck size={12} /> <b>全站调度没放行，所以这一面没加载。</b>{policy.reason}
          {policy.retryAfterMs ? <span style={{ marginLeft: 6 }}>约 {Math.ceil(policy.retryAfterMs / 1000)} 秒后可再开。</span> : null}
          <div style={{ marginTop: 8, fontSize: 11, opacity: 0.75 }}>
            这是有意的：嵌入面各自起 iframe、长连接与轮询会互相挤爆，"自治区一直有问题"里就有一层是并发过载。
            想现在就进去，用右上角新窗口打开；想放宽，去设置里把预算档位调高。
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="region-shell">
      <header className="region-bar">
        <div className="ui-row" style={{ gap: 8 }}>
          <span className="ui-mono" style={{ fontSize: 10.5, opacity: 0.7 }}>自治区 · 独立沙箱</span>
          <span className={`ui-tag ${ready ? 'ui-tag-accent' : status.phase === 'unlinked' ? 'ui-tag-outline' : 'ui-tag-outline'}`}>
            {policy.phase === 'checking' ? '申请额度中' : policy.phase === 'denied' ? '已限流 · 未加载' : ready ? '桥已连接' : status.phase === 'retrying' ? '自动重载中' : status.phase === 'warning' ? '产物有告警' : status.phase === 'unlinked' ? '界面已加载 · 桥未响应' : '等待加载'}
          </span>
          {manifest?.indexHash ? <span className="ui-mono" style={{ fontSize: 10, opacity: 0.55 }}>{manifest.indexHash}</span> : null}
        </div>
        <div className="ui-row" style={{ gap: 8 }}>
          {log.length ? <span className="ui-muted" style={{ fontSize: 11 }}>{log[0]}</span> : null}
          <Btn size="sm" variant="ghost" onClick={() => reload(true)}><RefreshCw size={12} /> 重载</Btn>
          <a className="ui-btn ui-btn-subtle ui-btn-sm" href={src} target="_blank" rel="noreferrer"><ExternalLink size={12} /> 新窗口</a>
        </div>
      </header>
      {status.phase === 'unlinked' ? (
        <div className="region-note">
          <ShieldCheck size={12} /> <b>界面正常，宿主桥没应答。</b>自治区可以自己用；
          与全站的双向通道需要重新同步产物（node dev/region-sync.mjs）后才会生效。
        </div>
      ) : null}
      {degraded ? (
        <div className="region-note" style={{ borderColor: 'rgba(192,57,43,0.4)' }}>
          <AlertTriangle size={12} /> <b>自治区没起来。</b>{status.reason}
          <div className="ui-row" style={{ gap: 8, marginTop: 8 }}>
            <Btn size="sm" variant="subtle" onClick={() => reload(true)}>再试一次</Btn>
            <Btn size="sm" variant="ghost" onClick={() => onNavigate?.('chat', { prompt: '自治区加载失败，我们直接在主站继续：' })}>在聊天里继续</Btn>
          </div>
          <div className="ui-muted" style={{ fontSize: 11, marginTop: 6 }}>
            这里失败不影响全站其它部分；沙箱与全站的数据完全隔离。本地模式请确认已 <code>cd app &amp;&amp; npm run build</code> 并运行 <code>node dev/region-sync.mjs</code>。
          </div>
        </div>
      ) : (
        <div className="region-note">
          <ShieldCheck size={12} /> 自治区的设置、密钥与数据都独立存放，不与全站共用；这里跑不了本地引擎进程，需要工程级执行时走桌面端或外部 agent 服务。
          {status.phase === 'warning' ? <span className="ui-muted"> · 产物告警：{status.reason}</span> : null}
        </div>
      )}
      {ready && (liveState === 'reconnecting' || liveState === 'offline') ? (
        <div className="region-note" role="status">
          <AlertTriangle size={12} /> <b>界面已连上，但沙箱自己的实时通道没通（{liveState === 'offline' ? '离线' : '重连中'}）。</b>
          这不是你的网络、登录状态或广告拦截器的问题：当前部署形态的函数是请求/响应式，
          撑不起上游那种需要持续打开的连接，所以聊天里的新回复不会自己冒出来。
          <div className="ui-row" style={{ gap: 8, marginTop: 8 }}>
            <Btn size="sm" variant="ghost" onClick={() => reload(false)}><RefreshCw size={12} /> 重试连接</Btn>
            <a className="ui-btn ui-btn-subtle ui-btn-sm" href={src} target="_blank" rel="noreferrer"><ExternalLink size={12} /> 新窗口打开</a>
          </div>
          <div className="ui-muted" style={{ fontSize: 11, marginTop: 6 }}>
            彻底解决需要上游支持"短连接 + 拉增量"的实时模式，或把自治区放到能维持长连接的环境里。
            上游产物不是我能改的源码，所以这里先把状态如实读出来告诉你，不再让界面把责任推给你的网络。
          </div>
        </div>
      ) : null}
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
