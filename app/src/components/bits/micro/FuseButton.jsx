import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Zap } from 'lucide-react';

/** FuseButton — 蓄能按钮：按住蓄满才触发，松手快速衰减 */
export default function FuseButton({ onFused, label = '长按蓄能', className = '', style }) {
  const [progress, setProgress] = useState(0); // 0 ~ 1
  const [flash, setFlash] = useState(false);
  const holding = useRef(false);
  const done = useRef(false);

  // rAF 循环：按住增长，松手衰减
  useEffect(() => {
    const tick = () => {
      setProgress((p) => {
        if (done.current) return 0;
        if (holding.current) return Math.min(1, p + 0.017);
        return Math.max(0, p - 0.05);
      });
      requestAnimationFrame(tick);
    };
    const raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // 蓄满触发
  useEffect(() => {
    if (progress >= 1 && !done.current) {
      done.current = true;
      onFused?.();
      setFlash(true);
      setTimeout(() => {
        done.current = false;
        setFlash(false);
        setProgress(0);
      }, 700);
    }
  }, [progress, onFused]);

  const down = () => {
    if (!done.current) holding.current = true;
  };
  const up = () => {
    holding.current = false;
  };

  return (
    <motion.button
      onPointerDown={down}
      onPointerUp={up}
      onPointerLeave={up}
      animate={flash ? { scale: [1, 1.08, 1] } : { scale: 1 }}
      transition={{ duration: 0.45 }}
      className={className}
      style={{
        position: 'relative',
        overflow: 'hidden',
        padding: '12px 26px',
        borderRadius: 'var(--r-pill)',
        border: `1px solid ${progress > 0 ? 'var(--accent)' : 'var(--line-strong)'}`,
        background: 'var(--bg-glass)',
        color: 'var(--ink-0)',
        fontSize: 13.5,
        fontWeight: 600,
        cursor: 'pointer',
        userSelect: 'none',
        touchAction: 'none',
        boxShadow: flash ? '0 0 28px var(--glow)' : 'none',
        ...style,
      }}
    >
      {/* 蓄能填充层 */}
      <span
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: `${progress * 100}%`,
          background: 'linear-gradient(90deg, var(--accent-soft), var(--accent-2-soft))',
          transition: 'width .05s linear',
        }}
      />
      <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <Zap size={15} style={{ color: progress >= 1 ? 'var(--accent-2)' : 'var(--accent)' }} />
        {flash ? '已触发' : progress > 0 ? `蓄能中 ${Math.round(progress * 100)}%` : label}
      </span>
    </motion.button>
  );
}
