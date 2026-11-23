import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

/** RotatingText — 词语循环轮播（3D 翻转滑动切换） */
export default function RotatingText({ words = [], interval = 2600, className = '', style }) {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (words.length <= 1) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % words.length), interval);
    return () => clearInterval(t);
  }, [words.length, interval]);

  return (
    <span
      className={className}
      style={{
        display: 'inline-block',
        perspective: 600,
        overflow: 'hidden',
        verticalAlign: 'bottom',
        lineHeight: 1.4,
        ...style,
      }}
    >
      <AnimatePresence mode="wait">
        <motion.span
          key={idx}
          style={{ display: 'inline-block', transformOrigin: '50% 100%', whiteSpace: 'nowrap' }}
          initial={{ opacity: 0, y: '0.9em', rotateX: -80 }}
          animate={{ opacity: 1, y: 0, rotateX: 0 }}
          exit={{ opacity: 0, y: '-0.9em', rotateX: 80 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          {words[idx % words.length]}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
