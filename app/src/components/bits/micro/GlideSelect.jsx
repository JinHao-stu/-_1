import { motion } from 'framer-motion';

/** GlideSelect — 滑行选择器：滑块沿轨道平滑滑动定位 */
export default function GlideSelect({ options = [], value, onChange, className = '', style }) {
  // 兼容 '字符串' / {id,label} / {value,label} 三种传参
  const opts = options.map((o) => {
    if (typeof o === 'string') return { id: o, label: o };
    const id = o.id ?? o.value ?? String(o.label);
    return { id, label: o.label ?? String(id) };
  });
  const idx = Math.max(0, opts.findIndex((o) => o.id === value));
  const n = Math.max(1, opts.length);

  return (
    <div
      className={className}
      style={{
        position: 'relative',
        display: 'flex',
        padding: 4,
        borderRadius: 'var(--r-pill)',
        background: 'var(--bg-glass)',
        border: '1px solid var(--line)',
        ...style,
      }}
    >
      {/* 滑块：宽度 = 1/n，x = idx 倍自身宽度 */}
      <motion.span
        animate={{ x: `${idx * 100}%` }}
        transition={{ type: 'spring', stiffness: 350, damping: 30 }}
        style={{
          position: 'absolute',
          top: 4,
          bottom: 4,
          left: 4,
          width: `calc((100% - 8px) / ${n})`,
          borderRadius: 'var(--r-pill)',
          background: 'var(--accent-soft)',
          border: '1px solid var(--line-strong)',
        }}
      />
      {opts.map((o, i) => (
        <button
          key={o.id}
          onClick={() => onChange?.(o.id)}
          style={{
            flex: 1,
            position: 'relative',
            zIndex: 1,
            border: 'none',
            background: 'transparent',
            padding: '8px 0',
            borderRadius: 'var(--r-pill)',
            fontSize: 13,
            cursor: 'pointer',
            color: i === idx ? 'var(--ink-0)' : 'var(--ink-2)',
            fontWeight: i === idx ? 600 : 400,
            whiteSpace: 'nowrap',
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
