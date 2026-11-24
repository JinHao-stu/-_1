import React from 'react'

// Kept as .js with createElement so its state transitions can be exercised by the
// standalone Node boundary suite without a browser or a JSX transform.
export default class RuntimeBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null, resetKey: props.resetKey }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  static getDerivedStateFromProps(props, state) {
    if (state.resetKey !== props.resetKey) return { error: null, resetKey: props.resetKey }
    return null
  }

  componentDidCatch(error, info) {
    console.error(`[coisle] ${this.props.label || 'view'} render error`, error, info)
  }

  render() {
    if (!this.state.error) return this.props.children
    const label = typeof this.props.label === 'string' && this.props.label ? this.props.label : '此内容'
    const view = this.props.variant === 'view'
    return React.createElement(
      'div',
      {
        role: view ? 'alert' : 'note',
        style: view
          ? { minHeight: '50vh', display: 'grid', placeItems: 'center', padding: 32, background: 'var(--bg-0)' }
          : { width: '100%', padding: '10px 14px', borderRadius: 'var(--r-soft)', border: '1px solid var(--line)', background: 'var(--bg-glass)', color: 'var(--ink-2)', fontSize: 12 },
      },
      view
        ? React.createElement('div', { style: { maxWidth: 420, textAlign: 'center', display: 'grid', gap: 12 } },
          React.createElement('div', { className: 'serif-display', style: { fontSize: 26 } }, `${label}暂时无法显示`),
          React.createElement('div', { className: 'ui-muted' }, '其他数据已保留。你可以重新加载页面后继续。'),
          React.createElement('button', { type: 'button', className: 'ui-btn ui-btn-primary ui-btn-md', onClick: () => window.location.reload() }, '重新加载'))
        : `${label}暂时无法显示，已安全忽略。`,
    )
  }
}
