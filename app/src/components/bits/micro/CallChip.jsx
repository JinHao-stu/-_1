import { motion } from 'framer-motion';
import { Phone, PhoneOutgoing } from 'lucide-react';

/** CallChip — 呼叫胶囊：连接中（旋转弧 + 呼吸）→ 已接通（稳定点 + 扩散脉冲环） */
export default function CallChip({ label = '专家', status = 'connecting', className = '', style }) {
  const connected = status === 'connected';

  return (
    <div
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 16px 8px 10px',
        borderRadius: 'var(--r-pill)',
        background: 'var(--bg-glass)',
        border: `1px solid ${connected ? 'var(--bit-green)' : 'var(--line-strong)'}`,
        backdropFilter: 'blur(20px)',
        ...style,
      }}
    >
      <span
        style={{
          position: 'relative',
          display: 'flex',
          width: 30,
          height: 30,
          alignItems: 'center',
          justifyContent: 'center',
          color: connected ? 'var(--bit-green)' : 'var(--accent)',
        }}
      >
        {connected && <span className="cc-ring" style={{ '--ring-c': 'var(--bit-green)' }} />}
        {!connected && (
          <motion.span
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 1.1, ease: 'linear' }}
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              border: '2px solid transparent',
              borderTopColor: 'var(--accent)',
            }}
          />
        )}
        {connected ? <Phone size={14} /> : <PhoneOutgoing size={14} />}
      </span>
      <span>
        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-0)' }}>{label}</span>
        <span
          style={{
            fontSize: 11.5,
            color: connected ? 'var(--bit-green)' : 'var(--ink-2)',
            marginLeft: 8,
          }}
        >
          {connected ? '已接通' : '连接中…'}
        </span>
      </span>
    </div>
  );
}
