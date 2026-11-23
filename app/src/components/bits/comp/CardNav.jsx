import { useRef } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';

/* 单卡片：鼠标位置驱动轻微 3D 倾斜 */
function Card({ card, onSelect }) {
  const ref = useRef(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, { stiffness: 260, damping: 22 });
  const sy = useSpring(my, { stiffness: 260, damping: 22 });
  const rx = useTransform(sy, [-0.5, 0.5], [7, -7]);
  const ry = useTransform(sx, [-0.5, 0.5], [-9, 9]);

  return (
    <motion.button
      ref={ref}
      className="cn-card"
      onClick={() => (onSelect ?? card.onClick)?.(card.id)}
      onMouseMove={(e) => {
        const r = ref.current.getBoundingClientRect();
        mx.set((e.clientX - r.left) / r.width - 0.5);
        my.set((e.clientY - r.top) / r.height - 0.5);
      }}
      onMouseLeave={() => {
        mx.set(0);
        my.set(0);
      }}
      style={{
        rotateX: rx,
        rotateY: ry,
        padding: '14px 20px',
        borderRadius: 'var(--r-soft)',
        background: 'var(--bg-glass)',
        border: '1px solid var(--line)',
        cursor: 'pointer',
        color: 'var(--ink-0)',
        fontSize: 14,
        fontWeight: 600,
        minWidth: 120,
        textAlign: 'left',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
        {card.icon}
        {card.label ?? card.title}
      </span>
      {card.desc && (
        <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--ink-2)' }}>{card.desc}</span>
      )}
    </motion.button>
  );
}

/** CardNav — 卡片式标签导航（hover 轻微 3D 倾斜） */
export default function CardNav({ cards = [], onSelect, className = '', style }) {
  return (
    <div className={className} style={{ display: 'flex', gap: 12, perspective: 900, ...style }}>
      {cards.map((c, i) => (
        <Card key={c.id ?? i} card={c} onSelect={onSelect} />
      ))}
    </div>
  );
}
