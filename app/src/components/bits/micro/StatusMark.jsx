import { useState } from 'react';
import { motion } from 'framer-motion';

const META = {
  Real: { color: 'var(--bit-green)', desc: '已完整实现，可直接使用' },
  Minimal: { color: 'var(--bit-amber)', desc: '最小可用版本，功能有限' },
  Planned: { color: 'var(--ink-3)', desc: '规划中，尚未实现' },
};

/** StatusMark — Real(绿脉冲)/Minimal(琥珀)/Planned(灰) 状态标记，hover 显示说明 */
export default function StatusMark({ status = 'Planned', className = '', style }) {
  const [show, setShow] = useState(false);
  const meta = META[status] ?? META.Planned;

  return (
    <span
      className={className}
      style={{ position: 'relative', display: 'inline-flex', ...style }}
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: meta.color,
            '--pulse-c': meta.color,
            animation: status === 'Real' ? 'bit-pulse-dot 2s ease-out infinite' : 'none',
          }}
        />
        <span style={{ color: meta.color, fontWeight: 600 }}>{status}</span>
      </span>
      {show && (
        <span
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 8px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 80,
            pointerEvents: 'none',
          }}
        >
          <motion.span
            initial={{ opacity: 0, y: 5, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 460, damping: 22 }}
            style={{
              display: 'inline-block',
              whiteSpace: 'nowrap',
              fontSize: 11.5,
              padding: '6px 12px',
              borderRadius: 8,
              background: 'var(--bg-glass-strong)',
              border: '1px solid var(--line-strong)',
              boxShadow: '0 10px 30px -8px var(--glow)',
              color: 'var(--ink-1)',
              backdropFilter: 'blur(20px)',
            }}
          >
            {meta.desc}
          </motion.span>
        </span>
      )}
    </span>
  );
}
