import { useRef, useState } from 'react';
import { motion, useMotionValue, useSpring } from 'framer-motion';

/** TargetCursor — 区域内十字准星光标跟随；hover 到 [data-target] 元素时吸附放大 */
export default function TargetCursor({ children, className = '', style }) {
  const ref = useRef(null);
  const x = useMotionValue(-100);
  const y = useMotionValue(-100);
  const sx = useSpring(x, { stiffness: 500, damping: 40, mass: 0.6 });
  const sy = useSpring(y, { stiffness: 500, damping: 40, mass: 0.6 });
  const [locked, setLocked] = useState(false);

  const move = (e) => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const t = e.target.closest?.('[data-target]');
    if (t && ref.current.contains(t)) {
      // 吸附：准星锁定到目标元素中心
      const tr = t.getBoundingClientRect();
      x.set(tr.left + tr.width / 2 - rect.left);
      y.set(tr.top + tr.height / 2 - rect.top);
      setLocked(true);
    } else {
      x.set(e.clientX - rect.left);
      y.set(e.clientY - rect.top);
      setLocked(false);
    }
  };

  const leave = () => {
    x.set(-100);
    y.set(-100);
    setLocked(false);
  };

  return (
    <div
      ref={ref}
      className={className}
      style={{ position: 'relative', ...style }}
      onMouseMove={move}
      onMouseLeave={leave}
    >
      {children}
      {/* 十字准星（不拦截鼠标事件） */}
      <motion.div
        style={{ x: sx, y: sy, position: 'absolute', left: 0, top: 0, pointerEvents: 'none', zIndex: 50 }}
      >
        <motion.div
          animate={{ scale: locked ? 1.9 : 1, rotate: locked ? 45 : 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 20 }}
          style={{ width: 34, height: 34, marginLeft: -17, marginTop: -17, position: 'relative' }}
        >
          <span
            style={{
              position: 'absolute',
              inset: 0,
              border: '1.5px solid var(--accent)',
              borderRadius: '50%',
              opacity: 0.9,
            }}
          />
          <span
            style={{
              position: 'absolute',
              left: '50%',
              top: -6,
              bottom: -6,
              width: 1,
              transform: 'translateX(-50%)',
              background:
                'linear-gradient(var(--accent), transparent 28%, transparent 72%, var(--accent))',
            }}
          />
          <span
            style={{
              position: 'absolute',
              top: '50%',
              left: -6,
              right: -6,
              height: 1,
              transform: 'translateY(-50%)',
              background:
                'linear-gradient(90deg, var(--accent), transparent 28%, transparent 72%, var(--accent))',
            }}
          />
          <span
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: 4,
              height: 4,
              margin: '-2px 0 0 -2px',
              borderRadius: '50%',
              background: 'var(--accent-2)',
            }}
          />
        </motion.div>
      </motion.div>
    </div>
  );
}
