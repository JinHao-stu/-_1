import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus, Settings2, Sparkles } from 'lucide-react'
import { REASONING_EFFORTS, effortLabel } from './chat-prefs.js'
import ThinkingIntensity from '../../motion/ThinkingIntensity.jsx'
import './ai.css'

/**
 * 对话底栏的模型选择器。菜单挂到 body（portal），按触发器位置向上/向下展开，
 * 不会被输入框或滚动容器裁切。思考强度用 0–2 三档横向滑块：拖动即时显示档位，
 * 松手写入 localStorage 并广播事件。
 */
export default function ModelSelector({
  profiles = [],
  activeId,
  onSelect,
  onManage,
  onCreate,
  offline = false,
  effort = 'medium',
  onEffortChange,
  className = '',
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const [dragEffort, setDragEffort] = useState(null)
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const active = profiles.find((profile) => profile.id === activeId) || profiles[0]
  const ready = Boolean(active && (active.hasKey || active.type === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(active.baseUrl || '')))
  const currentEffort = dragEffort || effort

  const commitEffort = (value) => {
    const next = value || currentEffort
    if (next) onEffortChange?.(next)
    setDragEffort(null)
  }

  const compute = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const margin = 12
    const gap = 10
    const width = Math.min(310, vw - margin * 2)
    const left = Math.max(margin, Math.min(rect.right - width, vw - width - margin))
    const spaceAbove = rect.top - gap - margin
    const spaceBelow = vh - rect.bottom - gap - margin
    const openUp = spaceAbove >= 260 || spaceBelow < 240
    const maxHeight = Math.max(180, Math.min(460, openUp ? spaceAbove : spaceBelow))
    setPos({
      left,
      width,
      maxHeight,
      openUp,
      top: rect.bottom + gap,
      bottom: vh - rect.top + gap,
    })
  }, [])

  useLayoutEffect(() => {
    if (!open) return undefined
    compute()
    const onResize = () => compute()
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onResize, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onResize, true)
    }
  }, [open, compute])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (triggerRef.current?.contains(event.target)) return
      if (panelRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className={`ai-model-selector ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className={`ai-model-trigger${open ? ' is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        title="切换模型与思考强度"
      >
        <span className={`ai-model-dot${ready && !offline ? '' : ' is-warn'}`} aria-hidden="true" />
        <span className="ai-model-name">{active?.model || '未配置模型'}</span>
        <span className="ai-model-effort" title="思考强度">{effortLabel(currentEffort)}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {typeof document !== 'undefined' && createPortal(
        <>
          {open && pos ? (
            <div
              ref={panelRef}
              className="ai-model-panel"
              role="menu"
              aria-label="模型与思考强度"
              style={{
                position: 'fixed',
                left: pos.left,
                width: pos.width,
                maxHeight: pos.maxHeight,
                top: pos.openUp ? 'auto' : pos.top,
                bottom: pos.openUp ? pos.bottom : 'auto',
              }}
            >
              <div className="ai-model-section-label">模型</div>
              <div className="ai-model-list">
                {profiles.length ? profiles.map((profile) => (
                  <button
                    key={profile.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={profile.id === activeId}
                    className={`ai-model-item${profile.id === activeId ? ' is-active' : ''}`}
                    onClick={() => { onSelect?.(profile.id); setOpen(false) }}
                  >
                    <span className="ai-model-item-copy">
                      <b>{profile.model || '未命名模型'}</b>
                      <small>{profile.name || profile.type}{profile.site ? ' · 站点' : ''}</small>
                    </span>
                    {profile.id === activeId ? <Check size={13} /> : null}
                  </button>
                )) : (
                  <div className="ai-model-empty">还没有配置模型。添加一个 API 后即可对话。</div>
                )}
              </div>

              <div className="ai-model-divider" />
              <div className="ai-model-section-label"><Sparkles size={10} /> 思考强度</div>
              <div className="ai-effort-quantum">
                <div className="ai-effort-slider-head">
                  <span className="ui-mono" style={{ fontSize: 9, color: 'var(--ink-3)' }}>0–2 三档 · 量子噪点</span>
                  <span className="ai-effort-slider-value">{effortLabel(currentEffort)}</span>
                </div>
                {/* 视觉与手感来自 Duoasa/antigravity-quantum-pixel-picker（MIT）：
                    WebGL2 量子噪点 + 磁吸三档。数值语义仍是 low/medium/high。 */}
                <ThinkingIntensity value={currentEffort} onChange={commitEffort} />
              </div>
              <div className="ai-model-hint">思考强度会随消息发送（reasoningEffort）；模型支持时生效。</div>

              <div className="ai-model-divider" />
              <button type="button" className="ai-model-link" onClick={() => { setOpen(false); onManage?.() }}>
                <Settings2 size={13} /> 管理模型与 API
              </button>
              <button type="button" className="ai-model-link" onClick={() => { setOpen(false); onCreate?.() }}>
                <Plus size={13} /> 添加配置
              </button>
            </div>
          ) : null}
        </>,
        document.body,
      )}
    </div>
  )
}