import React, { useEffect, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import Splash from './views/Splash.jsx'
import Shell from './views/Shell.jsx'
import { AppProvider } from './lib/app-context.jsx'
import { SessionProvider } from './lib/session-context.jsx'
import { CLOUD } from './lib/api.js'
import AchievementLayer from './components/AchievementLayer.jsx'
import RuntimeBoundary from './components/RuntimeBoundary.js'
import BadgeView, { readBadgeRoute } from './views/badge/BadgeView.jsx'

// COISLE 共屿 · 应用根
// 首次进入播放品牌开屏；之后直接落在「对话」入口。
// 数据层在 AppProvider 中启动（开屏期间并行读取本地工作台）。

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('[coisle] render error', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ height: '100vh', display: 'grid', placeItems: 'center', padding: 32, background: 'var(--bg-0)' }}>
          <div style={{ maxWidth: 480, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="serif-display" style={{ fontSize: 30 }}>页面遇到一个错误</div>
            <div className="ui-muted">{String(this.state.error?.message || this.state.error)}</div>
            <div className="ui-mono">{CLOUD ? '数据已保存到 Qoder 云端；刷新后仍会保留。' : '数据仍在本地；刷新不会丢失笔记与闪卡。'}</div>
            <button type="button" className="ui-btn ui-btn-primary ui-btn-md" onClick={() => window.location.reload()}>重新加载</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  // 每次冷启动/刷新都播放品牌开屏，让评委和用户看到完整入场
  const [stage, setStage] = useState('splash')
  const [pendingPrompt, setPendingPrompt] = useState(null)
  const [badge, setBadge] = useState(() => readBadgeRoute())

  useEffect(() => {
    const onHash = () => setBadge(readBadgeRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // 从名片页「打个招呼」进来：把名片信息变成第一条对话
  useEffect(() => {
    if (badge) return
    let raw = ''
    try { raw = sessionStorage.getItem('coisle.badgeGreet') || '' } catch { raw = '' }
    if (!raw) return
    try { sessionStorage.removeItem('coisle.badgeGreet') } catch { /* ignore */ }
    try {
      const info = JSON.parse(raw)
      setPendingPrompt({
        id: `badge_${Date.now().toString(36)}`,
        text: `我刚扫了「${info.name || '一位学习者'}」的 COISLE 名片（${info.code || ''}）。ta 的状态是：${info.status || '正在学习'}。请先根据名片猜测 ta 可能正在学什么、卡在哪，再给我三个具体、不冒犯的开场问题。`,
      })
      setStage('harness')
    } catch { /* ignore */ }
  }, [badge])

  const finish = (prompt = '') => {
    const text = String(prompt || '').trim()
    if (text) setPendingPrompt({ id: Date.now(), text })
    setStage('harness')
  }

  if (badge) {
    return (
      <ErrorBoundary>
        <BadgeView
          route={badge}
          onEnter={() => {
            try { history.replaceState(null, '', `${window.location.pathname}${window.location.search}`) } catch { /* ignore */ }
            setBadge(null)
            setStage('harness')
          }}
        />
      </ErrorBoundary>
    )
  }

  return (
    <ErrorBoundary>
      <AppProvider>
        <SessionProvider>
        <div className="app-root">
          {stage === 'harness' && <AchievementLayer />}
          <AnimatePresence mode="wait">
            {stage === 'splash' ? (
              <Splash key="splash" onDone={finish} />
            ) : (
              <RuntimeBoundary key="workspace" label="工作台" variant="view" resetKey={stage}>
                <Shell
                  key="harness"
                  pendingPrompt={pendingPrompt}
                  onPromptConsumed={() => setPendingPrompt(null)}
                />
              </RuntimeBoundary>
            )}
          </AnimatePresence>
        </div>
        </SessionProvider>
      </AppProvider>
    </ErrorBoundary>
  )
}