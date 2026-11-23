import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

let uid = 0;

/** ClickSpark — 点击处迸发粒子火花；可包裹区域，也可无 children 时全局监听 */
export default function ClickSpark({ children, color = 'var(--accent)', className = '', style }) {
  const [sparks, setSparks] = useState([]);
  const ref = useRef(null);

  const fire = useCallback((x, y) => {
    const id = ++uid;
    // 七个方向随机散射
    const dirs = Array.from({ length: 7 }, (_, i) => (i / 7) * Math.PI * 2 + Math.random() * 0.5);
    setSparks((s) => [...s, { id, x, y, dirs }]);
    setTimeout(() => setSparks((s) => s.filter((sp) => sp.id !== id)), 650);
  }, []);

  // 无 children：挂到 window 全局生效
  useEffect(() => {
    if (children) return;
    const h = (e) => fire(e.clientX, e.clientY);
    window.addEventListener('click', h);
    return () => window.removeEventListener('click', h);
  }, [children, fire]);

  if (!children) return null;

  const onClick = (e) => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect) fire(e.clientX - rect.left, e.clientY - rect.top);
  };

  return (
    <div
      ref={ref}
      className={className}
      style={{ position: 'relative', ...style }}
      onClick={onClick}
    >
      {children}
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible', zIndex: 60 }}>
        <AnimatePresence>
          {sparks.map((sp) =>
            sp.dirs.map((a, j) => (
              <motion.span
                key={`${sp.id}-${j}`}
                style={{
                  position: 'absolute',
                  left: sp.x,
                  top: sp.y,
                  width: 10,
                  height: 2,
                  borderRadius: 2,
                  background: j % 2 ? 'var(--accent-2)' : color,
                  originX: 0,
                }}
                initial={{ opacity: 1, x: 0, y: 0, scale: 1, rotate: (a * 180) / Math.PI }}
                animate={{ opacity: 0, x: Math.cos(a) * 26, y: Math.sin(a) * 26, scale: 0.4 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.55, ease: 'easeOut' }}
              />
            ))
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
