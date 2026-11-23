import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

/** WarmTooltip — 温暖提示气泡：淡入 + 微弹跳 + 柔光 */
export default function WarmTooltip({ content, children, side = 'top', className = '', style }) {
  const [show, setShow] = useState(false);

  return (
    <span
      className={className}
      style={{ position: 'relative', display: 'inline-flex', ...style }}
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
    >
      {children}
      <AnimatePresence>
        {show && (
          <span
            style={{
              position: 'absolute',
              [side === 'top' ? 'bottom' : 'top']: 'calc(100% + 10px)',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 70,
              pointerEvents: 'none',
            }}
          >
            <motion.span
              initial={{ opacity: 0, y: side === 'top' ? 6 : -6, scale: 0.85 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
              transition={{ type: 'spring', stiffness: 460, damping: 19 }}
              style={{
                display: 'inline-block',
                whiteSpace: 'nowrap',
                fontSize: 12,
                padding: '7px 13px',
                borderRadius: 10,
                background: 'var(--bg-glass-strong)',
                border: '1px solid var(--line-strong)',
                boxShadow: '0 8px 28px -6px var(--glow)',
                color: 'var(--ink-1)',
                backdropFilter: 'blur(20px)',
              }}
            >
              {content}
            </motion.span>
          </span>
        )}
      </AnimatePresence>
    </span>
  );
}
