import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';

/** ThoughtLine — AI 思路线：点阵虚线流动 + 阶段文字依次推进（思考中→检索→验证） */
export default function ThoughtLine({
  phases = ['思考中', '检索', '验证'],
  stepMs = 1800,
  className = '',
  style,
}) {
  const [step, setStep] = useState(0);

  // 自动推进到末阶段后停住（等待结果落定）
  useEffect(() => {
    if (step >= phases.length - 1) return;
    const t = setTimeout(() => setStep((s) => s + 1), stepMs);
    return () => clearTimeout(t);
  }, [step, phases.length, stepMs]);

  return (
    <div
      className={className}
      style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, ...style }}
    >
      {phases.map((p, i) => (
        <span key={`${p}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {i > 0 && <span className="tl-flow" />}
          <motion.span
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: i <= step ? 1 : 0.25, y: 0 }}
            transition={{ duration: 0.3 }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              color: i === step ? 'var(--accent)' : 'var(--ink-2)',
              fontWeight: i === step ? 600 : 400,
              whiteSpace: 'nowrap',
            }}
          >
            {i < step ? (
              <Check size={13} />
            ) : i === step ? (
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: 'var(--accent)',
                  '--pulse-c': 'var(--glow)',
                  animation: 'bit-pulse-dot 2s ease-out infinite',
                }}
              />
            ) : (
              <span
                style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--line-strong)' }}
              />
            )}
            {p}
          </motion.span>
        </span>
      ))}
    </div>
  );
}
