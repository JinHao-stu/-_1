import React from 'react'
import { motion } from 'framer-motion'
import { Bot, ChevronsLeft, ChevronsRight, Moon, Pin, PinOff, Sun } from 'lucide-react'
import CoisleMark from './CoisleMark.jsx'

function renderIcon(icon) {
  if (!icon) return null
  if (typeof icon === 'function' || (typeof icon === 'object' && icon.$$typeof)) {
    return React.createElement(icon, { size: 18, strokeWidth: 1.45 })
  }
  return icon
}

/** SideRail — 悬浮标签导航：独立圆钮 + 常显标签 + 可拖拽宽度 / 收起 */
export default function SideRail({
  items = [],
  onItem,
  theme = 'light',
  onToggleTheme,
  title = 'COISLE',
  width = 206,
  collapsed = false,
  dragging = false,
  onToggleCollapse,
  auto = true,
  onToggleAuto,
  agents = [],
  activeAgentId = '',
  onAgent,
  onAllAgents,
}) {
  return (
    <div
      className={`side-rail${collapsed ? ' is-collapsed' : ''}${width < 132 ? ' is-compact' : ''}${dragging ? ' is-dragging' : ''}`}
      style={{ width: collapsed ? 66 : width }}
    >
      <motion.nav
        className="side-rail-panel"
        initial={{ opacity: 0, x: -18 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      >
        <button type="button" className="side-rail-brand" onClick={onToggleCollapse} title={collapsed ? '展开侧栏' : '收起侧栏'}>
          <span className="side-rail-monogram side-rail-mark"><CoisleMark size={26} strokeWidth={1.45} /></span>
          <span className="side-rail-word">{title}</span>
        </button>
        <div className="side-rail-rule" />
        {agents.length ? (
          <div className="side-rail-roster">
            <div className="side-rail-roster-head">
              <span>BOTS · 花名册</span>
              <button type="button" onClick={onAllAgents}>全部</button>
            </div>
            <div className="side-rail-bot-strip">
              {agents.slice(0, 4).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`side-rail-bot${item.id === activeAgentId ? ' is-active' : ''}`}
                  onClick={() => onAgent?.(item)}
                  title={`${item.name}${item.desc ? ` · ${item.desc}` : ''}`}
                >
                  <span className="side-rail-bot-avatar">
                    {React.createElement(item.icon || Bot, { size: 15, strokeWidth: 1.6 })}
                  </span>
                  <span className="side-rail-bot-name">{item.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="side-rail-items">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              className={`side-rail-item${it.active ? ' is-active' : ''}`}
              onClick={() => onItem?.(it.id)}
              aria-label={it.label}
              title={it.label}
            >
              <span className="side-rail-icon">{renderIcon(it.icon)}</span>
              <span className="side-rail-label">{it.label}</span>
            </button>
          ))}
        </div>
      </motion.nav>

      <div className="side-rail-actions">
        <button
          type="button"
          className="side-rail-toggle"
          onClick={onToggleAuto}
          title={auto ? '自动收展：移入展开，移出收回（点击改为手动）' : '手动收展：点击 Logo 展开/收回（点击改为自动）'}
          aria-label={auto ? '切换为手动收展' : '切换为自动收展'}
        >
          {auto ? <Pin size={15} /> : <PinOff size={15} />}
        </button>
        <button
          type="button"
          className="side-rail-toggle side-rail-chevron"
          onClick={onToggleCollapse}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        >
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        </button>
        <motion.button
          type="button"
          className="side-rail-theme"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? '回到浅色' : '深色模式'}
          title={theme === 'dark' ? '回到浅色' : '深色模式'}
          whileTap={{ scale: 0.94 }}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        >
          {theme === 'dark' ? <Sun size={17} strokeWidth={1.45} /> : <Moon size={17} strokeWidth={1.45} />}
        </motion.button>
      </div>
    </div>
  )
}