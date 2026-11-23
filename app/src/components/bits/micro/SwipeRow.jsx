import { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'framer-motion';

/** SwipeRow — 可滑动行：向左拖拽露出右侧操作按钮，操作后回弹 */
export default function SwipeRow({ children, actions = [], className = '', style }) {
  const [w, setW] = useState(96);
  const actionsRef = useRef(null);
  const x = useMotionValue(0);

  // 测量操作区宽度
  useEffect(() => {
    if (actionsRef.current) setW(actionsRef.current.offsetWidth);
  }, [actions]);

  return (
    <div className={className} style={{ position: 'relative', ...style }}>
      {/* 右侧操作区（被内容层遮盖） */}
      <div
        ref={actionsRef}
        style={{
          position: 'absolute',
          right: 0,
          top: 0,
          bottom: 0,
          display: 'flex',
          gap: 8,
          alignItems: 'stretch',
        }}
      >
        {actions.map((a, i) => (
          <button
            key={i}
            onClick={() => {
              a.onClick?.();
              animate(x, 0, { type: 'spring', stiffness: 380, damping: 32 });
            }}
            style={{
              border: 'none',
              borderRadius: 'var(--r-soft)',
              background: a.color ?? 'var(--accent)',
              color: 'var(--bg-1)',
              fontSize: 12.5,
              fontWeight: 600,
              padding: '0 16px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {a.label}
          </button>
        ))}
      </div>
      {/* 内容层 */}
      <motion.div
        drag="x"
        style={{
          x,
          position: 'relative',
          zIndex: 1,
          background: 'var(--bg-glass-strong)',
          border: '1px solid var(--line)',
          borderRadius: 'var(--r-soft)',
          backdropFilter: 'blur(20px)',
        }}
        dragConstraints={{ left: -w - 8, right: 0 }}
        dragElastic={0.08}
        whileTap={{ cursor: 'grabbing' }}
      >
        {children}
      </motion.div>
    </div>
  );
}
