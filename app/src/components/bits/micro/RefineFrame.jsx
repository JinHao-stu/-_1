import { motion } from 'framer-motion';

/** RefineFrame — AI 生成图/表精修占位框：噪点渐散、内容逐步清晰化 */
export default function RefineFrame({ label = 'AI 生成中', duration = 2.4, className = '', style }) {
  return (
    <div
      className={className}
      style={{
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 'var(--r-soft)',
        border: '1px solid var(--line)',
        background: 'var(--bg-glass)',
        aspectRatio: '16 / 9',
        ...style,
      }}
    >
      {/* 噪点层：逐渐消散 */}
      <motion.div
        className="rf-noise"
        initial={{ opacity: 0.55 }}
        animate={{ opacity: 0 }}
        transition={{ duration, ease: 'easeOut' }}
        style={{ position: 'absolute', inset: '-20%', mixBlendMode: 'overlay' }}
      />
      {/* 内容骨架：模糊到清晰 */}
      <motion.div
        initial={{ filter: 'blur(18px)', scale: 1.04, opacity: 0.6 }}
        animate={{ filter: 'blur(0px)', scale: 1, opacity: 1 }}
        transition={{ duration, ease: [0.22, 1, 0.36, 1] }}
        style={{ position: 'absolute', inset: 0 }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ width: '38%', height: 14, borderRadius: 7, background: 'var(--line-strong)' }} />
          <div
            style={{
              flex: 1,
              borderRadius: 12,
              background: 'var(--line)',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <span className="rf-sweep" />
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ width: '22%', height: 10, borderRadius: 5, background: 'var(--line)' }} />
            <div style={{ width: '16%', height: 10, borderRadius: 5, background: 'var(--line)' }} />
          </div>
        </div>
      </motion.div>
      {/* 角标 */}
      <span
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          zIndex: 2,
          fontSize: 11.5,
          padding: '4px 10px',
          borderRadius: 'var(--r-pill)',
          background: 'var(--bg-glass-strong)',
          border: '1px solid var(--line)',
          color: 'var(--ink-2)',
        }}
      >
        {label} · 精修中
      </span>
    </div>
  );
}
