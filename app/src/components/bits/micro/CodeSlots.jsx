import { motion } from 'framer-motion';
import { Check } from 'lucide-react';

/** CodeSlots — 证据代码槽：多槽依次入场点亮，filled 槽显示对勾填充 */
export default function CodeSlots({ slots = [], className = '', style }) {
  return (
    <div className={className} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', ...style }}>
      {slots.map((s, i) => {
        const filled = !!s.filled;
        return (
          <motion.div
            key={`${s.label}-${i}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.12, type: 'spring', stiffness: 300, damping: 24 }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 14px',
              borderRadius: 'var(--r-pill)',
              fontSize: 12.5,
              border: `1px ${filled ? 'solid' : 'dashed'} ${
                filled ? 'var(--bit-green)' : 'var(--line-strong)'
              }`,
              background: filled
                ? 'color-mix(in srgb, var(--bit-green) 12%, transparent)'
                : 'transparent',
              color: filled ? 'var(--bit-green)' : 'var(--ink-3)',
            }}
          >
            {filled ? (
              <Check size={13} />
            ) : (
              <span style={{ width: 13, height: 1, background: 'var(--line-strong)' }} />
            )}
            {s.label}
          </motion.div>
        );
      })}
    </div>
  );
}
