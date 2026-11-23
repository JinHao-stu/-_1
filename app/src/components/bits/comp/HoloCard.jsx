import { useRef } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';

/** HoloCard — 全息卡：3D 倾斜 + 光泽跟随 + 衍射纹理（collectible 收藏态更华丽） */
export default function HoloCard({ children, collectible = false, className = '', style }) {
  const ref = useRef(null);
  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);
  const sx = useSpring(mx, { stiffness: 180, damping: 18 });
  const sy = useSpring(my, { stiffness: 180, damping: 18 });
  const rotateX = useTransform(sy, [0, 1], [9, -9]);
  const rotateY = useTransform(sx, [0, 1], [-11, 11]);
  const gx = useTransform(sx, (v) => `${(v * 100).toFixed(1)}%`);
  const gy = useTransform(sy, (v) => `${(v * 100).toFixed(1)}%`);
  // 光泽：跟随鼠标的高光层
  const glare = useTransform(
    [gx, gy],
    ([x, y]) => `radial-gradient(360px circle at ${x} ${y}, var(--bit-sheen), transparent 46%)`
  );
  // 衍射纹理随鼠标横移流动
  const holoShift = useTransform(sx, (v) => `${(v * 60 - 30).toFixed(1)}px`);

  return (
    <div className={className} style={{ perspective: 1000, ...style }}>
      <motion.div
        ref={ref}
        onMouseMove={(e) => {
          const r = ref.current.getBoundingClientRect();
          mx.set((e.clientX - r.left) / r.width);
          my.set((e.clientY - r.top) / r.height);
        }}
        onMouseLeave={() => {
          mx.set(0.5);
          my.set(0.5);
        }}
        style={{
          rotateX,
          rotateY,
          transformStyle: 'preserve-3d',
          position: 'relative',
          overflow: 'hidden',
          borderRadius: 'var(--r-soft)',
          background: 'var(--bg-glass)',
          border: '1px solid var(--line-strong)',
          boxShadow: 'var(--card-shadow)',
          minHeight: 180,
        }}
      >
        {/* 衍射纹理层 */}
        <motion.div
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            backgroundImage:
              'repeating-linear-gradient(115deg, var(--accent-soft) 0 16px, transparent 16px 40px, var(--accent-2-soft) 40px 56px, transparent 56px 84px)',
            backgroundPositionX: holoShift,
            opacity: collectible ? 0.9 : 0.45,
            mixBlendMode: 'overlay',
          }}
        />
        {/* 光泽跟随层 */}
        <motion.div
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: glare }}
        />
        {/* 周期扫光（收藏态） */}
        {collectible && <span className="holo-shine" />}
        {/* 内容（抬升形成层次） */}
        <div style={{ position: 'relative', padding: 24, transform: 'translateZ(30px)' }}>
          {children}
        </div>
      </motion.div>
    </div>
  );
}
