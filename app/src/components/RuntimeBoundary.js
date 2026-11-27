import React from 'react'

// Kept as .js with createElement so its state transitions can be exercised by the
// standalone Node boundary suite without a browser or a JSX transform.
const LAST_ERROR_KEY = 'coisle.lastClientError'
const CHUNK_RELOAD_KEY = 'coisle.chunkReload'
const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed/i

function describe(error, info) {
  const detail = {
    message: String(error?.message || error || '未知错误').slice(0, 600),
    at: new Date().toISOString(),
    href: '',
    ua: '',
    componentStack: String(info?.componentStack || '').slice(0, 4000),
  }
  try { detail.href = String(window.location.href).slice(0, 500) } catch { /* ignore */ }
  try { detail.ua = String(navigator.userAgent).slice(0, 300) } catch { /* ignore */ }
  return detail
}

function report(detail, label) {
  try { window.localStorage.setItem(LAST_ERROR_KEY, JSON.stringify(detail)) } catch { /* ignore */ }
  import('../lib/api.js')
    .then(({ appendEventsApi }) => appendEventsApi([{
      id: `evt_client_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      at: detail.at,
      actor: 'user',
      type: 'client.render_error',
      requestId: `clienterr_${Date.now().toString(36)}`,
      payload: {
        label: String(label || '').slice(0, 60),
        message: detail.message,
        componentStack: detail.componentStack.slice(0, 1500),
        href: detail.href,
        ua: detail.ua,
      },
    }])).catch(() => {})
}

export default class RuntimeBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null, resetKey: props.resetKey, detail: null }
    this.retry = this.retry.bind(this)
    this.copyDetail = this.copyDetail.bind(this)
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  static getDerivedStateFromProps(props, state) {
    if (state.resetKey !== props.resetKey) return { error: null, resetKey: props.resetKey }
    return null
  }

  componentDidCatch(error, info) {
    const detail = describe(error, info)
    console.error(`[coisle] ${this.props.label || 'view'} render error`, error, info)
    try {
      if (CHUNK_ERROR.test(detail.message)) {
        // 部署换了资源指纹后，旧页面懒加载的 chunk 会 404；自动刷新一次拿新 HTML。
        if (window.sessionStorage.getItem(CHUNK_RELOAD_KEY) !== '1') {
          window.sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
          window.location.reload()
          return
        }
      }
    } catch { /* ignore */ }
    report(detail, this.props.label)
    this.setState({ detail })
  }

  retry() {
    this.setState({ error: null, detail: null })
  }

  copyDetail() {
    const detail = this.state.detail || describe(this.state.error, null)
    try { navigator.clipboard?.writeText(JSON.stringify(detail, null, 2)).catch(() => {}) } catch { /* ignore */ }
  }

  render() {
    if (!this.state.error) {
      try {
        if (window.sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1') {
          window.setTimeout(() => window.sessionStorage.removeItem(CHUNK_RELOAD_KEY), 0)
        }
      } catch { /* ignore */ }
      return this.props.children
    }
    const label = typeof this.props.label === 'string' && this.props.label ? this.props.label : '此内容'
    const view = this.props.variant === 'view'
    if (!view) {
      return React.createElement(
        'div',
        {
          role: 'note',
          style: { width: '100%', padding: '10px 14px', borderRadius: 'var(--r-soft)', border: '1px solid var(--line)', background: 'var(--bg-glass)', color: 'var(--ink-2)', fontSize: 12 },
        },
        `${label}暂时无法显示，已安全忽略。`,
      )
    }
    const detail = this.state.detail
    return React.createElement(
      'div',
      {
        role: 'alert',
        style: { minHeight: '50vh', display: 'grid', placeItems: 'center', padding: 32, background: 'var(--bg-0)' },
      },
      React.createElement('div', { style: { maxWidth: 460, textAlign: 'center', display: 'grid', gap: 12 } },
        React.createElement('div', { className: 'serif-display', style: { fontSize: 26 } }, `${label}暂时无法显示`),
        React.createElement('div', { className: 'ui-muted' }, '其他数据已保留。你可以重新加载页面后继续。'),
        detail ? React.createElement('div', {
          className: 'ui-mono',
          style: { fontSize: 11, lineHeight: 1.5, textAlign: 'left', maxHeight: 120, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', padding: '8px 10px', borderRadius: 'var(--r-soft)', border: '1px solid var(--line)', background: 'var(--bg-glass)', color: 'var(--ink-2)' },
        }, detail.message) : null,
        React.createElement('div', { style: { display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' } },
          React.createElement('button', { type: 'button', className: 'ui-btn ui-btn-text ui-btn-sm', onClick: this.copyDetail }, '复制诊断信息'),
          React.createElement('button', { type: 'button', className: 'ui-btn ui-btn-text ui-btn-sm', onClick: this.retry }, '重试'),
          React.createElement('button', { type: 'button', className: 'ui-btn ui-btn-primary ui-btn-md', onClick: () => window.location.reload() }, '重新加载')))
    )
  }
}