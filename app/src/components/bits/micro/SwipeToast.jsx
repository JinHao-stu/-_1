import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Undo2, X } from 'lucide-react';

/** SwipeToast — 滑入提示条：自动滑出，支持撤销按钮 */
export default function SwipeToast({ toast, duration = 4000, className = '', style }) {
  const [local, setLocal] = useState(null);

  // toast 变化时重新展示
  useEffect(() => {
    setLocal(toast ?? null);
  }, [toast]);

  // 自动滑出
  useEffect(() => {
    if (!local) return;
    const t = setTimeout(() => setLocal(null), duration);
    return () => clearTimeout(t);
  }, [local, duration]);

  return (
    <AnimatePresence>
      {local && (
        <motion.div
          key={local.id ?? local.message}
          initial={{ y: 24, x: 60, opacity: 0 }}
          animate={{ y: 0, x: 0, opacity: 1 }}
          exit={{ x: 80, opacity: 0, transition: { duration: 0.25 } }}
          transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          className={className}
          style={{
            position: 'fixed', right: 24, bottom: 24, zIndex: 1400,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 12,
            maxWidth: 'min(520px, calc(100vw - 48px))',
            pointerEvents: 'auto',
            padding: '10px 12px 10px 18px',
            borderRadius: 'var(--r-pill)',
            background: 'var(--bg-glass-strong)',
            border: '1px solid var(--line-strong)',
            backdropFilter: 'blur(24px)',
            boxShadow: 'var(--card-shadow)',
            fontSize: 13.5,
            color: 'var(--ink-0)',
            ...style,
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{local.message ?? local.text}</span>
          {typeof local.undo === 'function' && (
            <button
              onClick={() => {
                local.undo();
                setLocal(null);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                border: 'none',
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                fontSize: 12.5,
                fontWeight: 600,
                padding: '5px 12px',
                borderRadius: 'var(--r-pill)',
                cursor: 'pointer',
              }}
            >
              <Undo2 size={13} />
              撤销
            </button>
          )}
          <button
            onClick={() => setLocal(null)}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'var(--ink-2)',
              cursor: 'pointer',
              display: 'flex',
              padding: 3,
            }}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
