import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, Plus, Settings2 } from 'lucide-react'
import CoisleMark from '../components/CoisleMark.jsx'

export default function ModelPill({ profiles = [], activeId, onSelect, onManage, onCreate, offline }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const active = profiles.find((p) => p.id === activeId) || profiles[0]
  const ready = Boolean(active && (active.hasKey || active.type === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(active.baseUrl || '')))

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="model-pill" onClick={() => setOpen((v) => !v)}>
        <span className="model-pill-mark" aria-hidden="true"><CoisleMark size={16} strokeWidth={1.5} /></span>
        <span
          className={`model-pill-status${offline || !ready ? ' is-warn' : ''}`}
          title={offline || !ready ? '未就绪' : '已就绪'}
        />
        <span className="model-pill-name">{active ? active.model : '未配置模型'}</span>
        {active && <span className="model-pill-sub">{active.name}</span>}
        <ChevronDown size={13} style={{ color: 'var(--ink-3)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            className="model-pill-menu"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.985 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="ui-mono" style={{ padding: '8px 10px 6px' }}>选择模型</div>
            {profiles.length ? profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                className="home-list-item"
                style={{ width: '100%', margin: 0, borderRadius: 10, padding: '8px 10px' }}
                onClick={() => { onSelect?.(p.id); setOpen(false) }}
              >
                <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                  <span style={{ color: 'var(--ink-0)', fontWeight: 500, fontSize: 12.5 }}>{p.model}</span>
                  <span style={{ color: 'var(--ink-3)', fontSize: 10.5 }}>{p.name} · {p.type}</span>
                </span>
                <span style={{ marginLeft: 'auto' }}>
                  {p.id === activeId && <Check size={14} color="var(--accent)" />}
                </span>
              </button>
            )) : (
              <div className="ui-muted" style={{ padding: '8px 10px' }}>还没有配置。添加一个 API 后即可对话。</div>
            )}
            <div style={{ height: 1, background: 'var(--line)', margin: '5px 4px' }} />
            <button type="button" className="home-list-item" style={{ width: '100%', margin: 0, borderRadius: 10, padding: '8px 10px' }} onClick={() => { setOpen(false); onManage?.() }}>
              <Settings2 size={13} /> <span>管理模型与 API</span>
            </button>
            <button type="button" className="home-list-item" style={{ width: '100%', margin: 0, borderRadius: 10, padding: '8px 10px' }} onClick={() => { setOpen(false); onCreate?.() }}>
              <Plus size={13} /> <span>添加配置</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}