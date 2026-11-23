import { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { ChevronsRight } from 'lucide-react';

/** WakeSlider — 唤醒滑杆：滑到最右确认触发，松手回弹 */
export default function WakeSlider({ label = '滑动唤醒', onWake, className = '', style }) {
  const trackRef = useRef(null);
  const [max, setMax] = useState(200);
  const [fired, setFired] = useState(false);
  const x = useMotionValue(0);

  // 测量可滑动距离（钮宽 40 + 两侧留白 8）
  useEffect(() => {
    const measure = () => setMax(Math.max(0, (trackRef.current?.offsetWidth ?? 208) - 48));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // 轨道填充比例
  const fill = useTransform(x, (v) => `${Math.min(100, (v / Math.max(max, 1)) * 100)}%`);

  const end = () => {
    if (x.get() >= max - 6 && !fired) {
      setFired(true);
      onWake?.();
      setTimeout(() => setFired(false), 1200);
    }
    // 松手回弹
    animate(x, 0, { type: 'spring', stiffness: 320, damping: 26 });
  };

  return (
    <div
      ref={trackRef}
      className={className}
      style={{
        position: 'relative',
        height: 48,
        borderRadius: 'var(--r-pill)',
        background: 'var(--bg-glass)',
        border: `1px solid ${fired ? 'var(--accent)' : 'var(--line)'}`,
        overflow: 'hidden',
        ...style,
      }}
    >
      {/* 填充层 */}
      <motion.div
        style={{
          width: fill,
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          background: 'var(--accent-soft)',
        }}
      />
      <span
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 13,
          color: 'var(--ink-2)',
          pointerEvents: 'none',
          whiteSpace: 'nowrap',
        }}
      >
        {fired ? '已唤醒' : label}
      </span>
      {/* 拖拽圆钮 */}
      <motion.div
        drag="x"
        dragConstraints={{ left: 0, right: max }}
        dragElastic={0}
        onDragEnd={end}
        style={{
          x,
          position: 'absolute',
          left: 4,
          top: 4,
          width: 40,
          height: 40,
          borderRadius: '50%',
          background: 'var(--bg-glass-strong)',
          border: '1px solid var(--line-strong)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'grab',
          boxShadow: 'var(--card-shadow)',
        }}
        whileTap={{ scale: 0.94 }}
      >
        <ChevronsRight size={18} style={{ color: 'var(--accent)' }} />
      </motion.div>
    </div>
  );
}
