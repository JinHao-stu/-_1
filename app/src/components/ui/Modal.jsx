import React, { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'

export default function Modal({ open, onClose, title, subtitle, children, footer, width = 560 }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="ui-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}
        >
          <motion.div
            className="ui-modal"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.985 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            style={{ width: `min(${width}px, calc(100vw - 40px))` }}
            role="dialog"
            aria-modal="true"
            aria-label={title}
          >
            {(title || onClose) && (
              <div className="ui-modal-head">
                <div>
                  {title && <div className="ui-modal-title serif-display">{title}</div>}
                  {subtitle && <div className="ui-modal-subtitle">{subtitle}</div>}
                </div>
                <button type="button" className="ui-icon-btn" onClick={onClose} aria-label="关闭">
                  <X size={16} />
                </button>
              </div>
            )}
            <div className="ui-modal-body">{children}</div>
            {footer && <div className="ui-modal-foot">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}