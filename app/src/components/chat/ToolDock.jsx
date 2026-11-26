import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  BookOpen, Check, ChevronRight, FlaskConical, ListTree, Paperclip, Plug, Plus, Puzzle, Sparkles, Timer,
} from 'lucide-react'

function MenuItem({ onSelect, icon, label, hint, checked, disabled, badge, role = 'menuitem' }) {
  return (
    <button
      type="button"
      className={`tool-dock-item${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`.trim()}
      role={role}
      tabIndex={-1}
      aria-checked={role === 'menuitemcheckbox' ? Boolean(checked) : undefined}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={() => { if (!disabled) onSelect?.() }}
    >
      <span className="tool-dock-item-icon" aria-hidden="true">{icon}</span>
      <span className="tool-dock-item-copy">
        <span className="tool-dock-item-label">{label}</span>
        {hint ? <span className="tool-dock-item-hint">{hint}</span> : null}
      </span>
      {checked ? <Check size={13} className="tool-dock-check" /> : null}
      {badge ? <span className="tool-dock-badge">{badge}</span> : null}
    </button>
  )
}

export default function ToolDock({
  onUpload,
  planMode = false,
  onTogglePlan,
  onResearch,
  onLab,
  onTimer,
  skills = [],
  plugins = [],
  onPickTool,
  onMcp,
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const rootRef = useRef(null)
  const panelRef = useRef(null)
  const triggerRef = useRef(null)
  const reduce = useReducedMotion()

  // 菜单挂在 body 上，按触发器位置计算可用空间：优先向上，空间不足时向下；
  // 高度取“可用空间”与内容上限的较小值，面板内部滚动，因此不会被任何祖先裁剪。
  const computePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger || typeof window === 'undefined') return
    const rect = trigger.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const margin = 12
    const gap = 12
    const width = Math.min(288, vw - margin * 2)
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin))
    const spaceAbove = rect.top - gap - margin
    const spaceBelow = vh - rect.bottom - gap - margin
    const openUp = spaceAbove >= spaceBelow || spaceBelow < 250
    const maxHeight = Math.max(180, Math.min(330, openUp ? spaceAbove : spaceBelow))
    const anchorX = Math.max(left + 16, Math.min(rect.left + rect.width / 2, left + width - 16))
    const panelEdgeY = openUp ? rect.top - gap : rect.bottom + gap
    const triggerEdgeY = openUp ? rect.top : rect.bottom
    setPos({
      left,
      width,
      maxHeight,
      openUp,
      top: rect.bottom + gap,
      bottom: vh - rect.top + gap,
      anchorX,
      connTop: Math.min(panelEdgeY, triggerEdgeY),
      connHeight: Math.abs(triggerEdgeY - panelEdgeY),
    })
  }, [])

  useLayoutEffect(() => {
    if (!open) return undefined
    computePosition()
    const onResize = () => computePosition()
    const onScroll = () => computePosition()
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, computePosition])

  const close = (refocus = false) => {
    setOpen(false)
    if (refocus) requestAnimationFrame(() => triggerRef.current?.focus())
  }

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      const inTrigger = rootRef.current?.contains(event.target)
      const inPanel = panelRef.current?.contains(event.target)
      if (!inTrigger && !inPanel) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const doneFocusRef = useRef(false)
  useEffect(() => {
    if (!open) { doneFocusRef.current = false; return }
    if (!pos || doneFocusRef.current) return
    doneFocusRef.current = true
    if (panelRef.current) panelRef.current.scrollTop = 0
    const first = panelRef.current?.querySelector('[role="menuitem"], [role="menuitemcheckbox"]:not(:disabled)')
    requestAnimationFrame(() => first?.focus())
  }, [open, pos])

  const focusables = () => {
    const panel = panelRef.current
    if (!panel) return []
    return [...panel.querySelectorAll('button:not(:disabled)')]
  }

  const onPanelKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close(true)
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const items = focusables()
    if (!items.length) return
    const index = items.indexOf(document.activeElement)
    let next = 0
    if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length
    else if (event.key === 'ArrowUp') next = index <= 0 ? items.length - 1 : index - 1
    else if (event.key === 'End') next = items.length - 1
    items[next]?.focus()
  }

  const pick = (item) => {
    onPickTool?.(item)
    close(true)
  }

  const skillList = (Array.isArray(skills) ? skills : []).filter((s) => s && s.name)
  const pluginList = (Array.isArray(plugins) ? plugins : []).filter((p) => p && p.name)

  return (
    <div className="tool-dock" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`tool-dock-trigger${open ? ' is-open' : ''}`.trim()}
        aria-label="添加工具、技能或插件"
        aria-haspopup="menu"
        aria-expanded={open}
        title="工具 · 技能 · 插件"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <Plus size={15} className={open ? 'tool-dock-plus is-open' : 'tool-dock-plus'} />
      </button>

      {typeof document !== 'undefined' && createPortal(
        <>
          <AnimatePresence>
          {open && pos && (
            <motion.div
              ref={panelRef}
              className="tool-dock-panel"
              role="menu"
              aria-label="工具菜单"
              onKeyDown={onPanelKeyDown}
              style={{
                position: 'fixed',
                left: pos.left,
                width: pos.width,
                maxHeight: pos.maxHeight,
                top: pos.openUp ? 'auto' : pos.top,
                bottom: pos.openUp ? pos.bottom : 'auto',
                transformOrigin: pos.openUp ? 'bottom left' : 'top left',
              }}
              initial={reduce ? false : { opacity: 0, y: pos.openUp ? 8 : -8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: pos.openUp ? 6 : -6, scale: 0.98 }}
              transition={reduce ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
            <div className="tool-dock-group">
              <div className="tool-dock-group-label">工具</div>
              <MenuItem icon={<Paperclip size={14} />} label="上传文件" hint="PDF / DOCX / TXT / MD 作为上下文" onSelect={() => { close(); onUpload?.() }} />
              <MenuItem
                role="menuitemcheckbox"
                icon={<ListTree size={14} />}
                label="计划模式"
                hint={planMode ? '已开启：模型先给结构化计划，再执行' : '先给计划，确认后再执行'}
                checked={planMode}
                onSelect={() => { onTogglePlan?.(); close(true) }}
              />
              <MenuItem icon={<BookOpen size={14} />} label="查文献" hint="Crossref / OpenAlex / S2 / arXiv" onSelect={() => { close(); onResearch?.() }} />
              <MenuItem icon={<FlaskConical size={14} />} label="交互实验" hint="内嵌可调参数的实验卡" onSelect={() => { close(); onLab?.() }} />
              <MenuItem icon={<Timer size={14} />} label="专注计时" hint="番茄钟与短专注，不上报、不打卡" onSelect={() => { close(); onTimer?.() }} />
            </div>

            <div className="tool-dock-group">
              <div className="tool-dock-group-label"><Puzzle size={11} /> 技能</div>
              {skillList.length ? skillList.slice(0, 8).map((skill) => (
                <MenuItem
                  key={skill.id || skill.name}
                  icon={<Sparkles size={13} />}
                  label={skill.name}
                  hint={skill.description || '加入本轮上下文'}
                  onSelect={() => pick({ type: 'skill', id: skill.id || skill.name, name: skill.name, description: skill.description, instructions: skill.instructions })}
                />
              )) : (
                <div className="tool-dock-empty">暂无自定义技能。可在设置中创建，或等对话沉淀卡建议。</div>
              )}
            </div>

            <div className="tool-dock-group">
              <div className="tool-dock-group-label"><Plug size={11} /> 插件</div>
              {pluginList.length ? pluginList.slice(0, 8).map((plugin) => (
                <MenuItem
                  key={plugin.id || plugin.name}
                  icon={<Plug size={13} />}
                  label={plugin.name}
                  hint={plugin.description || '已启用插件会进入每次请求' }
                  onSelect={() => pick({ type: 'plugin', id: plugin.id || plugin.name, name: plugin.name, description: plugin.description, instructions: plugin.instructions })}
                />
              )) : (
                <div className="tool-dock-empty">还没有插件包。可在「设置 → 插件与学习」中创建，或从 GitHub README 生成。</div>
              )}
              <MenuItem
                icon={<ChevronRight size={13} />}
                label="MCP Server"
                hint="已连接的远程工具由服务端自动挂载；点此配置与测试"
                onSelect={() => { close(); onMcp?.() }}
              />
            </div>

            <div className="tool-dock-foot">技能 / 插件选中后会成为可移除的上下文标签。</div>
          </motion.div>
          )}
          </AnimatePresence>
          {open && pos ? (
            <span
              className="tool-dock-connector"
              style={{ left: pos.anchorX, top: pos.connTop, height: pos.connHeight }}
              aria-hidden="true"
            />
          ) : null}
        </>,
        document.body,
      )}
    </div>
  )
}