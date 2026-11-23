import { useState } from 'react';
import { motion } from 'framer-motion';

/** PeekRating — 偷看式评分：平时隐约可见，hover 完全显现；五格依次弹性填充 */
export default function PeekRating({ value = 0, onChange, className = '', style }) {
  const [hoverVal, setHoverVal] = useState(0);
  const [peek, setPeek] = useState(false);
  const shown = hoverVal || value;

  return (
    <div
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'flex-end',
        gap: 4,
        opacity: peek ? 1 : 0.35,
        transition: 'opacity .3s',
        ...style,
      }}
      onMouseEnter={() => setPeek(true)}
      onMouseLeave={() => {
        setPeek(false);
        setHoverVal(0);
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const on = shown >= n;
        return (
          <motion.button
            key={n}
            onMouseEnter={() => setHoverVal(n)}
            onClick={() => onChange?.(n)}
            animate={{ scaleY: on ? 1 : 0.45, opacity: on ? 1 : 0.5 }}
            transition={{
              type: 'spring',
              stiffness: 400,
              damping: 20,
              delay: on ? (n - 1) * 0.04 : 0,
            }}
            style={{
              width: 10,
              height: 14 + n * 5,
              borderRadius: 3,
              border: 'none',
              cursor: 'pointer',
              originY: 1,
              background: on
                ? 'linear-gradient(var(--accent), var(--accent-2))'
                : 'var(--line-strong)',
            }}
            aria-label={`${n} 分`}
          />
        );
      })}
    </div>
  );
}
